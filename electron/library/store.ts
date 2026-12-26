import { randomUUID } from 'node:crypto'
import { dirname, isAbsolute } from 'node:path'
import { z } from 'zod'
import type { LibraryCatalog, LibraryDocument, LibraryEdit } from '../../src/library-contract'
import {
  absolutePath, beginScan, loadMetadata, makeLink, readBytes, safeError, saveMetadata, scanLink, verifyFile,
} from './store-files'

const maxSources = 2_000
const maxGroups = 256
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)
const ids = z.array(id).max(maxGroups)
const stableIds = ids.refine(values => new Set(values).size === values.length)
const path = z.string().min(1).max(4096)
const group = z.object({
  id,
  name: z.string().trim().min(1).max(80).regex(/^[^\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+$/),
  description: z.string().trim().max(1000).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/),
  access: z.enum(['manual', 'all', 'projects']),
  projectIds: stableIds,
}).strict()
const link = z.object({
  id, path: path.refine(isAbsolute), kind: z.enum(['file', 'folder']),
  groupIds: stableIds, addedAt: z.number().int().nonnegative(), rootStamp: id,
}).strict()
const schema = z.object({
  version: z.literal(1), enabled: z.boolean(),
  groups: z.array(group).max(maxGroups), sources: z.array(link).max(maxSources),
}).strict()
type Metadata = z.infer<typeof schema>

const changes = z.discriminatedUnion('op', [
  z.object({ op: z.literal('enable'), enabled: z.boolean() }).strict(),
  z.object({ op: z.literal('saveGroup'), group: group.extend({ id: id.optional() }) }).strict(),
  z.object({ op: z.literal('removeGroup'), id }).strict(),
  z.object({ op: z.literal('add'), paths: z.array(path).min(1).max(256), groupIds: ids }).strict(),
  z.object({ op: z.literal('assign'), id, groupIds: ids }).strict(),
  z.object({ op: z.literal('remove'), id }).strict(),
  z.object({ op: z.literal('relink'), id, path }).strict(),
])
const key = (name: string) => name.normalize().toLowerCase()
const invalid = () => Error('library-invalid')
const changed = () => Error('library-changed')

function parse(raw: string | undefined): Metadata {
  if (raw === undefined) return { version: 1, enabled: true, groups: [], sources: [] }
  try {
    const data = schema.parse(JSON.parse(raw))
    const { groups, sources } = data
    const groupIds = new Set(groups.map(g => g.id))
    if (groupIds.size !== groups.length || new Set(groups.map(g => key(g.name))).size !== groups.length ||
      new Set(sources.map(s => s.id)).size !== sources.length || new Set(sources.map(s => s.path)).size !== sources.length ||
      groups.some(g => (g.access === 'projects') !== !!g.projectIds.length) ||
      sources.some(s => s.groupIds.some(id => !groupIds.has(id)) || absolutePath(s.path) !== s.path)) throw invalid()
    return data
  } catch { throw Error('library-storage') }
}

async function update(data: Metadata, change: LibraryEdit, protectedDir: string) {
  const { groups, sources } = data
  if ('groupIds' in change && change.groupIds.some(id => !groups.some(g => g.id === id))) throw invalid()
  switch (change.op) {
    case 'enable':
      data.enabled = change.enabled
      return
    case 'saveGroup': {
      const { group } = change
      if (groups.some(g => g.id !== group.id && key(g.name) === key(group.name))) throw invalid()
      if ((group.access === 'projects') !== !!group.projectIds.length) throw invalid()
      if (group.id) {
        const at = groups.findIndex(g => g.id === group.id)
        if (at === -1) throw changed()
        groups[at] = { ...group, id: group.id }
      } else {
        if (groups.length >= maxGroups) throw Error('library-limit')
        groups.push({ ...group, id: randomUUID() })
      }
      return
    }
    case 'removeGroup':
      if (!groups.some(g => g.id === change.id)) throw changed()
      data.groups = groups.filter(g => g.id !== change.id)
      for (const source of sources) source.groupIds = source.groupIds.filter(id => id !== change.id)
      return
    case 'add':
      for (const input of new Set(change.paths)) {
        const ref = await makeLink(input, protectedDir)
        const prior = sources.find(s => s.path === ref.path)
        if (prior) {
          if (prior.rootStamp !== ref.rootStamp || prior.kind !== ref.kind) throw changed()
          prior.groupIds = [...new Set([...prior.groupIds, ...change.groupIds])]
        } else {
          if (sources.length >= maxSources) throw Error('library-limit')
          sources.push({ ...ref, id: randomUUID(), groupIds: [...new Set(change.groupIds)], addedAt: Date.now() })
        }
      }
      return
    case 'remove':
    case 'assign':
    case 'relink': {
      const source = sources.find(s => s.id === change.id)
      if (!source) throw changed()
      if (change.op === 'remove') data.sources = sources.filter(s => s.id !== change.id)
      else if (change.op === 'assign') source.groupIds = [...new Set(change.groupIds)]
      else {
        const ref = await makeLink(change.path, protectedDir)
        if (sources.some(s => s.id !== source.id && s.path === ref.path)) throw Error('library-duplicate')
        if (source.kind !== ref.kind) throw invalid()
        Object.assign(source, ref)
        // 重新定位是一次新的来源授权，不能沿用旧来源的自动查阅范围。
        source.groupIds = source.groupIds.filter(id => groups.some(g => g.id === id && g.access === 'manual'))
      }
      return
    }
  }
}

type Cache = {
  raw?: string
  data: Metadata
  catalog: LibraryCatalog
  documents: Map<string, LibraryDocument>
  links: Map<string, Metadata['sources'][number]>
}

function sameIds(a: string[], b: string[]) {
  return Array.isArray(b) && a.length === b.length && a.every((id, i) => id === b[i])
}

function sameDiscovery(before: Cache, next: Cache) {
  if (before.documents.size !== next.documents.size ||
      before.catalog.sources.some((s, i) => s.status !== next.catalog.sources[i].status)) return false
  for (const doc of before.documents.values()) {
    const other = next.documents.get(doc.id)
    if (!other || other.revision !== doc.revision || !sameIds(doc.sourceIds, other.sourceIds)) return false
  }
  return true
}

// 开关、编辑分组与撤回来源不应等待外接磁盘重新扫描。
function project(before: Cache, data: Metadata, raw: string): Cache {
  const links = new Map(data.sources.map(s => [s.id, s]))
  const sources = before.catalog.sources.filter(s => links.has(s.id)).map(s => ({ ...s, groupIds: links.get(s.id)!.groupIds }))
  const documents = new Map<string, LibraryDocument>()
  for (const doc of before.catalog.documents) {
    const sourceIds = doc.sourceIds.filter(id => links.has(id))
    if (!sourceIds.length) continue
    const groupIds = [...new Set(sourceIds.flatMap(id => links.get(id)!.groupIds))]
    documents.set(doc.id, { ...doc, sourceIds, groupIds })
  }
  return { raw, data, links, documents, catalog: {
    enabled: data.enabled, groups: data.groups, sources, documents: [...documents.values()],
  } }
}

/** 主进程单写。仅持久化链接和授权；目录清单可随时从原路径重建。 */
export class LibraryStore {
  private readonly directory: string
  private readonly protectedDir: string
  private pending = Promise.resolve()
  private cache?: Cache
  private version = 0
  private grants = 0
  get generation() { return this.version }
  get accessRevision() { return this.grants }

  private replace(next: Cache | undefined) {
    const before = this.cache
    if (before === next) return
    if (!before || !next || before.raw !== next.raw) {
      this.grants++
      this.version++
    } else if (!sameDiscovery(before, next)) this.version++
    this.cache = next
  }

  constructor(directory: string) {
    this.directory = absolutePath(directory)
    this.protectedDir = dirname(this.directory)
  }

  private serial<T>(run: () => Promise<T>) {
    const result = this.pending.then(run).catch(err => {
      // 配置异常不能沿用曾经允许的分组和路径。后续读取必须先重新加载。
      if (err instanceof Error && err.message === 'library-storage') this.replace(undefined)
      throw safeError(err)
    })
    this.pending = result.then(() => {}, () => {})
    return result
  }

  private async catalog(data: Metadata, raw?: string): Promise<Cache> {
    const scan = beginScan()
    const sources = []
    for (const source of data.sources) sources.push(await scanLink(source, this.protectedDir, scan))
    const documents = [...scan.documents.values()].sort((a, b) => a.path.localeCompare(b.path))
    return {
      raw, data, catalog: { enabled: data.enabled, groups: data.groups, sources, documents },
      documents: scan.documents, links: new Map(data.sources.map(s => [s.id, s])),
    }
  }

  private async current(refresh = false) {
    if (refresh || !this.cache) {
      const raw = await loadMetadata(this.directory)
      this.replace(await this.catalog(parse(raw), raw))
    }
    return this.cache!
  }

  // 普通问答只需知道是否存在自动分组，未启用时不扫描本地资料。
  async hasAutomaticGroups() {
    const data = this.cache?.data ?? parse(await loadMetadata(this.directory))
    return data.enabled && data.groups.some(g => g.access !== 'manual')
  }

  snapshot(refresh = false): Promise<LibraryCatalog> {
    return this.serial(async () => structuredClone((await this.current(refresh)).catalog))
  }

  async edit(change: LibraryEdit): Promise<LibraryCatalog> {
    const parsed = changes.safeParse(change)
    if (!parsed.success) throw invalid()
    return this.serial(async () => {
      const before = await this.current()
      const data = structuredClone(before.data)
      await update(data, parsed.data, this.protectedDir)
      const raw = JSON.stringify(schema.parse(data))
      const next = parsed.data.op === 'relink' || parsed.data.op === 'add'
        ? await this.catalog(data, raw) : project(before, data, raw)
      await saveMetadata(this.directory, before.raw, raw)
      this.replace(next)
      return structuredClone(next.catalog)
    })
  }

  private async inspect(doc: LibraryDocument) {
    await this.pending
    if (!this.cache) await this.serial(() => this.current())
    const cache = this.cache!
    const generation = this.version
    const current = cache.documents.get(doc.id)
    if (!current || current.path !== doc.path || current.revision !== doc.revision ||
      !sameIds(current.sourceIds, doc.sourceIds) || !sameIds(current.groupIds, doc.groupIds)) throw changed()
    const links = current.sourceIds.map(id => cache.links.get(id)!)
    const info = await verifyFile(current, links, this.protectedDir)
    if (generation !== this.version) throw changed()
    return { current, info }
  }

  async verify(doc: LibraryDocument): Promise<void> {
    try { await this.inspect(doc) }
    catch (err) { throw safeError(err) }
  }

  async read(doc: LibraryDocument): Promise<Uint8Array> {
    try {
      const { current, info } = await this.inspect(doc)
      const bytes = await readBytes(current, info)
      await this.verify(doc)
      return bytes
    } catch (err) { throw safeError(err) }
  }
}
