import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { setImmediate as yieldIO, setTimeout as pause } from 'node:timers/promises'
import type { LibraryDocument } from '../../src/library-contract'
import { absolutePath, ensureDirectory, inspect } from './store-files'

type Load = (document: LibraryDocument) => Promise<{ pages: string[]; scanned?: boolean; truncated?: boolean }>
type Entry = {
  doc: LibraryDocument
  file: string
  state: 'queued' | 'loading' | 'ready' | 'failed'
  bits?: Buffer
}
const minBytes = 512
const maxBytes = 256 * 1024
const maxMemory = 48 * 1024 * 1024
const stop = /(?:请帮我|请问|帮我|一下|请你|给我|找出|查找|查阅|关于|有关|根据|告诉我|看看|哪些|如何|什么|怎么|可以|是否|有没有|还有|这个|这份|这些|请|的|了|吗|呢|和|与|在)|\b(?:a|an|and|the|of|is|in|or|to|what|how|which|where|can|would|please|find|about|me|my|for|are|do|you|on)\b/giu
const words = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[\p{L}\p{N}])+/gu
const cjk = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
const normalize = (value: string) => value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ')

// 完整短语优先，再用较短词召回。结果是可在原文中定位的词，不含索引的内部表示。
export function libraryTerms(query: string): string[] {
  const input = normalize(query.slice(0, 512))
  const terms = new Set<string>()
  const useful = input.replace(stop, ' ').match(words) ?? []
  if (!useful.length) return []
  if (input.length <= 80) terms.add(input)
  for (const word of useful) {
    if (word.length > 1 || input === word) terms.add(word.slice(0, 80))
  }
  for (const word of useful) {
    if (!cjk.test(word)) continue
    const chars = Array.from(word)
    for (let i = 1; i < chars.length && terms.size < 32; i++) terms.add(chars[i - 1] + chars[i])
  }
  return [...terms].slice(0, 32)
}

// 每份文档仅存无序 Bloom 位图，无正文、偏移或片段。1~3 字符滑窗支持中文短词及词内匹配。
// 位图只给候选，使用者在授权范围内重读并匹配原文，不能把命中当作引用证据。
function gram(bits: Buffer, a: number, b: number, c: number, write: boolean) {
  const key = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)
  const combined = Math.imul(key ^ (key >>> 16), 0x45d9f3b)
  const step = (Math.imul(combined ^ (combined >>> 16), 0x27d4eb2d) >>> 8) | 1
  const mask = (bits.length << 3) - 1
  let slot = combined ^ (combined >>> 16)
  for (let i = 0; i < 4; i++) {
    const pos = slot & mask
    const flag = 1 << (pos & 7)
    if (write) bits[pos >> 3] |= flag
    else if (!(bits[pos >> 3] & flag)) return false
    slot += step
  }
  return true
}

function possible(bits: Buffer, term: string) {
  if (term.length < 3) return gram(bits, term.charCodeAt(0), term.charCodeAt(1) || 0, 0, false)
  for (let i = 2; i < term.length; i++) {
    if (!gram(bits, term.charCodeAt(i - 2), term.charCodeAt(i - 1), term.charCodeAt(i), false)) return false
  }
  return true
}

async function signature(pages: string[], current: () => boolean) {
  const size = pages.reduce((sum, page) => sum + page.length, 0)
  const bits = Buffer.alloc(Math.min(maxBytes, 2 ** Math.ceil(Math.log2(Math.max(minBytes, size * 4)))))
  let budget = 0
  for (const page of pages) {
    const text = normalize(page)
    for (let i = 0; i < text.length; i++) {
      const a = text.charCodeAt(i)
      gram(bits, a, 0, 0, true)
      if (i > 0) gram(bits, text.charCodeAt(i - 1), a, 0, true)
      if (i > 1) gram(bits, text.charCodeAt(i - 2), text.charCodeAt(i - 1), a, true)
      if (++budget === 16384) {
        budget = 0
        await yieldIO()
        if (!current()) return
      }
    }
  }
  // 折叠稀疏位图的高位。查询仍取低位掩码，长文重复同一段落不会线性占用磁盘。
  let len = bits.length
  while (len > minBytes) {
    let populated = 0
    for (let i = 0; i < len; i++) if (bits[i] && ++populated > len * 0.4) break
    if (populated > len * 0.4) break
    len >>= 1
    for (let i = 0; i < len; i++) bits[i] |= bits[len + i]
  }
  return len === bits.length ? bits : Buffer.from(bits.subarray(0, len))
}

function digest(bytes: string | Buffer) {
  return createHash('sha256').update(bytes).digest()
}

function sameScope(a: LibraryDocument, b: LibraryDocument) {
  return a.revision === b.revision && a.path === b.path &&
    a.groupIds.length === b.groupIds.length && a.groupIds.every((id, i) => id === b.groupIds[i]) &&
    a.sourceIds.length === b.sourceIds.length && a.sourceIds.every((id, i) => id === b.sourceIds[i])
}

export class LibraryIndex {
  private readonly root: string
  private readonly load: Load
  private readonly changed: () => void
  private entries = new Map<string, Entry>()
  private readonly resident = new Set<Entry>()
  private bytes = 0
  private closed = false
  private running = 0
  private queue: Entry[] = []
  private initial = true
  private notice?: NodeJS.Timeout

  constructor(directory: string, load: Load, changed: () => void) {
    this.root = join(absolutePath(directory), 'index-v1')
    this.load = load
    this.changed = changed
  }

  sync(documents: LibraryDocument[], retryFailed = false) {
    if (this.closed) return
    const next = new Map<string, Entry>()
    for (const doc of documents) {
      const previous = this.entries.get(doc.id)
      // 授权范围变化时换掉条目身份，进行中的查询无法再把它作为原范围返回。
      const reuse = previous && !(retryFailed && previous.state === 'failed') && sameScope(previous.doc, doc)
      const entry: Entry = reuse ? previous : {
        doc, state: 'queued', file: digest(JSON.stringify([doc.id, doc.revision])).toString('hex') + '.bits',
      }
      next.set(doc.id, entry)
    }
    const old = this.entries
    this.entries = next
    for (const [id, entry] of old) {
      if (entry === next.get(id)) continue
      this.evict(entry)
      if (entry.file !== next.get(id)?.file) void this.remove(entry.file)
    }
    if (this.initial) {
      this.initial = false
      void this.sweep()
    }
    this.queue = [...next.values()].filter(e => e.state === 'queued').reverse()
    this.start()
  }

  progress() {
    let done = 0, failed = 0
    for (const entry of this.entries.values()) {
      if (entry.state === 'failed') failed++
      if (entry.state === 'ready' || entry.state === 'failed') done++
    }
    return { done, total: this.entries.size, failed }
  }

  async rank(documents: LibraryDocument[], query: string, limit: number): Promise<string[]> {
    const terms = libraryTerms(query)
    if (!terms.length || !(limit > 0) || this.closed) return []
    const selected = documents.flatMap(doc => {
      const entry = this.entries.get(doc.id)
      return entry && sameScope(entry.doc, doc) ? [entry] : []
    })
    const deadline = Date.now() + 850
    while (!this.closed && Date.now() < deadline &&
      selected.some(e => this.current(e) && (e.state === 'queued' || e.state === 'loading'))) await pause(25)
    const frequencies = terms.map(() => 0)
    const matches = new Map<Entry, Uint8Array>()
    for (let i = 0; !this.closed && i < selected.length; i += 32) {
      await Promise.all(selected.slice(i, i + 32).map(async entry => {
        if (!this.current(entry)) return
        const name = normalize(entry.doc.name)
        const bits = entry.bits ?? (entry.state === 'ready' ? await this.read(entry) : undefined)
        const hits = new Uint8Array(terms.length)
        for (let n = 0; n < terms.length; n++) {
          if (name.includes(terms[n])) hits[n] += 3
          if (bits && possible(bits, terms[n])) hits[n]++
          if (hits[n]) frequencies[n]++
        }
        if (hits.some(Boolean)) matches.set(entry, hits)
      }))
      if (i % 256 === 224) await yieldIO()
    }
    // 词频仅在本次获准的文档集合里计算，避免大量同名标题淹没稀有主题词。
    const weights = terms.map((term, n) =>
      Math.min(12, term.length) * (1 + Math.log((selected.length + 1) / (frequencies[n] + 1))))
    const scores = new Map<Entry, number>()
    for (const [entry, hits] of matches) scores.set(entry, hits.reduce((n, hit, j) => n + hit * weights[j], 0))
    return selected.filter(e => scores.has(e) && this.current(e))
      .sort((a, b) => scores.get(b)! - scores.get(a)!).slice(0, limit).map(e => e.doc.id)
  }

  close() {
    this.closed = true
    clearTimeout(this.notice)
    this.entries.clear()
    this.queue = []
    this.resident.clear()
    this.bytes = 0
  }

  private current(e: Entry) {
    return !this.closed && this.entries.get(e.doc.id) === e
  }

  private start() {
    while (!this.closed && this.running < 2 && this.queue.length) {
      const entry = this.queue.pop()!
      this.running++
      entry.state = 'loading'
      void this.build(entry).catch(() => { entry.state = 'failed' }).finally(() => {
        this.running--
        if (this.current(entry) && !this.notice) {
          this.notice = setTimeout(() => {
            this.notice = undefined
            if (!this.closed) this.changed()
          }, 150)
        }
        this.start()
      })
    }
  }

  private async build(entry: Entry) {
    let bits = await this.read(entry)
    if (!this.current(entry)) return
    if (!bits) {
      const result = await this.load(entry.doc)
      if (!this.current(entry)) return
      if (result.scanned) throw Error('library-scanned')
      bits = await signature(result.pages, () => this.current(entry))
      if (!bits || !this.current(entry)) return
      await this.write(entry, bits)
    }
    if (!this.current(entry)) return
    entry.bits = bits
    entry.state = 'ready'
    this.resident.add(entry)
    this.bytes += bits.length
    while (this.bytes > maxMemory) this.evict(this.resident.values().next().value!)
  }

  private evict(entry: Entry) {
    if (entry.bits && this.resident.delete(entry)) this.bytes -= entry.bits.length
    entry.bits = undefined
  }

  private async read(entry: Entry) {
    try {
      const path = join(this.root, entry.file)
      await inspect(path)
      const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
      try {
        const stat = await file.stat()
        const size = stat.size - 32
        if (!stat.isFile() || size < minBytes || size > maxBytes || (size & (size - 1))) return
        const data = Buffer.alloc(stat.size)
        if ((await file.read(data)).bytesRead !== data.length) return
        const bits = data.subarray(32)
        if (digest(bits).equals(data.subarray(0, 32))) return bits
      } finally {
        await file.close()
      }
    } catch { /* 缓存缺失时从校验过的资料源重建。 */ }
  }

  private async write(entry: Entry, bits: Buffer) {
    // 与资料链接沿用同一目录校验，拒绝被替换成符号链接的缓存位置。
    const tmp = join(this.root, randomUUID() + '.part')
    let created = false
    try {
      await ensureDirectory(this.root)
      await writeFile(tmp, Buffer.concat([digest(bits), bits]), { mode: 0o600, flag: 'wx' })
      created = true
      await inspect(tmp)
      if (this.current(entry)) {
        await rename(tmp, join(this.root, entry.file))
        created = false
      }
    } catch { /* 只读或已满的缓存目录不阻塞内存搜索。 */ }
    finally {
      if (created) await this.remove(basename(tmp))
    }
  }

  private async remove(file: string) {
    const path = join(this.root, file)
    await inspect(path).then(() => unlink(path)).catch(() => {})
  }

  private async sweep() {
    const files = await inspect(this.root, true).then(() => readdir(this.root)).catch(() => [])
    const snapshot = this.entries
    const keep = new Set([...snapshot.values()].map(e => e.file))
    for (const file of files) {
      if (this.closed || this.entries !== snapshot) return
      if (/^[0-9a-f]{64}\.bits$/.test(file) && !keep.has(file)) await this.remove(file)
    }
  }
}
