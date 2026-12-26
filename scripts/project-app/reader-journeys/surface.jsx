import '@xue160709/omni-ui-react/styles.css'
import '../../../src/style.css'
import '../../../src/project-app/ProjectAppHome.css'
import { Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { COLLECTION_ITEMS, collectionLibraries } from '../../../src/project-app/collection'
import { renderProject } from '../../../src/project-app/NativeTree'
import { checks } from './checks.js'

const root = document.querySelector('.project-app-native')
const items = COLLECTION_ITEMS.filter(item => item.slug !== 'writing')
  .map(item => ({ slug: item.slug, libraries: collectionLibraries(item) }))
const find = selector => root.querySelector(selector)
const all = selector => [...root.querySelectorAll(selector)]
const body = () => root.innerText.trim()
const visible = el => !!(el?.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
const assert = (value, label) => { if (!value) throw Error(label) }
const mm = label => '[data-mm-label="' + CSS.escape(label) + '"]'
const ready = () => find('.agentos-reader[aria-busy=false]') && !find('.reader-wait')
async function until(test, label, ms = 3000) {
  const deadline = Date.now() + ms
  do {
    if (test()) return
    await wait(30)
  } while (Date.now() < deadline)
  // Always sample after the last timer, even when a busy renderer delivered it late.
  if (!test()) throw Error('Timeout — ' + label)
}

let mounted
function close() { mounted?.unmount(); mounted = undefined }
function fixture(config) {
  const storage = new Map()
  const effects = [], failures = []
  const peer = config.journey === 'publications' ? { linked: true, consent: false, posts: [] } : undefined
  const openPeer = peer && (async url => {
    effects.push({ method: 'openPeer', value: url })
    return peer.linked
  })
  let failNext
  const host = async (scope, [method, args]) => {
    assert(scope === 'reading.call', 'Unexpected request ' + scope)
    if (method === failNext) {
      failNext = undefined
      throw Error('隔离测试模拟失败')
    }
    if (peer && method === 'linkCollection') {
      effects.push({ method, value: args[0] })
      if (peer.consent) peer.linked = args[0]
      return peer.consent
    }
    if (peer?.linked && method === 'get' && args[0] === 'reader.shelf.v1') {
      return structuredClone({ posts: peer.posts, materials: [], relations: [], uses: [] })
    }
    if (method === 'get') return structuredClone(storage.get(args[0]))
    if (method === 'set') {
      storage.set(args[0], structuredClone(args[1]))
      return true
    }
    if (['openExternal', 'copy', 'cite', 'exportMarkdown', 'exportCsv'].includes(method)) {
      effects.push({ method, value: args[0] })
      return true
    }
    const result = await window.fixtureRead(method, args)
    if (result?.ok === false) failures.push(method + ' ' + result.error)
    if (peer && method === 'readerFolders') {
      return { ...result, collection: { linked: peer.linked, count: 2, writing: peer.linked, followers: false } }
    }
    return result
  }
  const open = entryUrl => {
    close()
    const tree = [{ type: 'Reader', key: 1, props: { page: config.page, initialUrl: config.initialUrl }, children: [] }]
    const project = renderProject(tree, 0, { permissions: config.permissions, request: host, entryUrl, openPeer })
    root.dataset.content = project.kind
    mounted = createRoot(root)
    mounted.render(<Suspense fallback={null}>{project.content}</Suspense>)
  }
  return { open, storage, effects, failures, peer, rejectNext(method) { failNext = method } }
}

function controls(f) {
  let steps = 0
  const overflow = new Set()
  const audit = () => {
    assert(!find('iframe,object,embed,webview'), 'embedded page')
    assert(body().length > 4 && !/此资料不在当前项目的阅读范围内|页面路径不存在/.test(body()), 'blank or unsupported route')
    const alert = all('[role=alert]').find(visible)
    assert(!alert, 'unexpected alert ' + alert?.innerText.slice(0,120))
    assert(!f.failures.length, f.failures.join(', '))
    for (const a of all('a[href]')) {
      const href = a.getAttribute('href')
      assert(/^(?:\/(?!\/)|[?#].+|https?:\/\/)/.test(href), 'broken href: ' + href)
    }
    for (const el of [root, find('.ip-root'), find('.agentos-reader')]) {
      assert(el?.clientWidth && el.clientHeight, 'zero-size reader')
      if (el.scrollWidth > el.clientWidth + 2) overflow.add(el.className + ' +' + (el.scrollWidth - el.clientWidth) + 'px')
    }
  }
  const expect = async (test, label) => {
    // A new route may cold-start the restricted reader worker. Give its loading
    // state the first-mount budget, then check the rendered result separately.
    if (!ready()) await until(ready, 'loading before ' + label, 10000)
    await until(() => ready() && test(), label)
    await frame()
    assert(test(), 'unstable result ' + label)
    audit()
  }
  const see = selector => expect(() => all(selector).some(visible), selector)
  const text = value => expect(() => body().includes(value), value)
  const resolve = selector => typeof selector === 'function' ? selector() : all(selector).find(visible)
  const target = async selector => {
    await until(() => {
      const el = resolve(selector)
      return visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true'
    }, selector.label || String(selector))
    const node = resolve(selector)
    node.scrollIntoView({block: 'center', inline: 'nearest', behavior: 'instant'})
    await frame()
    assert([...node.getClientRects()].some(r => {
      const x = (Math.max(0,r.left) + Math.min(innerWidth,r.right)) / 2
      const y = (Math.max(0,r.top) + Math.min(innerHeight,r.bottom)) / 2
      return node.contains(document.elementFromPoint(x,y))
    }), 'unreachable control ' + (node.getAttribute('data-mm-label') || node.innerText || selector))
    steps++
    return node
  }
  const click = async selector => {
    const el = await target(selector)
    const top = find('.agentos-reader')?.scrollTop
    el.click()
    await frame()
    return top
  }
  const tap = label => click(mm(label))
  const byText = (label, selector = 'button,a') => {
    const lookup = () => all(selector).find(el => visible(el) && el.innerText.trim().replace(/\s+/g, ' ').startsWith(label))
    lookup.label = label
    return lookup
  }
  const fill = async (selector, value) => {
    const node = await target(selector)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value').set.call(node, value)
    assert(node.value === value, 'unavailable value ' + value)
    node.dispatchEvent(new Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    await frame()
  }
  const search = async (selector, value) => {
    await fill(selector, value)
    find(selector).form.requestSubmit()
    await frame()
  }
  const back = async (selector, top) => {
    await click('[data-reader-back]')
    await see(selector)
    if (top != null) await until(() => Math.abs(find('.agentos-reader').scrollTop - top) <= 3, 'restore scroll ' + top + ', got ' + find('.agentos-reader').scrollTop)
  }
  const result = () => {
    assert(steps > 0, 'no interaction')
    assert(!overflow.size, 'horizontal overflow ' + [...overflow].join(', '))
    return steps + ' controls'
  }
  return { assert, find, all, body, visible, mm, byText, until, expect, see, text, click, tap, fill, search, back, result }
}

async function run(config) {
  const f = fixture(config)
  const api = controls(f)
  try {
    await until(() => innerWidth === config.width, 'viewport resize')
    if (config.slug === 'quote') f.rejectNext('readerFolders')
    f.open()
    if (config.slug === 'quote') {
      await until(() => body().includes('隔离测试模拟失败'), 'folder failure')
      await api.tap('重新读取')
    }
    await until(ready, 'first render', 10000)
    await api.see('.agentos-reader-page')
    await checks[config.journey]({ ...api, ...config, ...f })
    await api.see('.agentos-reader-page')
    return { summary: api.result() }
  } catch (e) {
    const labels = all('button,a,input,select,summary').filter(visible).slice(0,15)
      .map(el => el.getAttribute('data-mm-label') || el.getAttribute('aria-label') || el.innerText.trim().slice(0,16))
    const notices = all('[role=alert],[role=status],.reader-toast,.paperTile .save:disabled').filter(visible)
      .map(el => el.getAttribute('aria-label') || el.innerText.trim().slice(0, 100))
    return { error: [e.message, ...f.failures, ...notices, body().slice(0,120), labels.join('|')].join(' ').replace(/\s+/g, ' ') }
  } finally { close() }
}
window.journeys = { items, run, close }
