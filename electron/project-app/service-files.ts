import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, readdir, realpath, unlink, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import type { AppUpdate } from '../../src/project-app/extensions'

const maxChunk = 256 * 1024
const maxBytes = 128 * 1024 * 1024
const lifetime = 24 * 60 * 60 * 1000
const fileName = /^(\d{13})-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

// 不把路径交给应用。每个应用版本在自己的缓存内存放结果，读取时重新校验授权。
export class ServiceFiles {
  private nextCleanup = 0
  constructor(private directory: string, private check: () => void) {}

  async prepare() {
    this.check()
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    if (await realpath(this.directory) !== this.directory) throw new Error('任务结果目录无效')
    if (Date.now() < this.nextCleanup) return
    this.nextCleanup = Date.now() + 60_000
    for (const name of await readdir(this.directory)) {
      const match = fileName.exec(name)
      if (match && Number(match[1]) <= Date.now()) await unlink(join(this.directory, name)).catch(() => {})
    }
  }

  // 小文本直接返回。二进制或大结果边读边写，避免阻塞 IPC 或把整个文件留在内存。
  async collect(source: AsyncIterable<Uint8Array>, signal: AbortSignal): Promise<AppUpdate> {
    const expiresAt = Date.now() + lifetime
    const fileId = expiresAt + '-' + randomUUID()
    const target = join(this.directory, fileId)
    const buffers: Buffer[] = []
    let out: FileHandle | undefined
    let size = 0
    const spill = async () => {
      await this.prepare()
      this.check()
      signal.throwIfAborted()
      out = await open(target, 'wx', 0o600)
      await out.writeFile(Buffer.concat(buffers))
      buffers.length = 0
    }
    try {
      for await (const part of source) {
        signal.throwIfAborted()
        size += part.byteLength
        if (size > maxBytes) throw new Error('服务结果超过 128 MiB，请分批处理')
        if (!out && size > maxChunk) await spill()
        if (out) await out.writeFile(part)
        else buffers.push(Buffer.from(part))
      }
      signal.throwIfAborted()
      this.check()
      if (!out) {
        const bytes = Buffer.concat(buffers)
        const text = bytes.toString('utf8')
        if (!text.includes('\0') && bytes.equals(Buffer.from(text))) {
          try { return { result: JSON.parse(text) } }
          catch { return { text } }
        }
        await spill()
      }
      await out?.close()
      signal.throwIfAborted()
      this.check()
      return { result: { fileId, size, expiresAt }, text: '结果已生成，可在 24 小时内分块读取。' }
    } catch (error) {
      if (out) {
        await out.close().catch(() => {})
        await unlink(target).catch(() => {})
      }
      throw error
    }
  }

  async read(fileId: string, offset = 0, length = 64 * 1024) {
    this.check()
    const match = typeof fileId === 'string' && fileName.exec(fileId)
    if (!match || Number(match[1]) <= Date.now()) throw new Error('任务结果文件无效或已过期')
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1 || length > maxChunk) {
      throw new Error('请指定有效的文件位置和最多 256 KiB 的读取长度')
    }
    await this.prepare()
    this.check()
    const file = join(this.directory, fileId)
    let handle: FileHandle | undefined
    try {
      if (await realpath(file) !== file) throw new Error()
      handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
      const stat = await handle.stat()
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes || offset > stat.size) throw new Error()
      const buf = Buffer.alloc(Math.min(stat.size - offset, length))
      const { bytesRead } = await handle.read(buf, 0, buf.length, offset)
      this.check()
      if (Number(match[1]) <= Date.now()) throw new Error()
      return { size: stat.size, base64: buf.subarray(0, bytesRead).toString('base64') }
    } catch { throw new Error('任务结果文件不可用或已过期') }
    finally { await handle?.close() }
  }
}
