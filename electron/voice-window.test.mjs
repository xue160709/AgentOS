import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

function load(file, imports = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  Function('require', 'exports', outputText)(key => imports[key], exports)
  return exports
}

const { createVoiceWindowBridge, fitVoiceWindow } = load('./voice-window.ts')
const { quickActions, voiceDestination } = load('../src/voice-actions.ts', {
  './multimodal/workspace-commands': load('../src/multimodal/workspace-commands.ts'),
  './multimodal/voice-routing': load('../src/multimodal/voice-routing.ts'),
})

test('only the workspace publishes labels, only the command panel can query or resize', async () => {
  function invocation(url) {
    const senderFrame = { url }
    const sender = { mainFrame: senderFrame }
    return { sender, senderFrame, window: { webContents: sender, isDestroyed: () => false } }
  }
  const main = invocation('file:///index.html#home'), voice = invocation('file:///voice.html'), foreign = invocation('file:///preview.html')
  const updates = [], sizes = [], opens = []
  let resolve
  const bridge = createVoiceWindowBridge({
    open: () => opens.push(true),
    main: () => main.window, panel: () => voice.window,
    mainUrl: 'file:///index.html', panelUrl: 'file:///voice.html',
    notify: value => updates.push(value), resize: value => sizes.push(value),
    skills: root => new Promise(done => { assert.equal(root, '/private/project'); resolve = done }),
  })
  bridge.openVoiceWindow(voice)
  bridge.openVoiceWindow(foreign)
  bridge.openVoiceWindow({ ...main, senderFrame: { ...main.senderFrame } })
  assert.equal(opens.length, 0)
  bridge.openVoiceWindow(main)
  assert.equal(opens.length, 1)
  const scope = { token: 'scope1', project: '课程', thread: '周报' }
  bridge.publishVoiceContext(foreign, { ...scope, root: '/private/project' })
  assert.equal(bridge.getVoiceContext(voice), null)
  bridge.publishVoiceContext(main, { ...scope, root: '/private/project', messages: ['private'] })
  assert.deepEqual(updates, [scope])
  assert.deepEqual(bridge.getVoiceContext(voice), scope)
  assert.equal(bridge.getVoiceContext(foreign), null)
  assert.equal(bridge.getVoiceContext({ ...voice, senderFrame: { url: 'file:///voice.html' } }), null)
  voice.senderFrame.url = 'file:///preview.html'
  assert.equal(bridge.getVoiceContext(voice), null)
  voice.senderFrame.url = 'file:///voice.html'
  assert.equal(await bridge.listVoiceSkills(foreign, scope.token), null)
  assert.equal(await bridge.listVoiceSkills(voice, 'old'), null)
  const first = bridge.listVoiceSkills(voice, scope.token)
  resolve(['周报', '周报', '', '日报'])
  assert.deepEqual(await first, ['周报', '日报'])
  const second = bridge.listVoiceSkills(voice, scope.token)
  bridge.publishVoiceContext(main, null)
  resolve(['private'])
  assert.equal(await second, null)
  assert.equal(updates.at(-1), null)
  bridge.resizeVoiceWindow(main, 221)
  bridge.resizeVoiceWindow(voice, NaN)
  bridge.resizeVoiceWindow(voice, -1)
  bridge.resizeVoiceWindow(voice, 224.5)
  bridge.resizeVoiceWindow(voice, 88888)
  bridge.resizeVoiceWindow(voice, 'live')
  assert.deepEqual(sizes, [225, 520, 372])
})

test('a larger panel fits the visible work area without drifting on repeated resizes', () => {
  const screen = { x: -1200, y: 30, width: 1200, height: 770 }
  const result = fitVoiceWindow({ x: -150, y: 620, width: 480, height: 166 }, screen, 480, 420)
  assert.deepEqual(result, { x: -480, y: 380, width: 480, height: 420 })
  assert.deepEqual(fitVoiceWindow(result, screen, 480, 420), result)
})

test('slash actions are searchable templates, never dispatchers', () => {
  const items = quickActions('zh', ['日报', '日报增强'], '/日报')
  assert.deepEqual(items.map(i => i.text), ['运行日报技能', '运行日报增强技能'])
  assert.ok(items.every(i => i.kind === 'skill'))
  assert.equal(quickActions('zh', [], '/设置')[0].text, '打开设置')
  assert.equal(quickActions('en', [], '/SETTINGS')[0].text, 'open settings')
  assert.equal(quickActions('zh', [], '/未知项目').length, 0)
})

test('preview follows actual auto routing without claiming an action has succeeded', () => {
  for (const locale of ['zh', 'en']) {
    for (const item of quickActions(locale, ['workspace-summary'], '/')) {
      assert.equal(voiceDestination('auto', item.text), item.kind === 'skill' ? 'command' : item.kind, item.text)
    }
  }
  assert.equal(voiceDestination('auto', '总结当前对话'), 'answer')
  assert.equal(voiceDestination('auto', '打开系统设置'), 'agent_task')
  assert.equal(voiceDestination('auto', '打开设置'), 'command')
  assert.equal(voiceDestination('command', '总结当前对话'), 'command')
  assert.equal(voiceDestination('chat', '打开设置'), 'answer')
  assert.equal(voiceDestination('auto', '不要归档当前对话'), 'blocked')
})

test('a Live proposal includes already visible hover controls but never accepts later target changes', async () => {
  const { VoiceCommandSession } = load('../src/multimodal/voice-session.ts', {
    './workspace-commands': load('../src/multimodal/workspace-commands.ts'),
    './voice-routing': load('../src/multimodal/voice-routing.ts'),
  })
  const sent = [], receipts = []
  const previous = globalThis.window
  globalThis.window = { desktop: { sendVoiceCommandResult: async result => receipts.push(result) } }
  try {
    // A CSS hover can reveal controls without invalidating the cached DOM snapshot.
    let visible = 2, cached = 1
    const api = {
      recordEvent: () => { cached = visible },
      getSnapshot: () => ({ page: { id: 'chat' }, voiceRevision: cached }),
    }
    const session = new VoiceCommandSession(() => ({
      api, t: key => key, liveBackend: () => 'local',
      submitChat: async text => { sent.push(text); return true },
    }))
    const approve = id => session.submit({ id, captureId: id, live: true, mode: 'chat', utterance: id })
    assert.equal(session.captureLive('first'), true)
    cached = visible
    await approve('first')
    assert.deepEqual(sent, ['first'])
    assert.equal(receipts[0].status, 'success')
    assert.equal(session.captureLive('second'), true)
    cached = ++visible
    await approve('second')
    assert.deepEqual(sent, ['first'])
    assert.equal(receipts[1].message, 'multimodal.voiceOriginExpired')
  } finally {
    if (previous === undefined) delete globalThis.window
    else globalThis.window = previous
  }
})
