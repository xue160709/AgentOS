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
    contents: "export * from './electron/project-app/pages'; export * from './electron/project-app/source'",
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
