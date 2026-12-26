import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

function load(file, mocks = {}) {
  const url = new URL(file, import.meta.url)
  const require = createRequire(url)
  const { outputText } = ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const exports = {}
  Function('require', 'exports', outputText)((name) => mocks[name] ?? require(name), exports)
  return exports
}

const state = load('../src/voice-state.ts')
const { actionMatchesObject } = await import('@xue160709/omni-ui-core')
const actions = load('../src/multimodal/actions.ts', {
  '@xue160709/omni-ui-react': await import('@xue160709/omni-ui-react'),
})

test('AC-VOICE-002: error followed by idle remains visible until retry', () => {
  for (const code of ['helper_exited', 'microphone_denied', 'speech_denied']) {
    const failed = state.reduceSpeechEvent(state.createInitialVoiceUiState(), {
      type: 'error',
      code,
      message: 'failed',
    })
    const idle = state.reduceSpeechEvent(failed, { type: 'status', status: 'idle' })
    assert.ok(idle.error)
    if (code !== 'helper_exited') assert.match(idle.permissionHint, /系统设置/)
    const retry = state.reduceSpeechEvent(idle, { type: 'status', status: 'starting' })
    assert.equal(retry.error + retry.permissionHint, '')
  }
})

test('AC-VOICE-003: no stale final or partial submission, ignore a late result after completion', () => {
  let s = { ...state.createInitialVoiceUiState(), finalText: '发送旧稿' }
  for (const e of [
    { type: 'status', status: 'starting' },
    { type: 'partial', text: '新建会话' },
  ])
    s = state.reduceSpeechEvent(s, e)
  assert.equal(state.selectVoiceCommandText(s), '')
  s = state.reduceVoiceCommandResult({ ...s, submittingId: 'new' }, { id: 'new', status: 'success', message: 'ok' })
  assert.equal(state.reduceVoiceCommandResult(s, { id: 'old', status: 'success', message: 'wrong' }), s)
})

test('AC-VOICE-003: shortcut messages neither complete requests nor replace results and decisions', () => {
  const pending = { ...state.createInitialVoiceUiState(), submittingId: 'current' }
  const meta = { id: 'voice-window-meta', status: 'failed', message: 'shortcut unavailable' }
  const warned = state.reduceVoiceCommandResult(pending, meta)
  assert.equal(warned.submittingId, 'current')
  assert.equal(warned.result, null)
  assert.equal(warned.error, meta.message)
  assert.equal(state.reduceVoiceCommandResult(pending, { ...meta, status: 'success' }), pending)
  for (const status of ['needs_confirmation', 'needs_clarification', 'failed', 'success']) {
    const result = { id: 'current', status, message: 'actual receipt' }
    const next = state.reduceVoiceCommandResult(warned, result)
    assert.equal(next.result, result)
    assert.equal(next.error, status === 'failed' ? result.message : '')
    assert.equal(state.reduceVoiceCommandResult(next, meta), next)
  }
})

test('AC-VOICE-004: row actions bind only their target and current commands bind the initial page', () => {
  const page = { role: 'page', id: 'page', state: { activeThreadId: 'A', activeProjectId: 'A' } }
  for (const [rowAction, pageAction, type, field] of [
    [actions.threadArchiveAction, actions.currentThreadArchiveAction, 'thread', 'threadId'],
    [actions.threadPinAction, actions.currentThreadPinAction, 'thread', 'threadId'],
    [actions.projectPinAction, actions.currentProjectPinAction, 'project', 'projectId'],
    [actions.taskCardOpenAction, actions.taskCardCreateAction, 'task-card', 'taskCardId'],
    [actions.taskCardRefreshAction, actions.taskCardRefreshAllAction, 'task-card', 'taskCardId'],
  ]) {
    const row = { role: 'list_item', id: 'row', entity: { type, id: 'B' } }
    assert.equal(actionMatchesObject(rowAction, row), true)
    assert.equal(actionMatchesObject(rowAction, page), false)
    assert.equal(actionMatchesObject(pageAction, page), true)
    assert.equal(actionMatchesObject(pageAction, row), false)
    assert.deepEqual(rowAction.paramsFrom({ target: row, candidate: { params: { [field]: 'A' } } }), { [field]: 'B' })
    if (type !== 'task-card') {
      assert.deepEqual(pageAction.paramsFrom({ target: page }), { [field]: 'A' })
      assert.equal(pageAction.modelCallable, false)
    }
  }
})

test('AC-VOICE-006: never coerce malformed Boolean parameters to enabled', () => {
  for (const enabled of ['false', undefined, null, 0]) {
    assert.equal(actions.mcpToggleAction.paramsSchema.safeParse({ serverName: 'a', enabled }).success, false)
    assert.equal(actions.threadPinAction.paramsSchema.safeParse({ pinned: enabled }).success, false)
  }
})

function speechFixture(onCapture) {
  const windows = new Map()
  const { MacSpeechRecognitionService } = load('./speech-recognition.ts', {
    electron: { BrowserWindow: { fromId: (id) => windows.get(id) } },
    '../src/desktop-seam': { DESKTOP_EVENT_CHANNELS: { onSpeechRecognitionEvent: 'speech' } },
  })
  function makeWindow(id) {
    const events = []
    const win = {
      id,
      events,
      isDestroyed: () => !windows.has(id),
      isVisible: () => true,
      webContents: { send: (_, event) => events.push(event) },
    }
    windows.set(id, win)
    return win
  }
  const main = makeWindow(1),
    voice = makeWindow(2)
  const writes = []
  const service = new MacSpeechRecognitionService(onCapture ?? ((id) => {
    service.acknowledgeVoiceCapture(id, true)
    return true
  }))
  service.connectChild = async () => {
    const helper = {
      socket: Object.assign(new EventEmitter(), {
        writable: true,
        setEncoding() {},
        end() {},
        destroy() {
          this.destroyed = true
        },
        write: (line) => writes.push(JSON.parse(line)),
      }),
      server: { close() {} },
      process: new EventEmitter(),
    }
    service.cleanupSocketPath = () => {}
    service.attachHelper(helper)
    return helper
  }
  const inject = (event) => service.handleHelperLine(JSON.stringify(event))
  return { service, main, voice, writes, inject, windows }
}

test(
  'AC-VOICE-001: concurrent owners, cancellation acknowledgement and late speech',
  { skip: process.platform !== 'darwin' },
  async () => {
    const { service, main, voice, writes, inject, windows } = speechFixture()
    const [start, blocked] = await Promise.all([
      service.start(voice, { consumer: 'voice-command' }),
      service.start(main),
    ])
    assert.equal(start.ok, true)
    assert.equal(blocked.ok, false)
    assert.equal(blocked.status, 'idle')
    assert.equal(writes.length, 1)
    assert.equal(service.getSnapshot(main).status, 'idle')
    const generation = start.generation
    windows.delete(voice.id)
    const cancelled = service.releaseWindow(voice.id)
    inject({ type: 'final', text: '旧命令', generation })
    assert.equal(main.events.length, 0)
    assert.equal(writes.at(-1).command, 'cancel')
    assert.equal((await service.start(main)).ok, false)
    inject({ type: 'status', status: 'idle', generation: generation + 1 })
    await cancelled
    const next = await service.start(main)
    assert.equal(next.ok, true)
    inject({ type: 'status', status: 'listening', generation: next.generation })
    inject({ type: 'final', text: '迟到', generation })
    inject({ type: 'status', status: 'idle', generation })
    assert.equal(service.getSnapshot(main).status, 'listening')
    assert.equal(
      main.events.some((e) => e.text),
      false,
    )
    inject({ type: 'final', text: '新的', generation: next.generation })
    assert.equal(main.events.at(-1).text, '新的')
  },
)

test('AC-VOICE-001: cancelled cold start never starts capture', { skip: process.platform !== 'darwin' }, async () => {
  const { service, voice, writes } = speechFixture()
  let ready
  const original = service.ensureChild
  service.ensureChild = () =>
    new Promise((resolve) => {
      ready = () => resolve(original())
    })
  const pending = service.start(voice)
  await service.cancel(voice)
  ready()
  assert.equal((await pending).ok, false)
  assert.equal(writes.length, 0)
})

test('AC-OMNI-009: only a live request can query once, hiding cancels the query but not a started write', async () => {
  const { VoiceCommandGate } = load('./voice-command-gate.ts')
  const expired = []
  const gate = new VoiceCommandGate((id) => expired.push(id))
  assert.ok(gate.begin('old'))
  let finish, signal
  const late = gate.resolveIntent('old', (abort) => new Promise((resolve) => { finish = resolve; signal = abort.signal }))
  assert.equal(await gate.resolveIntent('other', () => assert.fail('wrong request')), undefined)
  assert.equal(await gate.resolveIntent('old', () => assert.fail('duplicate query')), undefined)
  gate.abandonDecision()
  assert.ok(signal.aborted)
  assert.ok(gate.begin('new'))
  finish('late answer')
  assert.equal(await late, undefined)
  assert.equal(await gate.resolveIntent('new', async () => 'proposal'), 'proposal')
  gate.abandonDecision()
  assert.deepEqual(expired, ['old'])
  assert.equal(await gate.resolveIntent('new', () => assert.fail('second query')), undefined)
  assert.ok(gate.receive({ id: 'new', status: 'success' }))
})

test('AC-VOICE-003: one request, one pending decision, bounded wait, no replay or late receipts', async () => {
  const { VoiceCommandGate } = load('./voice-command-gate.ts')
  const expired = []
  const gate = new VoiceCommandGate((...args) => expired.push(args), 10, 10)
  assert.ok(gate.begin('request'))
  assert.equal(gate.begin('other'), false)
  assert.ok(gate.receive({ id: 'request', status: 'needs_clarification', candidates: [{ id: 'B' }] }))
  assert.equal(gate.respond({ id: 'request', action: 'confirm' }), false)
  assert.equal(gate.respond({ id: 'request', action: 'choose', candidateId: 'A' }), false)
  assert.ok(gate.respond({ id: 'request', action: 'choose', candidateId: 'B' }))
  assert.equal(gate.respond({ id: 'request', action: 'choose', candidateId: 'B' }), false)
  await new Promise((resolve) => setTimeout(resolve, 35))
  assert.deepEqual(expired, [['request', false]])
  assert.equal(gate.begin('request'), false)
  assert.equal(gate.receive({ id: 'request', status: 'success' }), false)
  assert.ok(gate.begin('other'))
  assert.ok(gate.receive({ id: 'other', status: 'needs_confirmation' }))
  gate.abandonDecision()
  assert.deepEqual(expired.at(-1), ['other', true])
})

test(
  'AC-VOICE-002: exited or malformed helper releases ownership and cannot write on restart',
  { skip: process.platform !== 'darwin' },
  async () => {
    const { service, voice, main } = speechFixture()
    for (const event of ['exit', 'close', 'invalid']) {
      const previous = await service.start(voice)
      assert.ok(previous.ok)
      const old = service.helper
      if (event === 'exit') old.process.emit('exit', 1)
      if (event === 'close') old.socket.emit('close')
      if (event === 'invalid') old.socket.emit('data', 'null\n')
      assert.equal(voice.events.at(-1).code, event === 'invalid' ? 'helper_bad_json' : 'helper_exited')
      assert.equal(service.getSnapshot(main).status, 'idle')
      assert.ok(old.socket.destroyed)
      const next = await service.start(main)
      assert.ok(next.ok)
      old.socket.emit(
        'data',
        JSON.stringify({ type: 'final', generation: next.generation, text: '旧连接的结果' }) + '\n',
      )
      old.process.emit('exit', 0)
      assert.equal(main.events.at(-1).status, 'starting')
      service.helper.socket.emit(
        'data',
        JSON.stringify({ type: 'status', status: 'idle', generation: next.generation }) + '\n',
      )
    }
    service.dispose()
  },
)

test('AC-VOICE-010: do not release a working shortcut on collision or preference write failure', () => {
  const choices = load('../src/voice-shortcuts.ts')
  const { VoiceShortcutRegistration } = load('./voice-shortcut.ts', { '../src/voice-shortcuts': choices })
  const registered = new Set()
  const registration = new VoiceShortcutRegistration(
    {
      register(key) {
        if (key === choices.voiceShortcuts[2]) return false
        registered.add(key)
        return true
      },
      unregister(key) {
        registered.delete(key)
      },
    },
    () => {},
  )
  assert.ok(registration.change(choices.voiceShortcuts[0], () => {}))
  for (const key of [choices.voiceShortcuts[2], 'Control+X']) {
    assert.equal(
      registration.change(key, () => assert.fail('invalid shortcut persisted')),
      false,
    )
  }
  assert.throws(
    () =>
      registration.change(choices.voiceShortcuts[1], () => {
        throw new Error('disk')
      }),
    /disk/,
  )
  assert.deepEqual([...registered], [choices.voiceShortcuts[0]])
  assert.equal(registration.current, choices.voiceShortcuts[0])
  assert.ok(registration.change(choices.voiceShortcuts[1], () => {}))
  assert.deepEqual([...registered], [choices.voiceShortcuts[1]])
  registration.dispose()
  assert.equal(registered.size, 0)
})

test('AC-VOICE-011: original BDD and colloquial replay keep gaps separate from successes', async () => {
  const { auditVoicePhrases } = await import('./voice-phrases-audit.mjs')
  const report = await auditVoicePhrases()
  assert.deepEqual(report.failures, [])
  assert.equal(report.original, 50)
  assert.ok(report.expanded >= 490)
  assert.equal(report.total, report.expanded + report.original)
  const gaps = report.results.filter((row) => row.gap)
  assert.ok(gaps.length > 0)
  assert.ok(gaps.every((row) => row.category === '未实现' && row.actual.startsWith('! ')))
  assert.ok(report.results.some((row) => row.category === '安全拒绝'))
})

test('AC-OMNI3-002/004: capture waits for the main provider, consumes only one final in its own window', { skip: process.platform !== 'darwin' }, async () => {
  let request
  const { service, main, voice, inject, writes } = speechFixture((id) => { request = id; return true })
  const starting = service.start(voice, { consumer: 'voice-command' })
  assert.ok(request)
  assert.equal(writes.length, 0)
  assert.equal(service.acknowledgeVoiceCapture('another', true), false)
  assert.equal(service.acknowledgeVoiceCapture(request, true), true)
  assert.equal(service.acknowledgeVoiceCapture(request, true), false)
  const { generation, ok } = await starting
  assert.ok(ok)
  assert.equal(writes.length, 1)
  assert.equal(service.consumeVoiceCapture(voice.id, request), false)
  inject({ type: 'status', status: 'listening', generation })
  await service.stop(voice)
  inject({ type: 'final', text: '  ', generation })
  inject({ type: 'final', text: '需要编辑', generation })
  inject({ type: 'final', text: '重复终稿', generation })
  inject({ type: 'partial', text: '迟到的中间稿', generation })
  inject({ type: 'status', status: 'idle', generation })
  assert.deepEqual(voice.events.filter(e => e.text).map(e => [e.text, e.captureId]), [['需要编辑', request]])
  assert.equal(service.isOriginalVoiceFinal(main.id, request, '需要编辑'), false)
  assert.equal(service.isOriginalVoiceFinal(voice.id, 'another', '需要编辑'), false)
  assert.equal(service.isOriginalVoiceFinal(voice.id, request, '编辑过的终稿'), false)
  assert.equal(service.isOriginalVoiceFinal(voice.id, request, '重复终稿'), false)
  assert.equal(service.isOriginalVoiceFinal(voice.id, request, '需要编辑'), true)
  assert.equal(service.consumeVoiceCapture(main.id, request), false)
  assert.equal(service.consumeVoiceCapture(voice.id, request), true)
  assert.equal(service.isOriginalVoiceFinal(voice.id, request, '需要编辑'), false)
  assert.equal(service.consumeVoiceCapture(voice.id, request), false)
})

test('AC-04: editing a transcript revokes correction even after undo, without releasing the capture', { skip: process.platform !== 'darwin' }, async () => {
  const { service, main, voice, inject } = speechFixture()
  const original = '  打开资料裤 '
  const dictate = async () => {
    const { generation, ok } = await service.start(voice, { consumer: 'voice-command' })
    assert.ok(ok)
    inject({ type: 'status', status: 'listening', generation })
    inject({ type: 'final', text: original, generation })
    inject({ type: 'status', status: 'idle', generation })
    return voice.events.findLast(event => event.type === 'final').captureId
  }
  const first = await dictate()
  assert.equal(service.isOriginalVoiceFinal(main.id, first, original, true), false)
  assert.equal(service.isOriginalVoiceFinal(voice.id, 'other', original, true), false)
  assert.equal(service.isOriginalVoiceFinal(voice.id, first, original), true)
  assert.equal(service.isOriginalVoiceFinal(voice.id, first, original.trim()), false)
  assert.equal(service.isOriginalVoiceFinal(voice.id, first, original + ' '), false)
  assert.equal(service.isOriginalVoiceFinal(voice.id, first, original, true), false)
  assert.equal(service.isOriginalVoiceFinal(voice.id, first, original), false)
  assert.equal(service.consumeVoiceCapture(main.id, first), false)
  assert.equal(service.consumeVoiceCapture(voice.id, first), true)
  assert.equal(service.consumeVoiceCapture(voice.id, first), false)
  const next = await dictate()
  assert.notEqual(next, first)
  assert.equal(service.isOriginalVoiceFinal(voice.id, next, original), true)
  assert.equal(service.consumeVoiceCapture(voice.id, next), true)
  service.dispose()
})

test('AC-04: a navigation lookup consumes its own transcript once and rejects a late result', async () => {
  const { VoiceCommandGate } = load('./voice-command-gate.ts')
  const gate = new VoiceCommandGate(() => {})
  const calls = []
  let release
  const resolve = (...args) => {
    calls.push(args)
    return new Promise(done => { release = done })
  }
  assert.ok(gate.begin('old', { utterance: '打开资料裤', verbatim: true }))
  assert.equal(await gate.resolveNavigation('other', resolve), null)
  const pending = gate.resolveNavigation('old', resolve)
  assert.equal(await gate.resolveNavigation('old', resolve), null)
  assert.deepEqual(calls, [['打开资料裤', true]])
  assert.ok(gate.receive({ id: 'old', status: 'failed' }))
  assert.ok(gate.begin('next', { utterance: '打开资料库', verbatim: false }))
  release('library')
  assert.equal(await pending, null)
  assert.equal(await gate.resolveNavigation('next', async (text, original) => {
    assert.equal(text, '打开资料库')
    assert.equal(original, false)
    return 'library'
  }), 'library')
  assert.ok(gate.receive({ id: 'next', status: 'success' }))
  assert.ok(gate.begin('hidden', { utterance: '打开设置', verbatim: false }))
  const hidden = gate.resolveNavigation('hidden', resolve)
  assert.equal(await gate.resolveIntent('hidden', () => assert.fail('racing intent')), undefined)
  gate.abandonDecision()
  release('settings.general')
  assert.equal(await hidden, null)
  assert.equal(gate.receive({ id: 'hidden', status: 'success' }), false)
})

test('AC-OMNI3-004: cancelling the provider handshake or hiding a completed transcript revokes its source', { skip: process.platform !== 'darwin' }, async () => {
  let id
  const { service, voice, writes, inject } = speechFixture((token) => { id = token; return true })
  const start = service.start(voice, { consumer: 'voice-command' })
  await service.cancel(voice)
  assert.equal((await start).ok, false)
  assert.equal(service.acknowledgeVoiceCapture(id, true), false)
  assert.equal(writes.length, 0)
  const next = service.start(voice, { consumer: 'voice-command' })
  assert.ok(service.acknowledgeVoiceCapture(id, true))
  const { generation } = await next
  inject({ type: 'final', text: '待提交', generation })
  inject({ type: 'status', status: 'idle', generation })
  await service.releaseWindow(voice.id)
  assert.equal(service.consumeVoiceCapture(voice.id, id), false)
})

test('AC-OMNI3-002/004: a partial, duplicate final, or cancelled generation cannot replace the edited transcript', () => {
  const event = (type, generation, text) => ({ type, generation, text, captureId: 'capture' })
  const fresh = state.createInitialVoiceUiState()
  const start = state.reduceSpeechEvent(fresh, { type: 'status', status: 'starting', generation: 12 })
  assert.equal(state.reduceSpeechEvent(start, event('final', 10, '上一代')), start)
  const result = state.reduceSpeechEvent(start, event('final', 12, '第一稿'))
  assert.equal(result.captureId, 'capture')
  const edited = { ...result, finalText: '编辑稿' }
  for (const type of ['partial', 'final']) assert.equal(state.reduceSpeechEvent(edited, event(type, 12, '覆盖')), edited)
  assert.equal(state.reduceSpeechEvent(fresh, event('final', 12, '已取消')), fresh)
})

test('AC-OMNI3-005/007: a receipt or approval from an earlier step cannot complete another step of the same request', () => {
  const { VoiceCommandGate } = load('./voice-command-gate.ts')
  const gate = new VoiceCommandGate(() => {})
  const id = 'one'
  assert.ok(gate.begin(id))
  const list = { id, step: 0, status: 'needs_clarification', candidates: [{ id: 'A' }] }
  assert.ok(gate.receive(list))
  assert.ok(gate.respond({ id, step: 0, action: 'choose', candidateId: 'A' }))
  assert.equal(gate.receive(list), false)
  assert.equal(gate.receive({ id, step: 0, status: 'failed' }), false)
  assert.ok(gate.receive({ id, step: 1, status: 'needs_confirmation' }))
  assert.equal(gate.respond({ id, step: 0, action: 'confirm' }), false)
  assert.ok(gate.respond({ id, step: 1, action: 'confirm' }))
  assert.equal(gate.receive({ id, step: 1, status: 'failed' }), false)
  assert.ok(gate.receive({ id, step: 2, status: 'success' }))
  assert.equal(gate.receive({ id, step: 2, status: 'failed' }), false)
})

test('AC-OMNI3-004: a main document reload cancels a pending command without touching normal dictation', { skip: process.platform !== 'darwin' }, async () => {
  const { service, voice, main, writes, inject } = speechFixture()
  const { generation } = await service.start(voice, { consumer: 'voice-command' })
  service.revokeCommandContext()
  assert.deepEqual(writes.map((entry) => entry.command), ['start', 'cancel'])
  inject({ type: 'final', text: '不应投递', generation })
  inject({ type: 'status', status: 'idle', generation: generation + 1 })
  assert.equal(voice.events.some(e => e.type === 'final'), false)
  assert.equal(voice.events.find(e => e.type === 'error')?.code, 'voice_context_lost')
  const next = await service.start(main, { consumer: 'composer' })
  service.revokeCommandContext()
  assert.equal(writes.at(-1).command, 'start')
  inject({ type: 'final', text: '继续听写', generation: next.generation })
  inject({ type: 'status', status: 'idle', generation: next.generation })
  assert.equal(main.events.find(e => e.type === 'final').text, '继续听写')
})

test('AC-OMNI3-007: only a main timeout can expire an unanswered decision', () => {
  const result = { id: 'awaiting', step: 1, status: 'needs_confirmation' }
  const current = { ...state.createInitialVoiceUiState(), result }
  const stale = { id: result.id, status: 'failed', step: 0 }
  assert.equal(state.reduceVoiceCommandResult(current, stale), current)
  assert.equal(state.reduceVoiceCommandResult(current, { id: result.id, status: 'failed' }).result.status, 'failed')
})

test('AC-OMNI3-004: clearing an idle command transcript cannot cancel subsequent composer dictation', { skip: process.platform !== 'darwin' }, async () => {
  const { service, voice, main, inject, writes } = speechFixture()
  const { generation } = await service.start(voice, { consumer: 'voice-command' })
  inject({ type: 'final', text: '置顶', generation })
  inject({ type: 'status', status: 'idle', generation })
  const { captureId } = voice.events.find(e => e.type === 'final')
  const dictation = await service.start(main)
  assert.equal((await service.cancel(voice)).ok, true)
  assert.equal(service.consumeVoiceCapture(voice.id, captureId), false)
  assert.deepEqual(writes.map(command => command.command), ['start', 'start'])
  inject({ type: 'final', text: '还在听写', generation: dictation.generation })
  inject({ type: 'status', status: 'idle', generation: dictation.generation })
  assert.equal(main.events.find(e => e.type === 'final').text, '还在听写')
})

test('an occlusion or late hide event cannot cancel a visible window, but actual context loss revokes its generation', () => {
  let onHide, unsubscribed
  const { bindSpeechOwner, hideSpeechWindow } = load('speech-window.ts', { electron: { systemPreferences: {
    subscribeLocalNotification(event, fn) {
      assert.equal(event, 'NSApplicationDidHideNotification')
      onHide = fn
      return 42
    },
    unsubscribeLocalNotification(id) { unsubscribed = id },
  } } })
  let visible = true, lost = 0
  const owner = Object.assign(new EventEmitter(), {
    id: 4, isVisible: () => visible, isMinimized: () => false, hide: () => { visible = false },
    webContents: Object.assign(new EventEmitter(), { isLoadingMainFrame: () => false }),
  })
  const released = []
  const service = { releaseWindow: id => released.push(id) }
  bindSpeechOwner(owner, () => service, () => lost++)
  owner.emit('hide')
  owner.webContents.emit('did-start-loading')
  assert.equal(lost, 0)
  hideSpeechWindow(owner, service)
  assert.equal(lost, 1)
  assert.deepEqual(released, [4])
  visible = true
  owner.emit('hide')
  assert.deepEqual(released, [4], 'late notification after re-open')
  visible = false
  owner.emit('hide')
  owner.emit('minimize')
  assert.equal(lost, 3)
  if (process.platform === 'darwin') {
    onHide()
    assert.equal(lost, 4)
  }
  const beforeClose = lost
  owner.emit('closed')
  assert.equal(lost, beforeClose + 1)
  if (process.platform === 'darwin') assert.equal(unsubscribed, 42)
})
