import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildSync } from 'esbuild'
import { auditOmniControls, renderCoverageSummary } from './omni-control-audit.mjs'
import { OMNI_MANUAL_READINESS_SCENARIOS } from './omni-manual-readiness-audit.mjs'

test('control audit rejects ID-only declarations and keeps source evidence out of the app', t => {
  const root = mkdtempSync(join(tmpdir(), 'omni-controls-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'src', 'PrivatePanel.tsx'), `<>
    <button data-mm-dom-id="alone" />
    <button data-mm-label="Open" />
    <input data-mm-sensitive="true" />
    <div onClick={open} data-mm-lable="typo" />
  </>`)
  const audit = auditOmniControls(root)
  assert.equal(audit.tsxFileCount, 1)
  assert.equal(audit.nativeControls.total, 3)
  assert.equal(audit.nativeControls.covered, 2)
  assert.equal(audit.nativeControls.missing, 1)
  assert.equal(audit.customInteractiveControls.missing, 1)
  assert.match(audit.nativeControls.gaps[0], /PrivatePanel\.tsx.*data-mm-dom-id/)
  const summary = renderCoverageSummary(audit)
  assert.doesNotMatch(summary, /PrivatePanel|data-mm-|gaps/)
  assert.match(summary, new RegExp('"manualOnlyScenarioCount": ' + OMNI_MANUAL_READINESS_SCENARIOS.length))
})

// Exercise the component callbacks with a synthetic page registry. No native picker or IPC.
const require = createRequire(import.meta.url)
const bundle = buildSync({
  entryPoints: [join(import.meta.dirname, '../src/project-app/PagePlugins.tsx')],
  bundle: true, write: false, jsx: 'automatic', format: 'cjs', platform: 'node', packages: 'external',
}).outputFiles[0].text

function fixture({ pages = [], expandedOrBusy = false } = {}) {
  const calls = []
  const desktop = { async projectApp(command) { calls.push(command); return { ok: true, value: pages } } }
  let firstBoolean = true
  const react = {
    createContext: require('react').createContext,
    memo: require('react').memo,
    useContext: () => null, // native controls without a mounted voice provider
    useLayoutEffect() {},
    useEffect() {},
    useRef(current) { return { current } },
    useState(initial) {
      if (typeof initial === 'function') return [initial(), () => {}]
      const value = Array.isArray(initial) ? pages : typeof initial === 'boolean' && firstBoolean ? expandedOrBusy : initial
      if (typeof initial === 'boolean') firstBoolean = false
      return [value, () => {}]
    },
  }
  const mod = { exports: {} }
  Function('module', 'exports', 'require', 'window', bundle)(
    mod, mod.exports, id => id === 'react' ? react : require(id), { desktop, dispatchEvent() {} },
  )
  return { ...mod.exports, calls, PageRow(props) {
    firstBoolean = true
    return mod.exports.PageRow(props)
  } }
}

function buttons(node) {
  if (Array.isArray(node)) return node.flatMap(buttons)
  if (node?.type === 'button') return [node.props]
  return node?.props ? buttons(node.props.children) : []
}

const page = { key: 'page:a', id: 'notes', owner: 'one', name: '笔记', external: true,
  root: '/private/example', navigation: [{ id: 'latest', label: '最近' }] }

test('plugin navigation keeps owner-scoped IDs across reorder, labels omit paths and clicks use the correct item', () => {
  const { PageRow } = fixture({ expandedOrBusy: true })
  const visits = []
  const menus = []
  const render = p => buttons(PageRow({ page: p, en: false, onMenu: (_, actions) => menus.push(actions), open: target => visits.push(target), title: p.root }))
  const [row, more, item] = render(page)
  assert.equal(more['aria-haspopup'], 'menu')
  row.onContextMenu({})
  more.onClick({})
  assert.equal(menus.length, 2)
  assert.ok(menus.every(menu => typeof menu.rename === 'function'))
  assert.deepEqual(visits, [])
  assert.equal(row['data-testid'], 'page-plugin-notes')
  assert.equal(item['data-testid'], 'page-item-latest')
  assert.equal(row['data-mm-label'], '笔记')
  assert.equal(item['data-mm-label'], '笔记 · 最近')
  const other = render({ ...page, key: 'page:b', owner: 'two' })
  assert.equal(new Set([row, more, item, ...other].map(b => b['data-mm-dom-id'])).size, 6)
  const reordered = render({ ...page, navigation: [{ id: 'saved', label: '收藏' }, ...page.navigation] })
  assert.equal(reordered[3]['data-mm-dom-id'], item['data-mm-dom-id'])
  assert.ok(render({ ...page, disabled: true }).every(b => b.disabled))
  row.onClick()
  assert.deepEqual(visits, [])
  item.onClick()
  assert.deepEqual(visits, [{ page, item: 'latest' }])
})

test('plugin management stays outside SDK DOM presses and native clicks retain the original commands', () => {
  const pages = [page, { ...page, owner: 'two', key: 'page:b' }]
  const { PageManager, calls } = fixture({ pages })
  const panel = PageManager({ owner: 'one', en: false })
  assert.equal(panel.props['data-mm-ignore'], 'true')
  assert.equal(panel.props['data-mm-sensitive'], 'true')
  const actions = buttons(panel)
  assert.equal(new Set(actions.map(b => b['data-mm-dom-id'])).size, 6)
  assert.deepEqual(actions.map(b => b['data-mm-label']), ['添加已有页面', '停用', '从源码更新', '恢复上一版', '撤销授权', '解除绑定'])
  assert.ok(actions.every(b => b['data-mm-sensitive'] === 'true' && !b.disabled))
  assert.deepEqual(calls, [])
  for (const button of actions) button.onClick()
  assert.deepEqual(calls, [
    { op: 'pages.add', owner: 'one' }, { op: 'pages.disable', key: page.key },
    ...['update', 'rollback', 'revoke'].map(op => ({ op, projectId: page.key })),
    { op: 'pages.remove', key: page.key },
  ])
  const busy = fixture({ pages: [{ ...page, disabled: true }], expandedOrBusy: true })
  const disabled = buttons(busy.PageManager({ owner: 'one', en: true }))
  assert.deepEqual(disabled.map(b => b['data-mm-label']), ['Add existing page', 'Enable', 'Unlink'])
  assert.ok(disabled.every(b => b.disabled))
})
