import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, link, readdir, realpath, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'

const { outputFiles } = await build({ entryPoints: ['electron/project-app/data.ts'], write: false, bundle: true, format: 'esm', platform: 'node' })
const { AppData } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
const cli = process.platform === 'darwin' ? '/usr/bin/sqlite3' : 'sqlite3'
const sql = (db, statement) => execFileSync(cli, ['-init', process.platform === 'win32' ? 'NUL' : '/dev/null', db, statement], { encoding: 'utf8' }).trim()

async function sample(t) {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'project-app-data-')))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const first = join(temp, '课程'), second = join(temp, '素材'), directory = join(temp, 'private')
  for (const root of [first, second, directory]) await mkdir(root)
  const file = join(first, '相同.md'), db = join(second, 'runs.sqlite')
  await writeFile(file, '原文')
  await writeFile(join(second, '相同.md'), '另一份')
  const confirmations = []
  const opts = {
    folders: [{ id: 'a', path: first, name: '课程' }, { id: 'b', path: second, name: '素材' }],
    directory,
    confirm: async (title, detail) => { confirmations.push({ title, detail }); return true },
    check: () => {},
  }
  const instance = new AppData(opts)
  const call = (method, ...args) => instance.call(method, args)
  const query = statement => call('database.query', 'b', 'runs.sqlite', statement)
  const update = (value, expected, table = 'runs', rowId = 1, column = 'label') =>
    call('database.updateCell', 'b', 'runs.sqlite', table, rowId, column, value, expected)
  return { first, second, directory, file, db, confirmations, opts, call, query, update }
}

test('folder IDs distinguish equal names and only return ordinary visible UTF-8 data', async t => {
  const { first, second, call } = await sample(t)
  for (const hidden of ['.env', 'id_rsa', 'secret.pem', '.agentos', 'credentials.json']) await writeFile(join(first, hidden), 'secret')
  await mkdir(join(first, '文集'))
  await writeFile(join(first, '文集', '示例.md'), '\uFEFF正文')
  await symlink(second, join(first, 'shortcut'))
  await symlink(join(second, '相同.md'), join(first, 'link.md'))
  await link(join(second, '相同.md'), join(first, 'hard.md'))
  assert.deepEqual((await call('files.list', 'a')).map(e => e.name), ['文集', '相同.md'])
  assert.equal((await call('files.list', 'a', '文集'))[0].path, '文集/示例.md')
  assert.equal(await call('files.readText', 'a', '相同.md'), '原文')
  assert.equal(await call('files.readText', 'a', '文集/示例.md'), '\uFEFF正文')
  for (const name of ['../素材/相同.md', 'shortcut/相同.md', 'link.md', 'hard.md', '.env', '.agentos', 'secret.pem', 'id_rsa',
    'credentials.json', '/etc/hosts', 'C:\\docs\\文件', '..\\secret', '', 'a\0b', 'dir/../相同.md', '文集', join(first, '相同.md')]) {
    await assert.rejects(call('files.readText', 'a', name), name)
  }
  await unlink(join(first, 'hard.md'))
  assert.equal(await call('files.readText', 'b', '相同.md'), '另一份')
  await assert.rejects(call('files.list', 'unknown'))
  await assert.rejects(call('files.list', 'a', 'shortcut'))
  await writeFile(join(first, 'bad.txt'), Buffer.from([0xff, 0xff]))
  await writeFile(join(first, 'large.txt'), Buffer.alloc(3 * 1024 * 1024))
  for (const name of ['bad.txt', 'large.txt']) await assert.rejects(call('files.readText', 'a', name))
  await rename(first, first + '-old')
  await symlink(second, first)
  await assert.rejects(call('files.readText', 'a', '相同.md'))
})

test('file edits require confirmation, preserve concurrent changes and do not recreate deleted files', async t => {
  const { first, file, call, confirmations, opts } = await sample(t)
  const write = (...args) => call('files.writeText', 'a', '相同.md', ...args)
  await assert.rejects(write('覆盖'))
  await assert.rejects(write('覆盖', '不符'))
  assert.equal(confirmations.length, 0)
  await write('修订', '原文')
  assert.equal(await readFile(file, 'utf8'), '修订')
  assert.ok(confirmations[0].detail.includes('相同.md'))
  await call('files.writeText', 'a', '新建.md', '新文')
  assert.equal(await readFile(join(first, '新建.md'), 'utf8'), '新文')
  opts.confirm = async () => false
  await assert.rejects(write('拒绝', '修订'))
  opts.confirm = async () => { await writeFile(file, '外部保存'); return true }
  await assert.rejects(write('丢失', '修订'))
  assert.equal(await readFile(file, 'utf8'), '外部保存')
  opts.confirm = async () => { await unlink(file); return true }
  await assert.rejects(write('丢失', '外部保存'))
  await assert.rejects(readFile(file))
  await assert.rejects(write('已删除', '外部保存'))
  assert.deepEqual(await readdir(first), ['新建.md'])
})

test('file edits reject parent substitution, expired grants, and two writes against the same original', async t => {
  const { first, second, file, call, opts } = await sample(t)
  const write = value => call('files.writeText', 'a', '相同.md', value, '原文')
  const edits = await Promise.allSettled([write('一'), write('二')])
  assert.equal(edits.filter(e => e.status === 'fulfilled').length, 1)
  await writeFile(file, '原文')
  opts.confirm = async () => { opts.check = () => { throw new Error('expired') }; return true }
  await assert.rejects(write('过期'), /expired/)
  assert.equal(await readFile(file, 'utf8'), '原文')
  opts.check = () => {}
  opts.confirm = async () => { await rename(first, first + '-old'); await symlink(second, first); return true }
  await assert.rejects(write('转向'))
  assert.equal(await readFile(join(second, '相同.md'), 'utf8'), '另一份')
})

test('storage is atomic across sessions, bounded, JSON only and reopens without losing concurrent keys', async t => {
  const { call, opts, directory } = await sample(t)
  const fresh = new AppData(opts)
  await Promise.all(Array.from({ length: 16 }, (_, i) => (i % 2 ? fresh : new AppData(opts)).call('storage.set', ['k' + i, { i }])))
  for (let i = 0; i < 16; i++) assert.deepEqual(await call('storage.get', 'k' + i), { i })
  assert.equal(await call('storage.get', 'absent'), null)
  await call('storage.set', '草稿', { text: '文本' })
  assert.deepEqual(await fresh.call('storage.get', ['草稿']), { text: '文本' })
  await call('storage.set', '草稿', null)
  assert.equal(await call('storage.get', '草稿'), null)
  for (const bad of [undefined, 1n, Infinity, 'x'.repeat(6 * 1024 * 1024), { nested: undefined }]) {
    await assert.rejects(call('storage.set', 'k1', bad))
  }
  assert.deepEqual(await call('storage.get', 'k1'), { i: 1 })
  assert.equal((await readdir(directory)).length, 1)
  opts.check = () => { throw new Error('expired') }
  await assert.rejects(call('storage.set', 'k2', 'overwritten'), /expired/)
  await assert.rejects(call('storage.get', 'k2'), /expired/)
})

const setup = db => sql(db, "CREATE TABLE runs(label TEXT COLLATE NOCASE, count INTEGER); INSERT INTO runs VALUES('original',1),('other',2);")
test('read-only SQLite accepts a single SELECT and rejects filesystem functions, database side effects and oversize results', async t => {
  const { query, db, second, call } = await sample(t)
  setup(db)
  sql(db, "CREATE VIEW hidden AS SELECT name FROM fsdir('/');")
  assert.deepEqual(await query('SELECT rowid, label, count FROM runs ORDER BY count LIMIT 1;'), [{ rowid: 1, label: 'original', count: 1 }])
  assert.deepEqual(await query('SELECT SUM(count) AS n FROM runs'), [{ n: 3 }])
  assert.deepEqual(await query("SELECT label FROM runs WHERE label = 'absent'"), [])
  for (const invalid of ['DELETE FROM runs', 'SELECT 1; DELETE FROM runs', 'PRAGMA schema_version', 'ATTACH DATABASE', '.shell echo test',
    'SELECT * FROM hidden', 'SELECT * FROM fsdir(\'.\')', 'SELECT * FROM "FSDIR"(\'.\')', "SELECT * FROM 'fsdir'('.')",
    'SELECT readfile(\'x\')', 'SELECT load_extension(\'x\')', 'SELECT * FROM zipfile(\'x\')', 'SELECT 1 /* trailing */',
    'SELECT 1 -- x', 'SELECT 1\0;DELETE FROM runs', 'SELECT zeroblob(4000000)', 'SELECT * FROM generate_series(1,9999)']) {
    await assert.rejects(query(invalid), invalid)
  }
  await assert.rejects(call('files.writeText', 'b', 'runs.sqlite', 'corrupt'))
  await symlink(db, join(second, 'link.db'))
  await assert.rejects(call('database.query', 'b', 'link.db', 'SELECT 1'))
  assert.equal(sql(db, 'SELECT count(*) FROM runs'), '2')
})

test('SQLite cell updates need exact original, explicit consent, a complete backup and no side effects', async t => {
  const { update, db, directory, opts, confirmations } = await sample(t)
  setup(db)
  assert.equal(await update('改稿', 'original'), undefined)
  assert.equal(sql(db, 'SELECT label FROM runs ORDER BY rowid'), '改稿\nother')
  assert.match(confirmations[0].detail, /runs\.sqlite/)
  const backups = join(directory, 'db-backups')
  const [snapshot] = await readdir(backups)
  assert.equal(sql(join(backups, snapshot), 'SELECT label FROM runs ORDER BY rowid'), 'original\nother')
  await assert.rejects(update('wrong', 'original'))
  await update(null, '改稿')
  await update("a'; DELETE FROM runs;--", null)
  assert.equal(sql(db, 'SELECT count(*) FROM runs'), '2')
  await update(3, 1, 'runs', 1, 'count')
  await assert.rejects(update(3, 100, 'runs', 1, 'count'))
  await assert.rejects(update(3, 2, 'runs";DELETE FROM runs;--', 2, 'count'))
  await assert.rejects(update('wrong case', 'OTHER', 'runs', 2))
  await assert.rejects(update('oops', 'other', 'runs', 3))
  opts.confirm = async () => false
  await assert.rejects(update(5, 3, 'runs', 1, 'count'))
  assert.equal(sql(db, 'SELECT count FROM runs WHERE rowid=1'), '3')
  opts.confirm = async () => { opts.check = () => { throw new Error('expired') }; return true }
  await assert.rejects(update(5, 3, 'runs', 1, 'count'), /expired/)
  assert.equal(sql(db, 'SELECT count FROM runs WHERE rowid=1'), '3')
})

test('SQLite rejects triggers, virtual targets, aliases shadowing rowid, cascading keys and changed values', async t => {
  const { update, db, opts } = await sample(t)
  setup(db)
  sql(db, 'CREATE TRIGGER bad AFTER UPDATE ON runs BEGIN DELETE FROM runs; END;')
  await assert.rejects(update('trigger', 'original'))
  sql(db, 'DROP TRIGGER bad; CREATE VIEW v AS SELECT * FROM runs; CREATE TABLE shadow(rowid INTEGER,label TEXT); INSERT INTO shadow VALUES(1,\'shadow\');')
  await assert.rejects(update('view', 'original', 'v'))
  await assert.rejects(update('shadow', 'shadow', 'shadow'))
  sql(db, 'CREATE TABLE linked(label TEXT REFERENCES runs(label) ON UPDATE CASCADE);')
  await assert.rejects(update('cascade', 'original'))
  sql(db, 'DROP TABLE linked;')
  opts.confirm = async () => { sql(db, "UPDATE runs SET label='changed' WHERE rowid=1"); return true }
  await assert.rejects(update('stale', 'original'))
  assert.equal(sql(db, 'SELECT label FROM runs ORDER BY rowid'), 'changed\nother')
})

test('SQLite exclusive locks fail cleanly and are never bypassed using stale snapshots', async t => {
  const { query, update, db } = await sample(t)
  setup(db)
  const child = spawn(cli, ['-batch', '-init', process.platform === 'win32' ? 'NUL' : '/dev/null', db])
  const closed = once(child, 'close')
  t.after(async () => { child.stdin.end('ROLLBACK;\n'); await closed })
  const ready = once(child.stdout, 'data')
  child.stdin.write('BEGIN EXCLUSIVE; SELECT 1;\n')
  await ready
  await assert.rejects(query('SELECT * FROM runs'), /锁|忙/)
  await assert.rejects(update('blocked', 'original'), /锁|忙/)
})


test('WAL reads and backups include committed rows that have not yet been checkpointed', async t => {
  const { query, update, db, directory } = await sample(t)
  setup(db)
  const writer = spawn(cli, ['-batch', '-bail', '-init', process.platform === 'win32' ? 'NUL' : '/dev/null', db])
  const closed = once(writer, 'close')
  t.after(async () => { writer.stdin.end(); await closed })
  const ready = new Promise((resolve, reject) => {
    writer.stdout.on('data', chunk => { if (chunk.toString().includes('ready')) resolve() })
    writer.stderr.on('data', chunk => reject(new Error(chunk.toString())))
  })
  writer.stdin.write("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; UPDATE runs SET label='WAL' WHERE rowid=1; SELECT 'ready';\n")
  await ready
  assert.deepEqual(await query('SELECT label FROM runs WHERE rowid=1'), [{ label: 'WAL' }])
  await update('next', 'WAL')
  const backups = join(directory, 'db-backups')
  const [snapshot] = await readdir(backups)
  assert.equal(sql(join(backups, snapshot), 'SELECT label FROM runs WHERE rowid=1'), 'WAL')
  assert.equal(sql(db, 'SELECT label FROM runs WHERE rowid=1'), 'next')
})

test('storage and backup paths refuse redirection or corrupt data without replacing it', async t => {
  const { update, db, directory, second, call, file } = await sample(t)
  setup(db)
  await symlink(second, join(directory, 'db-backups'))
  await assert.rejects(update('bad', 'original'))
  assert.equal(sql(db, 'SELECT label FROM runs WHERE rowid=1'), 'original')
  const store = join(directory, 'project-storage.json')
  await symlink(file, store)
  await assert.rejects(call('storage.get', 'x'))
  await assert.rejects(call('storage.set', 'x', 'overwrite'))
  assert.equal(await readFile(file, 'utf8'), '原文')
  await unlink(store)
  await writeFile(store, '{invalid')
  await assert.rejects(call('storage.set', 'x', 'overwrite'))
  assert.equal(await readFile(store, 'utf8'), '{invalid')
})

test('revoke before commit rolls back a prepared SQLite update and releases the lock', async t => {
  const { update, db, directory, opts } = await sample(t)
  setup(db)
  const { existsSync, readdirSync } = await import('node:fs')
  const backups = join(directory, 'db-backups')
  let checks = 0
  opts.check = () => {
    if (existsSync(backups) && readdirSync(backups).length && ++checks === 2) throw new Error('expired before commit')
  }
  await assert.rejects(update('revoked', 'original'), /expired before commit/)
  assert.equal(sql(db, 'SELECT label FROM runs WHERE rowid=1'), 'original')
  opts.check = () => {}
  await update('retry', 'original')
  assert.equal(sql(db, 'SELECT label FROM runs WHERE rowid=1'), 'retry')
})


test('a broad folder grant cannot reach host grants or directly attached application sources', async t => {
  const { first, call, opts } = await sample(t)
  opts.protectedRoot = join(first, 'AgentOS')
  await mkdir(opts.protectedRoot)
  const target = join(opts.protectedRoot, 'state.json')
  await writeFile(target, 'host-only')
  await assert.rejects(call('files.readText', 'a', 'AgentOS/state.json'))
  await assert.rejects(call('files.writeText', 'a', 'AgentOS/state.json', 'new', 'host-only'))
  assert.equal((await call('files.list', 'a')).some(e => e.name === 'AgentOS'), false)
  assert.equal(await readFile(target, 'utf8'), 'host-only')
  for (const name of ['.agentos', '.agentos-home', '.ssh', '.git']) {
    const root = join(first, name, 'nested')
    await mkdir(root, { recursive: true })
    await writeFile(join(root, 'file.ts'), 'private')
    opts.folders.push({ id: name, path: root, name })
    await assert.rejects(call('files.list', name))
    await assert.rejects(call('files.readText', name, 'file.ts'))
    await assert.rejects(call('files.writeText', name, 'file.ts', 'new', 'private'))
  }
})


test('SQLite rejects a named external-file virtual table before a SELECT or update can run', async t => {
  const { db, query, update } = await sample(t)
  setup(db)
  try {
    sql(db, "CREATE VIRTUAL TABLE embedded USING zipfile('sample.zip');")
  } catch (error) {
    if (String(error.stderr).includes('no such module: zipfile')) return t.skip('this SQLite CLI has no zipfile extension')
    throw error
  }
  await assert.rejects(query('SELECT name FROM embedded'), /虚拟表/)
  await assert.rejects(update('blocked', 'original'))
  assert.equal(sql(db, 'SELECT label FROM runs WHERE rowid=1'), 'original')
})


test('row and byte caps reject partial results, long queries terminate and the same database can be reopened', { timeout: 20_000 }, async t => {
  const { db, query } = await sample(t)
  sql(db, 'CREATE TABLE sample(n INTEGER); WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<2500) INSERT INTO sample SELECT n FROM seq;')
  await assert.rejects(query('SELECT n FROM sample'), /2000/)
  await assert.rejects(query("SELECT printf('%04096d',n) AS text FROM sample LIMIT 1000"), /结果过大/)
  await assert.rejects(query('SELECT COUNT(*) FROM sample a CROSS JOIN sample b CROSS JOIN sample c'), /超时/)
  assert.deepEqual(await query('SELECT COUNT(*) AS n FROM sample'), [{ n: 2500 }])
})
