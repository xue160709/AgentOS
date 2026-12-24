// Adapted from IntelligentOS-APP/writing/main/library.ts (MIT, see LICENSE).
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Catalog } from './catalog'
import {
  absolute, assertWritable, changed, checked, conflict, discard, ensureDirectory, exclusive, fileID, inside, key, localPath, maybeChecked, missing, readBytes,
  readOnlyPath, replace, sourceReadOnly, version,
} from './files'
import {
  articleExt, articleName, audioTypes, checkText, imageLimit, imageTypes, MB, textLimit,
  type Article, type Attachment, type CreateInput, type Document, type DocumentRef, type Entry,
  type LibraryFile, type LibraryNode, type Options, type SaveCopyInput, type SaveInput,
} from './types'

const block = 512 * 1024
type Image = { name: string; bytes: Buffer }
type Created = Awaited<ReturnType<typeof exclusive>>
export function first(nodes: LibraryNode[]): string | undefined {
  for (const node of nodes) {
    if (node.kind !== 'directory') return node.id
    if (node.count) return first(node.children)
  }
}

function pasted(images: Attachment[], text: string) {
  if (!Array.isArray(images) || images.length > 32) throw new Error('请分批粘贴图片，每次最多保存 32 张。')
  const result: Image[] = []
  let size = 0
  for (const image of images) {
    if (!image || typeof image.name !== 'string' || !/^image-[a-f0-9-]{36}\.(png|jpg|gif|webp)$/i.test(image.name)) {
      throw new Error('粘贴的图片名称无效。')
    }
    if (!text.includes('attachments/' + image.name)) continue
    const prefix = 'data:' + imageTypes[path.extname(image.name).toLowerCase()] + ';base64,'
    if (typeof image.data !== 'string' || !image.data.startsWith(prefix) || image.data.length > imageLimit * 1.34) {
      throw new Error('无法保存图片，请检查文件格式和大小。')
    }
    const content = image.data.slice(prefix.length)
    const bytes = Buffer.from(content, 'base64')
    if (!bytes.length || bytes.length > imageLimit || bytes.toString('base64') !== content) throw new Error('粘贴的图片为空、格式无效或超过 24 MB。')
    if ((size += bytes.length) > 64 * MB) throw new Error('图片合计超过 64 MB，请分批保存。')
    result.push({ name: image.name, bytes })
  }
  return result
}

async function saveImages(file: string, images: Image[], created: Created[], check: () => void) {
  if (!images.length) return
  const attachments = path.join(path.dirname(file), 'attachments')
  await ensureDirectory(attachments, check)
  for (const image of images) created.push(await exclusive(path.join(attachments, image.name), image.bytes, check))
}

function localImages(text: string) {
  const urls = new Map<string, number[]>()
  const re = /!\[[^\]\n]*\]\(\s*(?:<([^>\n]*)>|([^\s)]+))|<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']|^\[[^\]\n]+\]:\s*<?([^>\s]+)/gim
  for (const match of text.matchAll(re)) {
    const url = match[1] || match[2] || match[3] || match[4]
    if (!url || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(url)) continue
    if (!imageTypes[path.extname(url.split(/[?#]/, 1)[0]).toLowerCase()]) continue
    const positions = urls.get(url) ?? []
    positions.push((match.index ?? 0) + match[0].lastIndexOf(url))
    urls.set(url, positions)
    if (urls.size > 128) throw new Error('文章图片过多，请分篇另存。')
  }
  return urls
}

export class Documents {
  private grant?: DocumentRef
  private audioVersion = new Map<string, string>()
  constructor(private options: Options, private catalog: Catalog) {}

  reset() {
    this.grant = undefined
    this.audioVersion.clear()
  }

  private async article(id: string): Promise<Article> {
    const entry = this.catalog.entry(id, 'article')
    const bytes = await readBytes(entry.file, textLimit)
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    checkText(text)
    const [project] = this.options.folders
    const canIllustrate = !entry.readonly && !entry.managed && /\.md$/i.test(entry.file) &&
      this.options.folders.length === 1 && project.primary && inside(absolute(project.path), entry.file)
    return { id, revision: key(text), text, canIllustrate, readonly: entry.readonly }
  }

  async read(id: string): Promise<Document> {
    const entry = this.catalog.entry(id)
    if (id !== this.grant?.id) this.grant = undefined
    if (entry.kind === 'article') return this.article(id)
    const stat = await checked(entry.file)
    this.audioVersion.set(id, version(stat))
    return { id, audio: 'writing-blob:' + id, size: stat.size, mime: audioTypes[path.extname(entry.file).toLowerCase()] }
  }

  async audio(id: string, offset: number, length = block) {
    const entry = this.catalog.entry(id, 'podcast')
    const expected = this.audioVersion.get(id)
    if (!expected) throw new Error('请先选择播客。')
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 1 || length > block) {
      throw new Error('请选择不超过 512 KB 的有效音频区间。')
    }
    const { size } = await checked(entry.file)
    const bytes = await readBytes(entry.file, block, { offset, length, version: expected })
    return { offset, base64: bytes.toString('base64'), mime: audioTypes[path.extname(entry.file).toLowerCase()], size }
  }

  async link(id: string, source: string) {
    const entry = this.catalog.entry(id, 'article')
    await checked(entry.file)
    const target = localPath(entry, source)
    const targetId = fileID('article', target)
    await checked(this.catalog.entry(targetId, 'article').file)
    return targetId
  }

  private async imageFile(id: string, source: string) {
    const entry = this.catalog.entry(id, 'article')
    await checked(entry.file)
    const file = localPath(entry, source)
    this.catalog.checkAttachment(entry, file)
    const mime = imageTypes[path.extname(file).toLowerCase()]
    if (!mime) throw new Error('不支持此图片格式。')
    return { bytes: await readBytes(file, imageLimit), mime, file }
  }

  async image(id: string, source: string) {
    const { bytes, mime } = await this.imageFile(id, source)
    return 'data:' + mime + ';base64,' + bytes.toString('base64')
  }

  async current(ref: DocumentRef) {
    const entry = this.catalog.entry(ref.id, 'article')
    // 外发与配图先检查来源权限。只读原稿不会在这条调用路径上被读取。
    if (entry.readonly || readOnlyPath(entry.file)) return { path: entry.file, text: '', readonly: true }
    const doc = await this.article(ref.id)
    if (doc.revision !== ref.revision) throw new Error(conflict)
    return { path: entry.file, text: doc.text, readonly: doc.readonly }
  }

  // The publisher gets only actual inline images in the exact editable revision, never an arbitrary path.
  async publicationImage(ref: DocumentRef, source: string) {
    const doc = await this.current(ref)
    if (doc.readonly || !localImages(doc.text).has(source) || readOnlyPath(localPath(this.catalog.entry(ref.id, 'article'), source))) {
      throw new Error('只能使用当前可编辑文稿内的本地图片。')
    }
    const { bytes, file } = await this.imageFile(ref.id, source)
    return { bytes, file }
  }

  private async authorize(entry: Entry, file: string, ref?: DocumentRef, copiedImages?: number) {
    if (entry.readonly) throw new Error(sourceReadOnly)
    assertWritable(file)
    this.options.check()
    if (entry.managed || (ref && this.grant?.id === ref.id && this.grant.revision === ref.revision)) return
    const title = ref ? '保存到所选文稿？' : copiedImages === undefined ? '在所选资料目录中新建文章？' : '将副本另存到所选写作目录？'
    const detail = copiedImages ? '\n将同时复制 ' + copiedImages + ' 张图片到旁边的 attachments 文件夹。' : ''
    const allowed = await this.options.confirm(title,
      file + detail + '\n\n允许后，本次编辑期间可连续保存这篇文稿和粘贴的配图。切换文稿后需要重新确认。')
    this.options.check()
    if (!allowed) throw new Error('未获保存许可，已保留编辑内容。')
  }

  private async createArticle(input: CreateInput, images: Image[], copying = false) {
    const entry = this.catalog.entry(input.directory, 'article', true)
    const title = articleName(input.name)
    const name = title + '.md'
    const text = input.text ?? '# ' + title + '\n\n'
    checkText(text)
    const file = path.join(entry.file, name)
    const before = await maybeChecked(entry.file, true)
    if (!before && !entry.virtual) throw new Error(changed)
    const parent = !before && !entry.managed ? await checked(path.dirname(entry.file), true) : undefined
    await this.authorize(entry, file, undefined, copying ? images.length : undefined)
    if (parent) {
      // 新建 drafts/ 时仍需锁定所选的项目根，不接受确认期间被替换的父目录或突然出现的目标。
      const now = await checked(path.dirname(entry.file), true)
      if (parent.dev !== now.dev || parent.ino !== now.ino || await maybeChecked(entry.file, true)) throw new Error(changed)
    }
    if (!before) await ensureDirectory(entry.file, this.options.check, entry.managed)
    const now = await checked(entry.file, true)
    if (before && (before.ino !== now.ino || before.dev !== now.dev)) throw new Error(changed)
    const created: Created[] = []
    try {
      await saveImages(file, images, created, this.options.check)
      created.push(await exclusive(file, text, this.options.check))
    } catch (error) {
      await Promise.all(created.map(discard))
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('此文件夹已有同名文章或图片，请修改名称。')
      throw error
    }
    const id = this.catalog.register({ ...entry, file, directory: false, virtual: false })
    const leaf: LibraryFile = { id, name, parent: input.directory, kind: 'article', modified: Date.now() }
    const article = await this.article(id)
    this.grant = { id, revision: article.revision }
    return { file: leaf, article }
  }

  create(input: CreateInput) { return this.createArticle(input, []) }

  async save(input: SaveInput) {
    checkText(input.text)
    const entry = this.catalog.entry(input.id, 'article')
    if (entry.readonly) throw new Error(sourceReadOnly)
    const doc = await this.current(input)
    const images = pasted(input.images, input.text)
    if (doc.text === input.text && !images.length) return this.article(input.id)
    await this.authorize(entry, entry.file, input)
    // The user may have changed the file in another editor while the permission sheet was open.
    const info = await checked(entry.file)
    await this.current(input)
    const created: Created[] = []
    try {
      await saveImages(entry.file, images, created, this.options.check)
      await replace(entry.file, input.text, this.options.check, info, async () => { await this.current(input) })
    } catch (error) {
      await Promise.all(created.map(discard))
      throw error
    }
    const saved = await this.article(input.id)
    this.grant = { id: input.id, revision: saved.revision }
    return saved
  }

  async saveCopy(input: SaveCopyInput) {
    const source = this.catalog.entry(input.id, 'article')
    // 只接收资料库当前签发的目录编号。显式传入无效或已撤销的目录时不能静默改存到别处。
    const directory = input.directory === undefined ? fileID('article', this.catalog.storage.copies) : input.directory
    const target = this.catalog.entry(directory, 'article', true)
    if (target.readonly) throw new Error(sourceReadOnly)
    assertWritable(target.file)
    if (!target.virtual) await checked(target.file, true)
    checkText(input.text)
    let text = input.text
    const images = pasted(input.images, text)
    // Copy relative images alongside the new document. The original and its attachments remain untouched.
    const fresh = new Set(images.map(image => 'attachments/' + image.name))
    const edits: { start: number; end: number; replacement: string }[] = []
    let unavailable = 0
    let total = images.reduce((n, item) => n + item.bytes.length, 0)
    for (const [url, positions] of localImages(text)) {
      if (fresh.has(url)) continue
      this.options.check()
      const image = await this.imageFile(input.id, url).catch(error => {
        if (!missing(error)) throw error
        return null
      })
      if (!image) { unavailable++; continue }
      const { bytes, file } = image
      if ((total += bytes.length) > 128 * MB) throw new Error('文章图片合计超过 128 MB，请分篇另存。')
      const name = 'image-' + randomUUID() + path.extname(file).toLowerCase()
      for (const start of positions) edits.push({ start, end: start + url.length, replacement: 'attachments/' + name })
      images.push({ name, bytes })
    }
    // Only rewrite image destinations. Preserve prose containing the same filename.
    let cursor = 0
    const parts: string[] = []
    for (const edit of edits.sort((a,b) => a.start - b.start)) {
      parts.push(text.slice(cursor, edit.start), edit.replacement)
      cursor = edit.end
    }
    text = parts.join('') + text.slice(cursor)
    let name = input.name?.trim()
    if (!name) {
      const raw = path.basename(source.file).normalize('NFKC').replace(articleExt, '')
      const base = readOnlyPath(raw) ? '资料' : raw
      const title = articleName(Array.from(base).slice(0,56).join('') + ' 副本')
      name = title
      for (let i = 2; await maybeChecked(path.join(target.file, name + '.md')); ++i) {
        this.options.check()
        if (i > 1000) throw new Error('已有过多同名副本，请指定新名称。')
        name = title + ' ' + i
      }
    }
    const result = await this.createArticle({ directory, name, text }, images, true)
    const library = await this.catalog.scan()
    if (unavailable) library.warnings.push('已保留文稿，' + unavailable + ' 张缺失的图片仍使用原链接。')
    return { ...result, library }
  }
}
