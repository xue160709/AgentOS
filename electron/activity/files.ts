import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { open, readdir, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { StringDecoder } from 'node:string_decoder'
import { Decompress } from 'fzstd'
import type { Fields } from '../agent-backends/timeline'

export const validId = (id: string) => /^[a-zA-Z0-9_-]{1,128}$/.test(id)
export const inside = (root: string, file: string) => {
  const name = relative(root, file)
  return Boolean(name && name !== '..' && !name.startsWith('..' + sep) && !isAbsolute(name))
}

// 只接受工具自己目录下的普通文件，不解析记录正文内的任意链接。
export async function safePath(root: string, file: string) {
  if (!inside(root, file) || (await realpath(file)) !== file) throw new Error('unsafe activity source')
  return file
}
export async function children(root: string, dir: string, folders: boolean) {
  if (dir !== root) await safePath(root, dir)
  return (await readdir(dir, { withFileTypes: true }))
    .filter((d) => (folders ? d.isDirectory() : d.isFile()))
    .map((d) => d.name)
}
export async function fileStamp(root: string, name: string) {
  const info = await stat(await safePath(root, name))
  if (!info.isFile()) throw new Error('invalid file')
  return {
    time: Math.floor(info.mtimeMs),
    size: info.size,
    stamp: [info.size, info.mtimeMs, info.ctimeMs, info.ino].join(':'),
  }
}

async function databasePath(root: string, pattern: RegExp) {
  const name = (await children(root, root, false))
    .filter((n) => pattern.test(n))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0]
  if (!name) throw new Error('no local index')
  return safePath(root, join(root, name))
}

// WAL 中可能已有新会话，主库文件尚未变化。读取失败时让调用方走正常发现流程。
export async function databaseStamp(root: string, pattern: RegExp) {
  const file = await databasePath(root, pattern)
  const wal = await fileStamp(root, file + '-wal').catch((error) => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  return [file, (await fileStamp(root, file)).stamp, wal?.stamp].join('|')
}

export async function database(root: string, pattern: RegExp) {
  const file = await databasePath(root, pattern)
  return async <T>(sql: string): Promise<T[]> => {
    // SQL 模板只在主进程端定义。无 WAL 时可读取没有共享内存写权限的只读数据库。
    const command = process.platform === 'darwin' ? '/usr/bin/sqlite3' : 'sqlite3'
    const run = async (source: string) => {
      const { stdout } = await promisify(execFile)(
        command,
        ['-init', process.platform === 'win32' ? 'NUL' : '/dev/null', '-batch', '-readonly', '-json', source, sql],
        { timeout: 20_000, maxBuffer: 96 * 1024 * 1024, windowsHide: true },
      )
      return JSON.parse(stdout || '[]') as T[]
    }
    try {
      return await run(file)
    } catch (err) {
      if (
        await stat(file + '-wal').then(
          (s) => s.size > 0,
          () => false,
        )
      )
        throw err
      return run(pathToFileURL(file).href + '?immutable=1')
    }
  }
}

// 流式读取，损坏或超长的单行不能导致整份会话消失。详情和索引都只读。
export async function scanLines(
  root: string,
  file: string,
  visit: (value: Fields) => void,
  headOnly = false,
  accept?: (line: string) => boolean,
  done?: () => boolean,
) {
  const handle = await open(await safePath(root, file), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  let pending: string[] = [],
    length = 0,
    skipped = false,
    partial = false,
    bytes = 0
  const decoder = new StringDecoder('utf8')
  const parse = (line: string) => {
    if (!line || done?.() || (accept && !accept(line))) return
    try {
      const value: unknown = JSON.parse(line)
      if (value && typeof value === 'object' && !Array.isArray(value)) visit(value as Fields)
    } catch {
      partial = true
    }
  }
  const take = (chunk: Uint8Array) => {
    bytes += chunk.byteLength
    if (bytes > 512 * 1024 * 1024) throw new Error('session too large')
    // 工具快照和附件可能超过一个块。只在换行处拼接一次，避免反复复制整行。
    const decoded = decoder.write(chunk)
    let start = 0
    while (start < decoded.length) {
      const end = decoded.indexOf('\n', start)
      const part = decoded.slice(start, end < 0 ? undefined : end)
      length += part.length
      if (length > 16 * 1024 * 1024) {
        skipped = partial = true
        pending = []
      }
      if (end < 0) {
        if (!skipped) pending.push(part)
        break
      }
      if (!skipped) parse(pending.length ? pending.join('') + part : part)
      pending = []
      length = 0
      skipped = false
      start = end + 1
    }
  }
  try {
    if (!(await handle.stat()).isFile()) throw new Error('not a file')
    const compressed = /\.zstd?$/.test(file) ? new Decompress(take) : undefined
    const buf = Buffer.allocUnsafe(headOnly || done ? 16 * 1024 : 128 * 1024)
    while (true) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, null)
      if (compressed) compressed.push(Uint8Array.from(buf.subarray(0, bytesRead)), !bytesRead)
      else if (bytesRead) take(buf.subarray(0, bytesRead))
      if (!bytesRead) {
        if (!skipped) parse(pending.join('') + decoder.end())
        break
      }
      if (done?.() || (headOnly && bytes >= 64 * 1024)) break
    }
  } finally {
    await handle.close()
  }
  return partial
}
