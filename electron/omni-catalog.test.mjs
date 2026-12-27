import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { transformSync } from 'esbuild'
import { discover, measureContext, parse, verifyDiscovery } from '../.agents/skills/omniui/scripts/interface.mjs'
import { buildCatalog, catalogConfig, catalogFeatures } from '../scripts/omni/catalog.mjs'
import { manualRoutes, navigationRoutes } from '../src/multimodal/catalog-routes.mjs'
import { importTranspiledTsProject } from './omni-audit-utils.mjs'
import { createCatalogReader, createOmniDiscovery } from './omni-discovery.mjs'

const root = resolve(import.meta.dirname, '..')

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'agentos-public-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const read = path => readFileSync(join(directory, path), 'utf8')
  const run = buildCatalog(directory)
  return { directory, read, run }
}

test('AC-02: static navigation matches the real hash router and installed action schemas', async () => {
  const { code } = transformSync(readFileSync(join(root, 'src/components/app-shell-constants.ts'), 'utf8'), {
    loader: 'ts', format: 'esm', define: { 'import.meta.env.DEV': 'true' },
    banner: 'export const window = { location: { hash: "" } }',
  })
  const router = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
  const actions = await importTranspiledTsProject(root, 'src/multimodal/actions.ts')
  const byId = new Map(Object.values(actions).filter(entry => entry.id).map(entry => [entry.id, entry]))
  const settings = new Set()
  for (const route of [...navigationRoutes, ...manualRoutes]) {
    if (route.path) {
      router.window.location.hash = '#' + route.path.slice(1)
      const view = router.viewFromLocation()
      if (view === 'settings') {
        const category = router.settingsCategoryFromLocation()
        assert.equal(route.id, 'settings.' + category)
        assert.equal(route.path, '/settings/' + category)
        settings.add(category)
      } else {
        assert.equal(route.id, view)
        assert.equal(route.path, '/' + view)
      }
    }
    if (!route.action) continue
    const spec = byId.get(route.action)
    assert.ok(spec.voiceCallable, route.id)
    assert.equal(spec.risk, 'low')
    assert.deepEqual(spec.paramsSchema.safeParse(route.params), { success: true, data: route.params }, route.id)
    if (route.action === 'app.navigate') assert.equal(route.id, route.params.view)
    if (route.action === 'settings.open') assert.equal(route.id, 'settings.' + route.params.category)
    if (route.action === 'search.open') assert.equal(route.id, 'search.' + route.params.scope)
  }
  assert.deepEqual(settings, new Set(router.getSettingsSidebarNav().map(row => row.id)))
  assert.deepEqual(manualRoutes.map(r => r.id), ['weixin', 'settings.weixin'])
  assert.ok(navigationRoutes.every(r => !r.id.includes('weixin')))
  const { public: declarations } = catalogConfig()
  const registered = new Set(declarations.map(row => row.proof.sdk))
  for (const [id, spec] of byId) {
    if (spec.voiceCallable && spec.modelCallable) assert.ok(registered.has(id), 'Missing review of ' + id)
  }
  for (const item of declarations.filter(row => row.kind === 'Action')) {
    const spec = byId.get(item.proof.sdk)
    assert.ok(spec.voiceCallable && spec.modelCallable, item.id)
    const confirmation = spec.confirmation?.required || ['medium', 'high'].includes(spec.risk)
    assert.equal(item.confirm, confirmation ? 'required' : 'none', item.id)
  }
})

test('AC-02: public browse tree and SDK index resolve exactly the same reviewed declarations', async t => {
  const { directory, read, run } = fixture(t)
  assert.equal(buildCatalog(directory, { check: true }).changed, 0)
  assert.equal(buildCatalog(directory).changed, 0)
  const verified = await verifyDiscovery(createCatalogReader(directory))
  assert.deepEqual(verified, { revision: run.revision, declarations: run.declarations, details: run.details })
  const index = await discover(read)
  const features = catalogFeatures()
  assert.equal(index.summary().length, 6)
  assert.deepEqual(index.summary().map(entry => entry.id), features.filter(entry => entry.layer === 'L0').map(entry => entry.id))
  assert.ok(measureContext(index.overview('设置')).fits)
  assert.ok(index.find('网站连接').some(row => row.id === 'settings.website-bindings'))
  const seen = new Set()
  const browserRows = new Set()
  const details = new Set()
  function visit(path) {
    if (seen.has(path)) return
    seen.add(path)
    const text = read(path)
    if (path !== '/llms.txt') {
      assert.ok(Buffer.byteLength(text) <= 2400, path)
      const [header, ...rows] = parse(text)
      assert.equal(header.revision, run.revision)
      const detail = text.match(/^## ([\w.-]+)$/m)
      if (detail) details.add(detail[1])
      else for (const row of rows) browserRows.add(row.id)
    }
    for (const [, link] of text.matchAll(/^- \[[^\]]*\]\(([^)]+)\)$/gm)) {
      assert.match(link, /^\/interface\/[\w/-]+\.md(?:#[\w.-]+)?$/)
      visit(link.split('#')[0])
    }
  }
  visit('/llms.txt')
  assert.deepEqual(browserRows, new Set(index.rows.slice(1).map(row => row.id)))
  assert.deepEqual(details, new Set(features.map(feature => feature.id)))
  for (const feature of features) {
    const hit = index.find(feature.label).find(row => row.id === feature.id)
    assert.equal(hit?.label, feature.label)
    assert.equal(hit.page, feature.page)
    const part = await index.detail(feature.id, () => true)
    assert.ok(part.find(row => row.id === feature.id)?.purpose, feature.id)
    if (['memory', 'library', 'weixin', 'settings.weixin'].includes(feature.id)) {
      assert.equal(part.length, 2, 'private surfaces describe purpose only')
    }
  }
  await assert.rejects(index.detail('settings.general', () => false), /denied/)
})

test('AC-02: every reviewed navigation name reaches one stable ID via the desktop reader', async t => {
  const { directory } = fixture(t)
  const host = createOmniDiscovery(directory)
  const names = new Set()
  for (const route of navigationRoutes) {
    for (const name of [route.label, ...route.aliases]) {
      const key = name.toLowerCase().replace(/\s+/gu, '')
      assert.ok(!names.has(key), 'duplicate route or alias: ' + name)
      names.add(key)
      const prefix = ['sidebar.set', 'settings.leave'].includes(route.action) ? '' : /\p{Script=Han}/u.test(name) ? '打开' : 'open '
      assert.equal(await host.resolve(prefix + name, false), route.id, name)
    }
  }
  for (const route of manualRoutes) {
    assert.equal(await host.resolve('打开' + route.label, true), null, route.id)
  }
})

test('AC-02: local bindings, live values and raw audit data stay out of the public tree', async t => {
  const { directory, read } = fixture(t)
  const index = await discover(read)
  const allowed = new Set(['Capability', 'Action', 'Collection', 'Template', 'Control', 'Lookup', 'Interface'])
  for (const row of index.rows) {
    assert.ok(allowed.has(row.kind))
    for (const key of ['params', 'aliases', 'proof', 'sourceId', 'evidence', 'versionId', 'session', 'executor']) {
      assert.equal(Object.hasOwn(row, key), false)
    }
  }
  // No selection grants a new action. The host must allow it independently.
  const target = { id: 'row', version: 1, label: 'private-content', path: '/Users/not-public' }
  const blocked = index.describe('/home', [target], { collection: 'threads', intent: 'thread.archive' })
  assert.doesNotMatch(blocked, /thread\.archive|private-content|not-public/)
  const permitted = index.describe('/home', [target], {
    collection: 'threads', intent: 'thread.archive', allowed: ['thread.archive'],
  })
  assert.match(permitted, /<Action [^>]*confirm="required"[^>]*id="thread.archive"/)
  assert.doesNotMatch(permitted, /private-content|not-public/)
  const view = { rows: [target], scope: 'local', selectedIds: ['row'], revision: 1, complete: false }
  assert.equal(index.resolve('threads', view, { kind: 'all' }).status, 'invalid')
  assert.equal(index.resolve('threads', view, { kind: 'ordinal', index: 1 }).status, 'incomplete')
  assert.equal(index.resolve('threads', view, { kind: 'selected' }).status, 'resolved')
  writeFileSync(join(directory, 'interface/inventory.local.json'), '{"private":"record"}')
  assert.throws(() => buildCatalog(directory, { check: true }), /Unmanaged file/)
})

test('AC-02: missing details, an unsafe destination and foreign llms.txt are rejected', async t => {
  const { directory, read, run } = fixture(t)
  const detail = join(directory, 'interface/home-' + run.revision + '.md')
  const removed = join(directory, 'hidden.md')
  renameSync(detail, removed)
  await assert.rejects(verifyDiscovery(read), /ENOENT/)
  assert.throws(() => buildCatalog(directory, { check: true }), /drift/)
  symlinkSync(removed, detail)
  await assert.rejects(verifyDiscovery(createCatalogReader(directory)), /invalid document/)
  assert.throws(() => buildCatalog(directory), /unsafe output link/)
  writeFileSync(join(directory, 'llms.txt'), 'Private material')
  assert.throws(() => buildCatalog(directory, { check: true }), /Unmanaged llms/)
  assert.equal(read('/llms.txt'), 'Private material')
})
