// Adapted from IntelligentOS-APP/writing/main/library.ts (MIT, see LICENSE).
import { createHash, randomUUID } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Entry, Kind } from './types'

export const key = (text: string) => createHash('sha256').update(text).digest('hex')
export const fileID = (kind: Kind, file: string) => key(kind + '\0' + file)
export const skipped = (name: string) => name.startsWith('.') || /^(?:node_modules|dist|vendor)$/i.test(name)
export const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
export const readOnlyPath = (file: string) =>
  file.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '').includes('newagentos') ||
  /(?:^|[\\/])newage~\d+(?:$|[\\/])/i.test(file)
export const sourceReadOnly = '这份资料只供阅读，请将修改另存到「我的草稿」。'
export const changed = '文件位置已变化、存在链接或已失联，请刷新资料库。'
export const conflict = '磁盘上的文章已更改。当前修改仍保留，请另存副本，或重新读取原文。'

export function inside(root: string, file: string) {
  const rel = path.relative(root, file)
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)
}

export function absolute(value: string) {
  if (!path.isAbsolute(value) || value.includes('\0') || value.split(/[\\/]/).includes('..')) throw new Error(changed)
  const file = path.resolve(value)
  // Darwin exposes /tmp and /var via these system aliases. Do not promote other links to roots.
  return process.platform === 'darwin' ? file.replace(/^\/(tmp|var)(?=\/|$)/, '/private/$1') : file
}

export function localPath(entry: Entry, source: string) {
  if (typeof source !== 'string' || !source || source.length > 8192) throw new Error('本地链接无效。')
  const decoded = decodeURIComponent(source.split(/[?#]/, 1)[0])
  if (!decoded || /[\\:\x00-\x1f]/.test(decoded) || path.isAbsolute(decoded)) throw new Error('无法打开此本地链接。')
  const target = path.resolve(path.dirname(entry.file), decoded)
  if (!inside(entry.root, target) || path.relative(entry.root, target).split(path.sep).some(skipped)) {
    throw new Error('链接超出当前资料目录。')
  }
  return target
}

export async function checked(file: string, directory = false) {
  const info = await fs.lstat(file)
  if (!(directory ? info.isDirectory() : info.isFile() && info.nlink === 1) ||
      (await fs.realpath(file)).normalize('NFC') !== file.normalize('NFC')) throw new Error(changed)
  return info
}

export async function maybeChecked(file: string, directory = false) {
  try { return await checked(file, directory) } catch (error) {
    if (!missing(error)) throw error
    return undefined
  }
}

export async function readBytes(file: string, limit: number, range?: { offset: number; length: number; version: string }) {
  const info = await checked(file)
  if (!range && info.size > limit) throw new Error('资料超过可读取的大小限制。')
  if (range && (range.version !== version(info) || range.offset > info.size)) throw new Error('音频文件已变化，请重新打开。')
  const start = range?.offset ?? 0
  const length = Math.min(range?.length ?? info.size, info.size - start)
  // Keep the same handle for the size check and bounded read. Refuse aliases and swapped files.
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  try {
    const before = version(info)
    if (before !== version(await handle.stat())) throw new Error(changed)
    const bytes = Buffer.alloc(length)
    let read = 0
    while (read < bytes.length) {
      const { bytesRead } = await handle.read(bytes, read, bytes.length - read, start + read)
      if (!bytesRead) throw new Error(changed)
      read += bytesRead
    }
    if (version(await checked(file)) !== before) throw new Error(changed)
    return bytes
  } finally { await handle.close() }
}

export const version = (info: Stats) => [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(':')
export const assertWritable = (file: string) => {
  if (readOnlyPath(file)) throw new Error(sourceReadOnly)
}

// Create one verified component at a time. A missing virtual mount must never recreate an offline project.
export async function ensureDirectory(file: string, check: () => void, parents = false) {
  assertWritable(file)
  if (await maybeChecked(file, true)) return
  const parent = path.dirname(file)
  if (parents && parent !== file) await ensureDirectory(parent, check, true)
  await checked(parent, true)
  check()
  try { await fs.mkdir(file, { mode: 0o700 }) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  await checked(file, true)
}

type Created = { path: string; dev: number; ino: number }
export async function discard(file: Created) {
  try {
    assertWritable(file.path)
    const info = await checked(file.path)
    if (file.dev === info.dev && file.ino === info.ino) await fs.unlink(file.path)
  } catch { /* 只清理本次操作创建且身份未变的临时文件。 */ }
}

export async function exclusive(file: string, bytes: Buffer | string, check: () => void, mode = 0o600) {
  assertWritable(file)
  await checked(path.dirname(file), true)
  check()
  const handle = await fs.open(file, 'wx', mode)
  let made: Created | undefined
  try {
    const { dev, ino } = await handle.stat()
    made = { path: file, dev, ino }
    if ((await checked(file)).ino !== ino) throw new Error(changed)
    check()
    await handle.writeFile(bytes)
    await handle.sync()
    return made
  } catch (error) {
    if (made) await discard(made)
    throw error
  } finally { await handle.close() }
}

export async function replace(file: string, body: string, check: () => void, previous?: Stats, verify?: () => Promise<void>) {
  assertWritable(file)
  const tmp = path.join(path.dirname(file), '.writing-' + randomUUID() + '.tmp')
  const made = await exclusive(tmp, body, check, previous ? previous.mode & 0o777 : 0o600)
  try {
    if (verify) await verify()
    const current = await maybeChecked(file)
    if (previous && (!current || version(previous) !== version(current))) throw new Error(conflict)
    await checked(path.dirname(file), true)
    check()
    await fs.rename(tmp, file)
  } catch (error) {
    await discard(made)
    throw error
  }
}
