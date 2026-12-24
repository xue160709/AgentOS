import assert from 'node:assert/strict'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { after } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { decodeStructured } from '../reader-service/structured-wire.mjs'

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'agentos-reader-')))
after(() => rmSync(temp, { recursive: true, force: true }))
const host = join(temp, 'host.mjs')
const runtime = join(temp, '宿主资源')
const bundle = (entry, outfile, format) => build({
  entryPoints: [fileURLToPath(new URL(entry, import.meta.url))], outfile, format,
  bundle: true, platform: 'node', target: 'node22.13',
})
await bundle('index.ts', host, 'esm')
await bundle('../reader-service/worker.mjs', join(runtime, 'reader-worker.cjs'), 'cjs')
const { createReaderService } = await import(pathToFileURL(host).href)
const snapshotModule = join(temp, 'snapshots.mjs')
await bundle('snapshots.ts', snapshotModule, 'esm')
const { captureWal, walPlan, SnapshotChanged } = await import(pathToFileURL(snapshotModule).href)

function folder(parent, name) {
  const dir = join(parent, name)
  mkdirSync(dir, { recursive: true })
  return dir
}
function setup(t) {
  const base = mkdtempSync(join(temp, '隔离测试 '))
  const directory = folder(base, 'app data')
  const one = folder(base, '日历')
  const two = folder(base, '日报')
  const empty = folder(base, '空项目')
  const reports = folder(two, 'daily-reports')
  const issue = join(folder(reports, '今日主线'), '2026-12-24.md')
  writeFileSync(issue, '# 临时数据')
  const runs = folder(one, 'runs')
  const stats = join(folder(runs, 'schedule'), 'run-stats.sqlite')
  const day = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
  const db = new DatabaseSync(stats)
  db.exec('CREATE TABLE daily(day TEXT, updated TEXT, data TEXT)')
  db.prepare('INSERT INTO daily VALUES (?,?,?)').run(day, day, '{"seen":true,"total":42}')
  db.close()
  const create = (roots = [one, two, empty], opts = {}) => {
    const folders = roots.map((path,i) => ({ id: 'root-' + i, name: '目录 ' + i, primary: !i, path }))
    const service = createReaderService({ directory, runtime, folders, check() {}, ...opts })
    t.after(() => service.dispose())
    return {
      ...service, status: () => service.call('readerStatus', []),
      list: () => service.call('readerFolders', []),
      select: id => service.call('readerSelectFolder', [id]),
      query: (method, ...args) => service.call('readerQuery', [{ method, args }]),
    }
  }
  return { base, directory, one, two, empty, reports, runs, stats, issue, create, day }
}

test('real bundled worker reads SQLite and Markdown from a single selected root and remembers only the folder ID', async t => {
  const f = setup(t)
  const reader = f.create()
  const initialBytes = readFileSync(f.stats)
  const first = await reader.list()
  assert.equal(first.selectedId, 'root-0')
  assert.deepEqual(first.folders.map(f => [f.available, f.calendar, f.reports]),
    [[true,true,false], [true,false,true], [false,false,false]])
  assert.equal(first.folders.some(f => 'path' in f), false)
  assert.equal((await reader.status()).rootPath, f.one)
  const response = await reader.call('readerQuery', [{ batch: [
    { method: 'runs.calendar' }, { method: 'data.localReports' },
  ] }])
  assert.equal(response.ok, true, response.error)
  const [calendar, reports] = response.wires.map(decodeStructured)
  if (f.day >= '2026-10-05') assert.equal(calendar.find(row => row.date === f.day)?.total, 42)
  assert.equal(reports.count, 0)
  assert.deepEqual(readFileSync(f.stats), initialBytes)
  assert.deepEqual(readdirSync(join(f.runs, 'schedule')), ['run-stats.sqlite'])
  assert.deepEqual(readdirSync(f.directory), [])
  assert.equal((await reader.select('root-1')).selectedId, 'root-1')
  assert.equal((await reader.status()).rootPath, f.two)
  assert.deepEqual(decodeStructured((await reader.query('runs.calendar')).wire), [])
  assert.equal(decodeStructured((await reader.query('data.localReports')).wire).md, '# 临时数据')
  writeFileSync(f.issue, '# 本地文件已更新')
  assert.deepEqual(await reader.call('syncDailyReports', []), { ok: true })
  assert.equal(decodeStructured((await reader.query('data.localReports')).wire).md, '# 本地文件已更新')
  assert.deepEqual(readdirSync(f.two), ['daily-reports'])
  assert.equal(JSON.parse(readFileSync(join(f.directory, 'reader-folder.json'), 'utf8')), 'root-1')
  reader.dispose()
  const reopened = f.create()
  assert.equal((await reopened.status()).rootPath, f.two)
  await assert.rejects(reopened.select('root-2'), /请选择/)
  await assert.rejects(reopened.select(f.one), /请选择/)
  await assert.rejects(reopened.call('readerStatus', [f.one]), /不支持/)
  await assert.rejects(reopened.call('run', []), /不支持/)
  assert.equal((await reopened.query('unknown')).ok, false)
})

const copies = f => readdirSync(f.directory).filter(name => name.startsWith('reader-wal-'))
async function waitFor(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return
    await delay(25)
  }
  assert.fail('the old SQLite snapshot should have been removed')
}
function filesOfLiveDb(path) {
  return ['', '-wal', '-shm'].map(suffix => {
    const file = path + suffix
    const { dev, ino, size, mtimeNs, ctimeNs } = statSync(file, { bigint: true })
    return { dev, ino, size, mtimeNs, ctimeNs, content: readFileSync(file) }
  })
}

test('live WAL uses disposable copies, updates after new commits and never changes the original shared memory', async t => {
  const f = setup(t)
  const writer = new DatabaseSync(f.stats)
  t.after(() => writer.close())
  writer.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0')
  const edit = writer.prepare('UPDATE daily SET data=?')
  edit.run('{"seen":true,"total":73}')
  const before = filesOfLiveDb(f.stats)
  assert.ok(before[1].size > 0n)
  const reader = f.create([f.runs])
  async function read(expected) {
    const result = await reader.query('runs.calendar')
    assert.equal(result.ok, true, result.error)
    const days = decodeStructured(result.wire)
    if (f.day >= '2026-10-05') assert.equal(days.find(row => row.date === f.day)?.total, expected)
  }
  await Promise.all([read(73), read(73), read(73)])
  assert.deepEqual(filesOfLiveDb(f.stats), before)
  const [first] = copies(f)
  assert.equal(copies(f).length, 1)
  const stamps = JSON.parse(readFileSync(join(f.directory, first, 'source.json'), 'utf8'))
  assert.deepEqual(Object.keys(stamps), ['schedule/run-stats.sqlite'])
  assert.equal(stamps['schedule/run-stats.sqlite'].length, 2)
  edit.run('{"seen":true,"total":81}')
  const after = filesOfLiveDb(f.stats)
  assert.notDeepEqual(after[1], before[1])
  await read(81)
  await waitFor(() => !copies(f).includes(first))
  assert.equal(copies(f).length, 1)
  assert.deepEqual(filesOfLiveDb(f.stats), after)
  writer.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  assert.equal(statSync(f.stats + '-wal').size, 0)
  const checkpointed = filesOfLiveDb(f.stats)
  await read(81)
  await waitFor(() => !copies(f).length)
  assert.deepEqual(filesOfLiveDb(f.stats), checkpointed)
  edit.run('{"seen":true,"total":95}')
  await read(95)
  reader.dispose()
  await waitFor(() => !copies(f).length)
})

test('snapshot guard discards a changed WAL, rejects hard links, and copies no shared-memory file', async t => {
  const f = setup(t)
  const wal = f.stats + '-wal'
  const shm = f.stats + '-shm'
  linkSync(f.issue, wal)
  assert.throws(() => walPlan(f.one), /安全/)
  rmSync(wal)
  writeFileSync(wal, 'test-version-1')
  writeFileSync(shm, 'shared-memory-marker')
  const initial = walPlan(f.one)
  let touched = false
  await assert.rejects(captureWal(f.one, initial, () => f.directory, () => {
    const [copy] = copies(f)
    if (touched || !copy || !existsSync(join(f.directory, copy, 'runs/schedule/run-stats.sqlite'))) return
    touched = true
    writeFileSync(wal, 'test-version-2')
  }), SnapshotChanged)
  assert.equal(touched, true)
  await waitFor(() => !copies(f).length)
  const image = await captureWal(f.one, walPlan(f.one), () => f.directory, () => {})
  assert.deepEqual(readdirSync(join(image.directory, 'runs/schedule')).sort(), ['run-stats.sqlite', 'run-stats.sqlite-wal'])
  assert.equal(readFileSync(shm, 'utf8'), 'shared-memory-marker')
  image.dispose()
  await waitFor(() => !copies(f).length)
  const unsafe = f.create([f.one], { directory: f.one })
  await assert.rejects(unsafe.query('runs.calendar'), /偏好目录/)
  assert.deepEqual(readdirSync(f.one), ['runs'])
})

test('marker discovery respects direct subtrees, rejects links and never searches a parent', async t => {
  const f = setup(t)
  const direct = f.create([f.reports, f.runs])
  assert.equal((await direct.status()).rootPath, f.reports)
  assert.equal(decodeStructured((await direct.query('data.localReports')).wire).count, 1)
  await direct.select('root-1')
  assert.equal((await direct.status()).runsExist, true)
  assert.equal((await direct.status()).reportsExist, false)
  assert.deepEqual(await direct.call('syncDailyReports', []), { ok: true })
  const empty = folder(f.two, '空子目录')
  const alias = join(f.base, '别名')
  symlinkSync(f.one, alias, 'dir')
  symlinkSync(f.reports, join(f.empty, 'daily-reports'), 'dir')
  const absent = f.create([empty, alias, f.empty])
  assert.equal((await absent.list()).selectedId, '')
  assert.equal((await absent.status()).ok, false)
  assert.equal((await absent.query('data.localReports')).unavailable, true)
  assert.equal((await absent.list()).folders.some(item => item.available), false)
})

test('a complete library takes priority, preferences never write into the source', async t => {
  const f = setup(t)
  const root = folder(f.base, '全套')
  folder(root, 'daily-reports')
  writeFileSync(join(folder(root, 'runs/schedule'), 'run-stats.sqlite'), '')
  writeFileSync(join(folder(root, 'learningOS/personal/weread'), '阅读站.sqlite'), '')
  const catalog = await f.create([f.one, root]).list()
  assert.equal(catalog.selectedId, 'root-1')
  assert.equal(catalog.folders[1].reader, true)
  const unsafe = f.create([f.one, root], { directory: root })
  await assert.rejects(unsafe.select('root-0'), /偏好目录/)
  assert.equal(existsSync(join(root, 'reader-folder.json')), false)
})

// A test-only worker in a separate host resources tree controls response
// ordering and errors. No project module is ever executed.
const diagnostic = String.raw`
const { createInterface } = require('node:readline')
const fs = require('node:fs')
const path = require('node:path')
const root = process.env.AGENTOS_READER_ROOT
createInterface({ input: process.stdin }).on('line', line => {
  const { id, args } = JSON.parse(line)
  const { method, args: params } = args[0] || {}
  function reply(value) { process.stdout.write(JSON.stringify({ id, ok:true, value }) + '\n') }
  if (method === 'hold') return
  if (method === 'order') return setTimeout(() => reply(params[0]), params[1])
  if (method === 'overflow') return process.stdout.write(' '.repeat(24 * 1024 * 1024 + 1))
  if (method === 'mismatch') return process.stdout.write('{}\n')
  if (method === 'exit') return process.exit(1)
  if (method === 'permissions') {
    const denied = fn => { try { fn(); return false } catch (error) { return error.code === 'ERR_ACCESS_DENIED' } }
    return reply({
      writeDenied: denied(() => fs.writeFileSync(path.join(root,'writer.tmp'), 'forbidden')),
      readDenied: denied(() => fs.readFileSync(params[0])),
      childDenied: !process.permission.has('child'),
      leaked: ['HOST_READER_TEST_SECRET','VITE_PUBLIC','APP_ROOT','NODE_OPTIONS','NODE_PATH','HOME']
        .filter(key => Object.hasOwn(process.env, key)),
      cwd: process.cwd(), root,
    })
  }
  reply(process.pid)
})
`

function control(t, opts) {
  const f = setup(t)
  const host = folder(f.base, '测试宿主')
  writeFileSync(join(host, 'reader-worker.cjs'), diagnostic)
  writeFileSync(join(f.one, 'reader-worker.cjs'), "throw new Error('wrong worker')")
  const reader = f.create(undefined, { runtime: host, ...opts })
  return { ...f, host, reader }
}

test('only host code runs, without project writes, other roots, child processes or ambient secrets', async t => {
  const originals = ['HOST_READER_TEST_SECRET', 'VITE_PUBLIC', 'APP_ROOT'].map(key => [key, process.env[key]])
  for (const [key] of originals) process.env[key] = 'synthetic-value'
  t.after(() => {
    for (const [key, value] of originals) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  const { one, issue, host, reader } = control(t)
  assert.deepEqual(await reader.query('permissions', issue), {
    writeDenied: true, readDenied: true, childDenied: true, leaked: [], root: one, cwd: host,
  })
  assert.equal(existsSync(join(one, 'writer.tmp')), false)
})

test('out-of-order responses are correlated, limits close a faulty worker, the next call can reconnect', async t => {
  const { reader } = control(t)
  const order = await Promise.all([reader.query('order', '甲', 40), reader.query('order', '乙', 0)])
  assert.deepEqual(order, ['甲', '乙'])
  const pid = await reader.query('pid')
  await assert.rejects(reader.query('order', 'x'.repeat(256 * 1024), 0), /过大/)
  await assert.rejects(reader.query('mismatch'), /应答/)
  assert.notEqual(await reader.query('pid'), pid)
  await assert.rejects(reader.query('overflow'), /结果过大/)
  await assert.rejects(reader.query('exit'), /断开/)
  assert.equal(typeof await reader.query('pid'), 'number')
})

test('directory changes, revoked grants and disposal reject in-flight calls and stop the old worker', async t => {
  let authorized = true
  const { reader } = control(t, { check() { if (!authorized) throw new Error('revoked') } })
  const pid = await reader.query('pid')
  const pending = assert.rejects(reader.query('hold'), /目录已变更/)
  await reader.select('root-1')
  await pending
  const next = await reader.query('pid')
  assert.notEqual(next, pid)
  const tasks = Array.from({length: 16}, () => assert.rejects(reader.query('hold'), /已停止/))
  await assert.rejects(reader.query('pid'), /请求过多/)
  authorized = false
  await assert.rejects(reader.status(), /revoked/)
  await Promise.all(tasks)
  await assert.rejects(reader.status(), /已停止/)
  for (const id of [pid, next]) {
    let gone = false
    for (let i = 0; i < 80; i++) {
      try { process.kill(id, 0) } catch (error) { gone = error.code === 'ESRCH'; break }
      await delay(15)
    }
    assert.ok(gone, 'old reader process should exit')
  }
})

test('a stuck request times out and the next request starts a fresh worker', async t => {
  const { reader } = control(t)
  const pid = await reader.query('pid')
  await assert.rejects(reader.query('hold'), /超时/)
  assert.notEqual(await reader.query('pid'), pid)
})
