// Real host compiler, release store, disk and Node subprocess. The shell's
// confirmation, ready/failure signals and task adapter are the test boundaries.
import assert from 'node:assert/strict'
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { buildProjectAppRuntime } from '../scripts/project-app/build.mjs'
import { nativeFiles, pages } from '../src/project-app/collection-entries.mjs'

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'agentos-engine-')))
after(() => rmSync(temp, { recursive: true, force: true }))
const bundle = join(temp, 'engine.mjs')
await build({
  stdin: {
    contents: ['engine', 'releases', 'source', 'folder-identity'].map(name => `export * from './electron/project-app/${name}.ts'`).join('\n'),
    resolveDir: process.cwd(),
  },
  outfile: bundle, bundle: true, platform: 'node', format: 'esm',
})
const { ProjectAppEngine, prepareProjectSpace, AppReleases, snapshotApp, pageFoldersGranted, bundledApps, compileApp } = await import(pathToFileURL(bundle).href)
await buildProjectAppRuntime(process.cwd()).writeBundle({ dir: temp })
const component = title => `import { Page } from '@agentos/ui'
export default function App() { return <Page title=${JSON.stringify(title)} /> }`
const read = file => readFileSync(file, 'utf8')
const success = result => {
  assert.equal(result.ok, true, result.message)
  return result
}
const failure = (result, pattern) => {
  assert.equal(result.ok, false)
  assert.match(result.message, pattern)
}

function fixture(t, legacy = false) {
  const directory = mkdtempSync(join(temp, '本地项目 '))
  const folders = ['主目录', '资料'].map(name => join(directory, name))
  folders.forEach((dir, i) => {
    mkdirSync(dir)
    writeFileSync(join(dir, '同名.md'), String(i))
  })
  if (legacy) {
    mkdirSync(join(folders[0], '.agentos'))
    writeFileSync(join(folders[0], '.agentos', 'old.txt'), '旧项目')
  }
  const configure = (paths = folders, home = 'create', old, source) => prepareProjectSpace({
    type: 'project.configure', name: '测试项目', projectId: old?.id, paths, home, source,
  }, old)
  const space = configure()
  const project = { id: 'first', name: '测试项目', path: folders[0], space }
  const projects = new Map([[project.id, project]])
  const root = space.home.root
  const entry = join(root, 'client', 'App.tsx')
  const manifest = join(root, 'agentos.json')
  const setPermissions = (...permissions) => writeFileSync(manifest, JSON.stringify({ ...JSON.parse(read(manifest)), permissions }))
  const notices = [], prompts = [], closed = []
  const options = {
    base: join(directory, 'profile'), runtime: join(temp, 'project-app'), locale: () => 'zh',
    project: id => projects.get(id), notice: event => notices.push(event),
    confirm: async (title, detail) => { prompts.push({ title, detail }); return true },
    tasks: owner => ({ call: async () => assert.fail('unexpected task'), dispose: () => closed.push(owner.id) }),
  }
  const store = new AppReleases(options.base, project)
  let engine = new ProjectAppEngine(options)
  t.after(() => engine.dispose())
  const command = input => engine.command(input)
  const control = (op, projectId = project.id, extra) => command({ op, projectId, ...extra })
  const open = async (id, extra) => {
    const { mount } = success(await control('open', id, extra))
    assert.ok(mount)
    return mount
  }
  const ready = async ({ session }) => success(await command({ op: 'ready', session }))
  const call = ({ session }, method, ...args) => command({ op: 'call', session, method, args })
  return {
    project, projects, space, root, folders, entry, manifest, configure, setPermissions, store, options, notices, prompts, closed,
    command, control, open, ready, call, engine: () => engine,
    restart() { engine.dispose(); engine = new ProjectAppEngine(options) },
  }
}

test('AC-PAPP-009 private page preferences never share guest storage, even after reopen', async t => {
  const f = fixture(t)
  f.setPermissions('reading')
  f.options.pages = () => ({ call: async () => assert.fail('unexpected page method'), dispose() {} })
  f.restart()
  const m = await f.open()
  await f.ready(m)
  const key = 'my-notes'
  success(await f.call(m, 'reading.call', 'set', [key, { note: '原文摘录' }]))
  assert.equal(success(await f.call(m, 'storage.get', key)).value, null)
  failure(await f.call(m, 'preferences.get', key), /未开放/)
  failure(await f.call(m, 'writing.call', 'get', [key]), /未获得权限/)
  failure(await f.call(m, 'reading.call', 'set', [key]), /无效/)
  success(await f.call(m, 'storage.set', key, 'public value'))
  f.restart()
  const n = await f.open()
  await f.ready(n)
  assert.deepEqual(success(await f.call(n, 'reading.call', 'get', [key])).value, { note: '原文摘录' })
  assert.equal(success(await f.call(n, 'storage.get', key)).value, 'public value')
})

test('AC-PAPP-003 canonical folders, old Runtime, offline folder and detach keep sources and folder IDs intact', t => {
  const { project, space, root, folders, entry, configure } = fixture(t, true)
  const [primary, extra] = folders
  const original = read(entry)
  assert.equal(read(join(primary, '.agentos', 'old.txt')), '旧项目')
  assert.notEqual(root, join(primary, '.agentos'))
  assert.match(read(join(root, 'agentos.d.ts')), /@agentos\/sdk/)
  assert.match(read(join(root, '.agents', 'skills', 'agentos-app-builder', 'SKILL.md')), /agentos-app-builder/)
  assert.throws(() => configure([primary, primary + '/.']), /同一文件夹/)
  assert.throws(() => configure([]), /至少/)
  const switched = configure([extra, primary], 'use', project)
  assert.deepEqual(switched.home, space.home)
  assert.deepEqual(switched.folders, [...space.folders].reverse())
  assert.equal(existsSync(join(extra, '.agentos')), false)
  renameSync(extra, extra + '.offline')
  assert.deepEqual(configure(folders, 'use', project), space)
  assert.throws(() => configure([extra], 'use', project), /不可用/)
  renameSync(extra + '.offline', extra)
  assert.equal(configure(folders, 'default', project).home.enabled, false)
  assert.equal(configure(folders, 'detach', project).home, undefined)
  assert.equal(read(entry), original)
  assert.equal(read(join(extra, '同名.md')), '1')
  assert.deepEqual(configure(folders, 'import', project, root), space)
})

test('AC-PAPP-004/006 reject linked source, unsupported versions, missing locks and changed cached releases', t => {
  const { root, manifest, entry, folders, setPermissions, store } = fixture(t)
  const initial = snapshotApp(root)
  store.cache(initial)
  const installed = join(store.root, 'releases', initial.revision, 'client', 'App.tsx')
  writeFileSync(installed, component('已改变'))
  assert.throws(() => store.get(initial.revision, initial.manifest.id), /完整性/)
  assert.equal(snapshotApp(root).revision, initial.revision)
  assert.throws(() => snapshotApp(root, 'different-app-id'), /标识/)
  writeFileSync(manifest, JSON.stringify({ ...initial.manifest, api: 2 }))
  assert.throws(() => snapshotApp(root), /不兼容/)
  writeFileSync(manifest, initial.files['agentos.json'])
  const linked = join(root, 'client', 'shared.ts')
  linkSync(join(folders[1], '同名.md'), linked)
  assert.throws(() => snapshotApp(root), /普通文件|链接/)
  rmSync(linked)
  mkdirSync(join(root, 'server'))
  writeFileSync(join(root, 'server', 'index.ts'), 'export default () => null')
  writeFileSync(join(root, 'server', 'package.json'), '{}')
  setPermissions('node')
  assert.throws(() => snapshotApp(root), /锁文件/)
  assert.equal(read(entry), initial.files['client/App.tsx'])
})

test('AC-PAPP-004 shared source has independent grants and storage, stale sessions and forged calls are denied', async t => {
  const f = fixture(t)
  f.setPermissions('files.read')
  const other = { ...f.project, id: 'other', name: '另一个项目' }
  f.projects.set(other.id, other)
  const first = await f.open()
  assert.match(first.script, /globalThis\.startProjectApp/)
  assert.match(first.worker, /WebAssembly/)
  assert.ok(!first.worker.includes(read(f.entry)), "Only the host supplies the worker")
  failure(await f.call(first, 'project.get'), /请求/)
  await f.ready(first)
  const folders = success(await f.call(first, 'project.get')).value.folders
  assert.deepEqual(folders.map(d => d.primary), [true, false])
  for (const [i, folder] of folders.entries()) {
    assert.equal(success(await f.call(first, 'files.readText', folder.id, '同名.md')).value, String(i))
  }
  success(await f.call(first, 'storage.set', 'key', '仅属于第一个项目'))
  for (const op of ['tasks.run', 'server.call', 'database.updateCell', 'files.writeText']) failure(await f.call(first, op), /未获得权限/)
  failure(await f.call(first, 'toString'), /未开放/)
  failure(await f.call({ session: 'not-issued' }, 'project.get'), /失效/)
  const second = await f.open(other.id)
  await f.ready(second)
  assert.equal(f.prompts.length, 2)
  assert.equal(success(await f.call(second, 'storage.get', 'key')).value, null)
  assert.equal(success(await f.call(second, 'project.get')).value.name, other.name)
  const space = f.configure([...f.folders].reverse(), 'use', f.project)
  f.projects.set(f.project.id, { ...f.project, path: f.folders[1], space })
  failure(await f.call(first, 'project.get'), /失效/)
  const rebound = await f.open()
  await f.ready(rebound)
  assert.equal(f.prompts.length, 3)
  assert.equal(success(await f.call(rebound, 'project.get')).value.folders[0].id, folders[1].id)
  assert.equal(success(await f.call(rebound, 'storage.get', 'key')).value, '仅属于第一个项目')
  f.engine().unbind(f.projects.get(f.project.id))
  failure(await f.call(rebound, 'project.get'), /失效/)
  success(await f.call(second, 'project.get'))
  success(await f.command({ op: 'close', session: second.session }))
  failure(await f.call(second, 'project.get'), /失效/)
  assert.deepEqual(f.closed, ['first', 'first', 'other'])
})

test('AC-PAPP-004 stop survives a restart, revoke forces fresh approval, denial keeps the app off', async t => {
  const f = fixture(t)
  f.setPermissions('files.read')
  const first = await f.open()
  await f.ready(first)
  success(await f.control('stop'))
  failure(await f.call(first, 'project.get'), /失效/)
  f.restart()
  assert.deepEqual(success(await f.control('open')).value, { stopped: true })
  const resumed = await f.open(undefined, { resume: true })
  await f.ready(resumed)
  assert.equal(f.prompts.length, 1)
  success(await f.control('revoke'))
  assert.equal(f.notices.at(-1).stopped, true)
  failure(await f.call(resumed, 'project.get'), /失效/)
  assert.deepEqual(f.store.read().grants, [])
  f.options.confirm = async () => false
  failure(await f.control('open', undefined, { resume: true }), /取消/)
  assert.deepEqual(success(await f.control('open')).value, { stopped: true })
  assert.ok(existsSync(f.entry))
})

function importReplacement(f, code) {
  const relocated = join(f.folders[1], '.agentos')
  cpSync(f.root, relocated, { recursive: true })
  writeFileSync(join(relocated, 'client', 'App.tsx'), code)
  const space = f.configure(f.folders, 'import', f.project, f.folders[1])
  assert.equal(space.home.appId, f.space.home.appId)
  assert.equal(space.home.root, relocated)
  f.engine().unbind(f.project)
  f.projects.set(f.project.id, { ...f.project, space })
  f.prompts.length = 0
  return relocated
}

test('AC-PAPP-005 importing the same application ID from a new location authorizes the selected release', async t => {
  const f = fixture(t)
  f.setPermissions('files.read')
  const first = await f.open()
  await f.ready(first)
  success(await f.call(first, 'storage.set', 'preference', 42))
  const relocated = importReplacement(f, component('第二个位置'))
  const expected = snapshotApp(relocated).revision
  const replacement = await f.open()
  assert.equal(replacement.revision, expected)
  assert.ok(f.prompts.at(-1).detail.includes(relocated))
  assert.ok(f.prompts.at(-1).detail.includes(expected.slice(0, 12)))
  await f.ready(replacement)
  assert.equal(success(await f.call(replacement, 'storage.get', 'preference')).value, 42)
  failure(await f.call(first, 'project.get'), /失效/)
})

test('AC-PAPP-005 a broken relocation preserves the old version and discloses its actual source', async t => {
  const f = fixture(t)
  f.setPermissions('files.read')
  const first = await f.open()
  await f.ready(first)
  const invalid = component('编译失败') + '\nconst n: number = false'
  const relocated = importReplacement(f, invalid)
  const fallback = await f.open()
  assert.equal(fallback.revision, first.revision)
  assert.match(fallback.warning, /TS2322/)
  assert.ok(f.prompts.at(-1).detail.includes(f.root))
  await f.ready(fallback)
  assert.equal(f.store.read().active, first.revision)
  assert.equal(read(join(relocated, 'client', 'App.tsx')), invalid)
})

test('AC-PAPP-006 real worker rejects incompatible TypeScript, imports, native HTML, custom colors and unsupported manifests before trust', async t => {
  const f = fixture(t)
  const first = await f.open()
  await f.ready(first)
  const initial = f.store.read()
  for (const [invalid, why] of [
    [component('错误') + '\nconst n: number = "wrong"', /TS2322/],
    ["import fs from 'node:fs'\n" + component('错误'), /不支持的前端导入/],
    ['export default () => <div>错误</div>', /不支持 HTML/],
    ["const Title = 'h1' as const\nexport default () => <Title>错误</Title>", /HTML|标签别名/],
    [component('#aabbcc'), /颜色/],
    [component('错误') + '\nhistory.back()', /直接操作浏览器/],
  ]) {
    writeFileSync(f.entry, invalid)
    failure(await f.control('update'), why)
    assert.deepEqual(f.store.read(), initial)
    assert.equal(read(f.entry), invalid)
    success(await f.call(first, 'project.get'))
  }
  f.setPermissions('nonexistent')
  failure(await f.control('update'), /不兼容/)
  assert.equal(f.prompts.length, 0)
  assert.deepEqual(f.store.read(), initial)
})

test('AC-PAPP-006 accepts application history fields without exposing browser history', async t => {
  const f = fixture(t)
  writeFileSync(f.entry, component('浇水') + [
    '', 'type WateringStore = { history: string[] }',
    'const history = ["薄荷"]', 'const store: WateringStore = { history }',
    'const { history: records } = store', 'store.history.push(...records)',
  ].join('\n'))
  const release = await f.open()
  await f.ready(release)
  assert.equal(success(await f.call(release, 'project.get')).value.theme, 'light')
})

test('AC-PAPP-005 approval races cannot publish edited bytes or a superseded development session', async t => {
  const f = fixture(t)
  const first = await f.open()
  await f.ready(first)
  const initial = f.store.read()
  const v2 = component('第二版')
  writeFileSync(f.entry, v2)
  f.options.confirm = async () => false
  failure(await f.control('update'), /取消/)
  f.options.confirm = async () => { writeFileSync(f.entry, component('第三版')); return true }
  failure(await f.control('update'), /源码已变化/)
  writeFileSync(f.entry, v2)
  let current = true
  f.options.confirm = async () => { current = false; return true }
  await assert.rejects(f.engine().publish(f.project.id, () => current), /失效/)
  assert.deepEqual(f.store.read(), initial)
  success(await f.call(first, 'project.get'))
  // An approval dialog may outlive its project. A late positive response
  // cannot re-enable a version after the user has revoked it.
  f.options.confirm = async () => {
    success(await f.control('revoke'))
    return true
  }
  failure(await f.control('update'), /失效/)
  assert.equal(f.store.read().paused, true)
  assert.equal(f.store.read().active, first.revision)
  assert.equal(f.store.read().staged, undefined)
  assert.deepEqual(f.store.read().grants, [])
  failure(await f.call(first, 'project.get'), /失效/)
})

test('AC-PAPP-002 returning to a project while its worker compiles does not cancel the development save', async t => {
  const f = fixture(t)
  const first = await f.open()
  await f.ready(first)
  success(await f.command({ op: 'close', session: first.session }))
  const other = { ...f.project, id: 'other' }
  f.projects.set(other.id, other)
  const second = await f.open(other.id)
  await f.ready(second)
  writeFileSync(f.entry, component('后台保存的新版本'))
  const pending = f.control('update')
  // The old release is cached. The new release is in a real worker while the
  // shell switches from B back to A, with no sleep or timing assumptions.
  success(await f.command({ op: 'close', session: second.session }))
  const returning = await f.open()
  assert.equal(returning.revision, first.revision)
  await f.ready(returning)
  success(await pending)
  assert.equal(f.store.read().staged, snapshotApp(f.root).revision)
  failure(await f.call(returning, 'project.get'), /失效/)
  const updated = await f.open()
  await f.ready(updated)
  assert.equal(updated.revision, snapshotApp(f.root).revision)
  assert.equal(f.store.read().previous, first.revision)
})

test('AC-PAPP-002 a background build failure is shown once on the correct home, even if the first mount was interrupted', async t => {
  const f = fixture(t)
  const first = await f.open()
  await f.ready(first)
  const other = { ...f.project, id: 'other' }
  f.projects.set(other.id, other)
  const second = await f.open(other.id)
  await f.ready(second)
  success(await f.command({ op: 'close', session: first.session }))
  writeFileSync(f.entry, component('错误') + '\nconst n: number = false')
  failure(await f.control('update'), /TS2322/)
  assert.equal((await f.open(other.id)).warning, undefined)
  const interrupted = await f.open()
  assert.match(interrupted.warning, /TS2322/)
  success(await f.command({ op: 'close', session: interrupted.session }))
  const recovered = await f.open()
  assert.equal(recovered.revision, first.revision)
  assert.match(recovered.warning, /TS2322/)
  await f.ready(recovered)
  assert.equal((await f.open()).warning, undefined)
})

test('AC-PAPP-003/004 a folder change keeps the pending version but requires new authority before it can run', async t => {
  const f = fixture(t)
  const first = await f.open()
  await f.ready(first)
  const server = join(f.root, 'server')
  mkdirSync(server)
  f.setPermissions('files.read', 'node')
  writeFileSync(join(server, 'index.ts'), [
    "import { writeFileSync } from 'node:fs'",
    "import { join } from 'node:path'",
    "writeFileSync(join(process.env.AGENTOS_DATA_DIR!, 'started.txt'), 'running')",
    "export default async function handle() { return JSON.parse(process.env.AGENTOS_FOLDERS || '[]') }",
  ].join('\n'))
  success(await f.control('update'))
  const staged = f.store.read().staged
  assert.equal(staged, snapshotApp(f.root).revision)
  const space = f.configure([f.folders[1]], 'use', f.project)
  f.engine().reauthorize(f.project)
  const updated = { ...f.project, path: f.folders[1], space }
  f.projects.set(updated.id, updated)
  assert.equal(f.store.read().staged, staged)
  assert.deepEqual(f.store.read().grants, [])
  const authorize = f.options.confirm
  f.options.confirm = async title => !title.includes('Node.js')
  failure(await f.control('open'), /未授权/)
  assert.equal(existsSync(join(f.store.data, 'started.txt')), false)
  assert.equal(f.store.read().staged, staged)
  assert.equal(f.store.read().active, first.revision)
  f.options.confirm = authorize
  f.prompts.length = 0
  const approved = await f.open()
  assert.equal(approved.revision, staged)
  assert.equal(f.prompts.length, 2)
  await f.ready(approved)
  assert.deepEqual(success(await f.call(approved, 'server.call', 'folders')).value, space.folders)
  f.engine().reauthorize(updated)
  failure(await f.call(approved, 'server.call', 'folders'), /失效/)
  assert.deepEqual(f.store.read().grants, [])
  assert.equal(f.store.read().active, staged)
})

test('AC-PAPP-005 retry reads repaired source after the very first Node boot failed', async t => {
  const f = fixture(t)
  f.setPermissions('node')
  mkdirSync(join(f.root, 'server'))
  const entry = join(f.root, 'server', 'index.ts')
  const repaired = 'export default async function handle() { return "fixed" }'
  writeFileSync(entry, repaired + "\nthrow new Error('initial boot failed')")
  failure(await f.control('open'), /initial boot failed/)
  assert.equal(f.store.read().active, undefined)
  assert.equal(f.store.read().staged, undefined)
  writeFileSync(entry, repaired)
  const fixed = await f.open()
  await f.ready(fixed)
  assert.equal(fixed.revision, snapshotApp(f.root).revision)
  assert.equal(success(await f.call(fixed, 'server.call', 'health')).value, 'fixed')
})

test('AC-PAPP-002/005 only ready commits a release, render failure recovers, rollback preserves data and unpublished source', async t => {
  const f = fixture(t)
  const first = await f.open()
  assert.equal(f.store.read().active, undefined)
  await f.ready(first)
  success(await f.call(first, 'storage.set', 'page', 9))
  writeFileSync(f.entry, component('第二版'))
  const secondRevision = snapshotApp(f.root).revision
  success(await f.control('update'))
  assert.equal(f.store.read().active, first.revision)
  assert.equal(f.store.read().staged, secondRevision)
  failure(await f.call(first, 'project.get'), /失效/)
  const second = await f.open()
  assert.equal(second.revision, secondRevision)
  await f.ready(second)
  assert.equal(f.store.read().previous, first.revision)
  writeFileSync(f.entry, component('第三版'))
  success(await f.control('update'))
  const third = await f.open()
  success(await f.command({ op: 'failed', session: third.session, message: 'render interrupted' }))
  assert.equal(f.notices.at(-1).changed, true)
  assert.match(f.notices.at(-1).error, /render interrupted/)
  failure(await f.command({ op: 'ready', session: third.session }), /失效/)
  f.restart()
  const recovered = await f.open()
  assert.equal(recovered.revision, second.revision)
  await f.ready(recovered)
  const draft = component('仅本地修改')
  writeFileSync(f.entry, draft)
  success(await f.control('rollback'))
  const previous = await f.open()
  await f.ready(previous)
  assert.equal(previous.revision, first.revision)
  assert.equal(success(await f.call(previous, 'storage.get', 'page')).value, 9)
  assert.equal(read(f.entry), draft)
  assert.equal(f.store.read().previous, second.revision)
})

test('AC-PAPP-004/005 trusted Node is never started before approval, backs up before upgrade and falls back after boot failure', async t => {
  const f = fixture(t)
  const original = await f.open()
  await f.ready(original)
  const server = join(f.root, 'server')
  mkdirSync(server)
  const marker = join(f.store.data, 'boot.txt')
  const backend = [
    "import { writeFileSync } from 'node:fs'",
    "import { join } from 'node:path'",
    "writeFileSync(join(process.env.AGENTOS_DATA_DIR!, 'boot.txt'), 'v1')",
    'export default async function handle(method:string, input:unknown) { return { method, input } }',
  ].join('\n')
  const entry = join(server, 'index.ts')
  writeFileSync(entry, backend)
  failure(await f.control('update'), /Node/)
  f.setPermissions('node')
  const decisions = []
  f.options.confirm = async title => { decisions.push(title); return !title.includes('Node.js') }
  failure(await f.control('update'), /未授权/)
  assert.equal(decisions.length, 2)
  assert.equal(existsSync(marker), false)
  assert.equal(f.store.read().active, original.revision)
  success(await f.call(original, 'project.get'))
  f.options.confirm = async () => true
  success(await f.control('update'))
  const working = await f.open()
  await f.ready(working)
  assert.equal(read(marker), 'v1')
  assert.deepEqual(success(await f.call(working, 'server.call', 'ping', 12)).value, { method: 'ping', input: 12 })
  writeFileSync(entry, backend.replace("'v1'", "'v2'") + "\nthrow new Error('broken upgrade')")
  success(await f.control('update'))
  const fallback = await f.open()
  assert.equal(fallback.revision, working.revision)
  assert.match(fallback.warning, /broken upgrade/)
  await f.ready(fallback)
  const backupDir = join(f.store.root, 'backups')
  const backups = readdirSync(backupDir).filter(name => name.endsWith(working.revision.slice(0, 12)))
  assert.equal(backups.length, 1)
  assert.equal(read(join(backupDir, backups[0], 'boot.txt')), 'v1')
  assert.equal(success(await f.call(fallback, 'server.call', 'recovered')).value.method, 'recovered')
  f.options.confirm = async () => false
  failure(await f.control('rollback'), /取消恢复/)
  assert.equal(f.store.read().active, working.revision)
  f.options.confirm = async () => true
  success(await f.control('rollback'))
  const old = await f.open()
  await f.ready(old)
  assert.equal(old.revision, original.revision)
  failure(await f.call(old, 'server.call', 'ping'), /未获得权限/)
  assert.match(read(entry), /broken upgrade/)
})

// AC-COL-02 · All folders and release data are in this test's disposable fixture.
function pageFixture(t, permissions = ['reading']) {
  const f = fixture(t)
  f.setPermissions(...permissions)
  const calls = []
  f.options.pages = options => ({
    async call(method) { options.check(); calls.push(method); return 'read' },
    dispose() {},
  })
  const extra = f.folders[1]
  return { ...f, calls, extra,
    async start() { const m = await f.open(); await f.ready(m); return m },
    swap(suffix = '.original') { renameSync(extra, extra + suffix); mkdirSync(extra) },
  }
}

test('AC-COL-02 an approved reading grant is tied to its actual data directory across restarts', async t => {
  const f = pageFixture(t)
  const first = await f.start()
  success(await f.call(first, 'reading.call', 'set', ['local-note', '保留']))
  const trusted = f.store.read()
  writeFileSync(join(f.extra, 'new.md'), '正常更新不应触发重新授权')
  await f.start()
  assert.equal(f.prompts.length, 1)
  f.swap()
  f.restart()
  const confirm = f.options.confirm
  f.options.confirm = async (...args) => { await confirm(...args); return false }
  failure(await f.control('open'), /取消/)
  assert.match(f.prompts.at(-1).detail, /资料目录.*(变化|变更|更换)/)
  assert.ok(f.prompts.at(-1).detail.includes(f.extra))
  assert.deepEqual(f.store.read(), trusted)
  f.options.confirm = confirm
  await f.start()
  assert.equal(f.prompts.length, 3)
  f.restart()
  const reopened = await f.start()
  assert.equal(f.prompts.length, 3)
  assert.equal(success(await f.call(reopened, 'reading.call', 'get', ['local-note'])).value, '保留')
  assert.deepEqual(f.store.read().grants, trusted.grants)
})

test('AC-COL-02 active writing sessions and pending confirmations never follow a replacement', async t => {
  const f = pageFixture(t, ['writing'])
  const current = await f.start()
  const initial = f.store.read()
  success(await f.call(current, 'writing.call', 'catalog', []))
  assert.equal(pageFoldersGranted(initial, initial.grants[0], f.space.folders), true)
  f.swap()
  assert.equal(pageFoldersGranted(initial, initial.grants[0], f.space.folders), false)
  failure(await f.call(current, 'writing.call', 'catalog', []), /目录已变化/)
  assert.deepEqual(f.calls, ['writing.catalog'])
  f.options.confirm = async () => { f.swap('.second'); return true }
  failure(await f.control('open'), /目录已变化/)
  assert.deepEqual(f.store.read(), initial)
  f.options.confirm = async () => true
  const accepted = await f.start()
  const updated = f.store.read()
  assert.notDeepEqual(updated.pageFolderGrants, initial.pageFolderGrants)
  assert.equal(pageFoldersGranted(updated, updated.grants[0], f.space.folders), true)
  success(await f.call(accepted, 'writing.call', 'catalog', []))
})

test('AC-COL-02 existing trusted releases acquire one baseline without another authorization dialog', async t => {
  const f = pageFixture(t, ['reading', 'writing'])
  const first = await f.start()
  success(await f.command({ op: 'close', session: first.session }))
  const legacy = f.store.read()
  delete legacy.pageFolderGrants
  f.store.write(legacy)
  assert.equal(pageFoldersGranted(legacy, legacy.grants[0], f.space.folders), true)
  f.restart()
  await f.start()
  assert.equal(f.prompts.length, 1)
  const upgraded = f.store.read()
  assert.equal(upgraded.active, legacy.active)
  assert.deepEqual(upgraded.grants, legacy.grants)
  assert.equal(upgraded.pageFolderGrants[legacy.grants[0]].length, 1)
  assert.equal(pageFoldersGranted(upgraded, legacy.grants[0], f.space.folders), true)
  f.swap()
  await f.start()
  assert.equal(f.prompts.length, 2)
})

test('AC-COL-02 offline extras preserve a verified identity, but never enroll a new disk silently', async t => {
  const f = pageFixture(t)
  await f.start()
  const initial = f.store.read()
  renameSync(f.extra, f.extra + '.offline')
  const offline = await f.start()
  assert.deepEqual(f.store.read().pageFolderGrants, initial.pageFolderGrants)
  assert.equal(pageFoldersGranted(initial, initial.grants[0], f.space.folders), false)
  const { folders } = success(await f.call(offline, 'project.get')).value
  assert.deepEqual(folders.map(f => f.available), [true, false])
  renameSync(f.extra + '.offline', f.extra)
  success(await f.call(offline, 'reading.call', 'readerFolders', []))
  await f.start()
  assert.equal(f.prompts.length, 1)
  f.swap()
  f.options.confirm = async () => false
  failure(await f.control('open'), /取消/)
  assert.deepEqual(f.store.read(), initial)
})

test('AC-COL-02 first approval with an offline root allows healthy roots only until reconfirmed', async t => {
  const f = pageFixture(t)
  renameSync(f.extra, f.extra + '.offline')
  const offline = await f.start()
  assert.match(f.prompts.at(-1).detail, /离线/)
  const initial = f.store.read()
  assert.deepEqual(initial.pageFolderGrants[initial.grants[0]], [null])
  success(await f.call(offline, 'project.get'))
  renameSync(f.extra + '.offline', f.extra)
  failure(await f.call(offline, 'reading.call', 'readerFolders', []), /目录已变化/)
  assert.equal(pageFoldersGranted(initial, initial.grants[0], f.space.folders), false)
  const approved = await f.start()
  assert.equal(f.prompts.length, 2)
  success(await f.call(approved, 'reading.call', 'readerFolders', []))
})

test('AC-COL-02 stopping preserves directory consent, revocation and reauthorization clear it', async t => {
  const f = pageFixture(t)
  const first = await f.start()
  const initial = f.store.read()
  success(await f.control('stop'))
  assert.deepEqual(f.store.read().pageFolderGrants, initial.pageFolderGrants)
  failure(await f.call(first, 'reading.call', 'readerFolders', []), /失效/)
  const resumed = await f.open(undefined, { resume:true })
  await f.ready(resumed)
  assert.equal(f.prompts.length, 1)
  success(await f.control('revoke'))
  assert.equal(f.store.read().pageFolderGrants, undefined)
  assert.equal(pageFoldersGranted(f.store.read(), initial.grants[0], f.space.folders), false)
  const reopened = await f.open(undefined, { resume:true })
  await f.ready(reopened)
  assert.equal(f.prompts.length, 2)
  f.engine().reauthorize(f.project)
  assert.equal(f.store.read().pageFolderGrants, undefined)
  await f.start()
  assert.equal(f.prompts.length, 3)
  f.engine().unbind(f.project)
  assert.equal(f.store.read().pageFolderGrants, undefined)
})

test('AC-COL-02 publishing checks the confirmed data roots, rollback keeps each version’s consent', async t => {
  const f = pageFixture(t)
  const v1 = await f.start()
  const initial = f.store.read()
  writeFileSync(f.entry, component('新版'))
  const confirm = f.options.confirm
  f.options.confirm = async () => { f.swap(); return true }
  failure(await f.control('update'), /目录已变化/)
  assert.deepEqual(f.store.read(), initial)
  f.options.confirm = confirm
  success(await f.control('update'))
  const v2 = await f.start()
  assert.equal(f.prompts.length, 2)
  assert.notEqual(v2.revision, v1.revision)
  assert.equal(f.store.read().previous, v1.revision)
  assert.equal(Object.keys(f.store.read().pageFolderGrants).length, 2)
  success(await f.control('rollback'))
  assert.equal(f.prompts.length, 3)
  assert.match(f.prompts.at(-1).detail, /目录已变化/)
  assert.equal((await f.start()).revision, v1.revision)
  assert.equal(f.prompts.length, 3)
  success(await f.control('rollback'))
  assert.equal((await f.start()).revision, v2.revision)
  assert.equal(f.prompts.length, 3)
})

test('AC-COL-02 malformed directory grants are not mistaken for an old release', async t => {
  const f = pageFixture(t)
  await f.start()
  const state = f.store.read()
  for (const record of [null, [], 'bad', { invalid: [] }, { [state.grants[0]]: [42] }]) {
    f.store.write({ ...state, pageFolderGrants: record })
    failure(await f.control('open'), /版本记录损坏/)
  }
  f.store.write({ ...state, pageFolderGrants: {} })
  f.options.confirm = async () => false
  failure(await f.control('open'), /取消/)
})

test('AC-COL-02 ordinary SDK projects keep their existing path-based release behavior', async t => {
  const f = fixture(t)
  f.setPermissions('files.read')
  const first = await f.open()
  await f.ready(first)
  assert.equal(f.store.read().pageFolderGrants, undefined)
  renameSync(f.folders[1], f.folders[1] + '.moved')
  mkdirSync(f.folders[1])
  const second = await f.open()
  await f.ready(second)
  assert.equal(f.prompts.length, 1)
  assert.equal(f.store.read().pageFolderGrants, undefined)
})

test('AC-COL-01 all shipped projects reuse the exact checked script and still require consent', async t => {
  const f = pageFixture(t)
  const runtime = f.options.runtime
  const scripts = bundledApps(runtime)
  assert.equal(scripts.size, 24)
  // A template must never depend on a fresh compiler, even after cycling through the custom cache.
  const fastOnly = join(f.store.root, 'runtime')
  mkdirSync(join(fastOnly, 'lib'), { recursive: true })
  for (const file of ['guest.js', 'worker.js', 'lib/columns.json']) cpSync(join(runtime, file), join(fastOnly, file))
  f.options.runtime = fastOnly
  f.restart()
  const confirm = f.options.confirm
  for (const { slug, name, initialUrl } of pages) {
    const path = join(f.store.root, slug)
    const root = join(path, '.agentos')
    mkdirSync(join(root, 'client'), { recursive: true })
    for (const [file, text] of Object.entries(nativeFiles(slug))) {
      if (!initialUrl) assert.equal(read(join('examples/project-apps', slug, file)), text)
      writeFileSync(join(root, file), text)
    }
    const snapshot = snapshotApp(root)
    const space = f.configure([path, f.extra], 'import', undefined, path)
    f.projects.set(slug, { id: slug, name, path, space })
    if (slug === 'today') {
      f.options.confirm = async () => false
      failure(await f.control('open', slug), /取消/)
      f.options.confirm = confirm
    }
    const compiled = scripts.get(snapshot.revision)
    assert.ok(compiled, slug)
    assert.equal(compiled.server, undefined)
    if (['today','writing','calendar'].includes(slug))
      assert.equal(compiled.script, (await compileApp(runtime, snapshot)).script, slug)
    const mount = await f.open(slug)
    assert.equal(mount.script, read(join(runtime, 'guest.js')) + '\n;' + compiled.script)
    await f.ready(mount)
    success(await f.command({ op: 'close', session: mount.session }))
  }
  await f.ready(await f.open('today'))
  assert.equal(f.prompts.length, 24)
})

test('AC-COL-01 edits, extra sources and permission changes still pass through the regular compiler', async t => {
  const f = pageFixture(t)
  const runtime = f.options.runtime
  const files = nativeFiles('today')
  const manifest = JSON.parse(files['agentos.json'])
  f.space.home.appId = manifest.id
  writeFileSync(f.manifest, files['agentos.json'])
  writeFileSync(f.entry, files['client/App.tsx'])
  const scripts = bundledApps(runtime)
  const regular = async pattern => {
    assert.equal(scripts.has(snapshotApp(f.root).revision), false)
    failure(await f.control('open'), pattern)
  }
  writeFileSync(f.entry, files['client/App.tsx'] + '\nconst invalid: number = false')
  await regular(/TS2322/)
  writeFileSync(f.entry, files['client/App.tsx'])
  const extra = join(f.root, 'client', 'more.ts')
  writeFileSync(extra, 'export const bad: number = false')
  await regular(/TS2322/)
  rmSync(extra)
  f.setPermissions()
  await regular(/Reader.*reading/)
  f.setPermissions('reading','files.read')
  assert.equal(scripts.has(snapshotApp(f.root).revision), false)
  assert.equal(f.prompts.length, 0)
  await f.start()
  assert.match(f.prompts.at(-1).detail, /读取文本/)
  writeFileSync(f.manifest, files['agentos.json'] + ' ')
  assert.equal(scripts.has(snapshotApp(f.root).revision), false)
  writeFileSync(f.manifest, files['agentos.json'])
  writeFileSync(f.entry, files['client/App.tsx'] + ' ')
  assert.equal(scripts.has(snapshotApp(f.root).revision), false)
  assert.equal(bundledApps(f.store.root).size, 0)
  const index = JSON.parse(read(join(runtime,'lib/columns.json')))
  index.today.script = index.writing.script
  mkdirSync(join(f.store.root,'lib'))
  writeFileSync(join(f.store.root, 'lib/columns.json'), JSON.stringify(index))
  assert.equal(bundledApps(f.store.root).size, 23)
  writeFileSync(f.entry, files['client/App.tsx'])
  assert.equal(bundledApps(f.store.root).has(snapshotApp(f.root).revision), false)
})

test('declared submenu routes reach project.get only in the matching app session', async t => {
  const f = fixture(t)
  const navigation = [{ id: 'day', label: '每日', icon: 'calendar' }, { id: 'week', label: '每周' }]
  const manifest = JSON.parse(read(f.manifest))
  writeFileSync(f.manifest, JSON.stringify({ ...manifest, navigation: [navigation[0], navigation[0]] }))
  assert.throws(() => snapshotApp(f.root), /二级菜单/)
  writeFileSync(f.manifest, JSON.stringify({ ...manifest, navigation }))
  const first = await f.open(undefined, { navigationId: 'week' })
  await f.ready(first)
  assert.deepEqual(first.manifest.navigation, navigation)
  assert.equal(success(await f.call(first, 'project.get')).value.navigationId, 'week')
  const next = await f.open(undefined, { navigationId: 'other' })
  await f.ready(next)
  assert.equal(success(await f.call(next, 'project.get')).value.navigationId, undefined)
})
