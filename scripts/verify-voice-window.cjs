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
const renderer = path.join(root, dev ? 'test-results/voice-reliability/dev' : 'dist')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agentos-voice-test-'))
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.commandLine.appendSwitch('disable-background-networking')
const out = path.resolve(process.env.VOICE_TEST_OUTPUT || path.join(root, 'test-results/voice-reliability', dev ? 'dev-windows' : 'windows'))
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
    resolveOmniIntent: (_, request) => {
      prompts.push(request)
      if (resolveFixture === 'deferred') return new Promise((resolve) => {
        releaseIntent = (value) => resolve({ ok: true, content: JSON.stringify(value) })
      })
      if (resolveFixture) return { ok: true, content: JSON.stringify(resolveFixture) }
      return { ok: false, code: 'provider_unconfigured', message: '无法识别，请在设置中配置模型。' }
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
  }
  const registered = new Set()
  for (const [name, channel] of Object.entries(invoke)) {
    if (name === 'getAppVersion' || registered.has(channel)) continue
    registered.add(channel)
    ipcMain.handle(channel, adapter[name] ?? (() => ({ ok: false, currentVersion: 'test', message: 'fixture: ' + name })))
  }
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

async function run() {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => done({ cancel: true }))
  handlers()
  main = createWindow('main')
  voice = createWindow('voice')
  await Promise.all([main.loadFile(path.join(renderer, 'index.html')), voice.loadFile(path.join(renderer, 'voice.html'))])
  main.showInactive()
  voice.showInactive()
  await until(() => count(main, 'textarea.chat-input'), 'real ChatPage')
  await until(() => count(voice, input), 'real VoiceCommandWindow')
  await wait(400)
  await capture(main, '00-chat')
  await capture(voice, '00-ready')
  console.log('Ready:', (await body(main)).slice(0, 165))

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

  const injected = (actionId, targetId, params = {}) => ({ status: 'resolved', confidence: 0.98, actionId, targetId, params })
  resolveFixture = injected('thread.pin', 'agentos.thread.thread-b', { pinned: true })
  assert.equal((await sent('请把我写周报的那条放到最前面', 'command')).status, 'success')
  await until(() => workspace.threads.find((item) => item.id === 'thread-b')?.pinnedAt, 'SDK selected B pinned')
  assert.equal(workspace.threads.filter((t) => t.pinnedAt).length, 1)
  assert.equal(workspace.activeThreadId, 'thread-news')
  resolveFixture = injected('thread.archive', 'agentos.thread.thread-b')
  assert.match((await sent('请把周报那条收起来', 'command')).message, /归档.*周报/)
  await respond(cancel)
  resolveFixture = injected('mcp.toggle', 'wrong', { enabled: 'false', serverName: 'repo' })
  const unsafe = await sent('调整仓库服务的开关', 'command')
  assert.ok(['failed', 'unsupported'].includes(unsafe.status))
  assert.equal(operations.length, 1)
  resolveFixture = undefined
  const unknown = await sent('胡萝卜信号蓝色', 'command')
  assert.equal(unknown.status, 'unsupported')
  assert.match(unknown.message, /配置.*模型/)
  assert.ok(prompts.length >= 4)
  assert.doesNotMatch(JSON.stringify(prompts), /fixture-secret|自己的草稿|private fixture|agentos-voice-test-/)
  pass('AC-VOICE-004/006/007/009 model-selected B, malformed boolean, provider unavailable, minimized prompt')


  const hypothesis = (target, actionHint = 'thread.archive', slots = {}) => ({
    intent: actionHint, actionHint, confidence: 0.96, slots,
    targetReference: { kind: 'explicit_id', objectId: 'agentos.thread.' + target },
  })
  resolveFixture = { hypotheses: [hypothesis('thread-a'), hypothesis('thread-b')] }
  const alternatives = await sent('把之前写报告的那一条收起来', 'command')
  assert.equal(alternatives.status, 'needs_clarification')
  assert.equal(alternatives.candidates.length, 2)
  const weekly = alternatives.candidates.findIndex((item) => item.label.includes('周报'))
  assert.ok(weekly >= 0)
  const chosen = await respond(options + ':nth-of-type(' + (weekly + 1) + ')')
  assert.equal(chosen.status, 'needs_confirmation')
  assert.match(chosen.message, /归档.*周报/)
  await respond(cancel)
  assert.equal(workspace.threads.filter((item) => item.archivedAt).length, 1)
  resolveFixture = injected('thread.archive', 'agentos.page.home')
  assert.ok(['unsupported', 'failed'].includes((await sent('收掉早先提到的那一条', 'command')).status))
  for (const proposal of [
    { ...injected('thread.pin', 'agentos.thread.thread-a', { pinned: true }), confidence: 0.68 },
    { hypotheses: [{ ...hypothesis('thread-a', 'thread.pin', { pinned: true }), confidence: 0.68 }] },
    { hypotheses: [hypothesis('thread-a', 'thread.archive', { threadId: 'thread-b' })] },
    { hypotheses: [{ ...hypothesis('thread-a'), missingSlots: ['threadId'] }] },
    { status: 'resolved', targetId: 'agentos.thread.thread-a', primitiveAction: 'press', confidence: 1 },
    injected('thread.archive', 'agentos.thread.does-not-exist'),
  ]) {
    resolveFixture = proposal
    assert.equal((await sent('试试处理一下那一条记录', 'command')).status, 'unsupported')
  }
  assert.equal(workspace.threads.filter((t) => t.pinnedAt).length, 1)
  assert.equal(workspace.threads.filter((t) => t.archivedAt).length, 1)
  resolveFixture = undefined
  pass('AC-VOICE-004/005 model alternatives retain their action, wrong page fallback refused')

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

  await setValue(main, 'textarea.chat-input', '保留的第二稿')
  await click(main, '.composer-actions > .composer-icon-button:first-child')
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
  releaseIntent(injected('thread.pin', 'agentos.thread.thread-news', { pinned: true }))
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
    exitCode, passed, failures, commands: commands.map(({ utterance, mode }) => ({ utterance, mode })),
    results: results.map(({ status, message, candidates }) => ({ status, message, candidates })),
    decisions: replies.map(({ action }) => action), urls,
    chat: chat.map(({ threadId, text, modelPick, attachments }) => ({ threadId, text, modelPick, attachmentCount: attachments?.length })),
    changes: operations.map(({ patch }) => patch), intentCount: prompts.length,
  }, null, 2))
  console.log('Voice Electron checks:', passed.length, 'output:', out)
  speech.dispose()
  for (const win of [main, voice]) if (win && !win.isDestroyed()) win.destroy()
  app.exit(exitCode)
}
