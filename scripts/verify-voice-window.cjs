/**
 * Isolated Electron check. Only compiled renderer/preload bundles are loaded.
 * No system mic, network, global shortcuts, user projects or provider accounts.
 */
const { app, BrowserWindow, ipcMain, session } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const ts = require('typescript')
const { createRequire } = require('node:module')

const root = path.resolve(__dirname, '..')
const dev = process.argv.includes('--dev-fixture')
const broker = process.argv.includes('--project-chat')
const brokerWrites = [], applications = []
const renderer = path.join(root, dev ? 'test-results/voice-reliability/dev' : 'dist')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agentos-voice-test-'))
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.commandLine.appendSwitch('disable-background-networking')
const out = path.resolve(process.env.VOICE_TEST_OUTPUT || path.join(root, 'test-results/voice-reliability', broker ? 'project-chat-windows' : dev ? 'dev-windows' : 'windows'))
fs.mkdirSync(out, { recursive: true })

function load(file) {
  const filename = path.resolve(root, file)
  const localRequire = createRequire(filename)
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  })
  const exports = {}
  Function('exports', 'require', outputText)(exports, (name) => {
    if (name.startsWith('.') && !name.endsWith('.json')) return load(path.resolve(path.dirname(filename), name + '.ts'))
    return localRequire(name)
  })
  return exports
}

const { DESKTOP_INVOKE_CHANNELS: invoke, DESKTOP_EVENT_CHANNELS: events } = load('src/desktop-seam.ts')
const { VoiceCommandGate } = load('electron/voice-command-gate.ts')
const { VoiceShortcutRegistration } = load('electron/voice-shortcut.ts')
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
  fs.writeFileSync(path.join(out, name + '.png'), image.toPNG())
}

const fixtures = [
  ['thread-news', '早会', 6], ['thread-a', '日报', 5], ['thread-b', '周报', 4], ['thread-c', '周报', 3],
]
const pick = { providerId: 'provider-a', anthropicModel: 'MiniMax-M2' }
let workspace = {
  activeProjectId: 'p1', activeThreadId: 'thread-a',
  projects: [['p1', '项目甲'], ['p2', '项目乙']].map(([id, name]) =>
    ({ id, name, path: path.join(profile, id), createdAt: 1, updatedAt: 1 })),
  threads: fixtures.map(([id, title, updatedAt]) => ({
    id, projectId: 'p1', title, createdAt: 1, updatedAt,
    chatState: { model: pick.anthropicModel, modelPick: pick, items: [
      { id: id + '-message', type: 'message', role: 'user', status: 'done', content: title, createdAt: 1 },
    ] },
  })),
  sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: ['p1','p2'] },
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
const settings = new ClaudeAgentSettingsStore(profile, { allowEnvConfigSource: false })
settings.save({ configSource: 'settings', activeProviderId: 'provider-a', providers: [{
  id: 'provider-a', name: 'MiniMax', apiKey: 'fixture-secret', baseUrl: 'https://test.invalid',
  model: 'MiniMax-M2', defaultSonnetModel: 'MiniMax-M3', defaultHaikuModel: 'MiniMax-M3-fast',
}] })
const preferences = new DesktopPreferencesStore(profile)
const shortcuts = new VoiceShortcutRegistration({
  register: (shortcut) => shortcut !== 'CommandOrControl+Shift+L', unregister: () => {},
}, () => {})
shortcuts.change(preferences.read().voiceShortcut, () => {})
let releaseIntent
let main, voice, failSubmit = false, failRefresh = false, resolveFixture, countRefresh = 0, failSave = false
const results = [], lookups = [], commands = [], replies = [], chat = [], urls = [], operations = [], prompts = [], failures = [], passed = []
const speech = new MacSpeechRecognitionService()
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
  results.push(result)
  voice.webContents.send(events.onVoiceCommandResult, result)
}
const gate = new VoiceCommandGate((id, waiting) => {
  main.webContents.send(events.onVoiceCommandResponse, { id, action: 'cancel' })
  sendVoice({ id, status: 'failed', message: waiting ? '选择已过期' : '结果未知' })
}, 12000, 10000)

function handlers() {
  const adapter = {
    getChatWorkspace: () => workspace,
    saveChatWorkspace: (_, state) => { workspace = state },
    validateProjectPaths: () => ({}),
    listAgentContext: () => ({ ok: true, files: [], skills, commands: [], agents: [], instructions: [] }),
    listProjectFiles: () => ({ ok: true, files: [], nodes: [], entries: [] }),
    searchAgentKnowledge: (_, ...args) => { lookups.push(args); return { ok: true, items: [] } },
    getAgentModeStatus: (_, rootPath) => ({ ok: true, rootPath, enabled: true, todoEnabled: true, instructionFile: 'AGENTS.md', missingFiles: [] }),
    getAgentModeSettings: () => ({ ok: true, settings: agentSettings }),
    saveAgentModeSettings: (_, dir, patch) => {
      if (failSave) return { ok: false, message: 'test' }
      operations.push({ dir, patch })
      Object.assign(agentSettings, patch)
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
    startSpeechRecognition: (e, opts) => speech.start(BrowserWindow.fromWebContents(e.sender), opts),
    stopSpeechRecognition: (e) => speech.stop(BrowserWindow.fromWebContents(e.sender)),
    cancelSpeechRecognition: (e) => speech.cancel(BrowserWindow.fromWebContents(e.sender)),
    submitVoiceCommand: async (event, request) => {
      assert.equal(event.sender, voice.webContents)
      if (!gate.begin(request.id)) return { ok: false, message: 'busy' }
      commands.push(request)
      main.webContents.send(events.onVoiceCommandRequest, { ...request, source: 'voice-window' })
      await wait(100) // A fast result can precede the invoke acknowledgement.
      return { ok: true, id: request.id }
    },
    respondVoiceCommand: (_, response) => {
      if (!gate.respond(response)) return { ok: false, message: 'stale' }
      replies.push(response)
      main.webContents.send(events.onVoiceCommandResponse, response)
      return { ok: true, id: response.id }
    },
    sendVoiceCommandResult: (event, result) => {
      assert.equal(event.sender, main.webContents)
      if (gate.receive(result)) sendVoice(result)
    },
    resolveOmniIntent: async (event, request) => {
      assert.equal(event.sender, main.webContents)
      assert.equal(request.requestId, commands.at(-1).id)
      const { context } = JSON.parse(request.prompt)
      assert.equal(context.utterance, request.utterance)
      prompts.push(request)
      const answer = (value) => ({ ok: true, content: JSON.stringify(typeof value === 'function' ? value(context) : value) })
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
        slug: 'weekly', rootPath: profile, pluginPath: '', status: 'ready', outputHash: 'test',
        manifest: { name: '进度', kind: 'data', preferredSize: 'small', description: 'fixture' },
        messages: [
          { version: 'v0.9', createSurface: { surfaceId: 'weekly', catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json' } },
          { version: 'v0.9', updateComponents: { surfaceId: 'weekly', components: [{ id: 'root', component: 'Text', text: '项目进度' }] } },
        ],
      }] }
    },
    openExternal: (_, url) => { urls.push(url) },
    openApp: (_, appName) => {
      applications.push(appName)
      return { ok: true, appName, message: '已打开 ' + appName }
    },
  }
  const registered = new Set()
  for (const [name, channel] of Object.entries(invoke)) {
    if (name === 'getAppVersion' || registered.has(channel)) continue
    registered.add(channel)
    ipcMain.handle(channel, adapter[name] ?? (() => ({ ok: false, currentVersion: 'test', message: 'fixture: ' + name })))
  }
  const { PROJECT_CHAT_INVOKE_CHANNELS: channel, PROJECT_CHAT_EVENT_CHANNELS: outgoing } = load('src/project-chat-ipc-seam.ts')
  // Only a missing getSnapshot channel selects the fallback chat transport.
  // In broker mode acknowledge the write and broadcast the new projection.
  if (broker) {
    let sequence = 1
    const routeGeneration = 17
    const snapshot = () => ({
      projectId: 'p1', project: { id: 'p1', name: '项目甲' }, routeGeneration,
      workspaceRevision: sequence, sequence, threads: workspace.threads,
      runs: [], pendingPrompts: [], permissionMode: 'default', unreadExternalTaskCount: 0,
    })
    ipcMain.handle(channel.getSnapshot, (_, id) => {
      assert.equal(id, 'p1')
      return { ok: true, value: snapshot() }
    })
    ipcMain.handle(channel.initializePermissionMode, () => ({ ok: true, value: 'default' }))
    ipcMain.handle(channel.getThreadStatus, () => ({ ok: false, error: { code: 'unavailable', message: 'fixture' } }))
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
  ipcMain.handle(channel.getModelCatalog, () => ({ ok: true, value: {
    activeProviderId: pick.providerId, activeAnthropicModel: pick.anthropicModel, providers: [{
      id: pick.providerId, name: 'MiniMax', model: pick.anthropicModel, defaultSonnetModel: 'MiniMax-M3',
      defaultHaikuModel: 'MiniMax-M3-fast', defaultOpusModel: '', modelSupportsImages: true,
      defaultHaikuSupportsImages: false, defaultOpusSupportsImages: false, defaultSonnetSupportsImages: true,
    }],
  } }))
  ipcMain.handle('claude-chat:get-status', (_, request) => ({
    threadId: request?.threadId ?? '', health: 'ready', active: false, configSource: 'settings',
    authentication: 'api-key', baseUrl: '', endpointHost: '', configuredModel: 'MiniMax-M2', reportedModel: '',
    permissionMode: 'default', tools: [], skills: [], plugins: [], mcpServers: [],
  }))
  ipcMain.handle('claude-chat:submit', (_, request) => {
    chat.push(request)
    if (failSubmit) throw new Error('fixture: submission rejected')
    return { requestId: 'fixture-request-' + chat.length }
  })
  ipcMain.handle('claude-chat:new-thread', () => undefined)
  ipcMain.handle('claude-chat:cancel', () => undefined)
  ipcMain.handle('agent-backend-settings:get', () => load('electron/agent-backend-settings.ts').createDefaultCliAgentBackendSettings())
  ipcMain.handle('claude-agent-settings:get', () => settings.getSnapshot())
  ipcMain.handle('claude-agent-settings:save', (_, next) => settings.save(next))
}

function createWindow(kind) {
  const win = new BrowserWindow({
    width: kind === 'main' ? 1100 : 480, height: kind === 'main' ? 720 : 372,
    show: false, frame: false, webPreferences: {
      preload: path.join(root, 'dist-electron/preload.mjs'), backgroundThrottling: false, contextIsolation: true,
    },
  })
  bindSpeechOwner(win, () => speech)
  win.webContents.on('console-message', (_, level, message) => {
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
  await click(voice, '[data-testid="voice-window-mode-' + mode + '"]')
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
  const preview = await sent('请把早会那条收起来', 'command')
  assert.equal(preview.status, 'needs_confirmation')
  assert.match(preview.message, /项目甲.*早会/)
  assert.equal(brokerWrites.length, 1)
  await capture(voice, '02-broker-preview')
  assert.equal((await respond(confirm)).status, 'success')
  assert.deepEqual(brokerWrites[1], { action: 'archiveThread', ...target })
  await until(async () => !await js(main, '[...document.querySelectorAll(".app-thread-title")].some(row => row.textContent === "早会")'),
    'project chat archive broadcast')
  assert.equal(gate.respond({ id: preview.id, action: 'confirm' }), false)
  assert.equal(brokerWrites.length, 2)
  assert.equal(await activeTitle(), '日报')
  await capture(main, '03-broker-archived')
  assert.deepEqual(failures, [])
  pass('AC-OMNI-003/007/008 Project Chat pin, noop and confirmed archive reach Main once and update the sidebar')
}

async function run() {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => done({ cancel: true }))
  handlers()
  main = createWindow('main')
  voice = createWindow('voice')
  voice.on('hide', () => gate.abandonDecision())
  await Promise.all([main.loadFile(path.join(renderer, 'index.html')), voice.loadFile(path.join(renderer, 'voice.html'))])
  main.showInactive()
  voice.showInactive()
  await until(() => count(main, 'textarea.chat-input'), 'real ChatPage')
  await until(() => count(voice, input), 'real VoiceCommandWindow')
  await wait(400)
  await capture(main, '00-chat')
  await capture(voice, '00-ready')
  console.log('Ready:', (await body(main)).slice(0, 165))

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
  assert.equal((await sent('切换到 MiniMax-M3')).status, 'needs_confirmation')
  assert.equal((await respond(confirm)).status, 'success')
  await wait(150)
  assert.match((await sent('现在用的是哪个模型')).message, /MiniMax-M3/)
  await setValue(main, 'textarea.chat-input', '自己的草稿')
  await click(main, '.composer-actions > .composer-icon-button:first-child')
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
  assert.equal((await sent('打开上一个对话')).status, 'success')
  await until(() => workspace.activeThreadId === 'thread-a', 'previous thread')
  assert.equal((await sent('打开上一个对话')).status, 'unsupported')
  assert.equal((await sent('打开下一个对话')).status, 'success')
  await until(() => workspace.activeThreadId === 'thread-news', 'next thread')
  pass('AC-VOICE-004 context switch invalidates confirmation, safe relative navigation and boundary')

  const firstIntent = prompts.length
  await setValue(main, 'textarea.chat-input', '保密草稿，不能交给助手')
  if (!await count(main, '.composer-attachment')) await click(main, '.composer-actions > .composer-icon-button:first-child')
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
    assert.equal((await sent('试试处理一下那一条记录', 'command')).status, 'unsupported')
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
  const mismatched = await sent('请把周报那条放到最前面', 'command')
  assert.notEqual(mismatched.status, 'success')
  assert.deepEqual(pinned(), originalPins)
  resolveFixture = (context) => {
    const focus = context.focus.semanticTargetId ?? context.focus.inputTargetId
    assert.equal(focus, token(context, '日报'), 'the click must identify the parent thread in the SDK context')
    return { action: 'thread.pin', target: focus, params: { pinned: true }, confidence: 0.96 }
  }
  await selectThread('日报', 'thread-a')
  const point = await sent('把这个放到最前面', 'command')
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
  voice.hide()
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
  if (!await count(main, '.composer-attachment')) await click(main, '.composer-actions > .composer-icon-button:first-child')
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
  const timedOut = await sent('草莓信号稍后解读', 'command')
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
    exitCode, passed, failures, brokerWrites, commands: commands.map(({ utterance, mode }) => ({ utterance, mode })),
    results: results.map(({ status, message, candidates }) => ({ status, message, candidates })),
    decisions: replies.map(({ action }) => action), urls, applications,
    chat: chat.map(({ threadId, text, modelPick, attachments }) => ({ threadId, text, modelPick, attachmentCount: attachments?.length })),
    changes: operations.map(({ patch }) => patch), intentCount: prompts.length,
  }, null, 2))
  console.log('Voice Electron checks:', passed.length, 'output:', out)
  speech.dispose()
  for (const win of [main, voice]) if (win && !win.isDestroyed()) win.destroy()
  app.exit(exitCode)
}
