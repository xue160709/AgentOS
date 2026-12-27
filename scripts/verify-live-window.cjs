// Isolated two-window exercise. Real preload, audio worklet, UI, command gate and Live controller.
// Network, microphones, credentials and CLI are fixtures. Never touches a user's keychain.
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { pathToFileURL } = require('node:url')
const path = require('node:path')
const fs = require('node:fs')

const sample = 'fixture-gemini-not-a-key'
const field = '#gemini-live-key'
const selector = name => '[data-testid="' + name + '"]'

// Feed the same Project Chat snapshots as the desktop broker, without starting a real Agent.
exports.bindChat = ({ ipcMain, channel, chat, getWorkspace, routeGeneration, publish }) => {
  let complete
  ipcMain.handle(channel.submitRun, (_event, request) => {
    assert.equal(request.projectId, 'p1')
    assert.equal(request.threadId, 'thread-a')
    assert.deepEqual(request.attachments, [])
    chat.push(request)
    const thread = getWorkspace().threads.find(t => t.id === request.threadId)
    const startedAt = Date.now()
    const requestId = 'fixture-request-' + chat.length
    const run = { projectId: request.projectId, threadId: thread.id, requestId, routeGeneration, startedAt }
    const items = thread.chatState.items
    items.push({ id: requestId + '-user', type: 'message', role: 'user', status: 'done', content: request.text, createdAt: startedAt })
    publish([{ ...run, phase: 'running' }])
    complete = content => {
      const finishedAt = Date.now()
      items.push({ id: requestId + '-assistant', type: 'message', role: 'assistant', status: 'done', content, createdAt: finishedAt })
      publish([{ ...run, phase: 'succeeded', finishedAt, finalResult: content }])
    }
    return { ok: true, value: { requestId } }
  })
  return content => { assert.ok(complete, 'expected submission via Project Chat'); complete(content) }
}

// Pause one IPC path without slowing the network, the window or the audio clock.
function pausePoint() {
  let pending, resume
  return {
    hold() { pending = new Promise(resolve => { resume = resolve }) },
    release() { resume(); pending = undefined },
    wait() { return pending },
  }
}

exports.fixture = ({ load, profile, adapter, events, gate, speech, commands, main, panel, renderer }) => {
  const { LiveController } = load('electron/live/controller.ts')
  const { LiveKeyStore } = load('electron/live/key-store.ts')
  const { liveHandlers } = load('electron/live/ipc.ts')
  const file = path.join(profile, 'gemini-live.key')
  const keys = new LiveKeyStore(file, {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: s => Buffer.from(s).reverse(), decryptString: b => Buffer.from(b).reverse().toString(),
  })
  const sockets = []
  const dispatch = pausePoint()
  const controller = new LiveController(keys, {
    busy: () => speech.occupied,
    emit: e => { if (!panel()?.isDestroyed()) panel().webContents.send(events.onGeminiLiveEvent, e) },
    inspect: request => main().webContents.send(events.onGeminiLiveRequest, request),
    submit: request => {
      if (!gate.begin(request.id, request.mode === 'command' ? { utterance: request.utterance, verbatim: false } : undefined)) return false
      commands.push(request)
      const send = () => main().webContents.send(events.onVoiceCommandRequest, request)
      const barrier = dispatch.wait()
      if (barrier) void barrier.then(send)
      else send()
      return true
    },
    abandon: id => gate.abandonDecision(id),
    resize: compact => { if (!panel()?.isDestroyed()) panel().setSize(compact ? 368 : 480, compact ? 72 : 372) },
  }, key => {
    assert.equal(key, sample)
    const socket = Object.assign(new EventEmitter(), {
      sent: [], readyState: 1, bufferedAmount: 0,
      receive(data) { this.emit('message', Buffer.from(JSON.stringify(data))) },
      send(raw) {
        const data = JSON.parse(raw)
        if (data.setup) setImmediate(() => this.receive({ setupComplete: {} }))
        this.sent.push(data)
      },
      ping() { this.emit('pong') },
      terminate() { this.readyState = 3 },
      close(code) { assert.equal(code, 1000); this.terminate() },
      tool(name, id, text) { this.receive({ toolCall: { functionCalls: [{ id, name, args: text ? { text } : {} }] } }) },
      reply(id) { return this.sent.flatMap(msg => msg.toolResponse?.functionResponses || []).find(r => r.id === id)?.response },
      audioCount() { return this.sent.filter(msg => msg.realtimeInput?.audio).length },
    })
    sockets.push(socket)
    setImmediate(() => socket.emit('open'))
    return socket
  })
  Object.assign(adapter, liveHandlers(controller, {
    main, panel, mainUrl: pathToFileURL(path.join(renderer, 'index.html')).href,
    panelUrl: pathToFileURL(path.join(renderer, 'voice.html')).href,
    settings() {
      panel().hide()
      main().show()
      main().focus()
      main().webContents.send(events.onGeminiLiveRequest, { type: 'settings' })
    },
  }))
  // 只延迟回执，隔离桌面 IPC 拥堵与 Gemini 服务断线。
  const sendAudio = adapter.sendGeminiLiveAudio
  const audioAck = pausePoint()
  adapter.sendGeminiLiveAudio = (...args) => { sendAudio(...args); return audioAck.wait() }
  const web = { opens: 0, closes: 0, visible: false }
  adapter.projectApp = (_, command) => {
    if (command.op === 'pages.list') return { ok: true, value: [{
      owner: 'p1', key: 'page:retained', id: 'retained', name: '后台页面', root: 'retained',
      disabled: false, external: false, version: '1',
    }] }
    if (command.op === 'open') {
      web.opens++
      return { ok: true, mount: { session: 'fixture-web', manifest: { api: 2, mode: 'web', permissions: [] } } }
    }
    if (command.op === 'close') web.closes++
    if (command.op === 'web') {
      web.visible = !!command.bounds
      if (web.visible) main().webContents.send(events.onProjectAppNotice, { webReady: command.session })
    }
    return { ok: true }
  }
  return { file, sockets, controller, web, audioAck, dispatch }
}

exports.verify = async ({ main, voice, js, value, count, body, click, setValue, capture, until, wait, pass, chat, commands, prompts, liveFixture, empty }) => {
  const { sockets, controller, file } = liveFixture
  // The start button is already mounted while the local key check is pending.
  const tap = name => click(voice, selector(name) + (name === 'live-start' ? ':enabled' : ''))
  const see = name => until(() => count(voice, selector(name)), name)
  const setting = name => click(main, selector('gemini-live-' + name))
  const ready = () => until(() => count(voice, '[data-phase="listening"]'), 'listening', 6500)
  const tracksStopped = () => until(() => js(voice, 'window.testTracks.every(track => track.readyState === "ended")'), 'microphone off')
  await js(voice, `window.testTracks = []; window.micRequests = 0;
    navigator.mediaDevices.getUserMedia = async () => {
      window.micRequests++
      if (window.denyMic) throw new DOMException('fixture', 'NotAllowedError')
      if (window.waitMic) await new Promise(resolve => { window.releaseMic = resolve })
      const ctx = new AudioContext()
      const silent = ctx.createMediaStreamDestination()
      window.testTracks.push(...silent.stream.getTracks())
      return silent.stream
    }; void 0`)
  const entry = () => tap('voice-window-live')
  await setValue(voice, selector('voice-window-final-input'), '保留我的命令草稿')
  await entry()
  await see('live-settings')
  await until(() => voice.getSize()[1] === 372, 'full call panel before dial')
  await capture(voice, '01-missing')
  assert.equal(sockets.length, 0)
  assert.equal(await js(voice, 'window.micRequests'), 0)
  assert.equal((await js(voice, 'window.desktop.setGeminiLiveKey("must-not-work-0000")')).error, 'unavailable')
  await tap('live-settings')
  await until(() => count(main, field), 'global settings')
  await until(() => js(main, 'document.activeElement.id === "gemini-live-key"'), 'key focus')
  assert.equal(await js(main, 'document.querySelector("#gemini-live-key").type'), 'password')
  await setValue(main, field, 'short')
  await setting('save')
  await until(async () => (await body(main)).includes('密钥格式'), 'invalid key')
  assert.equal(fs.existsSync(file), false)
  await setValue(main, field, sample)
  await setting('save')
  await until(async () => (await body(main)).includes('已加密保存'), 'saved')
  assert.equal(await value(main, field), '')
  assert.equal(fs.readFileSync(file).includes(sample), false)
  assert.deepEqual(await js(main, 'window.desktop.getGeminiLiveKeyStatus()'), { configured: true })
  assert.equal(await js(main, 'JSON.stringify(localStorage).includes("fixture-gemini")'), false)
  await capture(main, '02-settings')
  pass('AC-LIVE-01/02 settings, no auto-connect, masked key and window ownership')
  await js(main, 'location.hash = "home"')
  await until(async () => !(await count(main, field)), 'return to project')
  voice.showInactive()
  await entry()
  await see('live-workspace')
  await capture(voice, '03-start')
  await tap('live-start')
  await ready()
  const plain = sockets.at(-1)
  assert.equal(plain.sent[0].setup.tools, undefined)
  await until(() => plain.audioCount() > 2, 'real AudioWorklet frames over IPC', 6000)
  const frame = plain.sent.find(msg => msg.realtimeInput?.audio).realtimeInput.audio
  assert.equal(frame.mimeType, 'audio/pcm;rate=16000')
  assert.equal(Buffer.from(frame.data, 'base64').length, 1280)
  await tap('live-mute')
  await until(() => plain.sent.some(msg => msg.realtimeInput?.audioStreamEnd), 'mute signalled')
  const frames = plain.audioCount()
  await wait(180)
  assert.equal(plain.audioCount(), frames)
  await tap('live-mute')
  await until(() => plain.audioCount() > frames, 'mic resumed')
  plain.receive({ serverContent: {
    inputTranscription: { text: '帮我看看当前项目' }, outputTranscription: { text: '可以开启项目访问。' },
    modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: Buffer.alloc(96000).toString('base64') } }] },
  } })
  await until(() => count(voice, '[data-phase="playing"]'), 'PCM playback')
  assert.match(await body(voice), /帮我看看当前项目/)
  assert.match(await body(voice), /可以开启项目访问/)
  await capture(voice, '04-captions')
  plain.receive({ serverContent: { interrupted: true, turnComplete: true } })
  await until(() => count(voice, '[data-phase="listening"]'), 'playback interrupted', 800)
  await setValue(voice, selector('live-text'), '继续')
  await click(voice, 'form button[type=submit]')
  await until(() => plain.sent.some(msg => msg.realtimeInput?.text === '继续'), 'text sent')
  await tap('live-collapse')
  await see('live-expand')
  await capture(voice, '05-compact')
  assert.equal(voice.getSize()[1], 72)
  await tap('live-expand')
  await tap('live-end')
  await tracksStopped()
  await until(() => !controller.active, 'session ended')
  assert.equal(plain.readyState, 3)
  assert.equal(await value(voice, selector('voice-window-final-input')), '保留我的命令草稿')
  await until(() => voice.getSize()[0] === 480 && voice.getSize()[1] <= 185, 'compact command frame after hangup')
  pass('AC-LIVE-03 audio in/out, captions, mute, interrupt, keyboard, compact, hang up and draft')
  await entry()
  await tap('live-workspace')
  await tap('live-start')
  await ready()
  await until(async () => (await body(voice)).includes('项目甲'), 'project consent')
  const session = sockets.at(-1)
  assert.equal(session.sent[0].setup.tools[0].functionDeclarations.length, 7)
  session.tool('get_current_context', 'context')
  await until(() => session.reply('context'), 'context reply')
  assert.equal(session.reply('context').project, '项目甲')
  assert.ok(!('projectId' in session.reply('context')))
  session.tool('get_bot_count', 'bots')
  await until(() => session.reply('bots'), 'Bot counts')
  assert.deepEqual(session.reply('bots'), { active: 2, archived: 1 })
  session.tool('get_conversation_summary', 'summary')
  await see('live-review')
  assert.equal(session.reply('summary'), undefined)
  await tap('live-decline')
  await until(() => session.reply('summary'), 'excerpt declined')
  assert.deepEqual(session.reply('summary'), { error: 'declined' })
  session.tool('dispatch_agent_task', 'cancelled', '取消这次任务')
  await see('live-review')
  session.receive({ toolCallCancellation: { ids: ['cancelled'] } })
  await until(async () => !(await count(voice, selector('live-review'))), 'cancelled card')
  assert.equal(commands.length, 0)
  pass('AC-LIVE-05 project context, explicit excerpt consent and remote cancellation')
  await until(() => count(main, 'textarea.chat-input'), 'active chat')
  await click(main, '.app-project-row[data-project-id="p1"] .app-project-select')
  const { web } = liveFixture
  await until(() => web.visible, 'project web surface')
  const original = { ...web }
  const initialPrompts = prompts.length
  const navigate = async (id, text, hash, panel) => {
    const before = commands.length
    const start = performance.now()
    session.tool('execute_ui_command', id, text)
    await until(() => session.reply(id), id + ' automatic UI receipt')
    const reply = session.reply(id)
    console.log('Live navigation', id, reply.status, Math.round(performance.now() - start), 'ms')
    assert.equal(reply.status, 'success', id + ' ' + JSON.stringify(reply))
    assert.equal(commands.length, before + 1)
    assert.equal(prompts.length, initialPrompts, id + ' must not launch a second model')
    assert.equal(await js(main, 'location.hash'), hash)
    assert.ok(await count(main, panel))
    assert.equal(await count(voice, selector('live-review')), 0)
  }
  const settingsPanel = '#panel-settings [data-testid="settings-model-provider-list"]'
  for (const [id, text, hash, panel, back] of [
    ['settings', '打开设置页', '#settings/general', settingsPanel, '返回到首页。'],
    ['models', '打开模型与工具', '#settings/general', settingsPanel, '返回应用。'],
    ['docs', '打开文档', '#docs', '#panel-docs', '回到首页'],
    ['memory', '打开记忆', '#memory', '[data-testid="memory-page"]', '回到首页'],
    ['library', '打开资料库。', '#library', '[data-testid="library-page"] .lib-layout', '回到首页'],
  ]) {
    await navigate(id, text, hash, panel)
    await until(() => !web.visible, 'web surface hidden')
    assert.equal(web.closes, original.closes)
    await navigate(id + '-return', back, '', '.project-app-home__web[data-state="ready"]')
    await until(() => web.visible, 'same web surface restored')
    assert.deepEqual(web, original)
  }
  pass('Live returns from settings and library to the same project page without a second model or a remount')
  await click(main, '[data-testid="page-plugin-retained"]')
  await until(() => web.opens > original.opens && web.visible, 'other page already active')
  const retained = { ...web }
  await navigate('cover', '打开设置', '#settings/general', settingsPanel)
  await navigate('uncover', '返回到首页。', '', '.project-app-home__web[data-state="ready"]')
  await until(() => web.visible, 'same underlying page visible')
  assert.deepEqual(web, retained)
  assert.ok(await count(main, '[data-testid="page-plugin-retained"][aria-current="page"]'))
  await js(main, 'Array.from(document.querySelectorAll(".app-thread-select")).find(button => button.innerText.includes("日报")).click()')
  await until(() => web.closes > retained.closes, 'leave project web surface')
  await wait(350)
  await navigate('chat-settings', '打开设置', '#settings/general', settingsPanel)
  await navigate('chat-return', '返回应用', '', '#panel-home:not([hidden])')
  assert.match(await js(main, 'document.querySelector(".app-thread-row.is-active .app-thread-select").innerText'), /日报/)
  assert.equal(chat.length, 0)
  pass('Live restores a retained page or a chat without selecting another target')
  await wait(350)
  liveFixture.dispatch.hold()
  session.receive({ serverContent: { inputTranscription: { text: '收起侧栏。' } } })
  session.tool('execute_ui_command', 'sidebar', '收起侧栏')
  await until(async () => (await body(voice)).includes('等待主窗口回复'), 'inline wait status')
  assert.match(await js(voice, 'document.querySelector("[data-testid=live-input-caption]").innerText'), /收起侧栏/)
  assert.equal(await count(voice, '.live-dots'), 1)
  await setValue(voice, selector('live-text'), '下一句草稿')
  assert.equal(await count(voice, 'form button[type=submit]:disabled'), 1)
  await js(voice, 'document.querySelector("form").requestSubmit()')
  await capture(voice, '06-waiting')
  liveFixture.dispatch.release()
  await until(() => session.reply('sidebar'), 'UI receipt')
  assert.equal(session.reply('sidebar').status, 'success')
  await until(() => count(voice, 'form button[type=submit]:enabled'), 'next message enabled after receipt')
  assert.equal(await value(voice, selector('live-text')), '下一句草稿')
  assert.equal(session.sent.some(msg => msg.realtimeInput?.text === '下一句草稿'), false)
  await setValue(voice, selector('live-text'), '')
  pass('Live keeps the caption, waveform and unsent draft during a delayed UI command')
  await until(() => count(main, '.is-sidebar-collapsed'), 'side bar collapsed')
  await wait(650) // 持久化侧栏偏好后再捕获下一次命令的页面版本。
  session.tool('dispatch_agent_task', 'stale', '这条不能执行')
  await see('live-review')
  await js(main, 'location.hash = "settings/skills"')
  await until(() => count(main, field), 'switch context while reviewing')
  await tap('live-approve')
  await until(() => session.reply('stale'), 'stale target rejected')
  assert.equal(session.reply('stale').status, 'failed')
  assert.equal(chat.length, 0)
  await js(main, 'location.hash = "home"')
  await until(async () => !(await count(main, field)), 'return to task')
  await wait(350)
  session.tool('dispatch_agent_task', 'task', '请检查当前项目的代码')
  await see('live-review')
  assert.equal(chat.length, 0)
  await capture(voice, '06-review')
  await tap('live-approve')
  await until(() => session.reply('task'), 'task returned')
  assert.equal(session.reply('task').status, 'submitted')
  assert.equal(chat.length, 1)
  assert.equal(chat[0].text, '请检查当前项目的代码')
  session.tool('dispatch_agent_task', 'task', '重复')
  await wait(120)
  assert.equal(chat.length, 1)
  assert.equal(await count(voice, selector('live-review')), 0)
  pass('AC-LIVE-06 automatic OmniUI action and selected Agent task, no duplicate dispatch')
  if (liveFixture.complete) liveFixture.complete('仅供核对的测试结果')
  else main.webContents.send('claude-chat:event', {
    type: 'result', threadId: chat[0].threadId, requestId: 'fixture-request-1',
    result: '仅供核对的测试结果', sessionId: 'test-session',
  })
  await until(() => session.sent.some(m => m.realtimeInput?.text?.includes('status: done')), 'correct completion notice', 6000)
  assert.equal(JSON.stringify(session.sent).includes('仅供核对的测试结果'), false)
  session.tool('get_task_result', 'result')
  await see('live-review')
  assert.match(await body(voice), /仅供核对的测试结果/)
  await tap('live-approve')
  await until(() => session.reply('result'), 'approved result')
  assert.equal(session.reply('result').excerpt, 'Agent: 仅供核对的测试结果')
  pass('AC-LIVE-05/06 completion notification excludes body until explicit approval')
  voice.hide()
  await until(() => !controller.active, 'hidden session released')
  await tracksStopped()
  assert.equal(session.readyState, 3)
  voice.showInactive()
  await see('live-workspace')
  assert.equal(await js(voice, 'document.querySelector(\'[data-testid="live-workspace"]\').checked'), false)
  await js(voice, 'window.denyMic = true')
  await tap('live-start')
  await until(async () => (await body(voice)).includes('麦克风权限'), 'permission error')
  assert.equal(controller.active, false)
  await js(voice, 'window.denyMic = false; window.waitMic = true')
  await tap('live-start')
  await until(() => js(voice, '!!window.releaseMic'), 'pending permission')
  await tap('live-end')
  await js(voice, 'window.waitMic = false; window.releaseMic()')
  await wait(100)
  await tracksStopped()
  await entry()
  await tap('live-start')
  await ready()
  sockets.at(-1).emit('close', 1006, Buffer.from('fixture'))
  await until(async () => (await body(voice)).includes('断开'), 'network recovery')
  await tracksStopped()
  await tap('live-start')
  await ready()
  const slow = sockets.at(-1)
  const firstFrame = slow.audioCount()
  liveFixture.audioAck.hold()
  await until(() => slow.audioCount() >= firstFrame + 12 || !controller.active, 'delayed audio IPC')
  await wait(320)
  assert.equal(slow.audioCount(), firstFrame + 12, 'bounded IPC requests while acknowledgments are held')
  liveFixture.audioAck.release()
  assert.equal(controller.active, true, 'a short IPC pause must not end a healthy call')
  await until(() => slow.audioCount() >= firstFrame + 22, 'audio continues after short pause')
  assert.equal(sockets.at(-1), slow)
  liveFixture.audioAck.hold()
  await until(async () => (await body(voice)).includes('桌面应用未能及时处理音频'), 'local overload is not reported as a network failure')
  await tracksStopped()
  liveFixture.audioAck.release()
  await tap('live-start')
  await ready()
  pass('Live survives a short IPC pause, distinguishes sustained overload and retries manually')
  await js(main, 'location.hash = "settings/skills"')
  await until(() => count(main, field), 'settings reopened')
  await until(() => count(main, selector('gemini-live-remove')), 'key present after remount')
  assert.equal(await value(main, field), '')
  await setting('remove')
  await setting('confirm-remove')
  await until(() => !controller.active && !fs.existsSync(file), 'revoke call and key')
  await tracksStopped()
  await see('live-settings')
  pass('AC-LIVE-04 hide, permission denial, late permission, network retry and key revocation')
  await js(main, 'localStorage.clear(); location.hash = "home"')
  const { firstRun } = empty()
  main.reload()
  const emptyPage = firstRun ? '.app-shell-empty__flow' : selector('project-list-empty')
  await until(() => count(main, emptyPage), 'workspace without a project')
  await tap('live-settings')
  await until(() => count(main, (firstRun ? '.live-first-run ' : '#panel-settings ') + field), 'settings with no project')
  assert.equal(await js(main, 'location.hash'), '#settings/skills')
  await capture(main, firstRun ? '07-first-run' : '07-projects-cleared')
  await setValue(main, field, sample)
  await setting('save')
  await until(() => fs.existsSync(file), 'saved with no project')
  pass(firstRun ? 'AC-LIVE-01/02 configure before the first project' : 'AC-LIVE-01/02 configure after removing the last project')
  const { nativeTheme } = require('electron')
  nativeTheme.themeSource = 'dark'
  await js(voice, 'localStorage.setItem("CodeX-UI-Template-locale-v1", "en")')
  const loaded = new Promise(resolve => voice.webContents.once('did-finish-load', resolve))
  voice.reload()
  await loaded
  voice.showInactive()
  await entry()
  await see('live-workspace')
  assert.match(await body(voice), /Talk with Gemini/)
  assert.equal(await js(voice, 'matchMedia("(prefers-color-scheme: dark)").matches'), true)
  assert.equal(await js(voice, '[...document.querySelectorAll("button")].every(b => b.getBoundingClientRect().bottom <= innerHeight && b.getBoundingClientRect().right <= innerWidth)'), true)
  assert.equal(controller.active, false)
  await capture(voice, '08-dark-en')
  pass('AC-LIVE-02 English dark window after reload, key recognized, no auto-dial')
}
