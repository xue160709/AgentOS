import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import WebSocket, { WebSocketServer } from 'ws'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

function load(relative, mocks = {}, parent = import.meta.url) {
  const file = new URL(relative, parent)
  const req = createRequire(file)
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const exports = {}
  Function('exports', 'require', outputText)(exports, name =>
    mocks[name] ?? (name.startsWith('.') ? load(name + '.ts', mocks, file) : req(name)))
  return exports
}

const { LiveController } = load('./live/controller.ts')
const { LiveKeyStore } = load('./live/key-store.ts')
const { liveHandlers } = load('./live/ipc.ts')
const { liveExchange } = load('../src/live/workspace.ts')
const key = 'fake-test-only-0000000000'
const vault = {
  isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptString: s => Buffer.from(s).reverse(), decryptString: b => Buffer.from(b).reverse().toString(),
}

test('AC-LIVE-01: replace, remove and read sealed keys without raw fallback, including Linux', t => {
  const dir = mkdtempSync(join(tmpdir(), 'agentos-live-keys-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'live.key')
  const store = new LiveKeyStore(file, vault)
  assert.deepEqual(store.status(), { configured: false })
  assert.equal(store.read(), undefined)
  for (const value of ['', 13, 'tiny', key + '\r\nX-Header: value', 'x'.repeat(513)]) {
    assert.equal(store.update(value).error, 'invalid')
  }
  assert.deepEqual(store.update('  ' + key + '  '), { configured: true })
  assert.equal(new LiveKeyStore(file, vault).read(), key)
  assert.equal(readFileSync(file).includes(key), false)
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0)
  for (const faulty of [
    { isEncryptionAvailable: () => false }, { getSelectedStorageBackend: () => 'basic_text' },
    { encryptString: () => { throw new Error(key) } }, { decryptString: () => 'corrupt' },
  ]) {
    assert.deepEqual(new LiveKeyStore(file, { ...vault, ...faulty }, 'linux').update(key + 'x'),
      { configured: true, error: 'storage' })
    assert.equal(store.read(), key)
  }
  store.update(key + 'new')
  assert.equal(store.read(), key + 'new')
  assert.equal(readdirSync(dir).length, 1)
  assert.deepEqual(store.update(null), { configured: false })
  assert.equal(readdirSync(dir).length, 0)
})

class Socket extends EventEmitter {
  sent = []
  readyState = 1
  bufferedAmount = 0
  send(s) { this.sent.push(JSON.parse(s)) }
  ping() { this.emit('pong') }
  packet(message) { this.emit('message', Buffer.from(JSON.stringify(message))) }
  tool(name, id, text) { this.packet({ toolCall: { functionCalls: [{ name, id, args: { text } }] } }) }
  terminate() { this.readyState = 3 }
  close(code) { assert.equal(code, 1000); this.terminate() }
}

function fixture(t, overrides = {}) {
  const sockets = [], requests = [], events = [], commands = []
  const controller = new LiveController({ read: () => key, ...overrides.keys }, {
    busy: () => false, resize() {}, abandon() {}, emit: e => events.push(e), inspect: r => requests.push(r),
    submit: command => { commands.push(command); return true }, ...overrides.host,
  }, () => { const socket = new Socket(); sockets.push(socket); return socket })
  t.after(() => controller.stop())
  const start = (workspace = true) => {
    const id = randomUUID()
    const ack = controller.control({ type: 'start', id, workspace, language: 'zh' })
    const socket = sockets.at(-1)
    if (ack.ok) socket.emit('open')
    return { id, socket, ack }
  }
  return { controller, start, events, requests, commands, sockets }
}

test('AC-LIVE-02: no key, locked vault or dictation already running never dial', t => {
  for (const [error, config] of [
    ['missing', { keys: { read: () => undefined } }],
    ['storage', { keys: { read: () => { throw Error(key) } } }],
    ['busy', { host: { busy: () => true } }],
  ]) {
    const { start, sockets } = fixture(t, config)
    assert.deepEqual(start().ack, { ok: false, error })
    assert.equal(sockets.length, 0)
  }
})

test('AC-LIVE-02: reject subframes, foreign documents, hidden panels and role swaps', t => {
  const { controller } = fixture(t)
  const windowFor = url => ({ isDestroyed: () => false, isVisible: () => true, webContents: { mainFrame: { url } } })
  const mainUrl = 'file:///dist/index.html', panelUrl = 'file:///dist/voice.html'
  const main = windowFor(mainUrl + '#settings/skills'), panel = windowFor(panelUrl)
  const ipc = liveHandlers(controller, { main: () => main, panel: () => panel, mainUrl, panelUrl })
  const event = w => ({ sender: w.webContents, senderFrame: w.webContents.mainFrame })
  const call = { type: 'start', id: randomUUID() }
  assert.equal(ipc.setGeminiLiveKey(event(panel), key).error, 'unavailable')
  assert.equal(ipc.controlGeminiLive(event(main), call).ok, false)
  assert.equal(ipc.controlGeminiLive({ ...event(panel), senderFrame: { url: panelUrl } }, call).ok, false)
  panel.webContents.mainFrame.url = panelUrl + '.foreign'
  assert.equal(ipc.controlGeminiLive(event(panel), call).ok, false)
  panel.webContents.mainFrame.url = panelUrl
  panel.isVisible = () => false
  assert.equal(ipc.controlGeminiLive(event(panel), call).ok, false)
  assert.equal(controller.active, false)
})

test('AC-LIVE-03: fixed WSS endpoint with header auth, no redirects and no key in URL or setup', () => {
  const { openLiveSocket, setupLive } = load('./live/transport.ts', { ws: class {
    constructor(url, options) { this.url = url; this.options = options }
  } })
  const socket = openLiveSocket(key)
  assert.equal(socket.url, 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent')
  assert.equal(socket.options.headers['x-goog-api-key'], key)
  assert.equal(socket.options.followRedirects, false)
  const { setup } = setupLive(true, 'zh')
  assert.equal(setup.model, 'models/gemini-live-1')
  assert.deepEqual(setup.generationConfig.responseModalities, ['AUDIO'])
  assert.equal(JSON.stringify(setup).includes(key), false)
  assert.equal(setupLive(false, 'en').setup.tools, undefined)
})

test('AC-LIVE-03: local WebSocket exchanges real text and binary frames and closes cleanly', { timeout: 5000 }, async t => {
  const { LiveTransport } = load('./live/transport.ts')
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  t.after(() => {
    for (const peer of server.clients) peer.terminate()
    server.close()
  })
  await once(server, 'listening')
  const connected = once(server, 'connection')
  const client = new WebSocket('ws://127.0.0.1:' + server.address().port)
  t.after(() => client.terminate())
  const events = new EventEmitter()
  const wire = new LiveTransport(client, {
    update: event => events.emit(event.type, event),
    fail: reason => events.emit('error', Error(reason)),
  }, false, 'zh')
  t.after(() => wire.close())
  const [peer] = await connected
  const read = async () => JSON.parse((await once(peer, 'message'))[0].toString())
  assert.equal((await read()).setup.model, 'models/gemini-live-1')
  const ready = once(events, 'ready')
  peer.send(JSON.stringify({ setupComplete: {} }))
  await ready
  const input = read()
  wire.audio(new ArrayBuffer(1280))
  const audio = (await input).realtimeInput.audio
  assert.equal(audio.mimeType, 'audio/pcm;rate=16000')
  assert.equal(Buffer.from(audio.data, 'base64').length, 1280)
  const output = once(events, 'audio')
  peer.send(Buffer.from(JSON.stringify({ serverContent: {
    modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: Buffer.alloc(1920).toString('base64') } }] },
  } })))
  assert.equal((await output)[0].pcm.byteLength, 1920)
  const closed = once(peer, 'close')
  wire.close()
  assert.equal((await closed)[0], 1000)
})

test('AC-LIVE-03: 44.1/48 kHz device input produces 40 ms little-endian frames, no partial replay across mute', () => {
  for (const sampleRate of [44100, 48000, 16000]) {
    const frames = []
    let worklet
    runInNewContext(readFileSync(new URL('../src/live/capture-worklet.js', import.meta.url), 'utf8'), {
      sampleRate, AudioWorkletProcessor: class { port = { postMessage: bytes => frames.push(bytes) } },
      registerProcessor: (_id, Node) => { worklet = new Node() },
    })
    const feed = samples => {
      for (let i = 0; i < samples.length; i += 128) worklet.process([[samples.subarray(i, i + 128)]])
    }
    feed(new Float32Array(sampleRate))
    assert.equal(frames.length, 25)
    assert.ok(frames.every(pcm => pcm.byteLength === 1280))
    feed(new Float32Array(200).fill(1))
    worklet.port.onmessage({ data: true })
    feed(new Float32Array(sampleRate))
    assert.equal(frames.length, 25)
    worklet.port.onmessage({ data: false })
    feed(new Float32Array(sampleRate / 25).fill(-1))
    assert.equal(frames.length, 26)
    assert.equal(new DataView(frames.at(-1)).getInt16(0, true), -32768)
  }
})

test('AC-LIVE-03/04: setup gating, mute, old socket events and old control IDs cannot cross calls', t => {
  const { start, controller, events, requests } = fixture(t)
  const { id, socket } = start(false)
  const pcm = new Int16Array([-32768, 0, 32767]).buffer
  controller.audio(id, pcm)
  assert.equal(socket.sent.length, 1)
  socket.packet({ setupComplete: {} })
  controller.audio(id, pcm)
  controller.control({ id, type: 'mute', muted: true })
  controller.audio(id, pcm)
  assert.equal(socket.sent.length, 3)
  assert.equal(socket.sent.at(-1).realtimeInput.audioStreamEnd, true)
  socket.tool('get_current_context', 'blocked')
  assert.equal(requests.length, 0)
  assert.equal(socket.sent.at(-1).toolResponse.functionResponses[0].response.error, 'not_authorized')
  controller.stop()
  const next = start(false)
  const count = events.length
  socket.packet({ serverContent: { outputTranscription: { text: 'stale' } } })
  socket.emit('error', Error(key))
  assert.equal(events.length, count)
  assert.equal(controller.control({ id, type: 'stop' }).ok, false)
  assert.equal(controller.active, true)
  next.socket.packet({ setupComplete: {} })
  controller.audio(id, pcm)
  controller.audio(next.id, new ArrayBuffer(1))
  controller.audio(next.id, new ArrayBuffer(9000))
  assert.equal(next.socket.sent.length, 1)
})

test('AC-LIVE-04: fail closed on auth, rate, server, protocol, expiry and transport errors; no raw response', t => {
  const { start, controller, events } = fixture(t)
  for (const [trigger, expected] of [
    ...[401, 403, 429, 500].map(code => [
      ws => ws.emit('unexpected-response', {}, { statusCode: code, destroy() {} }),
      code === 429 ? 'quota' : code === 500 ? 'service' : 'invalid',
    ]),
    [ws => ws.emit('error', Error(key)), 'network'],
    [ws => ws.emit('close', 1006, Buffer.from(key)), 'network'],
    [ws => ws.emit('close', 1011, Buffer.from(key)), 'service'],
    [ws => ws.emit('message', Buffer.from(key)), 'protocol'],
    [ws => ws.packet({ setupComplete: {}, goAway: {} }), 'expired'],
    [ws => ws.emit('close', 1008, Buffer.from('invalid api key ' + key)), 'invalid'],
    [ws => ws.packet({ error: { code: 429, message: key } }), 'quota'],
  ]) {
    const { socket } = start()
    trigger(socket)
    assert.equal(controller.active, false)
    assert.equal(socket.readyState, 3)
    assert.equal(events.at(-1).error, expected)
    assert.equal(JSON.stringify(events).includes(key), false)
  }
})

test('AC-LIVE-04: setup timeout, broken heartbeat and backpressure release the session', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const { start, events } = fixture(t)
  start()
  t.mock.timers.tick(15001)
  assert.equal(events.at(-1).error, 'timeout')
  const broken = start(false)
  broken.socket.ping = () => {}
  broken.socket.packet({ setupComplete: {} })
  t.mock.timers.tick(40001)
  assert.equal(events.at(-1).error, 'timeout')
  const slow = start(false)
  slow.socket.packet({ setupComplete: {} })
  slow.socket.bufferedAmount = 1024 * 1024
  slow.socket.packet({ toolCall: { functionCalls: [{ id: '0', name: 'unknown' }] } })
  assert.equal(events.at(-1).error, 'congested')
})

test('AC-LIVE-05: only the latest exchange, never attachments, old replies, tool logs or hidden thoughts', () => {
  const items = [
    { type: 'message', role: 'assistant', content: 'old', status: 'done' },
    { type: 'message', role: 'user', content: 'request', attachments: ['private'] },
    { type: 'thinking', content: 'private' }, { type: 'tool', content: 'private' },
  ]
  assert.equal(liveExchange(items, undefined, 'get_task_result').excerpt, '')
  items.push({ type: 'message', role: 'assistant', content: 'answer', status: 'done' })
  assert.equal(liveExchange(items).excerpt, undefined)
  assert.equal(liveExchange(items, 'running', 'get_task_result').excerpt, '')
  assert.equal(liveExchange(items, undefined, 'get_conversation_summary').excerpt, 'User: request\nAgent: answer')
  assert.equal(liveExchange(items, undefined, 'get_task_result').excerpt, 'Agent: answer')
})

test('AC-LIVE-05/06: unapproved text, expired actions, duplicate decisions and changed projects', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { start, controller, events, commands, requests } = fixture(t)
  const { socket, id } = start()
  const snapshot = { projectId: 'p1', threadId: 't1', project: 'title', backend: 'Codex', thread: 'thread', phase: 'idle' }
  const reply = data => controller.workspace(requests.at(-1).id, { ...snapshot, ...data })
  socket.packet({ setupComplete: {} })
  reply({})
  socket.tool('get_task_result', 'share')
  reply({ excerpt: 'exact preview' })
  const approve = () => controller.control({ type: 'decision', id, token: requests.at(-1).id, approve: true })
  assert.equal(JSON.stringify(socket.sent).includes('exact preview'), false)
  approve()
  assert.deepEqual(socket.sent.at(-1).toolResponse.functionResponses[0].response, { excerpt: 'exact preview' })
  socket.tool('dispatch_agent_task', 'denied', 'text')
  reply({ projectId: 'p2' })
  approve()
  assert.equal(commands.length, 0)
  socket.tool('dispatch_agent_task', 'expired', 'text')
  reply({})
  t.mock.timers.tick(45001)
  approve()
  assert.equal(commands.length, 0)
  socket.tool('dispatch_agent_task', 'approved', 'do it')
  reply({})
  approve()
  approve()
  assert.equal(commands.length, 1)
  assert.equal(events.at(-1).type, 'executing')
  controller.result({ id: commands[0].id, status: 'success', message: 'local-only receipt' })
  assert.equal(socket.sent.at(-1).toolResponse.functionResponses[0].response.status, 'submitted')
  assert.equal(JSON.stringify(socket.sent).includes('local-only'), false)
})

test('AC-LIVE-06: notify once for the approved question, not another conversation or an old answer', t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { start, controller, requests, commands } = fixture(t)
  const { id, socket } = start()
  const snapshot = { projectId: 'p', threadId: 't', project: 'P', phase: 'done', questionId: 'old' }
  const answer = extra => controller.workspace(requests.at(-1).id, { ...snapshot, ...extra })
  const notifications = () => socket.sent.filter(msg => msg.realtimeInput?.text)
  socket.packet({ setupComplete: {} })
  answer({})
  socket.tool('dispatch_agent_task', 'task', 'approved')
  answer({})
  controller.control({ type: 'decision', id, token: requests.at(-1).id, approve: true })
  controller.result({ id: commands[0].id, status: 'success', message: 'sent' })
  const watch = requests.at(-1).watch
  const question = { id: 'old', type: 'message', role: 'user', content: 'approved' }
  assert.equal(liveExchange([question], undefined, undefined, watch).matches, false)
  assert.equal(liveExchange([{ ...question, id: 'new' }], undefined, undefined, watch).matches, true)
  answer({ tracked: { threadId: 'other', phase: 'done', questionId: 'new' } })
  assert.equal(notifications().length, 0)
  const poll = (questionId, phase) => {
    t.mock.timers.tick(2000)
    answer({ tracked: { threadId: 't', questionId, phase } })
  }
  poll('new', 'running')
  poll('different', 'done')
  assert.equal(notifications().length, 0)
  poll('new', 'done')
  poll('new', 'done')
  assert.equal(notifications().length, 1)
  assert.doesNotMatch(JSON.stringify(notifications()), /approved|sent/)
})

test('AC-LIVE-06: hang-up withdraws late confirmation without cancelling a submitted task or a different command', () => {
  const { VoiceCommandGate } = load('./voice-command-gate.ts')
  const expired = []
  const gate = new VoiceCommandGate((...args) => expired.push(args))
  assert.ok(gate.begin('ended'))
  gate.abandonDecision('ended')
  assert.equal(gate.receive({ id: 'ended', status: 'needs_confirmation' }), false)
  assert.equal(gate.respond({ id: 'ended', action: 'confirm' }), false)
  assert.ok(gate.begin('other'))
  gate.abandonDecision('ended')
  assert.ok(gate.receive({ id: 'other', status: 'needs_confirmation' }))
  assert.ok(gate.respond({ id: 'other', action: 'confirm' }))
  gate.abandonDecision('other')
  assert.ok(gate.receive({ id: 'other', step: 1, status: 'success' }))
  assert.deepEqual(expired, [['ended', true]])
})

test('Live UI commands execute once in the authorized project and bot counts never include profiles', t => {
  const { start, controller, events, commands, requests } = fixture(t)
  const { socket } = start()
  const answer = extra => controller.workspace(requests.at(-1).id, { projectId: 'p', phase: 'idle', ...extra })
  const result = () => socket.sent.at(-1).toolResponse.functionResponses[0].response
  socket.packet({ setupComplete: {} })
  answer({})
  socket.tool('execute_ui_command', 'stale', '打开设置页')
  answer({ projectId: 'other' })
  assert.equal(commands.length, 0)
  socket.tool('execute_ui_command', 'direct', '打开资料库')
  answer({})
  answer({})
  assert.equal(commands.length, 1)
  assert.equal(commands[0].mode, 'command')
  assert.equal(events.some(event => event.type === 'proposal'), false)
  controller.result({ id: commands[0].id, status: 'success', message: 'ok' })
  socket.tool('get_bot_count', 'counts')
  answer({ botCounts: { active: 0, archived: 3, names: ['private'] } })
  assert.deepEqual(result(), { active: 0, archived: 3 })
  socket.tool('get_bot_count', 'missing')
  answer({})
  assert.deepEqual(result(), { error: 'unavailable' })
})

test('AC-LIVE-04: slow IPC preserves frame order, never replays on mute or hangup, and bounds buffered audio', async () => {
  const { LiveAudioUplink } = load('../src/live/audio-uplink.ts')
  const sent = [], acks = [], errors = []
  const create = () => new LiveAudioUplink(pcm => {
    sent.push(new Uint8Array(pcm)[0])
    return new Promise((resolve, reject) => acks.push({ resolve, reject }))
  }, reason => errors.push(reason))
  const frames = (uplink, count) => {
    for (let i = 0; i < count; i++) uplink.push(Uint8Array.of(i).buffer)
  }
  const flush = async () => {
    while (acks.length) {
      acks.pop().resolve()
      await Promise.resolve()
    }
  }
  const live = create()
  frames(live, 30)
  assert.equal(sent.length, 12)
  await flush()
  assert.deepEqual(sent, Array.from({length: 30}, (_, i) => i))
  sent.length = 0
  frames(live, 20)
  live.clear()
  await flush()
  assert.equal(sent.length, 12)
  live.push(Uint8Array.of(100).buffer)
  assert.equal(sent.at(-1), 100)
  live.close()
  acks.pop().reject(Error('old request'))
  await Promise.resolve()
  assert.deepEqual(errors, [])
  sent.length = 0
  const blocked = create()
  frames(blocked, 100)
  assert.deepEqual(errors, ['audioBacklog'])
  await flush()
  assert.equal(sent.length, 12)
  const lost = create()
  frames(lost, 20)
  acks.pop().reject(Error('local IPC channel closed'))
  await flush()
  assert.deepEqual(errors, ['audioBacklog', 'unavailable'])
  assert.equal(sent.length, 24)
})
