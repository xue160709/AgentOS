import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const testDir = dirname(fileURLToPath(import.meta.url))
function load(modulePath, cache = new Map()) {
  const file = resolve(modulePath); const cached = cache.get(file); if (cached) return cached.exports
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }, fileName: file })
  const module = { exports: {} }; cache.set(file, module)
  Function('exports', 'module', 'require', outputText)(module.exports, module, (specifier) => specifier.startsWith('.') && existsSync(resolve(dirname(file), `${specifier}.ts`)) ? load(resolve(dirname(file), `${specifier}.ts`), cache) : require(specifier))
  return module.exports
}

function projectWorkspace() { return { workspaceRevision: 0, activeProjectId: 'p1', activeThreadId: '', projects: [{ id: 'p1', name: 'Project', path: '/projects/p1', createdAt: 1, updatedAt: 1 }], threads: [], sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: ['p1'] }, runtimeDefinitions: [], workspaceTabs: [], activeWorkspaceTabId: '', projectHomeViewModes: {}, localAppDefinitions: [], localAppTabs: [], activeLocalAppTabId: '' } }
function runtimeWorkspace(threads = []) { return { schemaVersion: 1, runtimeThreadRevision: 0, runtimeDevelopmentThreads: threads } }
function scope(runtimeScopeId, overrides = {}) { const project = runtimeScopeId.startsWith('project:'); return { runtimeScopeId, runtimeDefinitionId: project ? 'rd-project' : runtimeScopeId.slice('workspace:'.length), runtimeOwner: project ? { kind: 'project', projectId: runtimeScopeId.slice('project:'.length) } : { kind: 'workspace' }, cwd: project ? `/projects/${runtimeScopeId.slice('project:'.length)}` : `/runtimes/${runtimeScopeId.slice('workspace:'.length)}`, runtimeRoot: project ? `/projects/${runtimeScopeId.slice('project:'.length)}/.agentos` : `/runtimes/${runtimeScopeId.slice('workspace:'.length)}`, routeGeneration: 3, developmentGeneration: 7, ...overrides } }
function authority(runtimeScopeId, overrides = {}) { return { runtimeScopeId, routeGeneration: 3, developmentGeneration: 7, ownerWebContentsId: 50, ...overrides } }

function deferred() {
  let resolve; let reject
  const promise = new Promise((onResolve, onReject) => { resolve = onResolve; reject = onReject })
  return { promise, resolve, reject }
}

class FakeClock {
  constructor() { this.value = 0; this.next = 0; this.tasks = new Map() }
  now = () => this.value
  set = (callback, delay) => { const id = ++this.next; this.tasks.set(id, { at: this.value + delay, callback }); return id }
  clear = (id) => this.tasks.delete(id)
  async flush() { for (let index = 0; index < 8; index += 1) await Promise.resolve() }
  async advance(ms) {
    const end = this.value + ms
    while (true) {
      const due = [...this.tasks.entries()].filter(([, task]) => task.at <= end).sort((left, right) => left[1].at - right[1].at)[0]
      if (!due) break
      this.tasks.delete(due[0]); this.value = due[1].at; due[1].callback(); await this.flush()
    }
    this.value = end; await this.flush()
  }
}

function harness(options = {}) {
  const { ChatBrokerCore } = load(resolve(testDir, './chat-broker-core.ts'))
  const { ProjectChatBroker } = load(resolve(testDir, './project-chat-broker.ts'))
  const { RuntimeChatBroker } = load(resolve(testDir, './runtime-chat-broker.ts'))
  let projects = projectWorkspace(); let runtimes = runtimeWorkspace(); let id = 0
  const resolved = new Map([['project:p1', scope('project:p1')], ['workspace:w1', scope('workspace:w1')], ['workspace:w2', scope('workspace:w2')]])
  const runner = { submitted: [], cancelled: [], reset: [], rewound: [], submit(payload) { this.submitted.push(payload); return options.runnerSubmit?.(payload, this) ?? { requestId: `request-${this.submitted.length}` } }, async cancel(id) { this.cancelled.push(id) }, async answerPermissionRequest() {}, async resetThread(id) { this.reset.push(id) }, async rewindFiles(payload) { this.rewound.push(payload); return { ok: true, changeSetId: payload.changeSetId } }, setRuntimeEditHook() {} }
  const core = new ChatBrokerCore({ runner, now: (() => { let now = 100; return () => ++now })() })
  const project = new ProjectChatBroker({ core, runner, store: { read: () => projects, save: async (next) => (projects = next) }, createId: (prefix) => `${prefix}-${++id}` })
  const events = []
  const runtime = new RuntimeChatBroker({ core, runner, permissionMode: options.permissionMode, preflight: options.preflight, prepare:options.prepare, store: { read: () => runtimes, save: async (next, expected) => { options.onSave?.(next); assert.equal(expected, runtimes.runtimeThreadRevision); runtimes = { schemaVersion: 1, runtimeThreadRevision: runtimes.runtimeThreadRevision + 1, runtimeDevelopmentThreads: next.runtimeDevelopmentThreads }; return runtimes } }, resolveScope: (id) => resolved.get(id) ?? null, createId: (prefix) => `${prefix}-${++id}`, broadcast: (event) => events.push(event), promptOwnerCandidates: () => [50], developmentCoordinator: options.developmentCoordinator })
  return { core, project, runtime, runner, events, resolved, projects: () => projects, runtimes: () => runtimes }
}

test('UX-01 a rejected creation prompt is retryable and never claims a new model or an accepted message', async () => {
  const h = harness({ runnerSubmit: (_input, runner) => {
    if (runner.submitted.length === 1) throw Error('submit rejected')
    return { requestId: 'accepted' }
  } })
  const caller = authority('project:p1')
  h.resolved.get('project:p1').runtimeDefinitionId = undefined
  const created = await h.runtime.createThread(caller, { title: 'Create' }, 'app-command')
  const input = { threadId: created.value.threadId, text: 'Create this page', modelPick: { backendId: 'codex', providerId: 'codex', anthropicModel: 'fixture' } }
  const gate = deferred()
  let projectBusy = false
  const waitForProjectTask = h.core.enqueue(async () => { await gate.promise; projectBusy = true })
  const queued = h.runtime.submitRun(caller, input, { creation: true, canStart: () => !projectBusy })
  gate.resolve()
  await waitForProjectTask
  assert.equal((await queued).error.code, 'thread-busy')
  assert.equal(h.runner.submitted.length, 0)
  assert.deepEqual(h.runtimes().runtimeDevelopmentThreads[0].chatState.items, [])
  const rejected = await h.runtime.submitRun(caller, input, { creation: true })
  assert.equal(rejected.ok, false)
  const thread = h.runtimes().runtimeDevelopmentThreads[0]
  assert.equal(thread.creationSource.kind, 'app-command')
  assert.deepEqual(thread.chatState.items, [])
  assert.equal(thread.chatState.modelPick, undefined)
  assert.equal(h.project.projectBusy('p1'), false)
  assert.equal((await h.runtime.submitRun(caller, input, { creation: true })).ok, true)
  assert.equal(h.runtimes().runtimeDevelopmentThreads[0].chatState.items.length, 1)
  assert.deepEqual(h.runner.submitted[1].modelPick, input.modelPick)
})

test('AC-CMP-03 project and Runtime submit the selected excerpt once and persist display metadata only', async () => {
  for (const runtime of [true, false]) {
    const h = harness()
    const caller = authority('project:p1')
    const created = runtime ? await h.runtime.createThread(caller, {title:'Quote'})
      : await h.project.createThread({projectId:'p1',title:'Quote',source:'user'})
    const attachment = { id:'chat-ref-1', kind:'text', name:'Quoted.txt', mimeType:'text/plain', size:12, text:'excerpt-only', preview:'One message' }
    const input = { threadId:created.value.threadId, text:'Use this', attachments:[attachment] }
    const sent = runtime ? await h.runtime.submitRun(caller, input) : await h.project.submitRun({projectId:'p1', ...input})
    assert.equal(sent.ok,true)
    assert.equal(h.runner.submitted[0].attachments[0].text,'excerpt-only')
    const state = runtime ? h.runtimes().runtimeDevelopmentThreads[0] : h.projects().threads[0]
    assert.equal(state.chatState.items[0].attachments[0].preview,'One message')
    assert.ok(!JSON.stringify(state).includes('excerpt-only'))
  }
})

test('Runtime facade registers only the development coordinator and rejects submit after exit', async () => {
  const lifecycle = []; let accepting = true
  const developmentCoordinator = {
    canSubmit: () => accepting,
    registerAcceptedRun: (input) => { lifecycle.push(['accepted', input]); return true },
    markPromptWaiting: (input) => { lifecycle.push(['waiting', input]); return true },
    markPromptResolved: (input) => { lifecycle.push(['resolved', input]); return true },
    markRunTerminal: (input) => { lifecycle.push(['terminal', input]); return true },
  }
  const h = harness({ developmentCoordinator })
  const created = await h.runtime.createThread(authority('workspace:w1'), { title: 'Runtime only' })
  const submitted = await h.runtime.submitRun(authority('workspace:w1'), { threadId: created.value.threadId, text: 'change' })
  assert.equal(lifecycle[0][0], 'accepted')
  assert.equal(lifecycle[0][1].developmentGeneration, 7)
  h.core.publish({ type: 'permission_request', requestId: submitted.value.requestId, permissionRequestId: 'prompt-1', toolUseId: 'tool-1', toolName: 'Write' }); await h.core.idle()
  assert.equal(lifecycle.some(([kind]) => kind === 'waiting'), true)
  h.core.publish({ type: 'cancelled', requestId: submitted.value.requestId }); await h.core.idle()
  assert.equal(lifecycle.some(([kind]) => kind === 'resolved'), true)
  assert.equal(lifecycle.some(([kind]) => kind === 'terminal'), true)
  accepting = false
  const rejected = await h.runtime.submitRun(authority('workspace:w1'), { threadId: created.value.threadId, text: 'too late' })
  assert.equal(rejected.error.code, 'thread-busy')
  assert.equal(h.runner.submitted.length, 1)

  const projectThread = await h.project.createThread({ projectId: 'p1', title: 'Project', source: 'user' })
  const projectSubmit = await h.project.submitRun({ projectId: 'p1', threadId: projectThread.value.threadId, text: 'ordinary project prompt' })
  assert.equal(projectSubmit.ok, true)
  assert.equal(lifecycle.filter(([kind]) => kind === 'accepted').length, 1, 'Project submit never enters Runtime coordinator authority')
})

test('delayed Runner is owned before exit and settles exactly once after accepted mutation terminal', async () => {
  const delayed = deferred(); const intents = []; const clock = new FakeClock(); let operation = 0
  const { RuntimeDevelopmentCoordinator } = load(resolve(testDir, './runtime-development-coordinator.ts'))
  const coordinator = new RuntimeDevelopmentCoordinator({
    now: clock.now,
    setTimer: clock.set,
    clearTimer: clock.clear,
    fingerprint: async () => 'changed',
    intent: (intent) => { intents.push(intent) },
    createOperationId: () => `operation-${++operation}`,
  })
  coordinator.open({ ...authority('workspace:w1'), runtimeDefinitionId: 'w1', entryFingerprint: 'entry', saveCapability: 'static' })
  coordinator.ready(authority('workspace:w1'))
  const h = harness({ developmentCoordinator: coordinator, runnerSubmit: () => delayed.promise })
  const created = await h.runtime.createThread(authority('workspace:w1'), { title: 'Delayed' })
  const submitting = h.runtime.submitRun(authority('workspace:w1'), { threadId: created.value.threadId, text: 'change' })
  for (let index = 0; index < 8 && h.runner.submitted.length === 0; index += 1) await Promise.resolve()
  assert.equal(h.runner.submitted.length, 1)
  assert.equal(coordinator.snapshot('workspace:w1').activeRunCount, 1)
  coordinator.requestExit(authority('workspace:w1'))
  assert.equal(coordinator.snapshot('workspace:w1').phase, 'exit_requested')
  assert.equal(intents.length, 0, 'pending Runner acceptance blocks settle/save')
  await clock.advance(31_000)
  assert.equal(coordinator.snapshot('workspace:w1').phase, 'exit_requested', 'submit latency is not charged to the settle timeout')
  assert.equal(intents.length, 0, 'delayed acceptance still cannot settle/save')

  delayed.resolve({ requestId: 'accepted-delayed' })
  const accepted = await submitting
  assert.equal(accepted.ok, true)
  coordinator.beforeTool({ requestId: 'accepted-delayed', toolUseId: 'write', toolName: 'Write' })
  coordinator.afterTool({ requestId: 'accepted-delayed', toolUseId: 'write', toolName: 'Write', succeeded: true, hasProjectDiff: true })
  h.core.publish({ type: 'result', requestId: 'accepted-delayed', sessionId: 'session', result: 'ok' })
  await h.core.idle()
  await clock.flush()
  await clock.advance(1_500)
  const save = intents.find((item) => item.type === 'save')
  assert.ok(save)
  assert.equal(intents.filter((item) => item.type === 'save').length, 1)
  assert.equal(coordinator.completeSave(save, 'saved'), true)
  h.core.publish({ type: 'result', requestId: 'accepted-delayed', sessionId: 'late', result: 'late' })
  await h.core.idle()
  assert.equal(intents.filter((item) => item.type === 'save').length, 1)
  assert.equal(intents.filter((item) => item.type === 'closed').length, 1)
})

test('Runner rejection clears submitting authority and never saves a failed partial run', async () => {
  const delayed = deferred(); const intents = []; const clock = new FakeClock()
  const { RuntimeDevelopmentCoordinator } = load(resolve(testDir, './runtime-development-coordinator.ts'))
  const coordinator = new RuntimeDevelopmentCoordinator({ now: clock.now, setTimer: clock.set, clearTimer: clock.clear, fingerprint: async () => 'entry', intent: (intent) => { intents.push(intent) } })
  coordinator.open({ ...authority('workspace:w1'), runtimeDefinitionId: 'w1', entryFingerprint: 'entry', saveCapability: 'static' })
  coordinator.ready(authority('workspace:w1'))
  const h = harness({ developmentCoordinator: coordinator, runnerSubmit: () => delayed.promise })
  const created = await h.runtime.createThread(authority('workspace:w1'), { title: 'Rejected' })
  const submitting = h.runtime.submitRun(authority('workspace:w1'), { threadId: created.value.threadId, text: 'fails' })
  for (let index = 0; index < 8 && h.runner.submitted.length === 0; index += 1) await Promise.resolve()
  coordinator.requestExit(authority('workspace:w1'))
  delayed.reject(new Error('submit rejected'))
  const rejected = await submitting
  assert.equal(rejected.error.code, 'sdk-submit-failed')
  assert.equal(coordinator.snapshot('workspace:w1').activeRunCount, 0)
  await clock.flush()
  await clock.advance(1_500)
  assert.equal(coordinator.snapshot('workspace:w1').phase, 'closed')
  assert.equal(intents.filter((item) => item.type === 'save').length, 0)
  assert.equal(intents.filter((item) => item.type === 'closed').length, 1)
})

test('accepted registration failure cancels the orphan Runner and preserves the generation fence', async () => {
  const delayed = deferred()
  const { RuntimeDevelopmentCoordinator } = load(resolve(testDir, './runtime-development-coordinator.ts'))
  const coordinator = new RuntimeDevelopmentCoordinator({ fingerprint: async () => 'entry' })
  coordinator.open({ ...authority('workspace:w1'), runtimeDefinitionId: 'w1', entryFingerprint: 'entry', saveCapability: 'static' })
  coordinator.ready(authority('workspace:w1'))
  const h = harness({ developmentCoordinator: coordinator, runnerSubmit: () => delayed.promise })
  const created = await h.runtime.createThread(authority('workspace:w1'), { title: 'Fence' })
  const submitting = h.runtime.submitRun(authority('workspace:w1'), { threadId: created.value.threadId, text: 'stale acceptance' })
  for (let index = 0; index < 8 && h.runner.submitted.length === 0; index += 1) await Promise.resolve()
  assert.equal(coordinator.reenter('workspace:w1').developmentGeneration, 8)
  h.resolved.set('workspace:w1', scope('workspace:w1', { developmentGeneration: 8 }))
  delayed.resolve({ requestId: 'orphan-run' })
  const rejected = await submitting
  assert.equal(rejected.error.code, 'sdk-submit-failed')
  assert.deepEqual(h.runner.cancelled, ['orphan-run'])
  assert.equal(coordinator.snapshot('workspace:w1').activeRunCount, 0)
  h.core.publish({ type: 'assistant_delta', requestId: 'orphan-run', messageId: 'late', text: 'must not persist' })
  await h.core.idle()
  assert.equal(JSON.stringify(h.runtimes()).includes('must not persist'), false)
})

test('reenter rebases an owned waiting prompt to the new development generation', async () => {
  const h = harness()
  const created = await h.runtime.createThread(authority('workspace:w1'), { title: 'Prompt' })
  const submitted = await h.runtime.submitRun(authority('workspace:w1'), { threadId: created.value.threadId, text: 'ask' })
  h.core.publish({ type: 'permission_request', requestId: submitted.value.requestId, permissionRequestId: 'prompt-reenter', toolUseId: 'tool', toolName: 'Write' }); await h.core.idle()
  h.resolved.set('workspace:w1', scope('workspace:w1', { developmentGeneration: 8 }))
  h.runtime.rebaseDevelopmentGeneration('workspace:w1', 3, 7, 8)
  const answered = await h.runtime.answerPrompt(authority('workspace:w1', { developmentGeneration: 8 }), { threadId: created.value.threadId, requestId: submitted.value.requestId, promptId: 'prompt-reenter', response: { permissionRequestId: 'prompt-reenter', behavior: 'allow' } })
  assert.equal(answered.ok, true)
  assert.equal((await h.runtime.getSnapshot(authority('workspace:w1', { developmentGeneration: 8 }))).value.pendingPrompts.length, 0)
})

test('Project and Runtime facades share one core while keeping durable collections partitioned', async () => {
  const h = harness(); const created = await h.runtime.createThread(authority('project:p1'), { title: 'New thread' }); assert.equal(created.ok, true)
  const submitted = await h.runtime.submitRun(authority('project:p1'), { threadId: created.value.threadId, text: 'update runtime' }); assert.equal(submitted.ok, true)
  assert.equal(h.runner.submitted[0].cwd, '/projects/p1'); assert.equal(h.runner.submitted[0].runtimeRoot, '/projects/p1/.agentos'); assert.equal(h.runner.submitted[0].projectRuntimePrompt, true)
  assert.equal(h.projects().threads.length, 0); assert.equal((await h.project.getSnapshot('p1')).value.threads.length, 0)
  h.core.publish({ type: 'assistant_delta', requestId: submitted.value.requestId, messageId: 'assistant-1', text: 'done' }); h.core.publish({ type: 'result', requestId: submitted.value.requestId, sessionId: 'session-1', result: 'done' }); await h.core.idle()
  const runtimeThread = h.runtimes().runtimeDevelopmentThreads[0]; assert.equal(runtimeThread.chatState.sessionId, 'session-1'); assert.equal(runtimeThread.chatState.items.filter((item) => item.role === 'assistant').length, 1)
  assert.equal(h.projects().threads.length, 0, 'Runtime events never enter the Project collection')
})

test('Runtime scope authority rejects cross-scope threads, stale generations, and invalid roots', async () => {
  const h = harness(); const one = await h.runtime.createThread(authority('workspace:w1'), { title: 'One' }); const two = await h.runtime.createThread(authority('workspace:w2'), { title: 'Two' })
  assert.equal((await h.runtime.submitRun(authority('workspace:w1'), { threadId: two.value.threadId, text: 'spoof' })).error.code, 'thread-not-found')
  assert.equal((await h.runtime.submitRun(authority('workspace:w1', { routeGeneration: 2 }), { threadId: one.value.threadId, text: 'stale' })).error.code, 'runtime-scope-stale')
  h.resolved.set('workspace:w1', scope('workspace:w1', { runtimeRoot: '/outside' }))
  assert.equal((await h.runtime.submitRun(authority('workspace:w1'), { threadId: one.value.threadId, text: 'escape' })).error.code, 'runtime-root-invalid')
  assert.equal(h.runner.submitted.length, 0)
})

test('accepted route freezes both generations and late or terminal events cannot cross the fence', async () => {
  const h = harness(); const created = await h.runtime.createThread(authority('workspace:w1'), { title: 'Thread' }); const submitted = await h.runtime.submitRun(authority('workspace:w1'), { threadId: created.value.threadId, text: 'first' })
  h.resolved.set('workspace:w1', scope('workspace:w1', { routeGeneration: 4, developmentGeneration: 8 }))
  h.core.publish({ type: 'assistant_delta', requestId: submitted.value.requestId, messageId: 'late', text: 'must drop' }); await h.core.idle()
  assert.equal(JSON.stringify(h.runtimes()).includes('must drop'), false)
  h.resolved.set('workspace:w1', scope('workspace:w1'))
  const second = await h.runtime.createThread(authority('workspace:w1'), { title: 'Second' }); const accepted = await h.runtime.submitRun(authority('workspace:w1'), { threadId: second.value.threadId, text: 'second' })
  h.core.publish({ type: 'result', requestId: accepted.value.requestId, sessionId: 's2', result: 'ok' }); await h.core.idle(); h.core.publish({ type: 'assistant_delta', requestId: accepted.value.requestId, messageId: 'late-2', text: 'after terminal' }); await h.core.idle()
  assert.equal(JSON.stringify(h.runtimes()).includes('after terminal'), false)
})

test('Runtime file diff keeps only reliable files inside runtimeRoot', async () => {
  const h = harness(); const created = await h.runtime.createThread(authority('project:p1'), { title: 'Diff' }); const submitted = await h.runtime.submitRun(authority('project:p1'), { threadId: created.value.threadId, text: 'change' })
  h.core.publish({ type: 'file_diff', requestId: submitted.value.requestId, changeSetId: 'c1', checkpointId: 'cp1', files: [{ relativePath: '.agentos/index.ts', status: 'modified', additions: 1, deletions: 0, hunks: [] }, { relativePath: 'secret.txt', status: 'modified', additions: 1, deletions: 0, hunks: [] }] }); await h.core.idle()
  const diff = h.runtimes().runtimeDevelopmentThreads[0].chatState.items.find((item) => item.type === 'file_diff')
  assert.deepEqual(diff.files.map((file) => file.relativePath), ['.agentos/index.ts'])
  h.core.publish({type:'file_diff',requestId:submitted.value.requestId,changeSetId:'c1',replaceFiles:true,
    files:[{relativePath:'outside.txt',status:'modified',additions:1,deletions:0,hunks:[]}]})
  await h.core.idle()
  assert.equal(h.runtimes().runtimeDevelopmentThreads[0].chatState.items.some(item=>item.type==='file_diff'),false)
})

test('removed Runtime remains readable and archivable but cannot create or submit', async () => {
  const h = harness(); const created = await h.runtime.createThread(authority('workspace:w1'), { title: 'History' }); h.resolved.set('workspace:w1', scope('workspace:w1', { available: false }))
  const snapshot = await h.runtime.getSnapshot(authority('workspace:w1')); assert.equal(snapshot.ok, true); assert.equal(snapshot.value.scopeAvailable, false); assert.equal(snapshot.value.threads.length, 1)
  assert.equal((await h.runtime.createThread(authority('workspace:w1'), { title: 'No' })).error.code, 'runtime-scope-unavailable')
  assert.equal((await h.runtime.submitRun(authority('workspace:w1'), { threadId: created.value.threadId, text: 'No' })).error.code, 'runtime-scope-unavailable')
  assert.equal((await h.runtime.archiveThread(authority('workspace:w1'), { threadId: created.value.threadId })).ok, true)
})

test('disposing one facade only unregisters that facade and never disposes the shared runner', async () => {
  const h = harness(); h.runtime.dispose()
  const created = await h.project.createThread({ projectId: 'p1', title: 'Project survives', source: 'user' }); assert.equal(created.ok, true)
  const { RuntimeChatBroker } = load(resolve(testDir, './runtime-chat-broker.ts'))
  let state = runtimeWorkspace(); const replacement = new RuntimeChatBroker({ core: h.core, store: { read: () => state, save: async (next) => (state = { schemaVersion: 1, runtimeThreadRevision: state.runtimeThreadRevision + 1, runtimeDevelopmentThreads: next.runtimeDevelopmentThreads }) }, resolveScope: (id) => h.resolved.get(id) ?? null })
  assert.equal((await replacement.createThread(authority('workspace:w1'), { title: 'Runtime returns' })).ok, true); replacement.dispose()
})

test('Runner mutation fence rejects traversal and symlink escapes without treating Bash as OS sandboxed', async () => {
  const { runtimeMutationTargetAllowed } = load(resolve(testDir, './chat-broker-core.ts'))
  const root = await mkdtemp(join(tmpdir(), 'runtime-root-')); const outside = await mkdtemp(join(tmpdir(), 'runtime-outside-'))
  try {
    await mkdir(join(root, 'src')); await symlink(outside, join(root, 'linked-outside'))
    assert.equal(await runtimeMutationTargetAllowed(root, 'Write', { file_path: join(root, 'src', 'new.ts') }), true)
    assert.equal(await runtimeMutationTargetAllowed(root, 'Edit', { file_path: join(outside, 'secret.ts') }), false)
    assert.equal(await runtimeMutationTargetAllowed(root, 'NotebookEdit', { notebook_path: '../escape.ipynb' }), false)
    assert.equal(await runtimeMutationTargetAllowed(root, 'Write', { file_path: join(root, 'linked-outside', 'escape.ts') }), false)
    assert.equal(await runtimeMutationTargetAllowed(root, 'Bash', { command: 'anything' }), true, 'Bash remains governed by app-global permission, not a claimed OS sandbox')
  } finally { await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }) }
})

test('AC-HARNESS-005/009/012 Runtime reports effective permission, preserves binding and ignores stale history',async()=>{
  let enabled=true
  const h=harness({permissionMode:()=> 'bypassPermissions',preflight:()=>enabled?undefined:'disabled'})
  const auth=authority('workspace:w1')
  const {value:{threadId}}=await h.runtime.createThread(auth,{title:'test'})
  const modelPick={backendId:'codex',providerId:'codex',anthropicModel:'same'}
  const first=await h.runtime.submitRun(auth,{threadId,modelPick,text:'marker'})
  assert.equal(h.runner.submitted[0].permissionMode,'default')
  h.core.publish({type:'session_start',requestId:first.value.requestId,backendId:'codex',sessionId:'resume',model:'same'})
  h.core.publish({type:'result',requestId:first.value.requestId,sessionId:'resume',result:'ok'})
  await h.core.idle()
  const snap=(await h.runtime.getSnapshot(auth)).value
  assert.equal(snap.permissionMode,'default')
  assert.equal(snap.threads[0].chatState.sessionId,undefined)
  enabled=false
  assert.equal((await h.runtime.submitRun(auth,{threadId,modelPick,text:'second'})).ok,false)
  assert.equal(h.runner.submitted.length,1)
  enabled=true
  const next=await h.runtime.submitRun(auth,{threadId,modelPick,text:'second',handoffContext:'stale'})
  assert.equal(next.ok,true)
  assert.equal(h.runner.submitted[1].sessionId,'resume')
  assert.equal(h.runner.submitted[1].handoffContext,undefined)
  assert.match(h.runner.submitted[1].retryHandoffContext,/marker/)
})

test('AC-HARNESS-006 Runtime legacy Claude history cannot be reassigned by submit',async()=>{
  const h=harness()
  const auth=authority('workspace:w1')
  const {value:{threadId}}=await h.runtime.createThread(auth,{title:'old'})
  const first=await h.runtime.submitRun(auth,{threadId,text:'private'})
  h.core.publish({type:'session_start',requestId:first.value.requestId,sessionId:'keep',model:'old'})
  h.core.publish({type:'result',requestId:first.value.requestId,sessionId:'keep',result:'ok'})
  await h.core.idle()
  const modelPick={backendId:'codex',providerId:'codex',anthropicModel:'same'}
  assert.equal((await h.runtime.submitRun(auth,{threadId,modelPick,text:'wrong'})).ok,false)
  assert.equal(h.runner.submitted.length,1)
  assert.equal((await h.runtime.submitRun(auth,{threadId,text:'follow up'})).ok,true)
  assert.equal(h.runner.submitted[1].sessionId,'keep')
})

test('AC-REC-6 Runtime changes only reasoning effort, resumes the original session and keeps the setting in the snapshot',async()=>{
  const h=harness({preflight:()=>undefined})
  const auth=authority('workspace:w1')
  const {value:{threadId}}=await h.runtime.createThread(auth,{title:'Effort'})
  const initial={backendId:'codex',providerId:'codex',anthropicModel:'gpt-5.6-luna'}
  const first=await h.runtime.submitRun(auth,{threadId,modelPick:initial,text:'first'})
  h.core.publish({type:'session_start',requestId:first.value.requestId,backendId:'codex',sessionId:'existing',model:initial.anthropicModel})
  h.core.publish({type:'result',requestId:first.value.requestId,sessionId:'existing',result:'ok'})
  await h.core.idle()
  const before=h.runner.reset.length
  const modelPick={...initial,reasoningEffort:'low'}
  assert.equal((await h.runtime.setThreadModel(auth,{threadId,modelPick})).ok,true)
  assert.deepEqual((await h.runtime.getSnapshot(auth)).value.threads[0].chatState.modelPick,modelPick)
  assert.equal((await h.runtime.submitRun(auth,{threadId,modelPick:initial,text:'stale'})).ok,false)
  assert.equal((await h.runtime.submitRun(auth,{threadId,modelPick,text:'next'})).ok,true)
  assert.equal(h.runner.reset.length,before)
  assert.equal(h.runner.submitted[1].sessionId,'existing')
  assert.equal(h.runner.submitted[1].modelPick.reasoningEffort,'low')
  assert.equal(h.runner.submitted[1].handoffContext,undefined)
})

test('AC-PAPP-002 application development is pinned to the host binding and isolated from ordinary and legacy threads', async () => {
  const h = harness()
  const id = 'project:p1'
  const caller = authority(id)
  const legacy = await h.runtime.createThread(caller, { title: 'Legacy runtime' })
  const bound = (projectAppId, root = '/bound/course.module') => scope(id, {
    runtimeDefinitionId: undefined, projectAppId, cwd: root, runtimeRoot: root,
  })
  h.resolved.set(id, bound('calendar'))
  assert.deepEqual((await h.runtime.getSnapshot(caller)).value.threads, [])
  assert.equal((await h.runtime.submitRun(caller, { threadId: legacy.value.threadId, text: 'do not send' })).error.code, 'thread-not-found')
  const creation = await h.runtime.createThread(caller, { title: 'Calendar' })
  assert.equal(creation.ok, true)
  const { threadId } = creation.value
  const sent = await h.runtime.submitRun(caller, { threadId, text: 'build calendar' })
  assert.equal(sent.ok, true)
  assert.equal(h.runner.submitted[0].cwd, '/bound/course.module')
  assert.equal(h.runner.submitted[0].runtimeRoot, '/bound/course.module')
  assert.equal(h.runner.submitted[0].projectApp, true)
  assert.equal(h.projects().threads.length, 0)
  h.core.publish({ type: 'session_start', requestId: sent.value.requestId, backendId: 'claude-code', sessionId: 'resume-old', model: 'same' })
  h.core.publish({ type: 'result', requestId: sent.value.requestId, sessionId: 'resume-old', result: 'ok' })
  await h.core.idle()
  h.resolved.set(id, bound('reports'))
  assert.deepEqual((await h.runtime.getSnapshot(caller)).value.threads, [])
  assert.deepEqual((await h.runtime.getSnapshot(caller)).value.runs, [])
  assert.equal((await h.runtime.submitRun(caller, { threadId, text: 'wrong app' })).error.code, 'thread-not-found')
  h.resolved.set(id, bound('calendar', '/reconnected/course.module'))
  assert.deepEqual((await h.runtime.getSnapshot(caller)).value.threads.map(t => t.id), [threadId])
  assert.equal((await h.runtime.submitRun(caller, { threadId, text: 'continue' })).ok, true)
  assert.equal(h.runner.submitted[1].sessionId, undefined)
  assert.equal(h.runner.submitted[1].cwd, '/reconnected/course.module')
  assert.match(h.runner.submitted[1].handoffContext, /build calendar/)
  assert.deepEqual(h.runner.reset, [threadId])
})

test('AC-PAPP-002 an app flag cannot widen a legacy or workspace development root', async () => {
  const h = harness()
  for (const [id, params] of [
    ['project:p1', { projectAppId: 'a', runtimeDefinitionId: undefined, cwd: '/bound', runtimeRoot: '/other' }],
    ['project:p1', { projectAppId: 'a', cwd: '/bound', runtimeRoot: '/bound' }],
    ['project:p1', { projectAppId: '../escape', runtimeDefinitionId: undefined, cwd: '/bound', runtimeRoot: '/bound' }],
    ['project:p1', { runtimeDefinitionId: undefined, cwd: '/bound', runtimeRoot: '/bound' }],
    ['workspace:w1', { projectAppId: 'a' }],
  ]) {
    h.resolved.set(id, scope(id, params))
    const result = await h.runtime.createThread(authority(id), { title: 'Rejected' })
    assert.equal(result.error.code, 'runtime-root-invalid')
  }
  assert.equal(h.runner.submitted.length, 0)
})

test('AC-PAPP-002 project model follows the primary folder while developer reads stay inside the pinned application', async () => {
  const { createRuntimeChatScopedReadCollaborator } = load(resolve(testDir, './project-chat-runtime-services.ts'))
  const id = 'project:course'
  const pinned = scope(id, { projectAppId: 'calendar', runtimeDefinitionId: undefined,
    cwd: '/original/.agentos', runtimeRoot: '/original/.agentos', projectModelRoot: '/primary' })
  const pick = { backendId: 'antigravity', providerId: 'antigravity', anthropicModel: 'gemini-4-neon-high' }
  const scoped = createRuntimeChatScopedReadCollaborator({
    runtimeWorkspace: { read: () => runtimeWorkspace([
      { id: 'old', runtimeScopeId: id, projectAppId: 'old-calendar' },
      { id: 'current', runtimeScopeId: id, projectAppId: 'calendar', chatState: { items: [] } },
    ]) },
    resolveScope: () => pinned,
    readProjectDefault: path => { assert.equal(path, '/primary'); return pick },
    settings: { getSnapshot: () => ({ settings: { providers: [] } }) },
    runner: { getStatus: async payload => { assert.equal(payload.cwd, '/original/.agentos'); return {threadId: payload.threadId, active: false} } },
    discoverAgentContext: async path => { assert.equal(path, '/original/.agentos'); return { skills: [], agents: [] } },
    searchProjectFiles: async path => { assert.equal(path, '/original/.agentos'); return { ok: true, items: [] } },
  })
  assert.deepEqual((await scoped.getModelCatalog(id)).projectDefaultModelPick, pick)
  await scoped.getAgentContext(id)
  await scoped.searchFiles(id, { query: 'client' })
  await scoped.getThreadStatus(id, {threadId: 'current'})
  await assert.rejects(scoped.getThreadStatus(id, {threadId: 'old'}), /thread-unavailable/)
  pinned.available = false
  await assert.rejects(scoped.getAgentContext(id), /runtime-scope-unavailable/)
  await assert.rejects(scoped.searchFiles(id, { query: 'client' }), /runtime-scope-unavailable/)
})

test('Runtime 连续分块不逐帧查询与写盘，通知顺序正确，终态立即持久化', async t => {
  const dir = await mkdtemp(join(tmpdir(),'runtime-deltas-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const {RuntimeDevelopmentThreadStore} = load(resolve(testDir,'./runtime-development-thread-store.ts'))
  const {ChatBrokerCore} = load(resolve(testDir,'./chat-broker-core.ts'))
  const {RuntimeChatBroker} = load(resolve(testDir,'./runtime-chat-broker.ts'))
  const store = new RuntimeDevelopmentThreadStore(dir,{durableFlushDelayMs:60000})
  const core = new ChatBrokerCore({runner:{submit:()=>({requestId:'run'})}})
  const snapshots = []
  const broker = new RuntimeChatBroker({core,store,resolveScope:id=>scope(id),broadcast:e=>snapshots.push(e.snapshot)})
  const actor = authority('project:p1')
  const {value:{threadId}} = await broker.createThread(actor,{title:'测试'})
  const {value:{requestId}} = await broker.submitRun(actor,{threadId,text:'开始'})
  let saves = 0, reads = 0
  const save = store.save.bind(store), read = store.read.bind(store)
  store.save = (...args)=>{ saves++; return save(...args) }
  store.read = ()=>{ reads++; return read() }
  snapshots.length = 0
  for (let i=0;i<30;i++) core.publish({type:'assistant_delta',requestId,messageId:'assistant-run',text:'字'})
  await core.idle()
  assert.equal(saves,0)
  assert.equal(reads,0)
  assert.deepEqual(snapshots.map(s=>s.threads[0].chatState.items.at(-1).content.length),Array.from({length:30},(_,i)=>i+1))
  core.publish({type:'result',requestId,result:'字'.repeat(30),sessionId:'s'})
  await core.idle()
  assert.equal(saves,1)
  const end = new RuntimeDevelopmentThreadStore(dir).read().runtimeDevelopmentThreads[0].chatState.items.at(-1)
  assert.equal(end.content,'字'.repeat(30))
  assert.equal(end.status,'done')
})

test('editing an old file question cannot silently submit plain text or discard later answers', async () => {
  for (const runtime of [true,false]) {
    const h = harness()
    const caller = authority('workspace:w1')
    const created = runtime ? await h.runtime.createThread(caller,{ title:'File' })
      : await h.project.createThread({projectId:'p1',title:'File',source:'user'})
    const thread = runtime ? h.runtimes().runtimeDevelopmentThreads[0] : h.projects().threads[0]
    const items = [{type:'message',id:'q',role:'user',status:'done',content:'原问题',attachments:[{id:'file',name:'note.txt',size:5,kind:'text'}]},
      {type:'message',id:'a',role:'assistant',status:'done',content:'原回答'}]
    thread.chatState.items = structuredClone(items)
    const edit = {threadId:created.value.threadId,messageId:'q',text:'修改后的问题'}
    const response = runtime ? await h.runtime.editAndSubmitRun(caller,edit)
      : await h.project.editAndSubmitRun({...edit,projectId:'p1',routeGeneration:1})
    assert.equal(response.ok,false)
    assert.match(response.error.message,/附件/)
    assert.equal(h.runner.submitted.length,0)
    assert.equal(h.runner.reset.length,0)
    assert.deepEqual((runtime?h.runtimes().runtimeDevelopmentThreads[0]:h.projects().threads[0]).chatState.items,items)
  }
})

for (const fault of ['handshake','ending','switched','new-answer','reset-exit','save-exit']) test('runtime edit retains full history and original session when blocked by '+fault, async()=>{
  const caller = authority('workspace:w1')
  let ready=true
  const h=harness({
    developmentCoordinator:{ canSubmit:()=>ready },
    onSave: next => {
      if (fault==='save-exit' && next.runtimeDevelopmentThreads[0]?.chatState.items[0]?.content==='新问题') ready=false
    },
    prepare:async ()=>{
      if(fault==='handshake') return '需要检查连接'
      if(fault==='new-answer') {
        items.push({type:'message',role:'assistant',content:'新回答',status:'done',id:'a2'})
        h.runtimes().runtimeDevelopmentThreads[0].chatState.items=structuredClone(items)
      }
      if(fault==='switched') h.runtimes().runtimeDevelopmentThreads[0].chatState.modelPick={backendId:'codex',providerId:'codex',anthropicModel:'new'}
    },
  })
  const created=await h.runtime.createThread(caller,{title:'Review'})
  const thread=h.runtimes().runtimeDevelopmentThreads[0]
  const items=[{type:'message',id:'q',role:'user',content:'旧问题',status:'done'},
    {type:'message',id:'a',role:'assistant',content:'旧答案',status:'done'}]
  Object.assign(thread.chatState,{items:structuredClone(items),sessionId:'old',
    modelPick:{backendId:'deepseek-harness',providerId:'deepseek-harness',anthropicModel:'flash'}})
  if(fault==='ending') ready=false
  if(fault==='reset-exit') h.runner.resetThread=async()=>{ready=false}
  const result=await h.runtime.editAndSubmitRun(caller,{threadId:created.value.threadId,messageId:'q',text:'新问题'})
  assert.equal(result.ok,false)
  assert.equal(result.error.code, fault==='ending' || fault.endsWith('-exit') ? 'thread-busy' : 'invalid-argument')
  assert.deepEqual(h.runtimes().runtimeDevelopmentThreads[0].chatState.items,items)
  assert.equal(h.runtimes().runtimeDevelopmentThreads[0].chatState.sessionId,'old')
  assert.equal(h.runner.submitted.length,0)
})

test('Runtime 进行中的任务实时可见，冷启动与中断后回到待办，完成项不丢失', async t => {
  const dir=await mkdtemp(join(tmpdir(),'runtime-tasks-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const {RuntimeDevelopmentThreadStore}=load(resolve(testDir,'./runtime-development-thread-store.ts'))
  const {ChatBrokerCore}=load(resolve(testDir,'./chat-broker-core.ts'))
  const {RuntimeChatBroker}=load(resolve(testDir,'./runtime-chat-broker.ts'))
  const {runtimeChatThreads}=load(resolve(testDir,'../src/components/chat/runtime-chat-adapter.ts'))
  const actor=authority('workspace:w1')
  function open() {
    const store=new RuntimeDevelopmentThreadStore(dir,{durableFlushDelayMs:60000})
    const core=new ChatBrokerCore({runner:{submit:()=>({requestId:'private-request'})}})
    const broker=new RuntimeChatBroker({core,store,resolveScope:id=>scope(id)})
    return {store,core,broker}
  }
  async function statuses(broker) {
    const snapshot=(await broker.getSnapshot(actor)).value
    const tasks=runtimeChatThreads(snapshot)[0].chatState.tasks
    assert.deepEqual(tasks?.items.map(i=>i.subject), ['整理材料','打开文件'])
    assert.doesNotMatch(JSON.stringify(tasks),/private-|metadata|requestId/)
    return tasks.items.map(i=>i.status)
  }
  const {core,broker,store}=open()
  const {value:{threadId}}=await broker.createThread(actor,{title:'测试'})
  const {value:{requestId}}=await broker.submitRun(actor,{threadId,text:'开始'})
  core.publish({type:'task_create',requestId,toolUseId:'tool',taskId:'1',subject:'整理材料',metadata:{internal:'private-task'}})
  core.publish({type:'task_update',requestId,toolUseId:'tool',taskId:'1',status:'in_progress',activeForm:'正在整理'})
  core.publish({type:'task_update',requestId,toolUseId:'other',taskId:'2',status:'completed',subject:'打开文件'})
  await core.idle()
  await store.flushPending()
  assert.deepEqual(await statuses(broker),['in_progress','completed'])
  assert.deepEqual(await statuses(open().broker),['pending','completed'])
  core.publish({type:'cancelled',requestId})
  await core.idle()
  assert.deepEqual(await statuses(broker),['pending','completed'])
  assert.deepEqual(await statuses(open().broker),['pending','completed'])
})

test('项目与 Runtime 都按编辑框打开时的消息核对迟到快照，不删除之后完成的问答', async()=>{
  for (const runtime of [false,true]) for (const changed of ['tail','original','length']) {
    const h=harness()
    const caller=authority('workspace:w1')
    const created=runtime ? await h.runtime.createThread(caller,{title:'Review'}) :
      await h.project.createThread({projectId:'p1',title:'Review',source:'user'})
    const thread=runtime ? h.runtimes().runtimeDevelopmentThreads[0] : h.projects().threads[0]
    const items=[{type:'message',id:'q',role:'user',status:'done',content:'原问题'},
      {type:'message',id:'a',role:'assistant',status:'done',content:'回答'}]
    thread.chatState.items=items
    const editOrigin={originalText:'原问题',itemCount:2,tailId:'a'}
    if (changed==='tail') items[1].id='new-answer'
    if (changed==='original') items[0].content='其他窗口已修改'
    if (changed==='length') items.splice(1,0,{type:'message',id:'q2',role:'user',content:'新请求',status:'done'})
    const edit={threadId:created.value.threadId,messageId:'q',text:'修改',editOrigin}
    const result=runtime ? await h.runtime.editAndSubmitRun(caller,edit)
      : await h.project.editAndSubmitRun({...edit,projectId:'p1',routeGeneration:1})
    assert.equal(result.ok,false)
    assert.match(result.error.message,/对话记录已变更/)
    assert.equal(h.runner.submitted.length,0)
    assert.equal(h.runner.reset.length,0)
    assert.deepEqual((runtime?h.runtimes().runtimeDevelopmentThreads[0]:h.projects().threads[0]).chatState.items,items)
  }
})

test('从早期回答分支不会带入后面的任务或会话，原对话可以继续停止',async()=>{
  const h=harness(), caller=authority('workspace:w1')
  const {value:{threadId}}=await h.runtime.createThread(caller,{title:'Review'})
  const chat=h.runtimes().runtimeDevelopmentThreads[0].chatState
  chat.items=[{type:'message',id:'q',role:'user',content:'第一题',status:'done'},
    {type:'message',id:'a',role:'assistant',content:'第一答',status:'done'}]
  chat.sessionBackendId='codex'
  chat.sessionId='session'
  const {value:{requestId}}=await h.runtime.submitRun(caller,{threadId,text:'第二题'})
  h.core.publish({type:'task_update',requestId,taskId:'private',subject:'第二题才有的工作',status:'in_progress'})
  await h.core.idle()
  const fork=await h.runtime.forkThread(caller,{threadId,messageId:'a'})
  assert.equal(fork.ok,true)
  const byId=id=>h.runtimes().runtimeDevelopmentThreads.find(t=>t.id===id).chatState
  const copy=byId(fork.value.threadId)
  assert.equal(copy.items.length,2)
  assert.equal(copy.tasks,undefined)
  assert.equal(copy.sessionId,undefined)
  assert.equal(copy.sessionBackendId,undefined)
  assert.equal(byId(threadId).tasks.items[0].status,'in_progress')
  h.core.publish({type:'cancelled',requestId})
  await h.core.idle()
  assert.equal(byId(threadId).tasks.items[0].status,'pending')
  assert.equal(byId(fork.value.threadId).tasks,undefined)
})

for (const stopping of ['project', 'runtime']) {
  test('slow ' + stopping + ' cancellation does not hold the shared workspace queue', async () => {
    const h = harness()
    const caller = authority('workspace:w1')
    const { value: project } = await h.project.createThread({projectId:'p1',title:'Project',source:'user'})
    const { value: runtime } = await h.runtime.createThread(caller,{title:'Runtime'})
    const p = {projectId:'p1',threadId:project.threadId,routeGeneration:1}
    const r = {threadId:runtime.threadId}
    const { value: first } = await h.project.submitRun({...p,text:'P'})
    const { value: second } = await h.runtime.submitRun(caller,{...r,text:'R'})
    const entered = deferred(), cleanup = deferred()
    h.runner.cancel = async requestId => {
      h.core.publish({type:'cancelled',requestId})
      entered.resolve()
      await cleanup.promise
    }
    const cancel = stopping === 'project' ? h.project.cancelRun({...p,...first}) : h.runtime.cancelRun(caller,{...r,...second})
    await entered.promise
    const other = stopping === 'project' ? second : first
    h.core.publish({type:'result',...other,sessionId:'s',result:'done'})
    const idle = h.core.idle()
    try {
      // Drain all ready microtasks, leaving only the deliberately blocked process cleanup.
      await new Promise(resolve => setImmediate(resolve))
      const phases = [
        h.core.runSnapshots('project','p1')[0].phase,
        h.core.runSnapshots('runtime','workspace:w1')[0].phase,
      ]
      assert.deepEqual(phases, stopping === 'project' ? ['cancelled','succeeded'] : ['succeeded','cancelled'])
    } finally {
      cleanup.resolve()
      await idle
      assert.equal((await cancel).ok,true)
    }
  })
}
