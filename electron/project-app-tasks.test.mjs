import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './electron/project-app/tasks'; export { textTurn } from './electron/collaboration/turn'",
    resolveDir: process.cwd(),
  },
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const { ProjectAppTasks, textTurn } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
const pick = { backendId: 'codex', providerId: 'codex', anthropicModel: 'model-a' }
const backends = () => ({
  version: 1,
  backends: {
    'claude-code': { enabled: false },
    antigravity: { enabled: true, installed: false, defaultModel: 'unavailable', models: [] },
    codex: { enabled: true, installed: true, models: ['model-a'], discoveredModels: ['model-b'], defaultModel: 'model-a',
      executablePath: '/private/cli', extraArgs: ['--token', 'TOKEN_DO_NOT_LEAK'] },
  },
})

async function fixture(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'agentos-task-sdk-')))
  t.after(() => rm(dir, { force: true, recursive: true }))
  const root = join(dir, 'project')
  await mkdir(root)
  const make = (overrides = {}) => {
    const api = new ProjectAppTasks({
      root, project: 'Example', locale: 'en', settings: () => ({ providers: [], activeAnthropicModel: '', activeProviderId: '' }),
      backends, defaultPick: () => pick, preflight: () => undefined,
      confirm: async () => true, run: async () => ({ text: 'ok' }), ...overrides,
    })
    t.after(() => api.dispose())
    return {
      api,
      call: (method, ...args) => api.call('tasks.' + method, args),
    }
  }
  return { dir, root, make }
}

test('task catalog is projected from enabled tools and local skills only', async t => {
  const { dir, root, make } = await fixture(t)
  const base = join(root, '.agents', 'skills')
  const outside = join(dir, '.agents', 'skills', 'outside')
  await mkdir(join(base, 'summary'), { recursive: true })
  await mkdir(outside, { recursive: true })
  await writeFile(join(outside, 'SKILL.md'), '---\nname: outside\ndescription: SECRET\n---\nprivate')
  await symlink(outside, join(base, 'alias'), 'dir')
  await symlink(join(outside, 'SKILL.md'), join(base, 'alias.md'))
  await link(join(outside, 'SKILL.md'), join(base, 'hard.md'))
  await symlink(join(dir, '.agents'), join(root, '.claude'), 'dir')
  await writeFile(join(base, 'summary', 'SKILL.md'), '---\nname: summary\ndescription: Short summary\n---\nprivate body')
  await writeFile(join(base, 'translate.md'), 'Translate these words.')
  await writeFile(join(base, 'huge.md'), 'A'.repeat(65536))
  const { call } = make()
  const catalog = await call('capabilities')
  assert.deepEqual(catalog, {
    skills: [{ command: 'summary', description: 'Short summary' }, { command: 'translate', description: '' }],
    models: ['model-a', 'model-b'],
  })
  assert.doesNotMatch(JSON.stringify(catalog), /TOKEN|private|outside|SECRET/)
  for (const name of ['outside', '../outside', 'alias', 'hard', 'huge']) {
    await assert.rejects(call('run', 'go', name))
  }
})

test('confirmed text uses the reviewed skill snapshot, no ordinary thread, tools, or inherited cwd', async t => {
  const { root, make } = await fixture(t)
  const base = join(root, '.claude', 'skills')
  await mkdir(base, { recursive: true })
  await writeFile(join(base, 'summary.md'), '---\nname: summary\n---\nSummarize in Spanish')
  const inspected = {}
  const adapter = {
    id: 'codex',
    isEnabled: () => true,
    async runTurn(context) {
      inspected.cwd = context.cwd
      inspected.textOnly = context.textOnly
      inspected.thread = context.threadId
      inspected.denied = (await context.requestPermission({})).behavior
      inspected.allowed = (await context.checkRuntimeMutation('write', {})).allowed
      inspected.prompt = context.prompt
      context.emit({ type: 'session_start', sessionId: 'isolated' })
      context.emit({ type: 'assistant_delta', text: 'ho' })
      context.emit({ type: 'result', result: 'hola' })
    },
  }
  const receipts = []
  const { call } = make({
    confirm: async (title, detail) => {
      inspected.detail = detail
      await writeFile(join(base, 'summary.md'), 'Changed after review')
      return true
    },
    run: request => textTurn({ get: () => adapter }, receipt => receipts.push(receipt), request),
  })
  const task = await call('run', 'hello', '/summary')
  assert.equal(task.state, 'running')
  await tick()
  assert.deepEqual(await call('get', task.id), { id: task.id, state: 'completed', text: 'hola' })
  assert.match(inspected.detail, /model-a/)
  assert.ok(inspected.detail.endsWith(inspected.prompt))
  assert.match(inspected.prompt, /Summarize in Spanish/)
  assert.match(inspected.prompt, /hello/)
  assert.doesNotMatch(inspected.prompt, /Changed after review/)
  assert.equal(inspected.textOnly, true)
  assert.equal(inspected.denied, 'deny')
  assert.equal(inspected.allowed, false)
  assert.notEqual(inspected.cwd, root)
  assert.equal(existsSync(inspected.cwd), false)
  assert.match(inspected.thread, /^side-/)
  assert.ok(receipts.length > 0)
  assert.equal(receipts[0].project, 'Example')
})

test('rejects unknown operations, bad prompts, unapproved calls, invalidated models and preflight failures', async t => {
  const { make } = await fixture(t)
  let runs = 0, approvals = 0
  const run = async () => { runs++; return { text: 'incorrect' } }
  const { call } = make({ run, confirm: async () => { approvals++; return false } })
  for (const args of [['run', ' '], ['run', 'a'.repeat(8001)], ['run', '\0'], ['run', 'text', { skill: 'x' }],
    ['run', 'text', undefined, pick], ['get', 9], ['capabilities', 'secret'], ['constructor'], ['approve', 'task']]) {
    await assert.rejects(call(...args))
  }
  assert.equal(approvals, 0)
  await assert.rejects(call('run', 'text'), /declined/)
  assert.equal(approvals, 1)
  let selected = pick
  const changed = make({ run, defaultPick: () => selected,
    confirm: async () => { selected = { ...pick, anthropicModel: 'model-b' }; return true } })
  await assert.rejects(changed.call('run', 'test'), /changed/)
  const invalid = make({ run, defaultPick: () => ({ ...pick, anthropicModel: 'disabled' }) })
  await assert.rejects(invalid.call('run', 'test'), /available project model/)
  const stopped = make({ run, preflight: () => 'TOKEN_DO_NOT_LEAK' })
  await assert.rejects(stopped.call('run', 'test'), /changed or unavailable/)
  const broken = make({ run, preflight: () => { throw new Error('TOKEN_DO_NOT_LEAK') } })
  await assert.rejects(broken.call('run', 'test'), /Task unavailable/)
  assert.equal(runs, 0)
})

test('only one confirmation is pending and a late approval cannot outlive a page', async t => {
  const { make } = await fixture(t)
  const approved = Promise.withResolvers()
  let runs = 0
  const { call, api } = make({
    confirm: async () => approved.promise,
    run: async () => { runs++; return { text: 'incorrect' } },
  })
  const promise = call('run', 'first')
  await assert.rejects(call('run', 'second'), /current task/)
  api.dispose()
  approved.resolve(true)
  await assert.rejects(promise, /closed/)
  await assert.rejects(call('capabilities'), /closed/)
  assert.equal(runs, 0)
})

test('task previews, cancellation, errors and retries are isolated by session', async t => {
  const { make } = await fixture(t)
  const requests = []
  const { api, call } = make({ run: request => {
    const deferred = Promise.withResolvers()
    requests.push({ ...request, ...deferred })
    return deferred.promise
  } })
  const other = make()
  const first = await call('run', 'first request')
  requests[0].preview('partial')
  assert.equal((await call('get', first.id)).text, 'partial')
  assert.equal(first.text, '')
  await assert.rejects(other.call('get', first.id), /not found/)
  await assert.rejects(other.call('cancel', first.id), /not found/)
  await assert.rejects(call('run', 'concurrent request'), /current task/)
  const cancelled = await call('cancel', first.id)
  assert.equal(cancelled.state, 'cancelled')
  assert.equal(requests[0].signal.aborted, true)
  const failed = await call('run', 'second')
  requests[0].preview('late')
  requests[0].resolve({ text: 'late' })
  await tick()
  assert.deepEqual(await call('get', first.id), cancelled)
  assert.equal((await call('get', failed.id)).state, 'running')
  requests[1].reject(new Error('TOKEN_DO_NOT_LEAK'))
  await tick()
  const result = await call('get', failed.id)
  assert.equal(result.state, 'failed')
  assert.doesNotMatch(result.text, /TOKEN/)
  const retried = await call('run', 'retry')
  requests[2].resolve({ text: 'ok' })
  await tick()
  assert.equal((await call('get', retried.id)).text, 'ok')
  const pending = await call('run', 'last')
  api.dispose()
  assert.equal(requests[3].signal.aborted, true)
  await assert.rejects(call('get', pending.id), /closed/)
})

test('tool attempts fail closed in the host text-only turn and disposal during preflight prevents dispatch', async t => {
  const { make } = await fixture(t)
  let attempted = false
  const adapter = {
    id: 'codex', isEnabled: () => true,
    async runTurn(context) {
      attempted = true
      context.notifyBeforeTool('preview', 'read', {})
      context.emit({ type: 'result', result: 'ignored after tool' })
    },
  }
  const normal = make({ run: request => textTurn({ get: () => adapter }, () => {}, request) })
  const failed = await normal.call('run', 'try a tool')
  await tick()
  assert.equal(attempted, true)
  const result = await normal.call('get', failed.id)
  assert.equal(result.state, 'failed')
  assert.doesNotMatch(result.text, /ignored after tool/)
  const preflight = Promise.withResolvers()
  let calls = 0
  const closed = make({ preflight: () => preflight.promise, run: async () => { calls++; return { text: 'bad' } } })
  const pending = closed.call('run', 'pending task')
  await tick()
  closed.api.dispose()
  preflight.resolve(undefined)
  await assert.rejects(pending, /closed/)
  assert.equal(calls, 0)
})

test('history and reply lengths are bounded, final tasks cannot be cancelled into other states', async t => {
  const { make } = await fixture(t)
  const { call } = make({ run: async () => ({ text: 'a'.repeat(26000) }) })
  const first = await call('run', 'first')
  await tick()
  const complete = await call('cancel', first.id)
  assert.equal(complete.state, 'completed')
  assert.equal(complete.text.length, 24000)
  for (let i = 0; i < 32; i++) await call('run', 'next')
  await assert.rejects(call('get', first.id), /not found/)
})

test('explicit skill arguments support quoting, literal dollar signs and bounded expansion', async t => {
  const { root, make } = await fixture(t)
  const folder = join(root, '.agents', 'skills')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'greet.md'), 'Hello $1, literal $2, complete $ARGUMENTS.')
  await writeFile(join(folder, 'huge.md'), '$ARGUMENTS '.repeat(100))
  const sent = []
  const { call } = make({ run: async request => { sent.push(request.prompt); return { text: 'ok' } } })
  await call('run', '"Ada Lovelace" $1', 'greet')
  assert.ok(sent[0].includes('Hello Ada Lovelace, literal $1, complete "Ada Lovelace" $1.'))
  await assert.rejects(call('run', 'x'.repeat(1000), 'huge'), /too long/)
  assert.equal(sent.length, 1)
})
