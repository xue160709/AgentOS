import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gt, valid } from 'semver'
import {
  CLI_AGENT_BACKEND_IDS,
  type CliAgentBackendId as Id,
  type CliAgentBackendConfig,
  type CliAgentBackendSettings,
} from '../../src/claude-chat-types'
import type { GitState, ToolCommand, ToolProblem, ToolState, ToolsSnapshot } from '../../src/cli-tools'
import { getRelease, mirrorRelease, sites, ToolError } from './releases'
import {
  recommendedCopy,
  discoverCopies,
  installRelease,
  localVersion,
  locate,
  login,
  readAccount,
  accountEnvironment,
} from './installation'
import { inspectGit, installGit } from './git'
import { recommendExecutable, setSharedGitDirectory } from '../agent-backends/cli-env'
import {
  CLI_BACKEND_BINARY_NAMES,
  testCliBackendAvailability,
  updateDiscoveredModels,
} from '../agent-backend-settings'
import { cliUsage } from './usage'

export { ToolError }
const managerTransaction = (state: ToolState) =>
  ['brew', 'bun', 'pnpm', 'yarn'].includes(state.origin) && state.phase === 'installing'
const DAY = 24 * 60 * 60 * 1000
type Store = {
  load(options?: { forEditing: boolean }): CliAgentBackendSettings
  save(settings: CliAgentBackendSettings): CliAgentBackendSettings
}
type Options = {
  store: Store
  data: string
  emit(snapshot: ToolsSnapshot): void
  catalogChanged(): void
  open(url: string): Promise<void>
  runtime?: Partial<typeof defaults>
}
const defaults = {
  inspectGit, installGit,
  readAccount,
  testCliBackendAvailability,
  discoverCopies,
  getRelease,
  installRelease,
  localVersion,
  locate,
  login,
  now: Date.now,
}
type VersionCache = Partial<Record<Id, { at: number; origin: string; latest: string }>>

const actions = [
  'mirrorInstall',
  'mirrorUpdate',
  'inspect',
  'check',
  'install',
  'update',
  'cancel',
  'account',
  'login',
  'website',
  'releaseNotes',
  'node',
]
export function allowedCommand(value: unknown): value is ToolCommand {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { action, id } = value as ToolCommand
  return (
    Object.keys(value).every((k) => k === 'action' || k === 'id') &&
    (['inspectGit', 'installGit', 'cancelGit'].includes(action)
      ? id === undefined
      : actions.includes(action) &&
        (id === undefined ? action === 'inspect' || action === 'check' : CLI_AGENT_BACKEND_IDS.includes(id)))
  )
}

function problem(error: unknown): ToolProblem {
  if (error instanceof ToolError) return error.problem
  if (
    error instanceof Error &&
    ['EACCES', 'EROFS', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')
  )
    return 'permission'
  return 'failed'
}

// Installation, account status and live replies are separate signals. A failed
// release lookup must never invalidate a locally usable tool.
function executableIssue(state?: ToolState) {
  if (!state?.path) return
  if (state.problem === 'version' || state.copies?.some(copy => copy.path === state.path && copy.incompatible)) {
    return 'executable' as const
  }
  if (state.phase === 'checking' && !state.version) return 'checking' as const
}

/** 任务与订阅解耦，关闭设置不会终止安装。每个工具独占自己的变更，版本缓存只存展示数据。 */
export class CliToolManager {
  private readonly runtime
  private readonly cachePath: string
  private cache: VersionCache = {}
  private readonly states: ToolsSnapshot['tools'] = {}
  private readonly connections = new Map<Id, Pick<ToolState, 'path' | 'account' | 'connected'>>()
  private readonly nativeIssues = new Map<Id, { path: string; issue: NonNullable<CliAgentBackendConfig['nativeIssue']> }>()
  private readonly checking = new Map<Id, AbortController>()
  private readonly jobs = new Map<Id, { controller: AbortController; done: Promise<void> }>()
  private readonly fallback = new Map<Id, string | undefined>()
  private readonly inspected = new Map<Id, string | undefined>()
  private readonly inspectAgain = new Set<Id>()
  private readonly attemptedAt = new Map<Id, number>()
  private readonly noticeTimers = new Map<Id, ReturnType<typeof setTimeout>>()
  private sequence = 0
  private timer?: ReturnType<typeof setInterval>
  private disposed = false

  constructor(private readonly options: Options) {
    this.runtime = { ...defaults, ...options.runtime }
    this.cachePath = join(options.data, 'cli-release-checks.json')
    try {
      const parsed = JSON.parse(readFileSync(this.cachePath, 'utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) this.cache = parsed
    } catch {
      /* 缓存可以随时重建 */
    }
  }

  private git?: GitState
  private gitJob?: { controller: AbortController; done: Promise<void> }

  private beginGit(install = false) {
    if (this.gitJob || this.disposed) return
    const controller = new AbortController()
    const { signal } = controller
    const publish = (state: GitState) => {
      this.git = state
      this.sequence++
      if (!this.disposed) this.options.emit(this.snapshot())
    }
    const done = Promise.resolve().then(async () => {
      let result = await this.runtime.inspectGit(this.options.data, signal)
      signal.throwIfAborted()
      if (!result.path && install) {
        result = await this.runtime.installGit(this.options.data, signal,
          state => publish({ ...state, installing: true }))
      }
      if (this.disposed) return
      setSharedGitDirectory(result.path ? dirname(result.path) : undefined, result.managed)
      publish(result)
    }).catch(error => {
      publish({ phase: 'idle', problem: signal.aborted ? undefined : problem(error) })
    }).finally(() => { this.gitJob = undefined })
    this.gitJob = { controller, done }
    publish({ phase: 'checking', installing: install })
  }

  start() {
    this.beginGit()
    const tick = () => {
      for (const id of CLI_AGENT_BACKEND_IDS) {
        const info = this.cache[id]
        if ((!info || !this.fresh(info.at)) && !this.fresh(this.attemptedAt.get(id) ?? NaN))
          this.begin(id, 'daily')
      }
    }
    for (const id of CLI_AGENT_BACKEND_IDS) {
      this.begin(id, 'inspect')
      // 初次显示模型前只读本机登录状态，不启动会话、不发送提示，也不等待发行站点。
      this.refreshAccount(id)
    }
    this.timer = setInterval(tick, 3600000)
    this.timer.unref()
  }
  async dispose() {
    this.disposed = true
    this.gitJob?.controller.abort()
    clearInterval(this.timer)
    for (const timer of this.noticeTimers.values()) clearTimeout(timer)
    for (const job of this.jobs.values()) job.controller.abort()
    for (const check of this.checking.values()) check.abort()
    await this.settled()
  }
  async settled() {
    await this.gitJob?.done
    while (this.jobs.size) await Promise.all([...this.jobs.values()].map((job) => job.done))
  }
  private fresh(at: number) {
    const age = this.runtime.now() - at
    return Number.isFinite(at) && age >= 0 && age < DAY
  }
  private snapshot(): ToolsSnapshot {
    const tools = structuredClone(this.states)
    for (const [id, info] of this.connections) {
      const state = tools[id]
      if (state && state.path === info.path) Object.assign(state, info)
    }
    return { sequence: this.sequence, tools, git: this.git }
  }
  private publish(state: ToolState) {
    const { id, notice } = state
    if (!this.disposed && this.states[id]?.notice !== notice) {
      clearTimeout(this.noticeTimers.get(id))
      this.noticeTimers.delete(id)
      if (notice) {
        const timer = setTimeout(() => {
          const current = this.states[id]
          if (current?.notice === notice) this.publish({ ...current, notice: undefined })
        }, 6500)
        timer.unref()
        this.noticeTimers.set(id, timer)
      }
    }
    const changed = executableIssue(this.states[id]) !== executableIssue(state)
    this.states[id] = state
    this.sequence++
    if (!this.disposed) {
      this.options.emit(this.snapshot())
      if (changed) this.options.catalogChanged()
    }
  }

  nativeModelIssue(id: Id, path: string) {
    const state = this.states[id]
    const executable = state?.path === path && executableIssue(state)
    if (executable) return executable
    const known = this.nativeIssues.get(id)
    return known?.path === path ? known.issue : undefined
  }

  nativeAccount(id: Id, path: string): CliAgentBackendConfig['nativeAccount'] {
    const state = this.connections.get(id)
    if (state?.path !== path || !state.account || state.account === 'checking') return
    if (state.account === 'unknown' || state.account === 'configured') return state.account
    if (state.account !== 'expired' && state.account !== 'signedOut') return 'signedIn'
  }

  // An installation can finish after settings closes. The new executable must
  // get its own local account check before entering the chat catalogue.
  refreshAccount(id: Id) {
    void this.checkConnection(id, true).catch(() => {
      console.warn('[cli-tools] account status unavailable', { id })
    })
  }

  // 登录和本机握手独立于发行站点的检查，不写入版本缓存。
  private async checkConnection(id: Id, accountOnly = false) {
    const read = () => this.options.store.load({ forEditing: true }).backends[id]
    const config = read()
    const found = this.runtime.locate(id, config.executablePath)
    const path = found.path
    const previousAccount = this.connections.get(id)?.account
    this.checking.get(id)?.abort()
    this.connections.delete(id)
    if (!config.enabled || !path || this.disposed) {
      this.nativeIssues.delete(id)
      this.checking.delete(id)
      updateDiscoveredModels(id, '', [])
      return
    }
    const controller = new AbortController()
    this.checking.set(id, controller)
    if (accountOnly) this.nativeIssues.set(id, { path, issue: 'checking' })
    const publish = (info: Pick<ToolState, 'account' | 'connected'>) => {
      this.connections.set(id, { path, ...info })
      this.sequence++
      this.options.emit(this.snapshot())
    }
    publish({ account: 'checking' })
    try {
      const [account, probe] = await Promise.all([
        cliUsage
          .use(id, () => this.runtime.readAccount(found, controller.signal))
          .catch(() => 'unknown' as const),
        accountOnly ? undefined : this.runtime
          .testCliBackendAvailability(
            {
              backendId: id,
              executablePath: path,
              model: config.defaultModel,
              profile: config.profile,
              provider: config.provider,
            },
            { timeoutMs: 10000, listModels: true, env: accountEnvironment() },
          )
          .catch(() => undefined),
      ])
      if (controller.signal.aborted || this.disposed) return
      const latest = read()
      if (
        !latest.enabled ||
        config.defaultModel !== latest.defaultModel ||
        config.executablePath !== latest.executablePath ||
        latest.profile !== config.profile ||
        latest.provider !== config.provider ||
        this.runtime.locate(id, latest.executablePath).identity !== found.identity
      ) {
        this.connections.delete(id)
        return
      }
      const changed =
        probe?.discoveredModels?.length || account === 'signedOut' || account === 'expired'
          ? updateDiscoveredModels(id, path, probe?.discoveredModels)
          : false
      const before = this.nativeModelIssue(id, path)
      const issue = account === 'signedOut' || account === 'expired' ? 'login'
        : probe?.handshake === 'failed' || probe?.available === false ? 'connection' : undefined
      if (issue) this.nativeIssues.set(id, { path, issue })
      else this.nativeIssues.delete(id)
      publish({ account, connected: accountOnly ? undefined : probe?.handshake === 'passed' })
      if (changed || accountOnly || id === 'codex' || before !== issue || account !== previousAccount) this.options.catalogChanged()
      return account
    } finally {
      if (this.checking.get(id) === controller) {
        this.checking.delete(id)
        if (this.nativeIssues.get(id)?.issue === 'checking') {
          this.nativeIssues.delete(id)
          if (!this.disposed) this.options.catalogChanged()
        }
      }
    }
  }

  async command(authorized: boolean, value: unknown) {
    if (!authorized || !allowedCommand(value) || this.disposed) throw new Error('无效的工具管理请求。')
    const { action, id } = value
    if (!id && (action === 'inspect' || action === 'check')) this.beginGit()
    if (action === 'installGit' || action === 'inspectGit') {
      this.beginGit(action === 'installGit')
    } else if (action === 'cancelGit') {
      if (this.git?.installing) this.gitJob?.controller.abort()
    } else if (action === 'account' && id) {
      if (!this.states[id]?.operation) await this.checkConnection(id)
    } else if (id && (action === 'website' || action === 'releaseNotes' || action === 'node')) {
      await this.options.open(
        action === 'node' ? 'https://nodejs.org/en/download' : sites[id][action === 'website' ? 0 : 1],
      )
    } else if (action === 'cancel' && id) {
      const state = this.states[id]
      if (!state || !managerTransaction(state)) this.jobs.get(id)?.controller.abort()
    } else {
      for (const target of id ? [id] : CLI_AGENT_BACKEND_IDS) this.begin(target, action)
    }
    return this.snapshot()
  }

  private begin(id: Id, action: ToolCommand['action'] | 'daily') {
    if (this.disposed) return
    if (this.jobs.has(id)) {
      // 检查期间可能刚保存了新路径，结束后用最新配置补查一次。
      if (action === 'inspect' && this.states[id]?.phase === 'checking' && !this.states[id]?.operation)
        this.inspectAgain.add(id)
      return
    }
    const controller = new AbortController()
    const previous = this.states[id]
    const done = Promise.resolve()
      .then(() => this.perform(id, action, controller.signal, previous))
      .catch((error) => {
        const state: ToolState = this.states[id] ?? { id, origin: 'missing', phase: 'idle' }
        const stopped = controller.signal.aborted && !managerTransaction(state)
        const issue = stopped ? undefined : problem(error)
        const mirror = issue === 'network' ? mirrorRelease(id, state.origin) : undefined
        const canMirror =
          mirror &&
          this.fallback.has(id) &&
          (!state.path || (state.version && gt(mirror.version, state.version)))
        this.publish({
          ...state,
          mirrorVersion: canMirror ? mirror.version : undefined,
          phase: 'idle',
          percent: undefined,
          operation: undefined,
          problem: issue,
          notice: stopped ? 'cancelled' : undefined,
        })
      })
      .finally(() => {
        this.jobs.delete(id)
        if (this.inspectAgain.delete(id)) this.begin(id, 'inspect')
      })
    this.jobs.set(id, { controller, done })
  }

  private async perform(
    id: Id,
    action: ToolCommand['action'] | 'daily',
    signal: AbortSignal,
    previous?: ToolState,
  ) {
    const { store } = this.options
    const read = () => store.load({ forEditing: true }).backends[id]
    const initial = read()
    const current = () => {
      const config = read()
      if (config.executablePath !== initial.executablePath) throw new ToolError('changed')
      return this.runtime.locate(id, config.executablePath)
    }
    const mirror = action === 'mirrorInstall' || action === 'mirrorUpdate'
    if (mirror) action = action === 'mirrorInstall' ? 'install' : 'update'
    const inspecting = action === 'check' || action === 'inspect' || action === 'daily'
    let copies = previous?.copies
    const before = inspecting ? current() : undefined
    if (inspecting && (!this.options.runtime?.locate || this.options.runtime.discoverCopies)) {
      this.publish({
        ...previous,
        id,
        path: before?.path,
        origin: before?.origin ?? 'missing',
        version: previous?.path === before?.path ? previous?.version : undefined,
        phase: 'checking',
        problem: undefined,
        mirrorVersion: undefined,
      })
      copies = await cliUsage.use(id, () => this.runtime.discoverCopies(id, initial.executablePath, signal))
    }
    const found = current()
    const { origin, path } = found
    // A tool can be installed or removed outside AgentOS between inspections,
    // or discovery can prefer a different copy during the current inspection.
    if (before && (before.path !== path || before.identity !== found.identity ||
      (previous && previous.path !== path && this.connections.get(id)?.path !== path) ||
      (path && previous?.path === path && this.fallback.has(id) && this.fallback.get(id) !== found.identity))) {
      this.refreshAccount(id)
      this.options.catalogChanged()
    }
    const same = previous && previous.path === path && previous.origin === origin
    const state: ToolState = {
      id,
      path,
      copies,
      guided:
        found.guideOnly || (!found.manager && ['manual', 'bun', 'pnpm', 'volta', 'yarn'].includes(origin)),
      origin,
      phase: 'idle',
      ...(same
        ? {
            version: previous.version,
            latest: previous.latest,
            updateAvailable: previous.updateAvailable,
            notice: action === 'inspect' ? previous.notice : undefined,
          }
        : {}),
    }
    const set = (patch: Partial<ToolState>) => {
      Object.assign(state, patch)
      this.publish({ ...state })
    }
    const version = async () => {
      if (!path) return
      try {
        return await this.runtime.localVersion(path, signal)
      } catch {
        throw new ToolError('version')
      }
    }
    const remember = (latest: string, channel = origin) => {
      this.cache[id] = { at: this.runtime.now(), latest, origin: channel }
      try {
        writeFileSync(this.cachePath, JSON.stringify(this.cache), { mode: 0o600 })
      } catch {
        /* 不阻塞使用 */
      }
    }

    if (inspecting) {
      this.inspected.delete(id)
      if (!path) {
        set({ phase: 'idle' })
        if (previous?.path) this.options.catalogChanged()
        return
      }
      set({ phase: 'checking', problem: undefined, updateAvailable: undefined, latest: undefined })
      const installed = await cliUsage.use(id, version)
      if (!installed || current().identity !== found.identity) throw new ToolError('changed')
      this.fallback.set(id, found.identity)
      set({ version: installed })
      if (previous && !same) this.options.catalogChanged()
      const cached = this.cache[id]
      this.attemptedAt.set(id, this.runtime.now())
      const fresh =
        cached?.origin === origin && this.fresh(cached.at) && valid(cached.latest) === cached.latest
      const latest =
        action !== 'check' && fresh
          ? cached.latest
          : (await this.runtime.getRelease(id, origin, signal)).version
      signal.throwIfAborted()
      if (current().identity !== found.identity) throw new ToolError('changed')
      if (action === 'check' || !fresh) remember(latest)
      this.inspected.set(id, found.identity)
      set({ phase: 'idle', latest, updateAvailable: gt(latest, installed) })
      return
    }
    if (action === 'login') {
      if (!path || !initial.enabled || !same || id === 'deepseek-harness') throw new ToolError('changed')
      const before = await cliUsage.use(id, () => this.runtime.readAccount(found, signal))
      if (current().identity !== found.identity) throw new ToolError('changed')
      if (before !== 'signedOut' && before !== 'expired') {
        await this.checkConnection(id)
        return
      }
      set({ phase: 'signingIn', operation: 'login' })
      await cliUsage.use(id, () => this.runtime.login(found, signal))
      const result = await this.checkConnection(id)
      if (result === 'signedOut' || result === 'expired') throw new ToolError('login')
      set({
        phase: 'idle',
        operation: undefined,
        notice: result === 'signedIn' || result === 'chatgpt' ? 'signedIn' : undefined,
      })
      this.options.catalogChanged()
      return
    }
    if (action !== 'install' && action !== 'update') return
    const pinned = mirror ? mirrorRelease(id, origin) : undefined
    if (
      mirror &&
      (!pinned ||
        !same ||
        previous?.mirrorVersion !== pinned.version ||
        !this.fallback.has(id) ||
        this.fallback.get(id) !== found.identity ||
        (path && (!previous.version || !gt(pinned.version, previous.version))))
    )
      throw new ToolError('changed')
    if (
      (action === 'install' && (path || (initial.executablePath && this.runtime.locate(id, '').path))) ||
      (action === 'update' &&
        (!path ||
          !same ||
          (!mirror && (!previous?.updateAvailable || this.inspected.get(id) !== found.identity))))
    ) {
      set({ phase: 'idle' })
      this.options.catalogChanged()
      throw new ToolError('changed')
    }
    if (state.guided) throw new ToolError('unsupported')
    this.fallback.set(id, found.identity)
    set({ phase: 'checking', operation: action })
    await cliUsage.exclusive(
      id,
      signal,
      () => set({ phase: 'waiting' }),
      async () => {
        signal.throwIfAborted()
        if (current().identity !== found.identity) throw new ToolError('changed')
        const release = pinned ?? (await this.runtime.getRelease(id, origin, signal))
        if (
          action === 'update' &&
          ((!mirror && release.version !== previous?.latest) || (await version()) !== previous?.version)
        ) {
          throw new ToolError('changed')
        }
        set({ phase: 'downloading' })
        await this.runtime.installRelease({
          installation: found,
          release,
          signal,
          current,
          progress: (phase, percent) => set({ phase, percent }),
          commit: async (dest) => {
            signal.throwIfAborted()
            // 最后一次读取和写入无 await，其他行刚保存的改动不会被旧快照覆盖。
            const settings = store.load({ forEditing: true })
            const config = settings.backends[id]
            if (initial.executablePath !== config.executablePath) throw new ToolError('changed')
            if (action === 'install') {
              config.enabled = true
              config.executablePath = dest
              store.save(settings)
            }
          },
        })
        if (!this.options.runtime?.locate && action === 'update' && !initial.executablePath)
          recommendExecutable(CLI_BACKEND_BINARY_NAMES[id], path)
        const next = this.runtime.locate(id, read().executablePath)
        this.inspected.set(id, next.identity)
        if (!mirror) remember(release.version, next.origin)
        else {
          delete this.cache[id]
          try {
            writeFileSync(this.cachePath, JSON.stringify(this.cache), { mode: 0o600 })
          } catch {
            /* 缓存可重建 */
          }
        }
        const updated =
          copies?.filter((row) => row.path !== next.path).map((row) => ({ ...row, recommended: false })) ?? []
        if (next.path)
          updated.unshift({
            path: next.path,
            origin: next.origin,
            version: release.version,
            recommended: false,
          })
        const best = recommendedCopy(updated)
        if (best) best.recommended = true
        set({
          phase: 'idle',
          operation: undefined,
          percent: undefined,
          origin: next.origin,
          copies: updated,
          path: next.path,
          version: release.version,
          latest: mirror ? undefined : release.version,
          updateAvailable: false,
          notice: action === 'install' ? 'installed' : 'updated',
        })
      },
    )
    this.refreshAccount(id)
    this.options.catalogChanged()
  }
}
