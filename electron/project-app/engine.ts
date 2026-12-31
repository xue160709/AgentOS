import { randomUUID } from 'node:crypto'
import { readFileSync, rm, watch } from 'node:fs'
import path from 'node:path'
import type { WorkspaceProject } from '../../src/components/types'
import { PROJECT_APP_METHODS, type AppCapability, type AppCommand, type AppNotice, type AppResponse, type AppStartup } from '../../src/project-app/contract'
import { starterApp } from '../../src/project-app/catalog'
import { AppData } from './data'
import { startAppBackend } from './backend'
import { dependencyNotes, reportBuild } from './build-feedback'
import { AppVersion, type AppAgentFactory } from './version'
import type { createWebView } from './web-view'
import type { AppRun } from '../../src/project-app/extensions'
import { appBinding, AppReleases } from './releases'
import { prepareAppGrant } from './folder-identity'
import { compileApp, digest, folderAvailable, snapshotApp, type CompiledApp, type SourceSnapshot } from './source'

type Service = { call(method: string, args: unknown[]): Promise<unknown>; dispose(): void }
type PageService = Service & {
  preference?: (action: 'get' | 'set', args: unknown[], local: AppData) => Promise<unknown>
}
type TrustReview = import('./trust-dialog').TrustReview
type Confirm = (title: string, detail: string, review?: TrustReview[]) => Promise<boolean>
export type PageHostContext = {
  projectId: string
  folders: { id: string; name: string; path: string; primary: boolean }[]
  directory: string
  runtime: string
  check: () => void
  confirm: Confirm
}
type EngineOptions = {
  base: string
  protectedRoot?: string
  runtime: string
  locale: () => 'zh' | 'en'
  theme?: () => 'light' | 'dark'
  project: (id: string) => WorkspaceProject | undefined
  notice: (notice: AppNotice) => void
  confirm: Confirm
  tasks: (project: WorkspaceProject, confirm: Confirm) => Service
  agent?: AppAgentFactory
  web?: (options: Omit<Parameters<typeof createWebView>[0], 'window'>) => ReturnType<typeof createWebView>
  predecessors?: (id:string,replaces?:Record<string,string>)=>unknown[]
  projectApps?: (id: string) => string[]
  pageInfo?: (id:string)=>{owner:string;pages:string[]}
  actions?: (options:PageHostContext) => Service
  pages?: (options: PageHostContext) => PageService
}
type Session = {
  entryUrl?: string
  dirty?: boolean
  navigationId?: string
  id: string
  project: WorkspaceProject
  snapshot: SourceSnapshot
  store: AppReleases
  check: () => void
  ready: boolean
  actions?: Service
  pages?: PageService
  data: AppData
  tasks: Service
  backend?: Awaited<ReturnType<typeof startAppBackend>>
  version?: AppVersion
  web?: ReturnType<typeof createWebView>
  processDir?: string
  abort: AbortController
  pending: number
  backup?: string
  buildWarning?: string
}

class AuthorizationDenied extends Error {}

const describe: Record<AppCapability, string> = {
  'files.read': '列出文件并读取文本',
  'files.write': '逐次确认后新建或修改文本文件',
  'sqlite.read': '查询 SQLite 数据库',
  'sqlite.write': '逐次确认并备份后修改一个数据库单元格',
  tasks: '查看项目技能和模型，逐次确认后向模型发送纯文本任务，离开页面会取消任务',
  node: '启动完整 Node.js 后端',
  agent: '发起助手任务并接收本次公开结果。离开页面后任务继续，可在侧栏停止。',
  history: '可申请查看指定对话的公开历史，每次另行确认',
  tools: '可申请执行带工具的任务，每次另行确认',
  group: '主 Agent 从你批准的候选中选择 Bot 讨论，按实际调用计费',
  services: '调用声明的本机服务、Python 或命令行程序',
  reading: '只读授权目录的运行统计、日报原稿和阅读站资料。加入写作引用时需确认。',
  writing: '查看已关联的写作资料和已选引用，编辑授权稿件。另存、导出、配图和向外发送另行确认。',
}
const capabilities = new Map<string, AppCapability | null>(Object.entries(PROJECT_APP_METHODS))
const shortError = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 2200)
const grantKey = (project: WorkspaceProject, revision: string) => digest([appBinding(project), revision])
const releaseError = '页面已失效，请重新打开项目'
const changedFolders = '附加资料目录已变化，请重新打开项目并确认目录授权。'

/** Only the trusted shell can request a mount. Project code sees only the restricted SDK, never its session id. */
export class ProjectAppEngine {
  private sessions = new Map<string, Session>()
  private versions = new Map<string, AppVersion>()
  private epochs = new Map<string, number>()
  private compiled = new Map<string, CompiledApp>()

  // A development window can finish publishing while the shell shows another
  // project. Only a change to authorization can invalidate its publication.
  private publishing = new Map<string, symbol>()
  private mounting = new Map<string, number>()
  private openings = new Map<string, { openingId: string; navigationId?: string }>()
  private buildWarnings = new Map<string, string>()
  private previews = new Map<string, { root: string; revision: string; current(): boolean }>()

  constructor(private opts: EngineOptions) {}

  private context(id: string, publication?: symbol) {
    const project = this.opts.project(id)
    if (!project) throw new Error('项目已移除')
    const binding = appBinding(project)
    const key = digest(binding)
    const epoch = this.epochs.get(id) ?? 0
    this.epochs.set(id, epoch)
    const check = () => {
      const current = this.opts.project(id)
      const stale = publication ? publication !== this.publishing.get(id) : epoch !== this.epochs.get(id)
      if (!current || stale || digest(appBinding(current)) !== key) throw new Error(releaseError)
    }
    return { project, binding, store: new AppReleases(this.opts.base, project), check }
  }

  private close(session: Session) {
    this.sessions.delete(session.id)
    session.web?.dispose()
    session.abort.abort()
    session.version?.releaseServices()
    session.actions?.dispose()
    session.pages?.dispose()
    session.tasks.dispose()
    session.backend?.dispose()
    if (session.processDir) rm(session.processDir, { recursive: true, force: true }, () => {})
  }

  hasDirtyPages() { return [...this.sessions.values()].some(s=>s.dirty) }

  private invalidateMount(id: string) {
    this.openings.delete(id)
    this.epochs.set(id, (this.epochs.get(id) ?? 0) + 1)
    for (const session of this.sessions.values()) if (session.project.id === id) this.close(session)
  }

  // A candidate being published belongs to the development window. A concurrent
  // remount of the previous release must not cancel that installation.
  private retire(id: string, force = false) {
    if (!force && (this.publishing.has(id) || this.mounting.has(id))) return
    for (const [key, version] of this.versions) {
      if (version.projectId === id && (force || !version.retained())) {
        this.versions.delete(key)
        version.dispose()
      }
    }
  }

  invalidate(id: string) {
    this.retire(id, true)
    this.publishing.delete(id)
    this.previews.delete(id)
    this.invalidateMount(id)
  }

  /** Changing the folder grant does not discard a version saved while the home was hidden. */
  reauthorize(project: WorkspaceProject) {
    this.revokeBinding(project, true)
  }

  unbind(project: WorkspaceProject) {
    this.buildWarnings.delete(project.id)
    this.revokeBinding(project, false)
  }

  private revokeBinding(project: WorkspaceProject, keepStaged: boolean) {
    this.invalidate(project.id)
    if (!project.space?.home?.enabled) return
    const store = new AppReleases(this.opts.base, project)
    const state = store.read()
    store.write({ ...state, grants: [], pageFolderGrants: undefined, staged: keepStaged ? state.staged : undefined })
  }

  dispose() {
    for (const key of this.epochs.keys()) this.invalidate(key)
    this.buildWarnings.clear()
    this.compiled.clear()

  }

  /** Compile v1 as before. V2 installers and third-party code only run after the exact grant. */
  private async build(snapshot: SourceSnapshot):Promise<CompiledApp> {
    if (snapshot.manifest.api===2) {
      if (snapshot.manifest.mode==='web') return {script:''}
      snapshot = {...snapshot,files:Object.fromEntries(Object.entries(snapshot.files).filter(([name])=>
        name==='agentos.json' || name.startsWith('client/')))}
    }
    const known = this.compiled.get(snapshot.revision)
    if (known) return known
    const output = await compileApp(this.opts.runtime, snapshot)
    if (this.compiled.size >= 12) this.compiled.delete(this.compiled.keys().next().value!)
    this.compiled.set(snapshot.revision, output)
    return output
  }

  private async prepare(project:WorkspaceProject,store:AppReleases,snapshot:SourceSnapshot,grant:ReturnType<typeof prepareAppGrant>,
    notify?: (startup: AppStartup) => void) {
    if (snapshot.manifest.api!==2) return
    const key=grantKey(project,snapshot.revision)
    const id=project.id
    const known=this.versions.get(key)
    if (known) {
      try { known.check() }
      catch {
        // The same bytes may now be mounted on a different physical directory.
        this.versions.delete(key)
        known.dispose()
      }
      if (!known.abort.signal.aborted) {
        await known.waitForBuild(notify)
        known.check()
        return known
      }
    }
    const check=()=>{
      const latest=this.opts.project(id)
      if (!latest || grantKey(latest,snapshot.revision)!==key || !grant.current()) throw Error(releaseError)
    }
    const version:AppVersion=new AppVersion({
      key,identity:grant.identity,project,store,snapshot,check,runtime:this.opts.runtime,agent:this.opts.agent,
      confirm:async(title,detail)=>{
        check()
        const yes=await this.opts.confirm(title,project.name+' · '+snapshot.manifest.name+'\n\n'+detail)
        check()
        return yes
      },
      changed:()=>{
        this.opts.notice({projectId:id,runsChanged:true})
        if (![...this.sessions.values()].some(s=>s.version===version)) version.releaseServices()
      },
    })
    this.versions.set(key,version)
    this.opts.notice({projectId:id,runsChanged:true})
    try {
      await version.waitForBuild(notify)
      version.check()
      return version
    } catch (error) {
      if (this.versions.get(key)===version) this.versions.delete(key)
      version.dispose()
      throw error
    }
  }

  private review(project: WorkspaceProject, store: AppReleases, snapshot: SourceSnapshot, check: () => void, origin?: string) {
    check()
    const { folders, root } = appBinding(project)
    const { manifest, revision } = snapshot
    const key = grantKey(project, revision)
    const state = store.read()
    const grant = prepareAppGrant(state, key, folders, snapshot, origin || root)
    if (grant.trusted) return { grant }
    const before = state.active ? store.get(state.active, manifest.id) : undefined
    const previous = before?.manifest
    const title = (project.name === manifest.name ? '' : project.name + ' · ') + manifest.name + ' ' + manifest.version
    const changes = manifest.permissions.map(p => (previous && !previous.permissions.includes(p) ? '新增 · ' : '') + describe[p])
    const detail = [
      '本地来源 ' + (origin || root), '版本 ' + revision.slice(0, 12),
      ...(grant.changed ? [manifest.api === 2 ? '项目或来源目录已变化，请核对当前授权范围。' : '附加资料目录已变化，请核对同一路径下的资料是否仍然可信。'] : []),
      ...(grant.offline ? ['离线的附加资料目录当前不可用，接回后将核对身份。'] : []),
      '可见项目目录与应用自己的存储', ...folders.map(f => f.path), ...changes,
      ...(manifest.api===2 ? [manifest.mode==='web'?'独立 Web 界面':'原生界面',
        ...(['client','server'].some(dir => snapshot.files[dir+'/package-lock.json']) ?
          ['从 npm 官方源安装锁定依赖。' + (manifest.installScripts ? '勾选授权后会运行安装脚本。' : '不运行安装脚本。')] : []),
        '不会自动安装系统软件。缺少 Node.js、Python 或其他程序时，请自行安装后重试。'] : []),
    ].join('\n')
    // The host template contains no user JS and no optional permissions.
    if (manifest.api === 2 || manifest.permissions.length || snapshot.files['client/App.tsx'] !== starterApp + '\n' || Object.keys(snapshot.files).length !== 2) {
      const node = manifest.permissions.includes('node')
      const approvals: string[] = []
      if (manifest.api === 2) {
        if (manifest.origins?.length) approvals.push('允许界面向以下网站发送获准读取的内容\n' + manifest.origins.join('\n'))
        if (manifest.installScripts) approvals.push('允许第三方安装脚本以你的系统权限读写文件、联网和启动进程。')
        if (manifest.services?.length) approvals.push([
          '信任以下本机服务。Python 和命令行可用你的系统权限安装锁定的 PyPI wheel、读写其他目录和启动程序。服务可接收应用数据，退出不会停止已有外部服务。',
          ...manifest.services.map(s => [s.id, s.kind, s.url ?? s.entry, s.port ? '端口 ' + s.port : '', s.args?.join(' ')].filter(Boolean).join(' · ')),
        ].join('\n'))
      }
      const review: TrustReview = {
        detail, permissions: changes,
        name: title, node, approvals,
        warning: node ? '完整 Node.js 后端拥有你的系统权限，可绕过项目限制读写其他目录、联网和启动进程。停止应用无法撤销已执行的操作。仅信任你检查过的代码。' : '',
        dependencies: manifest.api === 2 ? dependencyNotes(snapshot, before) : '',
      }
      return { grant, review }
    }
    return { grant }
  }

  // 只检查同一项目已启用的内置页面。未打开的页面不编译、不安装、不启动。
  private pendingReviews(id: string, skip?: string) {
    return (this.opts.projectApps?.(id) ?? []).flatMap(key => {
      if (key === skip || this.publishing.has(key)) return []
      try {
        const { project, binding, store, check } = this.context(key)
        const state = store.read()
        if (state.paused) return []
        const selected = state.linkedRoot && state.linkedRoot !== binding.root ? undefined : state.staged || state.active
        const snapshot = selected ? store.get(selected, binding.appId) : snapshotApp(binding.root, binding.appId)
        const origin = (selected && state.origins?.[selected]) || binding.root
        const { grant, review } = this.review(project, store, snapshot, check, origin)
        if (!review) return []
        return [{ review, save: (approved = true) => {
          check()
          const latest = store.read()
          if (digest(latest) !== digest(state) || !grant.unchanged()) return
          // 导入后首页会自动挂载。取消时让首页停在手动启动状态，避免立即再问一次。
          if (!approved) {
            if (key === id && !latest.active && !latest.staged) store.write({ ...latest, paused: true })
            return
          }
          const current = selected ? store.get(selected, binding.appId) : snapshotApp(binding.root, binding.appId)
          if (current.revision === snapshot.revision) store.write({ ...latest, ...grant.update(latest) })
        }}]
      } catch { return [] } // 损坏或离线的页面留待打开时单独检查。
    })
  }

  private async ask(reviews: TrustReview[]) {
    const node = reviews.some(item => item.node)
    const title = reviews.length > 1 ? '信任项目中的 ' + reviews.length + ' 个应用？' : '允许此版本的项目应用运行？'
    return this.opts.confirm(node ? title + '（含完整 Node.js）' : title,
      reviews.map(r => [r.name, r.warning, r.detail, ...r.approvals, r.dependencies].join('\n')).join('\n\n'), reviews)
  }

  async reviewImport(id: string) {
    const pending = this.pendingReviews(id)
    if (!pending.length) return
    const approved = await this.ask(pending.map(item => item.review))
    for (const item of pending) {
      try { item.save(approved) } catch { /* 已变化的页面保持未授权。 */ }
    }
  }

  private async trust(project: WorkspaceProject, store: AppReleases, snapshot: SourceSnapshot, check: () => void, origin?: string) {
    const { grant, review } = this.review(project, store, snapshot, check, origin)
    if (review) {
      const others = this.pendingReviews(project.id, project.id)
      const allow = await this.ask([review, ...others.map(item => item.review)])
      check()
      if (!allow) throw new AuthorizationDenied(review.node ? '未授权，后端和依赖均未启动' : '已取消应用授权')
      for (const item of others) {
        try { item.save() } catch { /* 不把失效的授权写入新版本。 */ }
      }
    }
    return grant
  }

  // Only the development window can request a diagnostic in the source folder.
  // Ignore a late page callback if a different candidate or project has taken its place.
  private previewResult(id: string, revision: string, error?: unknown) {
    const preview = this.previews.get(id)
    if (!preview || preview.revision !== revision) return
    this.previews.delete(id)
    try {
      if (preview.current()) reportBuild(preview.root, error ? 'preview' : 'ready', error, revision)
    } catch { /* A moved or disconnected project no longer owns this diagnostic. */ }
  }

  /** The previous pointer is untouched until the candidate has actually rendered. */
  async publish(id: string, beforeCommit: () => boolean = () => true, rollback = false, developmentRoot?: string) {
    if (this.publishing.has(id)) throw new Error('应用正在构建，请稍后重试')
    this.previews.delete(id)
    const publication = Symbol(id)
    this.publishing.set(id, publication)
    try {
      const context = this.context(id, publication)
      const { store, project, binding } = context
      const check = () => { context.check(); if (!beforeCommit()) throw new Error(releaseError) }
      check()
      const old = store.read()
      if (rollback && !old.previous) throw new Error('还没有可恢复的上一版')
      const candidate = rollback ? store.get(old.previous!, binding.appId) : snapshotApp(binding.root, binding.appId)
      await this.build(candidate)
      check()
      const origin = rollback ? old.origins?.[candidate.revision] || binding.root : binding.root
      const grant = await this.trust(project, store, candidate, check, origin)
      check()
      if (!rollback && candidate.manifest.api===2 && snapshotApp(binding.root,binding.appId).revision!==candidate.revision)
        throw new Error('授权期间源码已变化，请重新更新')
      if (!grant.unchanged()) throw new AuthorizationDenied(changedFolders)
      await this.prepare(project,store,candidate,grant)
      check()
      if (!rollback && snapshotApp(binding.root, binding.appId).revision !== candidate.revision) throw new Error('构建期间源码已变化，请重新更新')
      if (rollback && old.active && (candidate.manifest.permissions.includes('node') || store.get(old.active, binding.appId).manifest.permissions.includes('node'))) {
        if (!await this.opts.confirm('只恢复应用代码？', '原数据不会被覆盖。如果版本间数据库结构不兼容，请先关闭应用，再从以下备份目录恢复所需数据。\n' + path.join(store.root,'backups'))) throw new Error('已取消恢复')
        check()
      }
      store.cache(candidate)
      const state = store.read()
      if (!grant.unchanged()) throw new AuthorizationDenied(changedFolders)
      store.write({ ...state, linkedRoot: binding.root, origins: { ...state.origins, [candidate.revision]: origin },
        paused: false, staged: candidate.revision, ...grant.update(state) })
      this.buildWarnings.delete(id)
      if (developmentRoot && developmentRoot === binding.root && !rollback) {
        const revision = candidate.revision
        this.previews.set(id, {root: developmentRoot, revision, current: () => grant.unchanged() &&
          this.opts.project(id)?.space?.home?.root === developmentRoot})
        reportBuild(developmentRoot, 'staged', undefined, revision)
      }
      this.invalidateMount(id)
      this.opts.notice({ projectId: id, changed: true })
    } catch (error) {
      if (this.publishing.get(id) === publication) {
        const message = shortError(error)
        if (!rollback && !(error instanceof AuthorizationDenied) && message !== releaseError) this.buildWarnings.set(id, message)
        this.opts.notice({ projectId: id, error: message })
      }
      throw error
    } finally {
      if (this.publishing.get(id) === publication) this.publishing.delete(id)
      this.retire(id)
    }
  }

  private async mount(id: string, resume: boolean, warning?: string, navigationId?: string, entryUrl?: string, openingId?: string): Promise<AppResponse> {
    this.invalidateMount(id)
    const { project, binding, store, check } = this.context(id)
    const state = store.read()
    if (state.paused && !resume) return { ok: true, value: { stopped: true } }
    const changedSource = Boolean(state.active && state.linkedRoot && state.linkedRoot !== binding.root && !warning)
    const selected = changedSource ? undefined : state.staged || state.active
    let attempted = selected
    let session: Session | undefined
    // 授权和构建针对整个页面。后端按栏目选择资料源，所以在启动它之前才确定最终栏目。
    const opening = openingId && !entryUrl ? { openingId, navigationId } : undefined
    if (opening) this.openings.set(id, opening)
    this.mounting.set(id, (this.mounting.get(id) ?? 0) + 1)
    try {
      const snapshot = selected ? store.get(selected, binding.appId) : snapshotApp(binding.root, binding.appId)
      attempted = snapshot.revision
      const output = await this.build(snapshot)
      check()
      const origin = (selected && state.origins?.[selected]) || binding.root
      const grant = await this.trust(project, store, snapshot, check, origin)
      check()
      if (!selected) {
        if (snapshotApp(binding.root, binding.appId).revision !== snapshot.revision) throw new Error('应用源码已变化，请重新打开')
        store.cache(snapshot)
      }
      if (!grant.unchanged()) throw new AuthorizationDenied(changedFolders)
      const epoch = this.epochs.get(id)
      const version = await this.prepare(project, store, snapshot, grant, startup => {
        if (this.epochs.get(id) === epoch) this.opts.notice({ projectId: id, startup })
      })
      check()
      if (!selected && version && snapshotApp(binding.root,binding.appId).revision!==snapshot.revision) throw new Error('构建期间源码已变化，请重新打开')
      const latest = store.read()
      if (!grant.unchanged()) throw new AuthorizationDenied(changedFolders)
      store.write({ ...latest, linkedRoot: binding.root, origins: { ...latest.origins, [snapshot.revision]: origin }, paused: false, staged: snapshot.revision === latest.active ? undefined : snapshot.revision,
        ...grant.update(latest) })

      if (opening) {
        navigationId = opening.navigationId
        this.openings.delete(id)
      }
      const token = randomUUID()
      const active = () => {
        check()
        if (!this.sessions.has(token)) throw new Error(releaseError)
        if (!grant.current()) throw new Error(changedFolders)
      }
      const confirm = async (title: string, detail: string) => {
        active()
        const allowed = await this.opts.confirm(title, project.name + ' · ' + snapshot.manifest.name + '\n\n' + detail)
        active()
        return allowed
      }
      session = {
        entryUrl, navigationId: snapshot.manifest.navigation?.find(item => item.id === navigationId)?.id,
        id: token, project, snapshot, store, version, check: active, ready: false, pending: 0, abort: new AbortController(),
        data: new AppData({ directory: store.data, protectedRoot: this.opts.protectedRoot ?? this.opts.base, folders: binding.folders, confirm, check: active }),
        tasks: this.opts.tasks(project, confirm),
      }
      this.sessions.set(token, session)
      session.actions = this.opts.actions?.({
        directory: store.data, projectId:id, check:active, runtime:this.opts.runtime, confirm,
        folders:binding.folders.map((folder,index)=>({...folder,primary:index===0})),
      })
      if (snapshot.manifest.permissions.includes('node')) {
        this.opts.notice({ projectId: id, startup: { stage: 'backend' } })
        if (state.active && state.active !== snapshot.revision) session.backup = store.backup(state.active)
        const directory = version ? version.serverDir : (session.processDir = store.server(snapshot, output))
        if (!directory) throw Error('没有可用的后端构建')
        session.backend = await startAppBackend({
          directory, prepared: !!version, confirm,
          navigationId:session.navigationId,
          previous:this.opts.predecessors?.(id,snapshot.manifest.replaces),
          ownerKey:digest(this.opts.pageInfo?.(id).owner??id), dataDirectory: store.data, folders: binding.folders, check: active, signal: session.abort.signal,
          onStop: message => {
            if (this.sessions.has(token)) this.failure(session!, message)
          },
        })
        active()
      }
      const runtime = this.opts.runtime
      if (snapshot.manifest.permissions.some(p => p === 'reading' || p === 'writing')) {
        if (!this.opts.pages) throw new Error('此页面已迁移，请添加包含 .agentos/pages 的项目并打开对应插件')
        session.pages = this.opts.pages({
          directory: store.data, projectId: id, check: active, runtime, confirm,
          folders: binding.folders.map((folder,index) => ({ ...folder, primary: index === 0 })),
        })
      }
      if (snapshot.manifest.mode==='web') {
        if (!this.opts.web || !version?.webRoot) throw Error('无法创建独立应用视图')
        const mounted=session
        session.web=this.opts.web({
          root:version.webRoot,origins:snapshot.manifest.origins??[],
          call:async(method,args)=>{
            active()
            if (/^(reading|writing)\./.test(method)) throw Error('应用无此权限')
            const result=await this.call(mounted,method,args)
            active()
            return result
          },
          ready:async()=>{
            active()
            this.ready(mounted)
            this.opts.notice({projectId:id,webReady:token})
          },
          failed:message=>{ if (this.sessions.has(token)) this.failure(mounted,message) },
        })
      }
      session.buildWarning = this.buildWarnings.get(id)
      return { ok: true, mount: {
        session: token, navigationId: session.navigationId, manifest: snapshot.manifest, revision: snapshot.revision, previous: state.previous,
        warning: [warning, session.buildWarning].filter(Boolean).join('\n') || undefined,
        script: session.web ? '' : readFileSync(path.join(runtime, 'guest.js'), 'utf8') + '\n;' + output.script,
        worker: session.web ? '' : readFileSync(path.join(runtime, 'worker.js'), 'utf8'),
      } }
    } catch (error) {
      if (session && this.sessions.has(session.id)) this.close(session)
      check()
      // Declining the new grant must neither discard the candidate nor launch
      // a different version under the old grant.
      if (error instanceof AuthorizationDenied) throw error
      if (attempted) this.previewResult(id, attempted, error)
      if (!state.active && attempted) {
        const latest = store.read()
        if (!latest.active && latest.staged === attempted) store.write({ ...latest, staged: undefined })
      }
      if (changedSource || (state.staged && state.active && state.staged !== state.active)) {
        store.write({ ...store.read(), staged: undefined })
        return this.mount(id, false, this.recoveryMessage(shortError(error), session?.backup), opening?.navigationId ?? navigationId, entryUrl, openingId)
      }
      throw error
    } finally {
      if (opening && this.openings.get(id) === opening) this.openings.delete(id)
      const count = (this.mounting.get(id) ?? 1) - 1
      if (count) this.mounting.set(id, count)
      else this.mounting.delete(id)
      this.retire(id)
    }
  }

  private recoveryMessage(message: string, backup?: string) {
    return '新版未能启动，保留上一版。' + message + (backup ? '\n数据备份 ' + backup : '')
  }

  private failure(session: Session, message: string) {
    const state = session.store.read()
    const projectId = session.project.id
    this.previewResult(projectId, session.snapshot.revision, new Error(message))
    this.close(session)
    if (state.staged === session.snapshot.revision && state.active && state.active !== state.staged) {
      session.store.write({ ...state, staged: undefined })
      this.opts.notice({ projectId, changed: true, error: this.recoveryMessage(message, session.backup) })
    } else {
      session.store.write({ ...state, staged: undefined })
      this.opts.notice({ projectId, error: message, failed: true })
    }
    this.retire(projectId)
  }

  private async call(session: Session, method: string, args: unknown[]) {
    if (!session.ready || typeof method !== 'string' || !Array.isArray(args) || args.length > 8 || session.pending >= 32) throw new Error('无效或过多的应用请求')
    const { manifest } = session.snapshot
    const permission = capabilities.get(method)
    if (permission && !manifest.permissions.includes(permission)) throw new Error('未获得权限 ' + permission)
    if (method === 'pages.dirty') { session.dirty = args[0] === true; return }
    if (method === 'pages.open') {
      const [id,url]=args
      if (typeof id!=='string'||!id||typeof url!=='string'||url.length>4096||!/^\/(?!\/)/.test(url)) throw Error('页面目标无效')
      if (!this.opts.pageInfo?.(session.project.id).pages.includes(id)) throw Error('目标页面未安装或已停用')
      this.opts.notice({projectId:session.project.id,openPage:{id,url}})
      return
    }
    if (method === 'pages.pickFolder' || method === 'pages.export') {
      if (!session.actions) throw Error('该环境不支持系统操作')
      return session.actions.call(method,args)
    }
    if (method === 'project.get') {
      const { folders } = appBinding(session.project)
      return { pages:this.opts.pageInfo?.(session.project.id).pages,entryUrl:session.entryUrl, ...(session.navigationId && { navigationId: session.navigationId }), name: session.project.name, locale: this.opts.locale(), theme: this.opts.theme?.() ?? 'light', permissions: manifest.permissions,
        folders: folders.map((folder, index) => ({ ...folder, primary: !index, available: folderAvailable(folder.path) })) }
    }
    if (permission === undefined) throw new Error('未开放此宿主能力')
    session.pending++
    try {
      if (permission === 'reading' || permission === 'writing') {
        if (!session.pages || args.length !== 2 || typeof args[0] !== 'string' || !Array.isArray(args[1]) || args[1].length > 8) {
          throw new Error('无效的页面请求')
        }
        // Host notes, reading position and document history must remain private
        // even if another release guesses the same keys through the public SDK.
        if (args[0] === 'get' || args[0] === 'set') {
          if (args[1].length !== (args[0] === 'get' ? 1 : 2)) throw new Error('无效的页面请求')
          if (session.pages.preference) return await session.pages.preference(args[0], args[1], session.data)
          return await session.data.call('preferences.' + args[0], args[1])
        }
        return await session.pages.call(permission + '.' + args[0], args[1])
      }
      if (method.startsWith('agent.')) {
        const runs=session.version?.runs
        if (!runs) throw Error('当前版本未启用助手')
        return await runs.call(method,args)
      }
      if (permission === 'tasks') return await session.tasks.call(method, args)
      if (permission === 'node') {
        if (!session.backend || typeof args[0] !== 'string') throw new Error('应用后端未启动')
        return await session.backend.call(args[0], args[1])
      }
      return await session.data.call(method, args)
    } finally { session.pending-- }
  }

  private ready(session:Session) {
    if (session.ready) return
    const state = session.store.read()
    const active = session.snapshot.revision
    if ((state.staged || state.active) !== active || state.paused) throw new Error(releaseError)
    session.store.write({ ...state, staged: undefined, active, previous: active !== state.active ? state.active : state.previous })
    session.ready = true
    // A source edit is a notification, never permission to execute a new revision.
    if (session.project.id.startsWith('page:')) {
      try {
        const watcher = watch(appBinding(session.project).root, {
          recursive: true, persistent: false, signal: session.abort.signal,
        }, (_, file) => {
          if (file && !/^(?:client|server)(?:[\\/]|$)|^(?:agentos|package|package-lock)\.json$/.test(file)) return
          if (session.abort.signal.aborted) return
          watcher.close()
          this.opts.notice({ projectId: session.project.id, sourceChanged: true })
        })
        watcher.on('error', () => watcher.close())
      } catch { /* An offline volume can still use manual updates. */ }
    }
    this.previewResult(session.project.id, active)
    // A page can be closed between acquiring the mount and actually rendering.
    if (session.buildWarning && this.buildWarnings.get(session.project.id) === session.buildWarning) {
      this.buildWarnings.delete(session.project.id)
    }
    this.retire(session.project.id)
  }

  /** Shell-only access. A guest never sees the project index or other versions' invocations. */
  private jobs() {
    return [...this.versions.values()].flatMap<{projectId:string;projectName:string;name:string;id:string;kind:string;status:string;subject?:string}>(version=>{
      const base={projectId:version.projectId,projectName:version.projectName,name:version.label}
      if (version.abort.signal.aborted) return []
      if (version.building) return [{...base,id:version.id,kind:'build',status:'running'}]
      return (version.runs?.active()??[]).map(({id,kind,status,subject})=>({
        ...base,id,kind,status,subject:subject?.label,
      }))
    })
  }

  thread(projectId:string,threadId:string) {
    for(const version of this.versions.values()) {
      if(version.projectId!==projectId || version.abort.signal.aborted || !version.runs) continue
      if (!version.active()) continue
      const run=version.runs.latest(threadId)
      if(run) return {run,runs:version.runs,appName:version.label}
    }
  }

  async followup(projectId:string,threadId:string,id:string,text:string,key:string,targetId?:string):Promise<AppRun> {
    const active=this.thread(projectId,threadId)
    if(!active || active.run.id!==id) throw Error('该轮次已失效，请重新选择对话')
    return await active.runs.call('agent.followup',[id,text,key,targetId]) as AppRun
  }

  async command(command: AppCommand): Promise<AppResponse> {
    try {
      if (!command || typeof command !== 'object') throw new Error('应用请求无效')
      if (command.op==='runs') return {ok:true,value:this.jobs()}
      if (command.op==='cancelRun') {
        for (const version of this.versions.values()) {
          if (version.building && version.id===command.id) {
            version.dispose()
            this.opts.notice({projectId:version.projectId,runsChanged:true})
            return {ok:true}
          }
          if (version.runs?.active().some(run=>run.id===command.id)) {
            version.runs.cancel(command.id)
            return {ok:true}
          }
        }
        throw Error('该任务已结束或不可用')
      }
      if ('projectId' in command) {
        const id = command.projectId
        if (command.op === 'open') return await this.mount(id, command.resume === true, undefined, command.navigationId, command.entryUrl, command.openingId)
        if (command.op === 'openingNavigate') {
          const opening = this.openings.get(id)
          if (!opening || opening.openingId !== command.openingId || !command.navigationId) return { ok: true, value: false }
          opening.navigationId = command.navigationId
          return { ok: true, value: true }
        }
        if (command.op === 'update' || command.op === 'rollback') await this.publish(id, undefined, command.op === 'rollback')
        else if (command.op === 'revoke' || command.op === 'stop') {
          const { store } = this.context(id)
          this.invalidate(id)
          const state = store.read()
          store.write({ ...state, paused: true, ...(command.op === 'revoke' ? { grants: [], pageFolderGrants: undefined } : {}) })
          this.opts.notice({ projectId: id, stopped: true })
        } else throw new Error('未知应用操作')
        return { ok: true }
      }
      if (!('session' in command)) throw Error('未知页面操作')
      const session = this.sessions.get(command.session)
      if (command.op === 'close') {
        if (session) this.close(session)
        return { ok: true }
      }
      if (!session) throw new Error(releaseError)
      session.check()
      if (command.op === 'failed') this.failure(session, String(command.message || '应用未能显示').slice(0, 500))
      else if (command.op === 'webNavigate') {
        const id = command.navigationId
        if (!session.web || session.entryUrl || !id ||
            !session.snapshot.manifest.navigation?.some(item => item.id === id)) return { ok: true, value: false }
        const handled = await session.web.navigate(id)
        session.check()
        if (handled) session.navigationId = id
        return { ok: true, value: handled }
      } else if (command.op==='web') {
        if (!session.web) throw Error('当前项目未启用 Web 界面')
        session.web.layout(command.bounds)
      } else if (command.op === 'ready') {
        if (session.web) throw Error('等待独立界面首次渲染')
        this.ready(session)
      } else if (command.op === 'call') {
        const value = await this.call(session, command.method, command.args)
        session.check()
        return { ok: true, value }
      } else throw new Error('未知应用操作')
      return { ok: true }
    } catch (error) { return { ok: false, message: shortError(error) } }
  }
}
