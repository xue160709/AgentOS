import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import {
  mkdtempSync,
  mkdirSync,
  rmdirSync,
  existsSync,
  readFileSync,
  writeFileSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import fixture from '../scripts/activity-fixtures.cjs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const module = { exports: {} }
const bytes = buildSync({
  stdin: {
    contents: [
      "export * from './electron/agent-backends/codex/text-only'",
      "export * from './electron/collaboration/turn'",
      "export * from './electron/collaboration/service'",
      "export * from './electron/activity/summary'",
      "export * from './electron/activity/catalog'",
      "export * from './electron/activity/sources'",
    ].join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: 'node',
  write: false,
  packages: 'external',
  format: 'cjs',
}).outputFiles[0].text
Function('require', 'module', 'exports', bytes)(createRequire(import.meta.url), module, module.exports)
const { textTurn, Collaboration, summarizeReceipts } = module.exports
const pick = { backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-5.6-luna' }

test('AC-02 private turns cannot reuse a thread, workspace, approval or transcript and are metered once', async () => {
  const receipts = []
  let cwd
  const adapter = {
    id: 'codex',
    isEnabled: () => true,
    async runTurn(c) {
      cwd = c.cwd
      assert.equal(c.textOnly, true)
      assert.equal(c.sessionId, undefined)
      assert.equal(c.effectivePermissionMode, 'plan')
      assert.equal((await c.requestPermission({})).behavior, 'deny')
      assert.equal((await c.requestUserQuestion({})).behavior, 'deny')
      assert.notEqual(c.threadId, 'main')
      c.emit({ type: 'session_start', sessionId: 'side1' })
      assert.equal(summarizeReceipts(receipts).owners.has('codex:side1'), true)
      c.reportUsage({ session: 'side1', key: 'one', model: 'abc', counts: { total: 18 } })
      c.reportUsage({ session: 'side1', key: 'one', model: 'abc', counts: { total: 18 } })
      c.emit({ type: 'result', sessionId: 'side1', result: 'ok' })
    },
  }
  const answer = await textTurn({ get: () => adapter }, (r) => receipts.push(r), {
    pick,
    project: 'demo',
    prompt: 'hi',
    signal: new AbortController().signal,
  })
  assert.equal(answer.text, 'ok')
  assert.equal(answer.tokens, 18)
  assert.equal(existsSync(cwd), false)
  assert.equal(summarizeReceipts(receipts).sessions.get('codex:side1').daily[0].counts.total, 18)
})

import { randomUUID } from 'node:crypto'
const id = () => randomUUID()
const destination = (threadId = 'b') => ({ projectId: threadId === 'a' ? 'front' : 'back', threadId })
const start = (mode, options = {}) => ({
  kind: 'start',
  threadId: 'a',
  id: id(),
  text: 'choose fruit',
  mode,
  budget: 120000,
  revisions: 2,
  targets: mode === 'team' ? [destination(), destination('c')] : [destination()],
  ...options,
})
const get = (service, threadId = 'a') => service.handle({ kind: 'get', threadId })
const reply = (text, tokens = 30) => ({ text, tokens })
function setup(answer) {
  const dir = mkdtempSync(join(tmpdir(), 'discussion-'))
  const state = {
    projects: ['front', 'back'].map((id) => ({ id, name: id, path: '/tmp/' + id })),
    threads: ['a', 'b', 'c', 'd'].map((v, i) => ({
      id: v,
      projectId: destination(v).projectId,
      title: v,
      creationSource: { kind: 'user' },
      chatState: {
        sessionId: 'main-' + v,
        modelPick: { ...pick, anthropicModel: 'model-' + v },
        items: [
          { type: 'message', role: 'user', content: 'private-' + v, status: 'done' },
          { type: 'subagent', content: 'child-' + i },
          { type: 'message', role: 'assistant', status: 'streaming', content: 'in progress' },
        ],
      },
    })),
  }
  const prompts = [],
    created = []
  const host = {
    dir,
    workspace: () => state,
    valid: (p) => p.anthropicModel !== 'off',
    changed: () => {},
    create: async (_, seeds) => {
      for (const s of seeds) {
        created.push(s)
        state.threads.push({
          id: s.threadId,
          title: s.title,
          projectId: s.projectId,
          chatState: { modelPick: s.pick, items: s.messages.map((m) => ({ ...m, type: 'message', status: 'done' })) },
        })
      }
    },
    turn: async (req) => {
      prompts.push(req)
      return answer(req, prompts.length)
    },
  }
  const service = new Collaboration(host)
  return { service, prompts, state, host, created, dir }
}
const plan = JSON.stringify({ criteria: 'fresh fruit', tasks: ['color', 'ripeness'] })
const ask = JSON.stringify({ action: 'ask', member: 2, question: 'any evidence?', reason: 'test' })
const done = JSON.stringify({ action: 'finish', summary: 'apple', evidence: 'color and ripeness' })
async function settled(service) {
  for (let i = 0; i < 60; i++) {
    const view = await get(service)
    if (view.discussions[0]?.state !== 'running' && !view.aside.turns.some((v) => v.state === 'running')) return view
    await new Promise((r) => setTimeout(r, 5))
  }
  assert.fail('not settled')
}
test('AC-01/02 scoped follow-up, selection, no native history, atomic promotion, stale cancellation', async () => {
  let resolve
  const { service, prompts, state, created, dir } = setup((_, n) =>
    n === 3 ? new Promise((r) => (resolve = r)) : reply('ans' + n),
  )
  const cmd = { kind: 'btw', question: 'hi', threadId: 'a', id: id(), quote: 'selected', pick }
  await service.handle(cmd)
  await settled(service)
  assert.doesNotMatch(prompts[0].prompt, /private-|child-/)
  await service.handle({ ...cmd, quote: undefined, id: id(), question: 'why?' })
  await settled(service)
  assert.match(prompts[1].prompt, /selected.*ans1/)
  assert.equal((await get(service, 'b')).aside.turns.length, 0)
  assert.equal(existsSync(join(dir, 'thread-collaboration-v1.json')), false)
  const promote = { kind: 'promote', threadId: 'a', id: id() }
  const output = await service.handle(promote)
  assert.equal((await service.handle({ ...promote, id: id() })).createdThread, output.createdThread)
  assert.equal(created.length, 1)
  assert.equal(created[0].messages.length, 4)
  assert.equal(created[0].pick.anthropicModel, pick.anthropicModel)
  const newer = { ...cmd, id: id() }
  await service.handle(newer)
  await service.handle({ kind: 'stop', id: newer.id, threadId: 'a' })
  assert.ok(prompts[2].signal.aborted)
  await service.handle({ kind: 'clear', threadId: 'a' })
  resolve(reply('late'))
  assert.deepEqual((await settled(service)).aside.turns, [])
  assert.equal(state.threads[0].chatState.sessionId, 'main-a')
})
test('AC-03 L1 exactly once across restart, no AI, scoped recipients and durable reply', async () => {
  const { service, host, created, prompts, dir } = setup(() => assert.fail())
  const cmd = start('mail', { targets: [{ projectId: 'back', pick, title: 'foreign' }] })
  const [one, two] = await Promise.all([service.handle(cmd), service.handle(cmd)])
  assert.equal(created.length, 1)
  assert.equal(one.discussions[0].id, two.discussions[0].id)
  assert.equal(one.discussions[0].peers[0].pick.backendId, 'codex')
  const next = new Collaboration(host)
  await next.handle(cmd)
  assert.equal(created.length, 1)
  const threadId = created[0].threadId
  assert.equal((await get(next, threadId)).discussions[0].lines[0].text, 'choose fruit')
  const response = { kind: 'reply', threadId, id: id(), discussion: cmd.id, text: 'apple' }
  await next.handle(response)
  await next.handle(response)
  await assert.rejects(next.handle({ ...response, id: id(), threadId: 'c' }))
  const view = await get(next)
  assert.equal(view.discussions[0].lines.length, 2)
  assert.equal(view.discussions[0].lines[1].text, 'apple')
  assert.ok(view.unread.includes('a'))
  assert.equal((await get(next, 'c')).discussions.length, 0)
  assert.doesNotMatch(readFileSync(join(dir, 'thread-collaboration-v1.json'), 'utf8'), /private-|main-a|child-|\/tmp\//)
  assert.equal(prompts.length, 0)
})
test('AC-04 help is a single authorized request and return with isolated local context', async () => {
  const { service, prompts, state } = setup((_, n) => reply(['why?', 'fresh', 'therefore apple'][n - 1]))
  await service.handle(start('ask'))
  const {
    discussions: [d],
  } = await settled(service)
  assert.equal(d.state, 'done')
  assert.deepEqual(
    prompts.map((r) => r.pick.anthropicModel),
    ['model-a', 'model-b', 'model-a'],
  )
  assert.match(prompts[1].prompt, /why\?/)
  assert.doesNotMatch(prompts[1].prompt, /private-a|main-a|child-|in progress/)
  assert.match(prompts[2].prompt, /fresh/)
  assert.equal(d.lines.at(-1).text, 'therefore apple')
  assert.equal((await get(service, 'b')).discussions[0].id, d.id)
  assert.equal(state.threads[1].chatState.sessionId, 'main-b')
})
test('AC-05 independent plans, targeted revision and evidence-based finish', async () => {
  const { service, prompts } = setup((_, n) => reply([plan, 'red', 'ripe', ask, 'green spot', done][n - 1]))
  await service.handle(start('team'))
  const {
    discussions: [d],
  } = await settled(service)
  assert.equal(d.state, 'done')
  assert.equal(d.spent, 180)
  assert.equal(d.calls, 6)
  assert.deepEqual(
    prompts.map((p) => p.pick.anthropicModel),
    ['model-a', 'model-b', 'model-c', 'model-a', 'model-c', 'model-a'],
  )
  assert.doesNotMatch(prompts[2].prompt, /"red"|"color"|private-b/)
  assert.match(prompts[4].prompt, /any evidence/)
  assert.match(prompts[5].prompt, /green spot/)
  assert.match(d.lines.at(-1).text, /apple/)
})
for (const [cause, answers, options] of [
  ['repeat', [plan, 'one', 'two', ask, 'two']],
  ['repeat', [plan, 'one', 'two', ask, 'three', ask]],
  ['limit', [plan, 'one', 'two', ask], { revisions: 0 }],
  ['format', [plan, 'one', 'two', ask.replace('"member":2', '"member":7')]],
  ['format', ['not json']],
  ['human', [plan, 'one', 'two', JSON.stringify({ action: 'human', summary: 'uncertain', question: 'decide?' })]],
  ['budget', [{ tokens: 50000, text: plan }], { budget: 50000 }],
  ['unknown', [{ text: plan }]],
])
  test('AC-06 bounded stop: ' + cause + ' at ' + answers.length, async () => {
    const { service, prompts } = setup((_, n) =>
      typeof answers[n - 1] === 'string' ? reply(answers[n - 1]) : answers[n - 1],
    )
    await service.handle(start('team', options))
    const {
      discussions: [d],
    } = await settled(service)
    assert.equal(d.state, 'decision')
    assert.equal(d.reason, cause)
    assert.equal(prompts.length, answers.length)
  })
test('AC-06 unauthorized targets, bad input, concurrent run, cancellation, restart and late output', async () => {
  let resolve
  const { service, host, prompts, state } = setup(() => new Promise((r) => (resolve = r)))
  for (const cmd of [
    start('team', { targets: [destination(), destination()] }),
    start('ask', { targets: [destination('a')] }),
    start('mail', { targets: [{ threadId: 'b', projectId: 'front' }] }),
    start('ask', { cwd: '/tmp' }),
    start('ask', { text: 'x'.repeat(6001) }),
    start('mail', { targets: [{ projectId: 'back', pick: { ...pick, anthropicModel: 'off' }, title: 'x' }] }),
  ])
    await assert.rejects(service.handle(cmd))
  assert.equal(prompts.length, 0)
  const c = start('team')
  await service.handle(c)
  await assert.rejects(service.handle(start('ask')), /busy/)
  await service.handle({ kind: 'stop', threadId: 'd', id: c.id })
  assert.equal(prompts[0].signal.aborted, false)
  const next = new Collaboration(host)
  assert.equal((await get(next)).discussions[0].reason, 'interrupted')
  await next.handle(c)
  assert.equal(prompts.length, 1)
  await service.handle({ kind: 'stop', threadId: 'a', id: c.id })
  assert.equal(prompts[0].signal.aborted, true)
  resolve(reply(plan))
  await new Promise((r) => setImmediate(r))
  const d = (await get(service)).discussions[0]
  assert.equal(d.state, 'stopped')
  assert.equal(d.lines.length, 1)
  assert.equal(state.threads[0].chatState.sessionId, 'main-a')
})
test('AC-06 archived peer stops subsequent dispatch', async () => {
  const { service, state, prompts } = setup(() => {
    state.threads[1].archivedAt = 1
    return reply(plan)
  })
  await service.handle(start('team'))
  assert.equal((await settled(service)).discussions[0].state, 'decision')
  assert.equal(prompts.length, 1)
})

test('AC-02/07 all four native histories stay hidden through rescans and restart, with one charge including subagents', async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'side-history-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { ActivityCatalog, activityHomes } = module.exports
  const records = fixture.createFixture(dir)
  const catalog = new ActivityCatalog(activityHomes(dir, {}), dir)
  await catalog.scan()
  const before = catalog.list({}, []).rows
  assert.equal(before.length, 4)
  const receipts = []
  for (const { receipt: r } of records) {
    const backend = {
      id: r.tool,
      isEnabled: () => true,
      async runTurn(c) {
        c.emit({ type: 'session_start', sessionId: r.session })
        assert.ok(!catalog.list({}, []).rows.find((row) => row.tool === r.tool))
        for (const sample of r.samples) c.reportUsage(sample)
        c.emit({ type: 'result', sessionId: r.session, result: 'ok' })
      },
    }
    await textTurn(
      { get: () => backend },
      (r) => {
        receipts.push(r)
        catalog.record(r)
      },
      { pick: { ...pick, backendId: r.tool }, project: 'demo', prompt: 'hi', signal: new AbortController().signal },
    )
  }
  assert.equal(receipts.length, 8)
  const path = join(dir, 'ledger.jsonl')
  writeFileSync(path, receipts.map((r) => JSON.stringify(r)).join('\n'))
  const restart = new ActivityCatalog(activityHomes(dir, {}), dir)
  await restart.load(path)
  for (const current of [catalog, restart]) {
    await current.scan(true)
    await current.measure()
    assert.deepEqual(current.list({ limit: 150 }, []).rows, [])
    for (const row of before) assert.equal(await current.read(row.key, []), null)
    assert.equal(
      current.overview('all').total.total,
      records.reduce((n, r) => n + r.total, 0),
    )
  }
})
test('AC-01/02 a denied tool event aborts only the temporary turn and still bills reported usage', async () => {
  const receipts = []
  const adapter = {
    id: 'codex',
    isEnabled: () => true,
    async runTurn(c) {
      c.emit({ type: 'session_start', sessionId: 'private' })
      c.reportUsage({ session: 'private', key: 'one', model: 'a', counts: { total: 8 } })
      c.notifyBeforeTool('event', 'file', {})
      assert.equal(c.abortSignal.aborted, true)
      c.emit({ type: 'result', sessionId: 'private', result: 'should not show' })
    },
  }
  const outer = new AbortController()
  await assert.rejects(
    textTurn({ get: () => adapter }, (r) => receipts.push(r), {
      pick,
      signal: outer.signal,
      prompt: 'hello',
      project: 'demo',
    }),
    /tool/,
  )
  assert.equal(outer.signal.aborted, false)
  assert.equal(receipts.at(-1).samples[0].counts.total, 8)
})
test('AC-03/04/05 newly created team members keep assigned models, scopes, effort, independent briefs and unread notifications', async () => {
  const { service, prompts, created } = setup((_, n) => reply([plan, 'a', 'b', done][n - 1]))
  const targets = ['antigravity', 'codex'].map((backendId, i) => ({
    projectId: i ? 'front' : 'back',
    title: 'role' + i,
    pick: { ...pick, backendId, reasoningEffort: 'high' },
  }))
  await service.handle(start('team', { targets }))
  const d = (await settled(service)).discussions[0]
  assert.equal(d.state, 'done')
  assert.equal(created.length, 2)
  assert.notEqual(created[0].threadId, created[1].threadId)
  assert.deepEqual(
    prompts.slice(1, 3).map((p) => [p.project, p.pick.backendId, p.pick.reasoningEffort]),
    [
      ['back', 'antigravity', 'high'],
      ['front', 'codex', 'high'],
    ],
  )
  const inbox = await service.handle({ kind: 'inbox' })
  assert.deepEqual(inbox.discussions, [])
  assert.deepEqual(inbox.aside.turns, [])
  assert.ok(inbox.unread.includes(created[1].threadId))
  await service.handle({ kind: 'read', threadId: created[1].threadId })
  const next = await service.handle({ kind: 'inbox' })
  assert.equal(next.unread.includes(created[1].threadId), false)
  assert.ok(next.unread.includes(created[0].threadId))
})
test('AC-06 interrupted run cannot overwrite subsequent deliveries on a reopened workspace', async () => {
  let complete
  const { service, host, prompts } = setup(() => new Promise((r) => (complete = r)))
  const cmd = start('team')
  await service.handle(cmd)
  service.close()
  assert.equal(prompts[0].signal.aborted, true)
  const reopened = new Collaboration(host)
  assert.equal((await get(reopened)).discussions[0].reason, 'interrupted')
  const mail = start('mail')
  await reopened.handle(mail)
  complete(reply(plan))
  await new Promise((r) => setImmediate(r))
  const later = new Collaboration(host)
  const history = (await get(later)).discussions
  assert.deepEqual(
    history.map((d) => d.id),
    [mail.id, cmd.id],
  )
  assert.equal(history[1].reason, 'interrupted')
  await later.handle(cmd)
  assert.equal(prompts.length, 1)
})
test('AC-06 changed model blocks the next call and malformed moderator output remains readable', async () => {
  const changed = setup(() => {
    changed.state.threads[2].chatState.modelPick = { ...pick }
    return reply(plan)
  })
  await changed.service.handle(start('team'))
  assert.equal((await settled(changed.service)).discussions[0].reason, 'changed')
  assert.equal(changed.prompts.length, 1)
  const bad = setup(() => reply('incomplete proposal'))
  await bad.service.handle(start('team'))
  const d = (await settled(bad.service)).discussions[0]
  assert.equal(d.reason, 'format')
  assert.equal(d.lines.at(-1).kind, 'review')
  assert.equal(d.lines.at(-1).text, 'incomplete proposal')
  assert.equal(d.spent, 30)
})

test('AC-02 Codex disables inherited MCP entries without forwarding secrets and verifies all status pages before sending user input', async () => {
  const { textOnlyReady, textOnlyOptions, textOnlyArgs } = module.exports
  const { signal } = new AbortController()
  const config = await textOnlyOptions(
    {
      request: async (method) => {
        assert.equal(method, 'config/read')
        return {
          config: {
            mcp_servers: { demo: { enabled: true, env: { private: 'not-shared' } }, other: { enabled: true } },
          },
        }
      },
    },
    '/tmp',
    signal,
  )
  assert.deepEqual(config.config.mcp_servers, { demo: { enabled: false }, other: { enabled: false } })
  assert.equal(config.ephemeral, true)
  assert.deepEqual(config.environments, [])
  assert.ok(!JSON.stringify(config).includes('not-shared'))
  assert.ok(textOnlyArgs().includes('hooks'))
  await assert.rejects(textOnlyOptions({ request: async () => ({}) }, '/tmp', signal))
  const client = {
    request: async (method, params) => {
      assert.equal(method, 'mcpServerStatus/list')
      assert.equal(params.threadId, 'side')
      if (!params.cursor) return { data: [{ runtimeStatus: 'disabled' }], nextCursor: 'page2' }
      return { data: [{ runtimeStatus: 'starting' }] }
    },
  }
  await assert.rejects(textOnlyReady(client, 'side', signal))
  await assert.rejects(
    textOnlyReady(
      { request: async () => ({ data: [{ runtimeStatus: 'disabled', tools: { one: {} } }] }) },
      'side',
      signal,
    ),
  )
  await assert.rejects(textOnlyReady({ request: async () => ({ data: [], nextCursor: 'loop' }) }, 'side', signal))
  await textOnlyReady({ request: async () => ({ data: [{ runtimeStatus: 'disabled', tools: {} }] }) }, 'side', signal)
})

test('AC-03/06 failed inbox writes cannot deliver ghost messages, start models, or consume retry IDs', async () => {
  const { service, dir, prompts, created } = setup(() => assert.fail('no model may run'))
  const path = join(dir, 'thread-collaboration-v1.json.tmp')
  mkdirSync(path)
  const mail = start('mail')
  await assert.rejects(service.handle(mail), /storage/)
  await assert.rejects(service.handle(start('ask')), /storage/)
  await assert.rejects(
    service.handle(start('mail', { targets: [{ projectId: 'back', pick, title: 'new' }] })),
    /storage/,
  )
  assert.equal(created.length, 0)
  assert.equal(prompts.length, 0)
  assert.equal((await get(service)).discussions.length, 0)
  rmdirSync(path)
  await service.handle(mail)
  mkdirSync(path)
  const back = { kind: 'reply', threadId: 'b', id: id(), discussion: mail.id, text: 'reply' }
  await assert.rejects(service.handle(back), /storage/)
  await assert.rejects(service.handle({ kind: 'read', threadId: 'b' }), /storage/)
  const view = await get(service, 'b')
  assert.equal(view.discussions[0].lines.length, 1)
  assert.equal(view.unread.includes('b'), true)
  rmdirSync(path)
  await service.handle(back)
  assert.equal((await get(service)).discussions[0].lines.length, 2)
})
test('AC-06 malformed local records are not replayed or overwritten', () => {
  const { host, dir } = setup(() => assert.fail())
  const path = join(dir, 'thread-collaboration-v1.json')
  const invalid = JSON.stringify({ discussions: [{ state: 'running', lines: [] }], commands: {} })
  writeFileSync(path, invalid)
  assert.throws(() => new Collaboration(host), /storage/)
  assert.equal(readFileSync(path, 'utf8'), invalid)
})
test('AC-05 three independent participants receive separate assignments and one evidence review', async () => {
  const { service, prompts } = setup((_, n) =>
    reply([JSON.stringify({ criteria: 'color', tasks: ['A', 'B', 'C'] }), '1', '2', '3', done][n - 1]),
  )
  await service.handle(start('team', { targets: [destination(), destination('c'), destination('d')] }))
  const d = (await settled(service)).discussions[0]
  assert.equal(d.state, 'done')
  assert.equal(prompts.length, 5)
  assert.equal(d.lines.filter((l) => l.kind === 'task').length, 3)
  assert.equal(d.lines.filter((l) => l.kind === 'answer').length, 3)
})

test('旁聊登记失败不发出请求，最终用量记录写入失败仍能拿到回答和预算', async () => {
  for (const failAt of [1,2]) {
    let sent = false, records = 0, cleared = false, cwd
    const adapter = {
      id:'codex', isEnabled:() => true, resetThread:async () => { cleared = true },
      async runTurn(c) {
        cwd = c.cwd
        c.emit({type:'session_start',sessionId:'private'})
        sent = true
        c.reportUsage({session:'private',key:'receipt',counts:{total:123}})
        c.emit({type:'result',sessionId:'private',result:'完成'})
      },
    }
    const turn = textTurn({get:() => adapter}, () => {
      if (++records === failAt) throw new Error('disk unavailable')
    }, {pick, project:'test',prompt:'hi',signal:new AbortController().signal})
    if (failAt === 1) await assert.rejects(turn, /disk unavailable|storage/)
    else assert.deepEqual(await turn, { text:'完成', tokens:123 })
    assert.equal(sent, failAt === 2)
    assert.equal(cleared, true)
    assert.equal(existsSync(cwd), false)
  }
})
