/**
 * Isolated Electron check. Only compiled renderer/preload bundles are loaded.
 * No system mic, global shortcuts, user projects or provider accounts. Only --mcp --live-mcp allows public demo traffic.
 */
const { app, BrowserWindow, ipcMain, session } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const ts = require('typescript')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')

const root = path.resolve(__dirname, '..')
const paletteChecks = process.argv.includes('--palette')
const liveChecks = process.argv.includes('--gemini-live')
let liveFixture
const websiteChecks = process.argv.includes('--website-bindings')
const memoryChecks = process.argv.includes('--memory')
const mcpChecks = process.argv.includes('--mcp')
let mcpFixture
const toolChecks = process.argv.includes('--cli-tools')
let toolFixture
const modelChecks = mcpChecks || toolChecks || process.argv.includes('--shared-models')
const sdkChecks = process.argv.includes('--sdk')
const dev = sdkChecks || process.argv.includes('--dev-fixture')
const sequenceChecks = process.argv.includes('--sequence')
const originChecks = process.argv.includes('--voice-origin')
const discoveryChecks = process.argv.includes('--omni-discovery')
const background = process.env.AGENTOS_OMNI_BACKGROUND === '1'
const conditional = process.env.AGENTOS_OMNI_CONDITIONAL
if (conditional && (!background || !['workspace','decisions','panels','developer'].includes(conditional))) {
  throw Error('Conditional checks require a supported suite in background mode')
}
const scenarioName = process.env.AGENTOS_VOICE_SCENARIO
if (scenarioName && (!discoveryChecks || conditional !== 'workspace' || !background || dev)) {
  throw Error('Workspace scenarios require isolated, built, offscreen discovery checks')
}
const scenario = scenarioName
  ? require('./omni/workspace/suite.cjs').scenario(scenarioName, process.env.AGENTOS_VOICE_MODE)
  : undefined
if (background) {
  app.dock?.hide()
  if (process.platform === 'darwin') app.setActivationPolicy('accessory')
  const allowed = new Set(['--omni-discovery', '--sdk', '--dev-fixture', '--sequence', '--voice-origin', '--project-chat'])
  if (process.argv.slice(2).some(arg => !allowed.has(arg))) {
    console.error('This fixture requires visible windows. Background run refused.')
    app.exit(2)
  }
  app.on('browser-window-focus', () => {
    console.error('Background verification must not take focus.')
    app.exit(2)
  })
}
const broker = (liveChecks && !process.argv.includes('--legacy-live')) || mcpChecks || memoryChecks || websiteChecks || originChecks || discoveryChecks || process.argv.includes('--project-chat')
const discoveryLog = { commands: [], receipts: [], saves: [], navigations: [] }
let discovery
let rearrange
const brokerWrites = [], applications = []
const renderer = path.join(root, dev ? 'test-results/voice-reliability/dev' : 'dist')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agentos-voice-test-'))
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.commandLine.appendSwitch('disable-background-networking')
const out = path.resolve(process.env.VOICE_TEST_OUTPUT || (memoryChecks && path.join(root, 'test-results/userbank/ui')) || (mcpChecks && path.join(root, 'test-results/mcp-connections')) || path.join(root, 'test-results/voice-reliability', paletteChecks ? 'command-window' : websiteChecks ? 'website-connections' : liveChecks ? 'gemini-live' : sdkChecks ? 'sdk' : sequenceChecks ? 'sequence' : originChecks ? 'voice-origin-windows' : broker ? 'project-chat-windows' : dev ? 'dev-windows' : 'windows'))
fs.mkdirSync(out, { recursive: true })

// Match CommonJS caching so circular dependencies see the in-progress exports.
const modules = new Map()
function load(file) {
  const filename = path.resolve(root, file)
  if (modules.has(filename)) return modules.get(filename)
  const localRequire = createRequire(filename)
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  })
  const exports = {}
  modules.set(filename, exports)
  Function('exports', 'require', outputText)(exports, (name) => {
    if (name.startsWith('.') && !name.endsWith('.json')) {
      // Explicit ESM dependencies also need transpilation under Electron 30.
      const source = /\.(?:mjs|js|ts)$/.test(name) ? name : name + '.ts'
      return load(path.resolve(path.dirname(filename), source))
    }
    return localRequire(name)
  })
  return exports
}

const { DESKTOP_INVOKE_CHANNELS: invoke, DESKTOP_EVENT_CHANNELS: events } = load('src/desktop-seam.ts')
const { VoiceCommandGate } = load('electron/voice-command-gate.ts')
const { VoiceShortcutRegistration } = load('electron/voice-shortcut.ts')
const { applyApprovedMcpSwitch, buildAgentMcpApprovalVersions } = load('electron/agent-mode-settings-store.ts')
const { DesktopPreferencesStore } = load('electron/desktop-preferences-store.ts')
const { ClaudeAgentSettingsStore } = load('electron/claude-agent-settings.ts')
const { bindSpeechOwner, hideSpeechWindow } = load('electron/speech-window.ts')
const { MacSpeechRecognitionService } = load('electron/speech-recognition.ts')
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const js = (win, source) => win.webContents.executeJavaScript(source, true)
const value = (win, selector) => js(win, 'document.querySelector(' + JSON.stringify(selector) + ')?.value')
const count = (win, selector) => js(win, 'document.querySelectorAll(' + JSON.stringify(selector) + ').length')
const body = (win) => js(win, 'document.body.innerText')
async function until(check, description, timeout = 12000) {
  const end = Date.now() + timeout
  do {
    if (await check()) return
    await wait(40)
  } while (Date.now() < end)
  throw new Error('Timed out waiting for ' + description)
}
const click = async (win, selector) => {
  await until(() => count(win, selector), selector)
  await js(win, 'document.querySelector(' + JSON.stringify(selector) + ').click()')
}
async function setValue(win, selector, text) {
  await js(win, '(' + ((selector, text) => {
    const input = document.querySelector(selector)
    const prop = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')
    prop.set.call(input, text)
    input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  }).toString() + ')(' + JSON.stringify(selector) + ',' + JSON.stringify(text) + ')')
}
async function capture(win, name) {
  await wait(100)
  const image = await win.webContents.capturePage()
  assert.ok(!image.isEmpty())
  fs.writeFileSync(path.join(out, name + '.png'), (toolChecks || mcpChecks || memoryChecks ? image.resize({width:win.getContentSize()[0]}) : image).toPNG())
}

const fixtures = [
  ['thread-news', '早会', 6], ['thread-a', '日报', 5], ['thread-b', '周报', 4], ['thread-c', '周报', 3],
]
const pick = { providerId: 'provider-a', anthropicModel: 'MiniMax-M2' }
let workspace = {
  ...load('src/chat-workspace-persistence.ts').createDefaultChatWorkspaceState(),
  activeProjectId: 'p1', activeThreadId: 'thread-a',
  projects: [['p1', '项目甲'], ['p2', '项目乙']].map(([id, name]) =>
    ({ id, name, path: path.join(profile, id), createdAt: 1, updatedAt: 1 })),
  threads: fixtures.map(([id, title, updatedAt]) => ({
    id, projectId: 'p1', title, createdAt: 1, updatedAt, creationSource: { kind: 'user' },
    chatState: { model: pick.anthropicModel, modelPick: pick, items: [
      { id: id + '-message', type: 'message', role: 'user', status: 'done', content: title, createdAt: 1 },
    ] },
  })),
  sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: ['p1','p2'] },
}
if (liveChecks) {
  const project = workspace.projects[0]
  project.space = { folders: [{ id: 'root', path: project.path, name: project.name }],
    home: { root: project.path, appId: 'fixture', enabled: true }, allowNewChat: true }
}
const agentSettings = {
  enabled: true, todoEnabled: true, user: '', identity: '', mcpServerOverrides: { repo: { enabled: true } },
  skillModelOverrides: {}, mcpToolPolicies: {}, mcpServerProbeCache: {},
  mcpServers: ['repo-pro', 'repo'].map((name) => ({ name, enabled: true, command: name, transport: 'stdio',
    args: [], cwd: '', env: {}, headers: {}, url: '', alwaysLoad: false })),
}
const skills = ['日报增强', '日报'].map((title, index) => ({
  title, command: 'report' + index, description: title + '技能', path: '/fixture/' + title + '/SKILL.md',
  relativePath: title + '/SKILL.md', scope: 'project', kind: 'skill',
}))
const settings = new ClaudeAgentSettingsStore(profile, { allowEnvConfigSource: false, safeStorage: {
  isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => b.toString(),
} })
settings.save({ configSource: 'settings', activeProviderId: 'provider-a', providers: [{
  id: 'provider-a', name: 'MiniMax', apiKey: 'fixture-secret', baseUrl: 'https://test.invalid',
  model: 'MiniMax-M2', defaultSonnetModel: 'MiniMax-M3', defaultHaikuModel: 'MiniMax-M3-fast',
}] })
const preferences = new DesktopPreferencesStore(profile)
const shortcuts = new VoiceShortcutRegistration({
  register: (shortcut) => shortcut !== 'CommandOrControl+Shift+L', unregister: () => {},
}, () => {})
shortcuts.change(preferences.read().voiceShortcut, () => {})
let releaseIntent, releaseOldAck, deliverChoice, deferOldAck = false
let main, voice, failSubmit = false, failRefresh = false, resolveFixture, countRefresh = 0, failSave = false
let statusReads = 0, settingsReads = 0
const results = [], lookups = [], commands = [], replies = [], chat = [], urls = [], operations = [], prompts = [], failures = [], passed = []
const speech = new MacSpeechRecognitionService((id) => {
  if (!main || main.isDestroyed() || main.webContents.isLoadingMainFrame()) return false
  main.webContents.send(events.onVoiceCapture, id)
  return true
})
const inject = (event) => speech.handleHelperLine(JSON.stringify(event))
let generation = 0
const fakeSpeech = {
  socket: { writable: true, end() {}, destroy() {}, write(line) {
    const { command, generation: next } = JSON.parse(line)
    if (command === 'start') { generation = next; inject({ type: 'status', status: 'listening', generation }) }
    if (command === 'cancel') inject({ type: 'status', status: 'idle', generation: ++generation })
  } },
  server: { close() {} }, socketPath: path.join(profile, 'fake.sock'),
}
speech.ensureChild = async () => { speech.helper = fakeSpeech; return fakeSpeech }
const sendVoice = (result) => {
  if (discoveryChecks) discoveryLog.receipts.push({ id: result.id, time: Date.now() })
  liveFixture?.controller.result(result)
  results.push(result)
  voice.webContents.send(events.onVoiceCommandResult, result)
}
const gate = new VoiceCommandGate((id, waiting) => {
  main.webContents.send(events.onVoiceCommandResponse, { id, action: 'cancel' })
  sendVoice({ id, status: 'failed', message: waiting ? '选择已过期' : '结果未知' })
// The workspace scenario exercises real user deliberation beyond 15s.
// Keep the production decision deadline there and the legacy short fixture elsewhere.
}, 12000, scenario ? undefined : 10000)

function handlers() {
  const { createVoiceWindowBridge, fitVoiceWindow } = load('electron/voice-window.ts')
  const adapter = {
    ...createVoiceWindowBridge({
      main: () => main, panel: () => voice,
      mainUrl: pathToFileURL(path.join(renderer, 'index.html')).href,
      panelUrl: pathToFileURL(path.join(renderer, 'voice.html')).href,
      open: () => { voice.show(); voice.focus() },
      notify: context => voice?.webContents.send(events.onVoiceContext, context),
      skills: async root => root === workspace.projects[0].path ? skills.map(skill => skill.title) : [],
      resize: height => {
        const bounds = voice.getBounds()
        const area = require('electron').screen.getDisplayMatching(bounds).workArea
        voice.setBounds(fitVoiceWindow(bounds, area, 480, height))
      },
    }),
    applyWorkspaceCommand: (_, command) => {
      const { applyWorkspaceCommand } = load('src/workspace-commands.ts')
      const outcome = applyWorkspaceCommand(workspace, command, { now: Date.now(), createProjectId: () => 'p3' })
      if (!outcome.ok) return outcome
      workspace = outcome.state
      return { ok: true, workspace }
    },
    getTokenOverview: () => ({
      tools: {}, known: {}, projects: [], models: [], days: [], unknown: 0, partial: 0, undated: 0,
      unavailable: [], loading: false,
    }),
    listRecentChats: () => ({ rows: [], more: false, loading: false, unavailable: [] }),
    getChatWorkspace: () => workspace,
    preparePersonalChat: () => {
      if (!workspace.projects.length) {
        const id = 'personal-home:default'
        workspace = { ...workspace, activeProjectId: id,
          projects: [{ id, name: '个人对话', path: path.join(profile, 'personal'), createdAt: 1, updatedAt: 1 }] }
      }
      return workspace
    },
    saveChatWorkspace: (_, state) => { workspace = state },
    validateProjectPaths: () => ({}),
    getGlobalWebSearchSettings: () => ({
      ok: true, settings: { mode: 'native', provider: 'duckduckgo', braveApiKey: '', tavilyApiKey: '', braveApiKeys: [], tavilyApiKeys: [] },
    }),
    listAgentContext: () => ({ ok: true, files: [], skills, commands: [], agents: [], instructions: [] }),
    listProjectFiles: () => ({ ok: true, files: [], nodes: [], entries: [] }),
    searchAgentKnowledge: (_, ...args) => { lookups.push(args); return { ok: true, items: [] } },
    getAgentModeStatus: (_, rootPath) => ({ ok: true, rootPath, enabled: true, todoEnabled: true, instructionFile: 'AGENTS.md', missingFiles: [] }),
    getAgentModeSettings: (_, dir) => ({ ok: true, settings: agentSettings, mcpServerVersions: buildAgentMcpApprovalVersions(dir, agentSettings) }),
    saveAgentModeSettings: (_, dir, patch) => {
      if (failSave) return { ok: false, message: 'test' }
      if (patch.mcpServerOverrides) {
        const overrides = applyApprovedMcpSwitch(dir, agentSettings, patch)
        if (!overrides) return { ok: false, code: 'mcp_changed' }
        agentSettings.mcpServerOverrides = overrides
      } else Object.assign(agentSettings, patch)
      operations.push({ dir, patch })
      if (discoveryChecks) discoveryLog.saves.push({ time: Date.now(), section: 'agent' })
      return { ok: true, settings: agentSettings }
    },
    getDesktopPreferences: () => ({ ...preferences.read(), voiceShortcutAvailable: !!shortcuts.current }),
    setDesktopPreferences: (_, patch) => {
      if (patch.voiceShortcut) {
        const ok = shortcuts.change(patch.voiceShortcut, () => preferences.save(patch))
        if (!ok) return { ...preferences.read(), voiceShortcutAvailable: false }
      } else preferences.save(patch)
      return { ...preferences.read(), voiceShortcutAvailable: !!shortcuts.current }
    },
    pickChatAttachments: () => ({ ok: true, skipped: [], attachments: [
      { id: 'fixture', path: '/fixture/草稿.md', kind: 'text', name: '草稿.md', size: 10, text: 'private fixture', preview: 'private fixture', mimeType: 'text/plain' },
    ] }),
    getSpeechRecognitionStatus: (e) => speech.getSnapshot(BrowserWindow.fromWebContents(e.sender)),
    startSpeechRecognition: (e, opts) => {
      if ((e.sender === voice.webContents) !== (opts?.consumer === 'voice-command')) {
        return { ok: false, status: 'idle', message: '录音来源与请求窗口不一致。' }
      }
      return speech.start(BrowserWindow.fromWebContents(e.sender), opts)
    },
    acknowledgeVoiceCapture: (e, id, ready) =>
      e.sender === main.webContents && speech.acknowledgeVoiceCapture(id, ready === true),
    stopSpeechRecognition: (e) => speech.stop(BrowserWindow.fromWebContents(e.sender)),
    cancelSpeechRecognition: (e) => speech.cancel(BrowserWindow.fromWebContents(e.sender)),
    submitVoiceCommand: async (event, request) => {
      assert.equal(event.sender, voice.webContents)
      const verbatim = speech.isOriginalVoiceFinal?.(voice.id, request.captureId, request.utterance, request.transcriptEdited) === true
      if (!voice.isVisible() || (request.captureId !== undefined && !speech.consumeVoiceCapture(voice.id, request.captureId))) {
        return { ok: false, message: '这段录音已失效，请重新录音或输入命令。' }
      }
      const utterance = request.utterance.trim()
      if (!gate.begin(request.id, request.mode === 'chat' ? undefined : { utterance, verbatim })) return { ok: false, message: 'busy' }
      if (discoveryChecks || originChecks || conditional) discoveryLog.commands.push({ id: request.id, time: Date.now(), verbatim })
      commands.push(request)
      main.webContents.send(events.onVoiceCommandRequest, { ...request, utterance, source: 'voice-window' })
      if (deferOldAck) return new Promise((resolve) => { releaseOldAck = resolve })
      await wait(100) // A fast result can precede the invoke acknowledgement.
      return { ok: true, id: request.id }
    },
    respondVoiceCommand: (event, response) => {
      if (event.sender !== voice.webContents || !voice.isVisible()) return { ok: false, message: 'wrong window' }
      if (!gate.respond(response)) return { ok: false, message: 'stale' }
      replies.push(response)
      if (deferOldAck && response.action === 'choose') {
        deliverChoice = () => main.webContents.send(events.onVoiceCommandResponse, response)
      } else main.webContents.send(events.onVoiceCommandResponse, response)
      return { ok: true, id: response.id }
    },
    sendVoiceCommandResult: (event, result) => {
      assert.equal(event.sender, main.webContents)
      if (gate.receive(result)) sendVoice(result)
    },
    resolveOmniNavigation: async (event, id) => {
      if (event.sender !== main.webContents || !discovery) return null
      const target = await gate.resolveNavigation(id, discovery.resolve)
      if (discoveryChecks || originChecks) discoveryLog.navigations.push({ id, target })
      return target
    },
    resolveOmniIntent: async (event, request) => {
      assert.equal(event.sender, main.webContents)
      assert.equal(request.requestId, commands.at(-1).id)
      const { context } = JSON.parse(request.prompt)
      assert.equal(context.utterance, request.utterance)
      prompts.push(request)
      const answer = (value) => {
        try {
          return { ok: true, content: JSON.stringify(typeof value === 'function' ? value(context) : value) }
        } catch (error) {
          // A fixture assertion thrown through IPC would look like a normal
          // provider outage to the renderer. Never score it as a safe refusal.
          failures.push('Invalid provider fixture: ' + error.message)
          throw error
        }
      }
      return await gate.resolveIntent(request.requestId, async () => {
        if (resolveFixture === 'deferred') return new Promise((resolve) => {
          releaseIntent = (value) => resolve(answer(value))
        })
        if (resolveFixture === 'error') return { ok: false, code: 'intent_failed', message: 'fixture-secret-service-error' }
        if (resolveFixture) return answer(resolveFixture)
        return { ok: false, code: 'provider_unconfigured', message: '无法识别，请在设置中配置模型。' }
      }) ?? { ok: false, code: 'intent_failed', message: 'cancelled' }
    },
    runHomePlugin: () => {
      countRefresh++
      if (failRefresh) return { ok: false, message: 'fixture-load-failed' }
      return { ok: true, plugins: [{
        slug: 'weekly', rootPath: profile, pluginPath: '', status: 'ready', outputHash: conditional === 'workspace' ? 'test-' + countRefresh : 'test',
        manifest: { name: '进度', kind: 'data', preferredSize: 'small', description: 'fixture' },
        messages: [
          { version: 'v0.9', createSurface: { surfaceId: 'weekly', catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json' } },
          { version: 'v0.9', updateComponents: { surfaceId: 'weekly', components: [{ id: 'root', component: 'Text', text: conditional === 'workspace' ? '项目进度 ' + countRefresh : '项目进度' }] } },
        ],
      }] }
    },
    openExternal: (_, url) => { urls.push(url) },
    openApp: (_, appName) => {
      applications.push(appName)
      return { ok: true, appName, message: '已打开 ' + appName }
    },
  }
  if (liveChecks) liveFixture = require('./verify-live-window.cjs').fixture({
    load, profile, adapter, events, gate, speech, commands, renderer, main: () => main, panel: () => voice,
  })
  if (mcpChecks) mcpFixture = require('./verify-mcp-window.cjs').fixture({ load, profile, adapter, workspace })
  if (liveChecks || discoveryChecks || originChecks || (background && !sdkChecks)) {
    require('./verify-omni-discovery.cjs').fixture({ adapter, ipcMain, load, lookups, profile,
      profiles: liveChecks ? ['A','B','C'].map((name,i) => ({ id:name, name, role:'', instructions:'', revision:1, archived:i===2 })) : [],
    })
  }
  scenario?.fixture({ adapter, ipcMain, workspace, profile, load, skills, agentSettings, settings })
  const registered = new Set()
  for (const [name, channel] of Object.entries(invoke)) {
    if (name === 'getAppVersion' || registered.has(channel)) continue
    registered.add(channel)
    ipcMain.handle(channel, adapter[name] ?? (() => ({ ok: false, currentVersion: 'test', message: 'fixture: ' + name })))
  }
  const { PROJECT_CHAT_INVOKE_CHANNELS: channel, PROJECT_CHAT_EVENT_CHANNELS: outgoing } = load('src/project-chat-ipc-seam.ts')
  if (conditional === 'panels') {
    // Keep the production search and IPC projection. Only the files and
    // workspace roots belong to the fixture.
    const { createScopedProjectFileSearch } = load('electron/project-chat-runtime-services.ts')
    const { runProjectFileSearch } = load('electron/project-chat-ipc.ts')
    const { searchProjectFiles } = load('electron/project-content.ts')
    const roots = new Set()
    for (const [id, filename] of [['p1', '周报预算-本项目.md'], ['p2', '周报预算-其他项目.md']]) {
      const dir = path.join(profile, id)
      roots.add(dir)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, filename), 'fixture')
      fs.writeFileSync(path.join(dir, '预算-不同词.md'), 'fixture')
    }
    const scoped = createScopedProjectFileSearch({
      workspace: { read: () => workspace }, realpath: fs.promises.realpath,
      searchProjectFiles: (dir, query) => {
        assert.ok(roots.has(dir), 'Search must stay inside the fixture')
        return searchProjectFiles(dir, query)
      },
    })
    ipcMain.handle(channel.searchProjectFiles, (event, input) => {
      assert.equal(event.sender, main.webContents)
      assert.equal(event.senderFrame, main.webContents.mainFrame)
      return runProjectFileSearch(input, scoped)
    })
  }
  // Use the production, profile-scoped store in both broker modes. Otherwise the
  // composer reports a read failure before a memory or settings check can begin.
  const { ComposerDraftStore, parseDraftRequest } = load('electron/composer-draft-store.ts')
  const composerDrafts = new ComposerDraftStore(profile)
  ipcMain.handle(channel.composerDraft, async (event, data) => {
    const request = parseDraftRequest(data?.request)
    if (event.sender !== main.webContents || event.senderFrame !== main.webContents.mainFrame ||
        !request || !workspace.projects.some(project => project.id === data.projectId)) {
      return { ok: false, code: 'invalid-argument', message: 'Draft unavailable in this fixture.' }
    }
    return { ok: true, value: await composerDrafts.request(['main-window', data.projectId], request) }
  })
  app.once('before-quit', () => composerDrafts.flush())
  // Non-broker suites opt in to the desktop's legacy transport in createWindow.
  // A missing IPC handler alone is a connection failure in the current app.
  // In broker mode acknowledge the write and broadcast the new projection.
  if (broker) {
    let sequence = 1
    const routeGeneration = 17
    const snapshot = () => ({
      projectId: 'p1', project: { id: 'p1', name: workspace.projects.find(item => item.id === 'p1').name }, routeGeneration,
      workspaceRevision: sequence, sequence, threads: workspace.threads,
      runs: [], pendingPrompts: [], permissionMode: 'default', unreadExternalTaskCount: 0,
    })
    rearrange = () => {
      workspace.threads.find(item => item.id === 'thread-c').pinnedAt = Date.now()
      sequence++
      main.webContents.send(outgoing.onEvent, {
        type: 'snapshot', projectId: 'p1', routeGeneration, sequence, workspaceRevision: sequence, snapshot: snapshot(),
      })
    }
    ipcMain.handle(channel.getSnapshot, (_, id) => {
      if (scenario && id === 'p2') {
        const project = workspace.projects.find(row => row.id === id)
        return { ok: true, value: { ...snapshot(), projectId: id, project: { id, name: project.name },
          threads: workspace.threads.filter(t => t.projectId === id) } }
      }
      assert.equal(id, 'p1')
      return { ok: true, value: snapshot() }
    })
    ipcMain.handle(channel.initializePermissionMode, () => ({ ok: true, value: 'default' }))
    ipcMain.handle(channel.getThreadStatus, () => ({ ok: false, error: { code: 'unavailable', message: 'fixture' } }))
    if (memoryChecks) {
      ipcMain.handle(channel.createThread, (_, input) => {
        assert.equal(input.projectId, 'p1')
        const threadId = 'isolated-thread'
        workspace.threads.unshift({
          id: threadId, projectId: 'p1', title: input.title, createdAt: 7, updatedAt: 7,
          chatState: { model: pick.anthropicModel, modelPick: pick, items: [] },
        })
        sequence++
        return { ok: true, value: { threadId, workspaceRevision: sequence } }
      })
    }
    if (liveChecks) {
      liveFixture.complete = require('./verify-live-window.cjs').bindChat({
        ipcMain, channel, chat, getWorkspace: () => workspace, routeGeneration,
        publish: runs => {
          sequence++
          main.webContents.send(outgoing.onEvent, {
            type: 'snapshot', projectId: 'p1', routeGeneration, sequence, workspaceRevision: sequence,
            snapshot: { ...snapshot(), runs },
          })
        },
      })
    }
    if (modelChecks) {
      const { validateChatSelection } = load('electron/chat-preflight.ts')
      ipcMain.handle(channel.setThreadModel, (event, request) => {
        assert.equal(request.projectId, 'p1')
        const thread = workspace.threads.find(item => item.id === request.threadId)
        assert.ok(thread)
        assert.equal(validateChatSelection(request,settings.getSnapshot().settings,backends),undefined)
        thread.chatState = {...thread.chatState, modelPick:request.modelPick,model:request.modelPick.anthropicModel,sessionId:undefined}
        sequence++
        event.sender.send(outgoing.onEvent, {
          type: 'snapshot', projectId: 'p1', routeGeneration, sequence, workspaceRevision: sequence, snapshot: snapshot(),
        })
        return { ok: true }
      })
    }
    for (const action of ['setThreadPinned', 'archiveThread']) ipcMain.handle(channel[action], (event, request) => {
      assert.equal(event.sender, main.webContents)
      assert.equal(request.routeGeneration, routeGeneration)
      assert.equal(request.projectId, 'p1')
      brokerWrites.push({ action, ...request })
      const thread = workspace.threads.find((item) => item.id === request.threadId)
      assert.ok(thread && !thread.archivedAt)
      if (action === 'setThreadPinned') thread.pinnedAt = request.pinned ? Date.now() : undefined
      else thread.archivedAt = Date.now()
      sequence++
      event.sender.send(outgoing.onEvent, {
        type: 'snapshot', projectId: 'p1', routeGeneration, sequence, workspaceRevision: sequence, snapshot: snapshot(),
      })
      return { ok: true }
    })
  }
  ipcMain.handle(channel.getAgentContext, () => ({ ok: true, value: { skills: [], agents: [], commands: [] } }))
  if (modelChecks) {
    const { createProjectChatScopedReadCollaborator } = load('electron/project-chat-runtime-services.ts')
    const scoped = createProjectChatScopedReadCollaborator({
      workspace:{read:()=>workspace}, settings, backendSettings:{load:()=>backends},
      readProjectDefault:()=>agentSettings.projectModelPick,
    })
    ipcMain.handle(channel.getModelCatalog, async () => {
      const value = await scoped.getModelCatalog('p1')
      assert.ok(!JSON.stringify(value).includes('fixture-no-real-key'))
      assert.ok(!value.providers.some(p=>'apiKey' in p || 'baseUrl' in p))
      return {ok:true,value}
    })
  } else ipcMain.handle(channel.getModelCatalog, () => ({ ok: true, value: {
    activeProviderId: pick.providerId, activeAnthropicModel: pick.anthropicModel, providers: [{
      id: pick.providerId, name: 'MiniMax', model: pick.anthropicModel, defaultSonnetModel: 'MiniMax-M3',
      defaultHaikuModel: 'MiniMax-M3-fast', defaultOpusModel: '', modelSupportsImages: true,
      defaultHaikuSupportsImages: false, defaultOpusSupportsImages: false, defaultSonnetSupportsImages: true,
    }],
  } }))
  ipcMain.handle('claude-chat:get-status', (_, request) => {
    statusReads++
    return {
      threadId: request?.threadId ?? '', cwd: request?.cwd, health: 'ready', active: false, configSource: 'settings',
      authentication: 'api-key', baseUrl: '', endpointHost: '', reportedModel: '',
      configuredModel: conditional === 'panels' ? 'Fixture-' + statusReads : 'MiniMax-M2',
      permissionMode: 'default', tools: [], skills: [], plugins: [], mcpServers: [],
      ...(mcpChecks ? mcpFixture.status : {}),
    }
  })
  ipcMain.handle('claude-chat:submit', (_, request) => {
    chat.push(request)
    if (failSubmit) throw new Error('fixture: submission rejected')
    return { requestId: 'fixture-request-' + chat.length }
  })
  ipcMain.handle('claude-chat:list-backends', () => Object.keys(backends.backends).map(id => ({
    id, enabled:backends.backends[id].enabled, capabilities:{},
  })))
  ipcMain.handle('claude-chat:new-thread', () => undefined)
  ipcMain.handle('claude-chat:cancel', () => undefined)
  let backends=load('electron/agent-backend-settings.ts').createDefaultCliAgentBackendSettings()
  ipcMain.handle('agent-backend-settings:get', () => backends)
  if (!modelChecks) ipcMain.handle('agent-tools:manage', () => ({ sequence: 0, tools: {} }))
  if (modelChecks) {
    for (const [id, config] of Object.entries(backends.backends)) config.installed = id !== 'antigravity'
    if (toolChecks) {
      toolFixture=require('./verify-tool-window.cjs').fixture({
        profile,load,backends,
        catalogChanged:()=>main.webContents.send('claude-agent-settings:catalog-changed'),
        emit:s=>main.webContents.send('agent-tools:changed',s),
      })
      ipcMain.handle('agent-tools:manage', (event,cmd)=>toolFixture.manager.command(event.sender === main.webContents,cmd))
    } else ipcMain.handle('agent-tools:manage',()=>({sequence:0,tools:{}}))
    ipcMain.handle('agent-backend-settings:save', (_, next, changes) => {
      for (const id of changes ?? Object.keys(backends.backends)) backends.backends[id]=next.backends[id]
      toolFixture?.sync()
      main.webContents.send('claude-agent-settings:catalog-changed')
      return backends
    })
    ipcMain.handle('claude-agent-settings:test-provider', (_, p, id) => settings.testProvider(p, id))
    ipcMain.on('claude-agent-settings:cancel-test', (_, id) => settings.cancelProviderTest(id))
    ipcMain.handle('claude-agent-settings:impact', (_, id) => ({
      projects:['项目甲'],threads:workspace.threads.filter(thread=>thread.chatState.modelPick?.providerId===id).length, skills:1,
    }))
  }
  ipcMain.handle('claude-agent-settings:get', () => { settingsReads++; return settings.getSnapshot() })
  ipcMain.handle('claude-agent-settings:save', (_, next) => {
    const saved = settings.save(next)
    if (discoveryChecks) discoveryLog.saves.push({ time: Date.now(), section: 'models' })
    if (modelChecks) main.webContents.send('claude-agent-settings:catalog-changed')
    return saved
  })
  scenario?.afterFixture?.({ ipcMain, load, workspace, adapter, profile, backends, settings })
}

function createWindow(kind) {
  const win = new BrowserWindow({
    width: kind === 'main' ? 1100 : 480, height: kind === 'main' ? 720 : 160,
    ...(kind === 'voice' ? { minWidth: 320, minHeight: 64 } : {}),
    ...(background ? { opacity: 0, focusable: false, skipTaskbar: true, hasShadow: false } : {}),
    show: false, frame: false, resizable: kind === 'main', webPreferences: {
      webviewTag: kind === 'main' && !!scenario?.webview,
      ...(!broker ? { additionalArguments: ['--agentos-legacy-chat'] } : {}),
      preload: dev ? path.join(renderer, 'preload.cjs') : path.join(root, 'dist-electron/preload.mjs'),
      backgroundThrottling: false, contextIsolation: true,
      ...(background ? { offscreen: true } : {}),
    },
  })
  if (background) {
    win.setIgnoreMouseEvents(true)
    assert.ok(win.webContents.isOffscreen() && !win.isFocusable() && win.getOpacity() === 0, 'invisible, non-focusable window')
  }
  bindSpeechOwner(win, () => speech, () => {
    if (kind === 'main') speech.revokeCommandContext()
    else liveFixture?.controller.stop()
    gate.abandonDecision()
  })
  win.webContents.on('console-message', (_, level, message, line, source) => {
    if (liveChecks && level >= 3) console.error(kind, line, source, message)
    if (message.includes('[voice-confirm]')) console.log(message)
    if (level >= 3) failures.push(kind + ': ' + message.slice(0, 300))
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  return win
}

const input = '[data-testid="voice-window-final-input"]'
const confirm = '[data-testid="voice-window-confirm-card"] button:first-of-type'
const cancel = '[data-testid="voice-window-confirm-card"] button:last-of-type'
const options = '[data-testid="voice-window-clarify-list"] [role=option]'
const submit = '[data-testid="voice-window-submit"]'
const mic = '[data-testid="voice-window-start"]'
async function sent(text, mode = 'auto', double = false) {
  const before = commands.length
  await until(() => js(voice, '!document.querySelector(' + JSON.stringify(input) + ').readOnly'), 'editable voice field')
  // Each call starts a distinct request. Editing a retained draft in place
  // intentionally keeps its old target, even if every character is replaced.
  if (await value(voice, input)) {
    await click(voice, '[data-testid=voice-clear]')
    await until(async () => await value(voice, input) === '', 'cleared previous request')
  }
  await selectMode(mode)
  await setValue(voice, input, text)
  await until(() => count(voice, submit + ':enabled'), 'enabled submit')
  const n = results.length
  await js(voice, 'document.querySelector(' + JSON.stringify(submit) + ').click()' +
    (double ? '; window.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",metaKey:true}));document.querySelector(' + JSON.stringify(submit) + ').click()' : ''))
  const result = await receipt(n, text)
  assert.equal(commands.length, before + 1)
  return result
}
async function receipt(n, text) {
  await until(() => results.length > n, 'receipt for ' + text, 14000)
  const result = results[n]
  console.log(text, result.status, result.message)
  await until(() => body(voice).then((content) => content.includes(result.message) || result.status === 'needs_clarification'), 'rendered receipt')
  return result
}
async function respond(selector) {
  const n = results.length
  await click(voice, selector)
  return receipt(n, selector)
}
function pass(name) { console.log('PASS', name); passed.push(name) }

// The controlled provider must choose from the actual per-turn prompt. No
// fixture knows the SDK target ID, business ID, or a private action alias.
function token(context, label) {
  if (label === 'page') return context.page.id
  const found = context.targets.filter((item) => item.label === label)
  assert.equal(found.length, 1, 'expected a single visible ' + label)
  return found[0].id
}
const injected = (action, label, params = {}, extra = {}) => (context) => ({
  action, target: token(context, label), params, confidence: 0.98, ...extra,
})

async function selectMode(mode) {
  await click(voice, '[data-testid="voice-window-mode"]')
  await click(voice, '[data-testid="voice-window-mode-' + mode + '"]')
  await until(() => count(voice, '[data-testid="voice-window-mode"][aria-expanded=false]'), 'mode collapsed')
}

async function startVoice(mode = 'command') {
  await selectMode(mode)
  const previous = generation
  await click(voice, mic)
  await until(async () => generation > previous && (await body(voice)).includes('正在聆听'), 'capture after provider acknowledgement')
  return generation
}

async function finishVoice(text) {
  inject({ type: 'final', text, generation })
  inject({ type: 'status', status: 'idle', generation })
  await until(async () => await value(voice, input) === text, 'editable final')
}

async function submitFinal() {
  const n = results.length
  await click(voice, submit + ':enabled')
  const result = await receipt(n, 'submit captured utterance')
  assert.ok(commands.at(-1).captureId)
  return result
}

async function verifyProjectChat() {
  const activeTitle = () => js(main, 'document.querySelector(".app-thread-row.is-active .app-thread-title")?.textContent')
  assert.equal(await activeTitle(), '日报')
  const target = { projectId: 'p1', threadId: 'thread-news', routeGeneration: 17 }
  resolveFixture = injected('thread.pin', '早会', { pinned: true })
  assert.equal((await sent('请把早会放到最前面', 'command')).status, 'success')
  assert.deepEqual(brokerWrites, [{ action: 'setThreadPinned', ...target, pinned: true }])
  await until(async () => await js(main, 'document.querySelector(".app-thread-row.is-pinned .app-thread-title")?.textContent') === '早会',
    'project chat pin broadcast')
  assert.equal(await activeTitle(), '日报')
  assert.match((await sent('请把早会放到最前面', 'command')).message, /无需更改/)
  assert.equal(brokerWrites.length, 1)
  await capture(main, '01-broker-pinned')
  resolveFixture = injected('thread.archive', '早会')
  const before = prompts.length
  await startVoice()
  await finishVoice('请把早会那条收起来')
  const preview = await submitFinal()
  assert.equal(prompts.length, before + 1)
  assert.equal(preview.status, 'needs_confirmation')
  assert.match(preview.message, /项目甲.*早会/)
  assert.equal(brokerWrites.length, 1)
  await capture(voice, '02-broker-preview')
  assert.equal((await respond(confirm)).status, 'success')
  assert.deepEqual(brokerWrites[1], { action: 'archiveThread', ...target })
  await until(async () => !await js(main, '[...document.querySelectorAll(".app-thread-title")].some(row => row.textContent === "早会")'),
    'project chat archive broadcast')
  assert.equal(gate.respond({ id: preview.id, action: 'confirm' }), false)
  assert.equal(prompts.length, before + 1)
  assert.equal(brokerWrites.length, 2)
  assert.equal(await activeTitle(), '日报')
  await capture(main, '03-broker-archived')
  assert.deepEqual(failures, [])
  pass('AC-OMNI-003/007/008 Project Chat pin, noop and confirmed archive reach Main once and update the sidebar')
}

// 与上述使用相同的真实预加载和受控语音助手，但通过 Project Chat 广播模拟协作重排。
async function verifyVoiceOrigin() {
  const active = () => js(main, 'document.querySelector(".app-thread-row.is-active .app-thread-title")?.textContent')
  const rows = () => js(main, 'Array.from(document.querySelectorAll(".app-thread-title"), el => el.textContent)')
  const clickRow = async (title) => {
    await js(main, 'Array.from(document.querySelectorAll(".app-thread-select")).find(b=>b.innerText.includes(' + JSON.stringify(title) + ')).click()')
    await until(async () => await active() === title, 'active thread ' + title)
  }
  const stale = async () => {
    const result = await submitFinal()
    assert.equal(result.status, 'failed')
    assert.match(result.message, /界面或目标已变化/)
    assert.equal(prompts.length + chat.length + brokerWrites.length, 0)
  }
  assert.equal((await js(main, 'window.desktop.startSpeechRecognition({consumer:"voice-command"})')).ok, false)
  assert.equal((await js(voice, 'window.desktop.startSpeechRecognition({consumer:"composer"})')).ok, false)
  assert.equal(await js(voice, 'window.desktop.acknowledgeVoiceCapture("other",true)'), false)

  await clickRow('早会')
  await startVoice()
  await click(voice, mic)
  await until(async () => (await body(voice)).includes('正在转写'), 'stop accepts last final')
  inject({ type: 'final', text: '归档当前对话', generation })
  await until(async () => await value(voice, input) === '归档当前对话', 'unedited transcript')
  await setValue(voice, input, '这里有什么？')
  inject({ type: 'final', text: '新建对话', generation })
  inject({ type: 'status', status: 'idle', generation })
  assert.equal(await value(voice, input), '这里有什么？')
  assert.equal(commands.length, 0)
  const summary = await submitFinal()
  assert.equal(summary.status, 'success')
  assert.match(summary.message, /聊天 当前/)
  assert.equal(prompts.length, 0)
  assert.equal(await active(), '早会')
  assert.equal(await count(voice, submit + ':enabled'), 0)
  const used = commands.at(-1).captureId
  const replay = await js(voice, 'window.desktop.submitVoiceCommand({id:crypto.randomUUID(),utterance:"置顶当前对话",captureId:' + JSON.stringify(used) + '})')
  assert.equal(replay.ok, false)
  assert.equal(commands.length, 1)
  await capture(voice, '01-edited-once')
  pass('AC-OMNI3-002/004 only the originating window and first stopped final can submit once after editing')

  await startVoice()
  await clickRow('日报')
  await finishVoice('置顶当前对话')
  await stale()
  await capture(voice, '02-stale-thread')
  await startVoice('chat')
  await clickRow('早会')
  await finishVoice('帮我了解一下进度')
  await stale()
  pass('AC-OMNI3-003 a changed thread rejects a late local command and a chat handoff')

  await js(main, 'document.activeElement?.blur()')
  await wait(80)
  await startVoice()
  await js(main, 'document.querySelector("textarea.chat-input").focus()')
  await until(() => js(main, 'document.activeElement.matches("textarea.chat-input")'), 'composer received focus')
  await wait(80)
  await finishVoice('置顶当前对话')
  await stale()
  assert.equal(await active(), '早会')
  pass('AC-OMNI3-003 a focus change alone invalidates speech for the same thread')

  const before = await rows()
  await startVoice()
  rearrange()
  await until(async () => JSON.stringify(await rows()) !== JSON.stringify(before), 'same-page remote reorder')
  assert.equal(await active(), '早会')
  await capture(main, '03-same-thread-new-order')
  await finishVoice('置顶第一个对话')
  await stale()
  await capture(voice, '04-reorder-rejected')
  pass('AC-OMNI3-003 background reorder with no click and no intermediate speech cannot retarget an ordinal')

  await startVoice()
  await finishVoice('置顶当前对话')
  hideSpeechWindow(voice, speech)
  voice.showInactive()
  await click(voice, submit + ':enabled')
  await until(async () => (await body(voice)).includes('这段录音已失效'), 'revocation after idle')
  await startVoice()
  await finishVoice('置顶当前对话')
  const discarded = speech.commandCapture.id
  await click(voice, '[aria-label="清空命令"]')
  await until(async () => await value(voice, input) === '', 'discarded final')
  assert.equal(speech.consumeVoiceCapture(voice.id, discarded), false)
  const old = await startVoice()
  await click(voice, '[aria-label="取消听写"]')
  await until(() => count(voice, input + ':not([readonly])'), 'cancelled generation')
  await startVoice()
  inject({ type: 'final', text: '置顶当前对话', generation: old })
  assert.equal(await value(voice, input), '')
  await finishVoice('这里有什么？')
  assert.equal((await submitFinal()).status, 'success')
  pass('AC-OMNI3-004 hiding after idle revokes the capture, cancellation and late finals spare a new recording')

  await startVoice()
  await finishVoice('归档当前对话')
  const draft = await submitFinal()
  assert.equal(draft.status, 'needs_confirmation')
  assert.match(draft.message, /项目甲.*早会/)
  assert.equal(brokerWrites.length, 0)
  await clickRow('日报')
  assert.equal((await respond(confirm)).status, 'failed')
  assert.equal(brokerWrites.length, 0)
  pass('AC-OMNI3-005 a recorded local approval cannot move to a different active conversation')

  await startVoice()
  await click(main, '.app-sidebar-footer-settings')
  await until(() => count(main, '.app-sidebar.is-settings-mode'), 'settings page changed')
  await finishVoice('请把我写周报的那条放到最前面')
  await stale()
  assert.equal((await sent('这里有什么？', 'command')).status, 'success')
  await capture(voice, '05-new-command')
  pass('AC-OMNI3-003 a new page rejects the prior capture before calling a model and accepts a typed retry')

  const interrupted = await startVoice()
  main.webContents.reload()
  await until(async () => (await body(voice)).includes('主窗口已隐藏或重载'), 'main reload cancelled voice')
  inject({ type: 'final', text: '归档当前对话', generation: interrupted })
  await until(() => count(main, '.app-sidebar'), 'new main document')
  assert.equal(await value(voice, input), '')
  // 侧栏先于设置分包恢复。等模型列表出现后再建立新的录音锚点。
  await until(() => count(main, '.settings-provider-row'), 'restored model settings')
  await wait(250)
  await startVoice()
  await finishVoice('这里有什么？')
  assert.equal((await submitFinal()).status, 'success')
  assert.equal(prompts.length + chat.length + brokerWrites.length, 0)
  assert.deepEqual(failures, [])
  pass('AC-OMNI3-004 main document reload revokes its recording, a new document can own the next one')

  await startVoice()
  assert.ok(voice.isVisible() && main.isVisible())
  voice.emit('hide')
  main.emit('hide')
  await finishVoice('这里有什么？')
  assert.equal((await submitFinal()).status, 'success')
  pass('AC-OMNI3-004 a delayed hide while both windows remain visible spares the current capture')
  if (process.platform === 'darwin' && background) {
    console.log('SKIP native application hide/unhide requires foreground permission')
  } else if (process.platform === 'darwin') {
    await startVoice()
    await finishVoice('归档当前对话')
    const captureId = speech.commandCapture.id
    app.hide()
    await until(() => app.isHidden() && !speech.commandCapture, 'native app hide revokes the idle recording')
    app.show()
    await until(() => voice.isVisible() && main.isVisible(), 'app visible after unhide')
    assert.equal(speech.consumeVoiceCapture(voice.id, captureId), false)
    await click(voice, submit + ':enabled')
    await until(async () => (await body(voice)).includes('这段录音已失效'), 'hidden app rejected the old submit')
    assert.equal(prompts.length + chat.length + brokerWrites.length, 0)
    assert.deepEqual(failures, [])
    pass('AC-OMNI3-004 actual macOS app hide and unhide invalidate an idle final without executing it')
  }
  if (discovery) {
    const before = await js(main, 'location.hash')
    const source = '打开资料裤'
    for (const edits of [['先别打开', source], [source + ' ']]) {
      await startVoice()
      await finishVoice(source)
      for (const text of edits) await setValue(voice, input, text)
      const result = await submitFinal()
      const request = commands.at(-1)
      assert.equal(request.transcriptEdited, true)
      assert.equal(discoveryLog.commands.at(-1).verbatim, false)
      assert.equal(discoveryLog.navigations.at(-1)?.id, request.id)
      assert.equal(discoveryLog.navigations.at(-1).target, undefined)
      assert.notEqual(result.status, 'success')
      assert.equal(await js(main, 'location.hash'), before)
    }
    assert.equal(chat.length + brokerWrites.length, 0)
    await startVoice()
    await finishVoice(source)
    assert.equal((await submitFinal()).status, 'success')
    assert.equal(discoveryLog.commands.at(-1).verbatim, true)
    assert.equal(discoveryLog.navigations.at(-1).target, 'library')
    assert.equal(await js(main, 'location.hash'), '#library')
    assert.ok(await count(main, '[data-testid=library-page] .lib-layout'))
    pass('AC-04 edited or restored text has no ASR correction. A fresh unedited final reaches the library')
  }
}

// 复跑 0.2.0 独立验收的连续操作，并把同请求的旧应答故意延迟到选择之后。
async function verifyContinuousSteps() {
  const activeTitle = () => js(main, 'document.querySelector(".app-thread-row.is-active .app-thread-title")?.textContent')
  const archivedIds = () => workspace.threads.filter(t => t.archivedAt).map(t => t.id)
  const staleConfirm = ({ id, step }) => js(voice, 'window.desktop.respondVoiceCommand(' + JSON.stringify({ id, step, action: 'confirm' }) + ')')
  assert.equal(await activeTitle(), '日报')
  await js(main, 'Array.from(document.querySelectorAll(".app-thread-select")).find(b => b.innerText.includes("早会")).click()')
  await until(async () => workspace.activeThreadId === 'thread-news' && await activeTitle() === '早会', 'real click on early meeting')
  await capture(main, '01-click-active')
  await click(voice, mic)
  await until(async () => (await body(voice)).includes('正在聆听'), 'synthetic speech started')
  inject({ type: 'final', text: '归档当前对话', generation })
  inject({ type: 'status', status: 'idle', generation })
  await until(async () => await value(voice, input) === '归档当前对话', 'recognition visible')
  await capture(voice, '02-unsubmitted-transcript')
  assert.equal(commands.length, 0)
  assert.equal((await sent('这里有什么？', 'command')).status, 'success')
  assert.deepEqual(commands.map(c => c.utterance), ['这里有什么？'])
  assert.equal(prompts.length, 0)
  assert.equal(await activeTitle(), '早会')
  assert.deepEqual(archivedIds(), [])
  await capture(voice, '03-edited-local')
  pass('AC-OMNI-002 click, final transcript, edit, one local submit, no assistant or archive')

  const phrase = '把之前写报告的那一条收起来'
  resolveFixture = 'unexpected-shaped-answer'
  const bad = await sent(phrase, 'command')
  assert.equal(bad.status, 'unsupported')
  assert.doesNotMatch(bad.message, /unexpected-shaped-answer|fixture-secret/)
  assert.deepEqual(archivedIds(), [])
  await capture(voice, '04-rejected')
  const proposals = context => ({
    action: 'thread.archive', confidence: 0.96, targets: ['早会', '日报'].map(label => token(context, label))
  })
  resolveFixture = proposals
  const before = prompts.length
  deferOldAck = true
  const optionsReceipt = await sent(phrase, 'command')
  assert.equal(optionsReceipt.status, 'needs_clarification')
  assert.equal(optionsReceipt.candidates.length, 2)
  const daily = optionsReceipt.candidates.findIndex(row => row.label.includes('日报'))
  assert.ok(daily >= 0)
  assert.equal(prompts.length, before + 1)
  assert.deepEqual(archivedIds(), [])
  await capture(voice, '05-retry-candidates')
  pass('AC-OMNI-008 same request text recovers after invalid provider output without leaking it')
  const n = results.length
  await click(voice, options + ':nth-of-type(' + (daily + 1) + ')')
  await until(() => !!deliverChoice && !!releaseOldAck, 'held choice and submit')
  // 同一个请求的旧 invoke 晚于新决定。旧回执也不能提前解锁或盖掉当前状态。
  releaseOldAck({ ok: false, message: '过时的提交应答' })
  const stale = { id: optionsReceipt.id, step: 0, status: 'failed', message: '过时的提交结果' }
  assert.equal(gate.receive(stale), false)
  voice.webContents.send(events.onVoiceCommandResult, stale)
  await wait(150)
  assert.doesNotMatch(await body(voice), /过时的提交/)
  assert.equal(await count(voice, input + '[readonly]'), 1)
  assert.equal(await count(voice, submit + ':enabled'), 0)
  deferOldAck = false
  deliverChoice()
  const pending = await receipt(n, 'fresh choice')
  assert.equal(pending.step, 1)
  assert.equal(pending.id, optionsReceipt.id)
  pass('AC-OMNI3-007 late negative acknowledgement and stale receipt cannot unlock a newer step on the same request')
  assert.equal(pending.status, 'needs_confirmation')
  assert.match(pending.message, /归档.*项目甲.*日报/)
  assert.deepEqual(archivedIds(), [])
  assert.equal(prompts.length, before + 1)
  await capture(voice, '06-separate-confirm')
  const committed = await respond(confirm)
  assert.equal(committed.status, 'success')
  assert.equal(committed.step, 2)
  await until(() => archivedIds().length === 1, 'daily archived')
  assert.deepEqual(archivedIds(), ['thread-a'])
  assert.equal(await activeTitle(), '早会')
  assert.equal(prompts.length, before + 1)
  assert.equal((await staleConfirm(pending)).ok, false)
  await capture(main, '07-only-daily-archived')
  pass('AC-OMNI-006/007 trusted confirmation archives only the selected noncurrent assistant candidate once')

  resolveFixture = undefined
  gate.decisionMs = 850
  const previous = await sent('归档当前对话', 'command')
  assert.equal(previous.status, 'needs_confirmation')
  const expired = await receipt(results.length, 'expired confirmation')
  assert.equal(expired.id, previous.id)
  assert.equal(expired.status, 'failed')
  gate.decisionMs = 10000
  const next = await sent('归档当前对话', 'command')
  assert.equal(next.status, 'needs_confirmation')
  assert.notEqual(next.id, previous.id)
  const receiptCount = results.length
  assert.equal((await staleConfirm(previous)).ok, false)
  await wait(250)
  assert.equal(results.length, receiptCount)
  assert.ok((await body(voice)).includes(next.message))
  assert.deepEqual(archivedIds(), ['thread-a'])
  await capture(voice, '08-new-request-after-old-replay')
  assert.match((await respond(cancel)).message, /已取消/)
  assert.deepEqual(archivedIds(), ['thread-a'])
  assert.equal(await activeTitle(), '早会')
  assert.deepEqual(failures, [])
  pass('AC-OMNI-009 expired confirmation is rejected while a later decision is active, no write or stale receipt')

  for (const route of ['local', 'model']) {
    const viaModel = route === 'model'
    for (const http of [false, true]) {
      const server = agentSettings.mcpServers[1] = {
        name: 'repo', enabled: false, transport: http ? 'http' : 'stdio', command: http ? '' : 'runner',
        args: [], cwd: '', url: http ? 'https://mcp.invalid/' : '', alwaysLoad: false,
        env: http ? {} : { WORKSPACE: 'synthetic-alpha' }, headers: http ? { 'X-Workspace': 'synthetic-alpha' } : {},
      }
      agentSettings.mcpServerOverrides = { repo: { enabled: false } }
      const writes = operations.length, requests = prompts.length
      resolveFixture = viaModel ? injected('mcp.toggle', 'page', { serverName: 'repo', enabled: true }) : undefined
      const pending = await sent(viaModel ? '帮我把 repo 服务恢复运转' : '启用这个项目的repo', 'command')
      assert.equal(pending.status, 'needs_confirmation')
      assert.match(pending.message, /项目甲.*启用.*repo/)
      assert.doesNotMatch(pending.message, /synthetic-|mcp\.invalid/)
      if (http) server.headers['X-Workspace'] = 'synthetic-beta'
      else server.env.WORKSPACE = 'synthetic-beta'
      assert.equal((await respond(confirm)).status, 'failed')
      assert.equal(operations.length, writes)
      assert.equal(agentSettings.mcpServerOverrides.repo.enabled, false)
      assert.equal(prompts.length - requests, viaModel ? 1 : 0)
    }
    pass('AC-OMNI3-005/006 ' + route + ' approval rejects changed MCP environment and HTTP headers without writing')
  }
  resolveFixture = undefined
  const beforeSwitch = prompts.length
  await startVoice()
  await js(main, 'Array.from(document.querySelectorAll(".app-project-select")).find(b => b.innerText.includes("项目乙")).click()')
  await until(() => workspace.activeProjectId === 'p2', 'project switch during voice input')
  await finishVoice('置顶当前项目')
  const expiredProject = await submitFinal()
  assert.equal(expiredProject.status, 'failed')
  assert.match(expiredProject.message, /界面或目标已变化/)
  assert.ok(workspace.projects.every(project => !project.pinnedAt))
  assert.equal(beforeSwitch, prompts.length)
  assert.deepEqual(archivedIds(), ['thread-a'])
  assert.deepEqual(failures, [])
  pass('AC-OMNI3-003 switching projects during an utterance cannot pin the new or the old project')
}

async function run() {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => done({ cancel: true }))
  if (sdkChecks) {
    main = new BrowserWindow({ show: false, webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
      ...(background ? { offscreen: true } : {}),
    } })
    await main.loadFile(path.join(renderer, 'sdk.html'))
    const report = await js(main, 'window.runOmniSdkChecks()')
    for (const name of report.passed) pass(name)
    failures.push(...report.failures)
    assert.deepEqual(failures, [])
    assert.equal(passed.length, 11)
    return
  }
  const discoverySource = path.join(root, 'electron/omni-discovery.mjs')
  if (fs.existsSync(discoverySource)) {
    const { createOmniDiscovery } = await import(pathToFileURL(discoverySource).href)
    discovery = createOmniDiscovery(renderer)
    if (discoveryChecks) discoveryLog.preflight = await discovery.verify()
  }
  handlers()
  main = createWindow('main')
  if (memoryChecks) {
    await require('./verify-memory-window.cjs').verify({
      main, js, count, body, click, setValue, capture, until, wait, pass, workspace, load, profile, renderer,
      empty: () => { workspace = { ...workspace, activeProjectId: '', activeThreadId: '', projects: [], threads: [] } },
    })
    assert.deepEqual(failures, [])
    return
  }
  if (websiteChecks) {
    await require('./verify-website-window.cjs').verify({
      main, js, count, body, click, setValue, capture, until, wait, pass, workspace, load, profile, renderer,
    })
    assert.deepEqual(failures, [])
    return
  }
  if (modelChecks) {
    await main.loadFile(path.join(renderer, 'index.html'))
    await until(()=>count(main,'textarea.chat-input'),'chat page')
    if (mcpChecks) {
      try {
        await require('./verify-mcp-window.cjs').verify({ main, js, value, count, body, click, setValue, capture,
          until, wait, pass, chat, mcpFixture, workspace })
        assert.deepEqual(failures, [])
      } finally { mcpFixture.close() }
      return
    }
    const verify=toolChecks ? require('./verify-tool-window.cjs').verify : require('./verify-model-window.cjs')
    await verify({main,js,value,count,body,click,setValue,capture,until,wait,settings,pass,workspace,agentSettings,toolFixture})
    await toolFixture?.manager.dispose()
    assert.deepEqual(failures, [])
    return
  }
  voice = createWindow('voice')
  await Promise.all([main.loadFile(path.join(renderer, 'index.html')), voice.loadFile(path.join(renderer, 'voice.html'))])
  main.showInactive()
  if (paletteChecks) { voice.show(); voice.focus() }
  else voice.showInactive()
  await until(() => count(main, 'textarea.chat-input'), 'real ChatPage')
  await until(() => count(voice, input), 'real VoiceCommandWindow')
  await wait(400)
  await capture(main, '00-chat')
  await capture(voice, '00-ready')
  console.log('Ready:', (await body(main)).slice(0, 165))

  if (conditional) {
    const suite = scenario ?? require('./omni/verify-conditional.cjs')
    await suite.verify(conditional, {
      main, voice, js, click, body, count, value, setValue, until, wait, capture, pass, out,
      getWorkspace: () => workspace, getRefreshCount: () => countRefresh, getStatusCount: () => statusReads,
      chat, operations, agentSettings, urls, applications, setup: sent, confirm, cancel, respond,
      commands, results, prompts, replies, gate, skills, settings, startVoice, finishVoice, submitFinal,
      log: discoveryLog, resolveWith: value => { resolveFixture = value }, injected, dev,
      getSettingsCount: () => settingsReads,
    })
    assert.deepEqual(failures, [])
    return
  }
  if (discoveryChecks) {
    await require('./verify-omni-discovery.cjs').verify({
      main, voice, js, count, value, setValue, click, until, wait, capture, pass, out,
      commands, results, chat, prompts, replies, operations, urls, applications, lookups, brokerWrites,
      settings, agentSettings, startVoice, finishVoice, submitFinal, respond, cancel, input,
      getWorkspace: () => workspace, log: discoveryLog, failures,
    })
    assert.deepEqual(failures, [])
    return
  }
  if (paletteChecks) {
    await require('./verify-command-palette.cjs').verify({
      main, voice, js, count, value, setValue, click, until, wait, capture, pass, commands, results, chat, prompts, replies, skills,
    })
    assert.deepEqual(failures, [])
    return
  }
  if (liveChecks) {
    await require('./verify-live-window.cjs').verify({ main, voice, js, value, count, body, click, setValue,
      capture, until, wait, pass, chat, commands, prompts, liveFixture,
      empty: () => {
        const fresh = load('src/chat-workspace-persistence.ts').createDefaultChatWorkspaceState()
        // 正常路径覆盖首次启动，兼容路径覆盖移除最后一个项目后保留全局导航。
        workspace = broker ? fresh : { ...fresh, workspaceRevision: 2 }
        return { firstRun: broker }
      },
    })
    assert.deepEqual(failures, [])
    return
  }
  if (originChecks) return verifyVoiceOrigin()
  if (sequenceChecks) return verifyContinuousSteps()
  if (broker) return verifyProjectChat()

  if (process.platform === 'darwin') {
    await setValue(voice, input, '旧稿')
    await click(voice, mic)
    await until(() => body(voice).then((s) => s.includes('正在聆听')), 'recording')
    assert.equal(await value(voice, input), '')
    inject({ type: 'partial', text: '打开设置', generation })
    await until(() => body(voice).then((s) => s.includes('打开设置')), 'partial text')
    await js(voice, 'window.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",metaKey:true}))')
    assert.equal(commands.length, 0)
    assert.equal((await js(main, 'window.desktop.startSpeechRecognition({})')).ok, false)
    const old = generation
    hideSpeechWindow(voice, speech)
    assert.equal(speech.getSnapshot(main).status, 'idle')
    assert.equal(generation, old + 1)
    inject({ type: 'final', text: '迟到的录音', generation: old })
    await wait(80)
    assert.equal(await value(main, 'textarea.chat-input'), '')
    voice.showInactive()
    await until(() => count(voice, input + ':not([readonly])'), 'recording stopped')
    await click(voice, mic)
    await until(() => generation > old + 1, 'new recording generation')
    inject({ type: 'error', code: 'microphone_denied', message: '测试麦克风拒绝', generation })
    inject({ type: 'status', status: 'idle', generation })
    await until(() => count(voice, '[data-testid=voice-window-permission-hint]'), 'permission guidance')
    await capture(voice, '01-permission')
    await click(voice, mic)
    await until(() => body(voice).then((s) => s.includes('正在聆听')), 'retry')
    assert.equal(await count(voice, '[data-testid=voice-window-permission-hint]'), 0)
    inject({ type: 'final', text: '新语音', generation })
    inject({ type: 'status', status: 'idle', generation })
    await until(() => value(voice, input).then((s) => s === '新语音'), 'final')
    assert.equal(commands.length, 0)
    assert.equal((await sent('这里有什么？', 'command')).status, 'success')
    assert.equal(commands.at(-1).utterance, '这里有什么？')
    assert.equal(prompts.length, 0)
    pass('AC-OMNI-002 the edited transcript alone executes a read-only local command')
    pass('AC-VOICE-001/002/003 two windows, late event, refusal guidance and retry without auto-submit')

    await setValue(main, 'textarea.chat-input', '原来这段话')
    await js(main, 'const field = document.querySelector("textarea.chat-input");field.focus();field.select();field.dispatchEvent(new Event("select",{bubbles:true}))')
    await click(main, '.composer-voice-button')
    await until(() => count(main, '.composer-voice-button--listening'), 'main mic ready')
    assert.equal((await js(voice, 'window.desktop.startSpeechRecognition({consumer:"voice-command"})')).ok, false)
    inject({ type: 'partial', text: '不应发送', generation })
    await until(() => value(main, 'textarea.chat-input').then((s) => s.includes('不应发送')), 'main partial')
    await click(main, '#btn-send')
    await until(() => speech.getSnapshot(main).status === 'transcribing', 'final pending')
    inject({ type: 'error', code: 'recognition_failed', message: '测试识别失败', generation })
    inject({ type: 'status', status: 'idle', generation })
    await until(() => value(main, 'textarea.chat-input').then((s) => s === '原来这段话'), 'restore original text')
    await wait(120)
    assert.equal(chat.length, 0)
    await setValue(main, 'textarea.chat-input', '')
    pass('AC-VOICE-001/002/003 main composer refuses failed transcription and restores the draft')

  }

  assert.equal((await sent('打开 Google 页面', 'auto', true)).status, 'success')
  assert.deepEqual(urls, ['https://www.google.com/'])
  assert.equal((await sent('打开 https://openai.com/help/page?q=VaLue&x=2#part')).status, 'success')
  assert.equal(urls[1], 'https://openai.com/help/page?q=VaLue&x=2#part')
  for (const text of ['打开 javascript:alert(1)', '不要发送', '打开 file:///etc/passwd']) {
    assert.equal((await sent(text)).status, 'unsupported')
  }
  assert.equal(urls.length, 2)
  assert.equal(chat.length, 0)
  pass('AC-VOICE-003/007 double submit, preserved URL, blocked unsafe schemes and negatives')

  assert.equal((await sent('搜记忆「A/B  C++」')).status, 'success')
  await until(() => value(main, '#app-search-input').then((s) => s === 'A/B  C++'), 'preserved query')
  assert.equal(await count(main, '.app-search-scope:nth-child(4)[aria-pressed=true]'), 1)
  await until(() => lookups.some((item) => JSON.stringify(item).includes('A/B  C++')), 'actual knowledge lookup')
  assert.equal((await sent('在对话里搜索“周报”')).status, 'success')
  await until(() => value(main, '#app-search-input').then((s) => s === '周报'), 'new search query')
  assert.equal(await count(main, '.app-search-scope:nth-child(5)[aria-pressed=true]'), 1)
  await capture(main, '02b-search')
  await click(main, '.app-search-close')
  await until(async () => !await count(main, '#app-search-input'), 'search closed')
  for (const phrase of ['发送给小王：明天见', '发送吧，算了别发了', '打开微信，不，别打开', '打开设置并搜索文件']) {
    assert.equal((await sent(phrase)).status, 'unsupported')
  }
  assert.equal(chat.length, 0)
  assert.equal(prompts.length, 0)
  pass('AC-VOICE-007/011 exact spoken search query and scope, no accidental send or provider invocation')

  const choice = await sent('归档周报对话')
  assert.equal(choice.status, 'needs_clarification')
  assert.equal(choice.candidates.length, 2)
  assert.notEqual(choice.candidates[0].label, choice.candidates[1].label)
  await capture(voice, '02-choose')
  assert.equal((await js(voice, 'window.desktop.respondVoiceCommand(' + JSON.stringify({ id: choice.id, action: 'choose', candidateId:'bogus' }) + ')')).ok, false)
  const pending = await respond(options + ':nth-of-type(2)')
  assert.equal(pending.status, 'needs_confirmation')
  assert.match(pending.message, /归档.*周报/)
  await capture(voice, '03-confirm')
  assert.match((await respond(cancel)).message, /已取消/)
  assert.equal((await js(voice, 'window.desktop.respondVoiceCommand(' + JSON.stringify({ id: choice.id, action: 'confirm' }) + ')')).ok, false)
  assert.equal(workspace.threads.filter((t) => t.archivedAt).length, 0)
  assert.equal((await sent('归档周报对话')).status, 'needs_clarification')
  assert.equal((await respond(options + ':nth-of-type(2)')).status, 'needs_confirmation')
  assert.equal((await respond(confirm)).status, 'success')
  await until(() => workspace.threads.some((t) => t.archivedAt), 'persisted archive')
  assert.deepEqual(workspace.threads.filter((t) => t.archivedAt).map((t) => t.id), ['thread-c'])
  assert.equal(workspace.activeThreadId, 'thread-a')
  pass('AC-VOICE-004/005 duplicate names, invalid choice, cancel, stale response, chosen non-current archive')

  const mcp = await sent('关闭这个项目的repo')
  assert.equal(mcp.status, 'needs_confirmation')
  assert.match(mcp.message, /项目甲.*停用.*repo/)
  assert.equal((await respond(confirm)).status, 'success')
  assert.deepEqual(operations[0].patch.mcpServerOverrides, { repo: { enabled: false } })
  const switchPreview = await sent('切换到 MiniMax-M3')
  assert.equal(switchPreview.status, 'needs_confirmation')
  assert.match(switchPreview.message, /项目甲.*MiniMax \/ MiniMax-M3/)
  assert.doesNotMatch(switchPreview.message, /provider-a|fixture-secret|test\.invalid/)
  await capture(voice, '03b-model-confirm')
  assert.equal((await respond(confirm)).status, 'success')
  await wait(150)
  assert.match((await sent('现在用的是哪个模型')).message, /MiniMax-M3/)
  await setValue(main, 'textarea.chat-input', '自己的草稿')
  const addTestAttachment = async () => {
    await click(main, '.composer-add')
    await click(main, '.composer-add-menu .composer-attach')
  }
  await addTestAttachment()
  await until(() => count(main, '.composer-attachment'), 'draft attachment')
  failSubmit = true
  assert.equal((await sent('普通问题', 'chat')).status, 'failed')
  failSubmit = false
  assert.equal((await sent('发送消息「正文  A，B!」')).status, 'success')
  assert.equal(chat.at(-1).text, '正文  A，B!')
  assert.equal(chat.at(-1).modelPick.anthropicModel, 'MiniMax-M3')
  assert.equal(chat.at(-1).attachments.length, 0)
  assert.equal((await sent('打开蓝牙设置')).status, 'failed')
  assert.equal(chat.length, 2)
  assert.equal(await value(main, 'textarea.chat-input'), '自己的草稿')
  assert.equal(await count(main, '.composer-attachment'), 1)
  await capture(main, '04-draft')
  pass('AC-VOICE-006/008 exact service and actual submitted model, failed and busy chat, untouched text and attachment')

  // Keep the user on the same thread during a failed/expired decision, then
  // change it deliberately and verify that the old confirmation cannot apply.
  assert.equal((await sent('归档早会对话')).status, 'needs_confirmation')
  await js(main, 'Array.from(document.querySelectorAll(".app-thread-row .app-thread-select")).find(button => button.innerText.includes("早会")).click()')
  await until(() => workspace.activeThreadId === 'thread-news', 'switch by real sidebar')
  assert.equal((await respond(confirm)).status, 'failed')
  assert.equal(workspace.threads.filter((item) => item.archivedAt).length, 1)
  await until(() => count(voice, '[data-testid=voice-target-changed]'), 'old draft remains pinned to the prior chat')
  assert.equal(await value(voice, input), '归档早会对话')
  assert.equal(await count(voice, submit + ':disabled'), 1)
  await click(voice, '[data-testid=voice-clear]')
  await until(async () => await value(voice, input) === '', 'discard old draft before an unrelated command')
  assert.equal((await sent('打开上一个对话')).status, 'success')
  await until(() => workspace.activeThreadId === 'thread-a', 'previous thread')
  assert.equal((await sent('打开上一个对话')).status, 'unsupported')
  assert.equal((await sent('打开下一个对话')).status, 'success')
  await until(() => workspace.activeThreadId === 'thread-news', 'next thread')
  pass('AC-VOICE-004 context switch invalidates confirmation, safe relative navigation and boundary')

  const firstIntent = prompts.length
  await setValue(main, 'textarea.chat-input', '保密草稿，不能交给助手')
  if (!await count(main, '.composer-attachment')) await addTestAttachment()
  await until(() => count(main, '.composer-attachment'), 'assistant fixture attachment')
  resolveFixture = injected('thread.pin', '周报', { pinned: true })
  assert.equal((await sent('请把我写周报的那条放到最前面', 'command')).status, 'success')
  await until(() => workspace.threads.find((item) => item.id === 'thread-b')?.pinnedAt, 'SDK selected B pinned')
  assert.equal(workspace.threads.filter((t) => t.pinnedAt).length, 1)
  assert.equal(workspace.activeThreadId, 'thread-news')
  assert.equal(prompts.length, firstIntent + 1)
  const shown = JSON.parse(prompts.at(-1).prompt).context
  assert.ok(shown.targets.some((item) => item.label === '周报' && item.actions.includes('thread.pin')))
  assert.ok(shown.actions.some((item) => item.id === 'thread.archive' && item.requiresConfirmation))
  assert.ok(shown.actions.every((item) => item.risk && !item.id.endsWith('.current')))
  assert.doesNotMatch(prompts.at(-1).prompt, /agentos\.thread\.|thread-[abc]|aliases|snapshot|activeProjectId|activeThreadId/)
  assert.doesNotMatch(prompts.at(-1).prompt, /保密草稿|草稿\.md|private fixture|fixture-secret|agentos-voice-test-/)
  assert.equal(await value(main, 'textarea.chat-input'), '保密草稿，不能交给助手')
  assert.equal(await count(main, '.composer-attachment'), 1)
  await capture(main, '04c-bridge-selected')
  const noop = await sent('请把我写周报的那条放到最前面', 'command')
  assert.equal(noop.status, 'success')
  assert.match(noop.message, /无需更改/)
  resolveFixture = injected('thread.archive', '周报')
  const archive = await sent('请把周报那条收起来', 'command')
  assert.equal(archive.status, 'needs_confirmation')
  assert.match(archive.message, /归档.*项目甲.*周报/)
  await respond(cancel)
  assert.equal(gate.respond({ id: archive.id, action: 'confirm' }), false)
  resolveFixture = injected('mcp.toggle', 'page', { enabled: 'false', serverName: 'repo' })
  assert.equal((await sent('调整仓库服务的开关', 'command')).status, 'unsupported')
  assert.equal(operations.length, 1)
  resolveFixture = undefined
  const unknown = await sent('胡萝卜信号蓝色', 'command')
  assert.equal(unknown.status, 'unsupported')
  assert.match(unknown.message, /配置.*模型/)
  resolveFixture = 'error'
  const failure = await sent('胡萝卜信号紫色', 'command')
  assert.equal(failure.status, 'unsupported')
  assert.doesNotMatch(failure.message, /fixture-secret/)
  assert.ok(prompts.length >= 4)
  assert.doesNotMatch(JSON.stringify(prompts), /fixture-secret|自己的草稿|private fixture|agentos-voice-test-/)
  pass('AC-OMNI-003/008 non-current pin, noop, cancellation, unavailable and failed providers, minimal prompt')

  resolveFixture = (context) => ({
    action: 'thread.archive', confidence: 0.96, targets: ['日报', '周报'].map((label) => token(context, label)),
  })
  const alternatives = await sent('把之前写报告的那一条收起来', 'command')
  assert.equal(alternatives.status, 'needs_clarification')
  assert.equal(alternatives.candidates.length, 2)
  const weekly = alternatives.candidates.findIndex((item) => item.label.includes('周报'))
  assert.ok(weekly >= 0)
  const choiceCalls = prompts.length
  const chosen = await respond(options + ':nth-of-type(' + (weekly + 1) + ')')
  assert.equal(chosen.status, 'needs_confirmation')
  assert.match(chosen.message, /归档.*项目甲.*周报/)
  assert.equal(workspace.threads.filter((item) => item.archivedAt).length, 1)
  await capture(voice, '04d-bridge-confirm')
  await respond(cancel)
  assert.equal(prompts.length, choiceCalls)
  assert.equal(workspace.threads.filter((item) => item.archivedAt).length, 1)
  pass('AC-OMNI-006 selection requires a separate trusted confirmation and no second assistant request')

  for (const proposal of [
    injected('thread.archive', 'page'),
    injected('thread.pin', '日报', { pinned: true }, { confidence: 0.68 }),
    injected('thread.pin', '日报', { pinned: true }, { confidence: undefined }),
    injected('thread.pin', '日报', { pinned: true, threadId: 'thread-b' }),
    injected('thread.archive', '日报', {}, { confirmed: true }),
    injected('thread.archive.current', 'page'),
    injected('primitive.press', '日报'),
    injected('composer.send', 'page'),
    injected('composer.setText', 'page', { text: 'fixture-unrequested-text' }),
    injected('thread.archive', '日报', {}, { target: 'unknown' }),
    { status: 'resolved', targetId: 'agentos.thread.thread-a', actionId: 'thread.archive', confidence: 1 },
    { hypotheses: [{ actionHint: 'thread.archive', missingSlots: ['threadId'] }] },
  ]) {
    const requests = prompts.length
    resolveFixture = proposal
    assert.equal((await sent('试试处理一下日报那一条记录', 'command')).status, 'unsupported')
    assert.equal(prompts.length, requests + 1)
  }
  assert.equal(workspace.threads.filter((t) => t.pinnedAt).length, 1)
  assert.equal(workspace.threads.filter((t) => t.archivedAt).length, 1)
  resolveFixture = undefined
  pass('AC-OMNI-004 invalid proposals never invoke a second request or substitute the current object')

  assert.equal((await sent('切换到M3')).status, 'failed')
  assert.equal((await sent('启用这个项目的rep')).status, 'failed')
  failSave = true
  assert.equal((await sent('启用这个项目的repo')).status, 'needs_confirmation')
  assert.equal((await respond(confirm)).status, 'failed')
  failSave = false
  assert.equal(operations.length, 1)
  assert.equal((await sent('启用这个项目的repo')).status, 'needs_confirmation')
  agentSettings.mcpServers[1].command = 'renamed'
  assert.equal((await respond(confirm)).status, 'failed')
  assert.equal(operations.length, 1)
  pass('AC-VOICE-006 ambiguous model/service, changed target and save failure do not modify settings')

  assert.equal(chat.length, 2)
  assert.equal(await value(main, 'textarea.chat-input'), '保密草稿，不能交给助手')
  assert.equal(await count(main, '.composer-attachment'), 1)
  resolveFixture = injected('system.openUrl', 'page', { url: 'javascript:alert(1)' })
  const originalUrlCount = urls.length
  assert.equal((await sent('调出帮助中心网页', 'command')).status, 'failed')
  assert.equal(urls.length, originalUrlCount)
  resolveFixture = injected('system.openUrl', 'page', { url: 'https://example.org/help?q=Case' })
  assert.equal((await sent('调出帮助中心网页', 'command')).status, 'success')
  assert.equal(urls.at(-1), 'https://example.org/help?q=Case')
  resolveFixture = injected('system.openApp', 'page', { appName: 'Safari' })
  assert.equal((await sent('唤起 Safari 浏览器', 'command')).status, 'success')
  assert.deepEqual(applications, ['Safari'])
  pass('AC-OMNI-004/010 explicit page proposals preserve URL checks, app target and the untouched draft')

  const selectThread = async (title, id) => {
    await js(main, '(() => { const row = Array.from(document.querySelectorAll(".app-thread-select")).find(button => button.innerText.includes(' +
      JSON.stringify(title) + '));row.focus();row.click() })()')
    await until(() => workspace.activeThreadId === id, 'select ' + title)
    await until(async () => await js(main, 'document.querySelector(".app-thread-row.is-active .app-thread-title")?.textContent') === title, 'render ' + title)
  }
  const pinned = () => workspace.threads.filter((thread) => thread.pinnedAt).map((thread) => thread.id)
  const originalPins = pinned()
  const startDeferred = async (text) => {
    releaseIntent = undefined
    resolveFixture = 'deferred'
    const pending = sent(text, 'command')
    await until(() => typeof releaseIntent === 'function', 'assistant is waiting')
    return { pending, release: releaseIntent }
  }
  const stale = await startDeferred('请把日报放到最前面')
  await selectThread('日报', 'thread-a')
  stale.release(injected('thread.pin', '日报', { pinned: true }))
  const staleResult = await stale.pending
  assert.equal(staleResult.status, 'failed')
  assert.match(staleResult.message, /变化|过期/)
  assert.deepEqual(pinned(), originalPins)
  resolveFixture = injected('thread.pin', '早会', { pinned: true })
  const beforeMissing = prompts.length
  assert.equal((await sent('置顶不存在的对话', 'command')).status, 'unsupported')
  assert.equal(prompts.length, beforeMissing)
  assert.deepEqual(pinned(), originalPins)
  resolveFixture = (context) => {
    // The named target is the sole thread in the reduced context. A model
    // returning a different thread label must not pin it or the current row.
    assert.deepEqual(context.targets.filter(item => item.actions.includes('thread.pin')).map(item => item.label), ['周报'])
    return { action: 'thread.pin', target: '早会', params: { pinned: true }, confidence: 0.98 }
  }
  const mismatched = await sent('请把周报那条放到最前面', 'command')
  assert.equal(prompts.length, beforeMissing + 1)
  assert.equal(mismatched.status, 'unsupported')
  assert.doesNotMatch(mismatched.message, /无法解析|配置模型/)
  assert.deepEqual(pinned(), originalPins)
  resolveFixture = (context) => {
    const focus = context.focus.semanticTargetId ?? context.focus.inputTargetId
    assert.equal(focus, token(context, '日报'), 'the click must identify the parent thread in the SDK context')
    return { action: 'thread.pin', target: focus, params: { pinned: true }, confidence: 0.96 }
  }
  await selectThread('日报', 'thread-a')
  // Hold the proposal across a real clock tick in the running conversation.
  // The preceding scenario still requires a changed thread to reject it.
  const pinResponse = resolveFixture
  const sameTarget = await startDeferred('把这个放到最前面')
  const elapsed = () => js(main, 'document.querySelector("[data-testid=chat-live-duration]")?.textContent')
  const initialDuration = await elapsed()
  assert.ok(initialDuration)
  await until(async () => {
    const next = await elapsed()
    return next && next !== initialDuration
  }, 'running duration changes while the same thread stays selected')
  sameTarget.release(pinResponse)
  const point = await sameTarget.pending
  assert.equal(point.status, 'success')
  await until(() => pinned().includes('thread-a'), 'clicked thread was pinned')
  assert.deepEqual(pinned().sort(), [...originalPins, 'thread-a'].sort())
  const localCalls = prompts.length
  assert.equal((await sent('取消置顶当前对话')).status, 'success')
  await until(() => !pinned().includes('thread-a'), 'unpin current thread')
  assert.equal(prompts.length, localCalls)
  assert.deepEqual(pinned(), originalPins)
  assert.equal((await sent('归档当前对话')).status, 'needs_confirmation')
  assert.match(results.at(-1).message, /项目甲.*日报/)
  await respond(cancel)
  await selectThread('早会', 'thread-news')
  pass('AC-OMNI-002/003 a click identifies the parent thread for a pointer, explicit current commands stay local')
  pass('AC-OMNI-005 switching before the reply expires the turn, unavailable and mismatched names never fall back')

  const hidden = await startDeferred('请把日报排到第一位')
  hideSpeechWindow(voice, speech)
  const abandoned = await hidden.pending
  assert.equal(abandoned.status, 'failed')
  assert.match(abandoned.message, /过期|取消/)
  const beforeLate = results.length
  voice.showInactive()
  hidden.release(injected('thread.pin', '日报', { pinned: true }))
  await wait(200)
  assert.equal(results.length, beforeLate)
  assert.deepEqual(pinned(), originalPins)
  pass('AC-OMNI-009 hiding the command window abandons a pending model query and rejects its late proposal')

  resolveFixture = injected('mcp.toggle', 'page', { serverName: 'repo', enabled: true })
  const serviceText = '帮我把 repo 服务恢复运转'
  const previousOperations = operations.length
  const preview = await sent(serviceText, 'command')
  assert.equal(preview.status, 'needs_confirmation')
  assert.match(preview.message, /项目甲.*启用.*repo/)
  assert.equal(operations.length, previousOperations)
  agentSettings.mcpServers[1].command = 'changed-after-model-preview'
  assert.equal((await respond(confirm)).status, 'failed')
  assert.equal(operations.length, previousOperations)
  const trusted = await sent(serviceText, 'command')
  assert.equal(trusted.status, 'needs_confirmation')
  await capture(voice, '04e-bridge-approved-params')
  assert.equal((await respond(confirm)).status, 'success')
  assert.equal(operations.length, previousOperations + 1)
  assert.deepEqual(operations.at(-1).patch.mcpServerOverrides, { repo: { enabled: true } })
  const duplicate = await js(voice, 'window.desktop.respondVoiceCommand(' + JSON.stringify({ id: trusted.id, action: 'confirm' }) + ')')
  assert.equal(duplicate.ok, false)
  assert.equal(operations.length, previousOperations + 1)
  resolveFixture = undefined
  pass('AC-OMNI-007 assistant confirmation rechecks the bound service, applies exact params once and rejects replay')

  await setValue(main, 'textarea.chat-input', '保留的第二稿')
  if (!await count(main, '.composer-attachment')) await addTestAttachment()
  await until(() => count(main, '.composer-attachment'), 'second draft attachment')
  assert.equal((await sent('运行日报技能')).status, 'needs_confirmation')
  const daily = skills.pop()
  assert.equal((await respond(confirm)).status, 'failed')
  assert.equal(chat.length, 2)
  skills.push(daily)
  const skill = await sent('运行日报技能')
  assert.match(skill.message, /技能「日报」/)
  assert.equal((await respond(confirm)).status, 'success')
  await until(() => workspace.threads.some(t => t.purpose === 'skill-run' && t.skillPath === daily.path), 'skill run thread')
  assert.equal(chat.at(-1).text, '/' + daily.command)
  assert.equal(chat.at(-1).attachments.length, 0)
  assert.equal(await value(main, 'textarea.chat-input'), '保留的第二稿')
  assert.equal(await count(main, '.composer-attachment'), 1)
  pass('AC-VOICE-006/008 project skill rechecked after removal, similar names and separate draft')

  assert.equal((await sent('打开模型设置')).status, 'success')
  await until(() => count(main, '.settings-provider-select'), 'model settings')
  if (!await count(main, '#claude-api-key-provider-a')) await click(main, '.settings-provider-select')
  await until(() => count(main, '#claude-api-key-provider-a'), 'stored API key field')
  assert.equal(await value(main, '#claude-api-key-provider-a'), '')
  assert.match(await js(main, 'document.querySelector("#claude-api-key-provider-a").placeholder'), /已保存/)
  const redacted = await js(main, 'window.claudeChat.getSettings()')
  assert.doesNotMatch(JSON.stringify(redacted), /fixture-secret/)
  assert.equal(redacted.settings.providers[0].hasStoredCredential, true)
  await setValue(main, '#claude-api-key-provider-a', 'synthetic-never-send')
  assert.equal((await sent('草莓信号紫色', 'command')).status, 'unsupported')
  assert.doesNotMatch(JSON.stringify(prompts), /synthetic-never-send|fixture-secret/)
  await until(() => settings.read().providers[0].apiKey === 'synthetic-never-send', 'explicit replacement')
  await until(() => value(main, '#claude-api-key-provider-a').then((s) => s === ''), 'redacted replacement')
  assert.doesNotMatch(await js(main, 'window.claudeChat.getSettings().then(JSON.stringify)'), /synthetic-never-send/)
  await capture(main, '04b-redaction')
  await click(main, 'button.settings-api-key-link')
  await until(() => !settings.read().providers[0].apiKey, 'explicit clear')
  assert.equal(settings.getSnapshot().settings.providers[0].hasStoredCredential, false)
  await setValue(main, '#claude-api-key-provider-a', 'fixture-secret')
  await until(() => settings.read().providers[0].apiKey === 'fixture-secret', 'fixture replacement')
  pass('AC-VOICE-009 renderer gets empty key with saved hint, sensitive values do not enter intent prompts')

  const runInspector = () => js(main, 'window.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyO",metaKey:true,shiftKey:true}))')
  await runInspector()
  if (dev) {
    await until(() => count(main, '[data-omni-devtools]'), 'dev inspector')
    await runInspector()
    await until(async () => !await count(main, '[data-omni-devtools]'), 'close inspector')
  } else {
    await wait(550)
    assert.equal(await count(main, '[data-omni-devtools]'), 0)
  }
  assert.equal((await sent('打开技能设置')).status, 'success')
  await until(() => count(main, '#voice-shortcut:enabled'), 'shortcut preferences')
  assert.equal(await value(main, '#voice-shortcut'), 'Option+Space')
  await setValue(main, '#voice-shortcut', 'Option+Shift+Space')
  await until(() => preferences.read().voiceShortcut === 'Option+Shift+Space', 'shortcut saved')
  await until(() => count(main, '#voice-shortcut:enabled'), 'shortcut applied')
  await setValue(main, '#voice-shortcut', 'CommandOrControl+Shift+L')
  await until(() => body(main).then((s) => s.includes('已保留原设置')), 'conflict alert')
  assert.equal(shortcuts.current, 'Option+Shift+Space')
  assert.equal(await value(main, '#voice-shortcut'), 'Option+Shift+Space')
  assert.equal(new DesktopPreferencesStore(profile).read().voiceShortcut, shortcuts.current)
  await capture(main, '05-shortcut')
  pass('AC-VOICE-010 shortcut UI persistence and failed registration, ' + (dev ? 'dev inspector visible' : 'production inspector absent'))

  assert.equal((await sent('刷新任务卡')).status, 'failed')
  assert.equal((await sent('回到项目首页')).status, 'success')
  await until(() => count(main, '[data-home-card-slug="weekly"]'), 'project card')
  assert.equal((await sent('打开进度卡片')).status, 'success')
  assert.equal(await js(main, 'document.activeElement.dataset.homeCardSlug'), 'weekly')
  const previousLoads = countRefresh
  assert.equal((await sent('刷新进度卡片')).status, 'success')
  assert.equal(countRefresh, previousLoads + 1)
  failRefresh = true
  assert.equal((await sent('刷新任务卡')).status, 'failed')
  failRefresh = false
  assert.equal((await sent('打开任务卡')).status, 'success')
  await until(() => count(main, '.project-home-modal--task'), 'task dialog')
  await capture(main, '06-task-dialog')
  pass('AC-VOICE-010 actual task dialog, named card focus and confirmed plugin reload, absent listener')

  // Shorten the real gate's timer without changing the application clock.
  gate.decisionMs = 650
  const decision = await sent('切换到 MiniMax-M3')
  assert.equal(decision.status, 'needs_confirmation')
  const expired = await receipt(results.length, 'expire decision')
  assert.equal(expired.status, 'failed')
  assert.equal(expired.id, decision.id)
  assert.equal(gate.respond({ id: decision.id, action: 'confirm' }), false)
  gate.decisionMs = 10000
  gate.executionMs = 650
  resolveFixture = 'deferred'
  // Name the target so the limited per-turn context can genuinely offer it.
  // The deferred proposal must still have a valid, visible target after expiry.
  const timedOut = await sent('早会的草莓信号稍后解读', 'command')
  assert.equal(timedOut.status, 'failed')
  assert.match(timedOut.message, /结果未知/)
  assert.equal(typeof releaseIntent, 'function')
  gate.executionMs = 12000
  resolveFixture = undefined
  const next = await sent('展开侧栏')
  assert.equal(next.status, 'success')
  const resultCount = results.length
  releaseIntent(injected('thread.pin', '早会', { pinned: true }))
  await wait(500)
  assert.equal(results.length, resultCount)
  assert.ok((await body(voice)).includes(next.message))
  assert.ok(!workspace.threads.find((t) => t.id === 'thread-news').pinnedAt)
  pass('AC-VOICE-003/004 expired selection and late model result cannot affect a later request')

  for (const [text, expected] of [['帮我截个图', /提交|转交/], ['发送是什么意思', /提交/]]) {
    assert.equal((await sent('新建对话')).status, 'success')
    const beforeChat = chat.length
    const delivered = await sent(text)
    assert.equal(delivered.status, 'success')
    assert.match(delivered.message, expected)
    assert.equal(chat.length, beforeChat + 1)
    assert.equal(chat.at(-1).text, text)
    assert.equal(chat.at(-1).attachments.length, 0)
  }
  pass('AC-VOICE-007/008 positive task and question handoff reports only submission and preserves wording')

  assert.deepEqual(failures, [], 'No renderer errors')
}

const watchdog = setTimeout(() => { console.error('Timed out'); app.exit(2) }, 150000)
app.whenReady().then(run).then(() => finish(0)).catch(async (error) => {
  console.error(error)
  for (const [name, win] of Object.entries({ main, voice })) {
    if (!win || win.isDestroyed()) continue
    try {
      console.error(name, (await body(win)).slice(0, 450))
      await capture(win, 'failure-' + name)
    } catch {}
  }
  console.error(failures.slice(-3))
  finish(1)
})
function finish(exitCode) {
  clearTimeout(watchdog)
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({
    exitCode, background, passed, failures, brokerWrites, commands: commands.map(({ utterance, mode }) => ({ utterance, mode })),
    results: results.map(({ status, message, candidates, step }) => ({ status, message, candidates, step })),
    decisions: replies.map(({ action }) => action), urls, applications,
    chat: chat.map(({ threadId, text, modelPick, attachments }) => ({ threadId, text, modelPick, attachmentCount: attachments?.length })),
    changes: operations.map(({ patch }) => patch), intentCount: prompts.length,
  }, null, 2))
  console.log(memoryChecks ? 'Memory Electron checks:' : mcpChecks ? 'MCP Electron checks:' : websiteChecks ? 'Website Electron checks:' : 'Voice Electron checks:', passed.length, 'output:', out)
  speech.dispose()
  for (const win of [main, voice]) if (win && !win.isDestroyed()) win.destroy()
  app.exit(exitCode)
}
