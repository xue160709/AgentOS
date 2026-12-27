import { protectedHomes, insidePath } from '../agent-home-paths'
import { createHash, randomUUID } from 'node:crypto'
import { constants, type BigIntStats } from 'node:fs'
import { lstat, mkdir, open, opendir, realpath, rename, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, normalize, parse, relative, resolve, sep } from 'node:path'
import type { LibraryDocument, LibrarySource } from '../../src/library-contract'
import { libraryByteLimit, supportedLibraryFile } from './reader'

export type Link = Pick<LibrarySource, 'id' | 'kind' | 'path' | 'groupIds' | 'addedAt'> & { rootStamp: string }

const maxDepth = 32
const maxDocuments = 10_000
const maxEntries = 50_000
const maxMetadata = 4 * 1024 * 1024
const excluded = /^(?:node_modules|build|dist|dist-electron|coverage|out|release|target|__pycache__|venv|vendor)$/i
const secret = /^(?:id_(?:rsa|dsa|ecdsa|ed25519)|credentials?|secrets?|auth|tokens?|api[_-]?keys?|passwords?|passwd)(?:\..*)?$/i
const controls = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/
const digest = (text: string) => createHash('sha256').update(text).digest('base64url').slice(0, 22)
const stamp = (s: BigIntStats) => digest([s.dev, s.ino, s.birthtimeNs].join(':'))
const revision = (s: BigIntStats) => digest([s.dev, s.ino, s.ctimeNs, s.mtimeNs, s.size].join(':'))
const changed = () => Error('library-changed')
const denied = () => Error('library-denied')
const missing = (err: unknown) => ['ENOENT', 'ENOTDIR', 'ENODEV', 'ENXIO', 'ESTALE'].includes((err as NodeJS.ErrnoException)?.code ?? '')

export function safeError(err: unknown) {
  if (err instanceof Error && /^library-[a-z-]+$/.test(err.message)) return err
  return missing(err) ? Error('library-missing') : denied()
}

function visible(name: string) {
  return !!name && !name.startsWith('.') && !controls.test(name) && !/[\\/:]/.test(name) &&
    !excluded.test(name) && !secret.test(name) && !/[. ]$/.test(name)
}

function inside(root: string, path: string) {
  const rel = relative(root, path)
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

// macOS 上系统目录别名固定。用户提供的其余符号链接都不能扩大读取范围。
export function absolutePath(input: string) {
  let path = input.startsWith('~/') ? join(homedir(), input.slice(2)) : input
  if (!isAbsolute(path) || controls.test(path) || input.split(/[\\/]/).includes('..')) throw Error('library-invalid')
  if (process.platform === 'darwin' && /^\/(?:var|tmp|etc)(?:\/|$)/.test(path)) path = '/private' + path
  return resolve(path)
}

function allowed(path: string, protectedDir: string) {
  const root = parse(path).root
  return path !== root && !protectedHomes().some(dir=>insidePath(dir,path)) && !inside(protectedDir, path) && relative(root, path).split(sep).every(visible)
}

function matchesPath(canonical: string, path: string) {
  return process.platform === 'darwin' ? canonical.normalize() === normalize(path).normalize() : canonical === normalize(path)
}

export async function inspect(path: string, directory = false) {
  const info = await lstat(path, { bigint: true })
  if (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1n) throw denied()
  if (!matchesPath(await realpath(path), path)) throw denied()
  return info
}

// 链接文件绑定父目录，允许编辑器原子替换该文件；链接目录绑定目录本身。
export async function makeLink(input: string, protectedDir: string): Promise<Pick<Link, 'path' | 'kind' | 'rootStamp'>> {
  const path = absolutePath(input)
  if (!allowed(path, protectedDir)) throw denied()
  const info = await lstat(path)
  if (!info.isDirectory() && !info.isFile()) throw denied()
  if (info.isFile() && !supportedLibraryFile(basename(path))) throw Error('library-unsupported')
  const canonical = await realpath(path)
  if (!matchesPath(canonical, path)) throw denied()
  const kind = info.isDirectory() ? 'folder' : 'file'
  if (kind === 'file') await inspect(canonical)
  const root = kind === 'file' ? dirname(canonical) : canonical
  return { path: canonical, kind, rootStamp: stamp(await inspect(root, true)) }
}

async function checkRoot(source: Link, protectedDir: string) {
  if (!allowed(source.path, protectedDir)) throw denied()
  const root = source.kind === 'file' ? dirname(source.path) : source.path
  if (stamp(await inspect(root, true)) !== source.rootStamp) throw denied()
}

function document(path: string, info: BigIntStats, source: Link): LibraryDocument {
  return {
    path, name: basename(path), id: digest(path), revision: revision(info),
    modifiedAt: Number(info.mtimeMs), size: Number(info.size), sourceIds: [source.id], groupIds: [...source.groupIds],
  }
}

type Scan = { documents: Map<string, LibraryDocument>; remaining: number }
export function beginScan(): Scan {
  return { documents: new Map(), remaining: maxEntries * 4 }
}

// 广度优先遍历，限制总条目与文件数；单个子目录下线不影响其余目录。
async function walk(source: Link, protectedDir: string, scan: Scan) {
  const found: LibraryDocument[] = []
  const dirs = [{ path: source.path, depth: 0 }]
  let partial = false
  let examined = 0
  for (let i = 0; i < dirs.length; i++) {
    const { path, depth } = dirs[i]
    const start = found.length, queued = dirs.length
    try {
      const before = stamp(await inspect(path, true))
      let full = false
      for await (const entry of await opendir(path)) {
        if (++examined > maxEntries || --scan.remaining < 0) { full = true; break }
        if (!visible(entry.name) || (!entry.isDirectory() && !entry.isFile())) continue
        const file = join(path, entry.name)
        if (inside(protectedDir, file)) continue
        if (entry.isDirectory()) {
          if (depth < maxDepth) dirs.push({ path: file, depth: depth + 1 })
          else partial = true
        } else if (supportedLibraryFile(entry.name)) {
          const info = await lstat(file, { bigint: true }).catch(() => undefined)
          if (!info) { partial = true; continue }
          if (!info.isFile() || info.nlink !== 1n) continue
          if (found.length >= maxDocuments) { full = true; break }
          found.push(document(file, info, source))
        }
      }
      if (before !== stamp(await inspect(path, true))) throw changed()
      if (full) return { found, partial: true }
    } catch (err) {
      if (i === 0) throw err
      found.length = start
      dirs.length = queued
      partial = true
    }
  }
  return { found, partial }
}

export async function scanLink(source: Link, protectedDir: string, scan: Scan): Promise<LibrarySource> {
  const { id, path, kind, addedAt, groupIds } = source
  const result: LibrarySource = { id, path, name: basename(path), kind, addedAt, groupIds, status: 'ready' }
  try {
    await checkRoot(source, protectedDir)
    if (kind === 'file' && !supportedLibraryFile(result.name)) throw denied()
    const { found, partial } = kind === 'folder'
      ? await walk(source, protectedDir, scan)
      : { found: [document(path, await inspect(path), source)], partial: false }
    await checkRoot(source, protectedDir)
    if (partial) result.status = 'partial'
    for (const doc of found) {
      const existing = scan.documents.get(doc.id)
      if (existing && existing.path === doc.path && existing.revision === doc.revision) {
        existing.sourceIds.push(id)
        existing.groupIds = [...new Set([...existing.groupIds, ...groupIds])]
      } else if (existing || scan.documents.size >= maxDocuments) result.status = 'partial'
      else scan.documents.set(doc.id, doc)
    }
  } catch (err) {
    result.status = missing(err) ? 'missing' : 'denied'
  }
  return result
}

// 不信任缓存中的路径和版本。重叠资料也要核对每一个来源，避免断开的自动分组借别的手动来源读取。
export async function verifyFile(doc: LibraryDocument, links: Link[], protectedDir: string) {
  if (!links.length || !supportedLibraryFile(doc.name) || !allowed(doc.path, protectedDir)) throw denied()
  for (const source of links) {
    if (source.kind === 'file' ? source.path !== doc.path : !inside(source.path, doc.path)) throw denied()
    await checkRoot(source, protectedDir)
  }
  const info = await inspect(doc.path)
  if (revision(info) !== doc.revision) throw changed()
  return info
}

// 只读取已校验大小的普通文件。打开后再次比对身份，避免替换、追加或设备文件造成越界。
async function boundedRead(path: string, info: BigIntStats, limit: number) {
  if (info.size > BigInt(limit)) throw Error('library-too-large')
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const expected = revision(info)
    if (revision(await handle.stat({ bigint: true })) !== expected) throw changed()
    const bytes = Buffer.alloc(Number(info.size))
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) throw changed()
      offset += bytesRead
    }
    if (revision(await handle.stat({ bigint: true })) !== expected || revision(await inspect(path)) !== expected) throw changed()
    return bytes
  } finally {
    await handle.close()
  }
}

export function readBytes(doc: LibraryDocument, info: BigIntStats) {
  return boundedRead(doc.path, info, libraryByteLimit(doc.name))
}

export async function loadMetadata(directory: string) {
  try {
    await inspect(directory, true)
    const file = join(directory, 'catalog.json')
    return (await boundedRead(file, await inspect(file), maxMetadata)).toString('utf8')
  } catch (err) {
    if (missing(err)) return undefined
    throw Error('library-storage')
  }
}

// 先核对已有父目录，不能让递归 mkdir 沿着被替换的链接在外部资料中创建文件夹。
export async function ensureDirectory(path: string): Promise<void> {
  try { await inspect(path, true); return }
  catch (err) { if (!missing(err) || dirname(path) === path) throw err }
  await ensureDirectory(dirname(path))
  try { await mkdir(path, { mode: 0o700 }) }
  catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err }
  await inspect(path, true)
}

export async function saveMetadata(directory: string, before: string | undefined, raw: string) {
  if (Buffer.byteLength(raw) > maxMetadata) throw Error('library-limit')
  const tmp = join(directory, '.' + randomUUID() + '.tmp')
  let created = false
  try {
    await ensureDirectory(directory)
    const handle = await open(tmp, 'wx', 0o600)
    created = true
    try {
      await handle.writeFile(raw)
      await handle.sync()
    } finally { await handle.close() }
    if (await loadMetadata(directory) !== before) throw Error('library-storage')
    await rename(tmp, join(directory, 'catalog.json'))
    created = false
  } catch {
    throw Error('library-storage')
  } finally {
    if (created) await unlink(tmp).catch(() => {})
  }
}
