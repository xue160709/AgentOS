import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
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

function loadIpc() { return loadTsModule(resolve(testDir, './project-chat-ipc.ts')) }

test('legacy and broker file search share project lookup, partial results and a path-free response', async () => {
  const { runProjectFileSearch } = loadIpc()
  const { createScopedProjectFileSearch } = loadTsModule(resolve(testDir, './project-chat-runtime-services.ts'))
  const calls = []
  const project = { id: 'allowed', name: 'Project', path: '/workspace/allowed' }
  const search = createScopedProjectFileSearch({
    workspace: { read: () => ({ projects: [project], threads: [] }) },
    searchProjectFiles: async (root, query) => {
      calls.push({ root, query })
      return { ok: true, partial: true, items: [{ label: 'brief.md', type: 'file', relativePath: 'brief.md', rootPath: root }] }
    },
    realpath: async path => path,
  })
  const request = { projectId: project.id, query: 'brief', rootPath: '/unbound' }
  const response = await runProjectFileSearch(request, search)
  assert.deepEqual(response, { ok: true, partial: true, value: [{ label: 'brief.md', type: 'file', relativePath: 'brief.md' }] })
  for (const projectId of ['unknown', 'bot-home:private', '']) {
    const result = await runProjectFileSearch({ ...request, projectId }, search)
    assert.equal(result.ok, false)
    assert.doesNotMatch(JSON.stringify(result), /workspace|unbound|brief\.md/)
  }
  assert.deepEqual(calls, [{ root: project.path, query: 'brief' }])
})

function loadPreloadProfile(argv) {
  const exposed = []
  const adapters = {}
  const calls = []
  const electron = {
    contextBridge: { exposeInMainWorld: (name, adapter) => { exposed.push(name); adapters[name] = adapter } },
    ipcRenderer: { invoke: (...args) => { calls.push(args); return Promise.resolve() }, on: () => {}, off: () => {} },
  }
  const cache = new Map()
  const load = (modulePath) => {
    const resolvedPath = resolve(modulePath)
    const cached = cache.get(resolvedPath)
    if (cached) return cached.exports
    const { outputText } = ts.transpileModule(readFileSync(resolvedPath, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }, fileName: resolvedPath,
    })
    const module = { exports: {} }
    cache.set(resolvedPath, module)
    const localRequire = (specifier) => {
      if (specifier === 'electron') return electron
      if (specifier.startsWith('.')) {
        const candidate = resolve(dirname(resolvedPath), `${specifier}.ts`)
        if (existsSync(candidate)) return load(candidate)
      }
      return require(specifier)
    }
    Function('exports', 'module', 'require', outputText)(module.exports, module, localRequire)
    return module.exports
  }
  const originalArgv = process.argv
  try {
    process.argv = argv
    const exports = load(resolve(testDir, './preload.ts'))
    return { exposed, exports, adapters, calls }
  } finally { process.argv = originalArgv }
}

function event(webContentsId, url = 'http://renderer.test/index.html?project=ignored#hash', subframe = false) {
  const mainFrame = { url }
  return { sender: { id: webContentsId, mainFrame }, senderFrame: subframe ? { url } : mainFrame }
}

function ok(value) { return { ok: true, value } }

function makeBroker(overrides = {}) {
  const broker = {
    calls: [],
    routeGenerationOf: (projectId) => projectId === 'project-1' ? 3 : 1,
    getSnapshot: async (projectId) => ok({
      projectId,
      project: { id: projectId, name: 'Project', pathMissing: false },
      workspaceRevision: 1,
      sequence: 4,
      routeGeneration: broker.routeGenerationOf(projectId),
      threads: [],
      runs: [],
      pendingPrompts: [],
      permissionMode: 'auto',
      unreadExternalTaskCount: 0,
    }),
    createThread: async (input) => { broker.calls.push(['create', input]); return ok({ threadId: input.title, workspaceRevision: 1 }) },
    submitRun: async (input, context) => { broker.calls.push(['submit', input, context]); return ok({ requestId: 'request-1' }) },
    forkThread: async (input) => { broker.calls.push(['fork', input]); return ok({ threadId: 'fork-1', workspaceRevision: 1 }) },
    editAndSubmitRun: async (input, context) => { broker.calls.push(['edit', input, context]); return ok({ requestId: 'request-2' }) },
    archiveThread: async (input) => { broker.calls.push(['archive', input]); return ok(undefined) },
    setThreadPinned: async (input) => { broker.calls.push(['pin', input]); return ok(undefined) },
    setThreadModel: async (input) => { broker.calls.push(['model', input]); return ok(undefined) },
    markFileDiffReviewed: async (input) => { broker.calls.push(['review', input]); return ok(undefined) },
    rewindFileDiff: async (input) => { broker.calls.push(['rewind', input]); return ok({ changeSetId: input.changeSetId, status: 'reverted' }) },
    cancelRun: async (input) => ok(undefined),
    answerPrompt: async (input, ownerWebContentsId) => { broker.calls.push(['answer', input, ownerWebContentsId]); return ok(undefined) },
    broadcastAllSnapshots: async (mode) => { broker.calls.push(['broadcast', mode]) },
    refreshExternalUnread: async (projectId, seenAt) => { broker.calls.push(['external-seen', projectId, seenAt]) },
    refreshPromptOwners: async () => {}, onWebContentsUnavailable: async () => {},
    ...overrides,
  }
  return broker
}

function makeHarness({ broker: suppliedBroker, capabilities: suppliedCapabilities, permissionService: suppliedPermissionService, scopedRead, presence, collaborator, appFollowup } = {}) {
  const { RendererCapabilityRegistry, ProjectChatPermissionService, createProjectChatIpcRouter } = loadIpc()
  const capabilities = suppliedCapabilities ?? new RendererCapabilityRegistry()
  const broker = suppliedBroker ?? makeBroker()
  const saved = []
  const permissionService = suppliedPermissionService ?? new ProjectChatPermissionService({
    readChatPermissionModeState: () => ({ kind: 'missing' }),
    save: (partial) => { saved.push(partial); return { closeToTray: false, openAtLogin: false, eyeComfortMode: false, ...partial } },
  })
  const router = createProjectChatIpcRouter({ broker, capabilities, rendererEntries: ['http://renderer.test/index.html'], permissionService, scopedRead, presence, collaborator, appFollowup })
  return { router, capabilities, broker, saved }
}

test('openProjectPreview is a fixed-project capability with zero collaborator calls for invalid senders', async () => {
  const calls = []
  const harness = makeHarness({ collaborator: { openProjectPreview: async (projectId) => { calls.push(projectId); return ok(undefined) } } })
  harness.capabilities.registerMainWindow(1)
  harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  harness.capabilities.registerProjectWindow(8, 'project-1', 2)
  for (const [sender, projectId] of [[event(99), 'project-1'], [event(1, 'http://renderer.test/index.html', true), 'project-1'], [event(1, 'http://renderer.test/other.html'), 'project-1'], [event(7), 'project-2'], [event(8), 'project-1']]) {
    const result = await harness.router.openProjectPreview(sender, projectId)
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'sender-not-authorized')
  }
  assert.deepEqual(calls, [])
  assert.deepEqual(await harness.router.openProjectPreview(event(7), 'project-1'), ok(undefined))
  assert.deepEqual(calls, ['project-1'])
})

test('Workspace Tab Chat is main-window-only and forwards only its opaque tab id', async () => {
  const calls = []
  const harness = makeHarness({ collaborator: { openWorkspaceTabProjectChat: async (tabId) => { calls.push(tabId); return ok(undefined) } } })
  harness.capabilities.registerMainWindow(1)
  harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  for (const sender of [event(99), event(1, 'http://renderer.test/index.html', true), event(1, 'http://renderer.test/other.html'), event(7)]) {
    const result = await harness.router.openWorkspaceTabProjectChat(sender, 'tab-home')
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'sender-not-authorized')
  }
  assert.deepEqual(calls, [])
  assert.equal((await harness.router.openWorkspaceTabProjectChat(event(1), 'tab-home')).ok, true)
  assert.deepEqual(calls, ['tab-home'])
  const invalid = await harness.router.openWorkspaceTabProjectChat(event(1), { workspaceTabId: 'tab-home', projectId: 'forged', path: '/forged' })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.error.code, 'invalid-argument')
  assert.deepEqual(calls, ['tab-home'])
})

test('Runtime Chat creation is main-window-only and forwards only a validated project id', async () => {
  const calls = []
  const harness = makeHarness({ collaborator: { startProjectRuntimeChat: async (projectId) => { calls.push(projectId); return ok({ threadId: 'thread-runtime', requestId: 'request-runtime' }) } } })
  harness.capabilities.registerMainWindow(1)
  harness.capabilities.registerProjectWindow(7, 'project-1', 3)

  for (const sender of [event(99), event(1, 'http://renderer.test/index.html', true), event(1, 'http://renderer.test/other.html'), event(7)]) {
    const result = await harness.router.startProjectRuntimeChat(sender, 'project-1')
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'sender-not-authorized')
  }
  assert.deepEqual(calls, [])
  const invalid = await harness.router.startProjectRuntimeChat(event(1), { projectId: 'project-1', projectRuntimePrompt: true })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.error.code, 'invalid-argument')
  assert.deepEqual(await harness.router.startProjectRuntimeChat(event(1), 'project-1'), ok({ threadId: 'thread-runtime', requestId: 'request-runtime' }))
  assert.deepEqual(calls, ['project-1'])
})

test('Project Chat IPC rejects unknown, subframe, wrong document, wrong project, and stale capability generation', async () => {
  const harness = makeHarness()
  harness.capabilities.registerMainWindow(1)
  harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  harness.capabilities.registerProjectWindow(8, 'project-1', 2)

  for (const input of [
    [event(99), 'project-1'],
    [event(1, 'http://renderer.test/index.html', true), 'project-1'],
    [event(1, 'http://renderer.test/other.html'), 'project-1'],
    [event(7), 'project-2'],
    [event(8), 'project-1'],
  ]) {
    const result = await harness.router.getSnapshot(input[0], input[1])
    assert.deepEqual(result, { ok: false, error: { code: 'sender-not-authorized', message: 'Sender is not authorized.', retryable: false } })
  }

  const queryCannotChangeProject = await harness.router.getSnapshot(event(7, 'http://renderer.test/index.html?project=project-2#anything'), 'project-2')
  assert.equal(queryCannotChangeProject.error.code, 'sender-not-authorized')
  assert.equal((await harness.router.getSnapshot(event(7), 'project-1')).ok, true)
  assert.equal(harness.capabilities.get(99), undefined, 'Preview or unknown contents never has a Chat capability')
})

test('A Preview sender is denied by every project-chat invoke channel', async () => {
  const harness = makeHarness()
  const previewSender = event(99, 'http://127.0.0.1:3001/')
  for (const [channel, handler] of Object.entries(harness.router.handlers)) {
    const result = await handler(previewSender, { projectId: 'project-1' })
    assert.equal(result.ok, false, channel)
    assert.equal(result.error.code, 'sender-not-authorized', channel)
  }
  assert.deepEqual(harness.broker.calls, [])
})

test('A Runtime development capability is denied by every Project Chat invoke channel', async () => {
  const harness = makeHarness()
  harness.capabilities.registerRuntimeDevelopmentWindow(70, 'workspace:runtime-1', 1, 1)
  for (const handler of Object.values(harness.router.handlers)) {
    const result = await handler(event(70), { projectId: 'project-1' })
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'sender-not-authorized')
  }
  assert.equal(harness.broker.calls.length, 0)
})

test('AC-APP-033 scoped commands request the project default from Main, never the supplied model or directory', async () => {
  const h = makeHarness()
  h.capabilities.registerProjectWindow(7, 'project-1', 3)
  const calls = []
  h.broker.createThread = async (input, initial) => { calls.push({input, initial}); return ok({threadId:'one', workspaceRevision:1}) }
  const data = {projectId:'project-1', title:'Run', source:'app-command'}
  const injected = {root:'/other', modelPick:{backendId:'unexpected'}, initial:'project-default'}
  assert.equal((await h.router.createThread(event(7), {...data, ...injected})).ok, true)
  assert.equal((await h.router.createThread(event(7), {...data, ...injected, source:'user'})).ok, true)
  assert.equal((await h.router.createThread(event(7), {...data, projectId:'project-2'})).ok, false)
  assert.deepEqual(calls, [{input:data, initial:'project-default'}, {input:{...data, source:'user'}, initial:undefined}])
})

test('Project Chat IPC whitelists broker inputs and passes the authorized owner id', async () => {
  const harness = makeHarness()
  harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  const websiteAttempt = await harness.router.createThread(event(7), {
    projectId: 'project-1', title: 'Forged website thread', source: 'website', bindingId: 'forged', receivedAt: 1, idempotencyKey: 'forged',
  })
  assert.equal(websiteAttempt.ok, false)
  assert.equal(websiteAttempt.error.code, 'sender-not-authorized')
  assert.equal(harness.broker.calls.filter(([name]) => name === 'create').length, 0, 'renderer website input never reaches the broker')
  const submitted = await harness.router.submitRun(event(7), {
    projectId: 'project-1', threadId: 'thread-1', text: 'hello',
    modelPick: { providerId: 'provider', anthropicModel: 'model' }, handoffContext: 'handoff',
    cwd: '/attacker', sessionId: 'attacker-session', permissionMode: 'bypassPermissions', projectRuntimePrompt: false, unexpected: true,
  })
  assert.equal(submitted.ok, true)
  assert.deepEqual(harness.broker.calls[0], ['submit', {
    projectId: 'project-1', threadId: 'thread-1', text: 'hello', attachments: undefined,
    modelPick: { providerId: 'provider', anthropicModel: 'model' }, handoffContext: 'handoff',
  }, { mainWindow: false, projectRuntimePrompt: true }])

  const answered = await harness.router.answerPrompt(event(7), {
    projectId: 'project-1', threadId: 'thread-1', requestId: 'request-1', promptId: 'prompt-1', routeGeneration: 3,
    response: { permissionRequestId: 'prompt-1', behavior: 'allow' }, ownerWebContentsId: 99,
  })
  assert.equal(answered.ok, true)
  assert.equal(harness.broker.calls[1][2], 7)
  const mismatched = await harness.router.answerPrompt(event(7), {
    projectId: 'project-1', threadId: 'thread-1', requestId: 'request-1', promptId: 'prompt-1', routeGeneration: 3,
    response: { permissionRequestId: 'other-prompt', behavior: 'allow' },
  })
  assert.equal(mismatched.ok, false)
  assert.equal(mismatched.error.code, 'invalid-argument')
  assert.equal(harness.broker.calls.filter(([name]) => name === 'answer').length, 1, 'mismatched prompt response never reaches the runner seam')
})

test('IPC preserves explicit general/bot expectations and rejects malformed targets without dispatch', async () => {
  const h = makeHarness()
  h.capabilities.registerMainWindow(1)
  for (const expectedBotId of ['b1', null, '', 2, { id:'b2' }]) {
    const run = {projectId:'project-1',threadId:'thread-1',text:'hello',expectedBotId}
    const ok = expectedBotId === null || expectedBotId === 'b1'
    assert.equal((await h.router.submitRun(event(1),run)).ok,ok)
    assert.equal((await h.router.editAndSubmitRun(event(1),{...run,messageId:'m',routeGeneration:1})).ok,ok)
  }
  for (const method of ['submit','edit']) {
    assert.deepEqual(h.broker.calls.filter(([name])=> name === method).map(([,input])=>input.expectedBotId),['b1',null])
  }
})

test('IPC derives Runtime prompt authority from the registered sender, never renderer input', async () => {
  const harness = makeHarness()
  harness.capabilities.registerMainWindow(1)
  harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  const run = { projectId: 'project-1', threadId: 'thread-1', text: 'hello', projectRuntimePrompt: true }
  const edit = { projectId: 'project-1', threadId: 'thread-1', messageId: 'message-1', text: 'edited', routeGeneration: 3, projectRuntimePrompt: false }

  assert.equal((await harness.router.submitRun(event(1), run)).ok, true)
  assert.equal((await harness.router.editAndSubmitRun(event(1), edit)).ok, true)
  assert.equal((await harness.router.submitRun(event(7), run)).ok, true)
  assert.equal((await harness.router.editAndSubmitRun(event(7), edit)).ok, true)
  assert.deepEqual(harness.broker.calls.filter(([name]) => name === 'submit').map(([, , context]) => context), [
    { mainWindow: true, projectRuntimePrompt: false }, { mainWindow: false, projectRuntimePrompt: true },
  ])
  assert.deepEqual(harness.broker.calls.filter(([name]) => name === 'edit').map(([, , context]) => context), [
    { mainWindow: true, projectRuntimePrompt: false }, { mainWindow: false, projectRuntimePrompt: true },
  ])
})

test('Project Chat IPC binds presence and rewind to the authorized capability and frozen DTOs', async () => {
  const reports = []
  const harness = makeHarness({ presence: { reportSelection: (webContentsId, input) => { reports.push([webContentsId, input]); return ok(undefined) } } })
  harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  harness.capabilities.registerProjectWindow(8, 'project-1', 2)
  const selected = await harness.router.reportPresenceSelection(event(7), { projectId: 'project-1', selectedThreadId: 'thread-1' })
  assert.equal(selected.ok, true); assert.deepEqual(reports, [[7, { projectId: 'project-1', selectedThreadId: 'thread-1' }]])
  const forgedPresence = await harness.router.reportPresenceSelection(event(7), { projectId: 'project-1', selectedThreadId: 'thread-1', visible: true, focused: true, webContentsId: 99, kind: 'main-window', routeGeneration: 99 })
  assert.equal(forgedPresence.error.code, 'invalid-argument')
  const wrongPresence = await harness.router.reportPresenceSelection(event(7), { projectId: 'project-2', visible: true })
  assert.equal(wrongPresence.error.code, 'sender-not-authorized')
  const stalePresence = await harness.router.reportPresenceSelection(event(8), { projectId: 'project-1', selectedThreadId: 'thread-1' })
  assert.equal(stalePresence.error.code, 'sender-not-authorized')

  for (const denied of [event(99), event(7, 'http://renderer.test/index.html', true), event(7, 'http://renderer.test/other.html')]) {
    const result = await harness.router.rewindFileDiff(denied, { projectId: 'project-1', threadId: 'thread-1', changeSetId: 'change-1', routeGeneration: 3 })
    assert.equal(result.error.code, 'sender-not-authorized')
  }
  const stale = await harness.router.rewindFileDiff(event(7), { projectId: 'project-1', threadId: 'thread-1', changeSetId: 'change-1', routeGeneration: 2 })
  assert.equal(stale.error.code, 'sender-not-authorized')
  const forgedRewind = await harness.router.rewindFileDiff(event(7), { projectId: 'project-1', threadId: 'thread-1', changeSetId: 'change-1', routeGeneration: 3, requestId: 'forged', checkpointId: 'forged', cwd: '/forged', sessionId: 'forged', modelPick: { providerId: 'x', anthropicModel: 'x' } })
  assert.equal(forgedRewind.error.code, 'invalid-argument')
  assert.equal(harness.broker.calls.filter(([name]) => name === 'rewind').length, 0)
  const rewound = await harness.router.rewindFileDiff(event(7), { projectId: 'project-1', threadId: 'thread-1', changeSetId: 'change-1', routeGeneration: 3 })
  assert.equal(rewound.ok, true)
  assert.deepEqual(harness.broker.calls.at(-1), ['rewind', { projectId: 'project-1', threadId: 'thread-1', changeSetId: 'change-1', routeGeneration: 3 }])
})

test('Project Chat permission initialization persists once, normalizes invalid state, and broadcasts without a workspace mutation', async () => {
  const { DesktopPreferencesStore } = loadTsModule(resolve(testDir, './desktop-preferences-store.ts'))
  const { ProjectChatPermissionService } = loadIpc()
  const userData = await mkdtemp(join(tmpdir(), 'agentos-project-chat-permission-'))
  try {
    const store = new DesktopPreferencesStore(userData)
    const harness = makeHarness({ permissionService: new ProjectChatPermissionService(store) })
    harness.capabilities.registerMainWindow(1)
    harness.capabilities.registerProjectWindow(7, 'project-1', 3)

    const initialized = await harness.router.initializePermissionMode(event(1), 'plan')
    assert.deepEqual(initialized, ok('plan'))
    assert.equal(store.read().chatPermissionMode, 'plan')
    assert.deepEqual(harness.broker.calls, [['broadcast', 'plan']])

    const repeated = await harness.router.initializePermissionMode(event(1), 'bypassPermissions')
    assert.deepEqual(repeated, ok('plan'))
    assert.deepEqual(harness.broker.calls, [['broadcast', 'plan']], 'legacy cannot overwrite a durable mode')

    const projectWindow = await harness.router.initializePermissionMode(event(7), 'auto')
    assert.equal(projectWindow.error.code, 'sender-not-authorized')
    harness.capabilities.unregister(1)
    const oldMain = await harness.router.initializePermissionMode(event(1), 'auto')
    assert.equal(oldMain.error.code, 'sender-not-authorized')

    writeFileSync(join(userData, 'desktop-preferences.json'), JSON.stringify({ chatPermissionMode: 'not-a-mode' }))
    const repairedService = new ProjectChatPermissionService(new DesktopPreferencesStore(userData))
    const repaired = repairedService.initialize('plan')
    assert.deepEqual(repaired, { mode: 'auto', persisted: true })
    assert.equal(new DesktopPreferencesStore(userData).read().chatPermissionMode, 'auto')
  } finally {
    await rm(userData, { recursive: true, force: true })
  }
})

test('closing one project recipient does not suppress another window or break the sender', () => {
  const { RendererCapabilityRegistry, createProjectChatCapabilityBroadcaster } = loadIpc()
  const capabilities = new RendererCapabilityRegistry()
  capabilities.registerMainWindow(1)
  capabilities.registerProjectWindow(7, 'project-1', 3)
  const delivered = []
  const publish = createProjectChatCapabilityBroadcaster(capabilities, id => {
    if (id === 1) throw new Error('window closed')
    delivered.push(id)
  })
  publish({type:'snapshot',projectId:'project-1',routeGeneration:3,
    snapshot:{threads:[],runs:[],pendingPrompts:[]}})
  assert.deepEqual(delivered,[7])
})

test('Project Chat permission updates route identical snapshots only to eligible capabilities', async () => {
  const { RendererCapabilityRegistry, ProjectChatPermissionService, createProjectChatCapabilityBroadcaster } = loadIpc()
  const capabilities = new RendererCapabilityRegistry()
  capabilities.registerMainWindow(1)
  capabilities.registerProjectWindow(7, 'project-1', 3)
  capabilities.registerProjectWindow(8, 'project-1', 2)
  capabilities.registerProjectWindow(9, 'project-2', 1)
  const delivered = []
  const publish = createProjectChatCapabilityBroadcaster(capabilities, (webContentsId, event) => delivered.push([webContentsId, event]))
  const broker = makeBroker({
    broadcastAllSnapshots: async (mode) => publish({
      type: 'snapshot', projectId: 'project-1', sequence: 4, routeGeneration: 3, workspaceRevision: 12,
      snapshot: {
        projectId: 'project-1', project: { id: 'project-1', name: 'Project', pathMissing: false }, workspaceRevision: 12,
        sequence: 4, routeGeneration: 3, threads: [], runs: [], pendingPrompts: [], permissionMode: mode, unreadExternalTaskCount: 0,
      },
    }),
  })
  const harness = makeHarness({ broker, capabilities, permissionService: new ProjectChatPermissionService({ readChatPermissionModeState: () => ({ kind: 'valid', value: 'auto' }), save: () => ({}) }) })
  const changed = await harness.router.setPermissionMode(event(7), 'acceptEdits')
  assert.deepEqual(changed, ok('acceptEdits'))
  assert.deepEqual(delivered.map(([id, item]) => [id, item.snapshot.permissionMode]), [[1, 'acceptEdits'], [7, 'acceptEdits']])
  assert.equal(delivered[0][1].workspaceRevision, 12, 'permission broadcast does not advance workspace revision')
  const stale = await harness.router.setPermissionMode(event(8), 'plan')
  assert.equal(stale.ok, false)
  assert.equal(stale.error.code, 'sender-not-authorized')
})

test('Project Chat ownership projection is recipient-specific and never serializes owner identities', async () => {
  const { RendererCapabilityRegistry, ProjectChatPermissionService, createProjectChatCapabilityBroadcaster, createProjectChatIpcRouter } = loadIpc()
  const capabilities = new RendererCapabilityRegistry()
  capabilities.registerMainWindow(1)
  capabilities.registerProjectWindow(7, 'project-1', 3)
  const rawSnapshot = {
    projectId: 'project-1', project: { id: 'project-1', name: 'Project', pathMissing: false }, workspaceRevision: 12,
    sequence: 4, routeGeneration: 3, threads: [], runs: [], permissionMode: 'auto', unreadExternalTaskCount: 0,
    pendingPrompts: [{
      projectId: 'project-1', threadId: 'thread-1', requestId: 'request-1', promptId: 'prompt-1', kind: 'permission', createdAt: 1,
      ownerWebContentsId: 7,
      payload: { kind: 'permission', permissionRequestId: 'prompt-1', toolUseId: 'tool-1', toolName: 'Bash', title: 'Permission', displayName: 'Bash', description: 'Run command', inputPreview: 'pwd' },
    }],
  }
  const broker = makeBroker({ getSnapshot: async () => ok(rawSnapshot) })
  const router = createProjectChatIpcRouter({
    broker, capabilities, rendererEntries: ['http://renderer.test/index.html'],
    permissionService: new ProjectChatPermissionService({ readChatPermissionModeState: () => ({ kind: 'valid', value: 'auto' }), save: () => ({}) }),
  })
  const owner = await router.getSnapshot(event(7), 'project-1')
  const observer = await router.getSnapshot(event(1), 'project-1')
  assert.equal(owner.value.pendingPrompts[0].isOwnedByCaller, true)
  assert.equal(observer.value.pendingPrompts[0].isOwnedByCaller, false)
  assert.equal(JSON.stringify(owner.value).includes('ownerWebContentsId'), false)
  assert.equal(JSON.stringify(observer.value).includes('ownerWebContentsId'), false)

  const delivered = []
  const broadcast = createProjectChatCapabilityBroadcaster(capabilities, (webContentsId, item) => delivered.push([webContentsId, item]))
  broadcast({ type: 'snapshot', projectId: 'project-1', sequence: 4, routeGeneration: 3, workspaceRevision: 12, snapshot: rawSnapshot })
  assert.deepEqual(delivered.map(([id, item]) => [id, item.snapshot.pendingPrompts[0].isOwnedByCaller]), [[1, false], [7, true]])
  assert.equal(delivered.every(([, item]) => !JSON.stringify(item).includes('ownerWebContentsId')), true)
})

test('unimplemented collaborators and thrown broker operations resolve to redacted errors', async () => {
  const harness = makeHarness({ broker: makeBroker({ getSnapshot: async () => { throw new Error('/private/secret prompt') } }) })
  harness.capabilities.registerMainWindow(1)
  const unavailable = await harness.router.openProjectWindow(event(1), 'project-1')
  assert.deepEqual(unavailable, { ok: false, error: { code: 'internal-error', message: 'Project Chat operation is unavailable.', retryable: false } })
  const thrown = await harness.router.getSnapshot(event(1), 'project-1')
  assert.deepEqual(thrown, { ok: false, error: { code: 'internal-error', message: 'Project Chat is temporarily unavailable.', retryable: false } })
  const scoped = makeHarness({ scopedRead: { getAgentContext: async () => { throw new Error('/private/secret') } } })
  scoped.capabilities.registerProjectWindow(7, 'project-1', 3)
  const missing = await scoped.router.getModelCatalog(event(7))
  assert.deepEqual(missing, { ok: false, error: { code: 'internal-error', message: 'Project Chat operation is unavailable.', retryable: false } })
  const scopedThrow = await scoped.router.getAgentContext(event(7), 'project-1')
  assert.deepEqual(scopedThrow, { ok: false, error: { code: 'internal-error', message: 'Project Chat is temporarily unavailable.', retryable: false } })
})

test('Website Binding management is available only to the registered main window', async () => {
  const { RendererCapabilityRegistry, ProjectChatPermissionService, createProjectChatIpcRouter } = loadIpc()
  const capabilities = new RendererCapabilityRegistry()
  capabilities.registerMainWindow(1)
  capabilities.registerProjectWindow(7, 'project-1', 3)
  capabilities.registerProjectWindow(8, 'project-1', 2)
  const collaboratorCalls = []
  const router = createProjectChatIpcRouter({
    broker: makeBroker(), capabilities, rendererEntries: ['http://renderer.test/index.html'],
    permissionService: new ProjectChatPermissionService({ readChatPermissionModeState: () => ({ kind: 'missing' }), save: () => ({}) }),
    collaborator: {
      listWebsiteBindings: async () => { collaboratorCalls.push('list'); return ok([]) },
      revokeWebsiteBinding: async (bindingId) => { collaboratorCalls.push(['revoke', bindingId]); return ok(undefined) },
      respondToWebsitePairing: async (input) => { collaboratorCalls.push(['pair', input.pairingId]); return ok(undefined) },
    },
  })

  assert.deepEqual(await router.listWebsiteBindings(event(1)), ok([]))
  assert.deepEqual(await router.revokeWebsiteBinding(event(1), 'binding-1'), ok(undefined))
  assert.deepEqual(await router.respondToWebsitePairing(event(1), { pairingId: 'pair-1', action: 'reject' }), ok(undefined))
  for (const denied of [
    router.listWebsiteBindings(event(7)),
    router.revokeWebsiteBinding(event(7), 'binding-2'),
    router.listWebsiteBindings(event(8)),
    router.revokeWebsiteBinding(event(99), 'binding-3'),
    router.respondToWebsitePairing(event(7), { pairingId: 'pair-1', action: 'reject' }),
  ]) {
    const result = await denied
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'sender-not-authorized')
  }
  assert.deepEqual(collaboratorCalls, ['list', ['revoke', 'binding-1'], ['pair', 'pair-1']])
})

test('Project Chat channels and preload adapter remain exhaustive and centralized', () => {
  const { PROJECT_CHAT_EVENT_CHANNELS, PROJECT_CHAT_INVOKE_CHANNELS } = loadTsModule(resolve(testDir, '../src/project-chat-ipc-seam.ts'))
  assert.deepEqual(Object.keys(PROJECT_CHAT_INVOKE_CHANNELS), [
    'getSnapshot', 'createThread', 'submitRun', 'forkThread', 'editAndSubmitRun', 'archiveThread', 'setThreadPinned', 'setThreadModel', 'markFileDiffReviewed', 'rewindFileDiff', 'cancelRun', 'answerPrompt', 'reportPresenceSelection', 'openProjectWindow', 'startProjectRuntimeChat', 'openWorkspaceTabProjectChat', 'openProjectPreview', 'openProjectPathRecovery', 'composerDraft', 'getWindowViewState', 'saveWindowViewState', 'markExternalTasksSeen', 'listWebsiteBindings', 'revokeWebsiteBinding', 'respondToWebsitePairing', 'initializePermissionMode', 'setPermissionMode', 'getModelCatalog', 'getAgentContext', 'searchProjectFiles', 'pickAttachments', 'readProjectAttachments', 'getThreadStatus', 'appFollowup',
  ])
  assert.deepEqual(Object.keys(PROJECT_CHAT_EVENT_CHANNELS), ['onEvent'])
  const preload = readFileSync(resolve(testDir, './preload.ts'), 'utf8')
  const environment = readFileSync(resolve(testDir, './electron-env.d.ts'), 'utf8')
  for (const key of Object.keys(PROJECT_CHAT_INVOKE_CHANNELS)) assert.match(preload, new RegExp(`PROJECT_CHAT_INVOKE_CHANNELS\\.${key}\\b`))
  assert.match(preload, /PROJECT_CHAT_EVENT_CHANNELS\.onEvent/)
  assert.match(preload, /exposeInMainWorld\('projectChat', projectChatAdapter\)/)
  assert.match(environment, /projectChat\?: ProjectChatAPI/)
  assert.doesNotMatch(preload, /ipcRenderer\.invoke\(['"]project-chat:/)
})

test('external unread cursor is project-scoped, validated, and does not persist workspace state', async () => {
  const { router, broker, capabilities } = makeHarness(); capabilities.registerProjectWindow(7, 'project-1', 3)
  assert.deepEqual(await router.markExternalTasksSeen(event(7), 'project-1', 42), ok(undefined))
  assert.deepEqual(broker.calls.at(-1), ['external-seen', 'project-1', 42])
  for (const pending of [router.markExternalTasksSeen(event(7), 'project-2', 42), router.markExternalTasksSeen(event(1, 'http://renderer.test/index.html', true), 'project-1', 42), router.markExternalTasksSeen(event(1), 'project-1', '42')]) {
    const result = await pending; assert.equal(result.ok, false)
  }
})

test('path recovery is limited to the fixed project window capability', async () => {
  const calls = []; const { router, capabilities } = makeHarness({ collaborator: { openProjectPathRecovery: async (projectId) => { calls.push(projectId); return ok(undefined) } } }); capabilities.registerProjectWindow(7, 'project-1', 3)
  assert.deepEqual(await router.openProjectPathRecovery(event(7), 'project-1'), ok(undefined)); assert.deepEqual(calls, ['project-1'])
  for (const pending of [router.openProjectPathRecovery(event(7), 'project-2'), router.openProjectPathRecovery(event(7, 'http://renderer.test/index.html', true), 'project-1'), router.openProjectPathRecovery(event(99), 'project-1')]) {
    const result = await pending; assert.equal(result.ok, false); assert.equal(result.error.code, 'sender-not-authorized')
  }
  assert.deepEqual(calls, ['project-1'])
})

test('preload profile is controlled only by the exact Main additionalArgument', () => {
  const main = loadPreloadProfile(['electron', 'app'])
  assert.deepEqual(main.exposed, ['workspaceMedia', 'sideTerminal', 'desktop', 'claudeChat', 'projectChat', 'botProfiles', 'agentMemory', 'weixin'])
  const runtime = loadPreloadProfile(['electron', 'app', '--agentos-window-kind=runtime-development'])
  assert.deepEqual(runtime.exposed, ['runtimeChat'])
  const project = loadPreloadProfile(['electron', 'app', '--agentos-window-kind=project-chat'])
  assert.deepEqual(project.exposed, ['projectChat'])
  const voice = loadPreloadProfile(['electron', 'app', '--agentos-window-kind=voice'])
  assert.deepEqual(voice.exposed, ['desktop'])
  assert.equal(typeof voice.adapters.desktop.submitVoiceCommand, 'function')
  for (const method of ['searchChatHistory', 'getChatWorkspace', 'clearChatWorkspaceData']) {
    assert.equal(method in voice.adapters.desktop, false, method)
  }
  assert.equal(project.exports.isProjectChatWindowProfile(['app', '--agentos-window-kind=project-chat?query']), false)
  assert.equal(project.exports.isProjectChatWindowProfile(['app', 'https://renderer.test/?window-kind=project-chat#x']), false)
})

test('scoped read capabilities authorize every method and project windows retain their fixed project', async () => {
  const harness = makeHarness({ scopedRead: {
    getModelCatalog: async () => ({ activeProviderId: 'p', activeAnthropicModel: 'm', providers: [] }),
    getAgentContext: async () => ({ skills: [], agents: [] }), searchProjectFiles: async () => [],
    pickAttachments: async () => ({ attachments: [], skipped: [] }), readProjectAttachments: async () => ({ attachments: [], skipped: [] }),
    getThreadStatus: async () => ({ threadId: 't', active: false, reportedModel: 'm', permissionMode: 'auto', tools: [], skills: [], slashCommands: [], agents: [] }),
  } })
  harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  harness.capabilities.registerProjectWindow(8, 'project-1', 2)
  const operations = [
    () => harness.router.getModelCatalog(event(99)),
    () => harness.router.getAgentContext(event(7), 'project-2'),
    () => harness.router.searchProjectFiles(event(7), { projectId: 'project-2', query: 'x' }),
    () => harness.router.pickAttachments(event(8), {}),
    () => harness.router.readProjectAttachments(event(7), { projectId: 'project-2', relativePaths: ['a.md'] }),
    () => harness.router.getThreadStatus(event(7, 'http://renderer.test/other.html'), { projectId: 'project-1', threadId: 't' }),
    () => harness.router.getAgentContext(event(7, undefined, true), 'project-1'),
  ]
  for (const operation of operations) {
    const result = await operation()
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'sender-not-authorized')
  }
})

test('thread mutation router prioritizes wrong-project authorization over malformed fields', async () => {
  const harness = makeHarness()
  harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  for (const invoke of [
    () => harness.router.forkThread(event(7), { projectId: 'project-2', threadId: '', messageId: '', routeGeneration: 3 }),
    () => harness.router.editAndSubmitRun(event(7), { projectId: 'project-2', threadId: '', messageId: '', text: 1, routeGeneration: 3 }),
    () => harness.router.archiveThread(event(7), { projectId: 'project-2', threadId: '', routeGeneration: 3 }),
    () => harness.router.setThreadPinned(event(7), { projectId: 'project-2', threadId: '', pinned: 'yes', routeGeneration: 3 }),
    () => harness.router.setThreadModel(event(7), { projectId: 'project-2', threadId: '', modelPick: {}, routeGeneration: 3 }),
    () => harness.router.markFileDiffReviewed(event(7), { projectId: 'project-2', threadId: '', changeSetId: '', routeGeneration: 3 }),
  ]) {
    const result = await invoke()
    assert.equal(result.error.code, 'sender-not-authorized')
  }
  assert.equal(harness.broker.calls.length, 0)
})

test('each thread mutation rejects every invalid renderer capability before calling the broker', async () => {
  const commands = [
    ['forkThread', { projectId: 'project-1', threadId: 'thread', messageId: 'message', routeGeneration: 3 }],
    ['editAndSubmitRun', { projectId: 'project-1', threadId: 'thread', messageId: 'message', text: 'edit', routeGeneration: 3 }],
    ['archiveThread', { projectId: 'project-1', threadId: 'thread', routeGeneration: 3 }],
    ['setThreadPinned', { projectId: 'project-1', threadId: 'thread', pinned: true, routeGeneration: 3 }],
    ['setThreadModel', { projectId: 'project-1', threadId: 'thread', modelPick: { providerId: 'p', anthropicModel: 'm' }, routeGeneration: 3 }],
    ['markFileDiffReviewed', { projectId: 'project-1', threadId: 'thread', changeSetId: 'change', routeGeneration: 3 }],
  ]
  for (const [name, raw] of commands) {
    for (const [sender, payload] of [
      [event(99), raw],
      [event(7, 'http://renderer.test/index.html', true), raw],
      [event(7, 'http://renderer.test/other.html'), raw],
      [event(7), { ...raw, projectId: 'other-project' }],
      [event(8), raw],
    ]) {
      const harness = makeHarness(); harness.capabilities.registerProjectWindow(7, 'project-1', 3); harness.capabilities.registerProjectWindow(8, 'project-1', 2)
      const result = await harness.router[name](sender, payload)
      assert.equal(result.error.code, 'sender-not-authorized', name)
      assert.equal(harness.broker.calls.length, 0, name)
    }
  }
})

test('thread mutation router drops forged durable thread fields and forwards only frozen DTOs', async () => {
  const harness = makeHarness(); harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  const forged = { items: [{ content: 'secret' }], title: 'attacker', sessionId: 'session', cwd: '/private', path: '/private', chatState: { sessionId: 'x' } }
  await harness.router.forkThread(event(7), { projectId: 'project-1', threadId: 'thread', messageId: 'message', routeGeneration: 3, ...forged })
  await harness.router.editAndSubmitRun(event(7), { projectId: 'project-1', threadId: 'thread', messageId: 'message', text: 'edit', routeGeneration: 3, ...forged })
  await harness.router.archiveThread(event(7), { projectId: 'project-1', threadId: 'thread', routeGeneration: 3, ...forged })
  await harness.router.setThreadPinned(event(7), { projectId: 'project-1', threadId: 'thread', pinned: true, routeGeneration: 3, ...forged })
  await harness.router.setThreadModel(event(7), { projectId: 'project-1', threadId: 'thread', modelPick: { providerId: 'p', anthropicModel: 'm' }, routeGeneration: 3, ...forged })
  await harness.router.markFileDiffReviewed(event(7), { projectId: 'project-1', threadId: 'thread', changeSetId: 'change', routeGeneration: 3, ...forged })
  for (const [, input] of harness.broker.calls) assert.equal(JSON.stringify(input).includes('/private'), false)
  assert.deepEqual(harness.broker.calls.map(([name, input]) => [name, Object.keys(input).sort()]), [
    ['fork', ['messageId', 'projectId', 'routeGeneration', 'threadId']], ['edit', ['messageId', 'projectId', 'routeGeneration', 'text', 'threadId']],
    ['archive', ['projectId', 'routeGeneration', 'threadId']], ['pin', ['pinned', 'projectId', 'routeGeneration', 'threadId']],
    ['model', ['modelPick', 'projectId', 'routeGeneration', 'threadId']], ['review', ['changeSetId', 'projectId', 'routeGeneration', 'threadId']],
  ])
})

test('scoped collaborator outputs are field-projected and do not leak credentials or paths', async () => {
  const secret = '/private/secret apiKey=token baseUrl=https://credential.test rootPath=/root cwd=/cwd sessionId=session'
  const harness = makeHarness({ scopedRead: {
    getModelCatalog: async () => ({ activeProviderId: 'provider', activeAnthropicModel: 'model', providers: [{ id: 'provider', name: 'Provider', model: 'model', modelSupportsImages: true, defaultHaikuModel: 'h', defaultHaikuSupportsImages: false, defaultOpusModel: 'o', defaultOpusSupportsImages: false, defaultSonnetModel: 's', defaultSonnetSupportsImages: true, apiKey: secret, baseUrl: secret }], authToken: secret }),
    getAgentContext: async () => ({ skills: [{ kind: 'skill', name: 'skill', command: '/skill', title: 'Skill', description: 'safe', argumentHint: '', relativePath: '.claude/skills/x', scope: 'project', source: 'claude', native: false, path: secret, rootPath: secret }], agents: [{ kind: 'agent', name: 'agent', description: 'safe', relativePath: '.claude/agents/a', scope: 'project', source: 'claude', native: false, tools: [], path: secret }] }),
    searchProjectFiles: async () => [{ label: 'file', relativePath: 'src/a.ts', type: 'file', path: secret, rootPath: secret }],
    pickAttachments: async () => ({ attachments: [{ id: 'text', kind: 'text', name: 'note.md', mimeType: 'text/markdown', size: 999, text: 'safe', path: secret }], skipped: [{ name: `${secret}/bad`, reason: secret, path: secret }] }),
    readProjectAttachments: async () => ({ attachments: [], skipped: [] }),
    getThreadStatus: async () => ({ threadId: 'thread', active: false, reportedModel: 'model', permissionMode: 'auto', tools: [], skills: [], slashCommands: [], agents: [], cwd: secret, sessionId: secret, baseUrl: secret, endpointHost: secret, apiKeySource: secret }),
  } })
  harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  const results = await Promise.all([
    harness.router.getModelCatalog(event(7)), harness.router.getAgentContext(event(7), 'project-1'),
    harness.router.searchProjectFiles(event(7), { projectId: 'project-1', query: 'a' }),
    harness.router.pickAttachments(event(7), { allowImages: true }), harness.router.getThreadStatus(event(7), { projectId: 'project-1', threadId: 'thread' }),
  ])
  for (const result of results) assert.equal(result.ok, true)
  const serialized = JSON.stringify(results)
  for (const leaked of ['apiKey', 'token', 'baseUrl', 'rootPath', '/private/secret', 'cwd', 'sessionId', 'endpointHost']) assert.equal(serialized.includes(leaked), false)
  assert.deepEqual(results[3].value, { attachments: [{ id: 'text', kind: 'text', name: 'note.md', mimeType: 'text/markdown', size: 4, text: 'safe' }], skipped: [{ name: 'bad', reason: 'Attachment is unavailable.' }] })
})

test('attachment submit remeasures actual content and rejects invalid content before the broker', async () => {
  const harness = makeHarness()
  harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64')
  const valid = await harness.router.submitRun(event(7), { projectId: 'project-1', threadId: 'thread', text: '', attachments: [
    { id: 'text', kind: 'text', name: 'note.md', mimeType: 'text/markdown', size: 999999, text: 'hello', path: '/attacker/path' },
    { id: 'image', kind: 'image', name: 'image.png', mimeType: 'image/png', size: 0, base64: png, path: '/attacker/image' },
  ] })
  assert.equal(valid.ok, true)
  assert.deepEqual(harness.broker.calls[0][1].attachments, [
    { id: 'text', kind: 'text', name: 'note.md', mimeType: 'text/markdown', size: 5, text: 'hello' },
    { id: 'image', kind: 'image', name: 'image.png', mimeType: 'image/png', size: 8, base64: png },
  ])
  const oversizedText = 'a'.repeat(512 * 1024 + 1)
  const oversizedImage = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(5 * 1024 * 1024)]).toString('base64')
  const totalImage = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(4 * 1024 * 1024)]).toString('base64')
  const preDecodeTooLarge = 'A'.repeat(4 * Math.ceil((5 * 1024 * 1024) / 3) + 4)
  const invalids = [
    [{ id: 'bad', kind: 'image', name: 'bad.png', mimeType: 'image/png', size: 1, base64: 'not base64' }],
    [{ id: 'bad', kind: 'text', name: 'bad.md', mimeType: 'image/png', size: 1, text: 'x' }],
    Array.from({ length: 9 }, (_, index) => ({ id: String(index), kind: 'text', name: `${index}.txt`, mimeType: 'text/plain', size: 0, text: 'x' })),
    [{ id: 'large-text', kind: 'text', name: 'large.txt', mimeType: 'text/plain', size: 1, text: oversizedText }],
    [{ id: 'large-image', kind: 'image', name: 'large.png', mimeType: 'image/png', size: 1, base64: oversizedImage }],
    [{ id: 'decode-limit', kind: 'image', name: 'decode.png', mimeType: 'image/png', size: 1, base64: preDecodeTooLarge }],
    Array.from({ length: 6 }, (_, index) => ({ id: String(index), kind: 'image', name: `${index}.png`, mimeType: 'image/png', size: 1, base64: totalImage })),
    [{ id: 'x'.repeat(257), kind: 'text', name: 'note.md', mimeType: 'text/markdown', size: 1, text: 'x' }],
    [{ id: 'long-name', kind: 'text', name: `${'x'.repeat(252)}.txt`, mimeType: 'text/plain', size: 1, text: 'x' }],
    [{ id: 'preview', kind: 'text', name: 'note.md', mimeType: 'text/markdown', size: 1, text: 'x', preview: 'x'.repeat(161) }],
  ]
  for (const attachments of invalids) {
    const result = await harness.router.submitRun(event(7), { projectId: 'project-1', threadId: 'thread', text: '', attachments })
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'invalid-argument')
  }
  assert.equal(harness.broker.calls.filter(([name]) => name === 'submit').length, 1)
})

test('scoped project paths and thread status are rejected when collaborator output escapes its scope', async () => {
  const sentinel = 'C:\\private\\secret'
  const harness = makeHarness({ scopedRead: {
    getAgentContext: async () => ({ skills: [{ kind: 'skill', name: 'x', command: '/x', title: 'x', description: 'x', argumentHint: '', relativePath: `${sentinel}\\x`, scope: 'project', source: 'claude', native: false }], agents: [] }),
    searchProjectFiles: async () => [{ label: 'x', relativePath: '../secret', type: 'file' }],
    getThreadStatus: async () => ({ threadId: 'other-thread', active: false, reportedModel: 'm', permissionMode: 'auto', tools: [], skills: [], slashCommands: [], agents: [], cwd: sentinel }),
  } })
  harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  const results = await Promise.all([
    harness.router.getAgentContext(event(7), 'project-1'),
    harness.router.searchProjectFiles(event(7), { projectId: 'project-1', query: 'x' }),
    harness.router.getThreadStatus(event(7), { projectId: 'project-1', threadId: 'expected-thread' }),
  ])
  for (const result of results) {
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'internal-error')
    assert.equal(JSON.stringify(result).includes(sentinel), false)
  }
})

test('attachment readers normalize only safe relative paths and filter collaborator selections', async () => {
  const calls = []
  const harness = makeHarness({ scopedRead: {
    readProjectAttachments: async (input) => { calls.push(input); return { attachments: [{ id: 'bad', kind: 'image', name: 'bad.png', mimeType: 'image/png', size: 1, base64: 'bad', path: '/secret' }], skipped: [{ name: '/secret/file', reason: '/secret', path: '/secret' }] } },
  } })
  harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  for (const relativePaths of [[], [''], ['/etc/passwd'], ['C:\\secret.txt'], ['\\\\server\\share'], ['a/../b'], ['a\\..\\b'], ['a\0b'], Array.from({ length: 9 }, () => 'a.md')]) {
    const result = await harness.router.readProjectAttachments(event(7), { projectId: 'project-1', relativePaths })
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'invalid-argument')
  }
  assert.equal(calls.length, 0)
  const safe = await harness.router.readProjectAttachments(event(7), { projectId: 'project-1', relativePaths: ['docs//./guide.md', 'src\\a.txt'], allowImages: false })
  assert.equal(safe.ok, true)
  assert.deepEqual(calls, [{ projectId: 'project-1', relativePaths: ['docs/guide.md', 'src/a.txt'], allowImages: false }])
  assert.deepEqual(safe.value, { attachments: [], skipped: [{ name: 'bad.png', reason: 'Attachment is unavailable.' }, { name: 'file', reason: 'Attachment is unavailable.' }] })
  const picker = await harness.router.pickAttachments(event(7), { allowImages: true, path: '/attacker' })
  assert.equal(picker.ok, false)
  assert.equal(picker.error.code, 'invalid-argument')
})

test('folder-qualified mentions expose only a label and id, and forward only a valid source id', async () => {
  const calls = []
  const hit = { label: 'note.md', relativePath: 'docs/note.md', folderId: 'folder-2', folderLabel: '素材库', type: 'file' }
  const harness = makeHarness({ scopedRead: {
    searchProjectFiles: async () => [{ ...hit, rootPath: '/secret', path: '/secret/docs/note.md' }],
    readProjectAttachments: async input => { calls.push(input); return { attachments: [], skipped: [] } },
  } })
  harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  const search = () => harness.router.searchProjectFiles(event(7), { projectId: 'project-1', query: 'note' })
  assert.deepEqual(await search(), { ok: true, value: [hit] })
  const valid = { projectId: 'project-1', folderId: hit.folderId, relativePaths: [hit.relativePath] }
  for (const folderId of ['', '/outside', '../root', 'a\\b', null, 1]) {
    const response = await harness.router.readProjectAttachments(event(7), { ...valid, folderId })
    assert.equal(response.ok, false)
    assert.equal(response.error.code, 'invalid-argument')
  }
  assert.equal((await harness.router.readProjectAttachments(event(7), { ...valid, rootPath: '/secret' })).ok, true)
  assert.deepEqual(calls, [valid])
  hit.folderLabel = '/secret'
  const bad = await search()
  assert.equal(bad.ok, false)
  assert.equal(JSON.stringify(bad).includes('/secret'), false)
})

test('UX-11: file search reports incomplete folder coverage without paths or cross-project access', async () => {
  const { createProjectChatScopedReadCollaborator } = loadTsModule(resolve(testDir, './project-chat-runtime-services.ts'))
  const folders = ['readable', 'offline'].map(id => ({ id, name: id, path: '/private/' + id }))
  const project = { id: 'project-1', path: folders[0].path, space: { folders } }
  const service = createProjectChatScopedReadCollaborator({
    workspace: { read: () => ({ projects: [project] }) },
    realpath: async path => path,
    searchProjectFiles: async root => root === folders[0].path
      ? { ok: true, items: [{ label: 'public.md', relativePath: 'public.md', type: 'file' }] }
      : { ok: false, message: '/private/restricted-name.md' },
  })
  const harness = makeHarness({ scopedRead: service })
  harness.capabilities.registerProjectWindow(7, project.id, 3)
  const run = projectId => harness.router.searchProjectFiles(event(7), { projectId, query: 'md' })
  const result = await run(project.id)
  assert.equal(result.partial, true)
  assert.deepEqual(result.value.map(file => file.label), ['public.md'])
  assert.equal(JSON.stringify(result).includes('/private'), false)
  assert.equal((await run('project-2')).ok, false)
})

test('real scoped runtime services remain router-projected and map service failures to redacted errors', async () => {
  const { createProjectChatScopedReadCollaborator } = loadTsModule(resolve(testDir, './project-chat-runtime-services.ts'))
  const state = { projects: [{ id: 'project-1', name: 'P', path: '/project', createdAt: 1, updatedAt: 1 }], threads: [] }
  const service = createProjectChatScopedReadCollaborator({
    workspace: { read: () => state },
    settings: { getSnapshot: () => ({ settings: { configSource: 'settings', activeProviderId: 'p', activeAnthropicModel: 'm', providers: [{ id: 'p', name: 'P', model: 'm', modelSupportsImages: false, defaultHaikuModel: '', defaultHaikuSupportsImages: false, defaultOpusModel: '', defaultOpusSupportsImages: false, defaultSonnetModel: '', defaultSonnetSupportsImages: false, apiKey: 'credential-secret', authToken: 'token', baseUrl: 'https://secret', apiKeyUrl: 'https://secret', authMode: 'apiKey' }] }, env: { hasApiKey: true, hasAuthToken: false, baseUrl: 'env-secret', model: 'env', supportsImages: false, defaultHaikuModel: '', defaultOpusModel: '', defaultSonnetModel: '' } }) },
    runner: { getStatus: async () => ({}) }, discoverAgentContext: async () => { throw new Error('/private/raw failure') }, searchProjectFiles: async () => ({ ok: false, rootPath: '/private/search-root', message: '/private/search failure' }), pickAttachments: async () => ({ attachments: [], skipped: [] }), readAttachments: async () => ({ attachments: [], skipped: [] }), realpath: async (value) => value,
  })
  const harness = makeHarness({ scopedRead: service }); harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  const catalog = await harness.router.getModelCatalog(event(7)); assert.equal(catalog.ok, true); assert.equal(JSON.stringify(catalog).includes('secret'), false)
  const context = await harness.router.getAgentContext(event(7), 'project-1'); assert.equal(context.ok, false); assert.equal(context.error.code, 'internal-error'); assert.equal(JSON.stringify(context).includes('/private'), false)
  const search = await harness.router.searchProjectFiles(event(7), { projectId: 'project-1', query: 'x' }); assert.equal(search.ok, false); assert.equal(search.error.code, 'internal-error'); assert.equal(JSON.stringify(search).includes('/private'), false)
})

test('AC-SAVE-003: catalog uses the authorized project and only projects model pick fields', async () => {
  const ids = []
  const harness = makeHarness({ scopedRead: {
    getModelCatalog: async projectId => {
      ids.push(projectId)
      return {
        activeProviderId: 'p', activeAnthropicModel: 'global', providers: [],
        projectDefaultModelPick: { providerId: 'codex', backendId: 'codex', anthropicModel: 'model', privateValue: 'secret' },
      }
    },
  } })
  harness.capabilities.registerProjectWindow(7, 'project-1', 3)
  const result = await harness.router.getModelCatalog(event(7))
  assert.deepEqual(ids, ['project-1'])
  assert.deepEqual(result.value.projectDefaultModelPick, { providerId: 'codex', backendId: 'codex', anthropicModel: 'model' })
})

test('AC-PAPP-003 project context IPC carries optional thread identity and refuses raw directories or foreign windows', async () => {
  const { adapters, calls } = loadPreloadProfile(['electron', 'app', '--agentos-window-kind=project-chat'])
  const { PROJECT_CHAT_INVOKE_CHANNELS } = loadTsModule(resolve(testDir, '../src/project-chat-ipc-seam.ts'))
  const { createProjectChatBridge } = loadTsModule(resolve(testDir, '../src/components/chat/chat-bridge.ts'))
  const saved = globalThis.window
  try {
    globalThis.window = adapters
    const bridge = createProjectChatBridge(() => ({ projectId: 'project-1', routeGeneration: 3 }))
    await bridge.getAgentContext()
    await bridge.getAgentContext('thread-a')
  } finally {
    if (saved === undefined) delete globalThis.window
    else globalThis.window = saved
  }
  const channel = PROJECT_CHAT_INVOKE_CHANNELS.getAgentContext
  assert.deepEqual(calls, [[channel, 'project-1'], [channel, { projectId: 'project-1', threadId: 'thread-a' }]])
  const scopes = []
  const h = makeHarness({ scopedRead: { getAgentContext: async (projectId, threadId) => {
    scopes.push([projectId, threadId])
    return { skills: [], agents: [] }
  } } })
  h.capabilities.registerProjectWindow(7, 'project-1', 3)
  for (const [,payload] of calls) assert.equal((await h.router.getAgentContext(event(7), payload)).ok, true)
  for (const invalid of [
    { projectId: 'project-1', threadId: ' ' },
    { projectId: 'project-1', threadId: 'thread-a', cwd: '/other' },
    { projectId: 'project-1', threadId: false },
  ]) assert.equal((await h.router.getAgentContext(event(7), invalid)).error.code, 'invalid-argument')
  const foreign = { projectId: 'project-2', threadId: 'b' }
  assert.equal((await h.router.getAgentContext(event(7), foreign)).error.code, 'sender-not-authorized')
  assert.deepEqual(scopes, [['project-1',undefined],['project-1','thread-a']])
})

test('AC-BOT-007 private chat cannot be registered as a project window, and the sender owns fork/model authority', async () => {
  const contexts = []
  const broker = makeBroker({
    forkThread: async (_input, context) => { contexts.push(context); return ok({ threadId: 'fork-1', workspaceRevision: 1 }) },
    setThreadModel: async (_input, context) => { contexts.push(context); return ok(undefined) },
  })
  const h = makeHarness({ broker })
  h.capabilities.registerMainWindow(1)
  h.capabilities.registerProjectWindow(7, 'project-1', 3)
  assert.equal(h.capabilities.registerProjectWindow(8, ' bot-home:private ', 1), null)
  assert.deepEqual(h.capabilities.recipientsFor({ projectId: 'bot-home:private', routeGeneration: 1 }).map(c => c.webContentsId), [1])
  for (const id of [1, 7]) {
    const base = { projectId: 'project-1', threadId: 'thread-1', routeGeneration: 3, projectRuntimePrompt: id === 1 }
    assert.equal((await h.router.forkThread(event(id), { ...base, messageId: 'q' })).ok, true)
    assert.equal((await h.router.setThreadModel(event(id), { ...base, modelPick: { providerId: 'p', anthropicModel: 'a' } })).ok, true)
  }
  assert.deepEqual(contexts.map(c => c.projectRuntimePrompt), [false, false, true, true])
})

test('AC-BOT-007 项目副窗口收不到 Bot 审批原文，普通审批保持原有可见范围，控制操作只信主进程窗口身份', async () => {
  const { createProjectChatCapabilityBroadcaster } = loadIpc()
  const contexts = []
  const projectId = 'project-1'
  const prompt = (threadId, description) => ({
    projectId, threadId, requestId: 'r', promptId: threadId, kind: 'permission', createdAt: 1,
    ownerWebContentsId: 7, payload: { kind: 'permission', description },
  })
  const snapshot = { projectId, project: { id: projectId }, sequence: 1, routeGeneration: 3, workspaceRevision: 5,
    threads: [{ id: 'role', bot: { active: { id: 'alpha', name: '策划' } } }, { id: 'plain' }],
    runs: [], pendingPrompts: [prompt('role', 'PRIVATE_APPROVAL'), prompt('plain', 'PUBLIC_APPROVAL')] }
  const broker = makeBroker({
    getSnapshot: async () => ok(snapshot),
    answerPrompt: async (_input, _ownerId, ctx) => { contexts.push(ctx); return ok(undefined) },
    cancelRun: async (_input, ctx) => { contexts.push(ctx); return ok(undefined) },
  })
  const h = makeHarness({ broker })
  h.capabilities.registerMainWindow(1)
  h.capabilities.registerProjectWindow(7, projectId, 3)
  const main = (await h.router.getSnapshot(event(1), projectId)).value
  const second = (await h.router.getSnapshot(event(7), projectId)).value
  assert.deepEqual(main.pendingPrompts.map(p => p.threadId), ['role', 'plain'])
  assert.deepEqual(second.pendingPrompts.map(p => p.threadId), ['plain'])
  const events = new Map()
  createProjectChatCapabilityBroadcaster(h.capabilities, (id, item) => events.set(id, item))({
    type: 'snapshot', projectId, sequence: 1, routeGeneration: 3, workspaceRevision: 5, snapshot,
  })
  assert.match(JSON.stringify(events.get(1)), /PRIVATE_APPROVAL/)
  assert.doesNotMatch(JSON.stringify(events.get(7)), /PRIVATE_APPROVAL/)
  assert.match(JSON.stringify(events.get(7)), /PUBLIC_APPROVAL/)
  for (const id of [1, 7]) {
    const base = { projectId, threadId: 'role', routeGeneration: 3, requestId: 'r', mainWindow: id !== 1 }
    assert.equal((await h.router.cancelRun(event(id), base)).ok, true)
    assert.equal((await h.router.answerPrompt(event(id), { ...base, promptId: 'role', response: { permissionRequestId: 'role', behavior: 'allow' } })).ok, true)
  }
  assert.deepEqual(contexts.map(ctx => ctx.mainWindow), [true, true, false, false])
})

test('UX-02 draft access is scoped to the host frame and project capability, independent of the web page', async () => {
  const calls = []
  const { router, capabilities } = makeHarness({ collaborator: {
    composerDraft: async (...args) => { calls.push(args); return ok(null) },
  } })
  capabilities.registerMainWindow(1)
  capabilities.registerProjectWindow(7, 'project-1', 3)
  capabilities.registerRuntimeDevelopmentWindow(9, 'workspace:one', 3, 4)
  const payload = { projectId: 'project-1', request: { op:'read', threadId:'t1' } }
  for (const sender of [event(99), event(9), event(7, undefined, true), event(1, 'https://preview.test/index.html')]) {
    assert.equal((await router.composerDraft(sender, payload)).error.code, 'sender-not-authorized')
  }
  assert.equal((await router.composerDraft(event(7), {...payload, projectId:'other'})).error.code, 'sender-not-authorized')
  assert.equal((await router.composerDraft(event(7), {...payload, kind:'main-window'})).error.code, 'invalid-argument')
  assert.equal((await router.composerDraft(event(7), {...payload, request:{ op:'read', path:'/raw' }})).error.code, 'invalid-argument')
  assert.equal(calls.length, 0)
  assert.deepEqual(await router.composerDraft(event(7), payload), ok(null))
  assert.deepEqual(await router.composerDraft(event(1), payload), ok(null))
  assert.deepEqual(calls, [['project-chat-window','project-1',payload.request], ['main-window','project-1',payload.request]])
})

const appScope = { projectId: 'project-1', threadId: 'paper', routeGeneration: 3 }
const inspectApp = { ...appScope, op: 'inspect' }
const appQuestion = { ...appScope, op: 'send', runId: 'run1', key: 'window-v1', text: 'Which experiment?', targetId: 'bot1' }
const groupInfo = { runId: 'run1', kind: 'group', busy: false, members: [{ id: 'bot1', name: 'Ada' }] }

test('AC-APP-027 only the registered project window receives the follow-up adapter and a public projection', async () => {
  const project = loadPreloadProfile(['electron', 'app', '--agentos-window-kind=project-chat'])
  await project.adapters.projectChat.appFollowup(inspectApp)
  assert.deepEqual(project.calls.at(-1), ['project-chat:app-followup', inspectApp])
  assert.equal(loadPreloadProfile(['electron']).adapters.projectChat.appFollowup, undefined)
  const requests = []
  const { router, capabilities } = makeHarness({ appFollowup: async input => {
    requests.push(input)
    return { ...groupInfo, credential: 'private', members: [{ ...groupInfo.members[0], instructions: 'private' }] }
  } })
  capabilities.registerMainWindow(1)
  capabilities.registerProjectWindow(7, 'project-1', 3)
  capabilities.registerProjectWindow(8, 'project-1', 2)
  for (const [sender,input] of [
    [event(99), inspectApp], [event(1), inspectApp], [event(8), inspectApp],
    [event(7, 'http://renderer.test/other.html'), inspectApp],
    [event(7, undefined, true), appQuestion],
    [event(7), { ...appQuestion, projectId: 'project-2' }],
    [event(7), { ...appQuestion, routeGeneration: 2 }],
  ]) {
    const result = await router.appFollowup(sender, input)
    assert.equal(result.error.code, 'sender-not-authorized')
  }
  for (const bad of [{...inspectApp, text:'x'}, {...appQuestion, tools:true}, {...appQuestion, key:''},
    {...appQuestion, threadId:''}, {...appQuestion, text:' '}, {...appQuestion, text:'x'.repeat(32001)},
    {...appQuestion, runId:1}, {...appQuestion, targetId:['bot1']}, {...appQuestion, op:'run'}]) {
    assert.equal((await router.appFollowup(event(7), bad)).error.code, 'invalid-argument')
  }
  assert.deepEqual(requests, [])
  assert.deepEqual(await router.handlers['project-chat:app-followup'](event(7), inspectApp), ok(groupInfo))
  assert.deepEqual(requests, [inspectApp])
})

test('AC-APP-027 names exactly one current member and never broadens an invalid request to a normal send', async () => {
  const calls = []
  let current = groupInfo
  const { router, capabilities, broker } = makeHarness({ appFollowup: async input => {
    if (input.op === 'inspect') return current
    calls.push(input)
    return { ...current, runId:'run2', busy:true }
  } })
  capabilities.registerProjectWindow(7, 'project-1', 3)
  const {targetId, ...untargeted} = appQuestion
  for (const denied of [untargeted, {...appQuestion, targetId:'absent'}, {...appQuestion, runId:'stale'}]) {
    assert.equal((await router.appFollowup(event(7), denied)).ok, false)
  }
  current = null
  assert.deepEqual(await router.appFollowup(event(7), inspectApp), ok(null))
  assert.equal((await router.appFollowup(event(7), appQuestion)).ok, false)
  current = { ...groupInfo, busy:true }
  assert.equal((await router.appFollowup(event(7), appQuestion)).error.code, 'thread-busy')
  assert.deepEqual(calls, [])
  current = groupInfo
  assert.deepEqual(await router.appFollowup(event(7), appQuestion), ok({...groupInfo, runId:'run2', busy:true}))
  for (const kind of ['bot','chat']) {
    current = { ...groupInfo, kind, members:[] }
    assert.equal((await router.appFollowup(event(7), appQuestion)).ok, false)
    assert.equal((await router.appFollowup(event(7), untargeted)).ok, true)
  }
  assert.deepEqual(calls, [appQuestion, untargeted, untargeted])
  assert.deepEqual(broker.calls, [])
})

test('AC-APP-014/024 simultaneous clicks and invalidated scopes cannot publish a second follow-up', async () => {
  const sent = []
  let release
  const barrier = new Promise(done => { release = done })
  const { router, capabilities } = makeHarness({ appFollowup: async input => {
    if (input.op === 'send') sent.push(input)
    await barrier
    return groupInfo
  } })
  capabilities.registerProjectWindow(7, 'project-1', 3)
  const first = router.appFollowup(event(7), appQuestion)
  const second = router.appFollowup(event(7), { ...appQuestion, key: 'other-key' })
  release()
  const answers = await Promise.all([first,second])
  assert.equal(answers.filter(result => result.ok).length, 1)
  assert.deepEqual(sent, [appQuestion])
  const stale = router.appFollowup(event(7), appQuestion)
  capabilities.unregister(7)
  assert.equal((await stale).ok, false)
  assert.deepEqual(sent, [appQuestion])
})

function appWindowSession(forward, drafts = new Map()) {
  const { AppWindowSession } = loadTsModule(resolve(testDir, '../src/components/chat/app-window-session.ts'))
  return new AppWindowSession(appScope, forward, drafts)
}

test('AC-APP-019/027 restoring or switching an app view never sends until a current member is explicitly picked', async () => {
  const calls = []
  let latest = groupInfo
  const window = appWindowSession(async input => {
    if (input.op === 'inspect') return ok(latest)
    calls.push(input)
    return ok(latest = { ...groupInfo, busy:true, runId:'run2' })
  })
  const close = window.watch(() => {})
  try {
    const accepted = []
    await window.refresh()
    for (const target of [undefined, 'unknown']) {
      assert.equal(await window.send('Q', 'v1', () => {}, target), false)
    }
    assert.deepEqual(calls, [])
    const click = () => window.send('Q', 'v1', () => accepted.push('v1'), 'bot1')
    assert.deepEqual(await Promise.all([click(), click()]), [true, false])
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0], {...appQuestion, text:'Q', key:'window:run1:v1'})
    assert.deepEqual(accepted, [])
    latest = {...latest, busy:false}
    await window.refresh()
    await window.refresh()
    assert.deepEqual(accepted, ['v1'])
    assert.equal(calls.length, 1)
  } finally { close() }
})

test('AC-APP-015/024 a Bot reply preserves the exact draft on refusal, interrupted runs and lost grants', async () => {
  const bot = { runId:'run1', kind:'bot', members:[], busy:false }
  let latest = bot
  let reject = true
  const calls = []
  const window = appWindowSession(async input => {
    if (input.op === 'inspect') return ok(latest)
    calls.push(input)
    if (reject) throw new Error('private')
    return ok(latest = { ...bot, runId:'run2', busy:true })
  })
  const close = window.watch(() => {})
  try {
    const accepted = []
    await window.refresh()
    const click = () => window.send('Q', 'v1', () => accepted.push('v1'))
    assert.equal(await click(), false)
    assert.equal(window.state().kind, 'failed')
    assert.doesNotMatch(JSON.stringify(window.state()), /private/)
    reject = false
    await window.refresh()
    assert.equal(await click(), true)
    assert.equal(calls[0].key, calls[1].key)
    assert.equal('targetId' in calls[1], false)
    latest = { ...latest, busy:false, failed:true }
    await window.refresh()
    assert.deepEqual(accepted, [])
    latest = null
    await window.refresh()
    assert.equal(window.state().kind, 'failed')
    assert.equal(await click(), false)
    assert.equal(calls.length, 2)
  } finally { close() }
})

test('AC-APP-014/019 a detached window drops late metadata, returning to a pending draft reconciles once', async () => {
  let release
  const pending = new Map()
  const delayed = appWindowSession(() => new Promise(resolve => {release = resolve}), pending)
  const seen = []
  const close = delayed.watch(() => seen.push(delayed.state()))
  close()
  release(ok(groupInfo))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(seen, [])
  const next = {...groupInfo, runId:'run2', busy:true}
  const first = appWindowSession(async input => ok(input.op === 'inspect' ? groupInfo : next), pending)
  const stop = first.watch(() => {})
  await first.refresh()
  let cleared = 0
  await first.send('Q', 'v1', () => cleared++, 'bot1')
  stop()
  const reopened = appWindowSession(async () => ok({...next, busy:false}), pending)
  const done = reopened.watch(() => {})
  try {
    await reopened.refresh()
    await reopened.refresh()
    assert.equal(cleared, 1)
    assert.equal(pending.size, 0)
  } finally { done() }
})

test('AC-APP-027/032 the window shows an explicit recipient and app disclosure, with no automatic group pick', () => {
  const source = require('esbuild').buildSync({
    entryPoints: [resolve(testDir, '../src/components/chat/use-app-window-followup.tsx')],
    bundle:true, platform:'node', external:['react'], format:'cjs', write:false, jsx:'automatic',
  }).outputFiles[0].text
  const module = {exports:{}}
  Function('module','exports','require', source)(module,module.exports,require)
  const { createElement } = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const render = (target, selected = '', en = false) => renderToStaticMarkup(createElement(
    module.exports.WindowReplyTarget, {target:{...target, appName:'Research'}, selected, select:() => {}, en}))
  const group = render(groupInfo)
  assert.match(group, /点名追问/)
  assert.match(group, /<option value="" disabled="" selected="">选择一位成员/)
  assert.doesNotMatch(group, /value="bot1" selected/)
  assert.match(group, /回复会返回「Research」/)
  assert.match(group, /仅支持文字.*6000.*新建对话/)
  assert.match(render(groupInfo, 'bot1', true), /value="bot1" selected="">Ada/)
  assert.match(render({...groupInfo, kind:'bot'}), /追问 Ada/)
  const chat = {...groupInfo, kind:'chat', members:[]}
  assert.match(render(chat), /value="" selected="">仅当前聊天/)
  assert.doesNotMatch(render(chat), /回复会返回|仅支持文字|project-app-reply-rules/)
  assert.match(render(chat, 'app'), /仅支持文字.*8000.*仅当前聊天/)
  assert.match(render({...groupInfo, kind:'bot'}), /仅支持文字.*8000.*新建对话/)
  assert.match(render(chat,'app',true), /Replies go back to Research/)
  const { windowRecipient } = module.exports
  assert.equal(windowRecipient(groupInfo, groupInfo, 'bot1'), 'bot1')
  assert.equal(windowRecipient({...groupInfo, runId:'run2'}, groupInfo, 'bot1'), '')
  assert.equal(windowRecipient({...groupInfo, members:[{id:'other',name:'Ada'}]}, groupInfo, 'bot1'), '')
  assert.equal(windowRecipient({...chat, runId:'run2', failed:true}, chat, 'app'), 'app')
  assert.equal(windowRecipient({...chat, appName:'new'}, chat, 'app'), '')
})

test('AC-APP-015/027/032 scope-specific text limits preserve the draft and reject untrimmed excess before dispatch', async () => {
  const {maxAppText} = loadTsModule(resolve(testDir, '../src/project-app/extensions.ts'))
  for (const kind of ['bot', 'chat', 'group']) {
    const max = maxAppText(kind)
    const selected = kind === 'group' ? 'bot1' : undefined
    const target = {...groupInfo, kind}
    const sent = []
    const {router,capabilities} = makeHarness({ appFollowup: async input => {
      if (input.op === 'send') sent.push(input)
      return target
    }})
    capabilities.registerProjectWindow(7, appScope.projectId, appScope.routeGeneration)
    const attempts = []
    const session = appWindowSession(async input => {
      if (input.op === 'send') attempts.push(input)
      return router.appFollowup(event(7),input)
    })
    const stop = session.watch(() => {})
    try {
      await session.refresh()
      const text = '文'.repeat(max)
      let accepted = 0
      for (const tooLong of [text+'文',text+' ']) {
        assert.equal(await session.send(tooLong,'draft-v',() => accepted++,selected), false)
        const rejected = await router.appFollowup(event(7),{...appQuestion,text:tooLong,targetId:selected})
        assert.equal(rejected.error.code,'invalid-argument')
      }
      assert.deepEqual(attempts, [])
      assert.deepEqual(sent, [])
      assert.equal(accepted, 0)
      assert.equal(await session.send(text,'draft-v',() => accepted++,selected),true)
      assert.equal(accepted,1)
      assert.equal(sent.length,1)
      assert.equal(sent[0].text, text)
    } finally { stop() }
  }
})

test('AC-APP-032 file actions are only available to native chat; managed follow-ups explain their limit before input', () => {
  const {windowTextPolicy} = loadTsModule(resolve(testDir,'../src/components/chat/app-window-session.ts'))
  assert.equal(windowTextPolicy(undefined, false), undefined)
  for (const kind of ['bot','chat','group']) {
    const limit = kind === 'group' ? 6000 : 8000
    const policy = windowTextPolicy(kind,false)
    const english = windowTextPolicy(kind,true)
    assert.match(policy.notice, new RegExp('仅支持文字.*' + limit))
    assert.match(policy.notice, kind === 'chat' ? /仅当前聊天/ : /新建对话/)
    assert.match(english.notice, /Text only/)
    assert.match(english.notice, kind === 'chat' ? /This chat only/ : /New conversation/)
    assert.equal(policy.issue('文'.repeat(limit),false),'')
    assert.match(policy.issue('文'.repeat(limit+1),false), new RegExp('超过.*'+limit+'.*草稿'))
    assert.match(english.issue('x'.repeat(limit+2),false),/draft/)
    assert.match(policy.issue('Hello',true),/移除.*附件/)
  }
})

test('AC-APP-014/019 a missing send acknowledgement reconciles only its window receipt, without resending or clearing edits', async () => {
  const pending = new Map()
  let latest = groupInfo
  const attempts = []
  let accepted = 0
  const forward = async input => {
    if (input.op === 'inspect') return ok(latest)
    attempts.push(input)
    latest = {...groupInfo, runId:'run2', busy:true, receiptKey:input.key}
    throw new Error('simulated lost reply')
  }
  const first = appWindowSession(forward, pending)
  const close = first.watch(() => {})
  await first.refresh()
  assert.equal(await first.send('Question','v1',()=> accepted++,'bot1'), false)
  close()
  assert.equal(accepted, 0)
  assert.equal(pending.size, 1)
  const reopened = appWindowSession(forward, pending)
  const stop = reopened.watch(() => {})
  try {
    await reopened.refresh()
    assert.equal(accepted, 0)
    assert.equal(await reopened.send('Question','v1',()=> accepted++,'bot1'), false)
    latest = {...latest, busy:false}
    await reopened.refresh()
    await reopened.refresh()
    assert.equal(accepted, 1)
    assert.equal(pending.size, 0)
    assert.equal(attempts.length, 1)
    // A stale restored copy of exactly that version cannot trigger a second delivery.
    await reopened.send('Question','v1',()=> {},'bot1')
    assert.equal(attempts.length, 1)
  } finally {stop()}
})

test('AC-APP-014 failed or interrupted acknowledgement keeps a retry key until there is a terminal receipt', async () => {
  let latest = { ...groupInfo, kind:'bot', members:[] }
  const keys = []
  const window = appWindowSession(async input => {
    if (input.op === 'inspect') return ok(latest)
    keys.push(input.key)
    if (keys.length === 1) throw new Error('lost')
    latest = { ...latest, runId:'run3', failed:true, receiptKey:input.key }
    return ok(latest)
  })
  const stop = window.watch(() => {})
  try {
    await window.refresh()
    let accepted = 0
    const click = () => window.send('draft','v1',()=> accepted++)
    await click()
    latest = {...latest,runId:'run2',receiptKey:'window:unrelated:action'}
    await window.refresh()
    assert.equal(accepted, 0)
    await click()
    assert.deepEqual(keys,['window:run1:v1','window:run1:v1'])
    assert.equal(accepted, 0)
    await click()
    assert.equal(keys[2],'window:run3:v1')
    assert.equal(accepted, 0)
  } finally {stop()}
})

test('AC-APP-032 the native Composer retains its attachment menu while app text-only mode blocks files and excess input', async () => {
  const omni = await import('@xue160709/omni-ui-react')
  const { outputFiles } = await require('esbuild').build({
    stdin:{ contents: `
      export { Composer } from '../src/components/chat/Composer'
      export { windowTextPolicy } from '../src/components/chat/app-window-session'
      export { I18nProvider } from '../src/i18n/i18n'
    `, resolveDir:testDir },
    platform:'node', packages:'external', format:'cjs', bundle:true, write:false, jsx:'automatic',
    define: { 'import.meta.env': '{}' }, loader:{'.css':'empty'}, logOverride:{'duplicate-object-key':'silent'},
  })
  const mod = {exports:{}}
  Function('module','exports','require','window','localStorage',outputFiles[0].text)(
    mod,mod.exports,id => id === '@xue160709/omni-ui-react' ? omni : require(id), {},{getItem:()=> null})
  const { Composer, windowTextPolicy, I18nProvider } = mod.exports
  const { createElement } = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const render = (mode, text) => {
    const policy = windowTextPolicy(mode,false)
    return renderToStaticMarkup(createElement(I18nProvider,null,createElement(omni.MultimodalProvider,null,
      createElement(Composer,{
        backend:'claude-code', inputValue:text, pendingAttachments:[], switchOptions:[], permissionModeRows:[],
        blockAddReason:policy?.notice, submitIssue:policy?.issue(text,false), composerSuggestions:[],
      }))))
  }
  const native = render(undefined, 'Test')
  assert.match(native, /class="composer-attach"/)
  assert.doesNotMatch(native,/class="composer-icon-button composer-add"[^>]*disabled/)
  const group = render('group','x'.repeat(6001))
  assert.match(group,/class="composer-icon-button composer-add"[^>]*disabled/)
  assert.doesNotMatch(group,/class="composer-attach"/)
  assert.match(group, /aria-description="仅支持文字.*6000.*新建对话/)
  assert.match(group, /placeholder="输入追问内容"/)
  assert.doesNotMatch(group, /placeholder="[^"]*(?:引用文件|使用命令)/)
  assert.match(native, /placeholder="[^"]*引用文件[^"]*使用命令"/)
  assert.match(group, /id="btn-send"[^>]*disabled/)
  assert.match(group, /超过 6000 字，已保留草稿/)
  assert.match(group, /x{6001}<\/textarea>/)
  const bot = render('bot','x'.repeat(8000))
  assert.doesNotMatch(bot,/id="btn-send"[^>]*disabled/)
  assert.match(bot, /aria-description="仅支持文字.*8000.*新建对话/)
})

test('library selections are opaque, bounded and restricted to the authenticated main window', async () => {
  const h = makeHarness()
  h.capabilities.registerMainWindow(1)
  h.capabilities.registerProjectWindow(7, 'project-1', 3)
  const input = { projectId:'project-1', threadId:'thread-1', text:'查阅' }
  const refs = [{kind:'document', id:'doc_1'}, {kind:'group', id:'group-1'}]
  const wrongWindow = await h.router.submitRun(event(7), { ...input, libraryRefs:refs, mainWindow:true })
  assert.equal(wrongWindow.ok, false)
  assert.equal(wrongWindow.error.code, 'sender-not-authorized')
  for (const libraryRefs of [
    null, {}, ['doc'], [{kind:'folder', id:'group-1'}], [{kind:'group', id:'/tmp/test'}],
    [{kind:'group', id:'g', path:'/private/test'}], [refs[0], refs[0]], [{kind:'document', id:'x'.repeat(129)}],
    Array.from({length:9}, (_,i) => ({kind:'group', id:String(i)})),
  ]) {
    const result = await h.router.submitRun(event(1), { ...input, libraryRefs })
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'invalid-argument')
  }
  assert.equal(h.broker.calls.length, 0)
  assert.equal((await h.router.submitRun(event(1), { ...input, libraryRefs:refs, libraryTurn:true })).ok, true)
  assert.deepEqual(h.broker.calls[0][1].libraryRefs, refs)
  assert.equal(h.broker.calls[0][1].libraryTurn, undefined)
})

test('edit origin crosses Project IPC unchanged and malformed origins cannot disable the guard', async()=>{
  const h=makeHarness()
  h.capabilities.registerMainWindow(1)
  const edit={projectId:'project-1',threadId:'thread',messageId:'q',routeGeneration:1,text:'修改'}
  const editOrigin={originalText:'原问题',itemCount:2,tailId:'a'}
  assert.ok((await h.router.editAndSubmitRun(event(1),{...edit,editOrigin})).ok)
  assert.deepEqual(h.broker.calls.find(([key])=>key==='edit')[1].editOrigin,editOrigin)
  for(const bad of [null,{}, {...editOrigin,itemCount:0}, {...editOrigin,tailId:[]},{...editOrigin,extra:1}])
    assert.equal((await h.router.editAndSubmitRun(event(1),{...edit,editOrigin:bad})).ok,false)
  assert.equal(h.broker.calls.filter(([key])=>key==='edit').length,1)
})
