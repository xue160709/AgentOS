import assert from 'node:assert/strict'
import { on } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Worker } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { buildSync, transformSync } from 'esbuild'

const path = file => fileURLToPath(new URL(file, import.meta.url))
const javascript = code => new URL('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))

function bundle(file, platform = 'browser') {
  return buildSync({
    entryPoints: [path(file)], bundle: true, platform, write: false, minify: true,
    format: platform === 'browser' ? 'iife' : 'esm', target: 'es2020',
    define: { 'process.env.NODE_ENV': '"production"' },
  }).outputFiles[0].text
}

// Only compile these two known fixtures. Use the production guest, renderer and
// QuickJS worker, with a local in-memory transport in place of the desktop host.
function nativeApp() {
  const modules = ['client/App.tsx', 'client/review.ts'].map(file => {
    const code = transformSync(readFileSync(path('native/' + file), 'utf8'), {
      format: 'cjs', target: 'es2020', loader: 'tsx', jsx: 'automatic',
    }).code
    return JSON.stringify(file.split('.')[0]) + ':function(require,module,exports){\n' + code + '\n}'
  })
  return bundle('../../scripts/project-app/guest/index.js') + '\nglobalThis.startProjectApp({' + modules.join(',') + '})'
}

function isolate(t) {
  const worker = new Worker(javascript(`
    import { parentPort } from 'node:worker_threads'
    globalThis.self = globalThis
    globalThis.location = new URL(import.meta.url)
    globalThis.postMessage = message => parentPort.postMessage(message)
    globalThis.close = () => parentPort.close()
    ;${bundle('../../scripts/project-app/isolate/worker.js')}
    parentPort.on('message', data => self.onmessage({ data }))
  `))
  const events = on(worker, 'message', { close: ['exit'] })
  t.after(async () => { await events.return(); await worker.terminate() })
  return { post: data => worker.postMessage(data), events }
}

const text = node => typeof node === 'string' ? node : node.children.map(text).join('')
const controls = items => items.flatMap(node => typeof node === 'string'
  ? [] : [node, ...controls(node.children), ...controls(node.slots?.actions ?? [])])

test('QuickJS checks a real selection, blocks a stale result and saves once after confirmation', { timeout: 15000 }, async t => {
  const handle = (await import(javascript(bundle('native/server/index.ts', 'node')))).default
  const { post, events } = isolate(t)
  const notes = {}
  const calls = []
  let original
  let latest
  let seq = 0
  let tree = []
  const find = (type, label) => tree.find(n => n.type === type && (!label || n.props.label === label || text(n) === label))
  function change(type, label, value) {
    const { props } = find(type, label)
    assert.ok(!props.disabled)
    post({ seq: ++seq, event: props.onChange ?? props.onClick ?? props.onResult, value })
  }
  async function waitFor(rendered) {
    for (;;) {
      const event = await events.next()
      assert.ok(!event.done, 'worker exited before the requested view')
      const [message] = event.value
      if (message.failed) assert.fail(message.failed)
      if (message.method) {
        calls.push(message.method)
        const [arg, item] = message.args
        let value
        switch (message.method) {
          case 'project.get': value = { theme: 'light' }; break
          case 'storage.get': value = notes[arg] ?? null; break
          case 'storage.set': notes[arg] = item; value = true; break
          case 'server.call': value = await handle(arg); break
          case 'agent.capabilities':
            value = { bots: [{ id: 'b1', name: '研究员' }, { id: 'b2', name: '审阅者' }] }
            break
          case 'agent.list': value = latest ? [{ ...latest, text: '截断摘要' }] : []; break
          case 'agent.get':
            assert.equal(arg, latest.id)
            value = latest
            break
          case 'agent.run':
            original = arg
            value = latest = { ...arg, id: 'r1', sequence: 1, text: '模拟答复', progress: '正在生成', status: 'completed' }
            break
          case 'agent.retry':
            assert.equal(arg, 'r4')
            assert.notEqual(item, original.key)
            assert.deepEqual(message.args[2], original)
            value = latest = { ...original, id: 'r5', key: item, rootKey: original.key,
              sequence: 2, text: '', progress: '正在生成', status: 'running' }
            break
          case 'agent.cancel':
            assert.equal(arg, 'r5')
            value = latest = { ...latest, sequence: 3, status: 'cancelled' }
            break
          default: assert.fail('unexpected request ' + message.method)
        }
        post({ id: message.id, ok: true, value })
      }
      if (message.tree) {
        tree = controls(message.tree)
        if (rendered()) return
      }
    }
  }

  post({ init: nativeApp() })
  await waitFor(() => find('Select', '核查助手'))
  change('Select', '核查助手', 'b1')
  await waitFor(() => find('ChatPanel'))
  const panel = () => find('ChatPanel')?.props
  const key = panel().input.key
  assert.equal(panel().input.botId, 'b1')
  assert.match(panel().input.text, /32%/)
  assert.equal(panel().mode, 'direct')
  change('ChatPanel', null, '原段建议')
  await waitFor(() => find('Button', '确认保存批注'))
  assert.deepEqual(notes, {})
  const stale = panel().onResult
  change('Tabs', null, 'find')
  await waitFor(() => panel()?.input.subject.id === 'find')
  assert.equal(find('Button', '确认保存批注').props.disabled, true)
  post({ seq: ++seq, event: stale, value: '过期答复' })
  change('Tabs', null, 'check')
  await waitFor(() => panel()?.input.subject.id === 'check')
  change('Button', '确认保存批注')
  change('Button', '确认保存批注')
  await waitFor(() => tree.some(n => n.props.title === '已保存的批注'))
  assert.deepEqual(notes, { 'note.check.v1': '原段建议' })
  assert.equal(calls.filter(method => method === 'storage.set').length, 1)

  for (const mode of ['window', 'inline', 'sidebar', 'floating']) {
    change('Select', '呈现方式', mode)
    await waitFor(() => panel()?.mode === mode)
    assert.equal(panel().input.key, key)
  }
  assert.ok(!calls.includes('agent.run'))
  change('Select', '呈现方式', 'headless')
  await waitFor(() => find('Button', '开始核查')?.props.disabled === false)
  assert.ok(!panel())
  change('Button', '开始核查')
  const enabled = label => find('Button', label)?.props.disabled === false
  const pageText = () => text(tree[0])
  await waitFor(() => find('Button', '采用结果'))
  assert.match(pageText(), /已完成/)
  assert.doesNotMatch(pageText(), /正在生成/)
  assert.ok(!find('Button', '重新核查'))

  // The separate window completed a follow-up after this page was rendered.
  // Never apply the older text or silently substitute an unseen newer answer.
  latest = { ...latest, id: 'r2', key: 'question', rootKey: key, followup: true, text: '新一轮答复' }
  change('Button', '采用结果')
  await waitFor(() => enabled('采用结果') && pageText().includes('新一轮答复'))
  assert.doesNotMatch(pageText(), /截断摘要/)
  assert.ok(!find('Button', '确认替换批注'))
  change('Button', '采用结果')
  await waitFor(() => find('Button', '确认替换批注'))
  change('Button', '取消')
  await waitFor(() => enabled('刷新进度') && !find('Button', '确认替换批注'))

  latest = { ...latest, id: 'r3', needsInput: true, status: 'interrupted' }
  change('Button', '刷新进度')
  await waitFor(() => enabled('刷新进度') && pageText().includes('重新输入追问'))
  assert.ok(!find('Button', '重新核查'))
  assert.ok(!find('Button', '采用结果'))
  assert.doesNotMatch(pageText(), /正在生成/)

  latest = { ...latest, id: 'r4', key, followup: false, status: 'failed' }
  change('Button', '刷新进度')
  await waitFor(() => enabled('重新核查') && pageText().includes('执行失败'))
  change('Button', '重新核查')
  await waitFor(() => enabled('停止'))
  change('Button', '停止')
  await waitFor(() => enabled('重新核查') && pageText().includes('已停止'))
  assert.doesNotMatch(pageText(), /正在生成/)
  for (const method of ['agent.run', 'agent.retry', 'agent.cancel']) {
    assert.equal(calls.filter(name => name === method).length, 1)
  }
  assert.deepEqual(notes, { 'note.check.v1': '原段建议' })

  change('Select', '呈现方式', 'direct')
  await waitFor(panel)
  change('Select', '核查方式', 'group')
  await waitFor(() => find('Button', '研究员'))
  change('Button', '研究员')
  await waitFor(() => find('Button', '✓ 研究员'))
  assert.ok(!panel())
  change('Button', '审阅者')
  await waitFor(panel)
  assert.deepEqual(panel().input.candidates, ['b1', 'b2'])
})
