import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const testDir = dirname(fileURLToPath(import.meta.url))

function loadTsModule(modulePath, cache = new Map()) {
  const resolvedPath = resolve(modulePath)
  const cached = cache.get(resolvedPath)
  if (cached) return cached.exports
  const { outputText } = ts.transpileModule(readFileSync(resolvedPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }, fileName: resolvedPath,
  })
  const module = { exports: {} }
  cache.set(resolvedPath, module)
  const localRequire = (specifier) => {
    if (specifier.startsWith('.')) {
      const candidate = resolve(dirname(resolvedPath), `${specifier}.ts`)
      if (existsSync(candidate)) return loadTsModule(candidate, cache)
    }
    return require(specifier)
  }
  Function('exports', 'module', 'require', outputText)(module.exports, module, localRequire)
  return module.exports
}

function workspace(threads = []) {
  return {
    workspaceRevision: 0, activeProjectId: 'project-1', activeThreadId: '',
    projects: [{ id: 'project-1', name: 'Project', path: '/project', createdAt: 1, updatedAt: 1 }],
    threads, sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: ['project-1'] },
    runtimeDefinitions: [], workspaceTabs: [], activeWorkspaceTabId: '', projectHomeViewModes: {},
    localAppDefinitions: [], localAppTabs: [], activeLocalAppTabId: '',
  }
}

const { ProjectChatBroker } = loadTsModule(resolve(testDir, './project-chat-broker.ts'))

function makeHarness(initial = workspace(), options = {}) {
  let state = initial
  let now = 100
  let id = 0
  const broadcasts = []
  const runner = {
    submitted: [], cancelled: [], responses: [], resets: [], rewinds: [], fail: false, answerFails: false, resetFails: false, rewindFails: false, rewindResult: { ok: true },
    submit(payload) { this.submitted.push(payload); if (this.fail) throw new Error('SDK unavailable'); return { requestId: `request-${this.submitted.length}` } },
    async cancel(requestId) { this.cancelled.push(requestId) },
    async answerPermissionRequest(response) { if (this.answerFails) throw new Error('SDK response unavailable'); this.responses.push(response) },
    async resetThread(threadId) { if (this.resetFails) throw new Error('SDK reset unavailable'); this.resets.push(threadId) },
    async rewindFiles(payload) { if (this.rewindFails) throw new Error('SDK rewind unavailable'); this.rewinds.push(payload); return { ...this.rewindResult, changeSetId: payload.changeSetId } },
    setRuntimeEditHook(hook) { this.runtimeEditHook = hook },
  }
  const store = options.store ?? { read: () => state, save: async (next) => { state = next; return state } }
  const broker = new ProjectChatBroker({
    readProjectDefault: options.readProjectDefault,
    store, runner, bots: options.bots, groupBusy: options.groupBusy, prepare: options.prepare, preflight: options.preflight, now: options.now ?? (() => ++now), createId: options.createId ?? ((prefix) => `${prefix}-${++id}`),
    broadcast: options.broadcast ?? (event => broadcasts.push(event)), permissionMode: options.permissionMode, runExclusive: options.runExclusive, promptOwnerCandidates: options.promptOwnerCandidates, runtimeEditCoordinator: options.runtimeEditCoordinator,
  })
  return { broker, runner, broadcasts, state: () => state }
}

async function createThread(harness, title) {
  const result = await harness.broker.createThread({ projectId: 'project-1', title, source: 'user' })
  assert.equal(result.ok, true)
  return result.value.threadId
}

test('a disconnected window cannot turn an accepted run into a failed submission', async () => {
  let disconnected = false
  const h = makeHarness(workspace(), { broadcast() {
    if (disconnected) throw new Error('window closed')
  } })
  const threadId = await createThread(h, 'test')
  disconnected = true
  const receipt = await h.broker.submitRun({ projectId:'project-1', threadId, text:'once' })
  assert.equal(receipt.ok, true)
  assert.equal(h.runner.submitted.length, 1)
  h.broker.publish({ type:'result', requestId:receipt.value.requestId, sessionId:'s', result:'done' })
  await h.broker.idle()
  assert.deepEqual(h.state().threads[0].chatState.items.map(item => item.content), ['once','done'])
  assert.equal(h.broker.threadBusy('project-1', threadId), false)
})

test('a restored managed task sends the owning CLI along with its saved session', async () => {
  const input = {projectId:'project-1', threadId:'task', title:'Managed', purpose:'task-run', homePluginSlug:'home'}
  const modelPick = {backendId:'codex', providerId:'codex', anthropicModel:'test'}
  const h = makeHarness(workspace([{...input, id:'task', creationSource:{kind:'user'},
    chatState:{modelPick, items:[], sessionId:'persisted', sessionBackendId:'codex'}}]))
  const receipt = await h.broker.submitManagedRun({...input, text:'continue', promptMode:'home-plugin-task-run'})
  assert.equal(receipt.ok, true)
  assert.equal(h.runner.submitted[0].sessionId, 'persisted')
  assert.equal(h.runner.submitted[0].sessionBackendId, 'codex')
})

test('data card thread is durable and submits with its card customization mode', async () => {
  const harness = makeHarness()
  const created = await harness.broker.createThread({ projectId: 'project-1', title: 'Card', source: 'user', purpose: 'home-plugin-card-customization' })
  assert.equal(created.ok, true)
  const threadId = created.value.threadId
  assert.equal(harness.state().threads[0].purpose, 'home-plugin-card-customization')
  const submitted = await harness.broker.submitRun({ projectId: 'project-1', threadId, text: 'Create a card' })
  assert.equal(submitted.ok, true)
  assert.equal(harness.runner.submitted[0].threadId, threadId)
  assert.equal(harness.runner.submitted[0].promptMode, 'home-plugin-card-customization')
  assert.equal(harness.state().threads[0].chatState.items[0].content, 'Create a card')
})

test('external unread cursor rebuilds from durable website receivedAt and rebroadcasts without a save', async () => {
  const threads = [
    { id: 'website-old', projectId: 'project-1', title: 'Old', createdAt: 1, updatedAt: 1, creationSource: { kind: 'website', bindingId: 'bnd_x', receivedAt: 10 }, chatState: { model: 'Claude', items: [] } },
    { id: 'website-new', projectId: 'project-1', title: 'New', createdAt: 1, updatedAt: 1, creationSource: { kind: 'website', bindingId: 'bnd_y', receivedAt: 20 }, chatState: { model: 'Claude', items: [] } },
  ]; let saves = 0; const initial = workspace(threads); const harness = makeHarness(initial, { store: { read: () => initial, save: async () => { saves++; return initial } } })
  await harness.broker.refreshExternalUnread('project-1', 10); const snapshot = (await harness.broker.getSnapshot('project-1')).value
  assert.equal(snapshot.unreadExternalTaskCount, 1); assert.equal(snapshot.latestUnreadExternalThreadId, 'website-new'); assert.equal(saves, 0); assert.equal(initial.workspaceRevision, 0)
})

test('broker serializes concurrent mutations and advances durable revisions', async () => {
  const harness = makeHarness()
  const results = await Promise.all([createThread(harness, 'One'), createThread(harness, 'Two')])
  assert.equal(new Set(results).size, 2)
  assert.equal(harness.state().threads.length, 2)
  assert.equal(harness.state().workspaceRevision, 2)
})

test('broker external scheduler takes the shared lock before its first read in both cross-writer orders', async () => {
  const { ChatWorkspaceCoordinator } = loadTsModule(resolve(testDir, './chat-workspace-coordinator.ts'))
  const coordinator = new ChatWorkspaceCoordinator()
  let state = workspace(); let reads = 0; let release; const order = []; const scheduled = []
  const store = { read: () => { reads += 1; order.push('broker:read'); return state }, save: async (next) => { order.push('broker:save'); state = next; return state } }
  const harness = makeHarness(state, { store, runExclusive: (operation) => { scheduled.push('broker'); return coordinator.runExclusive(operation) } })
  const mainFirst = coordinator.runExclusive(async () => {
    await new Promise((resolve) => { release = resolve })
    state = { ...state, workspaceRevision: state.workspaceRevision + 1, runtimeDefinitions: [{ id: 'runtime', name: 'Runtime' }] }
  })
  await Promise.resolve()
  const snapshot = harness.broker.getSnapshot('project-1')
  const created = harness.broker.createThread({ projectId: 'project-1', title: 'Broker thread', source: 'user' })
  let brokerIdle = false; void harness.broker.idle().then(() => { brokerIdle = true })
  await Promise.resolve()
  assert.equal(reads, 0, 'broker has not read before Main releases the shared coordinator')
  assert.equal(brokerIdle, false, 'idle waits for externally submitted work')
  release(); await mainFirst; assert.equal((await snapshot).ok, true); await created
  assert.equal(state.workspaceRevision, 2); assert.equal(state.runtimeDefinitions[0].id, 'runtime'); assert.equal(state.threads.length, 1)

  const submitted = await harness.broker.submitRun({ projectId: 'project-1', threadId: state.threads[0].id, text: 'scheduled submit' })
  harness.broker.publish({ type: 'result', requestId: submitted.value.requestId, sessionId: 'session', result: 'done' })
  await harness.broker.idle(); await harness.broker.broadcastAllSnapshots('auto')
  assert.ok(scheduled.length >= 5, 'getSnapshot/create/submit/publish/broadcast each enter the external scheduler')

  order.length = 0
  const brokerFirst = harness.broker.setThreadPinned({ projectId: 'project-1', threadId: state.threads[0].id, pinned: true, routeGeneration: 1 })
  const mainAfter = coordinator.runExclusive(() => { order.push('main:mutation'); state = { ...state, workspaceRevision: state.workspaceRevision + 1, sidebarPrefs: { ...state.sidebarPrefs, collapsed: true } } })
  await brokerFirst; await mainAfter; await coordinator.idle(); await harness.broker.idle()
  assert.deepEqual(order, ['broker:read', 'broker:save', 'main:mutation'], 'broker submission reaches the shared FIFO before a later Main operation')
  assert.equal(state.workspaceRevision, 6); assert.equal(state.sidebarPrefs.collapsed, true); assert.ok(state.threads[0].pinnedAt !== undefined)
  assert.ok(harness.broadcasts.length > 0, 'broker broadcasts after its committed state')
})

test('broker projects the minimal project summary without exposing its path', async () => {
  const normal = makeHarness()
  const normalSnapshot = await normal.broker.getSnapshot('project-1')
  assert.deepEqual(normalSnapshot.value.project, { id: 'project-1', name: 'Project', pathMissing: false })
  assert.equal(Object.prototype.hasOwnProperty.call(normalSnapshot.value.project, 'path'), false)

  const missingPath = workspace()
  missingPath.projects[0].pathMissing = true
  const unavailable = await makeHarness(missingPath).broker.getSnapshot('project-1')
  assert.deepEqual(unavailable.value.project, { id: 'project-1', name: 'Project', pathMissing: true })
  const removed = await normal.broker.getSnapshot('removed-project')
  assert.equal(removed.ok, false)
  assert.equal(removed.error.code, 'project-not-found')
})

test('broker projects durable threads through one redacted snapshot projector for reads and broadcasts', async () => {
  const sentinel = '/private/project-secret binding-secret session-secret checkpoint-secret request-secret metadata-secret'
  const thread = {
    id: 'thread-1', projectId: 'project-1', title: 'Thread', purpose: 'skill-run', homePluginSlug: 'plugin', skillPath: sentinel, skillCommand: '/run', skillTitle: 'Run', createdAt: 1, updatedAt: 2, creationSource: { kind: 'website', bindingId: sentinel, receivedAt: 3 },
    chatState: {
      model: 'Claude', modelPick: { providerId: 'provider', anthropicModel: 'model' }, sessionId: sentinel, cwd: sentinel,
      tasks: { requestId: sentinel, updatedAt: 4, items: [{ id: 'task', toolUseId: 'tool', subject: 'Task', status: 'pending', metadata: { sentinel }, createdAt: 4, updatedAt: 4, order: 1 }] },
      items: [
        { type: 'message', id: 'message', role: 'user', content: 'visible', status: 'done', attachments: [{ id: 'attachment', kind: 'text', name: 'C:\\private\\note.md', path: sentinel, mimeType: 'text/markdown', size: 7, preview: 'visible' }] },
        { type: 'file_diff', id: 'diff', requestId: sentinel, threadId: 'thread-1', changeSetId: 'change', checkpointId: sentinel, status: 'captured', files: [{ path: sentinel, relativePath: 'src/a.ts', status: 'modified', additions: 1, deletions: 0, hunks: [] }, { path: sentinel, relativePath: 'C:\\private\\secret.ts', status: 'modified', additions: 1, deletions: 0, hunks: [] }] },
      ],
    },
  }
  const harness = makeHarness(workspace([thread]))
  const read = await harness.broker.getSnapshot('project-1')
  await harness.broker.broadcastAllSnapshots('auto')
  const broadcast = harness.broadcasts.at(-1).snapshot
  assert.deepEqual(broadcast.threads, read.value.threads, 'broadcast shares the read snapshot projector')
  const projected = read.value.threads[0]
  assert.equal(Object.hasOwn(projected, 'creationSource'), false)
  assert.equal(Object.hasOwn(projected.chatState, 'sessionId'), false)
  assert.equal(Object.hasOwn(projected.chatState, 'cwd'), false)
  assert.equal(Object.hasOwn(projected.chatState.tasks, 'requestId'), false)
  assert.equal(Object.hasOwn(projected.chatState.tasks.items[0], 'metadata'), false)
  assert.equal(Object.hasOwn(projected.chatState.items[0].attachments[0], 'path'), false)
  assert.equal(Object.hasOwn(projected.chatState.items[1], 'checkpointId'), false)
  assert.equal(Object.hasOwn(projected.chatState.items[1].files[0], 'path'), false)
  const serialized = JSON.stringify({ read: read.value, broadcast })
  assert.equal(serialized.includes(sentinel), false)
  assert.equal(serialized.includes('C:\\private'), false)
  assert.equal(projected.chatState.items[0].attachments[0].name, 'note.md')
  assert.equal(projected.chatState.items[1].files[0].relativePath, 'src/a.ts')
})

test('broker owns fork, archive, pin, model, review, and edit-resubmit mutations', async () => {
  const source = {
    id: 'thread-source', projectId: 'project-1', title: 'New thread', createdAt: 1, updatedAt: 1, creationSource: { kind: 'website', bindingId: 'secret', receivedAt: 1 },
    chatState: { model: 'Claude', modelPick: { providerId: 'p', anthropicModel: 'm' }, sessionId: 'session', cwd: '/secret', tasks: { requestId: 'request', updatedAt: 1, items: [] }, items: [
      { type: 'message', id: 'user-1', role: 'user', content: 'first', status: 'done' },
      { type: 'message', id: 'assistant-1', role: 'assistant', content: 'answer', status: 'done' },
      { type: 'file_diff', id: 'diff-1', requestId: 'request', changeSetId: 'change-1', checkpointId: 'checkpoint', files: [], status: 'captured', detail: 'pending' },
    ] },
  }
  const harness = makeHarness(workspace([source]))
  const fork = await harness.broker.forkThread({ projectId: 'project-1', threadId: source.id, messageId: 'user-1', routeGeneration: 1 })
  assert.equal(fork.ok, true)
  const forked = harness.state().threads.find((thread) => thread.id === fork.value.threadId)
  assert.deepEqual(forked.creationSource, { kind: 'user', parentThreadId: source.id })
  assert.equal(forked.chatState.items.length, 1)
  assert.equal(forked.chatState.sessionId, undefined)
  assert.equal(forked.chatState.tasks, undefined)
  const reviewed = await harness.broker.markFileDiffReviewed({ projectId: 'project-1', threadId: source.id, changeSetId: 'change-1', routeGeneration: 1 })
  assert.equal(reviewed.ok, true)
  assert.equal(harness.state().threads.find((thread) => thread.id === source.id).chatState.items.at(-1).status, 'reviewed')
  const revisionBeforePin = harness.state().workspaceRevision
  await harness.broker.setThreadPinned({ projectId: 'project-1', threadId: source.id, pinned: true, routeGeneration: 1 })
  const pinnedRevision = harness.state().workspaceRevision
  await harness.broker.setThreadPinned({ projectId: 'project-1', threadId: source.id, pinned: true, routeGeneration: 1 })
  assert.equal(pinnedRevision, revisionBeforePin + 1)
  assert.equal(harness.state().workspaceRevision, pinnedRevision)
  const model = await harness.broker.setThreadModel({ projectId: 'project-1', threadId: source.id, modelPick: { providerId: 'new', anthropicModel: 'new-model' }, routeGeneration: 1 })
  assert.equal(model.ok, true)
  assert.equal(harness.state().threads.find((thread) => thread.id === source.id).chatState.sessionId, undefined)
  const edited = await harness.broker.editAndSubmitRun({ projectId: 'project-1', threadId: source.id, messageId: 'user-1', text: ' edited ', routeGeneration: 1 })
  assert.equal(edited.ok, true)
  const editedThread = harness.state().threads.find((thread) => thread.id === source.id)
  assert.deepEqual(editedThread.chatState.items.filter((item) => item.type === 'message' && item.role === 'user').map((item) => item.content), ['edited'])
  const busyArchive = await harness.broker.archiveThread({ projectId: 'project-1', threadId: source.id, routeGeneration: 1 })
  assert.equal(busyArchive.error.code, 'thread-busy')
  assert.deepEqual(harness.runner.cancelled, [])
  harness.broker.publish({ type: 'result', requestId: edited.value.requestId, sessionId: 'new', result: 'done' }); await harness.broker.idle()
  const archived = await harness.broker.archiveThread({ projectId: 'project-1', threadId: source.id, routeGeneration: 1 })
  assert.equal(archived.ok, true)
  for (const result of [
    await harness.broker.submitRun({ projectId: 'project-1', threadId: source.id, text: 'no' }),
    await harness.broker.setThreadModel({ projectId: 'project-1', threadId: source.id, modelPick: { providerId: 'x', anthropicModel: 'x' }, routeGeneration: 1 }),
  ]) assert.equal(result.error.code, 'thread-not-found')
})

test('broker resolves prompt owners through presence candidates and failsover without durable writes', async () => {
  let candidates = [7, 9]
  const thread = { id: 'thread-1', projectId: 'project-1', title: 'Thread', createdAt: 1, updatedAt: 1, creationSource: { kind: 'user' }, chatState: { model: 'Claude', items: [] } }
  const harness = makeHarness(workspace([thread]), { promptOwnerCandidates: () => candidates })
  const submitted = await harness.broker.submitRun({ projectId: 'project-1', threadId: thread.id, text: 'needs approval' })
  harness.broker.publish({ type: 'permission_request', requestId: submitted.value.requestId, permissionRequestId: 'prompt-1', toolUseId: 'tool', toolName: 'Write', title: 'Write', displayName: 'Write', description: 'write' })
  await harness.broker.idle()
  const secondThread = await createThread(harness, 'Second')
  const secondRun = await harness.broker.submitRun({ projectId: 'project-1', threadId: secondThread, text: 'also needs approval' })
  harness.broker.publish({ type: 'permission_request', requestId: secondRun.value.requestId, permissionRequestId: 'prompt-2', toolUseId: 'tool', toolName: 'Write', title: 'Write', displayName: 'Write', description: 'write' })
  await harness.broker.idle()
  let snapshot = await harness.broker.getSnapshot('project-1')
  assert.deepEqual(snapshot.value.pendingPrompts.map((prompt) => prompt.ownerWebContentsId), [7, 7])
  const revision = harness.state().workspaceRevision; const broadcasts = harness.broadcasts.length
  candidates = [9, 7]; await harness.broker.refreshPromptOwners('project-1')
  snapshot = await harness.broker.getSnapshot('project-1')
  assert.equal(snapshot.value.pendingPrompts[0].ownerWebContentsId, 7, 'a still-eligible owner is not stolen by focus ordering')
  assert.equal(harness.state().workspaceRevision, revision); assert.equal(harness.broadcasts.length, broadcasts)
  candidates = [9]; await harness.broker.onWebContentsUnavailable(7)
  snapshot = await harness.broker.getSnapshot('project-1')
  assert.deepEqual(snapshot.value.pendingPrompts.map((prompt) => prompt.ownerWebContentsId), [9, 9], 'one unavailable window fails over every pending prompt it owned')
  assert.equal(harness.state().workspaceRevision, revision); assert.equal(harness.broadcasts.length, broadcasts + 1)
  const late = await harness.broker.answerPrompt({ projectId: 'project-1', threadId: thread.id, requestId: submitted.value.requestId, promptId: 'prompt-1', routeGeneration: 1, response: { permissionRequestId: 'prompt-1', behavior: 'allow' } }, 7)
  assert.equal(late.error.code, 'prompt-not-owned')

  const unavailable = makeHarness(workspace([structuredClone(thread)]), { promptOwnerCandidates: () => { throw new Error('presence unavailable') } })
  const unavailableRun = await unavailable.broker.submitRun({ projectId: 'project-1', threadId: thread.id, text: 'still pending' })
  unavailable.broker.publish({ type: 'permission_request', requestId: unavailableRun.value.requestId, permissionRequestId: 'prompt-none', toolUseId: 'tool', toolName: 'Write', title: 'Write', displayName: 'Write', description: 'write' }); await unavailable.broker.idle()
  const pending = await unavailable.broker.getSnapshot('project-1')
  assert.equal(pending.value.pendingPrompts[0].ownerWebContentsId, undefined, 'resolver failure keeps an unowned pending prompt')
})

test('broker rewinds only from durable diff state and folds exactly one safe result', async () => {
  const thread = { id: 'thread-1', projectId: 'project-1', title: 'Thread', createdAt: 1, updatedAt: 1, creationSource: { kind: 'user' }, chatState: { model: 'Claude', sessionId: 'durable-session', modelPick: { providerId: 'provider', anthropicModel: 'model' }, items: [] } }
  const harness = makeHarness(workspace([thread]))
  const submitted = await harness.broker.submitRun({ projectId: 'project-1', threadId: thread.id, text: 'make change' })
  harness.broker.publish({ type: 'file_diff', requestId: submitted.value.requestId, changeSetId: 'change-1', checkpointId: 'checkpoint-1', files: [] })
  harness.broker.publish({ type: 'result', requestId: submitted.value.requestId, sessionId: 'fresh-session', result: 'done' })
  await harness.broker.idle()
  const beforeRevision = harness.state().workspaceRevision; const beforeBroadcasts = harness.broadcasts.length
  const rewound = await harness.broker.rewindFileDiff({ projectId: 'project-1', threadId: thread.id, changeSetId: 'change-1', routeGeneration: 1 })
  assert.deepEqual(rewound, { ok: true, value: { changeSetId: 'change-1', status: 'reverted' } })
  assert.deepEqual(harness.runner.rewinds, [{ requestId: submitted.value.requestId, threadId: thread.id, modelPick: { providerId: 'provider', anthropicModel: 'model' }, changeSetId: 'change-1', checkpointId: 'checkpoint-1', cwd: '/project', sessionId: 'fresh-session' }])
  assert.equal(harness.state().workspaceRevision, beforeRevision + 1); assert.equal(harness.broadcasts.length, beforeBroadcasts + 1)
  const noOpRevision = harness.state().workspaceRevision; await harness.broker.rewindFileDiff({ projectId: 'project-1', threadId: thread.id, changeSetId: 'change-1', routeGeneration: 1 })
  assert.equal(harness.runner.rewinds.length, 1); assert.equal(harness.state().workspaceRevision, noOpRevision)
  harness.broker.publish({ type: 'file_rewind_result', requestId: submitted.value.requestId, changeSetId: 'change-1', status: 'error', detail: 'late' }); await harness.broker.idle()
  assert.equal(harness.state().workspaceRevision, noOpRevision, 'terminal run ignores late runner rewind event')

  const errorThread = structuredClone(harness.state().threads[0]); errorThread.chatState.items = errorThread.chatState.items.map((item) => item.type === 'file_diff' ? { ...item, changeSetId: 'change-2', status: 'captured' } : item)
  const errorHarness = makeHarness(workspace([errorThread])); errorHarness.runner.rewindResult = { ok: false, message: '/private/secret' }
  const failed = await errorHarness.broker.rewindFileDiff({ projectId: 'project-1', threadId: thread.id, changeSetId: 'change-2', routeGeneration: 1 })
  assert.deepEqual(failed, { ok: true, value: { changeSetId: 'change-2', status: 'error', detail: 'Unable to rewind file changes.' } })
  assert.equal(JSON.stringify(errorHarness.state()).includes('/private/secret'), false)
  const throwHarness = makeHarness(workspace([structuredClone(errorThread)])); throwHarness.runner.rewindFails = true
  const revision = throwHarness.state().workspaceRevision; const broadcasts = throwHarness.broadcasts.length
  const thrown = await throwHarness.broker.rewindFileDiff({ projectId: 'project-1', threadId: thread.id, changeSetId: 'change-2', routeGeneration: 1 })
  assert.equal(thrown.error.code, 'internal-error'); assert.equal(throwHarness.state().workspaceRevision, revision); assert.equal(throwHarness.broadcasts.length, broadcasts)
})

test('explicit pin remains idempotent when its timestamp is zero', async () => {
  const thread = { id: 'thread-1', projectId: 'project-1', title: 'Thread', createdAt: 1, updatedAt: 1, creationSource: { kind: 'user' }, chatState: { model: 'Claude', items: [] } }
  const harness = makeHarness(workspace([thread]), { now: () => 0 })
  await harness.broker.setThreadPinned({ projectId: 'project-1', threadId: thread.id, pinned: true, routeGeneration: 1 })
  const revision = harness.state().workspaceRevision
  await harness.broker.setThreadPinned({ projectId: 'project-1', threadId: thread.id, pinned: true, routeGeneration: 1 })
  assert.equal(harness.state().workspaceRevision, revision)
})

test('AC-APP-033 a legacy app command inherits the trusted project model and prepares it before submit', async () => {
  const pick = { backendId: 'deepseek-harness', providerId: 'deepseek-harness', anthropicModel: 'deepseek-flash' }
  const paths = [], prepared = []
  const h = makeHarness(workspace(), {
    readProjectDefault: root => { paths.push(root); return pick },
    preflight: ({ modelPick }) => modelPick?.backendId === pick.backendId ? undefined : 'Wrong backend',
    prepare: async model => { prepared.push(model.backendId) },
  })
  const created = await h.broker.createThread({ projectId: 'project-1', source: 'app-command', title: 'Legacy' }, 'project-default')
  assert.equal(created.ok, true)
  assert.deepEqual(paths, ['/project'])
  const thread = h.state().threads.find(t => t.id === created.value.threadId)
  assert.equal(thread.chatState.model, pick.anthropicModel)
  assert.equal(thread.chatState.modelPick.backendId, pick.backendId)
  const submit = await h.broker.submitRun({ projectId: 'project-1', threadId: thread.id, text: 'Once' })
  assert.equal(submit.ok, true)
  assert.deepEqual(prepared, [pick.backendId])
  assert.equal(h.runner.submitted.length, 1)
  assert.equal(h.runner.submitted[0].modelPick.backendId, pick.backendId)
})

test('AC-APP-033 an unavailable project default fails before creating a command thread and does not override SDK choices', async () => {
  const bad = { backendId: 'antigravity', providerId: 'antigravity', anthropicModel: 'disabled' }
  const selected = { backendId: 'codex', providerId: 'codex', anthropicModel: 'available' }
  const reads = []
  const h = makeHarness(workspace(), {
    readProjectDefault: root => { reads.push(root); return bad },
    preflight: ({ modelPick }) => modelPick?.backendId === bad.backendId ? 'Model disabled' : undefined,
  })
  const cmd = { projectId: 'project-1', source: 'app-command', title: 'Legacy' }
  const rejected = await h.broker.createThread(cmd, 'project-default')
  assert.equal(rejected.ok, false)
  assert.equal(rejected.error.message, 'Model disabled')
  assert.equal(h.state().threads.length, 0)
  const sdk = await h.broker.createThread(cmd)
  assert.equal(sdk.ok, true)
  assert.equal((await h.broker.submitRun({ projectId: cmd.projectId, threadId: sdk.value.threadId,
    modelPick: selected, text: 'SDK choice' })).ok, true)
  assert.equal(h.runner.submitted[0].modelPick.backendId, selected.backendId)
  await createThread(h, 'Ordinary')
  assert.deepEqual(reads, ['/project'])
  const noDefault = makeHarness(workspace(), { readProjectDefault: () => undefined })
  assert.ok((await noDefault.broker.createThread(cmd, 'project-default')).ok)
  assert.equal(noDefault.state().threads[0].chatState.modelPick, undefined)
})

test('broker rejects a second active submit without cancelling and permits another thread', async () => {
  const harness = makeHarness()
  const first = await createThread(harness, 'One')
  const second = await createThread(harness, 'Two')
  const accepted = await harness.broker.submitRun({ projectId: 'project-1', threadId: first, text: 'first' })
  const busy = await harness.broker.submitRun({ projectId: 'project-1', threadId: first, text: 'second' })
  const parallel = await harness.broker.submitRun({ projectId: 'project-1', threadId: second, text: 'parallel' })
  assert.equal(accepted.ok, true)
  assert.deepEqual(busy, { ok: false, error: { code: 'thread-busy', message: 'Thread already has an active run.', retryable: false } })
  assert.equal(parallel.ok, true)
  assert.equal(harness.runner.submitted.length, 2)
  assert.deepEqual(harness.runner.cancelled, [])
})

test('broker routes only registered requests, fences terminal events, and counts unknown requests', async () => {
  const harness = makeHarness()
  const first = await createThread(harness, 'One')
  const second = await createThread(harness, 'Two')
  const firstRun = await harness.broker.submitRun({ projectId: 'project-1', threadId: first, text: 'first' })
  const secondRun = await harness.broker.submitRun({ projectId: 'project-1', threadId: second, text: 'second' })
  harness.broker.publish({ type: 'assistant_delta', requestId: 'unknown', messageId: 'unknown-message', text: 'ignored' })
  harness.broker.publish({ type: 'assistant_delta', requestId: firstRun.value.requestId, messageId: 'message-1', text: 'one' })
  harness.broker.publish({ type: 'assistant_delta', requestId: secondRun.value.requestId, messageId: 'message-2', text: 'two' })
  await harness.broker.idle()
  assert.equal(harness.broker.unknownRequestCount(), 1)
  assert.equal(harness.state().threads.find((thread) => thread.id === first).chatState.items.at(-1).content, 'one')
  assert.equal(harness.state().threads.find((thread) => thread.id === second).chatState.items.at(-1).content, 'two')
  const broadcastsBeforeLate = harness.broadcasts.length
  harness.broker.publish({ type: 'result', requestId: firstRun.value.requestId, sessionId: 'session-1', result: 'done' })
  await harness.broker.idle()
  harness.broker.publish({ type: 'assistant_delta', requestId: firstRun.value.requestId, messageId: 'message-1', text: ' late' })
  await harness.broker.idle()
  const assistant = harness.state().threads.find((thread) => thread.id === first).chatState.items.at(-1)
  assert.equal(assistant.content, 'one')
  assert.equal(assistant.status, 'done')
  assert.ok(harness.broadcasts.length > broadcastsBeforeLate)
  harness.broker.advanceRouteGeneration('project-1')
  const revisionBeforeStaleEvent = harness.state().workspaceRevision
  harness.broker.publish({ type: 'assistant_delta', requestId: secondRun.value.requestId, messageId: 'message-2', text: ' stale' })
  await harness.broker.idle()
  assert.equal(harness.state().workspaceRevision, revisionBeforeStaleEvent)
})

test('broker keeps a visible failed thread, does not restore live runs, and preserves prompt state when answering fails', async () => {
  const harness = makeHarness()
  const threadId = await createThread(harness, 'One')
  harness.runner.fail = true
  const failed = await harness.broker.submitRun({ projectId: 'project-1', threadId, text: 'will fail' })
  assert.equal(failed.ok, false)
  assert.equal(failed.error.code, 'sdk-submit-failed')
  assert.equal(harness.state().threads.find((thread) => thread.id === threadId).chatState.items.at(-1).status, 'error')
  const restarted = makeHarness(harness.state())
  const snapshot = await restarted.broker.getSnapshot('project-1')
  assert.equal(snapshot.ok, true)
  assert.deepEqual(snapshot.value.runs, [])

  harness.runner.fail = false
  const accepted = await harness.broker.submitRun({ projectId: 'project-1', threadId, text: 'ask' })
  harness.broker.publish({ type: 'permission_request', requestId: accepted.value.requestId, permissionRequestId: 'prompt-1', toolUseId: 'tool-1', toolName: 'Write', title: 'Write', displayName: 'Write', description: '', inputPreview: '{}' })
  await harness.broker.idle()
  const mismatchedPrompt = await harness.broker.answerPrompt({ projectId: 'project-1', threadId, requestId: accepted.value.requestId, promptId: 'prompt-1', routeGeneration: 1, response: { permissionRequestId: 'other-prompt', behavior: 'allow' } }, 9)
  assert.equal(mismatchedPrompt.ok, false)
  assert.equal(mismatchedPrompt.error.code, 'invalid-argument')
  assert.equal(harness.runner.responses.length, 0)
  const unowned = await harness.broker.answerPrompt({ projectId: 'project-1', threadId, requestId: accepted.value.requestId, promptId: 'prompt-1', routeGeneration: 1, response: { permissionRequestId: 'prompt-1', behavior: 'allow' } }, 9)
  assert.equal(unowned.ok, false)
  assert.equal(unowned.error.code, 'prompt-not-owned')
  const owned = harness.broker.setPromptOwnerCandidates('prompt-1', [9, 7])
  assert.equal(owned.ownerWebContentsId, 9)
  const denied = await harness.broker.answerPrompt({ projectId: 'project-1', threadId, requestId: accepted.value.requestId, promptId: 'prompt-1', routeGeneration: 1, response: { permissionRequestId: 'prompt-1', behavior: 'allow' } }, 7)
  assert.equal(denied.ok, false)
  assert.equal(harness.broker.reassignPromptOwner('prompt-1', 9).ownerWebContentsId, 7)
  harness.runner.answerFails = true
  const responseFailure = await harness.broker.answerPrompt({ projectId: 'project-1', threadId, requestId: accepted.value.requestId, promptId: 'prompt-1', routeGeneration: 1, response: { permissionRequestId: 'prompt-1', behavior: 'allow' } }, 7)
  assert.deepEqual(responseFailure, { ok: false, error: { code: 'internal-error', message: 'Unable to answer the prompt.', retryable: false } })
  const waiting = await harness.broker.getSnapshot('project-1')
  assert.equal(waiting.value.pendingPrompts[0].ownerWebContentsId, 7)
  assert.equal(waiting.value.runs.find((run) => run.requestId === accepted.value.requestId).phase, 'waiting_permission')
  harness.runner.answerFails = false
  const answered = await harness.broker.answerPrompt({ projectId: 'project-1', threadId, requestId: accepted.value.requestId, promptId: 'prompt-1', routeGeneration: 1, response: { permissionRequestId: 'prompt-1', behavior: 'allow' } }, 7)
  assert.equal(answered.ok, true)
  assert.equal(harness.runner.responses.length, 1)
})

test('broker persists website source and submits only durable runner authority fields', async () => {
  let permissionReads = 0
  const durableThread = {
    id: 'thread-durable', projectId: 'project-1', title: 'Durable', createdAt: 1, updatedAt: 1,
    creationSource: { kind: 'user' },
    chatState: { model: 'Claude Agent', sessionId: 'session-durable', cwd: '/thread-must-not-win', modelPick: { providerId: 'durable-provider', anthropicModel: 'durable-model' }, items: [] },
  }
  const harness = makeHarness(workspace([durableThread]), { permissionMode: () => { permissionReads += 1; return 'plan' } })
  const website = await harness.broker.createThread({ projectId: 'project-1', title: 'From website', source: 'website', idempotencyKey: 'receipt-1', bindingId: 'binding-1', receivedAt: 55 })
  assert.equal(website.ok, true)
  assert.deepEqual(harness.state().threads[0].creationSource, { kind: 'website', bindingId: 'binding-1', receivedAt: 55 })
  const submitted = await harness.broker.submitRun({ projectId: 'project-1', threadId: durableThread.id, text: 'durable payload', attachments: [{ id: 'attachment', kind: 'text', name: 'note.md', mimeType: 'text/markdown', size: 7, text: 'content' }], modelPick: { providerId: 'explicit-provider', anthropicModel: 'explicit-model' }, handoffContext: 'handoff' })
  assert.equal(submitted.ok, true)
  assert.deepEqual(harness.runner.submitted[0], {
    text: 'durable payload', attachments: [{ id: 'attachment', kind: 'text', name: 'note.md', mimeType: 'text/markdown', size: 7, text: 'content', path: '' }], threadId: durableThread.id,
    modelPick: { providerId: 'explicit-provider', anthropicModel: 'explicit-model' }, handoffContext: 'handoff',
    sessionId: undefined, cwd: '/project', projectId: 'project-1', projectRuntimePrompt: false, permissionMode: 'plan',
  })
  assert.deepEqual(harness.runner.resets, [durableThread.id])
  assert.equal(permissionReads, 2, 'one create snapshot read plus one submit capture')
  harness.broker.advanceRouteGeneration('project-1')
  const fallback = await harness.broker.submitRun({ projectId: 'project-1', threadId: durableThread.id, text: 'fallback model' })
  assert.equal(fallback.ok, true)
  assert.deepEqual(harness.runner.submitted[1].modelPick, { providerId: 'explicit-provider', anthropicModel: 'explicit-model' })
  assert.equal(permissionReads, 3, 'each submit captures permission mode exactly once')
})

test('broker fences old generations while allowing a same-thread replacement run', async () => {
  const harness = makeHarness()
  const threadId = await createThread(harness, 'One')
  const oldRun = await harness.broker.submitRun({ projectId: 'project-1', threadId, text: 'old' })
  harness.broker.publish({ type: 'permission_request', requestId: oldRun.value.requestId, permissionRequestId: 'old-prompt', toolUseId: 'tool-1', toolName: 'Write', title: 'Write', displayName: 'Write', description: '', inputPreview: '{}' })
  await harness.broker.idle()
  const oldGeneration = harness.broker.advanceRouteGeneration('project-1') - 1
  const afterAdvance = await harness.broker.getSnapshot('project-1')
  assert.deepEqual(afterAdvance.value.runs, [])
  assert.deepEqual(afterAdvance.value.pendingPrompts, [])
  const replacement = await harness.broker.submitRun({ projectId: 'project-1', threadId, text: 'replacement' })
  assert.equal(replacement.ok, true)
  const staleCancel = await harness.broker.cancelRun({ projectId: 'project-1', threadId, requestId: oldRun.value.requestId, routeGeneration: oldGeneration })
  assert.equal(staleCancel.ok, false)
  assert.equal(staleCancel.error.code, 'stale-revision')
  harness.broker.publish({ type: 'assistant_delta', requestId: oldRun.value.requestId, messageId: 'old-message', text: 'ignored' })
  await harness.broker.idle()
  assert.equal(harness.state().threads.find((thread) => thread.id === threadId).chatState.items.some((item) => item.type === 'message' && item.content.includes('ignored')), false)
})

test('stale-generation prompts do not keep edit, archive, or model mutations busy', async () => {
  const base = () => ({ id: 'thread-1', projectId: 'project-1', title: 'Thread', createdAt: 1, updatedAt: 1, creationSource: { kind: 'user' }, chatState: { model: 'Claude', modelPick: { providerId: 'p', anthropicModel: 'm' }, items: [{ type: 'message', id: 'user-1', role: 'user', content: 'old', status: 'done' }] } })
  for (const command of [
    (broker) => broker.editAndSubmitRun({ projectId: 'project-1', threadId: 'thread-1', messageId: 'user-1', text: 'new', routeGeneration: 2 }),
    (broker) => broker.archiveThread({ projectId: 'project-1', threadId: 'thread-1', routeGeneration: 2 }),
    (broker) => broker.setThreadModel({ projectId: 'project-1', threadId: 'thread-1', modelPick: { providerId: 'next', anthropicModel: 'next' }, routeGeneration: 2 }),
  ]) {
    const harness = makeHarness(workspace([base()]))
    const run = await harness.broker.submitRun({ projectId: 'project-1', threadId: 'thread-1', text: 'waiting' })
    harness.broker.publish({ type: 'permission_request', requestId: run.value.requestId, permissionRequestId: 'prompt', toolUseId: 'tool', toolName: 'Write', title: 'Write', displayName: 'Write', description: '', inputPreview: '{}' })
    await harness.broker.idle()
    harness.broker.advanceRouteGeneration('project-1')
    const result = await command(harness.broker)
    assert.equal(result.ok, true)
  }
})

test('thread mutations enforce durable ownership, allow archived forks, and fence stale routes', async () => {
  const orphan = { id: 'orphan', projectId: 'gone', title: 'Gone', createdAt: 1, updatedAt: 1, creationSource: { kind: 'user' }, chatState: { model: 'Claude', items: [{ type: 'message', id: 'user', role: 'user', content: 'x', status: 'done' }] } }
  const harness = makeHarness({ ...workspace([orphan]), projects: [] })
  const orphanCommands = [
    harness.broker.forkThread({ projectId: 'gone', threadId: 'orphan', messageId: 'user', routeGeneration: 1 }),
    harness.broker.archiveThread({ projectId: 'gone', threadId: 'orphan', routeGeneration: 1 }),
    harness.broker.setThreadPinned({ projectId: 'gone', threadId: 'orphan', pinned: true, routeGeneration: 1 }),
    harness.broker.setThreadModel({ projectId: 'gone', threadId: 'orphan', modelPick: { providerId: 'p', anthropicModel: 'm' }, routeGeneration: 1 }),
    harness.broker.markFileDiffReviewed({ projectId: 'gone', threadId: 'orphan', changeSetId: 'missing', routeGeneration: 1 }),
  ]
  for (const result of await Promise.all(orphanCommands)) assert.equal(result.error.code, 'project-not-found')

  const archived = { ...orphan, projectId: 'project-1', id: 'archived', archivedAt: 2 }
  const archivedHarness = makeHarness(workspace([archived]))
  const fork = await archivedHarness.broker.forkThread({ projectId: 'project-1', threadId: 'archived', messageId: 'user', routeGeneration: 1 })
  assert.equal(fork.ok, true)
  const forked = archivedHarness.state().threads.find((thread) => thread.id === fork.value.threadId)
  assert.equal(forked.title, archived.title)
  assert.deepEqual(forked.chatState.modelPick, undefined)
  assert.equal(forked.chatState.sessionId, undefined)
  assert.equal(forked.chatState.items.length, 1)
  assert.equal(archivedHarness.state().projects[0].updatedAt, forked.updatedAt)

  const revision = archivedHarness.state().workspaceRevision; const broadcasts = archivedHarness.broadcasts.length
  archivedHarness.broker.advanceRouteGeneration('project-1')
  for (const result of await Promise.all([
    archivedHarness.broker.forkThread({ projectId: 'project-1', threadId: 'archived', messageId: 'user', routeGeneration: 1 }),
    archivedHarness.broker.editAndSubmitRun({ projectId: 'project-1', threadId: 'archived', messageId: 'user', text: 'x', routeGeneration: 1 }),
    archivedHarness.broker.archiveThread({ projectId: 'project-1', threadId: 'archived', routeGeneration: 1 }),
    archivedHarness.broker.setThreadPinned({ projectId: 'project-1', threadId: 'archived', pinned: true, routeGeneration: 1 }),
    archivedHarness.broker.setThreadModel({ projectId: 'project-1', threadId: 'archived', modelPick: { providerId: 'x', anthropicModel: 'x' }, routeGeneration: 1 }),
    archivedHarness.broker.markFileDiffReviewed({ projectId: 'project-1', threadId: 'archived', changeSetId: 'x', routeGeneration: 1 }),
  ])) assert.equal(result.error.code, 'stale-revision')
  assert.equal(archivedHarness.state().workspaceRevision, revision)
  assert.equal(archivedHarness.broadcasts.length, broadcasts)
})

test('edit reset is atomic and submit failure retains only the edited transcript plus a visible failure', async () => {
  const thread = { id: 'thread-1', projectId: 'project-1', title: 'Thread', createdAt: 1, updatedAt: 1, creationSource: { kind: 'user' }, chatState: { model: 'Claude', sessionId: 'old-session', modelPick: { providerId: 'p', anthropicModel: 'm' }, items: [{ type: 'message', id: 'user', role: 'user', content: 'before', status: 'done' }, { type: 'message', id: 'assistant', role: 'assistant', content: 'after', status: 'done' }] } }
  const harness = makeHarness(workspace([thread])); harness.runner.fail = true
  const failed = await harness.broker.editAndSubmitRun({ projectId: 'project-1', threadId: 'thread-1', messageId: 'user', text: ' after edit ', routeGeneration: 1 })
  assert.equal(failed.error.code, 'sdk-submit-failed')
  const messages = harness.state().threads[0].chatState.items.filter((item) => item.type === 'message')
  assert.deepEqual(messages.map((item) => item.content), ['after edit', 'Unable to submit the run.'])
  assert.equal(messages.filter((item) => item.role === 'user').length, 1)
  assert.equal(messages.at(-1).status, 'error')
  const atomic = makeHarness(workspace([thread])); atomic.runner.resetFails = true
  const revision = atomic.state().workspaceRevision
  const result = await atomic.broker.editAndSubmitRun({ projectId: 'project-1', threadId: 'thread-1', messageId: 'user', text: 'no save', routeGeneration: 1 })
  assert.equal(result.error.code, 'internal-error'); assert.equal(atomic.state().workspaceRevision, revision); assert.equal(atomic.runner.submitted.length, 0); assert.equal(atomic.broadcasts.length, 0)
})

test('model reset and explicit submit reset are atomic while same model is a true no-op', async () => {
  const thread = { id: 'thread-1', projectId: 'project-1', title: 'Thread', createdAt: 1, updatedAt: 1, creationSource: { kind: 'user' }, chatState: { model: 'Claude', sessionId: 'old-session', modelPick: { providerId: 'p', anthropicModel: 'm' }, items: [] } }
  for (const command of [
    (broker) => broker.setThreadModel({ projectId: 'project-1', threadId: 'thread-1', modelPick: { providerId: 'next', anthropicModel: 'next' }, routeGeneration: 1 }),
    (broker) => broker.submitRun({ projectId: 'project-1', threadId: 'thread-1', text: 'submit', modelPick: { providerId: 'next', anthropicModel: 'next' } }),
  ]) {
    const harness = makeHarness(workspace([structuredClone(thread)])); harness.runner.resetFails = true
    const result = await command(harness.broker)
    assert.equal(result.error.code, 'internal-error'); assert.equal(harness.state().workspaceRevision, 0); assert.equal(harness.runner.submitted.length, 0); assert.equal(harness.broadcasts.length, 0)
  }
  const same = makeHarness(workspace([structuredClone(thread)]))
  const result = await same.broker.setThreadModel({ projectId: 'project-1', threadId: 'thread-1', modelPick: { providerId: 'p', anthropicModel: 'm' }, routeGeneration: 1 })
  assert.equal(result.ok, true); assert.equal(same.runner.resets.length, 0); assert.equal(same.state().workspaceRevision, 0); assert.equal(same.broadcasts.length, 0)
})

test('submit derives titles only for an untouched default thread', async () => {
  const makeThread = (title, items = []) => ({ id: 'thread-1', projectId: 'project-1', title, createdAt: 1, updatedAt: 1, creationSource: { kind: 'user' }, chatState: { model: 'Claude', items } })
  for (const [title, text, expected] of [
    ['新对话', '中文标题', '中文标题'], ['New thread', '\n English title\nsecond', 'English title'],
    ['New thread', 'x'.repeat(34), 'x'.repeat(34)], ['New thread', 'y'.repeat(35), `${'y'.repeat(34)}...`],
  ]) {
    const harness = makeHarness(workspace([makeThread(title)])); await harness.broker.submitRun({ projectId: 'project-1', threadId: 'thread-1', text })
    assert.equal(harness.state().threads[0].title, expected)
  }
  const prior = makeHarness(workspace([makeThread('New thread', [{ type: 'message', id: 'old', role: 'user', content: 'old', status: 'done' }])]))
  await prior.broker.submitRun({ projectId: 'project-1', threadId: 'thread-1', text: 'new' }); assert.equal(prior.state().threads[0].title, 'New thread')
  const attachmentOnly = makeHarness(workspace([makeThread('New thread')]))
  await attachmentOnly.broker.submitRun({ projectId: 'project-1', threadId: 'thread-1', text: '', attachments: [{ id: 'a', kind: 'text', name: 'a.txt', mimeType: 'text/plain', size: 1, text: 'x' }] })
  assert.equal(attachmentOnly.state().threads[0].title, 'New thread')
})

test('concurrent thread mutations retain both updates and missing diff review is a no-op', async () => {
  const makeThread = (id) => ({ id, projectId: 'project-1', title: id, createdAt: 1, updatedAt: 1, creationSource: { kind: 'user' }, chatState: { model: 'Claude', items: [] } })
  const harness = makeHarness(workspace([makeThread('one'), makeThread('two')]))
  await Promise.all([
    harness.broker.setThreadPinned({ projectId: 'project-1', threadId: 'one', pinned: true, routeGeneration: 1 }),
    harness.broker.setThreadPinned({ projectId: 'project-1', threadId: 'two', pinned: true, routeGeneration: 1 }),
  ])
  assert.equal(harness.state().workspaceRevision, 2)
  assert.ok(harness.state().threads.every((thread) => thread.pinnedAt !== undefined))
  const revision = harness.state().workspaceRevision; const broadcasts = harness.broadcasts.length
  const missing = await harness.broker.markFileDiffReviewed({ projectId: 'project-1', threadId: 'one', changeSetId: 'absent', routeGeneration: 1 })
  assert.equal(missing.error.code, 'invalid-argument'); assert.equal(harness.state().workspaceRevision, revision); assert.equal(harness.broadcasts.length, broadcasts)
})

test('broker queues snapshots behind saves, uses collision-resistant default ids, and rejects missing paths', async () => {
  let state = workspace()
  let releaseSave
  let saveStarted
  const saveStartedPromise = new Promise((resolve) => { saveStarted = resolve })
  const delayedStore = {
    read: () => state,
    save: (next) => new Promise((resolve) => { saveStarted(); releaseSave = () => { state = next; resolve(next) } }),
  }
  const runner = { submit: () => ({ requestId: 'request-1' }), cancel: async () => {}, answerPermissionRequest: async () => {}, resetThread: async () => {}, rewindFiles: async () => ({ ok: true }) }
  const broker = new ProjectChatBroker({ store: delayedStore, runner, now: () => 100 })
  const creating = broker.createThread({ projectId: 'project-1', title: 'Delayed', source: 'user' })
  await saveStartedPromise
  const snapshot = broker.getSnapshot('project-1')
  let snapshotResolved = false
  void snapshot.then(() => { snapshotResolved = true })
  await Promise.resolve()
  assert.equal(snapshotResolved, false)
  releaseSave()
  await creating
  const afterSave = await snapshot
  assert.equal(afterSave.value.workspaceRevision, 1)
  assert.equal(afterSave.value.threads.length, 1)

  const ids = new Set()
  const idBroker = new ProjectChatBroker({ store: { read: () => state, save: async (next) => next }, runner, now: () => 100 })
  const first = await idBroker.createThread({ projectId: 'project-1', title: 'One', source: 'user' })
  const second = await idBroker.createThread({ projectId: 'project-1', title: 'Two', source: 'user' })
  ids.add(first.value.threadId)
  ids.add(second.value.threadId)
  assert.equal(ids.size, 2)

  const missingPath = workspace()
  missingPath.projects[0].pathMissing = true
  const missing = makeHarness(missingPath)
  const createRejected = await missing.broker.createThread({ projectId: 'project-1', title: 'No path', source: 'user' })
  assert.equal(createRejected.error.code, 'project-path-missing')
  const emptyPath = workspace([{ id: 'thread-1', projectId: 'project-1', title: 'One', createdAt: 1, updatedAt: 1, creationSource: { kind: 'user' }, chatState: { model: 'Claude Agent', items: [] } }])
  emptyPath.projects[0].path = ' '
  const empty = makeHarness(emptyPath)
  const submitRejected = await empty.broker.submitRun({ projectId: 'project-1', threadId: 'thread-1', text: 'No path' })
  assert.equal(submitRejected.error.code, 'project-path-missing')
})

test('broker maps accepted and terminal runs into the RuntimeEditCoordinator snapshot', async () => {
  const { RuntimeEditCoordinator } = loadTsModule(resolve(testDir, './runtime-edit-coordinator.ts'))
  const coordinator = new RuntimeEditCoordinator({ fingerprint: async () => 'fingerprint' })
  const thread = { id: 'thread-1', projectId: 'project-1', title: 'Thread', createdAt: 1, updatedAt: 1, creationSource: { kind: 'user' }, chatState: { model: 'Claude', items: [] } }
  const harness = makeHarness(workspace([thread]), { runtimeEditCoordinator: coordinator })
  assert.equal(harness.runner.runtimeEditHook, coordinator)
  const submitted = await harness.broker.submitRun({ projectId: 'project-1', threadId: thread.id, text: 'write it' })
  let snapshot = await harness.broker.getSnapshot('project-1')
  assert.equal(snapshot.value.runtimeEdit.potentialRunCount, 1)
  harness.runner.runtimeEditHook.beforeTool({ requestId: submitted.value.requestId, toolUseId: 'edit-1', toolName: 'Edit' })
  harness.runner.runtimeEditHook.afterTool({ requestId: submitted.value.requestId, toolUseId: 'edit-1', toolName: 'Edit', succeeded: true, hasProjectDiff: true })
  harness.broker.publish({ type: 'result', requestId: submitted.value.requestId, sessionId: 'session', result: 'done' })
  await harness.broker.idle()
  snapshot = await harness.broker.getSnapshot('project-1')
  assert.deepEqual(snapshot.value.runtimeEdit && {
    potentialRunCount: snapshot.value.runtimeEdit.potentialRunCount,
    activeAgentLeaseCount: snapshot.value.runtimeEdit.activeAgentLeaseCount,
    successfulMutationCount: snapshot.value.runtimeEdit.successfulMutationCount,
  }, { potentialRunCount: 0, activeAgentLeaseCount: 0, successfulMutationCount: 1 })

  const plan = makeHarness(workspace([structuredClone(thread)]), { runtimeEditCoordinator: new RuntimeEditCoordinator({ fingerprint: async () => 'fingerprint' }), permissionMode: () => 'plan' })
  await plan.broker.submitRun({ projectId: 'project-1', threadId: thread.id, text: 'plan only' })
  const plannedSnapshot = await plan.broker.getSnapshot('project-1')
  assert.equal(plannedSnapshot.value.runtimeEdit, undefined)
})

test('broker supplies the authoritative projectId alongside the project-root cwd', async () => {
  const thread = { id: 'thread-1', projectId: 'project-1', title: 'Thread', createdAt: 1, updatedAt: 1, creationSource: { kind: 'user' }, chatState: { model: 'Claude', items: [] } }
  const harness = makeHarness(workspace([thread]))
  const submitted = await harness.broker.submitRun({ projectId: 'project-1', threadId: thread.id, text: 'create a Runtime page' })
  assert.equal(submitted.ok, true)
  assert.equal(harness.runner.submitted[0].projectId, 'project-1')
  assert.equal(harness.runner.submitted[0].cwd, '/project')
})

test('broker emits the Runtime prompt flag only from Main-derived run context', async () => {
  const thread = { id: 'thread-1', projectId: 'project-1', title: 'Thread', createdAt: 1, updatedAt: 1, creationSource: { kind: 'user' }, chatState: { model: 'Claude', items: [{ type: 'message', id: 'user-1', role: 'user', content: 'old', status: 'done' }] } }
  const harness = makeHarness(workspace([thread]))
  const ordinary = await harness.broker.submitRun({ projectId: 'project-1', threadId: thread.id, text: 'ordinary' })
  assert.equal(ordinary.ok, true)
  assert.equal(harness.runner.submitted[0].projectRuntimePrompt, false)
  harness.broker.publish({ type: 'result', requestId: ordinary.value.requestId, sessionId: 'ordinary-session', result: 'done' })
  await harness.broker.idle()

  const edited = await harness.broker.editAndSubmitRun({ projectId: 'project-1', threadId: thread.id, messageId: 'user-1', text: 'runtime edit', routeGeneration: 1 }, { projectRuntimePrompt: true })
  assert.equal(edited.ok, true)
  assert.equal(harness.runner.submitted[1].projectRuntimePrompt, true)

  const managed = makeHarness()
  assert.equal((await managed.broker.ensureManagedThread({ projectId: 'project-1', threadId: 'managed-1', title: 'Managed', purpose: 'task-run', homePluginSlug: 'home' })).ok, true)
  assert.equal((await managed.broker.submitManagedRun({ projectId: 'project-1', threadId: 'managed-1', title: 'Managed', purpose: 'task-run', homePluginSlug: 'home', text: 'managed', promptMode: 'home-plugin-task-run', agentModeSettingsOverride: { enabled: true, todoEnabled: true } })).ok, true)
  assert.equal(managed.runner.submitted[0].projectRuntimePrompt, undefined)
})

test('ephemeral runtime-edit rebroadcast fresh-reads without saving or advancing workspace revision', () => {
  const { RuntimeEditCoordinator } = loadTsModule(resolve(testDir, './runtime-edit-coordinator.ts'))
  let saves = 0
  const initial = workspace()
  const coordinator = new RuntimeEditCoordinator({ fingerprint: async () => 'same' })
  const harness = makeHarness(initial, { runtimeEditCoordinator: coordinator, store: { read: () => initial, save: async (next) => { saves += 1; return next } } })
  coordinator.registerAcceptedRun({ projectId: 'project-1', requestId: 'request-1', permissionMode: 'auto' })
  harness.broker.broadcastProjectSnapshot('project-1')
  assert.equal(saves, 0)
  assert.equal(harness.broadcasts.at(-1).workspaceRevision, 0)
  assert.equal(harness.broadcasts.at(-1).snapshot.runtimeEdit.potentialRunCount, 1)
})

test('mid-run deltas stage in memory and only the terminal event commits durably', async () => {
  let state = workspace()
  const durableSaves = []
  const stagedWrites = []
  // A store that separates the two write kinds the broker may choose.
  const store = {
    read: () => state,
    current: () => state,
    save: async (next) => { durableSaves.push(next); state = next; return state },
    stage: (next) => { stagedWrites.push(next); state = next; return state },
  }
  const harness = makeHarness(state, { store })
  const created = await harness.broker.createThread({ projectId: 'project-1', title: 'Streaming', source: 'user' })
  const threadId = created.value.threadId
  const submitted = await harness.broker.submitRun({ projectId: 'project-1', threadId, text: 'go' })
  const requestId = submitted.value.requestId

  const durableBeforeStream = durableSaves.length
  for (let index = 1; index <= 12; index += 1) {
    harness.broker.publish({ type: 'assistant_delta', requestId, messageId: 'message-1', text: `chunk-${index}` })
  }
  harness.broker.publish({ type: 'tool_start', requestId, toolUseId: 'tool-1', name: 'Read', status: 'running' })
  await harness.broker.idle()

  assert.equal(durableSaves.length, durableBeforeStream, 'mid-run events must not trigger a durable workspace write')
  assert.ok(stagedWrites.length >= 13, 'each mid-run event stages the in-memory projection')
  // Renderers still see every delta: broadcasts read from the staged projection.
  const streamed = state.threads.find((thread) => thread.id === threadId)
  assert.ok(streamed.chatState.items.some((item) => item.type === 'message' && item.role === 'assistant'))

  harness.broker.publish({ type: 'result', requestId, sessionId: 'session-1', result: 'done' })
  await harness.broker.idle()
  assert.equal(durableSaves.length, durableBeforeStream + 1, 'the terminal event commits the run durably')
})

test('a store without the staging seam keeps saving durably on every event', async () => {
  let state = workspace()
  const durableSaves = []
  // Legacy/Runtime stores expose only read+save; the broker must not regress them.
  const store = { read: () => state, save: async (next) => { durableSaves.push(next); state = next; return state } }
  const harness = makeHarness(state, { store })
  const created = await harness.broker.createThread({ projectId: 'project-1', title: 'Streaming', source: 'user' })
  const submitted = await harness.broker.submitRun({ projectId: 'project-1', threadId: created.value.threadId, text: 'go' })

  const before = durableSaves.length
  harness.broker.publish({ type: 'assistant_delta', requestId: submitted.value.requestId, messageId: 'message-1', text: 'chunk' })
  await harness.broker.idle()
  assert.equal(durableSaves.length, before + 1)
})

test('broker preserves SDK final answer separately from accumulated assistant streaming content', async () => {
  const harness = makeHarness()
  const threadId = await createThread(harness, 'Illustration')
  const submitted = await harness.broker.submitRun({ projectId: 'project-1', threadId, text: 'Generate an illustration' })
  const requestId = submitted.value.requestId
  harness.broker.publish({ type: 'assistant_delta', requestId, messageId: 'accumulated', text: 'Progress with private tool payload and signed URL. ' })
  harness.broker.publish({ type: 'assistant_delta', requestId, messageId: 'accumulated', text: 'Created two images.' })
  harness.broker.publish({ type: 'result', requestId, sessionId: 'session', result: 'Created two images.' })
  await harness.broker.idle()
  const snapshot = await harness.broker.getSnapshot('project-1')
  assert.equal(snapshot.value.runs.find(run => run.requestId === requestId).finalResult, 'Created two images.')
  assert.equal(snapshot.value.runs.find(run => run.requestId === requestId).phase, 'succeeded')
})

test('skill execution creates a durable managed thread, submits and can be cancelled', async () => {
  const harness = makeHarness()
  const skill = { path: '/project/.claude/skills/output-1/SKILL.md', command: 'output-1', title: '/output-1' }
  const created = await harness.broker.createThread({ projectId: 'project-1', title: 'New thread', source: 'user', skill })
  assert.equal(created.ok, true)
  const thread = harness.state().threads.find((item) => item.id === created.value.threadId)
  assert.equal(thread.purpose, 'skill-run')
  assert.equal(thread.skillPath, skill.path)
  const submitted = await harness.broker.submitRun({ projectId: 'project-1', threadId: thread.id, text: '/output-1' })
  assert.equal(submitted.ok, true)
  assert.equal(harness.runner.submitted[0].text, '/output-1')
  assert.equal(harness.runner.submitted[0].cwd, '/project')
  const snapshot = (await harness.broker.getSnapshot('project-1')).value
  assert.equal(snapshot.threads[0].skillCommand, 'output-1')
  assert.equal(snapshot.threads[0].skillPath, undefined)
  const cancelled = await harness.broker.cancelRun({ projectId: 'project-1', threadId: thread.id, requestId: submitted.value.requestId, routeGeneration: snapshot.routeGeneration })
  assert.equal(cancelled.ok, true)
  assert.deepEqual(harness.runner.cancelled, [submitted.value.requestId])
})

test('switching backend via setThreadModel injects prior transcript handoffContext on next submit and stops once new session starts', async () => {
  const harness = makeHarness()
  const threadId = await createThread(harness, 'Cross backend handoff')
  const codexPick = { backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-5.3-codex' }
  const agyPick = { backendId: 'antigravity', providerId: 'antigravity', anthropicModel: 'gemini-4-neon-high' }

  // 1. First turn on Codex
  const first = await harness.broker.submitRun({ projectId: 'project-1', threadId, text: 'hi', modelPick: codexPick })
  assert.equal(first.ok, true)
  harness.broker.publish({
    type: 'session_start',
    requestId: first.value.requestId,
    sessionId: 'codex-session-1',
    backendId: 'codex',
    model: 'gpt-5.3-codex',
    cwd: '/project',
  })
  harness.broker.publish({
    type: 'result',
    requestId: first.value.requestId,
    sessionId: 'codex-session-1',
    result: '嗨！有什么我可以帮你做的？',
  })
  await harness.broker.idle()

  // 2. Switch model/backend via setThreadModel (clears sessionId & updates modelPick BEFORE next submit)
  const switched = await harness.broker.setThreadModel({ projectId: 'project-1', threadId, modelPick: agyPick, routeGeneration: 1 })
  assert.equal(switched.ok, true)

  // 3. Follow-up submit on Antigravity (modelPick now equals persisted modelPick, sessionId is undefined)
  const second = await harness.broker.submitRun({ projectId: 'project-1', threadId, text: '上一句话说了什么', modelPick: agyPick })
  assert.equal(second.ok, true)
  assert.equal(harness.runner.submitted[1].sessionId, undefined)
  assert.equal(harness.runner.submitted[1].modelPick?.backendId, 'antigravity')
  assert.match(harness.runner.submitted[1].handoffContext ?? '', /用户：hi/)
  assert.match(harness.runner.submitted[1].handoffContext ?? '', /助手：嗨！有什么我可以帮你做的？/)

  // 4. Antigravity establishes its own session -> subsequent turn resumes session without redundant handoffContext
  harness.broker.publish({
    type: 'session_start',
    requestId: second.value.requestId,
    sessionId: 'agy-session-1',
    backendId: 'antigravity',
    model: 'gemini-4-neon-high',
    cwd: '/project',
  })
  harness.broker.publish({
    type: 'result',
    requestId: second.value.requestId,
    sessionId: 'agy-session-1',
    result: '你上一句话说了 hi。',
  })
  await harness.broker.idle()

  const third = await harness.broker.submitRun({ projectId: 'project-1', threadId, text: '继续', modelPick: agyPick, handoffContext: 'stale renderer history' })
  assert.equal(third.ok, true)
  assert.equal(harness.runner.submitted[2].sessionId, 'agy-session-1')
  assert.equal(harness.runner.submitted[2].sessionBackendId, 'antigravity')
  assert.equal(harness.runner.submitted[2].handoffContext, undefined)
})

test('AC-HARNESS-005/006 stale catalog cannot move a disabled binding or overwrite its history', async () => {
  const pick = {backendId:'codex', providerId:'codex', anthropicModel:'same'}
  const thread = { id:'t', projectId:'project-1', title:'T', creationSource:{kind:'user'}, chatState:{model:'same',modelPick:pick,sessionId:'keep',sessionBackendId:'codex',items:[]} }
  let enabled = false
  const h = makeHarness(workspace([thread]), {preflight: ({modelPick}) => !enabled && modelPick?.backendId === 'codex' ? 'disabled' : undefined})
  const input = {projectId:'project-1',threadId:'t',text:'private'}
  for (const modelPick of [undefined,pick,{providerId:'other',anthropicModel:'same'}]) {
    assert.equal((await h.broker.submitRun({...input, modelPick})).ok,false)
    assert.deepEqual(h.state().threads,[thread])
    assert.equal(h.runner.resets.length + h.runner.submitted.length,0)
  }
  enabled = true
  assert.equal((await h.broker.submitRun(input)).ok,true)
  assert.equal(h.runner.submitted[0].sessionId,'keep')
})

test('AC-HARNESS-013 handoff budget includes the truncation notice', () => {
  const {buildHandoffContext} = loadTsModule(resolve(testDir, '../src/chat-handoff.ts'))
  const value = buildHandoffContext([{type:'message',role:'user',content:'x'.repeat(15000)+'tail'}])
  assert.ok(value.length <= 12000)
  assert.match(value,/tail/)
})

test('AC-HARNESS-006 historical Claude session without a pick requires explicit backend change', async () => {
  const thread = {id:'old',projectId:'project-1',title:'old',creationSource:{kind:'user'},chatState:{
    model:'legacy',sessionId:'keep',items:[{id:'u',type:'message',role:'user',content:'private',status:'done'}],
  }}
  const h=makeHarness(workspace([thread]))
  const input={projectId:'project-1',threadId:'old',text:'follow up'}
  const modelPick={backendId:'codex',providerId:'codex',anthropicModel:'same'}
  assert.equal((await h.broker.submitRun({...input,modelPick})).ok,false)
  assert.equal((await h.broker.editAndSubmitRun({...input,messageId:'u',routeGeneration:1,modelPick})).ok,false)
  assert.deepEqual(h.state().threads,[thread])
  assert.equal(h.runner.submitted.length+h.runner.resets.length,0)
  assert.equal((await h.broker.submitRun(input)).ok,true)
  assert.equal(h.runner.submitted[0].sessionId,'keep')
  assert.equal(h.runner.submitted[0].handoffContext,undefined)
})

test('AC-CLI-006 managed work is rejected before writing the prompt if the original tool is missing',async()=>{
  let attempt
  const h=makeHarness(workspace(),{preflight:input=>{attempt=input;return '未安装 Claude Code'}})
  const info={projectId:'project-1',threadId:'managed',title:'Managed',purpose:'task-run',homePluginSlug:'home'}
  assert.equal((await h.broker.ensureManagedThread(info)).ok,true)
  const before=structuredClone(h.state())
  const result=await h.broker.submitManagedRun({...info,text:'test',promptMode:'home-plugin-task-run',agentModeSettingsOverride:{enabled:true,todoEnabled:true}})
  assert.equal(result.ok,false)
  assert.equal(attempt.text,'test')
  assert.match(result.error.message,/未安装/)
  assert.equal(h.runner.submitted.length,0)
  assert.deepEqual(h.state(),before)
})

test('AC-REC-6 project model snapshot, effort-only change and default reset do not discard CLI session',async()=>{
  const h=makeHarness()
  const threadId=await createThread(h,'Effort')
  const scope={projectId:'project-1',threadId,routeGeneration:1}
  const initial={backendId:'deepseek-harness',providerId:'deepseek-harness',anthropicModel:'deepseek-flash'}
  const first=await h.broker.submitRun({...scope,modelPick:initial,text:'first'})
  const requestId=first.value.requestId
  h.broker.publish({type:'session_start',requestId,sessionId:'existing',backendId:initial.backendId,model:initial.anthropicModel,cwd:'/project'})
  h.broker.publish({type:'result',requestId,sessionId:'existing',result:'ok'})
  await h.broker.idle()
  const before=h.runner.resets.length
  for(const modelPick of [{...initial,reasoningEffort:'off'},initial,{...initial,reasoningEffort:'high'}]) {
    assert.equal((await h.broker.setThreadModel({...scope,modelPick})).ok,true)
    const snapshot=await h.broker.getSnapshot('project-1')
    assert.deepEqual(snapshot.value.threads.find(t=>t.id===threadId).chatState.modelPick,modelPick)
  }
  const next=await h.broker.submitRun({...scope,text:'next'})
  assert.equal(next.ok,true)
  assert.equal(h.runner.resets.length,before)
  assert.equal(h.runner.submitted[1].sessionId,'existing')
  assert.equal(h.runner.submitted[1].modelPick.reasoningEffort,'high')
})

function folderHarness(t) {
  const root = fs.realpathSync(fs.mkdtempSync(resolve(tmpdir(), 'agentos-broker-folders-')))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const folders = ['源码', '素材 库'].map((name, index) => {
    const path = resolve(root, name)
    fs.mkdirSync(path)
    fs.writeFileSync(resolve(path, 'readme.md'), name)
    return { name, path, id: 'folder-' + index }
  })
  const state = workspace()
  Object.assign(state.projects[0], { path: folders[0].path, space: { folders } })
  return { h: makeHarness(state), project: state.projects[0], primary: folders[0].path, extra: folders[1].path, root }
}

test('AC-PAPP-003 project-window snapshots disclose only per-conversation directory availability', async t => {
  const { h, primary, extra, root } = folderHarness(t)
  const original = await createThread(h, 'Original')
  const project = h.state().projects[0]
  project.path = extra
  project.space.folders.reverse()
  const fresh = await createThread(h, 'Fresh')
  const revision = h.state().workspaceRevision
  const status = snapshot => ({
    primary: snapshot.project.pathMissing,
    original: snapshot.threads.find(thread => thread.id === original).directoryMissing,
    fresh: snapshot.threads.find(thread => thread.id === fresh).directoryMissing,
  })
  const read = async () => {
    const result = await h.broker.getSnapshot('project-1')
    assert.equal(result.ok, true)
    assert.ok(!JSON.stringify(result.value).includes(root))
    assert.ok(!JSON.stringify(result.value).includes('"cwd"'))
    return status(result.value)
  }
  fs.renameSync(extra, extra + '.offline')
  assert.deepEqual(await read(), { primary: true, original: false, fresh: true })
  fs.renameSync(extra + '.offline', extra)
  h.broker.broadcastProjectSnapshot('project-1')
  assert.deepEqual(status(h.broadcasts.at(-1).snapshot), { primary: true, original: false, fresh: true })
  assert.deepEqual(await read(), { primary: false, original: false, fresh: false })
  fs.renameSync(primary, primary + '.offline')
  assert.deepEqual(await read(), { primary: false, original: true, fresh: false })
  fs.renameSync(primary + '.offline', primary)
  h.state().projects[0].space.folders.pop()
  assert.deepEqual(await read(), { primary: false, original: true, fresh: false })
  assert.equal(h.state().workspaceRevision, revision)
  assert.equal(h.state().threads.some(thread => 'directoryMissing' in thread), false)
  const legacy = makeHarness()
  await createThread(legacy, 'Legacy')
  assert.equal('directoryMissing' in (await legacy.broker.getSnapshot('project-1')).value.threads[0], false)
})

test('AC-PAPP-003 existing conversations keep cwd, new conversations use the primary folder and ignore client paths', async t => {
  const { h, primary, extra, root } = folderHarness(t)
  const original = await createThread(h, 'Original')
  assert.equal(h.state().threads[0].chatState.cwd, primary)
  const project = h.state().projects[0]
  project.path = extra
  project.space.folders.reverse()
  const fresh = await createThread(h, 'Fresh')
  assert.equal(h.state().threads[0].chatState.cwd, extra)
  assert.equal(h.broker.projectBusy('project-1'), false)
  for (const [threadId, cwd, other] of [[original, primary, extra], [fresh, extra, primary]]) {
    const started = await h.broker.submitRun({ projectId: 'project-1', threadId, text: 'Read readme.md',
      cwd: root, additionalDirectories: [root], projectApp: true })
    assert.equal(started.ok, true)
    assert.equal(h.broker.projectBusy('project-1'), true)
    const sent = h.runner.submitted.at(-1)
    assert.equal(sent.cwd, cwd)
    assert.deepEqual(sent.additionalDirectories, [other])
    assert.equal(sent.projectApp, undefined)
    const requestId = started.value.requestId
    h.broker.publish({ type: 'session_start', requestId, sessionId: 'session', cwd: root })
    h.broker.publish({ type: 'result', requestId, sessionId: 'session', result: 'done' })
    await h.broker.idle()
    assert.equal(h.broker.projectBusy('project-1'), false)
    assert.equal(h.state().threads.find(t => t.id === threadId).chatState.cwd, cwd)
  }
  const old = h.state().threads.find(t => t.id === original)
  const messageId = old.chatState.items.find(i => i.type === 'message' && i.role === 'user').id
  const restart = makeHarness(structuredClone(h.state()))
  const edited = await restart.broker.editAndSubmitRun({ projectId: 'project-1', threadId: original, messageId, text: 'retry', routeGeneration: 1 })
  assert.equal(edited.ok, true)
  assert.equal(restart.runner.submitted[0].cwd, primary)
  assert.deepEqual(restart.runner.submitted[0].additionalDirectories, [extra])
})

test('AC-PAPP-003 a detached conversation fails closed on submit, edited replay and rewind, without changing history', async t => {
  const { h, extra } = folderHarness(t)
  const threadId = await createThread(h, 'Old')
  const project = h.state().projects[0]
  project.path = extra
  project.space.folders.shift()
  const input = { projectId: 'project-1', threadId, text: 'Never run', routeGeneration: 1 }
  for (const method of ['submitRun','editAndSubmitRun','rewindFileDiff']) {
    const refused = await h.broker[method](input)
    assert.equal(refused.ok, false)
    assert.equal(refused.error.code, 'project-path-missing')
  }
  assert.deepEqual(h.runner.submitted, [])
  assert.deepEqual(h.runner.rewinds, [])
  assert.deepEqual(h.state().threads[0].chatState.items, [])
})

test('AC-PAPP-003 offline or redirected folders never expand the CLI grant or resume a stale session', async t => {
  const { h, primary, extra, root } = folderHarness(t)
  const threadId = await createThread(h, 'Old')
  const old = h.state().threads[0]
  old.chatState.sessionId = 'stale'
  fs.renameSync(extra, resolve(root, 'disk-offline'))
  if (process.platform !== 'win32') fs.symlinkSync(root, extra, 'dir')
  const result = await h.broker.submitRun({ projectId: 'project-1', threadId, text: 'another turn' })
  assert.equal(result.ok, true)
  assert.deepEqual(h.runner.resets,[threadId])
  const sent = h.runner.submitted[0]
  assert.equal(sent.sessionId, undefined)
  assert.equal(sent.cwd, primary)
  assert.deepEqual(sent.additionalDirectories, [])
  assert.equal(sent.offlineDirectoryCount, 1)
  fs.renameSync(primary, resolve(root, 'old'))
  if (process.platform !== 'win32') fs.symlinkSync(root, primary, 'dir')
  const stale = await h.broker.createThread({ projectId:'project-1',title:'No fallback',source:'user' })
  assert.equal(stale.error.code, 'project-path-missing')
})

test('AC-PAPP-002/003 only an idle project can drop its CLI cache, and app projects never start website development in chat', async t => {
  const { h, primary } = folderHarness(t)
  const projectId = 'project-1'
  h.state().projects[0].space.home = { enabled:true, appId:'app', root:resolve(primary,'.agentos') }
  const threadId = await createThread(h, 'Plain conversation')
  const run = await h.broker.submitRun({ projectId, threadId, text:'hello' }, { projectRuntimePrompt: true })
  assert.equal(h.runner.submitted[0].projectRuntimePrompt, false)
  await assert.rejects(h.broker.resetProjectSessions(projectId), /仍在运行/)
  assert.equal(h.runner.resets.length, 0)
  h.broker.publish({ type:'result', requestId:run.value.requestId, sessionId:'current', result:'ok' })
  await h.broker.idle()
  await h.broker.resetProjectSessions('another-project')
  assert.equal(h.runner.resets.length, 0)
  await h.broker.resetProjectSessions(projectId)
  assert.deepEqual(h.runner.resets, [threadId])
})

test('AC-PAPP-003 rewind keeps the original cwd and fails closed when a change leaves the attached folders', async t => {
  const { h, primary, extra, root } = folderHarness(t)
  const projectId = 'project-1'
  const threadId = await createThread(h, 'Old')
  const project = h.state().projects[0]
  project.path = extra
  project.space.folders.reverse()
  const { value:{requestId} } = await h.broker.submitRun({ projectId, threadId, text:'edit' })
  for (const [id, directory] of [['inside', primary], ['outside', root]]) {
    const files = [{ path:resolve(directory,'readme.md'),relativePath:'readme.md',status:'modified',additions:1,deletions:0,hunks:[] }]
    h.broker.publish({ type:'file_diff', requestId, changeSetId:id, checkpointId:'c-' + id, files })
  }
  h.broker.publish({ type:'result', requestId, sessionId:'current', result:'ok' })
  await h.broker.idle()
  const rewind = changeSetId => h.broker.rewindFileDiff({ projectId, threadId, changeSetId, routeGeneration:1 })
  assert.equal((await rewind('inside')).ok, true)
  assert.equal((await rewind('outside')).ok, false)
  assert.equal(h.runner.rewinds.length, 1)
  assert.equal(h.runner.rewinds[0].cwd, primary)
})

const botModel = { backendId: 'codex', providerId: 'codex', anthropicModel: 'fixture-model' }
const mainWindow = { mainWindow: true, projectRuntimePrompt: false }
function botFixture() {
  const a = { id: 'alpha', name: '策划', role: '产品', instructions: 'INSTRUCTION_ALPHA', modelPick: botModel, revision: 1 }
  const b = { id: 'beta', name: '研究', role: '研究', instructions: 'INSTRUCTION_BETA', revision: 1 }
  const bots = {
    get: id => [a, b].find(bot => bot.id === id),
    workspacePath: () => fs.realpathSync(tmpdir()),
    context(id, project) {
      const profile = this.get(id)
      if (!profile || profile.archived) throw new Error('archived')
      return { profile, instructions: profile.instructions, memory: 'SECRET_' + profile.id, stamp: profile.id + profile.revision + project.id }
    },
  }
  return { bots, a, b }
}

test('AC-BOT-003/007 私聊只用主进程定位的工作目录，支持首启和多线程，普通创建/跨角色/分支不能绕过', async () => {
  const { bots, a } = botFixture()
  const h = makeHarness(null, { bots })
  const { project, threadId } = await h.broker.createBotChat({ botId: a.id, title: '新对话', path: '/wrong' })
  assert.equal(project.id, 'bot-home:alpha')
  assert.equal(project.path, bots.workspacePath())
  const route = { projectId: project.id, threadId, routeGeneration: 1 }
  assert.equal((await h.broker.createThread({ ...route, title: '绕过', source: 'user' })).ok, false)
  await assert.rejects(h.broker.bindBot({ ...route, botId: 'beta' }))
  await assert.rejects(h.broker.bindBot(route))
  await assert.rejects(h.broker.createDiscussionThreads(threadId, []))
  assert.equal((await h.broker.submitRun({ ...route, text: '私聊' }, { projectRuntimePrompt: true })).ok, false)
  const sent = await h.broker.submitRun({ ...route, text: '私聊' }, mainWindow)
  assert.equal(sent.ok, true)
  assert.equal(h.runner.submitted[0].cwd, project.path)
  assert.deepEqual(h.runner.submitted[0].modelPick, botModel)
  const user = h.state().threads[0].chatState.items[0]
  assert.equal((await h.broker.forkThread({ ...route, messageId: user.id })).ok, false)
  const second = await h.broker.createBotChat({ botId: a.id, title: '新对话' })
  assert.notEqual(second.threadId, threadId)
  assert.equal(h.state().projects.length, 1)
  assert.equal(h.state().threads.length, 2)
  assert.equal(h.state().threads[0].chatState.items.length, 0)
  assert.equal(h.state().threads[1].title, '私聊')
  assert.doesNotMatch(JSON.stringify([h.state(), h.broadcasts, h.runner.submitted]), /INSTRUCTION_|SECRET_/)
})

test('AC-BOT-004/005/006 项目切换同型号身份保留一个线程、公开历史和署名，剥离摘要，重发及切回通用恢复模型', async () => {
  const { bots, a, b } = botFixture()
  const h = makeHarness(workspace(), { bots })
  const threadId = await createThread(h, '原项目')
  const route = { projectId: 'project-1', threadId, routeGeneration: 1 }
  const generalModel = { providerId: 'claude', anthropicModel: 'original' }
  const chat = h.state().threads[0].chatState
  chat.modelPick = generalModel
  chat.sessionId = 'old-session'
  chat.items.push({ type: 'message', id: 'old', role: 'assistant', content: '原来的公开回复', status: 'done' },
    { type: 'context_compaction', id: 'handoff-1', status: 'done', summary: 'PRIVATE_DIGEST' })
  await assert.rejects(h.broker.bindBot({ ...route, routeGeneration: 0, botId: a.id }))
  await h.broker.bindBot({ ...route, botId: a.id })
  const sent = await h.broker.submitRun({ ...route, text: '策划任务', handoffContext: 'UNTRUSTED' }, mainWindow)
  assert.equal(sent.ok, true)
  assert.equal(h.runner.submitted[0].sessionId, undefined)
  assert.match(h.runner.submitted[0].handoffContext, /原来的公开回复/)
  assert.doesNotMatch(h.runner.submitted[0].handoffContext, /PRIVATE_DIGEST|UNTRUSTED/)
  await assert.rejects(h.broker.bindBot({ ...route, botId: b.id }))
  h.broker.publish({ type: 'result', requestId: sent.value.requestId, result: '第一位的回复', sessionId: 'alpha-session' })
  await h.broker.idle()
  const snap = (await h.broker.getSnapshot(route.projectId)).value.threads[0]
  assert.deepEqual(snap.bot.active, { id: a.id, name: a.name })
  assert.equal(snap.bot.sessionStamp, undefined)
  assert.equal(snap.chatState.items[0].bot, undefined)
  assert.deepEqual(snap.chatState.items.slice(-2).map(item => item.bot), [snap.bot.active, snap.bot.active])
  assert.doesNotMatch(JSON.stringify(snap), /PRIVATE_DIGEST|INSTRUCTION_|SECRET_/)
  await h.broker.bindBot({ ...route, botId: b.id })
  const next = await h.broker.submitRun({ ...route, text: '研究任务' }, mainWindow)
  assert.equal(next.ok, true)
  assert.equal(h.runner.submitted[1].sessionId, undefined)
  assert.deepEqual(h.runner.submitted[1].modelPick, botModel)
  assert.match(h.runner.submitted[1].handoffContext, /第一位的回复/)
  h.broker.publish({ type: 'result', requestId: next.value.requestId, result: '第二位的回复', sessionId: 'beta-session' })
  await h.broker.idle()
  b.revision++
  b.name = '研究员'
  const changed = await h.broker.submitRun({ ...route, text: '新任务' }, mainWindow)
  assert.equal(changed.ok, true)
  assert.equal(h.runner.submitted[2].sessionId, undefined)
  h.broker.publish({ type: 'result', requestId: changed.value.requestId, result: '新回复', sessionId: 'beta-fresh' })
  await h.broker.idle()
  const transcript = h.state().threads[0].chatState.items
  assert.equal(transcript.at(-1).bot.name, '研究员')
  assert.equal(transcript.at(-3).bot.name, '研究')
  const edited = await h.broker.editAndSubmitRun({ ...route, messageId: transcript.at(-2).id, text: '编辑' }, mainWindow)
  assert.equal(edited.ok, true)
  h.broker.publish({ type: 'result', requestId: edited.value.requestId, result: '编辑后回复', sessionId: 'beta-edit' })
  await h.broker.idle()
  await h.broker.bindBot(route)
  const [restored] = h.state().threads
  assert.equal(h.state().threads.length, 1)
  assert.equal(restored.id, threadId)
  assert.equal(restored.bot.active, undefined)
  assert.deepEqual(restored.bot.participants.map(p => p.id), ['alpha', 'beta'])
  assert.deepEqual(restored.chatState.modelPick, generalModel)
  assert.equal(restored.chatState.sessionId, undefined)
  assert.equal(restored.chatState.items.at(-1).bot.id, b.id)
  assert.equal((await h.broker.submitRun({ ...route, text: '通用' }, mainWindow)).ok, true)
  assert.equal(Object.getOwnPropertySymbols(h.runner.submitted.at(-1)).length, 0)
  assert.equal(h.state().threads[0].chatState.items.at(-1).bot, undefined)
  assert.ok(h.runner.resets.length >= 4)
})

test('AC-BOT-005/009 已停用、归档、固定型号漂移和群聊忙时拒绝错误身份，显式重新绑定后可用', async () => {
  const { bots, a } = botFixture()
  let busy = true, disabled = false
  const h = makeHarness(workspace(), { bots, groupBusy: () => busy, preflight: ({ modelPick }) => disabled && modelPick ? '已停用' : undefined })
  const route = { threadId: await createThread(h, '原项目'), projectId: 'project-1', routeGeneration: 1 }
  await assert.rejects(h.broker.bindBot({ ...route, botId: a.id }))
  busy = false
  disabled = true
  await assert.rejects(h.broker.bindBot({ ...route, botId: a.id }), /已停用/)
  disabled = false
  await h.broker.bindBot({ ...route, botId: a.id })
  const nextPick = { ...botModel, anthropicModel: 'new-model' }
  assert.equal((await h.broker.setThreadModel({ ...route, modelPick: nextPick }, mainWindow)).ok, false)
  assert.equal((await h.broker.submitRun({ ...route, text: 'x', modelPick: nextPick }, mainWindow)).ok, false)
  a.archived = true
  assert.equal((await h.broker.submitRun({ ...route, text: 'x' }, mainWindow)).ok, false)
  a.archived = false
  a.modelPick = nextPick
  assert.equal((await h.broker.submitRun({ ...route, text: 'x' }, mainWindow)).ok, false)
  assert.equal(h.runner.submitted.length, 0)
  assert.equal(h.state().threads[0].chatState.items.length, 0)
  await h.broker.bindBot({ ...route, botId: a.id })
  assert.equal((await h.broker.submitRun({ ...route, text: 'x' }, mainWindow)).ok, true)
  assert.deepEqual(h.runner.submitted[0].modelPick, nextPick)
})

test('AC-BOT-008 群聊复核主持身份，按 ID 留参与记录，同型号不混入普通模型或私有记忆', async () => {
  const { bots, a, b } = botFixture()
  const h = makeHarness(workspace(), { bots })
  const route = { projectId: 'project-1', threadId: await createThread(h, '群聊'), routeGeneration: 1 }
  const host = { ...botModel, bot: { id: a.id, name: a.name } }
  const guest = { ...botModel, bot: { id: b.id, name: b.name } }
  const start = {
    op: 'append', threadId: route.threadId, expectedTail: '', host,
    message: { type: 'message', id: 'ask', role: 'user', content: '讨论', status: 'done',
      group: { kind: 'request', round: 'round', host, members: [guest], through: 0 } },
  }
  await assert.rejects(h.broker.commitGroup(start), /changed/)
  await h.broker.bindBot({ ...route, botId: a.id })
  await assert.rejects(h.broker.commitGroup({ ...start, host: guest }), /changed/)
  await h.broker.commitGroup(start)
  assert.deepEqual(h.state().threads[0].bot.participants, [host.bot, guest.bot])
  await assert.rejects(h.broker.commitGroup({ ...start, op: 'exclude', host: guest, expectedTail: 'ask', round: 'round', pick: guest }), /changed/)
  const sent = await h.broker.submitRun({ ...route, text: '群聊之后' }, mainWindow)
  assert.equal(sent.ok, true)
  const payload = h.runner.submitted[0]
  assert.equal(payload.privateAudience, true)
  assert.equal(payload[Object.getOwnPropertySymbols(payload)[0]].memory, '')
  const another = makeHarness(workspace(), { bots })
  const regular = await createThread(another, '普通主持')
  await another.broker.commitGroup({ ...start, threadId: regular, host: botModel,
    message: { ...start.message, group: { ...start.message.group, host: botModel } } })
  assert.deepEqual(another.state().threads[0].chatState.modelPick, botModel)
  assert.deepEqual(another.state().threads[0].bot.participants, [guest.bot])
  assert.equal(another.state().threads[0].bot.active, undefined)
})

test('AC-BOT-005/007 项目弹窗不能启动、重提、改型号或复制角色，主窗口分支只沿用公开历史', async () => {
  const { bots, b } = botFixture()
  const h = makeHarness(workspace(), { bots })
  const route = { projectId: 'project-1', threadId: await createThread(h, '角色分支'), routeGeneration: 1 }
  await h.broker.bindBot({ ...route, botId: b.id, modelPick: botModel })
  const thread = h.state().threads[0]
  thread.bot.sessionStamp = 'stale'
  thread.chatState.sessionId = 'native-secret'
  thread.chatState.sessionBackendId = 'codex'
  thread.chatState.items.push(
    { type: 'context_compaction', id: 'handoff-old', status: 'done', summary: 'DO_NOT_TRANSFER' },
    { type: 'message', id: 'q', role: 'user', status: 'done', content: '可见问题', bot: thread.bot.active },
  )
  const secondary = { projectRuntimePrompt: true }
  assert.equal((await h.broker.forkThread({ ...route, messageId: 'q' }, secondary)).ok, false)
  assert.equal((await h.broker.setThreadModel({ ...route, modelPick: botModel }, secondary)).ok, false)
  assert.equal((await h.broker.submitRun({ ...route, text: 'x' }, secondary)).ok, false)
  assert.equal((await h.broker.editAndSubmitRun({ ...route, messageId: 'q', text: 'y' }, secondary)).ok, false)
  assert.equal((await h.broker.submitRun({ ...route, text: 'automatic' })).ok, false)
  assert.equal(h.runner.submitted.length, 0)
  assert.equal(h.state().threads.length, 1)
  const fork = await h.broker.forkThread({ ...route, messageId: 'q' }, mainWindow)
  assert.equal(fork.ok, true)
  const child = h.state().threads[0]
  assert.equal(child.bot.active.id, b.id)
  assert.equal(child.bot.sessionStamp, undefined)
  assert.equal(child.chatState.sessionId, undefined)
  assert.doesNotMatch(JSON.stringify(child), /native-secret|DO_NOT_TRANSFER/)
  const sent = await h.broker.submitRun({ ...route, threadId: child.id, text: '接着做' }, mainWindow)
  assert.equal(sent.ok, true)
  const payload = h.runner.submitted[0]
  assert.match(payload.handoffContext, /可见问题/)
  assert.doesNotMatch(payload.handoffContext, /native-secret|DO_NOT_TRANSFER/)
  assert.equal(payload.privateAudience, true)
  assert.equal(payload[Object.getOwnPropertySymbols(payload)[0]].memory, '')
})

test('AC-BOT-005 固定 dsh 的编辑重发在握手失败时保留原文，未授权窗口不触发握手', async () => {
  const { bots, a } = botFixture()
  a.modelPick = { backendId: 'deepseek-harness', providerId: 'deepseek-harness', anthropicModel: 'fixture' }
  const prepared = []
  const h = makeHarness(workspace(), { bots, prepare: async pick => { prepared.push(pick); return '握手失败' } })
  const route = { projectId: 'project-1', threadId: await createThread(h, 'dsh'), routeGeneration: 1 }
  await h.broker.bindBot({ ...route, botId: a.id })
  const current = h.state().threads[0]
  current.chatState.items.push({ type: 'message', id: 'q', role: 'user', status: 'done', content: '原文' })
  const retry = { ...route, messageId: 'q', text: '替换' }
  assert.equal((await h.broker.editAndSubmitRun(retry, { projectRuntimePrompt: true })).ok, false)
  assert.equal(prepared.length, 0)
  const rejected = await h.broker.editAndSubmitRun(retry, mainWindow)
  assert.equal(rejected.ok, false)
  assert.equal(rejected.error.message, '握手失败')
  assert.deepEqual(prepared, [a.modelPick])
  assert.equal(h.state().threads[0].chatState.items[0].content, '原文')
  assert.equal(h.runner.submitted.length, 0)
})

test('AC-BOT-005/007 回滚检查助手、窗口和会话归属，切换身份后旧检查点永久失效', async () => {
  const { bots, b } = botFixture()
  const h = makeHarness(workspace(), { bots })
  const route = { projectId: 'project-1', threadId: await createThread(h, '可回滚'), routeGeneration: 1 }
  await h.broker.bindBot({ ...route, botId: b.id })
  const sent = await h.broker.submitRun({ ...route, text: '修改' }, mainWindow)
  const requestId = sent.value.requestId
  h.broker.publish({ type: 'file_diff', requestId, changeSetId: 'edit', checkpointId: 'private-checkpoint', files: [] })
  h.broker.publish({ type: 'result', requestId, sessionId: 'private-session', result: '完成' })
  await h.broker.idle()
  const diff = { ...route, changeSetId: 'edit' }
  assert.equal((await h.broker.rewindFileDiff(diff, { projectRuntimePrompt: true })).ok, false)
  b.revision++
  assert.equal((await h.broker.rewindFileDiff(diff, mainWindow)).ok, false)
  assert.equal(h.runner.rewinds.length, 0)
  b.revision--
  assert.equal((await h.broker.rewindFileDiff(diff, mainWindow)).ok, true)
  const rewind = h.runner.rewinds[0]
  assert.equal(rewind.sessionId, 'private-session')
  assert.equal(rewind[Object.getOwnPropertySymbols(rewind)[0]], h.state().threads[0].bot.sessionStamp)
  await h.broker.bindBot(route)
  const historical = h.state().threads[0].chatState.items.find(item => item.type === 'file_diff')
  assert.equal(historical.rewindable, false)
  assert.equal(historical.checkpointId, undefined)
  assert.equal((await h.broker.rewindFileDiff(diff, mainWindow)).ok, false)
})

test('AC-BOT-007 复制到其他线程的旧会话句柄不会被恢复，即使两边型号和身份相同', async () => {
  const { bots, a } = botFixture()
  const h = makeHarness(workspace(), { bots })
  const route = { projectId: 'project-1', threadId: await createThread(h, '源'), routeGeneration: 1 }
  await h.broker.bindBot({ ...route, botId: a.id })
  const source = await h.broker.submitRun({ ...route, text: '原问题' }, mainWindow)
  h.broker.publish({ type: 'result', requestId: source.value.requestId, sessionId: 'private-session', result: '公开回答' })
  await h.broker.idle()
  const original = structuredClone(h.state().threads[0])
  for (const withBot of [false, true]) {
    const copied = structuredClone(original)
    copied.id = withBot ? 'copy-bot' : 'copy-plain'
    if (!withBot) delete copied.bot
    h.state().threads.push(copied)
    const sent = await h.broker.submitRun({ ...route, threadId: copied.id, text: '新问题' }, mainWindow)
    assert.equal(sent.ok, true)
    assert.equal(h.runner.submitted.at(-1).sessionId, undefined)
    assert.match(h.runner.submitted.at(-1).handoffContext, /公开回答/)
    assert.ok(h.runner.resets.includes(copied.id))
  }
  assert.equal(h.state().threads[0].chatState.sessionId, 'private-session')
})

test('AC-BOT-007 队列中重新核对 Bot 身份，副窗口不能审批、终止、改写或归档，主窗口仍可正常操作', async () => {
  const { bots, a } = botFixture()
  const h = makeHarness(workspace(), { bots, promptOwnerCandidates: () => [7, 1] })
  const route = { projectId: 'project-1', threadId: await createThread(h, '审批'), routeGeneration: 1 }
  const other = { mainWindow: false, projectRuntimePrompt: false }
  const binding = h.broker.bindBot({ ...route, botId: a.id })
  const stalePin = h.broker.setThreadPinned({ ...route, pinned: true }, other)
  await binding
  assert.equal((await stalePin).error.code, 'sender-not-authorized')
  assert.equal((await h.broker.archiveThread(route, other)).error.code, 'sender-not-authorized')
  assert.equal((await h.broker.markFileDiffReviewed({ ...route, changeSetId: 'fake' }, other)).error.code, 'sender-not-authorized')
  assert.equal((await h.broker.submitRun({ ...route, text: '伪造', mainWindow: true }, other)).ok, false)
  const sent = await h.broker.submitRun({ ...route, text: '真实' }, mainWindow)
  const requestId = sent.value.requestId
  h.broker.publish({ type: 'permission_request', requestId, permissionRequestId: 'bot-approval',
    toolUseId: 'tool', toolName: 'Write', title: 'Write', displayName: 'Write', description: 'private' })
  await h.broker.idle()
  const answer = { ...route, requestId, promptId: 'bot-approval', response: { permissionRequestId: 'bot-approval', behavior: 'allow' } }
  assert.equal((await h.broker.answerPrompt(answer, 7, other)).error.code, 'sender-not-authorized')
  assert.equal((await h.broker.cancelRun({ ...route, requestId }, other)).error.code, 'sender-not-authorized')
  assert.equal((await h.broker.cancelManagedRun({ ...route, requestId })).ok, false)
  assert.equal(h.runner.responses.length, 0)
  assert.equal(h.runner.cancelled.length, 0)
  h.broker.setPromptOwnerCandidates('bot-approval', [1])
  assert.equal((await h.broker.answerPrompt(answer, 1, mainWindow)).ok, true)
  assert.equal((await h.broker.cancelRun({ ...route, requestId }, mainWindow)).ok, true)
  assert.equal(h.runner.responses.length, 1)
  assert.deepEqual(h.runner.cancelled, [requestId])
})

test('library authority originates in Main, is ephemeral and requires reselection on edit', async () => {
  const h = makeHarness()
  const threadId = await createThread(h, '资料')
  const route = { projectId:'project-1', threadId, text:'查阅' }
  const refs = [{kind:'document', id:'doc_1'}]
  const submitted = await h.broker.submitRun({ ...route, libraryRefs:refs }, mainWindow)
  assert.equal(submitted.ok, true)
  const payload = h.runner.submitted[0]
  const authority = Object.getOwnPropertySymbols(payload).find(key => key.description === "library-turn")
  assert.ok(authority)
  assert.equal(payload[authority], true)
  assert.deepEqual(payload.libraryRefs, refs)
  assert.doesNotMatch(JSON.stringify(h.state()), /doc_1|libraryRefs/)
  h.broker.publish({ type:'result', requestId:submitted.value.requestId, result:'已阅', sessionId:'old' })
  await h.broker.idle()
  const edit = await h.broker.editAndSubmitRun({ ...route, routeGeneration:1, messageId:h.state().threads[0].chatState.items[0].id, text:'改问' }, mainWindow)
  assert.equal(edit.ok, false)
  assert.equal(h.state().threads[0].chatState.items[0].hadLibraryReferences, true)
  assert.equal(h.runner.submitted.length, 1)
  const ordinary = await h.broker.submitRun({ ...route, text:'普通问题' }, mainWindow)
  h.broker.publish({type:'result',requestId:ordinary.value.requestId,result:'完成'})
  await h.broker.idle()
  const message = h.state().threads[0].chatState.items.find(item=>item.content==='普通问题')
  const revised = await h.broker.editAndSubmitRun({ ...route,routeGeneration:1,messageId:message.id,text:'改问' }, mainWindow)
  assert.equal(revised.ok,true)
  assert.equal(h.runner.submitted[2][authority],true)
  assert.equal(h.runner.submitted[2].libraryRefs,undefined)
})

test('untrusted callers, sibling contexts and explicit opt-out cannot attach a library', async () => {
  const user = { kind:'user' }
  const libraryRefs = [{ kind:'group', id:'g' }]
  for (const [context, source, patch, text='查阅'] of [
    [{},user,{}], [{projectRuntimePrompt:true},user,{}], [mainWindow,{kind:'app-command'},{}],
    [mainWindow,{kind:'website',bindingId:'task',receivedAt:1},{}],
    [mainWindow,{kind:'user',parentThreadId:'other'},{}], [mainWindow,{kind:'user',originThreadId:'other'},{}],
    [mainWindow,user,{purpose:'skill-run'}], [mainWindow,user,{bot:{participants:[]}}],
    [mainWindow,user,{},'不要查资料库'], [mainWindow,user,{},'/plan'],
  ]) {
    const h = makeHarness(workspace([{id:'t', projectId:'project-1', title:'test', createdAt:1, updatedAt:1,
      creationSource:source, chatState:{model:'Claude',items:[]}, ...patch}]))
    const route = {projectId:'project-1',threadId:'t',text}
    const rejected = await h.broker.submitRun({ ...route, libraryRefs, mainWindow:true }, context)
    assert.equal(rejected.ok, false, JSON.stringify([source,patch,text]))
    assert.match(rejected.error.message, /资料/)
    assert.equal(h.runner.submitted.length, 0)
    assert.equal(h.state().threads[0].chatState.items.length, 0)
    assert.equal((await h.broker.submitRun(route, context)).ok, true)
    const expected = text === '不要查资料库' ? ['project-awareness'] : []
    assert.deepEqual(Object.getOwnPropertySymbols(h.runner.submitted[0]).map(key=>key.description), expected,JSON.stringify([context,source,patch,text]))
  }
})

test('disabling new project chats preserves existing history and refuses creation', async () => {
  const h = makeHarness()
  const original = await createThread(h, 'Existing')
  h.state().projects[0].space = { folders: [{ id:'root', name:'Root', path:'/project' }], allowNewChat: false }
  const result = await h.broker.createThread({ projectId:'project-1', source:'user', title:'Blocked' })
  assert.equal(result.ok, false)
  assert.deepEqual(h.state().threads.map(row => row.id), [original])
})

for (const edit of [false, true]) {
  test('界面仍显示原助手时' + (edit ? '编辑' : '发送') + '不会误投给新助手', async () => {
    const { bots, a, b } = botFixture()
    a.modelPick = b.modelPick = { backendId:'deepseek-harness', providerId:'deepseek-harness', anthropicModel:'deepseek-flash' }
    let checks = 0
    const h = makeHarness(workspace(), { bots, prepare:async () => { checks++ } })
    const route = { projectId:'project-1', threadId:await createThread(h, '旧界面'), routeGeneration:1 }
    await h.broker.bindBot({ ...route, botId:b.id })
    h.state().threads[0].chatState.items.push({type:'message', role:'user', id:'old', content:'原文', status:'done'})
    for (const expectedBotId of [a.id, null]) {
      const input = { ...route, expectedBotId, modelPick:a.modelPick, messageId:'old', text:'只给原助手' }
      const result = await (edit ? h.broker.editAndSubmitRun(input, mainWindow) : h.broker.submitRun(input, mainWindow))
      assert.equal(result.ok, false)
      assert.match(result.error.message, /助手.*核对/)
    }
    assert.equal(checks, 0)
    assert.equal(h.runner.submitted.length, 0)
    assert.deepEqual(h.state().threads[0].chatState.items.map(item => item.content), ['原文'])
  })
  test('预检中换成同型号的另一位助手，' + (edit ? '编辑不覆盖原文' : '消息不发送'), async () => {
    const { bots, a, b } = botFixture()
    a.modelPick = b.modelPick = { backendId:'deepseek-harness', providerId:'deepseek-harness', anthropicModel:'deepseek-flash' }
    let unblock, entered
    const waiting = new Promise(resolve => { entered = resolve })
    const h = makeHarness(workspace(), { bots, prepare: () => new Promise(resolve => { unblock = resolve; entered() }) })
    const route = { projectId:'project-1', threadId:await createThread(h, '原项目'), routeGeneration:1 }
    await h.broker.bindBot({ ...route, botId:a.id })
    h.state().threads[0].chatState.items.push({type:'message', role:'user', id:'old', content:'原文', status:'done'})
    const input = { ...route, modelPick:a.modelPick, messageId:'old', text:'只给策划' }
    const result = edit ? h.broker.editAndSubmitRun(input, mainWindow) : h.broker.submitRun(input, mainWindow)
    await waiting
    await h.broker.bindBot({ ...route, botId:b.id })
    unblock()
    const rejected = await result
    assert.equal(rejected.ok, false)
    assert.match(rejected.error.message, /助手.*核对/)
    assert.equal(h.runner.submitted.length, 0)
    assert.deepEqual(h.state().threads[0].chatState.items.map(item => item.content), ['原文'])
  })
}

test('终态保存失败仍保留已显示的文字，撤掉待确认项和运行锁，能继续', async () => {
  let state = workspace(), full = false
  const terminal = []
  const h = makeHarness(state, {
    store:{ read:()=>state, current:()=>state, stage:next => state=next,
      save:async next => { if (full) throw new Error('disk full /private/files'); return state=next } },
    runtimeEditCoordinator:{registerAcceptedRun(){}, markRunTerminal:(...args) => terminal.push(args), snapshot:()=>undefined},
  })
  const threadId = await createThread(h,'故障')
  const input = { projectId:'project-1',threadId,text:'试一次' }
  const {value:{requestId}} = await h.broker.submitRun(input)
  h.broker.publish({type:'assistant_delta',requestId,messageId:'reply',text:'写到一半'})
  h.broker.publish({type:'permission_request',requestId,permissionRequestId:'p',toolUseId:'t',toolName:'Read'})
  await h.broker.idle()
  full = true
  h.broker.publish({type:'result',requestId,result:'写到一半',sessionId:'s'})
  h.broker.publish({type:'result',requestId,result:'迟到的结果',sessionId:'s'})
  await h.broker.idle()
  const s = (await h.broker.getSnapshot('project-1')).value
  assert.equal(s.runs[0].phase,'failed')
  assert.equal(s.runs[0].error.code,'chat-save-failed')
  assert.deepEqual(s.pendingPrompts,[])
  assert.equal(h.broker.threadBusy('project-1',threadId),false)
  assert.deepEqual(terminal,[[requestId,'failed']])
  const last = s.threads[0].chatState.items.at(-1)
  assert.equal(last.status,'error')
  assert.match(last.content,/写到一半[\s\S]*保存/)
  assert.doesNotMatch(last.content,/迟到|private/)
  full = false
  assert.ok((await h.broker.submitRun(input)).ok)
})

test('并发确认和提问分别结算，只撤掉对应的提示，旧回答不可重用', async () => {
  const h = makeHarness(workspace(),{promptOwnerCandidates:()=>[1]})
  const input = {projectId:'project-1',threadId:await createThread(h,'审批'),text:'试一次',routeGeneration:1}
  const {value:{requestId}} = await h.broker.submitRun(input)
  const answer = promptId => h.broker.answerPrompt({...input,requestId,promptId,response:{permissionRequestId:promptId,behavior:'allow'}},1)
  const snapshot = async () => (await h.broker.getSnapshot('project-1')).value
  h.broker.publish({type:'permission_request',requestId,permissionRequestId:'p',toolUseId:'t',toolName:'Read'})
  h.broker.publish({type:'ask_user_question',requestId,permissionRequestId:'q',toolUseId:'q-tool',questions:[]})
  await h.broker.idle()
  assert.ok((await answer('q')).ok)
  assert.equal((await snapshot()).runs[0].phase,'waiting_permission')
  h.broker.publish({type:'tool_done',requestId,toolUseId:'t',permissionOnly:true,permissionRequestId:'p',status:'cancelled'})
  await h.broker.idle()
  assert.equal((await snapshot()).runs[0].phase,'running')
  assert.deepEqual((await snapshot()).pendingPrompts,[])
  assert.equal((await answer('p')).ok,false)
  assert.equal(h.runner.responses.length,1)
})

test('已完成的请求不能再停止，窗口保留最近状态，应用可按请求读取近期结果', async () => {
  const h = makeHarness()
  const input = {projectId:'project-1',threadId:await createThread(h,'长对话'),text:'继续',routeGeneration:1}
  const ids = []
  for (let i=0;i<100;i++) {
    const {value:{requestId}} = await h.broker.submitRun(input)
    ids.push(requestId)
    h.broker.publish({type:'assistant_delta',requestId,messageId:'answer-'+i,text:'内容'+i})
    h.broker.publish({type:'result',requestId,sessionId:'s',result:'结果'+i})
    await h.broker.idle()
  }
  assert.equal((await h.broker.cancelRun({...input,requestId:ids.at(-1)})).ok,false)
  assert.equal(h.runner.cancelled.length,0)
  assert.deepEqual(h.broker.core.projectRun(input.projectId,input.threadId,ids.at(-2)),
    {phase:'succeeded',finalResult:'结果98',messageId:'answer-98'})
  assert.equal(h.broker.core.routes.size,0)
  assert.ok(h.broker.core.runs.size < 100)
  const s = (await h.broker.getSnapshot('project-1')).value
  assert.equal(s.threads[0].chatState.items.length,200)
  assert.deepEqual(s.runs.map(r=>r.requestId),ids.slice(-1))
})

test('协作回调异常与未写入均完成清理，无工具文本轮次的调用者会收到落盘失败', async () => {
  const { ChatBrokerCore } = loadTsModule(resolve(testDir,'./chat-broker-core.ts'))
  const notified = []
  const core = new ChatBrokerCore({ runner:{submit:()=>({requestId:'r'})} })
  const route = {scopeKind:'project',scopeId:'p',threadId:'t',routeGeneration:1,developmentGeneration:0,startedAt:1}
  core.registerFacade('project',{
    isRouteCurrent:()=>true,readThread:()=>({chatState:{items:[]}}),saveThreadChatState:async()=>false,
    onPromptResolved:(_route,_id,p) => { notified.push(p); throw new Error('listener') },
    onTerminal:(_route,_id,phase) => { notified.push(phase); throw new Error('listener') },
    broadcast:()=>{notified.push('snapshot')},
  })
  await core.submit(route,{text:'hi'},'pending')
  for (const p of ['a','b']) core.publish({type:'permission_request',requestId:'r',permissionRequestId:p,toolUseId:p,toolName:'Read'})
  core.publish({type:'result',requestId:'r',result:'text',sessionId:'s'})
  await core.idle()
  assert.equal(core.hasCurrentPrompt('project','p','t'),false)
  assert.deepEqual(notified.slice(-4),['a','b','failed','snapshot'])
  assert.equal(core.projectRun('p','t','r').phase,'failed')
  core.registerProjectText(route,'side',new AbortController())
  await assert.rejects(core.finishProjectText({type:'result',requestId:'side',result:'ok',sessionId:'s'}))
  assert.equal(core.hasActiveRun('project','p','t'),false)
})

test('预检期间另一窗口已问完下一题，旧编辑不能覆盖新问答', async () => {
  let entered, resume, first=true
  const waiting = new Promise(resolve=>{ entered=resolve })
  const blocked = new Promise(resolve=>{ resume=resolve })
  const h = makeHarness(workspace(), {prepare:async()=>{
    if (first) { first=false; entered(); await blocked }
  }})
  const route = {projectId:'project-1', threadId:await createThread(h,'原项目'), routeGeneration:1}
  const chat = h.state().threads[0].chatState
  chat.modelPick={backendId:'deepseek-harness',providerId:'deepseek-harness',anthropicModel:'flash'}
  chat.items.push({type:'message',role:'user',status:'done',id:'q',content:'原问题'},
    {type:'message',role:'assistant',status:'done',id:'a',content:'原回答'})
  const sent = h.broker.editAndSubmitRun({...route,messageId:'q',text:'修改'})
  await waiting
  const next=await h.broker.submitRun({...route,text:'新问题'})
  assert.equal(next.ok,true)
  h.broker.publish({type:'result',requestId:next.value.requestId,result:'新回答',sessionId:'s'})
  await h.broker.idle()
  resume()
  const rejected=await sent
  assert.equal(rejected.ok,false)
  assert.match(rejected.error.message,/记录.*变更/)
  assert.deepEqual(h.state().threads[0].chatState.items.map(i=>i.content),['原问题','原回答','新问题','新回答'])
  assert.equal(h.runner.submitted.length,1)
  assert.equal(h.runner.resets.length,0)
})
