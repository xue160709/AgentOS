import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSync } from 'esbuild'
import { resolve } from 'node:path'

// Bundle the same module instance for the real controller and the execution guard.
const { outputFiles } = buildSync({
  bundle: true, platform: 'node', format: 'esm', write: false,
  stdin: {
    resolveDir: resolve(import.meta.dirname, '..'),
    contents: `export * from './src/multimodal/navigation-readback'
               export * from './src/hooks/auto-save-controller'`,
  },
})
const { createAutoSaveController, hasUnsettledAutoSave, navigateAndVerify } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

const page = (view, state = {}) => ({
  id: 'agentos.page.' + view,
  state: { activeViewId: view.split('.')[0], activeProjectId: 'p1', ...state },
})
function fixture(t) {
  const dom = new Map()
  const location = { hash: '' }
  let current = page('home'), writes = 0
  const before = { window: globalThis.window, document: globalThis.document }
  globalThis.window = { location }
  globalThis.document = {
    querySelector(selector) {
      return selector.split(', ').map(key => dom.get(key)).find(Boolean) ?? null
    },
  }
  t.after(() => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
  })
  return {
    dom, location,
    get writes() { return writes },
    page(value) { current = value },
    show(key, attrs = {}) {
      dom.set(key, { closest: () => null, checkVisibility: () => true, ...attrs })
    },
    run(destination, effect = () => {}, options = {}) {
      return navigateAndVerify({
        destination, readPage: () => current, t: key => key, message: 'ok', timeoutMs: 2000,
        execute(onRead) { writes++; effect(onRead) }, ...options,
      })
    },
  }
}

test('AC-03 settings wait for the real lazy panel, exact hash and selected subcategory', async t => {
  const host = fixture(t)
  const target = { kind: 'settings', category: 'agent' }
  const pending = host.run(target, () => {
    host.page(page('settings.agent', { settingsCategory: 'agent' }))
    host.location.hash = '#settings/agent'
    host.show('.app-sidebar [data-settings-category="agent"].is-active')
    host.show('#panel-settings #agent-mode-context-heading')
  })
  let completed = false
  pending.then(() => { completed = true })
  await new Promise(resolve => setTimeout(resolve, 28))
  assert.equal(completed, false)
  host.show('#panel-settings #agent-mode-user:enabled')
  assert.deepEqual(await pending, { status: 'changed', message: 'ok' })
  assert.equal((await host.run(target)).status, 'unchanged')
  assert.equal(host.writes, 1)
  host.location.hash = '#settings/general'
  assert.equal((await host.run(target, undefined, { timeoutMs: 5 })).status, 'unverified')
  assert.equal(host.writes, 2)
})

test('AC-03 settings need loaded content even with no configured accounts', async t => {
  const host = fixture(t)
  for (const [category, title, ready] of [
    ['general', '#panel-settings #model-tools-title', '#panel-settings [data-testid="settings-model-provider-list"]'],
    ['skills', '#panel-settings #settings-section-language-heading', '#panel-settings #voice-shortcut:enabled'],
  ]) {
    const target = { kind: 'settings', category }
    host.page(page('settings.' + category, { settingsCategory: category }))
    host.location.hash = '#settings/' + category
    host.show('.app-sidebar [data-settings-category="' + category + '"].is-active')
    host.show(title)
    assert.equal((await host.run(target, undefined, { timeoutMs: 5 })).status, 'unverified')
    host.show(ready)
    assert.equal((await host.run(target)).status, 'unchanged')
  }
})

test('AC-03 search must use the literal query in the requested scope, without replay', async t => {
  const host = fixture(t)
  const target = { kind: 'search', scope: 'messages', query: '  A/B  “打开设置”  ' }
  host.show('.app-search-panel[data-search-scope="files"]')
  host.show('#app-search-input', { value: target.query })
  assert.equal((await host.run(target, undefined, { timeoutMs: 5 })).status, 'unverified')
  host.show('.app-search-panel[data-search-scope="messages"]')
  host.show('#app-search-input', { value: target.query.trim() })
  assert.equal((await host.run(target, undefined, { timeoutMs: 5 })).status, 'unverified')
  assert.equal((await host.run(target, () => host.show('#app-search-input', { value: target.query }))).status, 'changed')
  assert.equal(host.writes, 3)
})

test('AC-03 do not acknowledge a loading view, hidden panel, or another project', async t => {
  const host = fixture(t)
  const library = { kind: 'view', view: 'library' }
  const result = await host.run(library, () => {
    host.page(page('library'))
    host.location.hash = '#library'
    host.show('[data-testid="library-page"]')
  }, { timeoutMs: 5 })
  assert.equal(result.status, 'unverified')
  assert.equal((await host.run({ kind: 'files', open: true })).status, 'rejected')
  const next = await host.run(library, () => {
    host.show('[data-testid="library-page"] .lib-layout')
    host.page(page('library', { activeProjectId: 'p2' }))
  }, { timeoutMs: 5 })
  assert.equal(next.status, 'unverified')
  assert.equal(host.writes, 2)
})

test('AC-03 a stale status panel cannot stand in for a refresh acknowledgment', async t => {
  const host = fixture(t)
  const refresh = { kind: 'status', refresh: true }
  assert.equal((await host.run(refresh)).status, 'rejected')
  host.show('.agent-status-trigger')
  host.show('#agent-status-panel')
  assert.equal((await host.run({ kind: 'status', refresh: false }, undefined, { timeoutMs: 5 })).status, 'unverified')
  host.show('.agent-status-panel__overview')
  assert.equal((await host.run({ kind: 'status', refresh: false })).status, 'unchanged')
  assert.equal((await host.run(refresh, undefined, { timeoutMs: 5 })).status, 'unverified')
  assert.equal((await host.run(refresh, onRead => onRead())).status, 'changed')
  assert.equal(host.writes, 3)
})

test('AC-03 a plugin mounted in the project workspace is not the project home', async t => {
  const host = fixture(t)
  host.show('.project-app-native')
  host.show('.app-main[data-project-subpage]')
  const destination = { kind: 'home', projectId: 'p1' }
  const response = await host.run(destination, () => host.dom.delete('.app-main[data-project-subpage]'))
  assert.equal(response.status, 'changed')
  assert.equal((await host.run(destination)).status, 'unchanged')
  assert.equal(host.writes, 1)
})

test('AC-03 sidebar class changes alone are insufficient and a different drawer stays open', async t => {
  const host = fixture(t)
  let collapsed = false, width = 240, opacity = '1'
  const before = globalThis.getComputedStyle
  globalThis.getComputedStyle = () => ({ opacity })
  t.after(() => {
    if (before) globalThis.getComputedStyle = before
    else delete globalThis.getComputedStyle
  })
  host.show('#app-shell', { classList: { contains: () => collapsed } })
  host.show('#app-shell .app-sidebar', { getBoundingClientRect: () => ({ width }) })
  const target = { kind: 'sidebar', collapsed: true }
  const pending = host.run(target, () => { collapsed = true })
  let resolved = false
  pending.then(() => { resolved = true })
  await new Promise(resolve => setTimeout(resolve, 28))
  assert.equal(resolved, false)
  width = 0
  opacity = '0'
  assert.equal((await pending).status, 'changed')
  host.show('#app-file-panel', { getAttribute: () => 'false' })
  host.show('#workspace-side-panel-files', { hasAttribute: key => key === 'hidden' })
  assert.equal((await host.run({ kind: 'files', open: false })).status, 'unchanged')
  assert.equal(host.writes, 1)
})

test('AC-05 blocked navigation does not flush, unmount or discard a pending settings draft', async t => {
  const host = fixture(t)
  host.page(page('settings.agent', { settingsCategory: 'agent' }))
  const writes = []
  const controller = createAutoSaveController({
    save: async value => { writes.push(value) }, savedResetMs: 0, debounceMs: 10000,
  })
  t.after(() => controller.dispose({ flushOnDispose: false }))
  controller.scheduleSave('synthetic draft')
  assert.equal((await host.run({ kind: 'resume' })).code, 'navigationEdit')
  const leave = () => host.run({ kind: 'view', view: 'docs' }, () => {
    controller.dispose()
    host.location.hash = '#docs'
    host.page(page('docs'))
    host.show('#panel-docs')
  })
  assert.equal((await leave()).code, 'navigationEdit')
  assert.equal(host.writes, 0)
  assert.deepEqual(writes, [])
  assert.equal(controller.hasPendingWork(), true)
  const saved = controller.flush()
  assert.equal((await leave()).code, 'navigationEdit')
  await saved
  assert.equal((await leave()).status, 'changed')
  assert.deepEqual(writes, ['synthetic draft'])
  assert.equal(host.writes, 1)
})

test('AC-05 invalid, failed and simultaneous controls keep separate, disposable blockers', async t => {
  const host = fixture(t)
  host.page(page('settings.general', { settingsCategory: 'general' }))
  const failing = createAutoSaveController({ save: async () => ({ ok: false }) })
  const invalid = createAutoSaveController({ save: async () => {}, validate: () => 'invalid' })
  t.after(() => { failing.dispose(); invalid.dispose() })
  invalid.scheduleSave('x')
  await failing.saveNow('y')
  assert.equal(hasUnsettledAutoSave(), true)
  invalid.reset()
  assert.equal((await host.run({ kind: 'search', scope: 'all' })).code, 'navigationEdit')
  assert.equal(hasUnsettledAutoSave(false), false, 'a failed singleton must not trap a user who left manually')
  failing.dispose()
  assert.equal(hasUnsettledAutoSave(), false)
  host.show('.mcp-form')
  assert.equal((await host.run({ kind: 'view', view: 'memory' })).code, 'navigationEdit')
  host.dom.clear()
  host.show('dialog[open]')
  assert.equal((await host.run({ kind: 'settings', category: 'general' })).status, 'rejected')
  host.dom.clear()
  assert.equal((await host.run({ kind: 'view', view: 'memory' }, undefined, { signal: AbortSignal.abort() })).status, 'rejected')
  assert.equal(host.writes, 0)
})

test('AC-03/05: returning from settings requires the original conversation or runtime, not just the home hash', async t => {
  const host = fixture(t)
  const resume = { kind: 'resume' }
  assert.equal((await host.run(resume)).status, 'rejected')
  assert.equal(host.writes, 0)
  const pair = { activeThreadId: 'thread' }
  const settings = () => host.page(page('settings.general', pair))
  settings()
  host.show('#panel-home')
  const chat = activeThreadId => page('chat', { activeViewId: 'home', activeThreadId })
  assert.equal((await host.run(resume, () => host.page(chat('other')), { timeoutMs: 5 })).status, 'unverified')
  settings()
  assert.equal((await host.run(resume, () => host.page(chat('thread')))).status, 'changed')
  host.page(page('settings.general', { activeTabId: 'runtime' }))
  host.show('[data-testid="runtime-workspace"]')
  assert.equal((await host.run(resume, () => host.page(page('runtime', {
    activeViewId: 'home', activeTabId: 'runtime',
  })))).status, 'changed')
})

test('AC-05: restoring a hidden page preserves settings drafts and never exempts destructive switches', async t => {
  const host = fixture(t)
  const web = '.project-app-home__web'
  const ready = web + '[data-state="ready"]'
  host.page(page('settings.general'))
  host.show(web, { isConnected: true })
  host.show('.model-account')
  const resume = { kind: 'resume' }
  assert.equal((await host.run(resume)).code, 'navigationEdit')
  host.dom.delete('.model-account')
  assert.equal((await host.run({ kind: 'home', projectId: 'p2' })).code, 'navigationEdit')
  assert.equal((await host.run({ kind: 'home', projectId: 'p1', threadId: 't' })).code, 'navigationEdit')
  assert.equal(host.writes, 0)
  const show = () => { host.show(ready); host.page(page('home')) }
  assert.equal((await host.run(resume, show)).status, 'changed')
  assert.equal((await host.run({ kind: 'home', projectId: 'p1' })).status, 'unchanged')
  assert.equal(host.writes, 1)
  host.page(page('settings.general'))
  assert.equal((await host.run(resume, () => {
    host.dom.get(web).isConnected = false
    show()
  })).status, 'unverified')
})
