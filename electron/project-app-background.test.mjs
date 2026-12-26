import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { buildSync } from 'esbuild'
import { act, createElement, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import * as omni from '@xue160709/omni-ui-react'

const { outputFiles } = buildSync({
  stdin: { resolveDir: import.meta.dirname, contents: `
    export { BackgroundRuns } from '../src/project-app/BackgroundRuns'
    export { I18nProvider } from '../src/i18n/i18n'` },
  format: 'cjs', platform: 'node', packages: 'external', bundle: true, write: false, jsx: 'automatic',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' }, logOverride: { 'duplicate-object-key': 'silent' },
})
const mod = { exports: {} }
const require = createRequire(import.meta.url)
Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports,
  id => id === '@xue160709/omni-ui-react' ? omni : require(id))
const { BackgroundRuns, I18nProvider } = mod.exports

const build = { id: 'build-test', projectId: 'p1', projectName: '研究', name: '报告', kind: 'build', status: 'running' }
const chat = { ...build, id: 'chat-test', projectName: '会议', kind: 'chat', status: 'approving',
  text: 'private-prompt', lines: [{ text: 'private-line' }] }
const result = (...value) => ({ ok: true, value })

// Exercise React effects with a synthetic desktop bridge and inspect the actual controls with the server renderer.
async function mount(t, locale = 'zh') {
  const requests = []
  const subscribers = new Set()
  const desktop = {
    projectApp(command) { return new Promise((resolve, reject) => requests.push({ command, resolve, reject })) },
    onProjectAppNotice(fn) { subscribers.add(fn); return () => subscribers.delete(fn) },
  }
  const doc = { nodeType: 9, addEventListener() {}, removeEventListener() {} }
  const win = Object.assign(new EventTarget(), { desktop, document: doc, HTMLIFrameElement: class {} })
  doc.defaultView = win
  const target = Object.assign(new EventTarget(), { nodeType: 1, ownerDocument: doc,
    nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', style: {} })
  Object.assign(globalThis, { document: doc, window: win, localStorage: { getItem: () => locale }, IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(target)
  let tree
  const focusTarget = key => ({ focus: () => { doc.activeElement = key } })
  const modal = {
    showModal() { this.open = true },
    close() { this.open = false },
    contains: key => key === 'close',
  }
  doc.getElementById = focusTarget
  // No native desktop is required. Wire only the focus and dialog refs for the layout effects.
  const attached = new Set()
  function bindRefs(node) {
    if (Array.isArray(node)) return node.forEach(bindRefs)
    const props = node?.props
    if (!props) return
    if (props.ref) {
      attached.add(props.ref)
      props.ref.current = node.type === 'dialog' ? modal : focusTarget(props['aria-haspopup'] ? 'trigger' : 'close')
    }
    bindRefs(props.children)
  }
  function Probe() {
    tree = BackgroundRuns()
    for (const ref of attached) ref.current = null
    bindRefs(tree)
    return null
  }
  const unmount = () => act(async () => root.unmount())
  t.after(async () => {
    await unmount()
    for (const key of ['document', 'window', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT']) delete globalThis[key]
  })
  await act(async () => root.render(createElement(StrictMode, null, createElement(I18nProvider, null, createElement(Probe)))))
  function controls(node = tree) {
    if (Array.isArray(node)) return node.flatMap(controls)
    if (!node?.props) return []
    if (node.props.semantic) return [node.props]
    return node.props.children ? controls(node.props.children) : []
  }
  return {
    requests, subscribers, unmount, controls, modal, doc,
    html: () => renderToStaticMarkup(createElement(omni.MultimodalProvider, null, tree)),
    notice(runsChanged = true) { for (const fn of subscribers) fn({ projectId: 'p1', runsChanged }) },
    click: button => act(async () => { button.onClick() }),
  }
}

test('AC-APP-021 only active jobs appear, newer notices win and a disposed sidebar never requests more', async t => {
  const ui = await mount(t)
  assert.equal(ui.controls().length, 0)
  assert.equal(ui.subscribers.size, 1)
  const count = ui.requests.length
  assert.deepEqual(ui.requests.at(-1).command, { op: 'runs' })
  ui.notice(false)
  assert.equal(ui.requests.length, count)
  ui.notice()
  await act(async () => ui.requests.at(-1).resolve(result(build, chat, { ...chat, id: 'done', status: 'completed' })))
  await act(async () => ui.requests[count - 1].resolve(result()))
  assert.match(ui.html(), /后台任务.*2/)
  await ui.click(ui.controls()[0])
  const html = ui.html()
  for (const text of ['data-project-app-overlay', '研究', '报告', '会议', '构建', '等待授权', '停止']) assert.ok(html.includes(text), text)
  assert.doesNotMatch(html, /private-|chat-test|build-test/)
  ui.notice()
  const late = ui.requests.at(-1)
  await ui.unmount()
  assert.equal(ui.subscribers.size, 0)
  late.resolve(result())
  ui.notice()
  assert.equal(ui.requests.at(-1), late)
})

test('AC-APP-021 stop only the selected job once, retain failed rows, and recheck after cancellation', async t => {
  const ui = await mount(t, 'en')
  await act(async () => ui.requests.at(-1).resolve(result(chat, build)))
  await ui.click(ui.controls()[0])
  const stop = () => ui.controls().find(b => b['aria-label']?.includes('会议'))
  assert.match(ui.html(), /Background tasks/)
  const first = stop()
  await act(async () => { first.onClick(); first.onClick() })
  assert.equal(ui.requests.filter(r => r.command.op === 'cancelRun').length, 1)
  assert.deepEqual(ui.requests.at(-1).command, { op: 'cancelRun', id: 'chat-test' })
  assert.equal(stop().disabled, true)
  await act(async () => ui.requests.at(-1).reject(new Error('private-system-error')))
  await act(async () => ui.requests.at(-1).resolve(result(chat, build)))
  assert.match(ui.html(), /couldn.t stop/i)
  assert.doesNotMatch(ui.html(), /private-/)
  assert.equal(stop().disabled, false)
  await ui.click(stop())
  await act(async () => ui.requests.at(-1).resolve({ ok: true }))
  assert.deepEqual(ui.requests.at(-1).command, { op: 'runs' })
  await act(async () => ui.requests.at(-1).resolve(result(build)))
  assert.doesNotMatch(ui.html(), /会议|couldn.t stop/i)
  ui.notice()
  await act(async () => ui.requests.at(-1).resolve({ ok: false, message: 'private-read-error' }))
  assert.doesNotMatch(ui.html(), /private-/)
  await ui.click(ui.controls().find(b => b.semantic.label === 'Retry'))
  await act(async () => ui.requests.at(-1).resolve(result()))
  assert.doesNotMatch(ui.html(), /研究|>Stop</)
})

test('AC-APP-021 closing a dialog restores focus, including when the last build ends', async t => {
  const ui = await mount(t)
  await act(async () => ui.requests.at(-1).resolve(result(build)))
  await ui.click(ui.controls()[0])
  assert.equal(ui.modal.open, true)
  assert.equal(ui.doc.activeElement, 'close')
  const close = () => ui.controls().find(b => b.semantic.label === '关闭')
  await ui.click(close())
  assert.equal(ui.modal.open, false)
  assert.equal(ui.doc.activeElement, 'trigger')
  await ui.click(ui.controls()[0])
  await ui.click(ui.controls().find(b => b['aria-label']?.includes('研究')))
  assert.deepEqual(ui.requests.at(-1).command, { op: 'cancelRun', id: 'build-test' })
  const cancellation = ui.requests.at(-1)
  ui.notice()
  ui.doc.activeElement = null
  await act(async () => ui.requests.at(-1).resolve(result()))
  await act(async () => cancellation.resolve({ ok: true }))
  assert.equal(ui.doc.activeElement, 'close')
  await ui.click(close())
  assert.equal(ui.doc.activeElement, 'btn-footer-settings')
  assert.equal(ui.controls().length, 0)
})

test('AC-APP-021 distinguish same-project requests by public selection before stopping',async t=>{
 const ui=await mount(t)
 const rows=['实验结果','研究方法'].map((subject,i)=>({...chat,id:'job-'+i,subject}))
 await act(async()=>ui.requests.at(-1).resolve(result(...rows)))
 await ui.click(ui.controls()[0])
 assert.match(ui.html(),/实验结果/)
 assert.match(ui.html(),/研究方法/)
 const stop=ui.controls().find(b=>b['aria-label']?.includes('研究方法'))
 await ui.click(stop)
 assert.deepEqual(ui.requests.at(-1).command,{op:'cancelRun',id:'job-1'})
})
