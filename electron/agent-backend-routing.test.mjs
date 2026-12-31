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
    resolveProjectAgentRuntimeContext: async projectId => projectId ? { projectId } : null,
    buildProjectRuntimeSystemPrompt: () => 'LEGACY_WEBSITE_NEXT_JS',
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
        ...(ctx.isolateSettings ? { isolateSettings: true } : {}),
        ...(ctx.additionalDirectories ? { additionalDirectories: ctx.additionalDirectories } : {}),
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
    assert.equal(initial.backends.codex.enabled, true)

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

  // A removed account must not route a new request to another provider.
  assert.equal(defaultModelPickForSettings(claudeSettings, cliSettings), undefined)
  const native = { ...claudeSettings, activeProviderId: '@tool-default' }
  assert.equal(defaultModelPickForSettings(native, cliSettings), undefined)
  cliSettings.backends['claude-code'] = { enabled: false }
  assert.deepEqual(defaultModelPickForSettings(native, cliSettings),
    { backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-5.4' })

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
    assert.equal(resolveCliPermissionPolicy('auto').autoApproveFileEdits, false) // escalations require explicit consent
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

const { buildHandoffContext } = loadTs(path.resolve(root, 'src/chat-handoff.ts'))
function compactHarness(id, options = {}, host = {}) {
  const registry = new AgentBackendRegistry()
  const adapter = makeMockAdapter(id, options)
  registry.register(adapter)
  let finish
  const events = []
  const runner = new AgentRunner({
    eventSink: { publish(event) {
      events.push(event)
      if (['result', 'error', 'cancelled'].includes(event.type)) finish(event)
    } },
    cwd: process.cwd(), registry,
    resolveAgentModeSettings: async () => ({ enabled: false, todoEnabled: false, mcpServers: [] }),
    resolveUiLocale: () => 'zh',
    ...host,
  })
  const submit = (text, extra = {}) => new Promise(resolve => {
    finish = resolve
    runner.submit({ text, threadId: 'compact-thread', modelPick: { backendId: id, providerId: id, anthropicModel: 'test' }, ...extra })
  })
  return { adapter, events, submit, runner }
}

for (const id of ['codex', 'antigravity', 'deepseek-harness']) {
  test(id + ' /compact rotates only after a valid summary and hands it off once', { timeout: 5000 }, async () => {
    const h = compactHarness(id, { onRunTurn(ctx) {
      const result = ctx.sessionId === 'old' ? '<handoff>保留接口 A</handoff>' : 'ok'
      ctx.emit({ type: 'assistant_delta', requestId: ctx.requestId, text: result, messageId: ctx.assistantMessageId })
      ctx.emit({ type: 'result', requestId: ctx.requestId, sessionId: ctx.sessionId || 'new', result })
    } })
    const event = await h.submit('/compact 重点保留接口', { sessionId: 'old', sessionBackendId: id, runtimeRoot: process.cwd() })
    assert.equal(event.compactSummary, '保留接口 A')
    assert.equal(h.adapter.calls[0].effectivePermissionMode, 'plan')
    assert.match(h.adapter.calls[0].prompt, /重点保留接口/)
    assert.equal(h.events.some(e => e.type === 'assistant_delta'), false)
    const old = { type: 'message', role: 'user', id: 'old', content: '不应再次注入' }
    const state = foldChatRunEvent({ items: [old], sessionId: 'old', sessionBackendId: id }, event)
    assert.equal(state.sessionId, undefined)
    assert.equal(state.items[0], old)
    assert.equal(state.items.at(-1).type, 'context_compaction')
    const history = buildHandoffContext(state.items)
    assert.doesNotMatch(history, /不应再次注入/)
    await h.submit('继续', { handoffContext: history })
    assert.equal(h.adapter.calls[1].sessionId, undefined)
    assert.match(h.adapter.calls[1].prompt, /保留接口 A/)
    await h.submit('下一步', { retryHandoffContext: history })
    assert.equal(h.adapter.calls[2].sessionId, 'new')
    assert.equal(h.adapter.calls[2].prompt, '下一步')
    await h.runner.dispose()
  })
}

test('native compact uses adapter declaration and bypasses skill expansion', { timeout: 5000 }, async () => {
  const h = compactHarness('claude-code', { capabilities: { nativeCompact: true } })
  const event = await h.submit('/compact keep tests', { sessionId: 'old', sessionBackendId: 'claude-code' })
  assert.equal(event.type, 'result')
  assert.equal(h.adapter.calls[0].prompt, '/compact keep tests')
  assert.equal(h.adapter.calls[0].sessionId, 'old')
  await h.runner.dispose()
})

test('empty history, invalid summary and attachments cannot silently replace a session', { timeout: 5000 }, async () => {
  const h = compactHarness('codex')
  assert.equal((await h.submit('/compact')).type, 'error')
  assert.equal((await h.submit('/compact', { attachments: [{ kind: 'text', id: 'a', name: 'a.txt', text: 'x', size: 1, path: '' }] })).type, 'error')
  assert.equal((await h.submit('/compact', { sessionId: 'old', sessionBackendId: 'codex' })).code, 'compact_failed')
  await h.submit('继续')
  assert.equal(h.adapter.calls.at(-1).sessionId, 'old')
  await h.runner.dispose()
})

test('cancelling compact rejects late output and keeps the old CLI binding', { timeout: 5000 }, async () => {
  let ready
  const started = new Promise(resolve => { ready = resolve })
  const h = compactHarness('codex', { async onRunTurn(ctx) {
    if (ctx.prompt.includes('<handoff>')) {
      ready(ctx.requestId)
      await new Promise(resolve => ctx.abortSignal.addEventListener('abort', resolve, { once: true }))
    }
    ctx.emit({ type: 'result', requestId: ctx.requestId, sessionId: 'old', result: '<handoff>late</handoff>' })
  } })
  const pending = h.submit('/compact', { sessionId: 'old', sessionBackendId: 'codex' })
  await h.runner.cancel(await started)
  assert.equal((await pending).type, 'cancelled')
  assert.equal(h.events.some(e => e.compactSummary), false)
  await h.submit('继续')
  assert.equal(h.adapter.calls[1].sessionId, 'old')
  await h.runner.dispose()
})

test('latest host summary survives handoff limits, keeps recent work and excludes older messages', () => {
  const summary = (text) => ({ type: 'context_compaction', id: 'handoff-' + text, status: 'done', summary: text })
  const history = buildHandoffContext([summary('stale'), summary('current'),
    { type: 'message', role: 'user', content: 'x'.repeat(15000) + 'end' }])
  assert.match(history, /current/)
  assert.doesNotMatch(history, /stale/)
  assert.match(history, /end$/)
  assert.ok(history.length <= 12000)
})
const { effectiveChatPermission } = loadTs(path.resolve(root,'src/chat-permission.ts'))
test('AC-CMP-02 smart uses verified capabilities, never widens a custom account or Runtime', async () => {
  const mode = (autoReview, providerId, anthropicModel, runtime = false) =>
    effectiveChatPermission('auto', {autoReview}, { backendId:'codex', providerId, anthropicModel }, runtime)
  assert.equal(mode('native-account','codex','gpt-5.6'),'auto')
  assert.equal(mode('native-account','custom','gpt-5.6'),'default')
  assert.equal(mode('classifier','@claude-code','opus'),'auto')
  assert.equal(mode('classifier','custom','GLM-5.3'),'default')
  assert.equal(mode('classifier','@claude-code','claude-sonnet-4-6'),'auto')
  assert.equal(mode('classifier','@claude-code','claude-sonnet-4-5'),'default')
  assert.equal(mode(undefined,'deepseek-harness','deepseek-flash'),'default')
  assert.equal(mode('native','antigravity','gemini-4-neon-low'),'auto')
  for(const capability of ['native','classifier','native-account']) {
    assert.equal(mode(capability,'codex','claude-sonnet-4-6',true),'default')
    assert.equal(effectiveChatPermission('bypassPermissions',{autoReview:capability},undefined,true),'default')
    for (const name of ['default','plan','acceptEdits']) assert.equal(effectiveChatPermission(name,{autoReview:capability},undefined,false),name)
  }
  for (const [id,capability,expected] of [['codex','native-account','auto'],['antigravity','native','auto'],['deepseek-harness',undefined,'default']]) {
    const h = compactHarness(id,{capabilities:{autoReview:capability}})
    await h.submit('first',{permissionMode:'auto'})
    await h.submit('second',{permissionMode:'auto',runtimeRoot:process.cwd()})
    assert.deepEqual(h.adapter.calls.map(call=>call.effectivePermissionMode),[expected,'default'])
  }
})
test('AC-CMP-04 review and plan use a read-only turn, preserving the selected permission for later runs', async () => {
  const h = compactHarness('codex')
  for (const command of ['review','plan']) {
    await h.submit('/'+command+' Selected area',{permissionMode:'acceptEdits'})
    const call = h.adapter.calls.at(-1)
    assert.equal(call.effectivePermissionMode,'plan')
    assert.match(call.prompt,/Do not make changes/)
    assert.match(call.prompt,/Selected area/)
  }
  await h.submit('continue',{permissionMode:'acceptEdits'})
  assert.equal(h.adapter.calls.at(-1).effectivePermissionMode,'acceptEdits')
  await h.runner.dispose()
})

test('AC-CMP-02 plan blocks tool mutations in Claude hooks even outside a Runtime scope', async () => {
  const checks = []
  const h = compactHarness('claude-code', { async onRunTurn(ctx) {
    const tools = ['Read', 'Edit', 'Bash', 'ExitPlanMode']
    const row = await Promise.all(tools.map(name => ctx.checkRuntimeMutation(name, {})))
    checks.push(row.map(check => check.allowed))
    ctx.emit({ type: 'result', requestId: ctx.requestId, sessionId: 'old', result: 'ok' })
  } })
  await h.submit('/plan', { permissionMode: 'bypassPermissions' })
  await h.submit('review', { permissionMode: 'plan' })
  await h.submit('continue', { permissionMode: 'default' })
  assert.deepEqual(checks, [[true, false, false, false], [true, false, false, false], [true, true, true, true]])
  await h.runner.dispose()
})

test('AC-PAPP-003 attached scopes are injected only for a broker-bound workspace and suspended sessions are never revived', async t => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'project-scope-')))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const dirs = { projectId: 'p', additionalDirectories: [tmp] }
  for (const id of ['antigravity', 'codex', 'claude-code', 'deepseek-harness']) {
    const h = compactHarness(id)
    await h.submit('with extra', { ...dirs, sessionId: 'same', sessionBackendId: id })
    const run = h.adapter.calls[0]
    assert.equal(run.sessionId, 'same')
    assert.deepEqual(run.additionalDirectories, id === 'deepseek-harness' ? undefined : [tmp])
    assert.equal(run.appendSystemPrompt.includes(tmp), id !== 'deepseek-harness')
    if (id === 'deepseek-harness') assert.ok(h.events.some(e => e.type === 'agent_activity' && /仅使用/.test(e.title)))
    await h.submit('after detach', { projectId: 'p', additionalDirectories: [] })
    assert.equal(h.adapter.calls[1].sessionId, undefined)
    assert.equal(h.adapter.calls[1].additionalDirectories, undefined)
    await h.submit('unbound', { additionalDirectories: [tmp] })
    assert.equal(h.adapter.calls[2].additionalDirectories, undefined)
    await h.submit('offline', { projectId: 'p', additionalDirectories: [], offlineDirectoryCount: 1 })
    assert.ok(h.events.some(e => e.type === 'agent_activity' && /断开/.test(e.title)))
  }
})

test('AC-PAPP-002/006 only the scoped app developer gets the native TypeScript guide and API, never additional folders', async () => {
  const h = compactHarness('antigravity')
  const app = { projectId: 'p', projectRuntimePrompt: true, projectApp: true, runtimeRoot: process.cwd(), cwd: process.cwd(),
    additionalDirectories: ['/ignored'], permissionMode: 'bypassPermissions' }
  await h.submit('build', app)
  const [call] = h.adapter.calls
  assert.equal(call.additionalDirectories, undefined)
  assert.notEqual(call.effectivePermissionMode, 'bypassPermissions')
  assert.match(call.appendSystemPrompt, /agentos-app-builder/)
  assert.match(call.appendSystemPrompt, /declare module '@agentos\/ui'/)
  assert.match(call.appendSystemPrompt, /declare module '@agentos\/sdk'/)
  assert.doesNotMatch(call.appendSystemPrompt, /Next\.js|\/ignored|LEGACY_WEBSITE_NEXT_JS/)
  for (const patch of [{projectApp:false}, {runtimeRoot:undefined,additionalDirectories:undefined}, {projectId:undefined}]) {
    await h.submit('legacy', { ...app, ...patch })
    const legacy = h.adapter.calls.at(-1).appendSystemPrompt
    assert.doesNotMatch(legacy, /agentos-app-builder/)
    assert.equal(legacy.includes('LEGACY_WEBSITE_NEXT_JS'), Boolean({ ...app, ...patch }.projectId))
  }
})

test('AC-PAPP-004 a developer cannot launch in a source root redirected after the scope was chosen', { skip: process.platform === 'win32' }, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'app-root-')))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const cwd = path.join(root, 'source')
  fs.symlinkSync(root, cwd, 'dir')
  const h = compactHarness('antigravity')
  const result = await h.submit('edit', { projectId:'p', projectApp:true, runtimeRoot:cwd, cwd })
  assert.equal(result.type, 'error')
  assert.match(result.message, /断开|重新指向/)
  assert.equal(h.adapter.calls.length, 0)
})

test(
  'AC-GC-003 keep native /compact independent from discussion data, include it for a handoff summary',
  { timeout: 5000 },
  async () => {
    for (const id of ['claude-code', 'codex']) {
      const native = id === 'claude-code'
      let freshPrompt
      const h = compactHarness(id, {
        capabilities: { nativeCompact: native },
        onRunTurn(ctx) {
          freshPrompt = ctx.freshPrompt
          ctx.emit({
            type: 'result',
            requestId: ctx.requestId,
            sessionId: ctx.sessionId,
            result: native ? 'done' : '<handoff>carried</handoff>',
          })
        },
      })
      try {
        const event = await h.submit('/compact keep tests', {
          sessionId: 'old',
          sessionBackendId: id,
          discussionDelta: 'PENDING-DISCUSSION',
          retryHandoffContext: 'RETRY-HISTORY',
        })
        assert.equal(event.type, 'result')
        const prompt = h.adapter.calls[0].prompt
        if (native) {
          assert.equal(prompt, '/compact keep tests')
          assert.equal(freshPrompt, '/compact keep tests')
        } else assert.match(prompt, /PENDING-DISCUSSION/)
      } finally {
        await h.runner.dispose()
      }
    }
  },
)

test('AC-W05: host handoff at prompt and final result, muted / group / review requests contribute nothing',async()=>{
  const registry=new AgentBackendRegistry()
  const adapter=makeMockAdapter('codex')
  registry.register(adapter)
  const turns=[]
  let finish
  const runner=new AgentRunner({
    registry,cwd:process.cwd(),
    resolveUiLocale:()=> 'zh',
    resolveAgentModeSettings:async()=>({enabled:false,todoEnabled:false,mcpServers:[]}),
    eventSink:{publish(event){if(['result','error','cancelled'].includes(event.type))finish(event)}},
    memoryIsolated:async thread=>thread==='muted',
    memoryTurn:async input=>{turns.push(input);return input.prompt?'CHECKPOINT_FROM_CLAUDE':''},
  })
  async function submit(threadId,text,extra={}){
    const event=await new Promise(resolve=>{
      finish=resolve
      runner.submit({text,threadId,projectId:'test-project',cwd:process.cwd(),additionalDirectories:[],
        modelPick:{backendId:'codex',providerId:'codex',anthropicModel:'test'},...extra})
    })
    assert.equal(event.type,'result',event.message)
    return adapter.calls.at(-1)
  }
  const ordinary=await submit('job','继续')
  assert.match(ordinary.prompt,/CHECKPOINT_FROM_CLAUDE/)
  assert.equal(turns.length,2)
  assert.equal(turns[0].request,turns[1].request)
  assert.ok(turns[1].result)
  for(const [thread,text,extra] of [['muted','继续'],['muted','写测试'],['group','继续',{privateAudience:true}],['root','独立审查'],['one-off','这次不要使用记忆',{handoffContext:'SENSITIVE_OLD_DATA'}]]){
    const isolated = await submit(thread,text,extra)
    assert.equal(isolated.isolateSettings, true)
    assert.doesNotMatch(isolated.prompt,/CHECKPOINT_FROM_CLAUDE|SENSITIVE_OLD_DATA/)
  }
  assert.equal(turns.length,2)
})

test('AC-BOT-005/006/007: broker → runner → adapter uses the bound model and instructions without leaking to payload, handoff, or another role', async () => {
  const { ProjectChatBroker } = loadTs(path.resolve(root, 'electron/project-chat-broker.ts'))
  const registry = new AgentBackendRegistry()
  const calls = [], handoffs = [], resets = []
  const adapter = makeMockAdapter('codex', { onRunTurn(ctx) {
    calls.push({ model: ctx.modelPick, system: ctx.appendSystemPrompt, prompt: ctx.prompt,
      payload: ctx.payload, session: ctx.sessionId, isolated: ctx.isolateSettings })
    const event = { requestId: ctx.requestId, sessionId: 'session-' + calls.length }
    ctx.emit({ ...event, type: 'session_start', model: ctx.modelPick.anthropicModel, cwd: ctx.cwd, backendId: 'codex' })
    ctx.emit({ ...event, type: 'result', result: ctx.payload.text === '/compact'
      ? '<handoff>PRIVATE_DIGEST_' + calls.length + '</handoff>' : 'public reply ' + calls.length })
  } })
  adapter.resetThread = async id => { resets.push(id) }
  registry.register(adapter)
  const pick = { backendId: 'codex', providerId: 'codex', anthropicModel: 'fixture' }
  const profiles = {
    a: { id: 'a', name: 'Alpha', instructions: 'ROLE-A', modelPick: pick, revision: 1 },
    b: { id: 'b', name: 'Beta', instructions: 'ROLE-B', revision: 1 },
  }
  let state = { workspaceRevision: 0, projects: [{ id: 'p', path: process.cwd(), name: 'p' }], threads: [] }
  let muted = false, finish
  const host = new AgentRunner({
    registry, cwd: process.cwd(), resolveUiLocale: () => 'zh',
    resolveAgentModeSettings: async () => ({ enabled: false, todoEnabled: false, mcpServers: [] }),
    memoryIsolated: async () => muted,
    memoryTurn: async turn => { handoffs.push(turn); return 'USER_BANK_MEMORY' },
    eventSink: { publish(event) {
      broker.publish(event)
      if (['result', 'error', 'cancelled'].includes(event.type)) finish(event)
    } },
  })
  const broker = new ProjectChatBroker({
    store: { read: () => state, save: async next => (state = next) },
    runner: { submit: payload => host.submit(payload), resetThread: id => host.newThread(id) },
    bots: {
      get: id => profiles[id],
      context(id, project) {
        const profile = profiles[id]
        return { profile, instructions: profile.instructions, stamp: id + profile.revision,
          memory: 'MEMORY-' + id + '-' + project.id + '-' + profile.revision }
      },
    },
  })
  const created = await broker.createThread({ projectId: 'p', title: '新对话', source: 'user' })
  const route = { projectId: 'p', threadId: created.value.threadId, routeGeneration: 1 }
  const main = { mainWindow: true, projectRuntimePrompt: false }
  async function run(text, messageId) {
    const completed = new Promise(resolve => { finish = resolve })
    const input = { ...route, text, modelPick: pick, instructions: 'FORGED', bot: { id: 'fake' } }
    const result = messageId
      ? await broker.editAndSubmitRun({ ...input, messageId }, main)
      : await broker.submitRun(input, main)
    assert.equal(result.ok, true, JSON.stringify(result))
    const event = await completed
    assert.equal(event.type, 'result', JSON.stringify(event))
    await broker.idle()
    return calls.at(-1)
  }
  try {
    await broker.setThreadModel({ ...route, modelPick: pick })
    await broker.bindBot({ ...route, botId: 'a' })
    const a = await run('第一次')
    assert.deepEqual(a.model, pick)
    assert.match(a.system, /ROLE-A/)
    assert.match(a.system, /MEMORY-a-p-1/)
    assert.equal(a.isolated, true)
    assert.equal(Object.getOwnPropertySymbols(a.payload).length, 0)
    assert.doesNotMatch(JSON.stringify([a.payload, a.prompt, state]), /ROLE-|MEMORY-|FORGED/)
    assert.equal((await run('继续')).session, 'session-1')
    const hidden = await run('本轮跳过记忆')
    assert.equal(hidden.session, undefined)
    assert.match(hidden.system, /ROLE-A/)
    assert.doesNotMatch(hidden.system, /MEMORY-|USER_BANK_MEMORY/)
    assert.equal((await run('恢复')).session, undefined)
    muted = true
    const isolated = await run('已静音')
    assert.equal(isolated.session, undefined)
    assert.doesNotMatch(isolated.system, /MEMORY-/)
    muted = false
    profiles.a.revision++
    const refreshed = await run('更新后')
    assert.equal(refreshed.session, undefined)
    assert.match(refreshed.system, /MEMORY-a-p-2/)
    assert.doesNotMatch(refreshed.system, /MEMORY-a-p-1/)
    await broker.bindBot({ ...route, botId: 'b' })
    const other = await run('换人')
    assert.equal(other.session, undefined)
    assert.match(other.system, /ROLE-B/)
    assert.match(other.system, /MEMORY-b-p-1/)
    assert.doesNotMatch(other.system + other.prompt, /ROLE-A|MEMORY-a|USER_BANK_MEMORY/)
    const edit = await run('修改问题', state.threads[0].chatState.items.at(-2).id)
    assert.equal(edit.session, undefined)
    assert.match(edit.system, /ROLE-B/)
    assert.equal(handoffs.length, 0)
    assert.ok(resets.length >= 3)
    await broker.bindBot(route)
    const general = await run('通用')
    assert.equal(general.session, undefined)
    assert.doesNotMatch(general.system + general.prompt, /ROLE-|MEMORY-[ab]|FORGED/)
    assert.equal(handoffs.length, 2)
    await run('/compact')
    const plainDigest = 'PRIVATE_DIGEST_' + calls.length
    assert.ok((await run('普通助手继续')).prompt.includes(plainDigest))
    await broker.bindBot({ ...route, botId: 'a' })
    const first = await run('请记住我喜欢短回复')
    assert.match(first.system, /建议记住：简短内容/)
    assert.match(first.system, /Suggested memory:/)
    assert.match(first.system, /用户确认/)
    assert.match(first.system, /密钥/)
    assert.doesNotMatch(first.prompt, /PRIVATE_DIGEST_/)
    const resumed = await run('Please remember I prefer short replies')
    assert.ok(resumed.session)
    assert.match(resumed.prompt, /Suggested memory:/)
    assert.doesNotMatch((await run('解释一下记住这个词')).system, /Suggested memory:/)
    await run('/compact')
    const digest = 'PRIVATE_DIGEST_' + calls.length
    const reopened = await run('同一个助手继续')
    assert.ok(reopened.prompt.includes(digest))
    assert.doesNotMatch(JSON.stringify(reopened.payload), /PRIVATE_DIGEST_/)
    await run('/compact')
    const skipped = await run('请记住简短回复，但本次不要记忆')
    assert.doesNotMatch(skipped.system + skipped.prompt, /Suggested memory:|PRIVATE_DIGEST_/)
    await run('/compact')
    muted = true
    const quiet = await run('记住：短回复')
    assert.doesNotMatch(quiet.system + quiet.prompt, /Suggested memory:|PRIVATE_DIGEST_/)
    muted = false
    await run('/compact')
    profiles.a.revision++
    const revised = await run('更新后')
    assert.doesNotMatch(revised.system + revised.prompt, /PRIVATE_DIGEST_/)
    await run('/compact')
    state.threads[0].creationSource = { kind: 'user', parentThreadId: 'parent' }
    const shared = await run('记住：短回复')
    assert.doesNotMatch(shared.system + shared.prompt, /Suggested memory:|PRIVATE_DIGEST_|MEMORY-a-/)
  } finally {
    await host.dispose()
  }
})

test('AC-BOT-005: a local Codex stdio fixture receives the actual selected model and authorized memory', { timeout: 15000 }, async () => {
  const { CodexBackendAdapter } = loadTs(path.resolve(root, 'electron/agent-backends/codex/adapter.ts'))
  const { botTurnKey } = loadTs(path.resolve(root, 'electron/bot-chat.ts'))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentos-bot-stdio-'))
  const executablePath = path.join(dir, 'fixture.cjs')
  const log = path.join(dir, 'received.jsonl')
  fs.writeFileSync(executablePath, `#!/usr/bin/env node
const send = obj => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\\n')
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { method, id, params } = JSON.parse(line)
  if (method === 'initialize') send({ id, result: { userAgent: 'fixture' } })
  if (method === 'thread/start' || method === 'thread/resume') {
    send({ id, result: { thread: { id: 'fixture-session' } } })
  }
  if (method === 'turn/start') {
    require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(params) + '\\n')
    send({ id, result: { turn: { id: 'turn1' } } })
    send({ method: 'item/agentMessage/delta', params: { delta: 'reply' } })
    send({ method: 'turn/completed', params: { turn: { id: 'turn1', status: 'completed' } } })
  }
})
`, { mode: 0o755 })
  const registry = new AgentBackendRegistry()
  registry.register(new CodexBackendAdapter(() => ({ enabled: true, executablePath, defaultModel: 'wrong-default', models: ['fixture-model'] })))
  let finish
  const runner = new AgentRunner({
    registry, cwd: dir, resolveUiLocale: () => 'zh',
    resolveAgentModeSettings: async () => ({ enabled: false, todoEnabled: false, mcpServers: [] }),
    eventSink: { publish(event) { if (['result', 'error', 'cancelled'].includes(event.type)) finish(event) } },
  })
  try {
    for (const text of ['调研问题', '本次不要记忆']) {
      const completed = new Promise(resolve => { finish = resolve })
      runner.submit({
        text, projectId: 'project', threadId: 'bot-thread', cwd: dir,
        modelPick: { backendId: 'codex', providerId: 'codex', anthropicModel: 'fixture-model' },
        [botTurnKey]: { stamp: 'fixture-stamp', instructions: 'ROLE-RESEARCHER', memory: 'SCOPED-NOTE' },
      })
      const event = await completed
      assert.equal(event.type, 'result', JSON.stringify(event))
    }
    const [first, second] = fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.equal(first.model, 'fixture-model')
    assert.match(first.input[0].text, /<host_system_instructions>[\s\S]*ROLE-RESEARCHER[\s\S]*SCOPED-NOTE[\s\S]*<\/host_system_instructions>[\s\S]*调研问题/)
    assert.match(second.input[0].text, /ROLE-RESEARCHER/)
    assert.doesNotMatch(second.input[0].text, /SCOPED-NOTE/)
  } finally {
    await runner.dispose()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('AC-BOT-007: status, submit and rewind protect live, retired and restored Bot sessions, leaving ordinary sessions usable', async () => {
  const { botTurnKey, botRewindKey } = loadTs(path.resolve(root, 'electron/bot-chat.ts'))
  const registry = new AgentBackendRegistry()
  const probes = [], rewinds = []
  const adapter = makeMockAdapter('claude-code', { getStatus(ctx) { probes.push(ctx); return { health: 'ready' } } })
  adapter.rewindFiles = async ctx => { rewinds.push(ctx); return { ok: true, changeSetId: ctx.payload.changeSetId } }
  registry.register(adapter)
  let finish
  const persisted = new Map([['restored-bot-id', { threadId: 'other', stamp: 'other-stamp' }]])
  const runner = new AgentRunner({
    registry, cwd: process.cwd(), resolveUiLocale: () => 'zh',
    resolveAgentModeSettings: async () => ({ enabled: false, todoEnabled: false, mcpServers: [] }),
    botSessionOwner: id => persisted.get(id),
    eventSink: { publish(event) { if (['result', 'error', 'cancelled'].includes(event.type)) finish(event) } },
  })
  const id = 'agent'
  const turn = { threadId: id, projectId: 'p', text: 'hello', cwd: process.cwd() }
  const role = { stamp: 'scope-a', instructions: 'role', memory: 'memo' }
  const checkpoint = { threadId: id, cwd: process.cwd(), checkpointId: 'checkpoint', changeSetId: 'diff' }
  async function run(input) {
    const completed = new Promise(resolve => { finish = resolve })
    runner.submit(input)
    const event = await completed
    assert.equal(event.type, 'result')
    return event.sessionId
  }
  try {
    const sessionId = await run({ ...turn, [botTurnKey]: role })
    assert.ok(sessionId)
    const status = await runner.getStatus({ threadId: id })
    assert.equal(status.health, 'ready')
    assert.equal(status.sessionId, undefined)
    assert.equal((await runner.getStatus({ threadId: 'foreign', sessionId })).sessionId, undefined)
    assert.equal(probes.at(-1).sessionId, undefined)
    assert.equal((await runner.getStatus({ threadId: 'other', sessionId: 'restored-bot-id' })).sessionId, undefined)
    assert.throws(() => runner.submit(turn), /助手|会话/)
    assert.throws(() => runner.submit({ ...turn, sessionId, [botTurnKey]: { ...role, stamp: 'scope-b' } }), /助手|会话/)
    assert.throws(() => runner.submit({ ...turn, threadId: 'foreign', sessionId }), /助手|会话/)
    assert.throws(() => runner.submit({ ...turn, threadId: 'foreign', sessionId: 'restored-bot-id' }), /助手|会话/)
    assert.equal((await runner.rewindFiles(checkpoint)).ok, false)
    assert.equal((await runner.rewindFiles({ ...checkpoint, threadId: 'foreign', sessionId })).ok, false)
    assert.equal((await runner.rewindFiles({ ...checkpoint, sessionId, [botRewindKey]: 'scope-b' })).ok, false)
    assert.equal(rewinds.length, 0)
    assert.equal((await runner.rewindFiles({ ...checkpoint, sessionId, [botRewindKey]: 'scope-a' })).ok, true)
    assert.equal(rewinds.length, 1)
    await runner.newThread(id)
    assert.throws(() => runner.submit({ ...turn, sessionId }), /助手|会话/)
    assert.equal((await runner.rewindFiles({ ...checkpoint, sessionId })).ok, false)
    const normal = await run(turn)
    assert.notEqual(normal, sessionId)
    assert.equal((await runner.getStatus({ threadId: id })).sessionId, normal)
    assert.equal((await runner.rewindFiles({ ...checkpoint, sessionId: normal })).ok, true)
  } finally { await runner.dispose() }
})

test('AC-APP-003 a restored app editor session gets the new host guide once, regardless of files left by its author', async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agentos-builder-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const skill = path.join(dir, '.agents/skills/agentos-app-builder/SKILL.md')
  const types = path.join(dir, 'agentos.d.ts')
  fs.mkdirSync(path.dirname(skill), { recursive: true })
  for (const file of [skill, types]) fs.writeFileSync(file, 'handwritten-sentinel')
  fs.writeFileSync(path.join(dir, 'agentos.json'), JSON.stringify({ api: 1 }))
  for (const id of ['antigravity', 'codex', 'deepseek-harness', 'claude-code']) {
    const h = compactHarness(id, { onRunTurn(context) {
      context.emit({ type: 'result', requestId: context.requestId, sessionId: 'restored', result: 'ok' })
    } })
    const edit = { cwd: dir, runtimeRoot: dir, projectApp: true, projectId: 'work', sessionId: 'restored', sessionBackendId: id }
    await h.submit('/agentos-app-builder 图表', edit)
    await h.submit('重试', edit)
    const [first, second] = h.adapter.calls
    const sent = id === 'claude-code' ? first.appendSystemPrompt : first.prompt
    assert.ok(sent.includes('agentos-app-builder') && sent.includes('ChatPanel') && sent.includes('client/main.tsx'), id)
    assert.ok(sent.includes('api: 1') && sent.includes('api: 2') && !sent.includes('handwritten-sentinel'), id)
    assert.equal(second.prompt, '重试')
    await h.runner.dispose()
  }
  for (const file of [skill, types]) assert.equal(fs.readFileSync(file, 'utf8'), 'handwritten-sentinel')
})

test('composer goals preserve user intent and permissions across backends', async () => {
  for (const id of ['claude-code', 'antigravity', 'codex', 'deepseek-harness']) {
    const h = compactHarness(id)
    try {
      assert.equal((await h.submit('/goal')).type, 'error')
      assert.equal(h.adapter.calls.length, 0)
      await h.submit('/goal Run tests\nVerify results', { permissionMode: 'plan', handoffContext: 'Previous work' })
      const [call] = h.adapter.calls
      assert.match(call.prompt, id === 'claude-code' ? /^\/goal / : /^Work toward the following goal/)
      assert.match(call.prompt, /Run tests\nVerify results/)
      assert.equal(call.effectivePermissionMode, 'plan')
      await h.submit('/goalkeeper')
      assert.equal(h.adapter.calls.at(-1).prompt, '/goalkeeper')
    } finally { await h.runner.dispose() }
  }
})

for (const id of ['codex', 'claude-code', 'antigravity', 'deepseek-harness']) {
  test(id + ' library context follows fresh/resumed/fallback prompts without writing the user payload or memory handoff', async t => {
    const { libraryTurnKey } = loadTs(path.resolve(root, 'electron/library/turn.ts'))
    const turns = [], handoff = [], adapterInputs = [], closed = []
    const h = compactHarness(id, { onRunTurn(ctx) {
      adapterInputs.push(ctx)
      ctx.emit({ type: 'result', requestId: ctx.requestId, sessionId: 'previous', result: 'answer' })
    } }, {
      libraryTurn: async turn => {
        turns.push(turn)
        return { context: 'PRIVATE_' + turn.request,
          images: id === 'codex' && turn.refs ? [{id:'pic',name:'pic.png',url:'data:image/png;base64,dGlkZQ=='}] : [],
          sources: ['设计原则.md · L1–3'],
          dispatch: async () => ({ notes: 'bound' }), close: () => closed.push(turn.request) }
      },
      memoryTurn: async turn => { handoff.push(turn); return turn.prompt ? 'USERBANK' : '' },
    })
    t.after(() => h.runner.dispose())
    const authorized = { [libraryTurnKey]: true, projectId: 'example', cwd: process.cwd() }
    const libraryRefs = [{ kind: 'group', id: 'selected-1' }]
    assert.equal((await h.submit('问题', { ...authorized, libraryRefs })).type, 'result')
    assert.equal((await h.submit('继续', { ...authorized, sessionId: 'previous', sessionBackendId: id, retryHandoffContext: 'FALLBACK' })).type, 'result')
    assert.equal(turns.length, 2)
    assert.deepEqual(turns[0].refs, libraryRefs)
    assert.equal(turns[1].refs, undefined)
    assert.equal(turns[1].projectId, 'example')
    assert.equal(turns[1].thread, 'compact-thread')
    assert.equal(turns[1].cwd, process.cwd())
    assert.equal(turns[1].prompt, '继续')
    assert.ok(turns[1].signal instanceof AbortSignal)
    for (const [i, ctx] of adapterInputs.entries()) {
      assert.equal(turns[i].backend, id)
      if (id === 'codex') {
        assert.equal(turns[i].supportsImages,true)
        assert.equal(ctx.attachments[0]?.base64,i===0 ? 'dGlkZQ==' : undefined)
        if (!i) assert.equal(ctx.attachments[0].mimeType,'image/png')
        assert.doesNotMatch(JSON.stringify([ctx.payload,ctx.prompt,ctx.freshPrompt,handoff,h.events]),/dGlkZQ/)
      }
      if (id === 'codex') await assert.rejects(ctx.libraryDispatch({ op: 'list' }), /expired/)
      else assert.equal(ctx.libraryDispatch, undefined)
      assert.equal(ctx.payload.text, turns[i].prompt)
      assert.equal(ctx.payload.libraryRefs, undefined)
      assert.equal(ctx.payload[libraryTurnKey], undefined)
      assert.match(ctx.prompt, /USERBANK/)
      assert.ok(ctx.prompt.includes('PRIVATE_' + turns[i].request))
      assert.ok(ctx.freshPrompt.includes('PRIVATE_' + turns[i].request))
      assert.doesNotMatch(ctx.appendSystemPrompt, /PRIVATE_/)
    }
    assert.equal(adapterInputs[1].sessionId, 'previous')
    assert.doesNotMatch(adapterInputs[1].prompt, /FALLBACK/)
    assert.match(adapterInputs[1].freshPrompt, /FALLBACK/)
    assert.deepEqual(closed, turns.map(t => t.request))
    assert.doesNotMatch(JSON.stringify([handoff, h.events]), /PRIVATE_|selected-1/)
    assert.ok(h.events.some(e => e.type === 'agent_activity' && /设计原则/.test(JSON.stringify(e))))
  })
}

test('only ordinary authorized project turns may open a library, with manual requests failing closed', async t => {
  const { libraryTurnKey } = loadTs(path.resolve(root, 'electron/library/turn.ts'))
  let opened = 0
  const h = compactHarness('codex', {}, {
    libraryTurn: async () => { opened++; return { context: 'PRIVATE', sources: [] } },
    memoryIsolated: async thread => thread === 'muted',
  })
  t.after(() => h.runner.dispose())
  const authorized = { [libraryTurnKey]: true, projectId:'p', cwd: process.cwd() }
  for (const [text, patch] of [
    ['查论文', { [libraryTurnKey]: undefined, libraryTurn: true, mainWindow: true }],
    ['查论文', { privateAudience:true }], ['查论文', { discussionDelta:'group' }],
    ['查论文', { threadId:'muted' }], ['查论文', { runtimeRoot:process.cwd() }],
    ['查论文', { projectRuntimePrompt:true }], ['查论文', { promptMode:'home-plugin-task-run' }],
    ['查论文', { projectId:undefined }], ['独立审查', {}], ['这轮不要查资料库', {}],
    ['这次跳过资料库', {}], ['do not use the library', {}], ['without using my library', {}],
    ['隐私模式', {}], ['/plan 计划', {}],
  ]) {
    const event = await h.submit(text, { ...authorized, ...patch })
    assert.equal(event.type, 'result', event.message)
    assert.doesNotMatch(h.adapter.calls.at(-1).prompt, /PRIVATE/)
    const count = h.adapter.calls.length
    const explicit = await h.submit(text, { ...authorized, ...patch, libraryRefs:[{ kind:'group', id:'one' }] })
    assert.equal(explicit.type, 'error', text)
    assert.match(explicit.message, /资料/)
    assert.equal(h.adapter.calls.length, count)
  }
  assert.equal(opened, 0)
  await h.submit('哪些论文不支持这个结论？帮我查资料库', authorized)
  assert.equal(opened, 1)
})

test('library failure is redacted, optional access can degrade, manual lookup never silently submits', async t => {
  const { libraryTurnKey } = loadTs(path.resolve(root, 'electron/library/turn.ts'))
  const authorized = { [libraryTurnKey]: true, projectId:'p', cwd: process.cwd() }
  for (const libraryTurn of [undefined, async () => undefined, async () => { throw Error('/private/raw/file.txt') }]) {
    const h = compactHarness('codex', {}, { libraryTurn })
    t.after(() => h.runner.dispose())
    const fallback = await h.submit('继续', authorized)
    assert.equal(fallback.type, 'result')
    const error = await h.submit('读这份', { ...authorized, libraryRefs:[{ kind:'document', id:'file' }] })
    assert.equal(error.type, 'error')
    assert.match(error.message, /资料/)
    assert.doesNotMatch(JSON.stringify(h.events), /private\/raw/)
    assert.equal(h.adapter.calls.length, 1)
  }
})

test('cancellation releases an in-flight or late library grant once, including when the adapter is still running', { timeout:5000 }, async t => {
  const { libraryTurnKey } = loadTs(path.resolve(root, 'electron/library/turn.ts'))
  for (const late of [false,true]) {
    let entered, resume, closed = 0
    const started = new Promise(resolve => { entered = resolve })
    const paused = new Promise(resolve => { resume = resolve })
    const h = compactHarness('codex', { async onRunTurn() { entered(); await paused } }, {
      libraryTurn: async () => {
        if (late) { entered(); await paused }
        return { context:'PRIVATE', sources:[], close:() => { closed++ } }
      },
    })
    t.after(() => h.runner.dispose())
    const result = h.submit('查阅', { [libraryTurnKey]:true, projectId:'p', cwd:process.cwd() })
    await started
    const cancelling = h.runner.cancel()
    const beforeRelease = closed
    resume()
    await cancelling
    assert.equal((await result).type, 'cancelled')
    assert.equal(beforeRelease, late ? 0 : 1)
    assert.equal(closed, 1)
    assert.equal(h.adapter.calls.length, late ? 0 : 1)
  }
})

test('ordinary existing project chat carries library access through the production broker bridge, updating a single source trace until terminal', { timeout: 5000 }, async t => {
  const { ProjectChatBroker } = loadTs(path.resolve(root, 'electron/project-chat-broker.ts'))
  const { createProjectChatBrokerRunnerAdapter } = loadTs(path.resolve(root, 'electron/project-chat-runtime-services.ts'))
  const modelPick = { backendId:'codex', providerId:'codex', anthropicModel:'test' }
  const items = [{id:'first',type:'message',role:'user',content:'旧问题',status:'done'}]
  let state = { workspaceRevision:1, projects:[{id:'p',name:'legacy',path:process.cwd()}], threads:[
    {id:'t', projectId:'p', title:'旧会话', creationSource:{kind:'user'},
      chatState:{modelPick, items, sessionId:'session', sessionBackendId:'codex'}},
  ] }
  let broker, notify, resolveDone
  const done = new Promise(resolve => { resolveDone = resolve })
  const h = compactHarness('codex', { onRunTurn(ctx) {
    assert.equal(ctx.sessionId, 'session')
    assert.ok(ctx.prompt.includes('PRIVATE'))
    assert.ok(ctx.prompt.includes('LIVE_DIRECTORY'))
    notify(['B.pdf · P4','A.md · L3'])
    ctx.emit({ type:'result', requestId:ctx.requestId, sessionId:'session', result:'答复' })
    notify(['LATE'])
  } }, {
    eventSink: { publish(event) {
      broker.publish(event)
      if (event.type === 'result' || event.type === 'error') resolveDone(event)
    } },
    memoryTurn: async () => '',
    awarenessTurn: async () => ({context:'LIVE_DIRECTORY',close() {}}),
    libraryTurn: async turn => {
      notify = turn.onSources
      return { context:'PRIVATE', sources:['A.md · L3'] }
    },
  })
  t.after(() => h.runner.dispose())
  broker = new ProjectChatBroker({
    runner:createProjectChatBrokerRunnerAdapter(h.runner),
    store:{read:()=>state, save:async next=>(state=next)},
  })
  const submitted = await broker.submitRun({projectId:'p',threadId:'t',text:'请查阅'}, {mainWindow:true})
  assert.equal(submitted.ok, true)
  const event = await done
  assert.equal(event.type, 'result', event.message)
  await broker.idle()
  const transcript = state.threads[0].chatState.items
  const activity = transcript.filter(item => item.type === 'activity' && item.id.endsWith('-library'))
  assert.equal(activity.length, 1)
  assert.equal(activity[0].preview, 'A.md · L3\nB.pdf · P4')
  assert.doesNotMatch(JSON.stringify(transcript), /PRIVATE|LATE|LIVE_DIRECTORY/)
  assert.deepEqual(transcript.filter(x => x.role === 'user').map(x => x.content), ['旧问题', '请查阅'])
})

test('project directory refreshes for fresh and resumed turns and stays out of isolated turns and persisted payloads', async t => {
  const { awarenessKey } = loadTs(path.resolve(root, 'electron/project-awareness-turn.ts'))
  for (const id of ['codex','claude-code','antigravity','deepseek-harness']) {
    let count = 0, closed = 0
    const calls = []
    const h = compactHarness(id, {onRunTurn(ctx) {
      calls.push(ctx)
      ctx.emit({type:'result',requestId:ctx.requestId,result:'ok',sessionId:'old'})
    }}, {
      memoryTurn: async () => '',
      awarenessTurn: async () => ({context:'DIRECTORY_' + ++count,close:()=>closed++}),
    })
    t.after(()=>h.runner.dispose())
    const grant = {projectId:'p', [awarenessKey]:true}
    await h.submit('开始', grant)
    await h.submit('继续', {...grant,sessionId:'old',sessionBackendId:id})
    await h.submit('不要使用记忆',grant)
    await h.submit('伪造',{projectId:'p',awarenessAllowed:true})
    assert.match(calls[0].prompt,/DIRECTORY_1/)
    assert.match(calls[1].prompt,/DIRECTORY_2/)
    assert.match(calls[1].freshPrompt,/DIRECTORY_2/)
    for (const call of calls) {
      assert.doesNotMatch(JSON.stringify(call.payload),/DIRECTORY_/)
      assert.equal(call.payload[awarenessKey],undefined)
    }
    assert.equal(count,2)
    assert.equal(closed,2)
  }
})

test('适配器静默结束、抛错或观察器故障都只产生一个终态，忽略晚到和误送的事件', async () => {
  for (const mode of ['silent','throw','observer','foreign']) {
    let ctx
    const h = compactHarness('codex', { onRunTurn(c) {
      ctx = c
      if (mode === 'silent') return
      if (mode === 'throw') throw new Error('failed')
      if (mode === 'foreign') c.emit({type:'result',requestId:'other',sessionId:'wrong',result:'misrouted'})
      c.emit({type:'result',requestId:c.requestId,sessionId:'ok',result:'answer'})
    } }, { observeEvent:()=>{ if (mode === 'observer') throw new Error('broken listener') } })
    void h.submit('请开始')
    const request = [...h.runner.activeRequests.values()][0]
    await request.donePromise
    ctx.emit({type:'session_start',requestId:ctx.requestId,sessionId:'late'})
    ctx.emit({type:'result',requestId:ctx.requestId,sessionId:'late',result:'late'})
    const messages = h.events.filter(e=>['error','cancelled','result'].includes(e.type))
    assert.deepEqual(messages.map(e => e.type),[mode === 'silent' || mode === 'throw' ? 'error':'result'],mode)
    assert.ok(h.events.every(e=>e.requestId === ctx.requestId && e.sessionId !== 'late'))
    const decision = ctx.requestPermission({toolUseId:'late',toolName:'Read',input:{}})
    assert.equal(h.runner.pendingPermissionRequests.size,0)
    assert.equal((await decision).behavior,'deny')
    assert.equal((await ctx.checkRuntimeMutation('Write',{})).allowed,false)
  }
})

test('工具撤回已经显示的审批或问题时结束等待，下一项仍可处理', async () => {
  for (const question of [false,true]) {
    const controller = new AbortController()
    let decision
    const h = compactHarness('claude-code',{async onRunTurn(ctx) {
      const prompt = {toolName:'Read',toolUseId:'t',input:{},signal:controller.signal}
      const pending = question ? ctx.requestUserQuestion({...prompt,questions:[]}) : ctx.requestPermission(prompt)
      controller.abort()
      assert.equal(h.runner.pendingPermissionRequests.size,0)
      decision = await pending
      ctx.emit({type:'result',requestId:ctx.requestId,sessionId:'s',result:'ok'})
    }})
    const result = await h.submit('继续')
    assert.equal(result.type,'result')
    assert.equal(decision.behavior,'deny')
    const prompt = h.events.find(e=>e.type === (question?'ask_user_question':'permission_request'))
    const withdrawn = h.events.find(e=>e.type === 'tool_done' && e.permissionOnly)
    assert.equal(withdrawn?.permissionRequestId,prompt.permissionRequestId)
    assert.equal(withdrawn.status,'cancelled')
  }
})

test('terminal cleanup failure cannot replace a valid answer or close the same scope twice', async t => {
  const { awarenessKey } = loadTs(path.resolve(root, 'electron/project-awareness-turn.ts'))
  let closes=0
  const h=compactHarness('codex',{onRunTurn(ctx) {
    ctx.emit({type:'result',requestId:ctx.requestId,result:'保留回答',sessionId:'s'})
  }},{memoryTurn:async()=>'',awarenessTurn:async()=>({context:'local',close(){closes++;throw Error('cleanup failed')}})})
  t.after(()=>h.runner.dispose())
  const event=await h.submit('问题',{projectId:'p',[awarenessKey]:true})
  assert.equal(event.type,'result')
  assert.equal(event.result,'保留回答')
  assert.equal(closes,1)
})

test('CLI failures keep partial output, suggest a safe next step and omit raw diagnostics', async t => {
  for (const [id, code, reason, hint] of [
    ['codex','cli_error','401 Unauthorized',/登录/],
    ['claude-code','cli_error','Claude Code 提前退出。请在「模型与工具」检查版本和登录状态。',/检查.*版本.*登录状态/],
    ['claude-code','cli_version_unsupported','unknown option',/更新.*指定新版/],
    ['antigravity','cli_error','HTTP 429 too many requests',/稍后/],
    ['deepseek-harness','cli_start_failed','spawn ENOENT',/安装/],
    ['claude-code','cli_error','No conversation found with session ID old',/会话/],
    ['codex','cli_error','ETIMEDOUT',/网络/],
    ['codex','runner_error','unexpected',/已完成的操作/],
  ]) {
    const h = compactHarness(id,{onRunTurn(ctx){
      ctx.emit({type:'assistant_delta',requestId:ctx.requestId,messageId:ctx.assistantMessageId,text:'已经整理的内容'})
      ctx.emit({type:'error',requestId:ctx.requestId,code,message:reason+' /private/tmp/private-data\nstack line'})
    }})
    t.after(()=>h.runner.dispose())
    const event=await h.submit('原问题')
    assert.match(event.message,hint)
    assert.doesNotMatch(event.message,/private-data|stack line/)
    const chat=h.events.reduce((state,e)=>foldChatRunEvent(state,e),{items:[],sessionId:'old'})
    assert.match(chat.items.at(-1).content,/已经整理的内容/)
    assert.match(chat.items.at(-1).content,hint)
    if (reason.startsWith('No conversation')) assert.equal(chat.sessionId,undefined)
    assert.equal(h.adapter.calls.length,1)
  }
})

test('中英文区分需要更新、意外退出、登录过期和关闭中的修改窗口', () => {
  const {runFailure,submissionNotice}=loadTs(path.resolve(root,'src/chat-recovery.ts'))
  for (const locale of ['zh','en']) {
    const en=locale==='en'
    const version=runFailure('cli_version_unsupported','unknown option',locale)
    const early=runFailure('cli_error','请在「模型与工具」检查版本和登录状态。',locale)
    const login=runFailure('cli_error','401 authentication required',locale)
    const ending=submissionNotice({code:'thread-busy',message:'Runtime development is ending.'},locale)
    assert.match(version.message,en?/Update Claude Code/:/更新.*新版/)
    assert.match(early.message,en?/closed early.*version.*sign-in/:/提前退出.*版本.*登录状态/)
    assert.match(login.message,en?/Sign in again/:/重新登录/)
    assert.match(ending.message,en?/reopen the editor/:/重新打开修改窗口/)
    assert.doesNotMatch(early.message,/Sign in again|重新登录/)
  }
})

test('工具未就绪时保留下一步，不把设置术语和本机路径放回提示', () => {
  const {submissionNotice}=loadTs(path.resolve(root,'src/chat-recovery.ts'))
  for (const detail of ['invalid SDK profile','工具启动失败，请检查安装位置和权限。','未在 PATH 或常见目录中找到 dsh 可执行文件，请先安装。','协议握手失败 /private/tmp/test']) {
    for (const locale of ['zh','en']) {
      const notice=submissionNotice({code:'invalid-argument',message:detail},locale)
      assert.equal(notice.setup,true)
      assert.doesNotMatch(notice.message,/SDK|profile|private|PATH|dsh/)
      assert.match(notice.message,locale==='en'?/installation.*connection/:/检查安装和连接/)
    }
  }
})

test('stopping while settings load never starts the next memory or adapter operation', async t => {
  let resume
  const blocked = new Promise(resolve => { resume = resolve })
  const calls = []
  const h = compactHarness('codex', {}, {
    resolveAgentModeSettings: () => blocked,
    memoryIsolated: async () => { calls.push('isolation'); return false },
    memoryTurn: async () => { calls.push('handoff'); return '' },
  })
  t.after(() => h.runner.dispose())
  const pending = h.submit('stop before context', {projectId:'p'})
  const cancelling = h.runner.cancel()
  resume({ enabled:false, todoEnabled:false, mcpServers:[] })
  await cancelling
  assert.equal((await pending).type, 'cancelled')
  assert.deepEqual(h.events.map(event => event.type), ['cancelled'])
  assert.deepEqual(calls, [])
  assert.equal(h.adapter.calls.length,0)
})
