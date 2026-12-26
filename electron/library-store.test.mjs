import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { link, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const js = buildSync({
  entryPoints: [join(dirname(fileURLToPath(import.meta.url)), 'library/store.ts')],
  bundle: true, platform: 'node', packages: 'external', write: false, format: 'cjs',
  define: { 'import.meta.url': JSON.stringify(import.meta.url) },
}).outputFiles[0].text
const mod = { exports: {} }
Function('require', 'module', 'exports', js)(createRequire(import.meta.url), mod, mod.exports)
const { LibraryStore } = mod.exports

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'agentos-library-')))
  t.after(() => rm(root, { force: true, recursive: true }))
  const data = join(root, 'userData')
  const directory = join(data, 'library')
  const folder = join(root, '资料')
  const file = join(folder, '访谈.md')
  const external = join(root, 'private.txt')
  await mkdir(data)
  await mkdir(folder)
  await writeFile(file, '合成访谈正文')
  await writeFile(external, '私人文件')
  const store = new LibraryStore(directory)
  const edit = change => store.edit(change)
  const group = async (name, access = 'manual') => (await edit({
    op: 'saveGroup', group: { name, description: '', access, projectIds: access === 'projects' ? ['p-1'] : [] },
  })).groups.find(row => row.name === name)
  const add = (paths, groupIds = []) => edit({ op: 'add', paths, groupIds })
  return { root, data, directory, folder, file, external, store, edit, group, add }
}

test('library links retain no original bytes, merge overlapping sources, and survive restart', async t => {
  const { directory, folder, file, store, edit, group, add } = await fixture(t)
  assert.deepEqual(await store.snapshot(), { enabled: true, groups: [], sources: [], documents: [] })
  const a = await group('论文')
  const b = await group('项目资料', 'projects')
  const before = await stat(file)
  const first = await add([folder, file, folder], [a.id])
  const { sources, documents: [doc] } = await add([file], [b.id])
  assert.equal(first.sources.length, 2)
  assert.equal(first.documents.length, 1)
  assert.equal(sources.length, 2)
  assert.equal(doc.id, first.documents[0].id)
  assert.deepEqual(new Set(doc.groupIds), new Set([a.id, b.id]))
  assert.equal(doc.sourceIds.length, 2)
  assert.match(doc.revision, /^[a-zA-Z0-9_-]{1,24}$/)
  assert.equal(Buffer.from(await store.read(doc)).toString(), '合成访谈正文')
  assert.deepEqual(await readdir(directory), ['catalog.json'])
  const meta = join(directory, 'catalog.json')
  assert.doesNotMatch(await readFile(meta, 'utf8'), /合成访谈正文/)
  if (process.platform !== 'win32') assert.equal((await stat(meta)).mode & 0o777, 0o600)
  const disabled = await edit({ op: 'enable', enabled: false })
  assert.equal(disabled.enabled, false)
  assert.deepEqual(await new LibraryStore(directory).snapshot(), disabled)
  const removed = await edit({ op: 'removeGroup', id: a.id })
  assert.equal(removed.sources.length, 2)
  assert.deepEqual(removed.documents[0].groupIds, [b.id])
  await assert.rejects(store.verify(doc), /library-changed/)
  const ungrouped = await edit({ op: 'assign', id: sources.find(s => s.kind === 'file').id, groupIds: [] })
  assert.deepEqual(ungrouped.documents[0].groupIds, [])
  for (const source of sources) await edit({ op: 'remove', id: source.id })
  assert.deepEqual((await store.snapshot()).documents, [])
  assert.equal(await readFile(file, 'utf8'), '合成访谈正文')
  assert.equal((await stat(file)).mtimeMs, before.mtimeMs)
})

test('folder refresh discovers changes and rejects stale data, removed roots and replacement folders', async t => {
  const { folder, file, root, store, add, edit, group } = await fixture(t)
  const manual = await group('手动')
  const auto = await group('主动', 'all')
  const first = await add([folder], [manual.id, auto.id])
  const doc = first.documents[0]
  const source = first.sources[0]
  await writeFile(file, '替换访谈正文')
  await assert.rejects(store.read(doc), /library-changed/)
  const nested = join(folder, '子目录')
  await mkdir(nested)
  await writeFile(join(nested, '新文件.txt'), '新增')
  const second = await store.snapshot(true)
  assert.equal(second.documents.length, 2)
  const changed = second.documents.find(item => item.id === doc.id)
  assert.notEqual(changed.revision, doc.revision)
  assert.equal(Buffer.from(await store.read(changed)).toString(), '替换访谈正文')
  const moved = join(root, '资料已移走')
  await rename(folder, moved)
  await assert.rejects(store.read(changed), /library-missing/)
  const lost = await store.snapshot(true)
  assert.equal(lost.sources[0].status, 'missing')
  assert.equal(lost.documents.length, 0)
  await rename(moved, folder)
  assert.equal((await store.snapshot(true)).sources[0].status, 'ready')
  await rename(folder, moved)
  await mkdir(folder)
  await writeFile(file, '不可自动读取')
  assert.equal((await store.snapshot(true)).sources[0].status, 'denied')
  const recovered = await edit({ op: 'relink', id: source.id, path: moved })
  assert.deepEqual(recovered.sources[0].groupIds, [manual.id])
  assert.equal(recovered.sources[0].id, source.id)
  assert.equal(recovered.documents.length, 2)
  assert.equal(await readFile(file, 'utf8'), '不可自动读取')
})

test('hidden, generated, credential, unsupported and linked paths cannot escape the selected folder', async t => {
  const { root, data, folder, file, external, store, add } = await fixture(t)
  for (const name of ['credentials.txt', 'id_rsa.md', '.env.txt', 'README.exe', 'secrets.md']) {
    await writeFile(join(folder, name), '忽略')
  }
  for (const dir of ['node_modules', '.git', 'dist']) {
    await mkdir(join(folder, dir))
    await writeFile(join(folder, dir, 'README.md'), '忽略')
  }
  if (process.platform !== 'win32') {
    await link(external, join(folder, 'hardlink.txt'))
    await symlink(external, join(folder, 'link.md'))
    await symlink(root, join(folder, 'nested'))
    await assert.rejects(add([join(folder, 'link.md')]), /library-denied/)
    await assert.rejects(add([join(folder, 'nested', 'private.txt')]), /library-denied/)
  }
  await assert.rejects(add([data]), /library-denied/)
  await assert.rejects(add([join(folder, 'credentials.txt')]), /library-denied/)
  await assert.rejects(add([file, join(folder, 'README.exe')]), /library-unsupported/)
  assert.equal((await store.snapshot()).sources.length, 0)
  const first = await add([folder])
  assert.deepEqual(first.documents.map(doc => doc.path), [file])
  const doc = first.documents[0]
  await assert.rejects(store.read({ ...doc, path: external }), /library-changed/)
  if (process.platform !== 'win32') {
    await rename(file, join(folder, '旧.md'))
    await symlink(external, file)
    await assert.rejects(store.read(doc), /library-(denied|changed)/)
    assert.deepEqual((await store.snapshot(true)).documents.map(doc => doc.name), ['旧.md'])
  }
})

test('regular files tolerate editor atomic save, cap reads, and cannot be read after unlinking the source', async t => {
  const { folder, file, store, edit, add } = await fixture(t)
  const { documents: [original], sources: [source] } = await add([file])
  const temp = join(folder, 'replacement.md')
  await writeFile(temp, '编辑后')
  await rename(temp, file)
  await assert.rejects(store.read(original), /library-changed/)
  const { documents: [updated] } = await store.snapshot(true)
  assert.equal(updated.id, original.id)
  assert.equal(Buffer.from(await store.read(updated)).toString(), '编辑后')
  await truncate(file, 4 * 1024 * 1024 + 1)
  const { documents: [large] } = await store.snapshot(true)
  await assert.rejects(store.read(large), /library-too-large/)
  await edit({ op: 'remove', id: source.id })
  await assert.rejects(store.verify(large), /library-changed/)
  assert.equal((await stat(file)).size, 4 * 1024 * 1024 + 1)
})

test('edits serialize, validate atomically and leave corrupt settings untouched', async t => {
  const { directory, folder, file, store, edit, add, group } = await fixture(t)
  const [a, b] = await Promise.all([group('One'), group('Two')])
  assert.equal((await store.snapshot()).groups.length, 2)
  await assert.rejects(group(' one '), /library-invalid/)
  await assert.rejects(edit({ op: 'saveGroup', group: { ...a, access: 'projects' } }), /library-invalid/)
  await assert.rejects(edit({ op: 'enable', enabled: 'true' }), /library-invalid/)
  await assert.rejects(add([folder], ['bogus']), /library-invalid/)
  await assert.rejects(add(['relative.txt']), /library-invalid/)
  const { sources } = await add([file, folder], [a.id])
  await assert.rejects(edit({ op: 'relink', id: sources[0].id, path: folder }), /library-duplicate/)
  const next = await edit({ op: 'saveGroup', group: { ...b, name: '访谈', access: 'projects', projectIds: ['p'] } })
  next.groups[0].name = '不应改变状态'
  assert.equal((await store.snapshot()).groups[0].name, 'One')
  const meta = join(directory, 'catalog.json')
  await writeFile(meta, '{')
  await assert.rejects(edit({ op: 'enable', enabled: false }), /library-storage/)
  await assert.rejects(new LibraryStore(directory).snapshot(), /library-storage/)
  assert.equal(await readFile(meta, 'utf8'), '{')
})

test('library invalidation separates discovery changes, access changes and storage failures', async t => {
  const { store, directory, file, add, edit } = await fixture(t)
  await add([file])
  const { generation, accessRevision } = store
  assert.ok(generation > 0 && accessRevision > 0)
  await store.snapshot(true)
  assert.equal(store.generation, generation)
  await writeFile(file, '文件更新')
  const { documents: [doc] } = await store.snapshot(true)
  assert.ok(store.generation > generation)
  assert.equal(store.accessRevision, accessRevision)
  await edit({ op: 'enable', enabled: false })
  assert.ok(store.accessRevision > accessRevision)
  const afterEdit = store.accessRevision
  await edit({ op: 'enable', enabled: false })
  assert.equal(store.accessRevision, afterEdit)
  await writeFile(join(directory, 'catalog.json'), 'broken')
  await assert.rejects(store.snapshot(true), /library-storage/)
  assert.ok(store.accessRevision > afterEdit)
  await assert.rejects(store.verify(doc), /library-storage/)
})

test('discovery is bounded and partial, source revocation takes effect before queued reads', async t => {
  const { store, folder, add, edit } = await fixture(t)
  const deep = join(folder, ...Array.from({ length: 33 }, () => 'sub'))
  await mkdir(deep, { recursive: true })
  await writeFile(join(deep, '超深文件.md'), '不应收录')
  const { documents, sources } = await add([folder])
  assert.equal(sources[0].status, 'partial')
  assert.deepEqual(documents.map(d => d.name), ['访谈.md'])
  const removal = edit({ op: 'remove', id: sources[0].id })
  await assert.rejects(store.read(documents[0]), /library-changed/)
  assert.deepEqual((await removal).documents, [])
})

test('metadata cannot follow a redirected user data directory or overwrite external content', {
  skip: process.platform === 'win32',
}, async t => {
  const { root, data, folder, store, edit } = await fixture(t)
  await store.snapshot()
  await rename(data, join(root, 'original-data'))
  await symlink(folder, data, 'dir')
  await assert.rejects(edit({ op: 'enable', enabled: false }), /library-storage/)
  assert.deepEqual(await readdir(folder), ['访谈.md'])
})
