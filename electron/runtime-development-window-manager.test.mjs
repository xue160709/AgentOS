import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url); const ts = require('typescript'); const root = dirname(fileURLToPath(import.meta.url))
function load(file, cache = new Map()) { const target = resolve(file); if (cache.has(target)) return cache.get(target).exports; const module = { exports: {} }; cache.set(target, module); const out = ts.transpileModule(readFileSync(target, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }, fileName: target }).outputText; Function('exports', 'module', 'require', out)(module.exports, module, (specifier) => specifier.startsWith('.') && existsSync(resolve(dirname(target), `${specifier}.ts`)) ? load(resolve(dirname(target), `${specifier}.ts`), cache) : createRequire(target)(specifier)); return module.exports }

class FakeWindow {
  constructor(id, loadError, loadGate) { this.destroyed = false; this.loadError = loadError; this.loadGate = loadGate; this.listeners = new Map(); this.webListeners = new Map(); this.webContents = { id, on: (event, listener) => this.webListeners.set(event, listener) } }
  on(event, listener) { const values = this.listeners.get(event) ?? []; values.push(listener); this.listeners.set(event, values) }
  emit(event, value) { for (const listener of this.listeners.get(event) ?? []) listener(value) }
  async loadURL(url) { this.url = url; if (this.loadGate) await this.loadGate; if (this.loadError) throw this.loadError }
  show() { this.shows = (this.shows ?? 0) + 1 } focus() { this.focuses = (this.focuses ?? 0) + 1 }
  isDestroyed() { return this.destroyed } isVisible() { return true } isFocused() { return true }
  getBounds() { return { x: 1, y: 2, width: 900, height: 700 } }
  destroy() { if (this.destroyed) return; this.destroyed = true; this.emit('closed'); this.webListeners.get('destroyed')?.() }
}

function harness({ failLoad = false, activateGeneration = 4, loadGate, onRepair, overrides = {} } = {}) {
  const { RuntimeDevelopmentWindowManager } = load(resolve(root, 'runtime-development-window-manager.ts')); const windows = []; const calls = []; const caps = new Map()
  const capabilities = { registerRuntimeDevelopmentWindow: (id, scope, routeGeneration, developmentGeneration) => { const capability = { kind: 'runtime-development', webContentsId: id, runtimeScopeId: scope, routeGeneration, developmentGeneration }; caps.set(id, capability); calls.push(`cap:${id}:${developmentGeneration}`); return capability }, unregister: (id) => { caps.delete(id); calls.push(`unregister:${id}`) } }
  const store = { state: new Map(), get: async (scope) => ({ schemaVersion: 1, runtimeScopeId: scope, draft: '', updatedAt: 0 }), resolveBounds: () => ({ x: 0, y: 0, width: 1000, height: 700 }), save: async (scope, input) => { calls.push(`save:${scope}`); return { schemaVersion: 1, runtimeScopeId: scope, draft: input.patch.draft ?? '', bounds: input.patch.bounds, updatedAt: 1 } }, flush: async () => { calls.push('flush') } }
  const manager = new RuntimeDevelopmentWindowManager({
    createWindow: (options) => { const window = new FakeWindow(windows.length + 10, failLoad ? new Error('load-failed') : null, loadGate); window.options = options; windows.push(window); return window }, rendererEntry: 'http://renderer.test/index.html', preloadPath: '/preload.mjs', capabilities, viewStateStore: store,
    onRepair,
    prepare: async (scope) => ({ context: { runtimeScopeId: scope, runtimeName: scope === 'workspace:a' ? 'Alpha' : 'Beta', ownerLabel: '工作台', scopeAvailable: true }, authority: { runtimeScopeId: scope, routeGeneration: 2, developmentGeneration: 3 }, action: 'open' }),
    activate: async (preparation) => { calls.push('activate'); return { runtimeScopeId: preparation.authority.runtimeScopeId, projectApp: preparation.authority.runtimeScopeId.startsWith('project:'), routeGeneration: 2, developmentGeneration: activateGeneration, phase: 'live', activeRunCount: 0, activeAgentLeaseCount: 0, waitingPromptCount: 0, hasChanges: false, canSubmit: true, canReopen: false, canEnd: true, exitRequested: false, autoSaveAttempted: false } },
    requestExit: (authority) => calls.push(`exit:${authority.runtimeScopeId}:${authority.developmentGeneration}`), onCapabilityRegistered: (capability) => calls.push(`presence:${capability.webContentsId}:${capability.developmentGeneration}`), onWindowState: () => {}, onWindowCleanup: (id) => { calls.push(`cleanup:${id}`); capabilities.unregister(id) },
    ...overrides,
  })
  return { manager, windows, calls, caps }
}

test('WB-04 simultaneous open and repair use one window and send the brief only to the active capability', async () => {
  const sent = []
  const h = harness({ onRepair: (id, authority, brief) => sent.push({ id, authority, brief }) })
  const brief = { id: 'case-1', kind: 'open', problem: 'timeout', attempt: 'start', restarted: false }
  const [first, repair] = await Promise.all([h.manager.open('workspace:a'), h.manager.open('workspace:a', brief)])
  assert.equal(first.window, repair.window)
  assert.equal(h.windows.length, 1)
  assert.equal(h.calls.filter(value => value === 'activate').length, 1)
  assert.deepEqual(sent, [{
    id: first.window.webContents.id, authority: { runtimeScopeId: 'workspace:a', routeGeneration: 2, developmentGeneration: 4 }, brief,
  }])
  const other = await h.manager.open('workspace:b')
  assert.equal(other.context.repair, undefined)
  assert.equal(h.manager.contextFor(other.window.webContents.id).repair, undefined)
  assert.doesNotMatch(first.window.url, /case-1|timeout/)
})

test('same scope focuses one window while different scopes stay independent', async () => {
  const h = harness(); const first = await h.manager.open('workspace:a'); const duplicate = await h.manager.open('workspace:a'); const other = await h.manager.open('workspace:b')
  assert.equal(first.window, duplicate.window); assert.notEqual(first.window, other.window); assert.equal(h.windows.length, 2)
  assert.equal(first.window.options.webPreferences.additionalArguments[0], '--agentos-window-kind=runtime-development')
  assert.match(first.window.options.title, /Alpha.*工作台.*Runtime 开发/)
  assert.equal(new URL(first.window.url).searchParams.get('runtimeScopeId'), 'workspace:a')
  assert.equal(h.caps.get(first.window.webContents.id).developmentGeneration, 4, 'capability is refreshed after activation/reenter')
})

test('UX-14 settings return focuses the exact editor without reloading, reviving a finished session or selecting another workspace', async () => {
  const selections = []
  const a = { runtimeScopeId: 'workspace:a', routeGeneration: 2, developmentGeneration: 4 }
  let snapshot = { ...a, phase: 'live', activeRunCount: 0, waitingPromptCount: 0 }
  const h = harness({ overrides: {
    snapshot: () => snapshot,
    onSelectThread: (id, authority, threadId) => selections.push({ id, authority, threadId }),
  } })
  const first = await h.manager.open(a.runtimeScopeId)
  const other = await h.manager.open('workspace:b')
  const source = { webContentsId: first.window.webContents.id, selectedThreadId: 'a-2' }
  const calls = [...h.calls]
  assert.equal(await h.manager.resume(a, source), 'focused')
  assert.equal(first.window.focuses, 1)
  assert.equal(other.window.focuses, undefined)
  assert.deepEqual(selections, [{ id: source.webContentsId, authority: a, threadId: 'a-2' }])
  assert.deepEqual(h.calls, calls)
  assert.equal(await h.manager.resume(a, { ...source, webContentsId: 55 }), 'stale')
  assert.equal(await h.manager.resume({ ...a, routeGeneration: 90 }, source), 'stale')
  assert.equal(first.window.focuses, 1)
  await h.manager.close(a.runtimeScopeId)
  snapshot = { ...snapshot, phase: 'exit_requested' }
  assert.equal(await h.manager.resume(a, source), 'finishing')
  snapshot = { ...snapshot, phase: 'closed' }
  assert.equal(await h.manager.resume(a, source), 'ended')
  assert.equal(h.windows.length, 2)
})

test('UX-14 closing with a running task restores one view for the saved selection, never re-entering or duplicating the task', async () => {
  const a = { runtimeScopeId: 'workspace:a', routeGeneration: 2, developmentGeneration: 4 }
  let snapshot = { ...a, phase: 'live', activeRunCount: 1, waitingPromptCount: 0 }
  let resumed = 0
  const h = harness({ overrides: {
    snapshot: () => snapshot,
    requestExit: () => { snapshot = { ...snapshot, phase: 'exit_requested' } },
    prepare: async () => ({ context: { runtimeScopeId: a.runtimeScopeId, runtimeName: 'Alpha', ownerLabel: '工作台', scopeAvailable: true }, authority: a, action: 'reenter' }),
    resumeActiveWindow: () => { resumed++; snapshot = { ...snapshot, phase: 'live' }; return snapshot },
  } })
  const first = await h.manager.open(a.runtimeScopeId)
  const source = { webContentsId: first.window.webContents.id, selectedThreadId: 'a-2' }
  const patches = []
  const originalSave = h.manager.options.viewStateStore.save
  h.manager.options.viewStateStore.save = (scope, input) => { patches.push(input.patch); return originalSave(scope, input) }
  first.window.emit('close', { preventDefault() {} })
  const results = await Promise.all([h.manager.resume(a, source), h.manager.resume(a, source)])
  assert.equal(results[0], 'focused')
  assert.equal(h.calls.filter(item => item === 'activate').length, 1)
  assert.equal(resumed, 1)
  assert.equal(h.windows.length, 2)
  assert.equal(first.window.destroyed, true)
  assert.equal(h.windows[1].focuses, 1)
  assert.deepEqual(patches.filter(patch => 'selectedThreadId' in patch), [{ selectedThreadId: 'a-2' }])
})

test('UX-14 a completed task or a newer settings request during load cannot steal focus or revive the old task', async () => {
  for (const reason of ['ended', 'stale']) {
    const authority = { runtimeScopeId: 'workspace:a', routeGeneration: 2, developmentGeneration: 4 }
    let snapshot = { ...authority, phase: 'exit_requested', activeRunCount: 1, waitingPromptCount: 0 }
    let valid = true
    let done
    const loadGate = new Promise(resolve => { done = resolve })
    const h = harness({ loadGate, overrides: {
      snapshot: () => snapshot,
      prepare: async () => ({ context: { runtimeScopeId: authority.runtimeScopeId, runtimeName: 'Alpha', ownerLabel: '工作台', scopeAvailable: true }, authority, action: 'reenter' }),
      resumeActiveWindow: () => { throw new Error('must not restore stale work') },
    } })
    const result = h.manager.resume(authority, { webContentsId: 1 }, () => valid)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(h.windows[0].options.show, false)
    if (reason === 'ended') snapshot = { ...snapshot, phase: 'closed', activeRunCount: 0 }
    else valid = false
    done()
    assert.equal(await result, reason)
    assert.equal(h.windows[0].destroyed, true)
    assert.equal(h.windows[0].focuses, undefined)
    assert.equal(h.windows[0].shows, undefined)
    assert.equal(h.caps.size, 0)
    assert.equal(h.calls.includes('activate'), false)
    assert.equal(h.calls.some(value => value.startsWith('exit:')), false)
  }
})

test('native close synchronously requests one exit, then flushes, destroys and cleanup never emits another exit', async () => {
  const h = harness(); const { window } = await h.manager.open('workspace:a'); let prevented = 0
  window.emit('close', { preventDefault: () => { prevented += 1 } }); window.emit('close', { preventDefault: () => { prevented += 1 } })
  assert.equal(h.calls.filter((value) => value.startsWith('exit:')).length, 1); assert.equal(h.calls.findIndex((value) => value.startsWith('exit:')) < h.calls.findIndex((value) => value.startsWith('save:')), true)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(window.destroyed, true); assert.equal(h.calls.filter((value) => value.startsWith('cleanup:')).length, 1); assert.equal(prevented, 2)
})

test('load failure releases capability, presence/window reference and never creates an exit intent', async () => {
  const h = harness({ failLoad: true }); await assert.rejects(() => h.manager.open('workspace:a'), /load-failed/)
  assert.equal(h.manager.get('workspace:a'), undefined); assert.equal(h.caps.size, 0); assert.equal(h.calls.some((value) => value.startsWith('exit:')), false); assert.equal(h.calls.filter((value) => value.startsWith('cleanup:')).length, 1)
})

test('cleanup releases capability when native window is already destroyed', async () => {
  const h = harness(); const { window } = await h.manager.open('workspace:a')
  const webContents = window.webContents
  Object.defineProperty(window, 'webContents', { get() { if (window.destroyed) throw new TypeError('Object has been destroyed'); return webContents } })
  assert.doesNotThrow(() => window.destroy())
  assert.equal(h.manager.get('workspace:a'), undefined)
  assert.equal(h.caps.size, 0)
  assert.equal(h.calls.filter((value) => value === 'cleanup:10').length, 1)
})

test('AC-PAPP-002 renderer close without a cancellable native event must end its editor exactly once', async () => {
  for (const webFirst of [true, false]) {
    const h = harness()
    const { window } = await h.manager.open('project:course')
    if (webFirst) window.webListeners.get('destroyed')()
    window.destroy()
    assert.deepEqual(h.calls.filter(c => c.startsWith('exit:')), ['exit:project:course:4'])
    assert.equal(h.calls.filter(c => c.startsWith('cleanup:')).length, 1)
  }
  const disposed = harness()
  await disposed.manager.open('project:course')
  disposed.manager.dispose()
  assert.equal(disposed.calls.some(c => c.startsWith('exit:')), false)
})

test('UX-01 closing a project creation window without a native close still sends just one exit', async () => {
  const h = harness({ overrides: {
    activate: async ({ authority }) => ({ ...authority, phase: 'live', canSubmit: true }),
  } })
  const { window } = await h.manager.open('project:tea')
  window.webListeners.get('destroyed')()
  window.destroy()
  assert.deepEqual(h.calls.filter(call => call.startsWith('exit:')), ['exit:project:tea:3'])
})

test('UX-01 failed view-state flush destroys only the matching creation window', async () => {
  const h = harness({ overrides: {
    viewStateStore: {
      get: async () => ({}), resolveBounds: () => ({ width: 900, height: 700 }),
      save: async () => { throw Error('disk full') }, flush: async () => {},
    },
  } })
  const { window } = await h.manager.open('project:tea')
  await h.manager.close('project:tea', window)
  assert.ok(window.isDestroyed())
  const retry = await h.manager.open('project:tea')
  assert.equal(await h.manager.close('project:tea', window), false)
  assert.ok(!retry.window.isDestroyed())
})

test('close during load fences the late activation callback by window identity and generation', async () => {
  let releaseLoad; const gate = new Promise((resolve) => { releaseLoad = resolve }); const h = harness({ loadGate: gate })
  const opening = h.manager.open('workspace:a'); await new Promise((resolve) => setImmediate(resolve)); const window = h.windows[0]
  window.emit('close', { preventDefault() {} }); releaseLoad()
  await assert.rejects(opening, /stale-before-activation/); await new Promise((resolve) => setImmediate(resolve))
  assert.equal(h.calls.includes('activate'), false); assert.equal(h.calls.filter((value) => value.startsWith('exit:')).length, 1); assert.equal(h.manager.get('workspace:a'), undefined)
})

test('AC-PAPP-002 closing the developer after a manual edit publishes without any Agent run or diff event', { timeout: 20000 }, async t => {
  const directory = await realpath(await mkdtemp(resolve(tmpdir(), 'agentos-app-manual-')))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const source = resolve(directory, 'client/App.tsx')
  await mkdir(resolve(directory, 'client'))
  await writeFile(resolve(directory, 'agentos.json'), JSON.stringify({ api: 1, id: 'course', version: '1.0.0', name: 'Title', permissions: [] }))
  await writeFile(source, 'export default function App() { return null }')
  const cache = new Map()
  const { RuntimeDevelopmentCoordinator } = load(resolve(root, 'runtime-development-coordinator.ts'), cache)
  const { RuntimeDevelopmentRuntimeBridge } = load(resolve(root, 'runtime-development-runtime-bridge.ts'), cache)
  const { RuntimeRootExecutionRegistry } = load(resolve(root, 'runtime-root-execution-registry.ts'), cache)
  const registry = new RuntimeRootExecutionRegistry()
  const scope = 'project:book'
  let now = 0
  let stop
  const published = []
  const coordinator = new RuntimeDevelopmentCoordinator({
    fingerprint: id => bridge.fingerprint(id),
    intent: async intent => {
      await bridge.handle(intent)
      if (intent.type === 'closed') stop()
    },
    now: () => now,
    setTimer: (callback, delay) => delay < 30000 ? setImmediate(() => { now += delay; callback() }) : undefined,
    clearTimer: task => clearImmediate(task),
  })
  const bridge = new RuntimeDevelopmentRuntimeBridge({
    coordinator,
    manager: { getRootExecutionRegistry: () => registry },
    resolveDefinition: () => null, resolveProspectiveRoot: async () => directory,
    isProjectApp: id => id === scope,
    publishProjectApp: async (id, current) => {
      assert.equal(id, scope)
      assert.ok(current())
      published.push(readFileSync(source, 'utf8'))
    },
  })
  const h = harness({ overrides: {
    prepare: async runtimeScopeId => ({
      context: { runtimeScopeId, runtimeName: 'Book', ownerLabel: 'Project', scopeAvailable: true },
      authority: { runtimeScopeId, routeGeneration: 2, developmentGeneration: coordinator.snapshot(scope)?.developmentGeneration ?? 1 },
    }),
    activate: prep => coordinator.snapshot(scope) ? bridge.reenter(scope) : bridge.open(prep.authority),
    requestExit: authority => coordinator.requestExit(authority),
  } })
  t.after(() => { h.manager.dispose(); bridge.dispose(); coordinator.dispose() })
  for (const mode of ['web-destroyed', 'closed', 'native-close', 'end-from-main']) {
    const { window } = await h.manager.open(scope)
    assert.equal((await h.manager.open(scope)).window, window)
    const next = 'export default function App() { return "' + mode + '" }'
    await writeFile(source, next)
    const closed = new Promise(resolve => { stop = resolve })
    if (mode === 'web-destroyed') window.webListeners.get('destroyed')()
    else if (mode === 'closed') window.destroy()
    else if (mode === 'native-close') window.emit('close', { preventDefault() {} })
    else await h.manager.close(scope)
    await closed
    assert.equal(published.at(-1), next, mode)
    assert.equal(registry.getByRoot(directory), null)
  }
  assert.equal(published.length, 4)
})

// UX-01 exercises the shared broker, actual coordinator, root registry, window
// lifetimes and durable Runtime threads. No CLI, user project or provider is used.
const creationModules = new Map()
async function creationHarness(t, overrides = {}) {
  const cache = creationModules
  const module = name => load(resolve(root, name + '.ts'), cache)
  const { RuntimeDevelopmentCoordinator } = module('runtime-development-coordinator')
  const { RuntimeDevelopmentRuntimeBridge } = module('runtime-development-runtime-bridge')
  const { RuntimeRootExecutionRegistry } = module('runtime-root-execution-registry')
  const { RuntimeDevelopmentThreadStore } = module('runtime-development-thread-store')
  const { RuntimeChatBroker } = module('runtime-chat-broker')
  const { ProjectChatBroker } = module('project-chat-broker')
  const { ChatBrokerCore } = module('chat-broker-core')
  const { openControlledRuntimeCreation } = module('runtime-creation')
  const { applyWorkspaceCommand } = module('../src/workspace-commands')
  const directory = await realpath(await mkdtemp(resolve(tmpdir(), 'agentos-create-')))
  const cwd = resolve(directory, 'tea')
  await mkdir(cwd)
  const runtimeRoot = resolve(cwd, '.agentos')
  const runtimeScopeId = 'project:tea'
  let workspace = { projects: [{ id: 'tea', name: 'Tea', path: cwd, createdAt: 1, updatedAt: 2 }], workspaceRevision: 0,
    activeProjectId: 'tea', threads: [], runtimeDefinitions: [], workspaceTabs: [], projectHomeViewModes: {},
    sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: ['tea'] } }
  const requests = [], cancellations = []
  const runner = {
    submit(payload) {
      requests.push(payload)
      if (overrides.reject && payload.runtimeRoot) throw Error('submission failed')
      return { requestId: 'request-' + requests.length }
    },
    async resetThread() {}, async cancel(id) { cancellations.push(id) },
  }
  const core = new ChatBrokerCore({ runner })
  const project = new ProjectChatBroker({ core, runner, store: {
    read: () => workspace, save: async next => (workspace = next),
  } })
  const store = new RuntimeDevelopmentThreadStore(directory)
  const registry = new RuntimeRootExecutionRegistry()
  const coordinator = new RuntimeDevelopmentCoordinator({
    fingerprint: id => bridge.fingerprint(id), intent: intent => bridge.handle(intent),
  })
  let routeGeneration = 2
  const scope = () => ({
    runtimeScopeId, runtimeOwner: { kind: 'project', projectId: 'tea' }, cwd, runtimeRoot, available: true,
    routeGeneration, developmentGeneration: coordinator.snapshot(runtimeScopeId)?.developmentGeneration ?? 1,
  })
  const broker = new RuntimeChatBroker({
    core, store, resolveScope: scope, developmentCoordinator: coordinator, permissionMode: () => overrides.permission ?? 'auto',
  })
  const bridge = new RuntimeDevelopmentRuntimeBridge({
    coordinator, manager: { getRootExecutionRegistry: () => registry }, runtimeBroker: broker,
    resolveDefinition: () => null, resolveProspectiveRoot: async () => runtimeRoot,
  })
  const h = harness({ failLoad: overrides.failLoad, overrides: {
    prepare: async () => ({
      context: { runtimeScopeId, runtimeName: 'Tea', ownerLabel: 'Project', scopeAvailable: true },
      authority: { runtimeScopeId, routeGeneration, developmentGeneration: scope().developmentGeneration },
    }),
    activate: async ({ authority }) => {
      const snapshot = coordinator.snapshot(runtimeScopeId)
        ? await bridge.reenter(runtimeScopeId) : await bridge.open(authority)
      if (overrides.closeDuringActivation) h.windows.at(-1).destroy()
      if (overrides.onActivate) await overrides.onActivate({ coordinator, authority, project })
      return snapshot
    },
    requestExit: authority => coordinator.requestExit(authority),
  } })
  t.after(async () => {
    h.manager.dispose(); broker.dispose(); coordinator.dispose(); bridge.dispose()
    await rm(directory, { recursive: true, force: true })
  })
  const pick = { backendId: 'codex', providerId: 'codex', anthropicModel: 'fixture' }
  const create = () => openControlledRuntimeCreation({
    scope: scope(), copy: { createWithAgent: 'Create', createPrompt: 'Create a page' },
    store, broker, manager: h.manager, coordinator, bridge,
    permission: () => overrides.permission ?? 'auto',
    model: () => overrides.noModel ? undefined : pick,
    prepare: async () => overrides.prepareIssue, preflight: () => overrides.preflightIssue,
    current: () => true, conflict: () => undefined,
    busyThreadId: () => project.busyThreadId('tea'),
  })
  const rename = name => {
    if (coordinator.hasActiveSession(runtimeScopeId) || project.projectBusy('tea')) return false
    const result = applyWorkspaceCommand(workspace, { type: 'project.configure', projectId: 'tea', name, paths: [cwd] },
      { now: 3, preparedSpace: { folders: [{ id: 'tea', path: cwd }] } })
    assert.equal(result.ok, true)
    workspace = result.state
    coordinator.invalidateRoute(runtimeScopeId, ++routeGeneration)
    return workspace.projects[0].name === name
  }
  return { ...h, registry, coordinator, broker, project, store, requests, cancellations, create, rename, runtimeScopeId, runtimeRoot, pick }
}

test('UX-01 preflight keeps the project editable and allocates nothing without a model or write permission', async t => {
  const options = { noModel: true }
  const h = await creationHarness(t, options)
  assert.equal((await h.create()).error.code, 'runtime-creation-model-unavailable')
  assert.equal(h.rename('Tea A'), true)
  options.noModel = false
  options.permission = 'plan'
  assert.equal((await h.create()).error.code, 'runtime-creation-read-only')
  options.permission = 'auto'
  options.prepareIssue = 'unavailable'
  assert.equal((await h.create()).error.code, 'runtime-creation-model-unavailable')
  assert.equal(h.rename('Tea B'), true)
  assert.equal(h.registry.leases().length, 0)
  assert.equal(h.windows.length, 0)
  assert.equal(h.store.read().runtimeDevelopmentThreads.length, 0)
  assert.equal(h.requests.length, 0)
})

test('UX-01 rejected submission immediately releases only its owner, then double retry starts one real broker run', async t => {
  const options = { reject: true }
  const h = await creationHarness(t, options)
  assert.equal((await h.create()).error.code, 'runtime-creation-rejected')
  assert.ok(h.windows[0].isDestroyed())
  assert.equal(h.registry.leases().length, 0)
  assert.equal(h.rename('Tea changed'), true)
  assert.equal(h.coordinator.snapshot(h.runtimeScopeId).phase, 'closed')
  assert.deepEqual(h.store.read().runtimeDevelopmentThreads[0].chatState.items, [])
  assert.equal((await h.create()).error.code, 'runtime-creation-rejected')
  assert.equal(h.rename('Tea again'), true)
  assert.equal(h.registry.leases().length, 0)
  options.reject = false
  const [a, b] = await Promise.all([h.create(), h.create()])
  assert.equal(a.ok, true)
  assert.deepEqual(a, b)
  assert.equal(h.requests.length, 3)
  assert.equal(h.windows.length, 3)
  assert.deepEqual(h.requests.at(-1).modelPick, h.pick)
  assert.equal(h.store.read().runtimeDevelopmentThreads.length, 1)
  assert.equal(h.store.read().runtimeDevelopmentThreads[0].chatState.items.length, 1)
  assert.equal(h.rename('must stay locked'), false)
  const active = h.coordinator.snapshot(h.runtimeScopeId)
  assert.equal(active.activeRunCount, 1)
  assert.equal(h.coordinator.discardUnsubmittedCreation(active), false)
  assert.equal((await h.create()).ok, true)
  assert.equal(h.requests.length, 3)
  assert.equal(h.windows.at(-1).focuses, 1)
  assert.deepEqual(h.cancellations, [])
})

function oldRuntimeThread(id, messages, overrides = {}) {
  return {
    id, purpose: 'runtime-development', runtimeScopeId: 'project:tea', runtimeOwner: { kind: 'project', projectId: 'tea' },
    title: '让 AI 创建', createdAt: 1, updatedAt: 2, creationSource: { kind: 'user' },
    chatState: { model: 'Claude Agent', items: messages.map((content, index) => ({
      type: 'message', id: id + '-' + index, role: 'user', status: 'done', createdAt: 2 + index, content,
    })) },
    ...overrides,
  }
}

// 固定升级前的记录。后续更新语言包时仍需识别已保存的首条消息。
const oldCreatePrompt = {
  zh: "请读取并分析当前项目文件夹中的已有内容和数据，在 .agentos 目录内使用 Next.js、React 和 TypeScript 构建一个基于这些真实内容的数据可视化工作台。必须在 next.config 中配置 output: 'export' 静态导出，在 .agentos 内执行 npm install 安装依赖，再执行 npm run build，并验证 out/index.html 已生成且可直接打开；不要使用或创建 Python、Flask、Streamlit 等方案来实现 Runtime。",
  en: "Read and analyze the existing content and data in the current project folder, then build a data-visualization workbench from that real project content inside .agentos using Next.js, React, and TypeScript. Configure a static export with output: 'export' in next.config, run npm install inside .agentos, then run npm run build and verify that out/index.html exists and opens directly. Do not use or create Python, Flask, Streamlit, or another Python-based Runtime implementation.",
}

test('UX-01 upgrade reopens the accepted legacy creation prompt in either language without sending again', async t => {
  for (const locale of ['zh', 'en']) {
    const h = await creationHarness(t, locale === 'en' ? { noModel: true, permission: 'plan' } : {})
    const legacy = oldRuntimeThread('legacy', [oldCreatePrompt[locale]], { title: locale === 'zh' ? '让 AI 创建' : 'Ask AI to create' })
    const pending = oldRuntimeThread('pending', [], { updatedAt: 5, creationSource: { kind: 'app-command' } })
    const ordinary = oldRuntimeThread('later', ['A separate conversation'], { updatedAt: 8 })
    await h.store.save({ runtimeDevelopmentThreads: locale === 'zh' ? [legacy] : [legacy, pending, ordinary] })
    const before = h.store.read()
    const selections = []
    h.manager.saveViewState = async (scope, { patch }) => selections.push([scope, patch.selectedThreadId])
    const [a, b] = await Promise.all([h.create(), h.create()])
    assert.equal(a.ok, true)
    assert.deepEqual(b, a)
    assert.equal(h.requests.length, 0)
    assert.equal(h.windows.length, 1)
    assert.deepEqual(selections, [[h.runtimeScopeId, 'legacy']])
    assert.deepEqual(h.store.read(), before)
  }
})

test('UX-01 a title, partial or later quote, archived chat or different runtime does not capture a new creation', async t => {
  const h = await creationHarness(t)
  const prompt = oldCreatePrompt.zh
  const other = oldRuntimeThread('other', [prompt], { runtimeScopeId: 'project:mint', runtimeOwner: { kind: 'project', projectId: 'mint' } })
  const attached = oldRuntimeThread('attached', [prompt])
  attached.chatState.items[0].attachments = [{ id: 'file', name: 'a.md', kind: 'text', mimeType: 'text/plain', size: 1 }]
  const existing = [other, attached, oldRuntimeThread('empty', []), oldRuntimeThread('partial', [prompt + ' extra']),
    oldRuntimeThread('later', ['First question', prompt]), oldRuntimeThread('archived', [prompt], { archivedAt: 5 }),
    oldRuntimeThread('app', [prompt], { projectAppId: 'existing' }), oldRuntimeThread('definition', [prompt], { runtimeDefinitionId: 'prior' })]
  await h.store.save({ runtimeDevelopmentThreads: existing })
  assert.equal((await h.create()).ok, true)
  assert.equal(h.requests.length, 1)
  const rows = h.store.read().runtimeDevelopmentThreads
  assert.equal(rows.length, existing.length + 1)
  assert.equal(rows.find(row => row.id === h.requests[0].threadId).creationSource.kind, 'app-command')
})

test('UX-01 closing in activation or failing to load does not retain a hidden session', async t => {
  for (const options of [{ closeDuringActivation: true }, { failLoad: true }]) {
    const h = await creationHarness(t, options)
    assert.equal((await h.create()).error.code, options.failLoad ? 'runtime-live-preview-unavailable' : 'runtime-creation-cancelled')
    assert.equal(h.rename('Tea unblocked'), true)
    assert.equal(h.registry.leases().length, 0)
    assert.equal(h.requests.length, 0)
  }
})

test('UX-01 an independent project task stays protected when started before controlled submission', async t => {
  let taskId
  const h = await creationHarness(t, { onActivate: async ({ project }) => {
    const thread = await project.createThread({ projectId: 'tea', title: 'Ongoing work', source: 'user' })
    taskId = thread.value.threadId
    assert.ok((await project.submitRun({ projectId: 'tea', threadId: taskId, text: 'Ongoing work' })).ok)
  } })
  const result = await h.create()
  assert.equal(result.error.code, 'runtime-creation-project-busy')
  assert.equal(result.error.threadId, taskId)
  assert.equal(h.project.projectBusy('tea'), true)
  assert.equal(h.coordinator.hasActiveSession(h.runtimeScopeId), false)
  assert.equal(h.registry.leases().length, 0)
  assert.equal(h.rename('must remain blocked'), false)
  assert.equal((await h.create()).error.threadId, taskId)
  assert.equal(h.windows.length, 1)
  assert.equal(h.requests.length, 1)
  assert.deepEqual(h.cancellations, [])
})
