import { createHash } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import type { WorkspaceProject } from '../../src/components/types'
import type {
  LibraryCatalog, LibraryDocument, LibraryEdit, LibraryHit, LibraryMention, LibrarySnapshot, LibraryTarget,
} from '../../src/library-contract'
import { findPassage, previewContent } from './content'
import { beginConsultation } from './consult'
import { LibraryIndex } from './indexer'
import { disposeLibraryReader, isLibraryImage, parseLibraryFile, type LibraryFileContent } from './reader'
import { LibraryStore } from './store'
import { declinesLibrary, parseLibraryRefs, type LibraryTurn } from './turn'

export function validLibraryCaller(win: BrowserWindow | null | undefined, entry: string, event: IpcMainInvokeEvent) {
  return !!win && !win.isDestroyed() && event.sender === win.webContents && !!event.senderFrame &&
    event.senderFrame === win.webContents.mainFrame && event.senderFrame.url.split('#')[0] === new URL(entry).href
}

// 项目改名保留范围。项目重建、迁移根目录或更换文件夹集合后须重新授权。
function projectKey(p: WorkspaceProject) {
  return createHash('sha256').update(JSON.stringify([p.id, p.createdAt, p.path, p.space?.folders.map(f => f.path)]))
    .digest('base64url')
}
const denied = () => Error('library-denied')
const invalid = () => Error('library-invalid')

export class LibraryService {
  private readonly store: LibraryStore
  private index?: LibraryIndex
  private indexed = -1
  private poll?: NodeJS.Timeout
  private closed = false
  private active = new Set<() => void>()
  private cache = new Map<string, Promise<LibraryFileContent>>()

  private description?: {request: string; controller: AbortController}

  constructor(private directory: string, private projects: () => WorkspaceProject[], private changed: () => void,
    private draft?: (names: string[], signal: AbortSignal) => Promise<string>) {
    this.store = new LibraryStore(directory)
  }

  private async load(doc: LibraryDocument) {
    const key = doc.id + ':' + doc.revision
    const previous = this.cache.get(key)
    if (previous) {
      const content = await previous
      await this.store.verify(doc)
      return content
    }
    const pending = this.store.read(doc).then(bytes => parseLibraryFile(doc.name, bytes))
    if (!isLibraryImage(doc.name)) this.cache.set(key, pending)
    // 仅短期复用最近几份解析结果，索引/预览共用同一次 PDF 解析。
    if (this.cache.size > 6) this.cache.delete(this.cache.keys().next().value!)
    try {
      const content = await pending
      await this.store.verify(doc)
      return content
    } catch (error) {
      if (this.cache.get(key) === pending) this.cache.delete(key)
      throw error
    }
  }

  private update(catalog: LibraryCatalog, retryFailed = false) {
    if (this.closed) throw denied()
    if (retryFailed || this.indexed !== this.store.generation) {
      this.indexed = this.store.generation
      if (!this.index && catalog.documents.length) {
        this.index = new LibraryIndex(this.directory, doc => isLibraryImage(doc.name) ? Promise.resolve({pages:[doc.name]}) : this.load(doc), this.changed)
      }
      this.index?.sync(catalog.documents, retryFailed)
      const latest = new Set(catalog.documents.map(doc => doc.id + ':' + doc.revision))
      for (const key of this.cache.keys()) if (!latest.has(key)) this.cache.delete(key)
    }
    if (!catalog.sources.length) {
      clearTimeout(this.poll)
      this.poll = undefined
    } else if (!this.poll) {
      this.poll = setTimeout(() => {
        this.poll = undefined
        const version = this.store.generation
        void this.catalog(true).then(() => {
          if (!this.closed && this.store.generation !== version) this.changed()
        }).catch(() => { if (!this.closed) this.changed() })
      }, 30_000)
      this.poll.unref()
    }
    return catalog
  }

  private async catalog(refresh=false) {
    return this.update(await this.store.snapshot(refresh))
  }

  private view(catalog: LibraryCatalog): LibrarySnapshot {
    const projects = this.projects()
    const ids = new Map(projects.map(p => [projectKey(p), p.id]))
    return {
      ...catalog,
      groups: catalog.groups.map(g => ({...g, projectIds:g.projectIds.map(key => ids.get(key) ?? key)})),
      projects:projects.map(({id,name})=>({id,name})),
      progress:this.index?.progress() ?? {done:0,total:0,failed:0},
    }
  }

  async snapshot(refresh = false) {
    return this.view(this.update(await this.store.snapshot(refresh), refresh))
  }

  async edit(change: LibraryEdit) {
    if (change?.op === 'saveGroup') {
      if (!Array.isArray(change.group?.projectIds) || change.group.projectIds.length > 256) throw invalid()
      const projects = this.projects()
      const projectIds = change.group.projectIds.map(id => {
        const project = projects.find(p => p.id === id)
        if (!project) throw denied()
        return projectKey(project)
      })
      change = {...change, group:{...change.group, projectIds}}
    }
    const revision = this.store.accessRevision
    const catalog = this.update(await this.store.edit(change))
    if (this.store.accessRevision !== revision) {
      for (const close of this.active) close()
      this.description?.controller.abort()
    }
    this.changed()
    return this.view(catalog)
  }

  cancelDescription(request: string) {
    if (this.description?.request === request) {
      this.description.controller.abort()
      this.description = undefined
    }
  }

  async describe(request: string, groupId: string, ids: string[]) {
    if (this.description || !this.draft || !ids.length || ids.length > 12 || new Set(ids).size !== ids.length) throw invalid()
    const controller = new AbortController()
    this.description = {request, controller}
    try {
      const catalog = await this.catalog()
      const revision = this.store.accessRevision
      const names = await Promise.all(ids.map(async id => {
        const doc = catalog.documents.find(d => d.id === id && d.groupIds.includes(groupId))
        if (!doc) throw denied()
        await this.store.verify(doc)
        return doc.name
      }))
      if (controller.signal.aborted || revision !== this.store.accessRevision) throw denied()
      const text = (await this.draft(names,controller.signal)).trim()
      if (!text || text.length > 1000 || controller.signal.aborted || revision !== this.store.accessRevision) throw denied()
      return text
    } finally {
      if (this.description?.controller === controller) this.description = undefined
    }
  }

  async preview(target: LibraryTarget) {
    const doc = (await this.catalog()).documents.find(d => d.id === target.documentId)
    if (!doc) throw Error('library-missing')
    return previewContent(doc, await this.load(doc),target)
  }

  async location(id: string) {
    const catalog = await this.catalog()
    const doc = catalog.documents.find(d => d.id === id)
    if (doc) {
      await this.store.verify(doc)
      return doc.path
    }
    const source = catalog.sources.find(s => s.id === id)
    if (!source || !['ready','partial'].includes(source.status) || await realpath(source.path) !== source.path) throw denied()
    return source.path
  }

  async search(query: string, groupId?: string) {
    const q = query.trim()
    if (!q) return []
    const catalog = await this.catalog()
    const docs = catalog.documents.filter(d => !groupId || d.groupIds.includes(groupId))
    const candidates = await this.index?.rank(docs,q,100) ?? []
    const byId = new Map(docs.map(doc => [doc.id,doc]))
    // 即使 PDF 无可提取文字，仍可按文件名定位。
    const names = docs.filter(d=>d.name.toLowerCase().includes(q.toLowerCase())).map(d=>d.id)
    const hits: LibraryHit[] = []
    for (const id of new Set([...names,...candidates])) {
      const doc = byId.get(id)
      if (!doc) continue
      if (names.includes(id)) {
        hits.push({documentId:id, revision:doc.revision, snippet:doc.name})
      } else if (!isLibraryImage(doc.name)) {
        const content = await this.load(doc).catch(()=>undefined)
        const found = content && findPassage(doc,content,q)
        if (found) {
          const {documentId,revision,page,line,endLine,text} = found
          hits.push({documentId,revision,page,line,endLine,snippet:text.slice(0,480)})
        }
      }
      if (hits.length === 80) break
    }
    return hits
  }

  async mentions(projectId: string, query: string, refs?: unknown): Promise<LibraryMention[]> {
    if (!this.projects().some(p => p.id === projectId)) return []
    const wanted = refs === undefined ? undefined : parseLibraryRefs(refs)
    if (wanted === null) throw invalid()
    const catalog = await this.catalog()
    const q = query.toLowerCase().trim()
    const groups = catalog.groups.filter(g => wanted ? wanted.some(r=>r.kind==='group' && r.id===g.id)
      : !q || (g.name + ' ' + g.description).toLowerCase().includes(q))
    const docs = catalog.documents.filter(d => wanted ? wanted.some(r=>r.kind==='document' && r.id===d.id)
      : !q || d.name.toLowerCase().includes(q))
    const results: LibraryMention[] = []
    for (const group of groups.slice(0,12)) {
      if (catalog.documents.some(d=>d.groupIds.includes(group.id))) {
        results.push({kind:'group',id:group.id,name:group.name,detail:group.description.slice(0,100)})
      }
    }
    for (const doc of docs.slice(0,20)) {
      if (wanted && !(await this.store.verify(doc).then(()=>true,()=>false))) continue
      results.push({kind:'document',id:doc.id,name:doc.name,detail:doc.path})
    }
    return results
  }

  private async checkProject(id: string, cwd: string) {
    const p = this.projects().find(p=>p.id === id)
    if (!p || ![p.path, ...p.space?.folders.map(f=>f.path) ?? []].includes(cwd)) throw denied()
    if ((await realpath(cwd)).normalize() !== resolve(cwd).normalize() || !(await stat(cwd)).isDirectory()) throw denied()
    return projectKey(p)
  }

  // No implicit project or manual references for a global owner query.
  async sharedTurn(prompt:string, signal:AbortSignal) {
    if (signal.aborted || declinesLibrary(prompt)) return
    const catalog = await this.catalog()
    if (!catalog.enabled) return
    const revision = this.store.accessRevision
    return beginConsultation({projectId:'',cwd:'',backend:'codex',thread:'weixin',request:'lookup',prompt,signal},
      {...catalog,groups:catalog.groups.filter(g=>g.access==='all')}, '', {
        check: async () => {
          if (signal.aborted || this.closed || revision !== this.store.accessRevision) throw denied()
        },
        active:this.active, load:doc=>this.load(doc),
        rank:(docs,q,limit)=>this.index?.rank(docs,q,limit) ?? Promise.resolve([]),
      })
  }

  async turn(input: Parameters<LibraryTurn>[0]) {
    if (input.signal.aborted || declinesLibrary(input.prompt)) return
    // 包括首次扫盘与权限核验。慢磁盘不能让普通聊天一直等待，超时后作废迟到的查阅请求。
    const deadline = new AbortController()
    const signal = AbortSignal.any([input.signal,deadline.signal])
    const timer = setTimeout(()=>deadline.abort(),input.refs?.length ? 35_000 : 2600)
    let cancel: () => void
    const stopped = new Promise<undefined>(resolve=>{
      cancel = () => resolve(undefined)
      signal.addEventListener('abort',cancel,{once:true})
    })
    try {
      const result = await Promise.race([this.prepare({...input,signal}),stopped])
      if (deadline.signal.aborted) throw Error('library-timeout')
      return result
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort',cancel!)
    }
  }

  private async prepare(input: Parameters<LibraryTurn>[0]) {
    if (!input.refs?.length && !await this.store.hasAutomaticGroups()) return
    if (input.signal.aborted) return
    const catalog = await this.catalog()
    if (input.signal.aborted) return
    if (!input.refs?.length && (!catalog.enabled || !catalog.groups.some(g => g.access !== 'manual'))) return
    const revision = this.store.accessRevision
    const key = await this.checkProject(input.projectId,input.cwd)
    const check = async () => {
      if (this.closed || input.signal.aborted || await this.checkProject(input.projectId,input.cwd) !== key ||
        revision !== this.store.accessRevision) throw denied()
    }
    return beginConsultation(input, catalog, key, {
      check, active:this.active,
      load:doc=>this.load(doc),
      rank:(docs,q,limit)=>this.index?.rank(docs,q,limit) ?? Promise.resolve([]),
    })
  }

  close() {
    this.closed = true
    this.description?.controller.abort()
    clearTimeout(this.poll)
    for (const close of this.active) close()
    this.index?.close()
    this.cache.clear()
    disposeLibraryReader()
  }
}
