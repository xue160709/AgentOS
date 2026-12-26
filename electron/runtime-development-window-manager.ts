import type {
  RuntimeDevelopmentSnapshot,
  RuntimeDevelopmentWindowContext,
  RuntimeScopeId,
  SaveRuntimeDevelopmentWindowViewStateInput,
} from '../src/runtime-development-contract'
import type { RendererCapabilityRegistry, RuntimeDevelopmentCapability } from './project-chat-ipc'
import type { RuntimeDevelopmentAuthority } from './runtime-development-coordinator'
import type { RuntimeDevelopmentViewStateStore } from './runtime-development-view-state-store'
import type { EditorReturnStatus } from '../src/desktop-api'

export type RuntimeDevelopmentWindowWebContents = { id: number; on(event: 'destroyed', listener: () => void): void }
export type RuntimeDevelopmentWindow = {
  webContents: RuntimeDevelopmentWindowWebContents
  loadURL(url: string): Promise<void>
  show(): void
  focus(): void
  isMinimized?(): boolean
  restore?(): void
  isDestroyed(): boolean
  destroy(): void
  getBounds?(): { x: number; y: number; width: number; height: number }
  isVisible?(): boolean
  isFocused?(): boolean
  on(event: 'focus' | 'show' | 'hide' | 'blur' | 'close' | 'closed', listener: (event?: { preventDefault(): void }) => void): void
}

export type RuntimeDevelopmentWindowCreationOptions = {
  title: string
  show?: boolean
  width: number
  height: number
  x?: number
  y?: number
  minWidth: number
  minHeight: number
  webPreferences: {
    preload: string
    contextIsolation: true
    nodeIntegration: false
    sandbox: true
    additionalArguments: ['--agentos-window-kind=runtime-development']
  }
}

export type RuntimeDevelopmentWindowPreparation = {
  context: Omit<RuntimeDevelopmentWindowContext, 'development'>
  authority: RuntimeDevelopmentAuthority
  action: 'open' | 'reenter' | 'reuse-session'
}

export type RuntimeDevelopmentWindowManagerOptions = {
  createWindow(options: RuntimeDevelopmentWindowCreationOptions): RuntimeDevelopmentWindow
  rendererEntry: string
  preloadPath: string
  capabilities: RendererCapabilityRegistry
  viewStateStore: Pick<RuntimeDevelopmentViewStateStore, 'get' | 'save' | 'flush' | 'resolveBounds'>
  prepare(runtimeScopeId: RuntimeScopeId): Promise<RuntimeDevelopmentWindowPreparation>
  activate(preparation: RuntimeDevelopmentWindowPreparation): Promise<RuntimeDevelopmentSnapshot | null>
  snapshot(runtimeScopeId: RuntimeScopeId): RuntimeDevelopmentSnapshot | undefined
  resumeActiveWindow(authority: RuntimeDevelopmentAuthority): RuntimeDevelopmentSnapshot | null
  onSelectThread(webContentsId: number, authority: RuntimeDevelopmentAuthority, threadId?: string): void
  requestExit(authority: RuntimeDevelopmentAuthority): void
  onCapabilityRegistered?(capability: RuntimeDevelopmentCapability): void
  onWindowState?(webContentsId: number, state: { visible: boolean; focused: boolean }): void
  editTitle?: () => string
  onRepair?(id: number, authority: RuntimeDevelopmentAuthority, brief: NonNullable<RuntimeDevelopmentWindowContext['repair']>): void
  onActivated?(webContentsId: number, snapshot: RuntimeDevelopmentSnapshot): void
  onWindowCleanup(webContentsId: number): void
}

// 只通知发起本次新窗口的调用者，复用窗口的请求不会取得它的清理权限。
type CreatedWindowHook = (window: RuntimeDevelopmentWindow, authority: RuntimeDevelopmentAuthority) => void

type WindowEntry = {
  runtimeScopeId: RuntimeScopeId
  window: RuntimeDevelopmentWindow
  webContentsId: number
  authority: RuntimeDevelopmentAuthority
  context: RuntimeDevelopmentWindowContext
  closeRequested: boolean
  closing?: Promise<void>
  cleaned: boolean
}

type EditorSource = { webContentsId: number; selectedThreadId?: string }
type Recovery = { authority: RuntimeDevelopmentAuthority; source?: EditorSource; current: () => boolean }

function sameSession(current: RuntimeDevelopmentAuthority | undefined, expected: RuntimeDevelopmentAuthority): boolean {
  return current?.runtimeScopeId === expected.runtimeScopeId && current.routeGeneration === expected.routeGeneration &&
    current.developmentGeneration === expected.developmentGeneration
}

function focusWindow(window: RuntimeDevelopmentWindow): void {
  if (window.isMinimized?.()) window.restore?.()
  window.show()
  window.focus()
}

function logFlushFailure(): void {
  console.warn('[runtime-development/window]', { code: 'view-state-flush-failed' })
}

function inactiveStatus(snapshot: RuntimeDevelopmentSnapshot): EditorReturnStatus {
  if (snapshot.errorCode || snapshot.phase === 'needs_attention' || snapshot.phase === 'preview_update_failed') return 'unavailable'
  if (snapshot.phase === 'saving' || snapshot.phase === 'exit_requested') return 'finishing'
  return 'ended'
}

/** One Runtime scope owns one native window and one capability generation at a time. */
export class RuntimeDevelopmentWindowManager {
  private readonly windows = new Map<RuntimeScopeId, WindowEntry>()
  private readonly opening = new Map<RuntimeScopeId, Promise<{ window: RuntimeDevelopmentWindow; context: RuntimeDevelopmentWindowContext }>>()

  constructor(private readonly options: RuntimeDevelopmentWindowManagerOptions) {}

  async open(runtimeScopeId: RuntimeScopeId, repair?: RuntimeDevelopmentWindowContext['repair'], created?: CreatedWindowHook): Promise<{ window: RuntimeDevelopmentWindow; context: RuntimeDevelopmentWindowContext }> {
    // Double clicks can arrive before prepare() has created a BrowserWindow.
    // Wait for capability activation before routing a follow-up brief.
    const pending = this.opening.get(runtimeScopeId)
    if (pending) {
      const opened = await pending
      if (!repair || opened.context.repair?.id === repair.id) return opened
      if (this.windows.get(runtimeScopeId)?.window !== opened.window) throw new Error('runtime-window-closing')
    }
    const current = this.windows.get(runtimeScopeId)
    if (current && !current.window.isDestroyed()) {
      if (current.closeRequested) throw new Error('runtime-window-closing')
      if (repair) {
        current.context = { ...current.context, repair }
        this.options.onRepair?.(current.webContentsId, current.authority, repair)
      }
      focusWindow(current.window)
      return { window: current.window, context: current.context }
    }
    if (current) this.cleanup(current)
    const operation = this.create(runtimeScopeId, repair, created)
    this.opening.set(runtimeScopeId, operation)
    try {
      return await operation
    } finally {
      if (this.opening.get(runtimeScopeId) === operation) this.opening.delete(runtimeScopeId)
    }
  }

  /** 返回只聚焦原窗口。原窗口已关闭时，只能为仍在运行的同一任务恢复视图。 */
  async resume(authority: RuntimeDevelopmentAuthority, source?: EditorSource, valid = () => true): Promise<EditorReturnStatus> {
    const scope = authority.runtimeScopeId
    const current = () => valid() && sameSession(this.options.snapshot(scope), authority)
    const closing = this.windows.get(scope)?.closing
    if (closing) await closing
    if (!current()) return 'stale'
    const snapshot = this.options.snapshot(scope)!
    if (snapshot.phase === 'closed') return inactiveStatus(snapshot)
    const pending = this.opening.get(scope)
    if (pending) {
      const opened = await pending
      return current() && this.windows.get(scope)?.window === opened.window ? 'focused' : 'stale'
    }
    const entry = this.windows.get(scope)
    if (entry && this.isCurrent(entry)) {
      if (!sameSession(entry.authority, authority) || (source && source.webContentsId !== entry.webContentsId)) return 'stale'
      if (source) this.options.onSelectThread(entry.webContentsId, authority, source.selectedThreadId)
      focusWindow(entry.window)
      return 'focused'
    }
    if (!snapshot.activeRunCount && !snapshot.waitingPromptCount) return inactiveStatus(snapshot)
    const stillRunning = () => {
      const latest = this.options.snapshot(scope)
      return current() && Boolean(latest?.activeRunCount || latest?.waitingPromptCount)
    }
    const operation = this.create(scope, undefined, undefined, { authority, source, current: stillRunning })
    this.opening.set(scope, operation)
    try {
      await operation
      return 'focused'
    } catch {
      if (!current()) return 'stale'
      const latest = this.options.snapshot(scope)
      return latest && !latest.activeRunCount && !latest.waitingPromptCount ? inactiveStatus(latest) : 'unavailable'
    } finally {
      if (this.opening.get(scope) === operation) this.opening.delete(scope)
    }
  }

  private async create(runtimeScopeId: RuntimeScopeId, repair?: RuntimeDevelopmentWindowContext['repair'], created?: CreatedWindowHook, recovery?: Recovery) {
    const preparation = await this.options.prepare(runtimeScopeId)
    if (repair) preparation.context = { ...preparation.context, repair }
    if (recovery) {
      if (!recovery.current() || !sameSession(preparation.authority, recovery.authority)) throw new Error('runtime-window-stale')
      if (recovery.source) await this.saveViewState(runtimeScopeId, { patch: { selectedThreadId: recovery.source.selectedThreadId } })
    }
    const viewState = await this.options.viewStateStore.get(runtimeScopeId)
    if (recovery && !recovery.current()) throw new Error('runtime-window-stale')
    const bounds = this.options.viewStateStore.resolveBounds(viewState.bounds)
    const title = `${preparation.context.runtimeName} · ${preparation.context.ownerLabel} · ${this.options.editTitle?.() ?? 'Runtime 开发'} · AgentOS`
    const window = this.options.createWindow({
      ...(recovery ? { show: false } : {}),
      title, width: bounds.width, height: bounds.height, x: bounds.x, y: bounds.y, minWidth: 720, minHeight: 560,
      webPreferences: { preload: this.options.preloadPath, contextIsolation: true, nodeIntegration: false, sandbox: true, additionalArguments: ['--agentos-window-kind=runtime-development'] },
    })
    // closed 回调执行时 BrowserWindow 可能已经销毁，提前保存清理所需的身份。
    const entry: WindowEntry = { runtimeScopeId, window, webContentsId: window.webContents.id, authority: preparation.authority, context: preparation.context, closeRequested: false, cleaned: false }
    this.windows.set(runtimeScopeId, entry)
    if (!this.registerCapability(entry)) {
      this.cleanupAndDestroy(entry)
      throw new Error('runtime-development-window-capability-invalid')
    }
    const reportState = () => this.options.onWindowState?.(window.webContents.id, { visible: window.isVisible?.() ?? true, focused: window.isFocused?.() ?? false })
    window.on('focus', reportState)
    window.on('show', reportState)
    window.on('hide', reportState)
    window.on('blur', () => { void this.flush(entry).catch(logFlushFailure); reportState() })
    window.on('close', (event) => this.nativeClose(entry, event))
    window.on('closed', () => this.windowGone(entry))
    window.webContents.on('destroyed', () => this.windowGone(entry))
    try {
      await window.loadURL(runtimeDevelopmentWindowUrl(this.options.rendererEntry, runtimeScopeId))
      if (!this.isCurrent(entry)) throw new Error('runtime-development-window-stale-before-activation')
      // 加载期间可能已结束。恢复不能进入普通 open/reenter 分支重新启动任务或网页。
      const development = recovery
        ? recovery.current() && this.options.resumeActiveWindow(recovery.authority)
        : await this.options.activate(preparation)
      if (!development) throw new Error('runtime-development-window-activation-failed')
      if (development.runtimeScopeId !== runtimeScopeId || development.routeGeneration !== preparation.authority.routeGeneration || development.developmentGeneration < preparation.authority.developmentGeneration) throw new Error('runtime-development-window-stale-after-activation')
      entry.authority = { runtimeScopeId, routeGeneration: development.routeGeneration, developmentGeneration: development.developmentGeneration }
      // activate() 可能更新会话代号，此时窗口也可能恰好已经被用户关闭。
      created?.(window, entry.authority)
      if (!this.isCurrent(entry)) throw new Error('runtime-development-window-stale-after-activation')
      entry.context = { ...preparation.context, scopeAvailable: preparation.context.scopeAvailable, development }
      if (!this.registerCapability(entry)) throw new Error('runtime-development-window-capability-refresh-failed')
      this.options.onActivated?.(window.webContents.id, development)
      if (recovery) focusWindow(window)
      reportState()
      return { window, context: entry.context }
    } catch (error) {
      // 恢复后若窗口未能显示，仍由原任务正常收尾，不能留下没有窗口的活跃占用。
      if (recovery && entry.context.development && this.isCurrent(entry)) this.beginClose(entry)
      this.cleanupAndDestroy(entry)
      throw error
    }
  }

  get(runtimeScopeId: RuntimeScopeId): RuntimeDevelopmentWindow | undefined { return this.windows.get(runtimeScopeId)?.window }
  contextFor(webContentsId: number): RuntimeDevelopmentWindowContext | null { return [...this.windows.values()].find((entry) => !entry.cleaned && entry.window.webContents.id === webContentsId)?.context ?? null }

  async saveViewState(runtimeScopeId: RuntimeScopeId, input: SaveRuntimeDevelopmentWindowViewStateInput) { return this.options.viewStateStore.save(runtimeScopeId, input) }

  async close(runtimeScopeId: RuntimeScopeId, expectedWindow?: RuntimeDevelopmentWindow): Promise<boolean> {
    const entry = this.windows.get(runtimeScopeId)
    if (!entry || entry.window.isDestroyed() || (expectedWindow && entry.window !== expectedWindow)) return false
    await this.closeEntry(entry)
    return true
  }

  dispose(): void { for (const entry of [...this.windows.values()]) this.cleanupAndDestroy(entry) }

  private nativeClose(entry: WindowEntry, event?: { preventDefault(): void }): void {
    if (entry.cleaned || entry.window.isDestroyed()) return
    event?.preventDefault()
    if (entry.closeRequested) return
    void this.closeEntry(entry).catch(logFlushFailure)
  }

  private closeEntry(entry: WindowEntry): Promise<void> {
    if (entry.closing) return entry.closing
    this.beginClose(entry)
    // 等待视图写入后再销毁。此时的返回请求必须等待该窗口清理完成，不能聚焦将被销毁的对象。
    entry.closing = this.flush(entry).finally(() => { if (!entry.window.isDestroyed()) entry.window.destroy() })
    return entry.closing
  }

  private beginClose(entry: WindowEntry): void {
    if (entry.closeRequested) return
    entry.closeRequested = true
    this.options.onWindowState?.(entry.webContentsId, { visible: false, focused: false })
    this.options.requestExit(entry.authority)
  }

  private windowGone(entry: WindowEntry): void {
    if (entry.cleaned) return
    // A renderer-initiated window.close() can destroy the web contents without
    // dispatching the cancellable BrowserWindow close event. Use only the IDs
    // captured on activation: BrowserWindow may already throw on property access.
    if (!entry.closeRequested && entry.context.development && this.windows.get(entry.runtimeScopeId) === entry) {
      console.info('[runtime-development/window]', { code: 'editor-renderer-closed' })
      this.beginClose(entry)
    }
    this.cleanup(entry)
  }

  private async flush(entry: WindowEntry): Promise<void> {
    try {
      const bounds = entry.window.getBounds?.()
      if (bounds) await this.options.viewStateStore.save(entry.runtimeScopeId, { patch: { bounds } })
      await this.options.viewStateStore.flush()
    } catch {
      // 窗口位置写入失败不能卡住关闭，也不能留下已失效的窗口权限。
      console.error('[runtime-development/window]', { code: 'window-bounds-save-failed' })
    }
  }

  private registerCapability(entry: WindowEntry): boolean {
    const capability = this.options.capabilities.registerRuntimeDevelopmentWindow(entry.window.webContents.id, entry.runtimeScopeId, entry.authority.routeGeneration, entry.authority.developmentGeneration)
    if (!capability) return false
    this.options.onCapabilityRegistered?.(capability)
    return true
  }

  private cleanup(entry: WindowEntry): void {
    if (entry.cleaned) return
    entry.cleaned = true
    if (this.windows.get(entry.runtimeScopeId) === entry) this.windows.delete(entry.runtimeScopeId)
    this.options.onWindowCleanup(entry.webContentsId)
  }

  private cleanupAndDestroy(entry: WindowEntry): void {
    this.cleanup(entry)
    if (!entry.window.isDestroyed()) entry.window.destroy()
  }

  private isCurrent(entry: WindowEntry): boolean {
    return !entry.cleaned && !entry.closeRequested && !entry.window.isDestroyed() && this.windows.get(entry.runtimeScopeId) === entry
  }
}

export function runtimeDevelopmentWindowUrl(rendererEntry: string, runtimeScopeId: RuntimeScopeId): string {
  const url = new URL(rendererEntry)
  url.searchParams.set('window-kind', 'runtime-development')
  // 仅用于 renderer 显示路由；Main 注册的 webContents capability 才是 authority。
  url.searchParams.set('runtimeScopeId', runtimeScopeId)
  return url.toString()
}
