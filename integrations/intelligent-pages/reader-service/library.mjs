import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

const index = 'learningOS/personal/weread/阅读站.sqlite'
const runs = 'runs/schedule/run-stats.sqlite'
const archive = 'learningOS/personal/weread/选题库/索引.sqlite'
const databases = [index, runs, archive, 'data/atlas.sqlite', 'new-hci/data/atlas.sqlite']
const restricted = new Set(['daily-reports', 'runs'])
export const sha = bytes => createHash('sha256').update(bytes).digest('hex')
export const iso = day => typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day) &&
  Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10) === day
export const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0,10)
export class ReaderLimit extends Error {}
export const safeName = s => typeof s === 'string' && !!s && !s.startsWith('.') && !/[\\:\x00-\x1f]/.test(s)
const validRelative = s => typeof s === 'string' && s.length <= 1024 && s.split('/').every(safeName)
const same = (a,b) => b && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.ctimeMs === b.ctimeMs
const stamp = info => info && [info.dev, info.ino, info.size, info.ctimeMs, info.mtimeMs]
const inside = (a, b) => {
  const path = relative(a, b)
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}

// Every read begins at the one canonical directory granted by the host. A runs-only
// or daily-reports-only binding never tries the parent directory.
export class Library {
  constructor(root, snapshotRoot) {
    this.root = typeof root === 'string' && isAbsolute(root) && resolve(root) === root ? root : ''
    this.subtree = restricted.has(basename(this.root)) ? basename(this.root) : ''
    this.dbs = new Map()
    this.records = new Map()
    this.recordBytes = 0
    if (snapshotRoot && isAbsolute(snapshotRoot) && this.root &&
        !inside(this.root, snapshotRoot) && !inside(snapshotRoot, this.root)) {
      this.snapshots = new Library(snapshotRoot)
    }
  }

  inspect(name = '', directory = false) {
    if (!this.root || (name && !validRelative(name))) return null
    const parts = name ? name.split('/') : []
    if (parts.length && this.subtree && parts.shift() !== this.subtree) return null
    let file = this.root
    try {
      let info = lstatSync(file)
      if (!info.isDirectory() || realpathSync.native(file) !== file) return null
      for (const part of parts) {
        if (!info.isDirectory()) return null
        file = join(file, part)
        info = lstatSync(file)
        if (info.isSymbolicLink()) return null
      }
      if (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) return null
      if (realpathSync.native(file).normalize() !== file.normalize()) return null
      return { file, info }
    } catch { return null }
  }

  entries(name, strict = false) {
    const dir = this.inspect(name, true)
    if (!dir) {
      if (strict) throw new Error('unavailable_directory')
      return []
    }
    try {
      return readdirSync(dir.file, { withFileTypes: true })
        .filter(e => safeName(e.name) && (e.isDirectory() || e.isFile()))
    } catch (error) {
      if (strict) throw error
      return []
    }
  }

  bytes(name, limit = 4 * 1024 * 1024) {
    const entry = this.inspect(name)
    // A batch can follow multiple receipts, projections and version records. Keep
    // their first identity (including a missing file), never their raw contents.
    if (typeof name === 'string' && name.endsWith('.json')) {
      if (!this.records.has(name)) this.records.set(name, entry?.info)
      if (entry && entry.info.size <= limit) this.recordBytes += entry.info.size
      if (this.records.size > 1024 || this.recordBytes > 64 * 1024 * 1024) throw new ReaderLimit()
    }
    if (!entry || entry.info.size > limit) return null
    let fd
    try {
      fd = openSync(entry.file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
      if (!same(entry.info, fstatSync(fd))) return null
      const bytes = Buffer.alloc(entry.info.size)
      let offset = 0
      while (offset < bytes.length) {
        const count = readSync(fd, bytes, offset, bytes.length - offset, offset)
        if (!count) return null
        offset += count
      }
      if (same(entry.info, fstatSync(fd)) && same(entry.info, this.inspect(name)?.info)) return bytes
    } catch { /* A replaced file is never accepted as the original. */ }
    finally { if (fd !== undefined) closeSync(fd) }
    return null
  }

  json(name, limit) {
    const data = this.bytes(name, limit)
    if (data) try { return JSON.parse(data.toString('utf8')) } catch { /* partial snapshot */ }
    return null
  }

  recordsChanged() {
    for (const [name, before] of this.records) {
      const after = this.inspect(name)?.info
      if (before ? !same(before,after) : !!after) return true
    }
    return false
  }

  status() {
    const rootExists = !!this.inspect('', true)
    const dbExists = !!this.inspect(index)
    const runsExist = !!this.inspect(runs)
    const reportsExist = !!this.inspect('daily-reports', true)
    const libraryRevision = sha(JSON.stringify([
      ...databases.flatMap(f => [f, f+'-wal']).map(f => stamp(this.inspect(f)?.info)),
      ...['daily-reports','runs/delivery'].map(dir => stamp(this.inspect(dir,true)?.info)),
    ]))
    return {
      ok: rootExists, workerReady: true, workerPath: 'reader-service', nodeVersion: process.versions.node,
      rootPath: this.root, rootExists, dbExists, runsExist, reportsExist, libraryRevision,
      ...(!rootExists && { error: '请在项目中授权一个可读取的本地资料文件夹。' }),
    }
  }

  // Even a read-only SQLite connection can change lock bytes in a live -shm.
  // A working copy is host-created, sibling-free and bound to both source files.
  snapshot(entry, wal) {
    const path = relative(this.root, entry.file).split(sep).join('/')
    const images = this.snapshots
    const sources = images?.json('source.json')
    const mainCopy = images?.inspect(path), walCopy = images?.inspect(path + '-wal')
    if (!sources || JSON.stringify(sources[path]) !== JSON.stringify([stamp(entry.info),stamp(wal)]) ||
        mainCopy?.info.size !== entry.info.size || walCopy?.info.size !== wal.size) {
      throw new Error('incomplete_snapshot')
    }
    for (const suffix of ['-shm','-journal']) {
      const sidecar = lstatSync(mainCopy.file + suffix, { throwIfNoEntry:false })
      if (sidecar && !images.inspect(path + suffix)) throw new Error('unsafe_database_sidecar')
    }
    return mainCopy.file
  }

  // Never open real files with SQLite in a mode that may create or modify sidecars.
  database(name) {
    if (!databases.includes(name)) throw new Error('unsupported_database')
    if (this.dbs.has(name)) return this.dbs.get(name)
    const entry = this.inspect(name)
    if (!entry) return null
    const sidecar = suffix => {
      const info = lstatSync(entry.file + suffix, { throwIfNoEntry: false })
      if (info && !this.inspect(name + suffix)) throw new Error('unsafe_database_sidecar')
      return info
    }
    const wal = sidecar('-wal')
    sidecar('-shm')
    if (sidecar('-journal')?.size) throw new Error('incomplete_snapshot')
    const url = wal?.size
      ? pathToFileURL(this.snapshot(entry,wal)).href + '?mode=ro'
      : pathToFileURL(entry.file).href + '?immutable=1'
    const db = new DatabaseSync(url, { readOnly: true, allowExtension: false })
    this.dbs.set(name, db)
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY; PRAGMA busy_timeout=800; BEGIN')
    return db
  }
  book() { return this.database(index) }
  runs() { return this.database(runs) }
  archive() { return this.database(archive) }
  close() {
    for (const db of this.dbs.values()) db.close()
    this.dbs.clear()
  }
}

export const hasTable = (db, table) => !!db?.prepare(
  "SELECT 1 FROM sqlite_schema WHERE type='table' AND rootpage>0 AND name=?"
).get(table)
