import { createOntologyFixture } from '../reader-service/columns/ontology/fixture.mjs';
import assert from 'node:assert/strict'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { after } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { Library } from '../reader-service/library.mjs'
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

test('columnOntology prefers HCI root and switches to reader root', async (t) => {
  const f = setup(t);
  const { root, reader } = createOntologyFixture(f.base);
  const host = f.create([root, reader]);

  const listed = await host.list();
  assert.equal(listed.selectedId, 'root-0');

  const catalogResponse = await host.query('columnOntology.catalog', {});
  assert.equal(catalogResponse.ok, true, catalogResponse.error);
  assert.equal(decodeStructured(catalogResponse.wire).data.used, 2);

  const articleResponse = await host.query('columnOntology.article', 'same');
  assert.equal(articleResponse.ok, true, articleResponse.error);
  assert.equal(decodeStructured(articleResponse.wire).data.length, 2);

  await host.select('root-1');
  const status = await host.status();
  assert.equal(status.rootPath, reader);

  const activityResponse = await host.query('columnOntology.activity', {});
  assert.equal(activityResponse.ok, true, activityResponse.error);
  assert.ok(decodeStructured(activityResponse.wire).problem);
});

test('columnOntology supports single HCI root catalog and activity', async (t) => {
  const f = setup(t);
  const { root } = createOntologyFixture(f.base);
  const host = f.create([root]);

  const catalogResponse = await host.query('columnOntology.catalog', {});
  assert.equal(catalogResponse.ok, true, catalogResponse.error);
  assert.equal(decodeStructured(catalogResponse.wire).data.all, 3);

  const activityResponse = await host.query('columnOntology.activity', {});
  assert.equal(activityResponse.ok, true, activityResponse.error);
  assert.ok(decodeStructured(activityResponse.wire).problem);
});

test('columnOntology handles open WAL database in agent reader root', async (t) => {
  const f = setup(t);
  const { root, reader } = createOntologyFixture(f.base);
  const dbPath = join(reader, 'worldOS', 'library', 'library.sqlite');
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(
      'PRAGMA journal_mode=WAL; CREATE TABLE extra(x INTEGER); INSERT INTO extra(x) VALUES (1);',
    );

    const target = 'worldOS/library/library.sqlite';
    const hasTarget = (plan) =>
      plan.pairs.some((pair) => pair.relative.replace(/\\/g, '/') === target);

    assert.equal(hasTarget(walPlan(reader)), false);
    assert.equal(hasTarget(walPlan(reader, true)), true);

    const host = f.create([root, reader]);
    const articleResponse = await host.query('columnOntology.article', 'same');
    assert.equal(articleResponse.ok, true, articleResponse.error);
    assert.equal(decodeStructured(articleResponse.wire).data.length, 2);
  } finally {
    db.close();
  }
});

test('ambiguous and revoked ontology grants never expose a second library', async (t) => {
  const f = await setup(t);
  const { root, reader } = await createOntologyFixture(f.base);
  const second = await createOntologyFixture(join(f.base, 'second'));

  const ambiguous = await f.create([root, reader, second.reader]);
  const ambiguousRes = await ambiguous.query('columnOntology.activity', {});
  assert.equal(ambiguousRes.ok, true);
  const ambiguousPayload = decodeStructured(ambiguousRes.wire);
  assert.ok(ambiguousPayload.problem);

  const folders = [
    { id: 'a', name: 'a', path: root, primary: true },
    { id: 'b', name: 'b', path: reader, primary: false },
  ];
  const revocable = await f.create([], { folders });
  const catalogRes = await revocable.query('columnOntology.catalog', {});
  assert.equal(catalogRes.ok, true);
  const catalogPayload = decodeStructured(catalogRes.wire);
  assert.equal(catalogPayload.data.used, 2);

  folders.pop();
  const revokedRes = await revocable.query('columnOntology.activity', {});
  assert.equal(revokedRes.ok, true);
  const revokedPayload = decodeStructured(revokedRes.wire);
  assert.ok(revokedPayload.problem);
});

const siteFile = 'db/hci_questions.db'
const atlasFile = 'data/atlas.sqlite'
const knowledgeFile = 'Core-Ontology/dist/ontology_unified.sqlite'
const annotationFile = 'worldOS/library/library.sqlite'
function markerDb(root, name, value) {
  const file = join(root, name)
  mkdirSync(join(file, '..'), { recursive: true })
  const db = new DatabaseSync(file)
  try {
    db.exec('CREATE TABLE example(label TEXT)')
    db.prepare('INSERT INTO example VALUES (?)').run(value)
  } finally { db.close() }
}
function fourSources(f) {
  const { root:knowledge, reader } = createOntologyFixture(f.base)
  const atlas = folder(f.base, 'new-hci')
  const site = folder(f.base, 'new-hci-website')
  markerDb(atlas, atlasFile, 'atlas')
  markerDb(atlas, siteFile, 'atlas-local')
  markerDb(site, siteFile, 'standalone')
  return { reader, knowledge, atlas, site }
}

test('a linked Library reuses member transactions, tracks changes and preserves the narrow legacy annotation grant', t => {
  const f = setup(t)
  const { reader,knowledge,atlas,site } = fourSources(f)
  const legacy = new Library(knowledge, undefined, reader)
  assert.ok(legacy.agent)
  assert.equal(legacy.forSource('reader'), null)
  assert.equal(legacy.agent.database(siteFile), null)
  assert.equal(legacy.agent.json('private.json'), null)
  assert.equal(legacy.agent.root, undefined)
  assert.equal(legacy.agent.forSource, undefined)
  legacy.close()

  const main = new Library(reader, undefined, undefined, undefined, {
    knowledge:{ root:knowledge }, atlas:{ root:atlas }, site:{ root:site },
  })
  t.after(() => main.close())
  const book = main.forSource('reader')
  const core = main.forSource('knowledge')
  const questions = core.forSource('site')
  assert.equal(book,main)
  assert.equal(main.forSource('unknown'), null)
  assert.equal(core.forSource('reader'),main)
  assert.equal(questions.forSource('atlas').root,atlas)
  assert.equal(questions.root,site)
  assert.equal(questions.database(siteFile).prepare('SELECT label FROM example').get().label, 'standalone')
  assert.equal(core.agent.book(), main.book())
  assert.equal(core.agent.database(annotationFile), main.database(annotationFile))
  assert.equal(core.agent.database(siteFile), null)
  assert.throws(() => questions.database(siteFile).prepare('INSERT INTO example VALUES (?)').run('forbidden'), /read.?only/i)
  assert.throws(() => main.database('../' + siteFile), /unsupported/)
  assert.equal(main.recordsChanged(), false)
  assert.equal(questions.json('changed.json'),null)
  writeFileSync(join(site,'changed.json'),'{}')
  assert.equal(main.recordsChanged(), true)
  const db = questions.database(siteFile)
  main.close()
  assert.throws(() => db.prepare('SELECT 1'), /closed|not open/i)
})

test('four-role linking is opt-in, respects selected subtrees, and never returns secondary paths in the catalog', async t => {
  const f = setup(t)
  const roots = fourSources(f)
  const all = Object.values(roots)
  const ordinary = f.create([roots.reader,roots.atlas,roots.site])
  const ordinaryStatus = await ordinary.status()
  assert.equal(ordinaryStatus.rootPath,roots.reader)
  assert.deepEqual(ordinaryStatus.sources,{reader:true,knowledge:false,atlas:false,site:false})
  const enabled = {reader:true,knowledge:true,atlas:true,site:true}
  for (const [role,path] of Object.entries(roots)) {
    const service = f.create(all, {preferredSource:role})
    const status = await service.status()
    assert.equal(status.rootPath,path)
    assert.deepEqual(status.sources,enabled)
    assert.equal(status.dbExists,true)
    assert.equal(JSON.stringify(await service.list()).includes(f.base),false)
    service.dispose()
  }
  const selected = f.create([...all,f.runs,f.reports],{preferredSource:'reader'})
  await selected.select('root-1')
  assert.deepEqual((await selected.status()).sources,enabled)
  await selected.select('root-4')
  assert.deepEqual((await selected.status()).sources,{reader:false,knowledge:false,atlas:false,site:false})
  assert.equal((await selected.status()).runsExist,true)
  await selected.select('root-5')
  assert.equal((await selected.status()).dbExists,false)
  assert.equal((await selected.status()).reportsExist,true)
  const reopened = f.create([...all,f.runs,f.reports],{preferredSource:'reader'})
  assert.equal((await reopened.status()).rootPath,f.reports)
})

test('site fallback needs a granted atlas, a unique standalone site wins, and ambiguous candidates fail closed', async t => {
  const f = setup(t)
  const { reader,knowledge,atlas,site } = fourSources(f)
  const second = folder(f.base,'另一个站点')
  markerDb(second,siteFile,'another')
  const linked = sources => new Library(reader,undefined,undefined,undefined,sources)
  const embedded = linked({atlas:{root:atlas}})
  assert.equal(embedded.forSource('site'),embedded.forSource('atlas'))
  assert.equal(embedded.forSource('site').database(siteFile).prepare('SELECT label FROM example').get().label,'atlas-local')
  embedded.close()
  assert.equal(linked({atlas:{root:atlas},site:null}).forSource('site'),null)
  assert.equal(linked({site:{root:knowledge}}).forSource('site'),null)
  assert.equal(linked({atlas:{root:join(reader,'runs')}}).forSource('atlas'),null)
  const alias = join(f.base,'站点别名')
  symlinkSync(site,alias,'dir')
  assert.equal(linked({site:{root:alias}}).forSource('site'),null)
  const fallback = f.create([reader,atlas],{preferredSource:'site'})
  assert.equal((await fallback.status()).rootPath,atlas)
  assert.equal((await fallback.status()).sources.site,true)
  const ambiguous = f.create([atlas,site,second],{preferredSource:'atlas'})
  assert.equal((await ambiguous.status()).sources.site,false)
  const pick = f.create([atlas,site,second],{preferredSource:'site'})
  assert.equal((await pick.list()).selectedId,'')
  assert.equal((await pick.status()).ok,false)
  await pick.select('root-2')
  assert.equal((await pick.status()).rootPath,second)
  assert.equal((await pick.status()).sources.site,true)
})

test('revocation and same-path replacement invalidate the whole in-flight batch and never rebind a new directory silently', async t => {
  const f = setup(t)
  const { reader,knowledge,atlas,site } = fourSources(f)
  const folders = [reader,knowledge,atlas,site].map((path,i) => ({ id:String(i), name:String(i), path, primary:i === 0 }))
  const host = folder(f.base,'延迟服务')
  writeFileSync(join(host,'reader-worker.cjs'),diagnostic)
  const slow = f.create([], {runtime:host,folders,preferredSource:'reader'})
  const real = f.create([], {folders,preferredSource:'reader'})
  const first = await slow.query('pid')
  assert.equal((await real.status()).sources.site,true)
  const pending = assert.rejects(slow.query('order','stale',50), /已变更/)
  folders.pop()
  await pending
  assert.notEqual(await slow.query('pid'),first)
  assert.equal((await real.status()).sources.site,false)
  renameSync(atlas,atlas + '-old')
  markerDb(atlas,atlasFile,'replacement')
  const reduced = await real.status()
  assert.equal(reduced.sources.atlas,false)
  assert.equal(reduced.sources.knowledge,true)
  assert.equal((await real.list()).folders[2].available,false)
  renameSync(reader,reader + '-old')
  markerDb(reader,'learningOS/personal/weread/阅读站.sqlite','replacement')
  assert.equal((await real.status()).ok,false)
  assert.equal((await real.query('data.stats')).unavailable,true)
})

test('multi-source WALs are copied on demand, never for status or an unused secondary database', async t => {
  const f = setup(t)
  const roots = fourSources(f)
  const paths = [join(roots.knowledge,knowledgeFile),join(roots.reader,annotationFile),join(roots.atlas,atlasFile),join(roots.site,siteFile)]
  const writers = paths.map(path => new DatabaseSync(path))
  t.after(() => writers.forEach(db => db.close()))
  for (const db of writers) db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE extra(n); INSERT INTO extra VALUES (1)')
  // The catalog joins annotations and, when explicitly available, the atlas for
  // its HCI counts. Neither variant reads the website questions database.
  for (const withAtlas of [false,true]) {
    const before = paths.map(filesOfLiveDb)
    const grants = [roots.knowledge, roots.reader, roots.site, ...(withAtlas ? [roots.atlas] : [])]
    const expected = [knowledgeFile, annotationFile, ...(withAtlas ? [atlasFile] : [])]
    const service = f.create(grants,{preferredSource:'knowledge'})
    assert.equal((await service.status()).ok,true)
    assert.equal(copies(f).length,0)
    const read = async () => {
      const result = await service.query('columnOntology.catalog',{})
      assert.equal(result.ok,true,result.error)
      assert.equal(decodeStructured(result.wire).data.used,2)
    }
    await Promise.all([read(),read(),read()])
    await waitFor(() => copies(f).length === expected.length)
    const names = copies(f).flatMap(name => Object.keys(JSON.parse(readFileSync(join(f.directory,name,'source.json'),'utf8'))))
    assert.deepEqual(names.sort(),expected.sort())
    assert.deepEqual(paths.map(filesOfLiveDb),before)
    writers[1].exec('INSERT INTO extra VALUES (2)')
    const updated = paths.map(filesOfLiveDb)
    assert.equal((await service.status()).ok,true)
    await waitFor(() => !copies(f).length)
    await read()
    assert.deepEqual(paths.map(filesOfLiveDb),updated)
    service.dispose()
    await waitFor(() => !copies(f).length)
  }
})
