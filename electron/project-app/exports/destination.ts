import { constants, lstatSync, readlinkSync, realpathSync, type Stats } from 'node:fs'
import { open, unlink } from 'node:fs/promises'
import * as path from 'node:path'

const invalid = '请选择本机上已有的真实文件夹，不能使用链接、替身或受保护的资料目录。'
const occupied = '文件已存在，请另取文件名。原文件没有改动。'

function protectedPath(value: string) {
  const folded = value.normalize('NFKD').replace(/[\p{M}\p{Cf}\s]/gu, '').toLowerCase()
  return folded.includes('newagentos') || /(?:^|[\\/])newage~[0-9]+(?:[\\/]|$)/.test(folded)
}

type Extension = 'pdf' | 'md' | 'csv'

export function exportName(input: unknown, extension: Extension): string {
  if (typeof input !== 'string' || input.length > 2048) throw new Error('文章标题无效。')
  const suffix = extension === 'pdf' ? /\.pdf$/i : extension === 'csv' ? /\.csv$/i : /\.md$/i
  const clean = input.replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]/gu, '').trim().replace(suffix, '').replace(/^\.+|\.+$/g, '')
  const safe = !clean || protectedPath(clean) ? '文章' : Array.from(clean).slice(0, 60).join('')
  return safe + '.' + extension
}

type Destination = { filename: string; parent: Stats; extension: Extension }
const sameFile = (a: Stats, b: Stats | undefined) => b && a.dev === b.dev && a.ino === b.ino

/** Never inspect a forbidden path to decide that it is forbidden. Walk the
 * selected parent without following symlinks. Finder resolves aliases in
 * its native panel, so check the final canonical spelling as well. */
function parentOf(input: string, extension: Extension): Destination {
  if (!path.isAbsolute(input) || /^[/\\]{2}/.test(input) || /[\p{Cc}\p{Cf}]/u.test(input) ||
      input.split(/[\\/]/).some(part => part === '.' || part === '..') || protectedPath(input)) {
    throw new Error(invalid)
  }
  const name = path.basename(input)
  if (path.extname(name).toLowerCase() !== '.' + extension || /[<>:"/\\|?*]/.test(name) ||
      name.startsWith('.') || input.endsWith(path.sep)) {
    throw new Error('请选择有效的 .' + extension + ' 文件名。')
  }
  const directory = path.dirname(input)
  let cursor = path.parse(directory).root
  const parts = directory.slice(cursor.length).split(path.sep).filter(Boolean)
  for (const part of parts) {
    cursor = path.join(cursor, part)
    let entry = lstatSync(cursor)
    // macOS exposes these two system-owned aliases even in its native temp path.
    if (process.platform === 'darwin' && (cursor === '/var' || cursor === '/tmp') && entry.isSymbolicLink() &&
        path.resolve('/', readlinkSync(cursor)) === '/private' + cursor && lstatSync('/private').isDirectory()) {
      cursor = '/private' + cursor
      entry = lstatSync(cursor)
    }
    if (entry.isSymbolicLink() || !entry.isDirectory()) throw new Error(invalid)
  }
  const canonical = realpathSync.native(cursor)
  if (protectedPath(canonical)) throw new Error(invalid)
  const parent = lstatSync(canonical)
  if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error(invalid)
  return { filename: path.join(canonical, name), parent, extension }
}

export function selectDestination(input: string, extension: Extension) {
  const destination = parentOf(input, extension)
  if (lstatSync(destination.filename, { throwIfNoEntry: false })) throw new Error(occupied)
  return destination
}

export async function saveExport(target: Destination, bytes: Buffer, check: () => void) {
  if (target.extension === 'pdf' && (!Buffer.isBuffer(bytes) || bytes.subarray(0, 5).toString('ascii') !== '%PDF-')) {
    throw new Error('无法生成 PDF，请重试。')
  }
  const current = selectDestination(target.filename, target.extension)
  if (!sameFile(target.parent, current.parent) || target.filename !== current.filename) throw new Error(invalid)
  check()
  // Exclusive creation also covers another program claiming the name after
  // the dialog closes. Do not use rename, which can overwrite an existing file.
  const flags = constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW || 0)
  const handle = await open(target.filename, flags, 0o600).catch((error: NodeJS.ErrnoException) => {
    throw new Error(error.code === 'EEXIST' ? occupied : '无法新建文件，请检查目标目录。')
  })
  let owned: Stats | undefined
  try {
    owned = await handle.stat()
    if (!sameFile(target.parent, parentOf(target.filename, target.extension).parent) ||
        !sameFile(owned, lstatSync(target.filename))) throw new Error(invalid)
    check()
    await handle.writeFile(bytes)
  } catch (error) {
    // A failed export must not unlink a replacement chosen by a different process.
    try {
      if (owned && sameFile(target.parent, parentOf(target.filename, target.extension).parent) &&
          sameFile(owned, lstatSync(target.filename, { throwIfNoEntry: false }))) await unlink(target.filename)
    } catch { /* leave a detached directory untouched */ }
    throw error
  } finally { await handle.close() }
}
