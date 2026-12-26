import { strict as assert } from 'node:assert'
import test from 'node:test'
import { buildSync } from 'esbuild'

const { outputFiles } = buildSync({
  entryPoints: ['electron/project-app/window-followup.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
})
const { appWindowFollowup } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)
function fixture(kind) {
  const bot = (id) => ({ id, name: '角色 ' + id })
  const participant = (id) => ({ providerId: 'test', anthropicModel: 'one', bot: bot(id) })
  const group = { host: participant('host'), members: [participant('a'), participant('b'), participant('new')] }
  const run = {
    id: 'r',
    kind,
    status: 'completed',
    text: '只属于应用的文本',
    threadId: 't',
    result: { members: [bot('a'), bot('b')], candidates: [bot('a'), bot('b'), bot('never')] },
  }
  const thread = {
    id: 't',
    projectId: 'p',
    bot: { active: bot('owner') },
    chatState: { items: kind === 'group' ? [{ type: 'message', group }] : [] },
  }
  const calls = []
  const engine = {
    thread: () => ({ run, appName: '论文核查' }),
    followup: async (...args) => {
      calls.push(args)
      return { ...run, id: 'next', status: 'queued' }
    },
  }
  const broker = { routeGenerationOf: () => 5, threadBusy: () => false }
  const ask = (data = {}) =>
    appWindowFollowup({ op: 'inspect', projectId: 'p', threadId: 't', routeGeneration: 5, ...data }, engine, broker, {
      threads: [thread],
    })
  const send = (data = {}) => ask({ op: 'send', runId: 'r', text: '准确率？', key: 'sample', ...data })
  return { thread, group, run, engine, broker, calls, ask, send }
}

test('AC-APP-027 the independent window names one approved current group member only', async () => {
  const f = fixture('group')
  const target = await f.ask()
  assert.deepEqual(
    target.members.map((m) => m.id),
    ['a', 'b'],
  )
  assert.deepEqual(Object.keys(target).sort(), ['appName', 'busy', 'failed', 'kind', 'members', 'runId'])
  for (const targetId of [undefined, 'never', 'host', 'new']) assert.equal(await f.send({ targetId }), null)
  const next = await f.send({ targetId: 'b' })
  assert.deepEqual(f.calls, [['p', 't', 'r', '准确率？', 'sample', 'b']])
  assert.equal(next.runId, 'next')
  assert.equal(next.busy, true)
  f.group.closed = true
  assert.equal(await f.send({ targetId: 'a' }), null)
})
test('AC-APP-017/024 stale route, project change, busy broker, revoked app and stale run do not resubmit', async () => {
  const f = fixture('bot')
  assert.deepEqual((await f.ask()).members, [{ id: 'owner', name: '角色 owner' }])
  assert.equal(await f.send({ targetId: 'a' }), null)
  assert.equal(await f.send({ projectId: 'foreign' }), null)
  assert.equal(await f.ask({ routeGeneration: 4 }), null)
  assert.equal(await f.send({ runId: 'old' }), null)
  f.broker.threadBusy = () => true
  assert.equal((await f.ask()).busy, true)
  assert.equal(await f.send(), null)
  f.broker.threadBusy = () => false
  f.run.status = 'approving'
  assert.equal(await f.send(), null)
  f.run.status = 'failed'
  assert.equal((await f.ask()).failed, true)
  f.thread.archivedAt = 1
  assert.equal(await f.ask(), null)
  f.thread.archivedAt = undefined
  f.engine.thread = () => undefined
  assert.equal(await f.send(), null)
  assert.deepEqual(f.calls, [])
})

test('AC-APP-017/027 only window receipts are projected and long drafts never submit', async () => {
  const f = fixture('group')
  f.run.key = 'application-private-key'
  assert.equal((await f.ask()).receiptKey, undefined)
  f.run.key = 'window:r:version'
  f.run.followup = true
  assert.equal((await f.ask()).receiptKey, undefined)
  const key = 'window:' + crypto.randomUUID() + ':' + crypto.randomUUID()
  f.run.key = key
  assert.equal((await f.ask()).receiptKey, key)
  assert.equal(await f.send({ text: 'x'.repeat(6001), targetId: 'a' }), null)
  assert.equal(f.calls.length, 0)
})
