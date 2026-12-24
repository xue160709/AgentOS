import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url); const ts = require('typescript'); const root = dirname(fileURLToPath(import.meta.url))
function load(file, cache = new Map()) { const target = resolve(file); if (cache.has(target)) return cache.get(target).exports; const module = { exports: {} }; cache.set(target, module); const out = ts.transpileModule(readFileSync(target, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }, fileName: target }).outputText; Function('exports', 'module', 'require', out)(module.exports, module, (specifier) => specifier.startsWith('.') && existsSync(resolve(dirname(target), `${specifier}.ts`)) ? load(resolve(dirname(target), `${specifier}.ts`), cache) : require(specifier)); return module.exports }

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
