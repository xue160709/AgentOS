import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
const mod = { exports: {} }
const result = buildSync({
  stdin: {
    contents: `
      export * from './electron/project-app/pages'
      export * from './electron/project-app/source'
      export { ChatWorkspaceStore } from './electron/chat-workspace-store'
      export { createDefaultChatWorkspaceState } from './src/chat-workspace-persistence'
      export { applyWorkspaceCommand, workspaceCommandApplied } from './src/workspace-commands'
    `,
    resolveDir: join(import.meta.dirname, '..'),
  },
  platform: 'node',
  bundle: true,
  format: 'cjs',
  write: false,
})
Function('module', 'require', result.outputFiles[0].text)(mod, createRequire(import.meta.url))
const { PageRegistry, prepareProjectSpace } = mod.exports

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'project-pages-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, '.agentos', 'pages')
  const projects = [{ id: 'a', name: 'A', path: root }]
  const registry = () => new PageRegistry(join(root, 'state.json'), () => projects)
  function page(path, id = 'demo') {
    mkdirSync(path, { recursive: true })
    writeFileSync(
      join(path, 'agentos.json'),
      JSON.stringify({ id, name: 'Example', api: 1, version: '1.0.0', permissions: [] }),
    )
    writeFileSync(join(path, 'index.js'), "throw new Error('discovery must never execute me')")
    return path
  }
  return { root, dir, projects, registry, page }
}
test('discovery isolates invalid and linked manifests and scopes disabled state by owner', (t) => {
  const { root, dir, projects, registry, page } = fixture(t)
  page(join(dir, 'one'))
  page(join(dir, 'bad'), '!')
  symlinkSync(page(join(root, 'external'), 'outside'), join(dir, 'link'))
  const other = join(root, 'other')
  page(join(other, '.agentos', 'pages', 'one'))
  projects.push({ id: 'b', name: 'B', path: other })
  const r = registry()
  const pages = r.list()
  assert.deepEqual(
    pages.map((p) => p.owner),
    ['a', 'b'],
  )
  const [a, b] = pages
  assert.throws(() => r.set(a.key, 'pages.remove'))
  r.set(a.key, 'pages.disable')
  assert.equal(r.resolve(a.key), undefined)
  assert.equal(r.resolve(b.key).space.home.appId, 'demo')
  assert.equal(registry().list()[0].disabled, true)
  r.set(a.key, 'pages.enable')
  assert.equal(r.resolve(a.key).space.home.root, a.root)
})
test('external directory survives restart, relocation replaces offline link and unlink preserves files', (t) => {
  const { root, registry, page } = fixture(t)
  const original = page(join(root, 'anywhere'))
  const other = page(join(root, 'other'))
  const r = registry()
  const [first] = r.add('a', original)
  assert.throws(() => r.add('a', other))
  assert.equal(registry().list()[0].root, original)
  renameSync(original, original + '.offline')
  assert.deepEqual(r.list(), [])
  r.add('a', other)
  renameSync(original + '.offline', original)
  assert.equal(registry().list()[0].root, other)
  assert.deepEqual(r.set(first.key, 'pages.remove'), [])
  assert.ok(readFileSync(join(other, 'agentos.json'), 'utf8'))
})
test('new project page coexists with legacy application and preserves edited sources', (t) => {
  const { root, dir } = fixture(t)
  const cmd = { home: 'create', paths: [root], name: 'Hello' }
  mkdirSync(join(root, '.agentos'))
  const legacy = join(root, '.agentos', 'agentos.json')
  writeFileSync(legacy, 'existing')
  const space = prepareProjectSpace(cmd)
  assert.equal(space.home.root, join(dir, 'home'))
  const file = join(space.home.root, 'client', 'App.tsx')
  writeFileSync(file, '// edited')
  prepareProjectSpace(cmd)
  assert.equal(readFileSync(file, 'utf8'), '// edited')
  assert.equal(readFileSync(legacy, 'utf8'), 'existing')
})

test('one project review includes its home and enabled built-ins only', t => {
  const { root, dir, projects, registry, page } = fixture(t)
  projects[0].space = { folders: [{ path: root }], home: { enabled:true } }
  page(join(dir, 'one'), 'one')
  page(join(dir, 'two'), 'two')
  const other = join(root,'other')
  projects.push({id:'b', name:'B', path:other})
  page(join(other,'.agentos','pages','one'), 'one')
  const r = registry()
  const all = r.add('a',page(join(root,'outside'),'external'))
  const key = id => all.find(p => p.owner==='a' && p.id===id).key
  assert.deepEqual(new Set(r.reviewKeys('a')),new Set(['a',key('one'),key('two')]))
  r.set(key('two'),'pages.disable')
  assert.deepEqual(r.reviewKeys(key('one')),['a',key('one')])
  assert.deepEqual(r.reviewKeys(key('external')),[])
})

test('project picker finds only supported app locations and skips broken or linked pages', async t => {
  const { root, dir, page } = fixture(t)
  const { discoverProjectApps } = mod.exports
  assert.deepEqual(await discoverProjectApps(root), [])
  const single = page(join(dir, 'one'))
  page(join(dir, 'broken'), '!')
  page(join(root, 'unrelated'))
  symlinkSync(join(root, 'unrelated'), join(dir, 'link'))
  assert.deepEqual(await discoverProjectApps(root), [{ name: 'Example', root: single }])
  const legacy = page(join(root, '.agentos'), 'legacy')
  page(root, 'top')
  assert.deepEqual((await discoverProjectApps(root)).map(app => app.root), [root, legacy, single])
})

test('a discovered nested application can be saved directly as the project home', async t => {
  const { root, dir } = fixture(t)
  const created = prepareProjectSpace({ home: 'create', paths: [root], name: 'Hello' })
  const [choice] = await mod.exports.discoverProjectApps(root)
  assert.equal(choice.root, join(dir, 'home'))
  const saved = prepareProjectSpace({ home: 'import', paths: [root], name: 'Hello', source: choice.root })
  assert.equal(saved.home.appId, created.home.appId)
  assert.equal(saved.home.root, choice.root)
})

test('import with navigation and explicit preferences passes durable readback without losing menu order', async t => {
  const { root, dir, page } = fixture(t)
  const { discoverProjectApps, sameProjectSpace, ChatWorkspaceStore, createDefaultChatWorkspaceState,
    applyWorkspaceCommand, workspaceCommandApplied } = mod.exports
  const project = join(root, 'project')
  const pages = join(project, '.agentos', 'pages')
  page(join(pages, 'home'), 'other')
  const source = page(join(pages, 'intelligent-pages'), 'intelligent-pages')
  const manifest = join(source, 'agentos.json')
  const navigation = [{ id: 'today', label: '今天' }, { id: 'reports', label: '日报' }]
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), navigation }))
  mkdirSync(join(source, 'client'))
  writeFileSync(join(source, 'client', 'App.tsx'), 'export default function App() { return null }')
  const choice = (await discoverProjectApps(project)).find(app => app.root === source)
  const command = { type: 'project.configure', name: 'Demo', paths: [project], home: 'import',
    source: choice.root, showInNavigation: true, allowNewChat: false }
  const preparedSpace = prepareProjectSpace(command)
  const applied = applyWorkspaceCommand(createDefaultChatWorkspaceState(), command,
    { now: Date.now(), preparedSpace, createProjectId: () => 'new-project' })
  assert.equal(applied.ok, true)
  const profile = join(root, 'profile')
  await new ChatWorkspaceStore(profile).save(applied.state)
  const persisted = new ChatWorkspaceStore(profile).read()
  assert.equal(workspaceCommandApplied(persisted, command, applied.projectId), true)
  const space = persisted.projects.find(p => p.id === applied.projectId).space
  assert.deepEqual(space, preparedSpace)
  assert.equal(sameProjectSpace(space, preparedSpace), true)
  assert.equal(sameProjectSpace(space, { ...preparedSpace, navigation: [...navigation].reverse() }), false)
  assert.equal(sameProjectSpace(space, { ...preparedSpace, allowNewChat: true }), false)
  assert.equal(sameProjectSpace(space, { ...preparedSpace, home: { ...space.home, root: dir } }), false)
})
