import { readingFolders } from './writing-sources'
// Adapted from IntelligentOS-APP/writing/main/{library,config}.ts (MIT, see LICENSE).
import fs from 'node:fs/promises'
import path from 'node:path'
import { absolute, checked, fileID, inside, maybeChecked, readOnlyPath, skipped } from './files'
import { Storage } from './storage'
import { articleExt, audioTypes, type Kind, type Options, type Directory, type Entry, type Library, type LibraryFile, type LibraryNode } from './types'

type Source = { path: string; name: string; kind: Kind; managed?: boolean; optional?: boolean; writable?: boolean }
const newest = (a: LibraryNode, b: LibraryNode) => b.modified - a.modified || a.name.localeCompare(b.name)
const isAudio = (file: string) => !!audioTypes[path.extname(file).toLowerCase()]
const safeRelative = (relative: string) => !path.isAbsolute(relative) && (!relative ||
  !relative.split(/[\\/]/).some(part => !part || skipped(part) || /[:\0]/.test(part)))
const isDraftFolder = (dir: string) => /^drafts$/i.test(path.basename(dir))
const isPodcastFolder = (dir: string) => /^(?:podcasts?|boardcasts?|播客)$/i.test(path.basename(dir))

export class Catalog {
  private entries = new Map<string, Entry>()
  private mounts: Library['mounts'] = []
  private hidden = new Set<string>()
  private readonly roots
  private ready = false
  constructor(private options: Options, readonly storage: Storage) {
    this.roots = options.folders.map(folder => ({ ...folder, path: absolute(folder.path) }))
      .sort((a,b) => Number(b.primary) - Number(a.primary))
  }

  private async sources() {
    const prefs = await this.storage.preferences()
    const all = new Map<string, Source>()
    const add = (source: Source) => {
      const id = fileID(source.kind, source.path)
      if (!prefs.removed.includes(id) || source.managed) all.set(id, source)
    }
    // Scope discovery to the bound folders. An empty project gets a virtual drafts/ folder.
    for (const folder of this.roots) {
      this.options.check()
      try {
        await checked(folder.path, true)
        const children = await fs.readdir(folder.path, { withFileTypes: true })
        const reading = readingFolders(folder.path, children)
        if (reading) {
          for (const source of reading) add(source)
          continue
        }
        const existing = children.filter(item => item.isFile() && !skipped(item.name))
        const direct = existing.some(item => articleExt.test(item.name))
        const drafts = children.find(item => item.isDirectory() && isDraftFolder(item.name))
        if (direct || isDraftFolder(folder.path)) {
          add({ name: folder.name, kind: 'article', path: folder.path, writable: isDraftFolder(folder.path) })
          // 顶层原稿保持只读，仍为独立写作项目提供一个需用户确认才会创建的副本目录。
          if (!isDraftFolder(folder.path) && !readOnlyPath(folder.path)) {
            add({ name: folder.name + ' · 草稿', kind: 'article', path: path.join(folder.path, drafts?.name ?? 'drafts'),
              writable: true, optional: !drafts })
          }
        } else if (drafts || (!readOnlyPath(folder.path) && !isPodcastFolder(folder.path))) {
          add({ name: folder.name, kind: 'article', path: path.join(folder.path, drafts?.name ?? 'drafts'),
            writable: true, optional: !drafts })
        }
        if (existing.some(item => isAudio(item.name)) || isPodcastFolder(folder.path)) {
          add({ name: folder.name, kind: 'podcast', path: folder.path })
        } else {
          for (const item of children) {
            if (item.isDirectory() && isPodcastFolder(item.name)) add({ name: item.name, kind: 'podcast', path: path.join(folder.path, item.name) })
          }
        }
      } catch {
        add({ name: folder.name, kind: 'article', path: folder.path })
      }
    }
    for (const item of prefs.added) {
      const folder = this.roots.find(f => f.id === item.folder)
      if (!folder || !safeRelative(item.relative)) continue
      const dir = path.resolve(folder.path, item.relative)
      if (inside(folder.path, dir) && !inside(this.storage.directory, dir)) {
        add({ name: path.basename(dir), kind: item.kind, path: dir, writable: item.kind === 'article' })
      }
    }
    add({ name: '我的草稿', kind: 'article', path: this.storage.copies, managed: true, writable: true, optional: true })
    return { all, hidden: new Set(prefs.removed) }
  }

  async scan(): Promise<Library> {
    const { all, hidden } = await this.sources()
    const index = new Map<string, Entry>()
    const library: Library = { title: '资料库', articles: [], podcasts: [], mounts: [], warnings: [] }
    let seen = 0
    const warn = (text: string) => { if (library.warnings.length < 32) library.warnings.push(text) }
    const visit = async (source: Source, file: string, name: string, depth: number): Promise<Directory> => {
      this.options.check()
      if (depth > 36 || seen > 80_000) throw new Error('请将资料库分成更小的子目录。')
      const { kind } = source
      const id = fileID(kind, file)
      const readonly = kind !== 'article' || readOnlyPath(file) || (!source.writable &&
        !isDraftFolder(path.relative(source.path, file).split(path.sep)[0]))
      const info = await maybeChecked(file, true)
      if (!info && !(source.optional && depth === 0)) throw new Error('目录暂不可用。')
      const base: Entry = { root: source.path, file, directory: true, kind, readonly, managed: !!source.managed, virtual: !info }
      const items = info ? (await fs.readdir(file, { withFileTypes: true })).filter(item => !skipped(item.name)) : []
      seen += items.length
      if (seen > 80_000) throw new Error('请将资料库分成更小的子目录。')
      index.set(id, base)
      const dirs: Directory[] = []
      const files: LibraryFile[] = []
      const leaves = items.filter(item => item.isFile() && (kind === 'article' ? articleExt.test(item.name) : isAudio(item.name)))
      for (let i = 0; i < leaves.length; i += 32) {
        this.options.check()
        await Promise.all(leaves.slice(i, i + 32).map(async item => {
          const leaf = path.join(file, item.name)
          const stat = await fs.lstat(leaf).catch(() => undefined)
          if (!stat?.isFile() || stat.nlink !== 1) return
          const leafId = fileID(kind, leaf)
          index.set(leafId, { ...base, file: leaf, directory: false, readonly: readonly || readOnlyPath(leaf) })
          files.push({ id: leafId, name: item.name, kind, parent: id, modified: stat.mtimeMs })
        }))
      }
      for (const item of items) {
        if (!item.isDirectory()) continue
        const child = path.join(file, item.name)
        const childId = fileID(kind, child)
        if (all.has(childId) || hidden.has(childId) || (!source.managed && inside(this.storage.directory, child))) continue
        try { dirs.push(await visit(source, child, item.name, depth + 1)) }
        catch { this.options.check(); warn('无法读取子目录 ' + item.name) }
      }
      const children: LibraryNode[] = [...dirs.sort(newest), ...files.sort(newest)]
      const count = dirs.reduce((n, dir) => n + dir.count, files.length)
      const modified = children.reduce((ms, child) => child.kind === 'directory' && !child.count ? ms : Math.max(ms, child.modified),
        info?.birthtimeMs || info?.ctimeMs || 0)
      return { id, name, kind: 'directory', count, children, modified, readonly }
    }

    for (const [id, source] of all) {
      const mount = { id, name: source.name, path: source.path, kind: source.kind, readonly: true, available: false, managed: !!source.managed }
      library.mounts.push(mount)
      try {
        const tree = await visit(source, source.path, source.name, 0)
        if (source.kind === 'article') library.articles.push(tree)
        else library.podcasts.push(tree)
        mount.available = true
        mount.readonly = tree.readonly
      } catch {
        this.options.check()
        warn('目录不可用 ' + source.name)
      }
    }
    this.options.check()
    this.entries = index
    this.hidden = hidden
    this.mounts = library.mounts
    this.ready = true
    return library
  }

  async ensure() { if (!this.ready) await this.scan() }

  entry(id: string, kind?: Kind, directory = false) {
    const entry = this.entries.get(id)
    if (!entry || (kind && entry.kind !== kind) || entry.directory !== directory) throw new Error('文件不在资料库中，请刷新后重试。')
    return entry
  }

  hasDocument(id: string, kind?: Kind) {
    const entry = this.entries.get(id)
    return !!entry && !entry.directory && (!kind || entry.kind === kind)
  }
  // Removing a nested mount also hides its documents and attachments when its parent is mounted.
  checkAttachment(entry: Entry, file: string) {
    let dir = path.dirname(file)
    if (!entry.managed && inside(this.storage.directory, file)) throw new Error('不能通过文稿图片读取应用资料。')
    while (inside(entry.root, dir) && dir !== entry.root) {
      if (this.hidden.has(fileID('article', dir))) throw new Error('此图片的资料目录已移除。')
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  register(entry: Entry) {
    const id = fileID(entry.kind, entry.file)
    this.entries.set(id, entry)
    return id
  }

  async add(kind: Kind) {
    if (kind !== 'article' && kind !== 'podcast') throw new Error('请选择资料类型。')
    if (!this.options.pickFolder) throw new Error('此窗口不支持选择资料目录。')
    const selected = await this.options.pickFolder(kind)
    this.options.check()
    if (!selected) return null
    const dir = absolute(selected)
    const root = this.roots.filter(item => inside(item.path, dir)).sort((a,b) => b.path.length - a.path.length)[0]
    if (!root || inside(this.storage.directory, dir)) throw new Error('请先在项目设置中关联此资料目录。')
    const relative = path.relative(root.path, dir)
    if (!safeRelative(relative)) throw new Error('不支持关联此目录。')
    await checked(dir, true)
    const id = fileID(kind, dir)
    if (this.mounts.some(mount => mount.id === id)) throw new Error('资料库已包含这个文件夹。')
    const prefs = await this.storage.preferences()
    prefs.removed = prefs.removed.filter(removed => removed !== id)
    prefs.added.push({ folder: root.id, relative, kind })
    await this.storage.savePreferences(prefs)
    return this.scan()
  }

  async remove(id: string) {
    const root = this.mounts.find(folder => folder.id === id)
    if (!root || root.managed) throw new Error('此目录不可移除。')
    const prefs = await this.storage.preferences()
    prefs.added = prefs.added.filter(item => {
      const folder = this.roots.find(f => f.id === item.folder)
      return !folder || fileID(item.kind, path.resolve(folder.path, item.relative)) !== id
    })
    prefs.removed = [...new Set([...prefs.removed, id])]
    await this.storage.savePreferences(prefs)
    return this.scan()
  }
}
