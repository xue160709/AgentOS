import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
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

const staticDeclaration = { mode: 'static', buildCommand: 'npm run build', outputRoot: 'dist', entryFile: 'index.html' }
const definition = { id: 'runtime', rootPath: '/runtime', canonicalRoot: '/runtime', trustStatus: 'trusted', owner: { kind: 'workspace' }, mode: 'static', agentos: staticDeclaration, servePlan: { kind: 'artifact', declaration: staticDeclaration, source: 'declaration' } }
const authority = { runtimeScopeId: 'workspace:runtime', routeGeneration: 2, developmentGeneration: 3 }

function harness({ inspected, buildSnapshot, canCommit = true, startError, buildError, definitionValue = definition, resolveProspectiveRoot, currentSnapshot, projectAppOptions } = {}) {
  const { RuntimeDevelopmentRuntimeBridge } = load(resolve(testDir, './runtime-development-runtime-bridge.ts'))
  const { RuntimeRootExecutionRegistry } = load(resolve(testDir, './runtime-root-execution-registry.ts'))
  const rootExecutionRegistry = new RuntimeRootExecutionRegistry()
  const registeredDefinitions = new Map(definitionValue ? [[definitionValue.id, definitionValue]] : [])
  const calls = []; const completions = []
  const coordinator = {
    open: (input) => { calls.push(['open', input]); return { ...input, phase: 'opening' } },
    ready: (input) => { calls.push(['ready', input]); return true },
    failOpening: (input, code, message) => { calls.push(['fail-opening', input, code, message]); return true },
    snapshot: () => ({ ...authority, runtimeDefinitionId: 'runtime', phase: 'saving' }),
    canCommit: (fence) => { calls.push(['can-commit', fence]); return canCommit },
    completeSave: (fence, result) => { completions.push([fence, result]); return true },
    reenter: () => null,
  }
  const manager = {
    register: (value) => { registeredDefinitions.set(value.id, value); calls.push(['register', value]) },
    start: async (id, consumer, options) => { calls.push(['start', id, consumer, options]); if (startError) throw startError; return { status: 'running', mode: 'development' } },
    release: async (id, consumer) => { calls.push(['release', id, consumer]); return null },
    build: async (id, consumer, options) => { calls.push(['build', id, consumer]); if (buildError) throw buildError; calls.push(['guard-result', await options.beforeCommit()]); return buildSnapshot ?? { status: 'ready', mode: 'static', buildStatus: 'ready' } },
    cancelBuild: async (id) => { calls.push(['cancel', id]); return null },
    get: (id) => { calls.push(['get', id]); return currentSnapshot ?? null },
    restart: async (id) => { calls.push(['restart', id]); return { status: 'running', mode: 'development' } },
    acquireDevelopmentLease: async (id) => {
      calls.push(['acquire-lease', id]); const value = registeredDefinitions.get(id)
      if (!value) throw new Error('missing-definition')
      const acquired = await rootExecutionRegistry.acquire({ canonicalRoot: value.canonicalRoot ?? value.rootPath, runtimeDefinitionId: id, runtimeScopeId: value.owner.kind === 'project' ? `project:${value.owner.projectId}` : `workspace:${id}`, kind: 'development', generation: 1 })
      if (!acquired.ok) throw Object.assign(new Error(acquired.error.code), acquired.error)
      return acquired.lease
    },
    releaseDevelopmentLease: async (id, lease) => { calls.push(['release-lease', id]); if (lease) await rootExecutionRegistry.release(lease) },
    getRootExecutionRegistry: () => rootExecutionRegistry,
  }
  const bridge = new RuntimeDevelopmentRuntimeBridge({ coordinator, manager, resolveDefinition: () => definitionValue, resolveProspectiveRoot, inspect: async () => inspected ?? { ok: true, rootPath: '/runtime', canonicalRoot: '/runtime', name: 'runtime', hasLockfile: false, nodeModulesPresent: true, hasDevScript: false, mode: 'static', agentos: staticDeclaration, servePlan: { kind: 'artifact', declaration: staticDeclaration, source: 'declaration' } }, fingerprint: async () => 'entry', ...projectAppOptions })
  return { bridge, calls, completions, rootExecutionRegistry, manager }
}

async function captureBridgeLogs(run) {
  const logs = []
  const originalLog = console.log; const originalError = console.error
  console.log = (...args) => logs.push(args)
  console.error = (...args) => logs.push(args)
  try { await run() } finally { console.log = originalLog; console.error = originalError }
  return logs
}

test('static-only open acquires a development root lease without spawning or guessing a command', async () => {
  const h = harness()
  const snapshot = await h.bridge.open(authority)
  assert.equal(snapshot.phase, 'saving')
  assert.deepEqual(h.calls.map((call) => call[0]), ['open', 'register', 'acquire-lease', 'ready'])
  assert.equal(h.calls.find((call) => call[0] === 'register')[1].agentos.buildCommand, 'npm run build')
})

test('live-capable static open runs only the declared dev service under a session consumer', async () => {
  const h = harness({ inspected: { ok: true, rootPath: '/runtime', canonicalRoot: '/runtime', name: 'runtime', hasLockfile: false, nodeModulesPresent: true, hasDevScript: true, mode: 'static', agentos: staticDeclaration, servePlan: { kind: 'artifact', declaration: staticDeclaration, source: 'declaration' } } })
  await h.bridge.open(authority)
  const registered = h.calls.find((call) => call[0] === 'register')[1]
  assert.equal(registered.mode, 'development'); assert.equal(registered.agentos, undefined)
  assert.match(h.calls.find((call) => call[0] === 'start')[2], /^runtime-development:workspace:runtime:2:3$/)
})

test('save revalidates the full coordinator fence immediately before atomic commit', async () => {
  const h = harness()
  const fence = { ...authority, operationId: 'save-1', type: 'save' }
  await h.bridge.handle(fence)
  assert.deepEqual(h.calls.filter((call) => call[0] === 'guard-result'), [['guard-result', true]])
  assert.deepEqual(h.completions, [[fence, 'saved']])
})

test('stale save guard cannot publish or close a newer generation', async () => {
  const h = harness({ canCommit: false })
  const fence = { ...authority, operationId: 'old-save', type: 'save' }
  await h.bridge.handle(fence)
  assert.equal(h.calls.some((call) => call[0] === 'build'), false)
  assert.deepEqual(h.completions, [])
})

test('build failure reports preview_update_failed input while preserving manager-owned last-good', async () => {
  const h = harness({ buildSnapshot: { status: 'build_failed', mode: 'static', buildStatus: 'build_failed', artifactId: 'last-good' } })
  const fence = { ...authority, operationId: 'save-1', type: 'save' }
  await h.bridge.handle(fence)
  assert.deepEqual(h.completions, [[fence, 'build-failed']])
})

test('duplicate close releases a static-only root lease once', async () => {
  const h = harness(); await h.bridge.open(authority)
  const closed = { ...authority, operationId: 'close-1', type: 'closed', retainRuntimeService: false }
  await h.bridge.handle(closed); await h.bridge.handle(closed)
  assert.equal(h.calls.filter((call) => call[0] === 'release-lease').length, 1)
})

test('development-only close releases only the session consumer so a Tab consumer may remain', async () => {
  const h = harness({ inspected: { ok: true, rootPath: '/runtime', canonicalRoot: '/runtime', name: 'runtime', hasLockfile: false, nodeModulesPresent: true, hasDevScript: true, mode: 'development', servePlan: { kind: 'development', reason: 'no-build-script' } } })
  await h.bridge.open(authority)
  await h.bridge.handle({ ...authority, operationId: 'close-retain', type: 'closed', retainRuntimeService: true })
  const consumer = 'runtime-development:workspace:runtime:2:3'
  assert.deepEqual(h.calls.filter((call) => call[0] === 'release'), [['release', 'runtime', consumer]])
  assert.equal(h.calls.some((call) => call[0] === 'release-lease'), false)
})

test('uninitialized Project holds a canonical prospective lease before the session becomes live and releases it once', async () => {
  const projectAuthority = { runtimeScopeId: 'project:project-a', routeGeneration: 7, developmentGeneration: 1 }
  const h = harness({ definitionValue: null, resolveProspectiveRoot: async () => '/canonical/project/.agentos', inspected: { ok: true, rootPath: '/canonical/project/.agentos', canonicalRoot: '/canonical/project/.agentos', name: 'project', hasLockfile: false, nodeModulesPresent: true, hasDevScript: false, mode: 'static', agentos: staticDeclaration, servePlan: { kind: 'artifact', declaration: staticDeclaration, source: 'declaration' } } })
  const snapshot = await h.bridge.open(projectAuthority)
  const lease = h.rootExecutionRegistry.getByRoot('/canonical/project/.agentos')
  assert.equal(lease.runtimeScopeId, projectAuthority.runtimeScopeId)
  assert.equal(lease.runtimeDefinitionId, 'prospective:project:project-a')
  assert.deepEqual(h.calls.map((call) => call[0]), ['open', 'ready'])
  assert.equal(snapshot.phase, 'saving')

  const closed = { ...projectAuthority, operationId: 'close-project', type: 'closed', retainRuntimeService: false }
  await h.bridge.handle(closed); await h.bridge.handle(closed)
  assert.equal(h.rootExecutionRegistry.getByRoot('/canonical/project/.agentos'), null)
})

test('controlled-creation abort and quit cleanup are idempotent, while an old authority cannot release the renewed holder', async () => {
  const first = { runtimeScopeId: 'project:project-a', routeGeneration: 7, developmentGeneration: 1 }
  const renewed = { ...first, developmentGeneration: 2 }
  const h = harness({ definitionValue: null, resolveProspectiveRoot: async () => '/canonical/project/.agentos' })
  await h.bridge.acquireProspective(first)
  await h.bridge.acquireProspective(renewed)
  await h.bridge.abort(first)
  assert.equal(h.rootExecutionRegistry.getByRoot('/canonical/project/.agentos').runtimeScopeId, renewed.runtimeScopeId)
  await h.bridge.releaseProspectiveLeases(); await h.bridge.releaseProspectiveLeases()
  assert.equal(h.rootExecutionRegistry.getByRoot('/canonical/project/.agentos'), null)
})

async function reserveCreationRetry(resolveProspectiveRoot) {
  const { RuntimeDevelopmentCoordinator } = load(resolve(testDir, 'runtime-development-coordinator.ts'))
  const coordinator = new RuntimeDevelopmentCoordinator({ fingerprint: async () => 'entry' })
  const h = harness({ definitionValue: null, resolveProspectiveRoot, projectAppOptions: { coordinator } })
  const first = { runtimeScopeId: 'project:retry', routeGeneration: 2, developmentGeneration: 1 }
  coordinator.open({ ...first, entryFingerprint: 'entry', saveCapability: 'unavailable' })
  coordinator.ready(first)
  assert.ok(coordinator.discardUnsubmittedCreation(first))
  await h.bridge.acquireProspective(first)
  return { ...h, coordinator, first }
}

test('UX-01 a missing root during window reentry releases the retry reservation and allows another attempt', async () => {
  let missing = false
  const h = await reserveCreationRetry(async () => {
    if (missing) throw new Error('ENOENT')
    return '/canonical/retry/.agentos'
  })
  const scope = h.first.runtimeScopeId
  missing = true
  await assert.rejects(h.bridge.reenter(scope), /ENOENT/)
  // The window never activated, so the caller only knows the original generation.
  await h.bridge.abort(h.first)
  assert.equal(h.coordinator.hasActiveSession(scope), false)
  assert.deepEqual(h.rootExecutionRegistry.leases(), [])
  assert.equal(h.bridge.hasProspectiveLease(scope), false)
  missing = false
  await h.bridge.acquireProspective(h.coordinator.snapshot(scope))
  const reopened = await h.bridge.reenter(scope)
  assert.equal(reopened.canSubmit, true)
  assert.equal(h.rootExecutionRegistry.leases().length, 1)
})

test('UX-01 a delayed root lookup failure cannot release a replacement reservation', async () => {
  let rejectLookup
  let lookups = 0
  const h = await reserveCreationRetry(async () => {
    if (++lookups === 2) return new Promise((_, reject) => { rejectLookup = reject })
    return '/canonical/retry/.agentos'
  })
  const scope = h.first.runtimeScopeId
  const pending = h.bridge.reenter(scope)
  const replacement = await h.bridge.acquireProspective(h.coordinator.snapshot(scope))
  rejectLookup(new Error('ENOENT'))
  await assert.rejects(pending, /ENOENT/)
  assert.ok(h.bridge.hasProspectiveLease(scope))
  assert.deepEqual(h.rootExecutionRegistry.leases(), [replacement])
})

test('Workspace-first conflict rejects prospective Project open before coordinator/session or process work', async () => {
  const h = harness({ definitionValue: null, resolveProspectiveRoot: async () => '/canonical/shared/.agentos' })
  const workspace = await h.rootExecutionRegistry.acquire({ canonicalRoot: '/canonical/shared/.agentos', runtimeDefinitionId: 'workspace-runtime', runtimeScopeId: 'workspace:workspace-runtime', kind: 'development', generation: 1 })
  assert.equal(workspace.ok, true)
  await assert.rejects(
    () => h.bridge.open({ runtimeScopeId: 'project:project-a', routeGeneration: 1, developmentGeneration: 1 }),
    (error) => error.code === 'runtime-development-conflict' && error.conflictingLease.leaseId === workspace.lease.leaseId,
  )
  assert.equal(h.calls.some((call) => call[0] === 'open'), false)
  assert.equal(h.rootExecutionRegistry.leases().length, 1)
})

test('Project-first prospective lease makes Workspace activation return conflict without spawning', async () => {
  const h = harness()
  const project = await h.rootExecutionRegistry.acquire({ canonicalRoot: '/runtime', runtimeDefinitionId: 'prospective:project:project-a', runtimeScopeId: 'project:project-a', kind: 'development', generation: 1 })
  assert.equal(project.ok, true)
  await assert.rejects(
    () => h.bridge.open(authority),
    (error) => error.code === 'runtime-development-conflict' && error.conflictingLease.leaseId === project.lease.leaseId,
  )
  assert.equal(h.calls.some((call) => call[0] === 'start'), false)
  assert.equal(h.rootExecutionRegistry.getByRoot('/runtime').leaseId, project.lease.leaseId)
})

test('Definition binding atomically replaces the prospective token and lets the manager adopt the new lease', async () => {
  const projectAuthority = { runtimeScopeId: 'project:project-a', routeGeneration: 4, developmentGeneration: 1 }
  const h = harness({ definitionValue: null, resolveProspectiveRoot: async () => '/canonical/project/.agentos', inspected: { ok: true, rootPath: '/canonical/project/.agentos', canonicalRoot: '/canonical/project/.agentos', name: 'project', hasLockfile: false, nodeModulesPresent: true, hasDevScript: false, mode: 'static', agentos: staticDeclaration, servePlan: { kind: 'artifact', declaration: staticDeclaration, source: 'declaration' } } })
  await h.bridge.open(projectAuthority)
  const prospective = h.rootExecutionRegistry.getByRoot('/canonical/project/.agentos')
  const projectDefinition = { ...definition, id: 'project-definition', rootPath: '/canonical/project/.agentos', canonicalRoot: '/canonical/project/.agentos', owner: { kind: 'project', projectId: 'project-a' } }
  const bound = await h.bridge.bindDefinition(projectAuthority.runtimeScopeId, projectDefinition)
  assert.equal(bound.runtimeDefinitionId, projectDefinition.id)
  assert.notEqual(bound.leaseId, prospective.leaseId)
  assert.equal(h.bridge.isDefinitionBound(projectAuthority.runtimeScopeId, projectDefinition.id), true)
  assert.equal((await h.rootExecutionRegistry.release(prospective)).released, false, 'old token must not release the rebound lease')
  assert.equal(h.rootExecutionRegistry.getByRoot('/canonical/project/.agentos').leaseId, bound.leaseId)
  assert.deepEqual(h.calls.filter((call) => call[0] === 'acquire-lease'), [['acquire-lease', projectDefinition.id]])
})

test('prospective Project root canonicalizes a symlinked parent realpath before appending .agentos', async (t) => {
  const { canonicalizeProspectiveProjectRuntimeRoot } = load(resolve(testDir, './runtime-development-runtime-bridge.ts'))
  const fixture = await mkdtemp(join(tmpdir(), 'agentos-prospective-'))
  t.after(() => rm(fixture, { recursive: true, force: true }))
  const realProject = join(fixture, 'real-project'); const aliasProject = join(fixture, 'alias-project')
  await mkdir(realProject)
  await symlink(realProject, aliasProject, 'dir')
  assert.equal(await canonicalizeProspectiveProjectRuntimeRoot(aliasProject), await canonicalizeProspectiveProjectRuntimeRoot(realProject))
})

test('late close from an old generation cannot release the reopened generation lease', async () => {
  const h = harness(); await h.bridge.open(authority)
  const next = { ...authority, developmentGeneration: 4 }
  await h.bridge.open(next)
  await h.bridge.handle({ ...authority, operationId: 'old-close', type: 'closed', retainRuntimeService: false })
  assert.equal(h.calls.filter((call) => call[0] === 'release-lease').length, 0)
  await h.bridge.handle({ ...next, operationId: 'new-close', type: 'closed', retainRuntimeService: false })
  assert.equal(h.calls.filter((call) => call[0] === 'release-lease').length, 1)
})

test('thrown errors are reduced to fixed redacted log codes without path, command, token, or user content', async () => {
  const sensitive = '/Users/alice/private/runtime npm run build --token=secret-token user prompt text'
  const liveInspection = { ok: true, rootPath: '/runtime', canonicalRoot: '/runtime', name: 'runtime', hasLockfile: false, nodeModulesPresent: true, hasDevScript: true, mode: 'static', agentos: staticDeclaration, servePlan: { kind: 'artifact', declaration: staticDeclaration, source: 'declaration' } }
  const open = harness({ inspected: liveInspection, startError: new Error(sensitive) })
  const openLogs = await captureBridgeLogs(() => open.bridge.open(authority))
  assert.equal(open.calls.find((call) => call[0] === 'fail-opening')[2], 'runtime-live-preview-unavailable')
  assert.equal(open.calls.find((call) => call[0] === 'fail-opening')[3], '实时效果暂不可用，源码和对话仍保留。')

  const save = harness({ buildError: new Error(sensitive) })
  const fence = { ...authority, operationId: 'save-redaction', type: 'save' }
  const saveLogs = await captureBridgeLogs(() => save.bridge.handle(fence))
  assert.deepEqual(save.completions, [[fence, 'build-failed']])

  const logs = [...openLogs, ...saveLogs]
  assert.equal(JSON.stringify(logs).includes(sensitive), false)
  assert.equal(JSON.stringify(logs).includes('/Users/alice/private'), false)
  assert.equal(JSON.stringify(logs).includes('secret-token'), false)
  for (const [tag, payload] of logs) {
    assert.equal(tag, '[runtime-development/bridge]')
    assert.deepEqual(Object.keys(payload).sort(), ['code', 'operation', 'scopeKind'])
    assert.match(payload.code, /^runtime-[a-z-]+$/)
  }
  assert.deepEqual(openLogs.at(-1)[1], { operation: 'open', scopeKind: 'workspace', code: 'runtime-live-preview-unavailable' })
  assert.deepEqual(saveLogs.at(-1)[1], { operation: 'save', scopeKind: 'workspace', code: 'runtime-build-failed' })
})

// `C-RSM-501/503`: a served bundle is rebuilt by returning to the serve ladder
// once the AI session that ran it as `npm run dev` closes.
const productionInspected = { ok: true, rootPath: '/runtime', canonicalRoot: '/runtime', name: 'runtime', hasLockfile: false, nodeModulesPresent: true, hasDevScript: true, hasBuildScript: true, hasStartScript: true, mode: 'development', servePlan: { kind: 'production', reason: 'server-bundle-present' } }

test('a server-bundle session closes by restarting the viewer through the serve ladder', async () => {
  const h = harness({ inspected: productionInspected, currentSnapshot: { status: 'running', mode: 'development' } })
  const opened = await h.bridge.open(authority)
  assert.equal(h.calls.find((call) => call[0] === 'register' && call[1].serveScript === 'dev') !== undefined, true, 'the session runs dev')
  assert.ok(opened)
  await h.bridge.handle({ ...authority, operationId: 'close-server', type: 'closed', retainRuntimeService: true })
  assert.deepEqual(h.calls.filter((call) => call[0] === 'restart'), [['restart', 'runtime']])
  const restored = h.calls.filter((call) => call[0] === 'register').at(-1)[1]
  assert.equal(restored.serveScript, undefined, 'the dev override does not survive the session')
})

test('a dev-only session close and a late close never restart the viewer', async () => {
  const devOnly = harness({ inspected: { ...productionInspected, hasBuildScript: false, hasStartScript: false, servePlan: { kind: 'development', reason: 'no-build-script' } }, currentSnapshot: { status: 'running', mode: 'development' } })
  await devOnly.bridge.open(authority)
  await devOnly.bridge.handle({ ...authority, operationId: 'close-dev', type: 'closed', retainRuntimeService: true })
  assert.equal(devOnly.calls.some((call) => call[0] === 'restart'), false)

  const late = harness({ inspected: productionInspected, currentSnapshot: { status: 'running', mode: 'development' } })
  await late.bridge.open(authority)
  await late.bridge.open({ ...authority, developmentGeneration: 4 })
  await late.bridge.handle({ ...authority, operationId: 'old-close', type: 'closed', retainRuntimeService: true })
  assert.equal(late.calls.some((call) => call[0] === 'restart'), false, 'an old generation close is fenced')
})

test('a save whose build produces no page serves the bundle instead of failing', async () => {
  const buildable = { ...productionInspected, mode: 'static', agentos: undefined, servePlan: { kind: 'buildable', source: 'detected' } }
  const h = harness({ inspected: buildable, buildSnapshot: { status: 'build_failed', mode: 'static', buildStatus: 'build_failed', errorCode: 'build-produces-no-artifact' } })
  await h.bridge.open(authority)
  await h.bridge.handle({ ...authority, operationId: 'save-1', type: 'save' })
  assert.ok(h.calls.some((call) => call[0] === 'start' && call[3]?.autoBuild === true), 'falls back to the serve ladder')
  assert.equal(h.completions.at(-1)[1], 'saved')
})

test('WB-03 opening repair preserves the working artifact even when a dev script exists', async () => {
  const inspected = { ...productionInspected, mode: 'static', agentos: staticDeclaration, servePlan: { kind: 'artifact' } }
  const h = harness({ inspected, currentSnapshot: { mode: 'static', status: 'build_failed', artifactId: 'keep-me' } })
  await h.bridge.open(authority, { repair: true })
  assert.ok(h.calls.some(([action]) => action === 'acquire-lease'))
  assert.ok(h.calls.some(([action]) => action === 'ready'))
  assert.ok(!h.calls.some(([action]) => action === 'start' || action === 'build'))
  await h.bridge.handle({ ...authority, operationId: 'close-repair', type: 'closed', retainRuntimeService: false })
  assert.ok(!h.calls.some(([action]) => action === 'restart'))
})

test('WB-03 failed server does not run again just to ask for help, but a changed project is reopened', async () => {
  const inspected = { ...productionInspected, mode: 'development', hasBuildScript: false, hasStartScript: false, servePlan: { kind: 'development', reason: 'no-build-script' } }
  for (const changed of [true, false]) {
    const h = harness({ inspected, currentSnapshot: { status: 'stopped', mode: 'development', stopReason: 'error' } })
    await h.bridge.open(authority, { repair: true })
    assert.equal(h.calls.some(([action]) => action === 'start'), false)
    await h.bridge.handle({ ...authority, operationId: 'close-repair', type: 'closed', retainRuntimeService: changed })
    assert.equal(h.calls.some(([action]) => action === 'restart'), changed)
  }
})

test('AC-PAPP-002 shared project context chooses only the app publisher, even when a legacy definition exists', async () => {
  const scope = 'project:course'
  const editor = { runtimeScopeId: scope, routeGeneration: 12, developmentGeneration: 2 }
  const fence = { ...editor, operationId: 'custom-home', type: 'save' }
  for (const outcome of ['saved', 'build-failed', 'aborted']) {
    let invoked = 0
    let current = true
    let canPublish
    const h = harness({
      resolveProspectiveRoot: async () => '/canonical/imported-app',
      projectAppOptions: {
        isProjectApp: (id) => id === scope,
        isAuthorityCurrent: () => current,
        inspect: async () => { throw new Error('must not inspect or execute a legacy package') },
        publishProjectApp: async (id, beforeCommit) => {
          assert.equal(id, scope)
          canPublish = beforeCommit
          assert.equal(beforeCommit(), true)
          invoked++
          if (outcome === 'aborted') current = false
          if (outcome === 'build-failed') throw new Error('typescript failed')
        },
      },
    })
    await h.bridge.open(editor)
    assert.equal(h.calls.find(c => c[0] === 'open')[1].saveCapability, 'project-app')
    assert.equal(await h.bridge.bindDefinition(scope, definition), null)
    assert.equal(await h.bridge.fingerprint(scope), 'entry')
    await h.bridge.handle(fence)
    assert.equal(invoked, 1)
    assert.deepEqual(h.completions, [[fence, outcome]])
    await h.bridge.handle({ ...fence, type: 'closed', retainRuntimeService: false })
    assert.equal(canPublish(), false)
    assert.equal(h.rootExecutionRegistry.getByRoot('/canonical/imported-app'), null)
    assert.equal(h.calls.some(call => ['register','start','restart','build','cancel'].includes(call[0])), false)
  }
})

test('AC-PAPP-002 an invalidated development lease cannot publish after waiting for authorization', async () => {
  const editor = { runtimeScopeId: 'project:course', routeGeneration: 12, developmentGeneration: 2 }
  const fence = { ...editor, operationId: 'custom-home', type: 'save' }
  let applied = false
  let finish
  const h = harness({
    definitionValue: null,
    resolveProspectiveRoot: async () => '/canonical/imported-app',
    projectAppOptions: {
      isProjectApp: () => true,
      publishProjectApp: async (_scope, beforeCommit) => {
        await new Promise(resolve => { finish = resolve })
        if (beforeCommit()) applied = true
      },
    },
  })
  await h.bridge.open(editor)
  const pending = h.bridge.handle(fence)
  await h.bridge.invalidate(editor)
  finish()
  await pending
  assert.equal(applied, false)
  assert.deepEqual(h.completions, [[fence, 'aborted']])
})

test('AC-PAPP-002 real source changes settle once and an interrupted publication can be repaired in the next window', { timeout: 20000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'agentos-app-development-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'client', 'App.tsx')
  await mkdir(join(root, 'client'))
  await writeFile(source, 'first')
  const cache = new Map()
  const { RuntimeDevelopmentCoordinator } = load(resolve(testDir, 'runtime-development-coordinator.ts'), cache)
  const { RuntimeDevelopmentRuntimeBridge } = load(resolve(testDir, 'runtime-development-runtime-bridge.ts'), cache)
  const { RuntimeRootExecutionRegistry } = load(resolve(testDir, 'runtime-root-execution-registry.ts'), cache)
  const registry = new RuntimeRootExecutionRegistry()
  let now = 0
  let onClose
  let active = 'first'
  const published = []
  const coordinator = new RuntimeDevelopmentCoordinator({
    fingerprint: id => bridge.fingerprint(id),
    intent: async intent => {
      await bridge.handle(intent)
      if (intent.type === 'closed') onClose()
    },
    now: () => now,
    setTimer: (callback, delay) => delay < 30000 ? setImmediate(() => { now += delay; callback() }) : undefined,
    clearTimer: task => clearImmediate(task),
  })
  const scope = 'project:book'
  const bridge = new RuntimeDevelopmentRuntimeBridge({
    coordinator,
    manager: { getRootExecutionRegistry: () => registry },
    resolveDefinition: () => null,
    resolveProspectiveRoot: async () => root,
    isProjectApp: id => id === scope,
    publishProjectApp: async (id, current) => {
      assert.equal(id, scope)
      assert.ok(current())
      const next = readFileSync(source, 'utf8')
      published.push(next)
      if (next === 'broken draft') throw new Error('compiler failure')
      active = next
    },
  })
  t.after(() => { bridge.dispose(); coordinator.dispose() })
  for (const [i, next] of ['broken draft','fixed draft title','fixed draft title'].entries()) {
    const session = i ? await bridge.reenter(scope) : await bridge.open({
      runtimeScopeId: scope, routeGeneration: 42, developmentGeneration: 1,
    })
    assert.equal(session.projectApp, true)
    assert.equal(session.canSubmit, true)
    assert.equal(session.developmentGeneration, i + 1)
    const closed = new Promise(resolve => { onClose = resolve })
    const run = { ...session, requestId: 'run-' + i }
    assert.ok(coordinator.registerAcceptedRun({ ...run, permissionMode: 'auto' }))
    coordinator.requestExit(session)
    assert.equal(coordinator.snapshot(scope).activeRunCount, 1)
    if (i !== 2) await writeFile(source, next)
    coordinator.markRunTerminal({ ...run, phase: 'succeeded' })
    await closed
    assert.equal(registry.getByRoot(root), null)
    assert.equal(coordinator.hasActiveSession(scope), false)
    assert.equal(readFileSync(source, 'utf8'), next)
    assert.equal(active, i ? 'fixed draft title' : 'first')
    assert.equal(coordinator.snapshot(scope).errorCode, i ? undefined : 'runtime-build-failed')
  }
  assert.deepEqual(published, ['broken draft','fixed draft title'])
})
