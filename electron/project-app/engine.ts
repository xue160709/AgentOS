import { randomUUID } from 'node:crypto'
import { readFileSync, rm } from 'node:fs'
import path from 'node:path'
import type { WorkspaceProject } from '../../src/components/types'
import { PROJECT_APP_METHODS, type AppCapability, type AppCommand, type AppNotice, type AppResponse } from '../../src/project-app/contract'
import { starterApp } from '../../src/project-app/catalog'
import { AppData } from './data'
import { startAppBackend } from './backend'
import { appBinding, AppReleases } from './releases'
import { prepareAppGrant } from './folder-identity'
import { bundledApps, compileApp, digest, folderAvailable, snapshotApp, type CompiledApp, type SourceSnapshot } from './source'

type Service = { call(method: string, args: unknown[]): Promise<unknown>; dispose(): void }
type PageService = Service & {
  preference?: (action: 'get' | 'set', args: unknown[], local: AppData) => Promise<unknown>
}
type Confirm = (title: string, detail: string) => Promise<boolean>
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
  pages?: (options: PageHostContext) => PageService
}
type Session = {
  id: string
  project: WorkspaceProject
  snapshot: SourceSnapshot
  store: AppReleases
  check: () => void
  ready: boolean
  pages?: PageService
  data: AppData
  tasks: Service
  backend?: Awaited<ReturnType<typeof startAppBackend>>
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
  agent: '调用助手并管理本应用发起的任务',
  history: '读取聊天历史记录',
  tools: '在任务中调用工具',
  group: '发起多位助手参与的群聊',
  services: '启动或连接应用服务',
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
  private epochs = new Map<string, number>()
  private compiled = new Map<string, CompiledApp>()
  private columns?: Map<string, CompiledApp>
  // A development window can finish publishing while the shell shows another
  // project. Only a change to authorization can invalidate its publication.
  private publishing = new Map<string, symbol>()
  private buildWarnings = new Map<string, string>()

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
    session.abort.abort()
    session.pages?.dispose()
    session.tasks.dispose()
    session.backend?.dispose()
    if (session.processDir) rm(session.processDir, { recursive: true, force: true }, () => {})
  }

  private invalidateMount(id: string) {
    this.epochs.set(id, (this.epochs.get(id) ?? 0) + 1)
    for (const session of this.sessions.values()) if (session.project.id === id) this.close(session)
  }

  invalidate(id: string) {
    this.publishing.delete(id)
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
    this.columns = undefined
  }

  private async build(snapshot: SourceSnapshot) {
    // 原生栏目使用随包脚本，避免挤占自定义应用的编译缓存。授权、就绪与隔离流程共用。
    if (snapshot.manifest.id.startsWith('intelligent.') && Object.keys(snapshot.files).length === 2) {
      const entry = (this.columns ??= bundledApps(this.opts.runtime)).get(snapshot.revision)
      if (entry) return entry
    }
    const known = this.compiled.get(snapshot.revision)
    if (known) return known
    const output = await compileApp(this.opts.runtime, snapshot)
    if (this.compiled.size >= 12) this.compiled.delete(this.compiled.keys().next().value!)
    this.compiled.set(snapshot.revision, output)
    return output
  }

  private async trust(project: WorkspaceProject, store: AppReleases, snapshot: SourceSnapshot, check: () => void, origin?: string) {
    check()
    const { folders, root } = appBinding(project)
    const { manifest, revision } = snapshot
    const key = grantKey(project, revision)
    const state = store.read()
    const grant = prepareAppGrant(state, key, folders, snapshot)
    if (grant.trusted) return grant
    const previous = state.active && store.get(state.active, manifest.id).manifest
    const title = project.name + ' · ' + manifest.name + ' ' + manifest.version
    const changes = manifest.permissions.map(p => (previous && !previous.permissions.includes(p) ? '新增 · ' : '') + describe[p])
    const detail = [
      '本地来源 ' + (origin || root), '版本 ' + revision.slice(0, 12),
      ...(grant.changed ? ['附加资料目录已变化，请核对同一路径下的资料是否仍然可信。'] : []),
      ...(grant.offline ? ['离线的附加资料目录当前不可用，接回后将核对身份。'] : []),
      '可见项目目录与应用自己的存储', ...folders.map(f => f.path), ...changes,
    ].join('\n')
    // The host template contains no user JS and no optional permissions.
    if (manifest.permissions.length || snapshot.files['client/App.tsx'] !== starterApp + '\n' || Object.keys(snapshot.files).length !== 2) {
      const allow = await this.opts.confirm('允许此版本的项目应用运行？', title + '\n\n' + detail)
      check()
      if (!allow) throw new AuthorizationDenied('已取消应用授权')
    }
    if (manifest.permissions.includes('node')) {
      const allow = await this.opts.confirm('信任此版本的完整 Node.js 代码？', title + '\n\n' + detail +
        '\n\n后端可用你的系统权限读写其他目录、访问网络、启动进程，也可以绕过上面的文件限制。' +
        (snapshot.files['server/package.json'] ? '将按锁文件安装依赖，禁用安装脚本。' : '') +
        '仅信任你已检查的代码。停止会关闭受管进程，无法撤销已执行的操作。')
      check()
      if (!allow) throw new AuthorizationDenied('未授权，后端和依赖均未启动')
    }
    return grant
  }

  /** The previous pointer is untouched until the candidate has actually rendered. */
  async publish(id: string, beforeCommit: () => boolean = () => true, rollback = false) {
    if (this.publishing.has(id)) throw new Error('应用正在构建，请稍后重试')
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
    }
  }

  private async mount(id: string, resume: boolean, warning?: string): Promise<AppResponse> {
    this.invalidateMount(id)
    const { project, binding, store, check } = this.context(id)
    const state = store.read()
    if (state.paused && !resume) return { ok: true, value: { stopped: true } }
    const changedSource = Boolean(state.active && state.linkedRoot && state.linkedRoot !== binding.root && !warning)
    const selected = changedSource ? undefined : state.staged || state.active
    let attempted = selected
    let session: Session | undefined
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
      const latest = store.read()
      if (!grant.unchanged()) throw new AuthorizationDenied(changedFolders)
      store.write({ ...latest, linkedRoot: binding.root, origins: { ...latest.origins, [snapshot.revision]: origin }, paused: false, staged: snapshot.revision === latest.active ? undefined : snapshot.revision,
        ...grant.update(latest) })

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
        id: token, project, snapshot, store, check: active, ready: false, pending: 0, abort: new AbortController(),
        data: new AppData({ directory: store.data, protectedRoot: this.opts.protectedRoot ?? this.opts.base, folders: binding.folders, confirm, check: active }),
        tasks: this.opts.tasks(project, confirm),
      }
      this.sessions.set(token, session)
      if (snapshot.manifest.permissions.includes('node')) {
        if (state.active && state.active !== snapshot.revision) session.backup = store.backup(state.active)
        const directory = session.processDir = store.server(snapshot, output)
        session.backend = await startAppBackend({
          directory, dataDirectory: store.data, folders: binding.folders, check: active, signal: session.abort.signal,
          onStop: message => {
            if (this.sessions.has(token)) this.failure(session!, message)
          },
        })
        active()
      }
      const runtime = this.opts.runtime
      if (snapshot.manifest.permissions.some(p => p === 'reading' || p === 'writing')) {
        if (!this.opts.pages) throw new Error('宿主没有安装阅读与写作组件')
        session.pages = this.opts.pages({
          directory: store.data, projectId: id, check: active, runtime, confirm,
          folders: binding.folders.map((folder,index) => ({ ...folder, primary: index === 0 })),
        })
      }
      session.buildWarning = this.buildWarnings.get(id)
      return { ok: true, mount: {
        session: token, manifest: snapshot.manifest, revision: snapshot.revision, previous: state.previous,
        warning: [warning, session.buildWarning].filter(Boolean).join('\n') || undefined,
        script: readFileSync(path.join(runtime, 'guest.js'), 'utf8') + '\n;' + output.script,
        worker: readFileSync(path.join(runtime, 'worker.js'), 'utf8'),
      } }
    } catch (error) {
      if (session && this.sessions.has(session.id)) this.close(session)
      check()
      // Declining the new grant must neither discard the candidate nor launch
      // a different version under the old grant.
      if (error instanceof AuthorizationDenied) throw error
      if (!state.active && attempted) {
        const latest = store.read()
        if (!latest.active && latest.staged === attempted) store.write({ ...latest, staged: undefined })
      }
      if (changedSource || (state.staged && state.active && state.staged !== state.active)) {
        store.write({ ...store.read(), staged: undefined })
        return this.mount(id, false, this.recoveryMessage(shortError(error), session?.backup))
      }
      throw error
    }
  }

  private recoveryMessage(message: string, backup?: string) {
    return '新版未能启动，保留上一版。' + message + (backup ? '\n数据备份 ' + backup : '')
  }

  private failure(session: Session, message: string) {
    const state = session.store.read()
    const projectId = session.project.id
    this.close(session)
    if (state.staged === session.snapshot.revision && state.active && state.active !== state.staged) {
      session.store.write({ ...state, staged: undefined })
      this.opts.notice({ projectId, changed: true, error: this.recoveryMessage(message, session.backup) })
    } else {
      session.store.write({ ...state, staged: undefined })
      this.opts.notice({ projectId, error: message, failed: true })
    }
  }

  private async call(session: Session, method: string, args: unknown[]) {
    if (!session.ready || typeof method !== 'string' || !Array.isArray(args) || args.length > 8 || session.pending >= 32) throw new Error('无效或过多的应用请求')
    const { manifest } = session.snapshot
    const permission = capabilities.get(method)
    if (permission && !manifest.permissions.includes(permission)) throw new Error('未获得权限 ' + permission)
    if (method === 'project.get') {
      const { folders } = appBinding(session.project)
      return { name: session.project.name, locale: this.opts.locale(), theme: this.opts.theme?.() ?? 'light', permissions: manifest.permissions,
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
      if (permission === 'tasks') return await session.tasks.call(method, args)
      if (permission === 'node') {
        if (!session.backend || typeof args[0] !== 'string') throw new Error('应用后端未启动')
        return await session.backend.call(args[0], args[1])
      }
      return await session.data.call(method, args)
    } finally { session.pending-- }
  }

  async command(command: AppCommand): Promise<AppResponse> {
    try {
      if (!command || typeof command !== 'object') throw new Error('应用请求无效')
      if ('projectId' in command) {
        const id = command.projectId
        if (command.op === 'open') return await this.mount(id, command.resume === true)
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
      if (command.op === 'runs' || command.op === 'cancelRun' || command.op === 'web') {
        throw new Error('当前版本尚不支持此应用操作')
      }
      const session = this.sessions.get(command.session)
      if (command.op === 'close') {
        if (session) this.close(session)
        return { ok: true }
      }
      if (!session) throw new Error(releaseError)
      session.check()
      if (command.op === 'failed') this.failure(session, String(command.message || '应用未能显示').slice(0, 500))
      else if (command.op === 'ready') {
        const state = session.store.read()
        const active = session.snapshot.revision
        if ((state.staged || state.active) !== active || state.paused) throw new Error(releaseError)
        session.store.write({ ...state, staged: undefined, active, previous: active !== state.active ? state.active : state.previous })
        session.ready = true
        // A page can be closed between acquiring the mount and actually rendering.
        if (session.buildWarning && this.buildWarnings.get(session.project.id) === session.buildWarning) {
          this.buildWarnings.delete(session.project.id)
        }
      } else if (command.op === 'call') {
        const value = await this.call(session, command.method, command.args)
        session.check()
        return { ok: true, value }
      } else throw new Error('未知应用操作')
      return { ok: true }
    } catch (error) { return { ok: false, message: shortError(error) } }
  }
}
