import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const root = path.resolve(import.meta.dirname, '..')

function createTsLoader(overrides = {}) {
  const cache = new Map()
  const load = (absPath) => {
    if (cache.has(absPath)) return cache.get(absPath).exports
    const source = fs.readFileSync(absPath, 'utf8')
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
      fileName: absPath,
    })
    const mod = { exports: {} }
    cache.set(absPath, mod)
    const dir = path.dirname(absPath)
    const localRequire = (specifier) => {
      if (overrides[specifier]) return overrides[specifier]
      if (specifier.startsWith('.')) {
        const candidate = path.resolve(dir, `${specifier}.ts`)
        if (fs.existsSync(candidate)) return load(candidate)
      }
      return require(specifier)
    }
    Function('exports', 'module', 'require', outputText)(mod.exports, mod, localRequire)
    return mod.exports
  }
  return load
}

const loadTs = createTsLoader({
  './safe-console': { safeConsoleError() {}, safeConsoleInfo() {}, safeConsoleWarn() {} },
  '../safe-console': { safeConsoleError() {}, safeConsoleInfo() {}, safeConsoleWarn() {} },
  './agent-context': {
    discoverAgentContext: async (rootPath) => ({ ok: true, rootPath, skills: [], agents: [], instructionFiles: [] }),
    buildRuntimeContext: async (rootPath) => ({
      catalog: { ok: true, rootPath, skills: [], agents: [], instructionFiles: [] },
      agents: {},
      appendSystemPrompt: 'HOST_SYSTEM_INSTRUCTIONS',
    }),
    resolvePromptWithContext: async (prompt) => prompt,
  },
  './project-runtime-prompt': {
    resolveProjectAgentRuntimeContext: async () => null,
    buildProjectRuntimeSystemPrompt: () => '',
  },
  './home-plugin-customization-prompt': {
    HOME_PLUGIN_CUSTOMIZATION_SYSTEM_PROMPT: '',
    HOME_PLUGIN_CARD_CUSTOMIZATION_SYSTEM_PROMPT: '',
    HOME_PLUGIN_TASK_RUN_SYSTEM_PROMPT: '',
  },
})

const { AgentBackendSettingsStore, testCliBackendAvailability } = loadTs(path.resolve(root, 'electron/agent-backend-settings.ts'))
const { AgentBackendRegistry } = loadTs(path.resolve(root, 'electron/agent-backends/registry.ts'))
const { resolveCliPermissionPolicy } = loadTs(path.resolve(root, 'electron/agent-backends/types.ts'))
const { AgentRunner } = loadTs(path.resolve(root, 'electron/agent-runner.ts'))
const { runtimeMutationTargetAllowed } = loadTs(path.resolve(root, 'electron/chat-broker-core.ts'))
const {
  buildAllModelPickRows,
  defaultModelPickForSettings,
  normalizeModelPick,
  sameModelPick,
} = loadTs(path.resolve(root, 'src/model-pick.ts'))
const { foldChatRunEvent } = loadTs(path.resolve(root, 'src/project-chat-reducer.ts'))

function makeMockAdapter(id, options = {}) {
  const calls = []
  let enabled = options.enabled ?? true
  return {
    id,
    displayName: options.displayName ?? id,
    kind: options.kind ?? 'cli',
    capabilities: {
      streaming: true,
      thinking: true,
      toolCalls: true,
      permissionGating: true,
      askUserQuestion: id === 'claude-code',
      fileDiff: true,
      fileRewind: id === 'claude-code',
      sessionResume: true,
      contextUsage: id === 'claude-code',
      mcpServers: id === 'claude-code',
      images: options.images ?? (id === 'claude-code' || id === 'deepseek-harness'),
      cancel: true,
      ...(options.capabilities ?? {}),
    },
    isEnabled: () => enabled,
    setEnabled: (v) => { enabled = v },
    calls,
    async runTurn(ctx) {
      calls.push({
        threadId: ctx.threadId,
        sessionId: ctx.sessionId,
        prompt: ctx.prompt,
        appendSystemPrompt: ctx.appendSystemPrompt,
        permissionMode: ctx.permissionMode,
        effectivePermissionMode: ctx.effectivePermissionMode,
        runtimeRoot: ctx.runtimeRoot,
      })
      if (options.onRunTurn) {
        return options.onRunTurn(ctx)
      }
      ctx.emit({
        type: 'session_start',
        requestId: ctx.requestId,
        sessionId: `${id}-sess-${calls.length}`,
        backendId: id,
        model: ctx.modelPick?.anthropicModel ?? `${id}-model`,
        cwd: ctx.cwd,
        tools: [],
        skills: [],
        slashCommands: [],
        agents: [],
        mcpServers: [],
        permissionMode: ctx.effectivePermissionMode,
        plugins: [],
      })
      ctx.emit({
        type: 'assistant_delta',
        requestId: ctx.requestId,
        messageId: ctx.assistantMessageId,
        text: `reply-from-${id}`,
      })
      ctx.emit({
        type: 'result',
        requestId: ctx.requestId,
        sessionId: `${id}-sess-${calls.length}`,
        result: `reply-from-${id}`,
      })
    },
    async getStatus(ctx) {
      if (options.getStatus) return options.getStatus(ctx)
      return {
        health: enabled ? 'ready' : 'unconfigured',
        backendVersion: '1.2.3',
        configuredModel: ctx.modelPick?.anthropicModel ?? `${id}-model`,
      }
    },
  }
}

test('AC-BACKEND-001 & AC-BACKEND-002: CLI settings persist independently and recover from corrupt JSON', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-backend-settings-'))
  try {
    const claudeFile = path.join(tmpDir, 'claude-agent-settings.json')
    fs.writeFileSync(claudeFile, JSON.stringify({ activeProviderId: 'p1', providers: [{ id: 'p1', apiKey: 'secret' }] }), 'utf8')

    const store = new AgentBackendSettingsStore(tmpDir)
    const initial = store.load()
    assert.equal(initial.backends.codex.enabled, false)

    initial.backends.codex.enabled = true
    initial.backends.codex.executablePath = '/custom/bin/codex'
    store.save(initial)

    // claude-agent-settings.json is untouched
    const claudeAfter = JSON.parse(fs.readFileSync(claudeFile, 'utf8'))
    assert.equal(claudeAfter.activeProviderId, 'p1')
    assert.equal(claudeAfter.providers[0].apiKey, 'secret')

    // Corrupt agent-backend-settings.json recovers safely
    fs.writeFileSync(store.getFilePath(), '{not-valid-json', 'utf8')
    store.invalidateCache()
    const recovered = store.load()
    assert.equal(recovered.version, 1)
    assert.equal(recovered.backends.codex.enabled, false)
    assert.ok(recovered.backends.codex.models.length > 0)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('AC-SAVE-001: failed CLI reads do not cache editable defaults and can be retried', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backend-read-error-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const store = new AgentBackendSettingsStore(dir)
  fs.mkdirSync(store.getFilePath())
  assert.equal(store.load().backends.codex.enabled, false)
  assert.throws(() => store.load({ forEditing: true }), { code: 'EISDIR' })
  fs.rmdirSync(store.getFilePath())
  fs.writeFileSync(store.getFilePath(), JSON.stringify({ backends: { codex: { enabled: true } } }))
  assert.equal(store.load({ forEditing: true }).backends.codex.enabled, true)
})

test('AC-BACKEND-003: availability test reports missing custom path cleanly', async () => {
  const result = await testCliBackendAvailability({
    backendId: 'codex',
    executablePath: '/nonexistent/path/to/codex-missing',
  })
  assert.equal(result.available, false)
  assert.match(result.reason ?? '', /不存在|不可执行/)
})

test('AC-BACKEND-004 & AC-BACKEND-006: model catalog aggregates enabled CLI backends and preserves backendId', () => {
  const claudeSettings = {
    configSource: 'settings',
    activeProviderId: 'p1',
    activeAnthropicModel: '',
    providers: [{ id: 'p1', presetId: 'custom', name: 'NoKey', apiKeyUrl: '', authMode: 'apiKey', apiKey: '', authToken: '', baseUrl: '', model: 'claude-sonnet-4-5', modelSupportsImages: true, defaultHaikuModel: '', defaultHaikuSupportsImages: false, defaultOpusModel: '', defaultOpusSupportsImages: false, defaultSonnetModel: '', defaultSonnetSupportsImages: false }],
  }
  const cliSettings = {
    version: 1,
    backends: {
      codex: { enabled: true, executablePath: '', defaultModel: 'gpt-5.4', models: ['gpt-5.4', 'o3'] },
      antigravity: { enabled: true, executablePath: '', defaultModel: '', models: [] }, // empty models -> excluded
      'deepseek-harness': { enabled: false, executablePath: '', defaultModel: 'deepseek-reasoner', models: ['deepseek-reasoner'] }, // disabled -> excluded
    },
  }
  const rows = buildAllModelPickRows(claudeSettings.providers, { primary: '主', haiku: 'H', sonnet: 'S', opus: 'O' }, 'fallback', cliSettings)
  assert.equal(rows.length, 5)
  assert.deepEqual(rows.filter(row => row.providerId === '@claude-code').map(row => row.anthropicModelId), ['sonnet', 'opus', 'haiku'])
  assert.equal(rows.filter(row => row.backendId === 'codex').length, 2)
  assert.equal(rows[0].backendId, 'codex')
  assert.equal(rows[0].anthropicModelId, 'gpt-5.4')

  // No Claude credentials -> defaults to first enabled CLI backend
  const defaultPick = defaultModelPickForSettings(claudeSettings, cliSettings)
  assert.deepEqual(defaultPick, { backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-5.4' })

  // Legacy pick without backendId normalizes without breaking equality
  assert.deepEqual(normalizeModelPick({ providerId: 'p1', anthropicModel: 'm1' }), { providerId: 'p1', anthropicModel: 'm1' })
  assert.deepEqual(normalizeModelPick({ backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-5.4' }), { backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-5.4' })
  assert.equal(sameModelPick({ providerId: 'p1', anthropicModel: 'm1' }, { backendId: 'claude-code', providerId: 'p1', anthropicModel: 'm1' }), true)
  assert.equal(sameModelPick({ providerId: 'p1', anthropicModel: 'm1' }, { backendId: 'codex', providerId: 'p1', anthropicModel: 'm1' }), false)
})

test('AC-BACKEND-005 & AC-BACKEND-013 & AC-BACKEND-016: disabled backend blocks without fallback, cross-backend invalidates sessionId, images guarded', async () => {
  const events = []
  const registry = new AgentBackendRegistry()
  const claude = makeMockAdapter('claude-code')
  const codex = makeMockAdapter('codex', { enabled: true, images: false })
  registry.register(claude)
  registry.register(codex)

  const runner = new AgentRunner({
    eventSink: { publish: (e) => events.push(e) },
    cwd: process.cwd(),
    registry,
    resolveAgentModeSettings: async () => ({ enabled: false, todoEnabled: false, user: '', identity: '', mcpServers: [] }),
    resolveUiLocale: () => 'zh',
  })

  // 1. Run on claude-code -> establishes session cc-sess
  runner.submit({ text: 'hello claude', threadId: 't-1' })
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(claude.calls.length, 1)

  // 2. Switch same thread to codex -> must NOT receive claude's sessionId (AC-BACKEND-013)
  runner.submit({
    text: 'now codex',
    threadId: 't-1',
    sessionId: 'claude-code-sess-1',
    sessionBackendId: 'claude-code',
    modelPick: { backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-5.4' },
  })
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(codex.calls.length, 1)
  assert.equal(codex.calls[0].sessionId, undefined)

  // 3. Switch back A -> B -> A must not reuse old A session
  runner.submit({
    text: 'back to claude',
    threadId: 't-1',
    sessionId: 'claude-code-sess-1',
    sessionBackendId: 'claude-code',
  })
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(claude.calls.length, 2)
  assert.equal(claude.calls[1].sessionId, undefined)

  // 4. Image attachment on images:false backend -> blocked with image_input_disabled (AC-BACKEND-016)
  events.length = 0
  runner.submit({
    text: 'look at this',
    threadId: 't-2',
    modelPick: { backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-5.4' },
    attachments: [{ id: 'img-1', kind: 'image', name: 'a.png', path: '/tmp/a.png', mimeType: 'image/png', size: 100 }],
  })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(codex.calls.length, 1)
  assert.ok(events.some((e) => e.type === 'error' && e.code === 'image_input_disabled'))

  // 5. Disable codex -> submit blocks with backend_disabled and never falls back to claude-code (AC-BACKEND-005)
  codex.setEnabled(false)
  events.length = 0
  runner.submit({
    text: 'should block',
    threadId: 't-1',
    modelPick: { backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-5.4' },
  })
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(claude.calls.length, 2)
  assert.ok(events.some((e) => e.type === 'error' && e.code === 'backend_disabled'))
})

test('AC-BACKEND-007: parallel threads on different backends run independently and cancel only target thread', async () => {
  const events = []
  const registry = new AgentBackendRegistry()
  let releaseA
  const gateA = new Promise((r) => { releaseA = r })

  const claude = makeMockAdapter('claude-code', {
    onRunTurn: async (ctx) => {
      ctx.emit({ type: 'assistant_delta', requestId: ctx.requestId, messageId: ctx.assistantMessageId, text: 'A-start' })
      await gateA
      ctx.emit({ type: 'result', requestId: ctx.requestId, sessionId: 's-a', result: 'A-done' })
    },
  })
  const codex = makeMockAdapter('codex', {
    onRunTurn: async (ctx) => {
      ctx.emit({ type: 'assistant_delta', requestId: ctx.requestId, messageId: ctx.assistantMessageId, text: 'B-start' })
      await new Promise((resolve) => {
        ctx.abortSignal.addEventListener('abort', resolve, { once: true })
      })
    },
  })
  registry.register(claude)
  registry.register(codex)

  const runner = new AgentRunner({
    eventSink: { publish: (e) => events.push(e) },
    cwd: process.cwd(),
    registry,
    resolveAgentModeSettings: async () => ({ enabled: false, todoEnabled: false, user: '', identity: '', mcpServers: [] }),
    resolveUiLocale: () => 'zh',
  })

  const reqA = runner.submit({ text: 'task A', threadId: 'thread-A' })
  const reqB = runner.submit({ text: 'task B', threadId: 'thread-B', modelPick: { backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-5.4' } })
  await new Promise((r) => setTimeout(r, 30))

  // Cancel only thread B
  await runner.cancel(reqB.requestId)
  releaseA()
  await new Promise((r) => setTimeout(r, 30))

  assert.ok(events.some((e) => e.requestId === reqB.requestId && e.threadId === 'thread-B' && e.type === 'cancelled'))
  assert.ok(events.some((e) => e.requestId === reqA.requestId && e.threadId === 'thread-A' && e.type === 'result'))
})

test('AC-BACKEND-011 & AC-BACKEND-012: Runtime mutation fence covers CLI tools and permission policy maps all 5 modes', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-fence-'))
  try {
    const inside = path.join(tmpRoot, 'src', 'app.ts')
    const outside = path.resolve(tmpRoot, '..', 'outside.ts')
    assert.equal(await runtimeMutationTargetAllowed(tmpRoot, 'write_file', { path: inside }, tmpRoot), true)
    assert.equal(await runtimeMutationTargetAllowed(tmpRoot, 'write_file', { path: outside }, tmpRoot), false)
    assert.equal(await runtimeMutationTargetAllowed(tmpRoot, 'file_change', { changes: [{ path: outside }] }, tmpRoot), false)

    // 5-mode mapping (Q-005 = A)
    assert.equal(resolveCliPermissionPolicy('plan').readOnlyPlan, true)
    assert.equal(resolveCliPermissionPolicy('default').autoApproveFileEdits, false)
    assert.equal(resolveCliPermissionPolicy('acceptEdits').autoApproveFileEdits, true)
    assert.equal(resolveCliPermissionPolicy('acceptEdits').autoApproveShell, false)
    assert.equal(resolveCliPermissionPolicy('auto').autoApproveFileEdits, true)
    assert.equal(resolveCliPermissionPolicy('auto').autoApproveShell, false)
    assert.equal(resolveCliPermissionPolicy('bypassPermissions').autoApproveShell, true)

    // Runtime thread forbids bypassPermissions (Q-004 = A)
    const runtimeBypass = resolveCliPermissionPolicy('bypassPermissions', { isRuntimeThread: true })
    assert.equal(runtimeBypass.autoApproveShell, false)
    assert.equal(runtimeBypass.codexApprovalPolicy, 'on-request')
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})

test('AC-BACKEND-015 & AC-BACKEND-017: unsupported rewind returns explicit error; CLI status reports healthy without Claude key', async () => {
  const events = []
  const registry = new AgentBackendRegistry()
  registry.register(makeMockAdapter('claude-code'))
  registry.register(makeMockAdapter('codex'))

  const runner = new AgentRunner({
    eventSink: { publish: (e) => events.push(e) },
    cwd: process.cwd(),
    registry,
    resolveAgentModeSettings: async () => ({ enabled: false, todoEnabled: false, user: '', identity: '', mcpServers: [] }),
    resolveUiLocale: () => 'zh',
  })

  const rewindRes = await runner.rewindFiles({
    threadId: 't-codex',
    checkpointId: 'cp-1',
    changeSetId: 'cs-1',
    modelPick: { backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-5.4' },
  })
  assert.equal(rewindRes.ok, false)
  assert.match(rewindRes.message ?? '', /不支持文件回滚/)

  const status = await runner.getStatus({
    threadId: 't-codex',
    modelPick: { backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-5.4' },
  })
  assert.equal(status.backendId, 'codex')
  assert.equal(status.health, 'ready')
  assert.equal(status.capabilities?.fileRewind, false)

  // Reducer clears session on generic session_missing error (AC-BACKEND-009)
  let state = { sessionId: 'old-s', sessionBackendId: 'codex', model: 'gpt-5.4', items: [] }
  state = foldChatRunEvent(state, { type: 'error', requestId: 'r1', code: 'session_missing', message: 'expired' })
  assert.equal(state.sessionId, undefined)
  assert.equal(state.sessionBackendId, undefined)
})

test('AC-CLI-006/007 a disabled Claude blocks legacy and managed work, leaves an independent Codex available',async()=>{
  const events=[]
  const registry=new AgentBackendRegistry()
  const claude=makeMockAdapter('claude-code',{enabled:false})
  const codex=makeMockAdapter('codex',{enabled:true})
  registry.register(claude)
  registry.register(codex)
  const runner=new AgentRunner({registry,cwd:process.cwd(),eventSink:{publish:e=>events.push(e)},
    resolveAgentModeSettings:async()=>({enabled:false,todoEnabled:false,user:'',identity:'',mcpServers:[]}),
    resolveUiLocale:()=> 'zh',
  })
  const payload={threadId:'t-disabled',sessionId:'old',text:'preserve history'}
  runner.submit(payload)
  assert.equal(events.at(-1)?.code,'backend_disabled')
  assert.throws(()=>runner.submit({...payload,promptMode:'home-plugin-task-run'}),/停用/)
  assert.equal(claude.calls.length+codex.calls.length,0)
  runner.submit({...payload,modelPick:{backendId:'codex',providerId:'codex',anthropicModel:'gpt-5'}})
  await new Promise(resolve=>setTimeout(resolve,35))
  assert.equal(claude.calls.length,0)
  assert.equal(codex.calls.length,1)
})
