import { protectedHomes, insidePath } from '../agent-home-paths'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { link, lstat, mkdir, open, opendir, realpath, rename, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import type { ProjectFolder } from '../../src/project-app/contract'

type Options = {
  folders: ProjectFolder[]
  directory: string
  protectedRoot?: string
  confirm: (title: string, detail: string) => Promise<boolean>
  check: () => void
}
type Cell = string | number | null
type Entry = { name: string; path: string; directory: boolean; size: number; mtime: number }
const MAX_BYTES = 2 * 1024 * 1024
const MAX_ENTRIES = 2_000
const MAX_STORAGE = 4 * 1024 * 1024
const MAX_DB = 512 * 1024 * 1024
const dbName = /\.(?:sqlite3?|db|db3)(?:-wal|-shm|-journal)?$/i
const controls = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/
const secret = /^(?:node_modules|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|(?:credentials|secrets?|auth|tokens?|api[_-]?key)(?:\..*)?|.*\.(?:pem|key|p12|pfx|keystore|kdbx))$/i
const privateRoots = /[\\/]\.(?:agentos(?:-home)?|aws|ssh|gnupg|git)(?:[\\/]|$)/i
const sqlite = process.platform === 'darwin' ? '/usr/bin/sqlite3' : 'sqlite3'
const cli = ['-init', process.platform === 'win32' ? 'NUL' : '/dev/null', '-batch', '-bail', '-nofollow']
const run = promisify(execFile)
const conflict = () => new Error('文件或数据已更改，请重新读取后再保存。')
const denied = () => new Error('无权访问此路径或文件类型。')
const rejected = () => new Error('已取消，未写入。')
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT'
const pending = new Map<string, Promise<void>>()

// 每个应用的多个页面可同时读写。相同目标的确认、比对与提交必须串行。
async function serial<T>(key: string, perform: () => Promise<T>) {
  const result = (pending.get(key) ?? Promise.resolve()).then(perform)
  const settled = result.then(() => {}, () => {})
  pending.set(key, settled)
  try {
    return await result
  } finally {
    if (pending.get(key) === settled) pending.delete(key)
  }
}

function visible(name: string) {
  return !!name && !name.startsWith('.') && !name.endsWith('.') && !name.endsWith(' ') &&
    !controls.test(name) && !/[\\/:]/.test(name) && !secret.test(name)
}
// 用户可能关联整个个人目录。宿主会话、授权记录和项目应用源码始终不属于文件 SDK。
function blockedPath(path: string, protectedRoot: string) {
  const name = resolve(path).normalize().toLowerCase()
  return protectedHomes().some(dir=>insidePath(dir,path)) || privateRoots.test(name) || name === protectedRoot || name.startsWith(protectedRoot + sep)
}
function relative(value: unknown, directory = false) {
  if (directory && (value === undefined || value === '.' || value === '')) return ''
  if (typeof value !== 'string' || value.length > 1024 || !value.split('/').every(visible)) throw denied()
  return value
}
function same(a: Stats, b: Stats) {
  return a.dev === b.dev && a.ino === b.ino && a.ctimeMs === b.ctimeMs && a.size === b.size
}
async function inspect(path: string, directory = false) {
  const stat = await lstat(path)
  if (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) throw denied()
  if ((await realpath(path)).normalize() !== path.normalize()) throw denied()
  return stat
}
async function resolvePath(root: string, name: string, directory = false) {
  if (!isAbsolute(root)) throw denied()
  await inspect(root, true)
  let path = root
  const segments = name ? name.split('/') : []
  if (!directory) segments.pop()
  for (const part of segments) {
    path = join(path, part)
    await inspect(path, true)
  }
  return join(root, name)
}

async function list(root: string, name: string, check: Options['check'], protectedRoot: string) {
  const directory = await resolvePath(root, name, true)
  const entries: Entry[] = []
  let scanned = 0
  for await (const child of await opendir(directory)) {
    if (scanned % 64 === 0) check()
    if (++scanned > MAX_ENTRIES * 2) throw new Error('目录过大，请缩小文件夹范围。')
    if (!visible(child.name) || !(child.isFile() || child.isDirectory()) || blockedPath(join(directory, child.name), protectedRoot)) continue
    const info = await lstat(join(directory, child.name)).catch(e => { if (!missing(e)) throw e })
    if (!info || !(info.isDirectory() || (info.isFile() && info.nlink === 1))) continue
    if (entries.length === MAX_ENTRIES) throw new Error('目录超过 2000 项，请缩小文件夹范围。')
    entries.push({
      name: child.name, path: name ? name + '/' + child.name : child.name,
      directory: info.isDirectory(), size: info.size, mtime: info.mtimeMs,
    })
  }
  await inspect(directory, true)
  return entries.sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name))
}

// 拒绝特殊文件、软链接与硬链接。用已打开的句柄限量读取，防止文件被替换或持续追加。
async function read(path: string, limit = MAX_BYTES) {
  const info = await inspect(path)
  if (info.size > limit) throw new Error('文件过大。')
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    if (!same(info, await file.stat())) throw conflict()
    const buffer = Buffer.alloc(info.size)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) throw conflict()
      offset += bytesRead
    }
    if (!same(info, await inspect(path))) throw conflict()
    if (buffer.includes(0)) throw new Error('仅支持 UTF-8 文本文件。')
    return { info, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer) }
  } finally {
    await file.close()
  }
}
function readOptional(path: string, limit?: number) {
  return read(path, limit).catch(e => { if (!missing(e)) throw e })
}

// 新文件用独占链接完成发布，已有文件只在原件未变时替换。临时文件与目标同卷。
async function save(path: string, text: string, original: Stats | undefined, check: Options['check']) {
  const parent = dirname(path)
  await inspect(parent, true)
  check()
  const temp = join(parent, '.agentos-' + randomUUID() + '.tmp')
  const handle = await open(temp, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(text, 'utf8')
      if (original) await handle.chmod(original.mode & 0o777)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await inspect(parent, true)
    if (original && !same(original, await inspect(path))) throw conflict()
    check()
    if (original) await rename(temp, path)
    else await link(temp, path)
  } finally {
    await unlink(temp).catch(() => {})
  }
}

function serialize(value: unknown) {
  const data = JSON.stringify(value, function (key, item) {
    const field = this[key]
    if (![null, 'boolean', 'string', 'number', 'object'].includes(field === null ? null : typeof field) ||
        (typeof field === 'number' && !Number.isFinite(field)) ||
        (typeof field === 'object' && field && !Array.isArray(field) && Object.getPrototypeOf(field) !== Object.prototype)) {
      throw new Error('仅支持 JSON 数据。')
    }
    return item
  })
  if (Buffer.byteLength(data) > MAX_STORAGE) throw new Error('应用存储超过 4 MiB，请减少内容。')
  return data
}

async function storage(opts: Options, write: boolean, [key, value]: unknown[], file: 'project-storage.json' | 'page-preferences.json') {
  if (typeof key !== 'string' || !key || key.length > 128 || controls.test(key)) throw new Error('无效的存储键。')
  const path = join(opts.directory, file)
  return serial(path, async () => {
    opts.check()
    await mkdir(opts.directory, { recursive: true, mode: 0o700 })
    await inspect(opts.directory, true)
    const existing = await readOptional(path, MAX_STORAGE)
    let data
    try { data = existing ? JSON.parse(existing.text) : {} } catch { throw new Error('存储文件异常，已停止写入。') }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('存储文件异常，已停止写入。')
    if (!write) return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null
    const text = serialize({ ...data, [key]: value })
    await save(path, text, existing?.info, opts.check)
  })
}

async function writeText(opts: Options, path: string, value: unknown, expected: unknown) {
  if (dbName.test(path) || typeof value !== 'string' || value.includes('\0') || Buffer.byteLength(value) > MAX_BYTES) {
    throw new Error('仅可写入 2 MiB 以内的普通文本文件。')
  }
  await serial(path, async () => {
    opts.check()
    const original = await readOptional(path)
    if (original?.text !== expected) throw conflict()
    if (original && !(original.info.mode & 0o222)) throw denied()
    const title = original ? '允许项目应用替换文件？' : '允许项目应用新建文件？'
    opts.check()
    const preview = JSON.stringify(value.slice(0, 400)) + (value.length > 400 ? '…' : '')
    if (!await opts.confirm(title, path + '\n' + Buffer.byteLength(value) + ' 字节\n内容预览 ' + preview)) throw rejected()
    opts.check()
    await save(path, value, original?.info, opts.check)
  })
}

// -safe 仍提供部分 Shell 表函数。仅允许普通表、SELECT 语法与常用纯函数，并禁用视图。
const functions = new Set((
  'select from as where distinct and or in not on having by over exists when then else filter values join ' +
  'abs avg cast coalesce count date datetime group_concat hex if ifnull iif instr julianday length like lower ' +
  'ltrim max min nullif printf quote replace round rtrim strftime substr substring sum time total trim typeof ' +
  'unixepoch upper json json_array_length json_extract json_object json_type json_valid row_number rank dense_rank lag lead'
).split(' '))
function selectOnly(value: unknown) {
  const invalid = () => new Error('只支持单条 SELECT 和常用查询函数。')
  if (typeof value !== 'string' || value.length > 16_384) throw invalid()
  const sql = value.trim().replace(/;$/, '')
  if (!/^select\b/i.test(sql) || /[;\0]|--|\/\*|\b(?:fsdir|zipfile|sqlite_dbpage|readfile|writefile|load_extension|regexp|pragma_\w*)\b/i.test(sql)) {
    throw invalid()
  }
  // 引号内的内容视作一个整体。函数位置只接受未加引号的白名单名称。
  const tokens = /'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|[\p{L}\p{N}_$]+|[^\s]/gu
  let previous = ''
  for (const [token] of sql.matchAll(tokens)) {
    if (token === '(' && /^[\p{L}\p{N}_$'"\[`]/u.test(previous) && !functions.has(previous.toLowerCase())) throw invalid()
    previous = token
  }
  return sql
}

async function databaseFile(path: string) {
  const info = await inspect(path)
  if (!/\.(?:sqlite3?|db3?)$/i.test(path) || info.size < 100 || info.size > MAX_DB) throw new Error('需要有效的 SQLite 数据库文件。')
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const header = Buffer.alloc(16)
    await handle.read(header, 0, 16, 0)
    if (!same(info, await handle.stat()) || header.toString() !== 'SQLite format 3\0') throw new Error('数据库格式无效。')
  } finally {
    await handle.close()
  }
  for (const suffix of ['-wal', '-shm', '-journal']) {
    await inspect(path + suffix).catch(e => { if (!missing(e)) throw e })
  }
  return info
}

function databaseError(error: unknown) {
  // 不透传 execFile 的命令行、SQL 原文或路径。
  const failure = error as { stderr?: string; code?: string; killed?: boolean }
  if (failure.code === 'ENOENT') return new Error('未找到 SQLite 命令行工具。')
  if (/locked|busy/i.test(failure.stderr || '')) return new Error('数据库正忙或已锁定，请稍后再试。')
  if (/CHECK constraint failed: allowed=1/i.test(failure.stderr || '')) return new Error('不支持连接外部文件的 SQLite 虚拟表。')
  if (failure.killed || failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return new Error('查询超时或结果过大，请缩小范围。')
  return new Error('SQLite 操作失败，请检查文件、语句和 SQLite 版本。')
}

// 有的 SQLite Shell 即使在安全模式下仍允许通过预先命名的 zipfile 虚拟表读取外部文件。
// 在同一事务内先检查结构。单独传为一个命令参数，确保 -bail 会在执行查询前停止。
const noExternalTables = `NOT EXISTS (
  SELECT 1 FROM main.sqlite_schema WHERE type='table' AND instr(lower(sql),'virtual')>0 AND (
    instr(lower(sql),'zipfile')>0 OR instr(lower(sql),'fsdir')>0 OR instr(lower(sql),'fileio')>0 OR instr(lower(sql),'csv')>0
  )
)`

async function query(path: string, statement: unknown) {
  const sql = selectOnly(statement)
  await databaseFile(path)
  const { stdout } = await run(sqlite, [
    ...cli, '-safe', '-readonly', '-json', path, '.dbconfig enable_view off', '.dbconfig defensive on',
    '.limit length ' + MAX_BYTES, '.timeout 250',
    `PRAGMA trusted_schema=OFF; BEGIN; CREATE TEMP TABLE app_read_guard(allowed INTEGER CHECK(allowed=1));
     INSERT INTO temp.app_read_guard SELECT ${noExternalTables};`,
    'PRAGMA query_only=ON; SELECT * FROM (' + sql + ') LIMIT ' + (MAX_ENTRIES + 1),
  ], { timeout: 4_000, maxBuffer: MAX_BYTES, windowsHide: true, killSignal: 'SIGKILL' }).catch(e => { throw databaseError(e) })
  const output = stdout.replace(/^\s*(?:enable_view\s+off|defensive\s+on|length\s+\d+)\s*$/gm, '').trim()
  let rows: unknown
  try { rows = JSON.parse(output || '[]') } catch { throw new Error('查询结果无法转换为 JSON。') }
  if (!Array.isArray(rows) || rows.length > MAX_ENTRIES) throw new Error('查询结果超过 2000 行，请缩小范围。')
  return rows
}

function identifier(input: unknown) {
  if (typeof input !== 'string' || !/^[\p{L}_][\p{L}_\p{N}]{0,63}$/u.test(input) || /^(?:sqlite_|pragma_)/i.test(input)) {
    throw new Error('无效的表名或字段名。')
  }
  return input
}
function cell(input: unknown): Cell {
  if (input === null || (typeof input === 'string' && !input.includes('\0') && Buffer.byteLength(input) <= 8_192)) return input
  if (typeof input === 'number' && Number.isFinite(input) && Math.abs(input) <= Number.MAX_SAFE_INTEGER) return input
  throw new Error('只支持有限数值、8 KiB 以内的文本或 null。')
}
// 仅接受严格标识符、整数行号及已编码的字面量，应用不提交写 SQL 或 Shell 命令。
function literal(value: Cell) {
  if (value === null) return 'NULL'
  if (typeof value === 'number') return String(value)
  return "CAST(X'" + Buffer.from(value).toString('hex') + "' AS TEXT)"
}
function equal(column: string, value: Cell) {
  if (value === null) return column + ' IS NULL'
  const type = typeof value === 'string' ? "= 'text'" : "IN ('integer','real')"
  return '(typeof(' + column + ') ' + type + ' AND ' + column + ' COLLATE BINARY = ' + literal(value) + ')'
}
function cellSql(table: string, row: number, column: string, expected: Cell, value: Cell) {
  const target = `main."${table}"`
  const field = `"${column}"`
  const matches = (before: Cell) => `(SELECT count(*) FROM ${target} WHERE rowid=${row} AND ${equal(field, before)})=1`
  // 拒绝省略 rowid 的表、遮蔽 rowid 的列、主键、生成列、视图、触发器与级联动作。
  const prepare = `PRAGMA trusted_schema=OFF;
PRAGMA foreign_keys=ON;
BEGIN IMMEDIATE;
CREATE TEMP TABLE app_read_guard(allowed INTEGER CHECK(allowed=1));
INSERT INTO temp.app_read_guard SELECT ${noExternalTables};
CREATE TEMP TABLE app_guard(ok INTEGER NOT NULL CHECK(ok=1));
INSERT INTO temp.app_guard SELECT
  NOT EXISTS(SELECT 1 FROM main.sqlite_schema WHERE type='trigger' OR lower(name) GLOB 'pragma_*')
  AND EXISTS(SELECT 1 FROM pragma_table_list WHERE schema='main' AND type='table' AND wr=0 AND name='${table}')
  AND NOT EXISTS(SELECT 1 FROM pragma_table_xinfo('${table}') WHERE lower(name) IN ('rowid','_rowid_','oid'))
  AND EXISTS(SELECT 1 FROM pragma_table_xinfo('${table}') WHERE name='${column}' AND pk=0 AND hidden=0)
  AND NOT EXISTS(SELECT 1 FROM pragma_table_list t JOIN pragma_foreign_key_list(t.name) f
      WHERE t.schema='main' AND lower(f.[table])=lower('${table}') AND f.on_update NOT IN ('NO ACTION','RESTRICT'))
  AND ${matches(expected)};
SELECT 'ready';
`
  const update = `UPDATE OR ABORT ${target} SET ${field}=${literal(value)} WHERE rowid=${row} AND ${equal(field, expected)};
INSERT INTO temp.app_guard SELECT changes()=1 AND total_changes()=3 AND ${matches(value)};
SELECT 'updated';
`
  return { prepare, update }
}

async function updateCell(opts: Options, path: string, args: unknown[]) {
  const [,, tableArg, row, columnArg, next, before] = args
  const table = identifier(tableArg), column = identifier(columnArg)
  if (typeof row !== 'number' || !Number.isSafeInteger(row)) throw new Error('需要有效的 rowid。')
  const value = cell(next), expected = cell(before)
  const statements = cellSql(table, row, column, expected, value)
  const backupDir = join(opts.directory, 'db-backups')
  const backupFile = Date.now() + '-' + randomUUID() + '.sqlite'
  const backup = join(backupDir, backupFile)
  const original = await databaseFile(path)
  opts.check()
  const detail = [path, table + ' · rowid ' + row + ' · ' + column,
    '原值 ' + JSON.stringify(expected), '改为 ' + JSON.stringify(value), '写前备份 ' + backup].join('\n')
  if (!await opts.confirm('允许项目应用修改这一个数据库字段？', detail)) throw rejected()
  opts.check()
  await mkdir(opts.directory, { recursive: true, mode: 0o700 })
  await inspect(opts.directory, true)
  await mkdir(backupDir, { recursive: true, mode: 0o700 })
  await inspect(backupDir, true)
  if (!same(original, await databaseFile(path))) throw conflict()
  opts.check()
  // 锁定写入后从第二条只读连接生成一致备份（含 WAL）。关闭输入或异常退出均回滚未提交的事务。
  const child = spawn(sqlite, [...cli, '-safe', '-ifexists', path, '-cmd', '.timeout 250'], { windowsHide: true })
  let errors = '', sent = false, timedOut = false
  const closed = new Promise<number | null>(resolve => {
    child.once('error', () => resolve(null))
    child.once('close', resolve)
  })
  child.stdin.on('error', () => child.kill())
  child.stderr.setEncoding('utf8').on('data', chunk => { errors = (errors + chunk).slice(-1024) })
  const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, 15_000)
  try {
    child.stdin.write(statements.prepare)
    for await (const line of createInterface({ input: child.stdout })) {
      if (line === 'ready') {
        opts.check()
        await run(sqlite, [...cli, '-readonly', path, '.backup main ' + backupFile],
          { cwd: backupDir, timeout: 10_000, maxBuffer: 1024, windowsHide: true, killSignal: 'SIGKILL' })
          .catch(() => { throw new Error('未能完成数据库备份，已取消写入。') })
        await databaseFile(backup)
        if (!same(original, await databaseFile(path))) throw conflict()
        opts.check()
        child.stdin.write(statements.update)
      } else if (line === 'updated') {
        opts.check()
        sent = true
        child.stdin.end("COMMIT;\n")
      }
    }
    const code = await closed
    if (sent && code === 0) return
    if (sent) throw new Error('提交结果未确认，请重新读取数据库。备份位于 ' + backup)
    if (/CHECK constraint|NOT NULL constraint/i.test(errors)) throw new Error('原值不匹配或表结构不支持单格更新。')
    throw databaseError({ stderr: errors, killed: timedOut })
  } finally {
    clearTimeout(timer)
    if (!sent) child.stdin.end()
    await closed
  }
}

export class AppData {
  constructor(private readonly opts: Options) {}

  async call(method: string, args: unknown[]): Promise<unknown> {
    this.opts.check()
    const value = await this.dispatch(method, args).catch(e => {
      // 不把私有存储的系统路径、错误堆栈和数据库语句透传给应用。
      if (missing(e)) throw new Error('文件不存在或文件夹已离线。')
      if (e?.code === 'EEXIST') throw conflict()
      if (e?.code === 'EACCES' || e?.code === 'EPERM') throw denied()
      if (e?.syscall) throw new Error('文件操作失败，请检查磁盘权限和可用空间。')
      throw e
    })
    this.opts.check()
    return value
  }

  private async dispatch(method: string, args: unknown[]) {
    if (method === 'storage.get' || method === 'storage.set') return storage(this.opts, method === 'storage.set', args, 'project-storage.json')
    if (method === 'preferences.get' || method === 'preferences.set') return storage(this.opts, method === 'preferences.set', args, 'page-preferences.json')
    const folder = this.opts.folders.find(f => f.id === args[0])
    if (!folder) throw new Error('该文件夹未关联或已移除。')
    const protectedRoot = (await realpath(this.opts.protectedRoot || this.opts.directory)
      .catch(e => { if (!missing(e)) throw e; return resolve(this.opts.protectedRoot || this.opts.directory) })).normalize().toLowerCase()
    const name = relative(args[1], method === 'files.list')
    if (blockedPath(join(folder.path, name), protectedRoot)) throw denied()
    if (method === 'files.list') return list(folder.path, name, this.opts.check, protectedRoot)
    const path = await resolvePath(folder.path, name)
    this.opts.check()
    switch (method) {
      case 'files.readText': return (await read(path)).text
      case 'files.writeText': return writeText(this.opts, path, args[2], args[3])
      case 'database.query': return query(path, args[2])
      case 'database.updateCell': return serial(path, () => updateCell(this.opts, path, args))
      default: throw new Error('不支持此数据接口。')
    }
  }
}
