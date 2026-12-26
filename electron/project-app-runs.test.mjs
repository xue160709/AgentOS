import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test, { after } from 'node:test'
import { build } from 'esbuild'
import { setImmediate as tick } from 'node:timers/promises'
const dir = mkdtempSync(join(tmpdir(), 'app-runs-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const file = join(dir, 'test.mjs')
await build({
  entryPoints: ['electron/project-app/runs.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: file,
})
const { AppRuns } = await import(pathToFileURL(file).href)
function fixture(t, extra = {}) {
  const directory = mkdtempSync(join(dir, 'version-'))
  const work = [],
    changes = []
  let valid = true
  const opts = {
    directory,
    permissions: ['agent'],
    check() {
      if (!valid) throw Error('已撤权')
    },
    confirm: async () => true,
    changed() {
      changes.push(1)
    },
    run(input, ctx) {
      return new Promise((resolve, reject) => {
        work.push({ input, ctx, resolve, reject })
      })
    },
    open: async () => ({ threadId: 'created' }),
    ...extra,
  }
  const r = new AppRuns(opts)
  t.after(() => r.dispose())
  const call = (op, ...args) => r.call('agent.' + op, args)
  return {
    r,
    work,
    changes,
    call,
    opts,
    revoke: () => {
      valid = false
      r.dispose()
    },
  }
}
const base = { key: 'one', kind: 'bot', text: 'private input', botId: 'A', subject: { id: 'P', version: '2' } }
test('AC-APP-014 duplicate submission, public cursor, cancellation wins over late reply', async (t) => {
  const { call, work } = fixture(t)
  const [a, b] = await Promise.all([call('run', base), call('run', base)])
  await tick()
  assert.equal(a.id, b.id)
  assert.equal(work.length, 1)
  await assert.rejects(call('run', { ...base, text: 'other' }))
  work[0].ctx.update({ status: 'waiting', progress: '审批', threadId: 't' })
  const snap = await call('get', a.id)
  assert.equal(snap.status, 'waiting')
  assert.ok(snap.sequence > a.sequence)
  await call('cancel', a.id)
  assert.equal(work[0].ctx.signal.aborted, true)
  work[0].resolve({ text: 'late' })
  await tick()
  assert.equal((await call('get', a.id)).status, 'cancelled')
  assert.equal((await call('get', a.id)).text, '')
})
test('AC-APP-017/018 concurrent open creates one thread, followup stays with original bot, no resubmission', async (t) => {
  let count = 0
  const { call, work } = fixture(t, {
    open: async () => {
      count++
      await tick()
      return { threadId: 't' }
    },
  })
  const { id } = await call('run', base)
  await tick()
  work[0].resolve({ text: '32%' })
  await tick()
  await Promise.all([call('open', id), call('open', id)])
  assert.equal(count, 1)
  const child = await call('followup', id, 'speed or accuracy?', 'two')
  await tick()
  assert.equal(child.rootKey, 'one')
  assert.equal(work[1].input.botId, 'A')
  assert.equal(work[1].input.threadId, 't')
  assert.equal(work[1].input.text, 'speed or accuracy?')
  assert.equal((await call('list'))[0].id, child.id)
})
test('AC-APP-022/023 only public results survive reopening and abandoned tasks become interrupted', async (t) => {
  const { opts, call, work } = fixture(t)
  const one = await call('run', base)
  await tick()
  work[0].resolve({ text: '32%', threadId: 't' })
  await tick()
  const two = await call('run', { ...base, key: 'two' })
  await tick()
  const other = new AppRuns(opts)
  t.after(() => other.dispose())
  assert.equal((await other.call('agent.get', [one.id])).text, '32%')
  assert.equal((await other.call('agent.get', [two.id])).status, 'interrupted')
  assert.equal(work.length, 2)
  assert.ok(!readFileSync(join(opts.directory, 'runs.json'), 'utf8').includes('private input'))
})
test('AC-APP-013/024 deny missing permissions, unowned runs and unrecognized group threads', async (t) => {
  const f = fixture(t),
    g = fixture(t, { permissions: ['agent', 'group'] })
  for (const x of [
    { ...base, tools: true },
    { ...base, kind: 'group' },
    { ...base, kind: 'service' },
    { ...base, kind: 'server' },
  ])
    await assert.rejects(f.call('run', x))
  await assert.rejects(f.call('history', 't'))
  await assert.rejects(g.call('run', { ...base, kind: 'group', threadId: 'foreign' }))
  const one = await f.call('run', base)
  await tick()
  await assert.rejects(g.call('get', one.id))
  f.revoke()
  assert.equal(f.work[0].ctx.signal.aborted, true)
  await assert.rejects(f.call('get', one.id))
})
test('AC-APP-014 failure and explicit retry use distinct ids and stable business key', async (t) => {
  const f = fixture(t)
  const first = await f.call('run', base)
  await tick()
  f.work[0].reject(Error('TOKEN=private'))
  await tick()
  const failed = await f.call('get', first.id)
  assert.equal(failed.status, 'failed')
  assert.doesNotMatch(failed.error, /private/)
  const next = await f.call('retry', first.id, 'again')
  assert.notEqual(next.id, first.id)
  assert.equal(next.rootKey, base.key)
  await tick()
  assert.equal(f.work.length, 2)
})
test('AC-APP-013 requested thread is not discoverable before consent or after refusal', async (t) => {
  const f = fixture(t)
  const one = await f.call('run', { ...base, threadId: 't' })
  await tick()
  assert.equal(one.threadId, undefined)
  assert.deepEqual(f.r.threads(), [])
  await assert.rejects(f.call('run', { ...base, key: 'again', threadId: 't' }))
  f.work[0].reject(Object.assign(Error('stopped'), { name: 'AbortError' }))
  await tick()
  assert.equal((await f.call('get', one.id)).status, 'cancelled')
  assert.deepEqual(f.r.threads(), [])
  await assert.rejects(f.call('open', one.id))
})
test('AC-APP-018 keeps the chosen model and the newly created thread if the window needs another try', async (t) => {
  let tries = 0
  const f = fixture(t, {
    open: async (run, ctx) => {
      assert.equal(run.modelId, 'original')
      if (!tries++) {
        ctx.update({ threadId: 'created' })
        throw Error('no window')
      }
      assert.equal(run.threadId, 'created')
      return { threadId: 'created' }
    },
  })
  const one = await f.call('run', { kind: 'model', text: 'q', modelId: 'original', key: 'q' })
  await tick()
  f.work[0].resolve({ text: 'a' })
  await tick()
  await assert.rejects(f.call('open', one.id), /no window/)
  assert.equal((await f.call('open', one.id)).threadId, 'created')
  assert.equal((await f.call('get', one.id)).modelId, undefined)
})

test('AC-APP-014/017 approval events survive a fast turn, reconnect and bounded cursor reads', async (t) => {
  const f = fixture(t)
  const first = await f.call('run', base)
  await tick()
  await f.work[0].ctx.confirm('运行', '同意')
  f.work[0].ctx.update({ progress: '正在生成' })
  for (let i = 0; i < 100; i++) f.work[0].ctx.update({ text: 'token ' + i })
  f.work[0].resolve({ text: '32%' })
  await tick()
  const snap = await f.call('get', first.id)
  assert.equal(snap.status, 'completed')
  assert.equal(snap.progress, undefined)
  const events = await f.call('events', first.id)
  assert.deepEqual(
    events.map((e) => e.status),
    ['queued', 'running', 'approving', 'running', 'running', 'completed'],
  )
  assert.equal(events.at(-1).sequence, snap.sequence)
  assert.equal((await f.call('list'))[0].events, undefined)
  await assert.rejects(f.call('events', first.id, -1))
  await assert.rejects(f.call('events', first.id, '1'))
  f.r.dispose()
  const reopened = new AppRuns(f.opts)
  t.after(() => reopened.dispose())
  assert.deepEqual(await reopened.call('agent.events', [first.id, events[2].sequence]), events.slice(3))
  assert.deepEqual(await reopened.call('agent.events', [first.id, snap.sequence]), [])
})

test('AC-APP-023 interrupted roots require an explicit identical input, no input is persisted', async (t) => {
  const f = fixture(t)
  const first = await f.call('run', base)
  await tick()
  f.work[0].ctx.update({ progress: '正在生成' })
  f.r.dispose()
  const reopened = new AppRuns(f.opts)
  t.after(() => reopened.dispose())
  const state = await reopened.call('agent.get', [first.id])
  assert.equal(state.status, 'interrupted')
  assert.equal(state.needsInput, true)
  assert.equal(state.progress, undefined)
  assert.ok(!readFileSync(join(f.opts.directory, 'run-' + first.id + '.json'), 'utf8').includes(base.text))
  await assert.rejects(reopened.call('agent.retry', [first.id, 'retry']))
  await assert.rejects(reopened.call('agent.retry', [first.id, 'retry', { ...base, text: 'other' }]))
  await assert.rejects(reopened.call('agent.retry', [first.id, 'retry', { ...base, botId: 'B' }]))
  assert.equal(f.work.length, 1)
  const retry = await reopened.call('agent.retry', [first.id, 'retry', { ...base, subject: { version: '2', id: 'P' } }])
  assert.equal(retry.rootKey, base.key)
  assert.equal(retry.followup, false)
  assert.notEqual(retry.id, first.id)
  assert.equal((await reopened.call('agent.retry', [first.id, 'retry', base])).id, retry.id)
  await assert.rejects(reopened.call('agent.retry', [first.id, 'retry-2', base]), /更新的轮次/)
  await tick()
  assert.equal(f.work.length, 2)
})

test('AC-APP-015/017/023 a lost receipt does not repeat the turn and resuming a followup never replays the root', async (t) => {
  const f = fixture(t)
  const first = await f.call('run', base)
  await tick()
  f.work[0].resolve({ text: '32%', threadId: 't' })
  await tick()
  await assert.rejects(f.call('followup', first.id, 'x'.repeat(8001), 'too-long'))
  const child = await f.call('followup', first.id, 'verify', 'key-2')
  assert.equal(child.followup, true)
  assert.equal((await f.call('followup', first.id, 'verify', 'key-2')).id, child.id)
  await tick()
  f.work[1].reject(Error('offline'))
  await tick()
  await assert.rejects(f.call('followup', first.id, 'verify', 'key-3'), /更新的轮次/)
  assert.equal(f.work.length, 2)
  f.r.dispose()
  const reopened = new AppRuns(f.opts)
  t.after(() => reopened.dispose())
  await assert.rejects(reopened.call('agent.retry', [child.id, 'key-3', base]))
  const next = await reopened.call('agent.followup', [child.id, 'new input', 'key-3'])
  assert.equal(next.threadId, 't')
  await tick()
  assert.equal(f.work.length, 3)
  assert.equal(f.work[2].input.text, 'new input')
})

test('AC-APP-013/014 no caller-only subject fields, bounded entries and progress do not duplicate previous files', async (t) => {
  const f = fixture(t, { permissions: ['agent', 'group'] })
  await assert.rejects(f.call('run', { ...base, subject: { ...base.subject, hidden: 'not public' } }))
  await assert.rejects(f.call('run', { ...base, kind: 'group', text: 'x'.repeat(6001) }))
  let first
  for (let i = 0; i < 65; i++) {
    const row = await f.call('run', { ...base, key: 'row-' + i })
    await tick()
    if (i === 0) first = row
    if (i === 64) for (let j = 0; j < 90; j++) f.work[i].ctx.update({ progress: 'phase ' + j })
    f.work[i].resolve({ text: 'done' })
    await tick()
  }
  const index = JSON.parse(readFileSync(join(f.opts.directory, 'runs.json'), 'utf8'))
  assert.equal(index.length, 64)
  assert.ok(index.every((id) => typeof id === 'string' && id !== first.id))
  assert.throws(() => readFileSync(join(f.opts.directory, 'run-' + first.id + '.json')))
  assert.equal((await f.call('events', index.at(-1))).length, 64)
  await assert.rejects(f.call('get', first.id))
})

test('bot draft requests only accept three profile fields under agent permission',async t=>{
  const seen=[]
  const {call}=fixture(t,{openBotDraft:async d=>{seen.push(d);return true}})
  const draft={name:'Reviewer',role:'Review',instructions:'Check sources'}
  for(const patch of [{id:'other'},{modelPick:{}},{name:'@all'},{role:' '},{instructions:'x'.repeat(8001)}]){
    await assert.rejects(call('openBotDraft',{...draft,...patch}))
  }
  assert.equal(await call('openBotDraft',draft),true)
  const blocked=fixture(t,{permissions:[],openBotDraft:async d=>seen.push(d)})
  await assert.rejects(blocked.call('openBotDraft',draft))
  assert.deepEqual(seen,[draft])
})
test('a bot draft followup stays a tool-free skill with the same subject and no thread',async t=>{
  const {call,work}=fixture(t)
  const first=await call('run',{kind:'skill',key:'draft',skill:'bot-draft',text:'assistant',subject:base.subject})
  await tick()
  work[0].resolve({text:'{"question":"Which role?"}'})
  await tick()
  await call('followup',first.id,'editor','edit')
  await tick()
  assert.equal(work[1].input.skill,'bot-draft')
  assert.equal(work[1].input.kind,'skill')
  assert.equal(work[1].input.threadId,undefined)
  assert.deepEqual(work[1].input.subject,base.subject)
  assert.match(work[1].input.text,/Which role/)
  assert.match(work[1].input.text,/editor/)
})
