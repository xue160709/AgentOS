import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs'
import path from 'node:path'
import type { WorkspaceProject } from '../../src/components/types'
import type { AppBuildStage, AppCapability, AppStartup } from '../../src/project-app/contract'
import type { AppRunContext, AppRunInput, AppUpdate } from '../../src/project-app/extensions'
import { AppRuns, type AgentPort } from './runs'
import { AppServices } from './services'
import { resolveCliExecutablePath } from '../agent-backends/cli-env'
import { ServiceFiles } from './service-files'
import { buildV2 } from './build-v2'
import { startAppBackend } from './backend'
import { writeSnapshot, type SourceSnapshot } from './source'
import { appBinding, type AppReleases } from './releases'

export type AppAgentFactory = (
  project: WorkspaceProject,
  permissions: AppCapability[],
  allowedThreads: () => string[],
) => AgentPort
type Options = {
  key: string
  identity: string
  project: WorkspaceProject
  snapshot: SourceSnapshot
  store: AppReleases
  runtime: string
  check: () => void
  changed: () => void
  agent?: AppAgentFactory
  confirm: AppRunContext['confirm']
}

/** One granted release owns its working directory. Unmounting a view only drops its foreground backend. */
export class AppVersion {
  readonly id = randomUUID()
  readonly directory: string
  readonly cache: string
  readonly abort = new AbortController()
  readonly prepared: ReturnType<typeof buildV2>
  readonly runs?: AppRuns
  webRoot?: string
  serverDir?: string
  building = true
  private stage?: AppBuildStage
  private listeners = new Set<(startup: AppStartup) => void>()
  private services?: AppServices
  private watcher?: ReturnType<typeof setInterval>
  private disposed = false
  constructor(private options: Options) {
    const { store, snapshot, project, runtime, agent } = options
    const { manifest } = snapshot
    this.directory = path.join(store.root, 'process', this.id)
    this.cache = path.join(store.root, 'runtime', options.identity)
    const permissions = manifest.permissions
    if (permissions.includes('agent')) {
      const port = agent?.(project, permissions, () => this.runs?.threads() ?? [])
      const unavailable = () => {
        throw Error('当前运行环境没有可用的助手')
      }
      this.runs = new AppRuns({
        permissions,
        directory: this.cache,
        check: this.check,
        confirm: options.confirm,
        changed: () => this.changed(),
        capabilities: async () => {
          const caps = port
            ? await port.capabilities()
            : {
                bots: [],
                models: [],
                threads: [],
                skills: [],
                features: [],
                unavailable: [{ name: 'agent', reason: '没有可用的助手' }],
              }
          const features = new Set([
            ...caps.features,
            ...(port?.openBotDraft ? ['openBotDraft'] : []),
            'direct',
            'inline',
            'sidebar',
            'floating',
            'window',
            ...permissions,
          ])
          const unavailable = [...caps.unavailable]
          for (const plan of manifest.services ?? []) {
            const name = 'service:' + plan.id
            const program = plan.kind === 'python' ? (process.platform === 'win32' ? 'python' : 'python3') : plan.entry
            if (program && !resolveCliExecutablePath(program).found) {
              unavailable.push({ name, reason: '未找到 ' + program + '。请先安装，或改用其他已声明的服务。' })
            } else features.add(name)
          }
          if (permissions.includes('node')) features.add('server')
          if (!permissions.includes('services')) unavailable.push({ name: 'services', reason: '未声明本机服务。' })
          if (!permissions.includes('node')) unavailable.push({ name: 'server', reason: '未声明 Node.js 后端。' })
          return { ...caps, features: [...features], unavailable }
        },
        openBotDraft: (draft, ctx) => port?.openBotDraft?.(draft, ctx) ?? unavailable(),
        pickThread: (ctx) => port?.pickThread(ctx) ?? unavailable(),
        history: (id, ctx) => port?.history(id, ctx) ?? unavailable(),
        open: (run, ctx) => port?.open(run, ctx) ?? unavailable(),
        run: (input, ctx) => {
          if (input.kind === 'service') return this.service().run(input, ctx)
          if (input.kind === 'server') return this.runServer(input, ctx)
          return port?.run(input, ctx) ?? unavailable()
        },
        read: async (run, offset, length) => {
          const id = (run.result as { fileId?: string } | undefined)?.fileId
          if (typeof id !== 'string') throw Error('本次运行没有文件结果')
          if (run.kind === 'service') return this.service().read(id, offset, length)
          return new ServiceFiles(path.join(this.cache, 'node-results'), this.check).read(id, offset, length)
        },
      })
    }
    const directory = this.directory
    this.prepared = (async () => {
      this.check()
      writeSnapshot(snapshot, directory)
      const built = await buildV2({
        directory,
        cache: path.join(store.root, 'dependencies'),
        runtime,
        manifest,
        webIdentity: options.identity,
        progress: stage => {
          this.stage = stage
          if (!this.disposed) for (const notify of this.listeners) notify({ jobId: this.id, stage })
        },
        signal: this.abort.signal,
        check: this.check,
      })
      this.check()
      this.webRoot = built.webRoot
      this.serverDir = built.serverDir
      return built
    })().finally(() => {
      this.building = false
      this.changed()
    })
  }
  // 同一版本的打开请求可以共用一次构建，独立的发布任务不占用当前页的进度。
  async waitForBuild(notify?: (startup: AppStartup) => void) {
    if (!notify || !this.building) return this.prepared
    this.listeners.add(notify)
    try {
      if (this.stage) notify({ jobId: this.id, stage: this.stage })
      return await this.prepared
    } finally { this.listeners.delete(notify) }
  }
  get projectId() {
    return this.options.project.id
  }
  get projectName() {
    return this.options.project.name
  }
  get label() {
    return this.options.snapshot.manifest.name
  }
  get key() {
    return this.options.key
  }
  check = () => {
    if (this.disposed) throw Error('应用版本已停止')
    this.options.check()
  }
  retained() {
    try {
      this.check()
      const { active, staged, paused } = this.options.store.read()
      return !paused && [active, staged].includes(this.options.snapshot.revision)
    } catch {
      return false
    }
  }
  active() {
    if (this.building || this.disposed) return false
    try {
      this.check()
      const state = this.options.store.read()
      return !state.paused && state.active === this.options.snapshot.revision && !!state.grants?.includes(this.key)
    } catch {
      return false
    }
  }
  private service() {
    this.check()
    return (this.services ??= new AppServices({
      directory: this.directory,
      cache: this.cache,
      plans: this.options.snapshot.manifest.services ?? [],
      check: this.check,
    }))
  }
  private async runServer(input: AppRunInput, ctx: AppRunContext): Promise<AppUpdate> {
    ctx.check()
    if (!this.serverDir) throw Error('应用后端没有就绪')
    const resultDirectory = path.join(this.cache, 'node-results')
    await new ServiceFiles(resultDirectory, ctx.check).prepare()
    ctx.check()
    const backend = await startAppBackend({
      prepared: true,
      background: true,
      resultDirectory,
      directory: this.serverDir,
      dataDirectory: this.options.store.data,
      folders: appBinding(this.options.project).folders,
      check: ctx.check,
      signal: ctx.signal,
    })
    try {
      ctx.check()
      const result = await backend.call(input.method!, input.input)
      ctx.check()
      return { result }
    } finally {
      backend.dispose()
    }
  }
  private changed() {
    if (!this.disposed && this.runs?.active().length) {
      this.watcher ??= setInterval(() => {
        try {
          this.check()
        } catch {
          this.dispose()
        }
      }, 800)
      this.watcher.unref()
    } else {
      clearInterval(this.watcher)
      this.watcher = undefined
    }
    this.options.changed()
  }
  releaseServices() {
    if (this.runs?.active().some((run) => run.kind === 'service')) return
    this.services?.dispose()
    this.services = undefined
  }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.abort.abort()
    clearInterval(this.watcher)
    this.runs?.dispose()
    this.releaseServices()
    const cleanup = () => rm(this.directory, { recursive: true, force: true, maxRetries: 3 }, () => {})
    void this.prepared.then(cleanup, cleanup)
  }
}
