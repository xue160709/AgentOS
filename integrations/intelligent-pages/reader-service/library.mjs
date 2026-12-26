import { readerDatabases as databases, sourceRoles, sourceTypes } from './extra-sources.mjs'
import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

const index = 'learningOS/personal/weread/阅读站.sqlite'
const runs = 'runs/schedule/run-stats.sqlite'
const archive = 'learningOS/personal/weread/选题库/索引.sqlite'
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

const canonical = path => typeof path === 'string' && isAbsolute(path) && resolve(path) === path && !path.includes('*')
const disjoint = (a,b) => !inside(a,b) && !inside(b,a)
const agentDB = 'worldOS/library/library.sqlite'
const agentGaps = 'worldOS/ontology-gaps/keys.json'
const ontologyDB = 'Core-Ontology/dist/ontology_unified.sqlite'
const siteDB = 'db/hci_questions.db'

// Ontology's historical adapter has a deliberately smaller surface than an
// explicitly linked source. The legacy agent grant never enables forSource().
function annotationAccess(agent, recordsChanged, close) {
  return Object.freeze({
    database: name => name === agentDB ? agent.database(agentDB) : null,
    book: () => agent.book(),
    json: (name,limit) => name === agentGaps ? agent.json(name,limit) : null,
    revision: () => sha(JSON.stringify([
      ...[index,index + '-wal',agentDB,agentDB + '-wal',agentGaps].map(name => stamp(agent.inspect(name)?.info)),
      stamp(agent.inspect('',true)?.info),
    ])),
    recordsChanged, close,
  })
}

// Every member owns one canonical directory. The group is scoped to one batch,
// so a source looked up from two different handlers shares the same connection.
export class Library {
  #identity
  #prefixStats
  #slot = 'main'
  #group = { members: [this], roles: new Map(), needed: new Set(), bytes: 0, records: 0 }

  constructor(root, snapshotRoot, agentRoot, agentSnapshotRoot, sources, prefixStats) {
    this.#prefixStats = prefixStats
    this.root = canonical(root) ? root : ''
    this.subtree = restricted.has(basename(this.root)) ? basename(this.root) : ''
    this.dbs = new Map()
    this.records = new Map()
    this.agent = null
    this.#identity = this.inspect('',true)?.info ?? null
    if (!this.#identity) return
    if (canonical(snapshotRoot) && disjoint(this.root,snapshotRoot)) this.snapshots = new Library(snapshotRoot)
    if (this.subtree) return

    const own = sourceTypes(this.root, (_,name) => !!this.inspect(name))
    const { roles } = this.#group
    for (const role of own) {
      if (role !== 'site' || !own.includes('atlas')) roles.set(role,this)
    }
    // Runs-only, reports-only and ordinary unrecognized folders are never
    // stepping stones to otherwise unrelated authorized directories.
    if (!own.length) return
    const linked = sources && typeof sources === 'object' && !Array.isArray(sources) ? sources : {}
    for (const role of sourceRoles) {
      if (roles.has(role) || !Object.hasOwn(linked,role)) continue
      const spec = linked[role]
      if (!spec || typeof spec !== 'object') continue
      const member = this.#attach(role,spec.root,spec.snapshotRoot)
      if (member) roles.set(role,member)
    }
    // Some atlases ship a local copy of the questions DB. An explicit null
    // means the host found ambiguous site grants, so never fall back then.
    if (!roles.has('site') && !Object.hasOwn(linked,'site') && roles.get('atlas')?.inspect(siteDB)) {
      roles.set('site',roles.get('atlas'))
    }
    const knowledge = roles.get('knowledge')
    if (knowledge?.inspect(ontologyDB)) {
      const agent = roles.get('reader') ?? (!Object.hasOwn(linked,'reader') && this.#attach('agent',agentRoot,agentSnapshotRoot))
      if (agent && agent !== knowledge && agent.inspect(index) && agent.inspect(agentDB)) {
        knowledge.agent = annotationAccess(agent,() => agent.#changed(),() => agent.#close())
      }
    }
  }

  #attach(slot,root,snapshotRoot) {
    if (!canonical(root) || restricted.has(basename(root))) return null
    const paths = [root]
    if (snapshotRoot !== undefined) {
      if (!canonical(snapshotRoot) || !disjoint(root,snapshotRoot)) return null
      paths.push(snapshotRoot)
    }
    for (const member of this.#group.members) {
      if (paths.some(path => !disjoint(path,member.root) || (member.snapshots && !disjoint(path,member.snapshots.root)))) return null
    }
    const member = new Library(root,snapshotRoot,undefined,undefined,undefined,this.#prefixStats)
    if (!member.#identity ||
        (slot === 'agent' ? !member.inspect(index) || !member.inspect(agentDB) : !member.forSource(slot))) return null
    member.#slot = slot
    member.#group = this.#group
    this.#group.members.push(member)
    return member
  }

  forSource(role) {
    const member = this.#group.roles.get(role)
    return member?.inspect('',true) ? member : null
  }

  // The worker asks the host to capture only a DB it actually attempted to
  // open. These are fixed slot names and whitelist indexes, never file paths.
  snapshotRequests() { return [...this.#group.needed] }

  inspect(name = '', directory = false) {
    if (!this.root || this.#identity === null || (name && !validRelative(name))) return null
    const parts = name ? name.split('/') : []
    if (parts.length && this.subtree && parts.shift() !== this.subtree) return null
    let file = this.root
    try {
      let info
      try {
        info = lstatSync(file)
        if (!info.isDirectory() || realpathSync.native(file) !== file) return null
      } catch (error) {
        // Only the exact root can use host-pinned metadata. All children,
        // including source markers, still require real lstat and realpath.
        if (error.code !== 'ERR_ACCESS_DENIED' || !this.#prefixStats?.has(file)) return null
        info = this.#prefixStats.get(file)
      }
      if (this.#identity && (this.#identity.dev !== info.dev || this.#identity.ino !== info.ino)) return null
      for (const part of parts) {
        if (!info.isDirectory()) return null
        file = join(file, part)
        info = lstatSync(file)
        if (info.isSymbolicLink()) return null
      }
      if (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) return null
      if (parts.length && realpathSync.native(file).normalize() !== file.normalize()) return null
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
      if (!this.records.has(name)) {
        this.records.set(name, entry?.info)
        this.#group.records++
      }
      if (entry && entry.info.size <= limit) this.#group.bytes += entry.info.size
      if (this.#group.records > 1024 || this.#group.bytes > 64 * 1024 * 1024) throw new ReaderLimit()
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

  #changed() {
    if (!this.inspect('',true)) return true
    for (const [name,before] of this.records) {
      const after = this.inspect(name)?.info
      if (before ? !same(before,after) : !!after) return true
    }
    return false
  }

  recordsChanged() { return this.#group.members.some(member => member.#changed()) }

  status() {
    const rootExists = !!this.inspect('',true)
    const reader = this.forSource('reader') ?? this
    const dbExists = !!reader.inspect(index)
    const runsExist = !!reader.inspect(runs)
    const reportsExist = !!reader.inspect('daily-reports',true)
    const libraryRevision = sha(JSON.stringify(this.#group.members.map(member => [
      member.#slot, stamp(member.inspect('',true)?.info),
      ...databases.flatMap(f => [f,f + '-wal']).map(f => stamp(member.inspect(f)?.info)),
      ...[agentGaps,'World-State/domains.json','projections/观澜.html',
        'learningOS/personal/weread/选题库/选题.json','runs/pipeline/futures/exploration/pool.json',
      ].map(f => stamp(member.inspect(f)?.info)),
      ...['daily-reports','runs/delivery'].map(dir => stamp(member.inspect(dir,true)?.info)),
    ])))
    return {
      ok: rootExists, workerReady: true, workerPath: 'reader-service', nodeVersion: process.versions.node,
      rootPath: this.root, rootExists, dbExists, runsExist, reportsExist, libraryRevision,
      sources: Object.fromEntries(sourceRoles.map(role => [role,!!this.forSource(role)])),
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
      const name = this.subtree ? this.subtree + '/' + path : path
      this.#group.needed.add(this.#slot + ':' + databases.indexOf(name))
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
  #close() {
    for (const db of this.dbs.values()) db.close()
    this.dbs.clear()
  }
  close() { for (const member of this.#group.members) member.#close() }
}

export const hasTable = (db, table) => !!db?.prepare(
  "SELECT 1 FROM sqlite_schema WHERE type='table' AND rootpage>0 AND name=?"
).get(table)
