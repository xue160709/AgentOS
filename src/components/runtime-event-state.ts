import type { RuntimeEvent, RuntimeSnapshot, WorkspaceTab } from './types'
import type { ProjectChatRuntimeEditSnapshot } from '../project-chat-contract'
import type { RuntimeCreationErrorCode, RuntimeDevelopmentErrorCode, RuntimeDevelopmentSnapshot } from '../runtime-development-contract'

export const RUNTIME_EVENT_BATCH_WINDOW_MS = 75
export const MAX_RUNTIME_LOG_LINES = 160
export const MAX_QUEUED_RUNTIME_LOG_EVENTS = 160

export type RuntimeStateMap = Record<string, RuntimeSnapshot>

/**
 * Whether a Preview can be shown for this snapshot. Main may record the dev
 * server's own URL while the Runtime is still `starting`, so readiness must be
 * derived from status as well as the URL — the caller re-creates the Preview
 * when this flips, not when the URL changes.
 */
export function runtimePreviewReady(runtime?: RuntimeSnapshot | null): boolean {
  if (!runtime) return false
  if (runtime.mode === 'static') {
    return runtime.status !== 'stopped'
      && Boolean(runtime.previewUrl)
      && ['ready', 'stale', 'building', 'build_failed'].includes(runtime.buildStatus ?? runtime.status)
  }
  return runtime.status === 'running' && Boolean(runtime.readyUrl)
}

/**
 * What the workbench shows (`C-RSM-504/506`, design.md Revision 5 §6). The
 * normal states carry no actions; only an abnormal state names one recovery.
 * The project-home card keeps its own projection (`runtimeServeStatus`).
 */
export type RuntimeWorkbenchState =
  | { kind: 'preparing'; firstBuild: boolean }
  | { kind: 'viewing' }
  | { kind: 'updating'; pageVisible: boolean }
  | { kind: 'update-failed'; reason?: string }
  | { kind: 'open-failed'; reason?: string }
  | { kind: 'preview-failed' }
  | { kind: 'trust-required' }
  | { kind: 'not-ready' }
  | { kind: 'path-missing' }
  | { kind: 'stopped' }

export function runtimeWorkbenchState(runtime?: RuntimeSnapshot | null): RuntimeWorkbenchState {
  if (!runtime) return { kind: 'preparing', firstBuild: false }
  if (runtime.status === 'path_missing' || runtime.errorCode === 'path-missing') return { kind: 'path-missing' }
  if (runtime.errorCode === 'trust-required') return { kind: 'trust-required' }
  // Tier ③ → ②: no page was built, so the server is being started next.
  // Checked before `stopped`: the static attempt is stopped on the way.
  if (runtime.errorCode === 'build-produces-no-artifact') return { kind: 'preparing', firstBuild: false }
  // A start that failed is stopped right after; keep telling why.
  if (runtime.status === 'stopped' && (runtime.stopReason === 'error' || runtime.stopReason === 'crash')) return { kind: 'open-failed', reason: runtime.detail }
  if (runtime.status === 'stopped') return { kind: 'stopped' }
  if (runtimePreviewReady(runtime)) {
    if (runtime.previewStatus === 'failed' || runtime.previewStatus === 'degraded') return { kind: 'preview-failed' }
    if (runtime.buildStatus === 'building') return { kind: 'updating', pageVisible: true }
    if (runtime.buildStatus === 'build_failed') return { kind: 'update-failed', reason: runtime.detail }
    return { kind: 'viewing' }
  }
  if (runtime.status === 'failed' || runtime.status === 'degraded' || runtime.buildStatus === 'build_failed' || runtime.status === 'build_failed') {
    return { kind: 'open-failed', reason: runtime.detail }
  }
  if (runtime.status === 'build_required' || runtime.buildStatus === 'build_required') return { kind: 'not-ready' }
  // A served bundle restarting after its rebuild is still the update, not a first open.
  if (runtime.mode === 'development' && runtime.buildStatus === 'building') return { kind: 'updating', pageVisible: false }
  return { kind: 'preparing', firstBuild: runtime.buildStatus === 'building' && !runtime.artifactId }
}

/** Abnormal states are the only ones that expose troubleshooting actions (`C-RSM-505`). */
export function runtimeNeedsTroubleshooting(runtime?: RuntimeSnapshot | null): boolean {
  const kind = runtimeWorkbenchState(runtime).kind
  return kind !== 'preparing' && kind !== 'viewing' && kind !== 'updating'
}

/** 仅用于用户主动点开标签。切页和恢复不能打断修改、重启可用页面或替用户授权。 */
export function workbenchOpenAction(runtime: RuntimeSnapshot | undefined, trusted: boolean, edit?: RuntimeDevelopmentSnapshot) {
  if (edit && edit.phase !== 'closed' && edit.phase !== 'preview_update_failed') return 'show'
  const { kind } = runtimeWorkbenchState(runtime)
  if (!trusted || kind === 'path-missing' || kind === 'trust-required') return 'locate'
  // A completed, failed build is evidence the page needs attention. Reading the
  // notification must not silently repeat it before the user can see why.
  if (runtime?.buildStatus === 'build_failed') return 'show'
  if (!runtime || kind === 'stopped' || kind === 'not-ready' || kind === 'open-failed') return 'start'
  return 'show'
}

/** Keep a single obvious action: browsing offers editing, a problem offers recovery. */
export function workbenchToolbar(runtime?: RuntimeSnapshot | null, edit?: RuntimeDevelopmentSnapshot) {
  const { kind } = runtimeWorkbenchState(runtime)
  const editing = Boolean(edit && edit.phase !== 'closed' && edit.phase !== 'preview_update_failed')
  return {
    navigate: runtimePreviewReady(runtime) && kind !== 'preview-failed',
    edit: editing || kind === 'viewing',
    refresh: kind === 'viewing' && !editing,
    editing,
  }
}

export type WorkbenchNotices = Record<string, 'preparing' | 'updating' | 'attention' | 'ready'>

/** 仅在后台完成时记住提示，不把启动时读到的每个健康页面都标为新消息。 */
export function nextWorkbenchNotices(
  previous: WorkbenchNotices, tabs: WorkspaceTab[], states: RuntimeStateMap, visibleTabId?: string,
): WorkbenchNotices {
  const next: WorkbenchNotices = {}
  for (const tab of tabs) {
    const runtime = states[tab.runtimeDefinitionId]
    if (!runtime) continue
    const { kind } = runtimeWorkbenchState(runtime)
    const before = previous[tab.id]
    if (kind === 'preparing' || kind === 'updating') next[tab.id] = kind
    else if (kind === 'viewing') {
      if (tab.id !== visibleTabId && (before === 'preparing' || before === 'updating' || before === 'ready')) next[tab.id] = 'ready'
    } else if (kind !== 'stopped' && kind !== 'not-ready') next[tab.id] = 'attention'
  }
  return Object.keys(next).length === Object.keys(previous).length && Object.keys(next).every(id => next[id] === previous[id]) ? previous : next
}

/**
 * Snapshots reach the renderer both as events and as IPC replies, so an older
 * snapshot of the same Runtime instance can arrive after a newer one. Reject
 * older generations, a different instance within the same generation, and
 * an earlier `updatedAt` of the same instance.
 */
export function isStaleRuntimeSnapshot(previous: RuntimeSnapshot | undefined, incoming: RuntimeSnapshot): boolean {
  if (!previous) return false
  if (incoming.generation < previous.generation) return true
  if (incoming.generation > previous.generation) return false
  if (incoming.runtimeId !== previous.runtimeId) return true
  return incoming.updatedAt < previous.updatedAt
}
export type RuntimeDevelopmentStateMap = Record<string, RuntimeDevelopmentSnapshot>

/**
 * One shared, user-facing projection of Main's edit-session snapshot.
 * Copy is localized by the caller: these strings reach both the workbench
 * toolbar and the project window, so they must not be hardcoded here.
 */
export function runtimeEditStatus(
  t: (path: string, params?: Record<string, string | number>) => string,
  edit?: ProjectChatRuntimeEditSnapshot,
): { message: string; alert?: true; busy?: true } | null {
  if (!edit) return null
  if (edit.failedOrCancelledAfterMutation) return { message: t('runtime.editFailed'), alert: true }
  if (edit.buildOperationId || edit.settleOperationId) return { message: t('runtime.editSaving'), busy: true }
  if (edit.activeAgentLeaseCount > 0) {
    return { message: t('runtime.editActive', { n: Math.max(1, edit.potentialRunCount) }), busy: true }
  }
  return null
}

export type RuntimeDevelopmentUiState = {
  message: string
  alert?: true
  busy?: true
  action: 'open' | 'end'
  actionLabel: string
  actionDisabled: boolean
}

export type RuntimeServeUiState = {
  message: string
  alert?: true
  busy?: true
  /** Primary Runtime-side action this state offers, if any. */
  action?: 'start' | 'update' | 'retry'
  actionLabel?: string
}

/**
 * The Runtime's own state, kept separate from the development session state
 * (`C-RSM-407`). A card shows both: "how this page is served right now" and
 * "what the AI session is doing". Neither may replace the other.
 */
export function runtimeServeStatus(
  t: (path: string, params?: Record<string, string | number>) => string,
  runtime?: RuntimeSnapshot | null,
): RuntimeServeUiState {
  const status = runtime?.status ?? 'stopped'
  if (!runtime || status === 'stopped') {
    return { message: t('runtime.serveStopped'), action: 'start', actionLabel: t('runtime.startRuntime') }
  }
  if (status === 'path_missing') return { message: t('runtime.runtimePathMissing'), alert: true }
  if (status === 'failed') {
    return { message: t('runtime.runtimeFailed'), alert: true, action: 'retry', actionLabel: t('runtime.startRuntime') }
  }
  if (runtime.mode === 'static') {
    const buildStatus = runtime.buildStatus ?? 'idle'
    if (buildStatus === 'building') return { message: t('runtime.serveBuilding'), busy: true }
    // `C-RSM-402` tier ③ reached through an explicit build: the page simply
    // cannot have a saved preview, so say that instead of calling it a failure.
    if (runtime.errorCode === 'build-produces-no-artifact') {
      return { message: t('runtime.serveDevelopment'), action: 'start', actionLabel: t('runtime.startRuntime') }
    }
    if (buildStatus === 'build_failed') {
      // With no last-good artifact there is no previous version to keep showing.
      return { message: t(runtime.artifactId ? 'runtime.serveBuildFailed' : 'runtime.serveBuildFailedFirst'), alert: true, action: 'retry', actionLabel: t('runtime.updatePreview') }
    }
    if (buildStatus === 'build_required') {
      return { message: t('runtime.serveNotGenerated'), action: 'update', actionLabel: t('runtime.updatePreview') }
    }
    return runtime.stale
      ? { message: t('runtime.serveArtifactStale'), action: 'update', actionLabel: t('runtime.updatePreview') }
      : { message: t('runtime.serveArtifact') }
  }
  if (status === 'degraded') return { message: t('runtime.runtimeDegraded'), alert: true }
  if (status === 'running') {
    // A borrowed Runtime is running, but not by this definition: say whose
    // instance it is instead of implying this view owns the process.
    return runtime.sharedRootRuntime
      ? { message: t('runtime.serveShared', { name: runtime.sharedRootRuntime.name }) }
      : { message: t('runtime.serveDevelopment') }
  }
  return { message: t('runtime.serveDevelopmentStarting'), busy: true }
}

/**
 * Main's RuntimeDevelopmentSnapshot is the sole phase authority. Components
 * may localize this projection but must not combine Runtime/Run state to guess
 * whether development is active, saving, stale, or waiting for attention.
 */
export function runtimeDevelopmentStatus(
  t: (path: string, params?: Record<string, string | number>) => string,
  snapshot?: RuntimeDevelopmentSnapshot,
): RuntimeDevelopmentUiState {
  if (!snapshot) {
    return { message: t('runtime.developmentIdle'), action: 'open', actionLabel: t('runtime.modifyWithAi'), actionDisabled: false }
  }
  const action = snapshot.canEnd ? 'end' : 'open'
  const actionLabel = t(action === 'end' ? 'runtime.endModification'
    : snapshot.activeRunCount || snapshot.waitingPromptCount ? 'runtime.resumeModification' : 'runtime.modifyWithAi')
  const actionDisabled = action === 'end' ? !snapshot.canEnd : snapshot.phase === 'saving' && !snapshot.canReopen
  if (snapshot.errorCode) {
    return { message: t(runtimeDevelopmentErrorMessageKey(snapshot.errorCode)), alert: true, action, actionLabel, actionDisabled }
  }
  if (snapshot.phase === 'opening') return { message: t('runtime.developmentOpening'), busy: true, action, actionLabel, actionDisabled }
  if (snapshot.phase === 'live') {
    return { message: snapshot.activeRunCount > 0 ? t('runtime.developmentEditing') : t('runtime.developmentLive'), busy: snapshot.activeRunCount > 0 ? true : undefined, action, actionLabel, actionDisabled }
  }
  if (snapshot.phase === 'exit_requested') return { message: snapshot.activeRunCount > 0 ? t('runtime.developmentFinishing') : t('runtime.developmentEnding'), busy: true, action, actionLabel, actionDisabled }
  if (snapshot.phase === 'saving') return { message: t('runtime.developmentSaving'), busy: true, action, actionLabel, actionDisabled }
  if (snapshot.phase === 'needs_attention') return { message: snapshot.waitingPromptCount > 0 ? t('runtime.developmentNeedsConfirmation') : t('runtime.developmentNeedsAttention'), alert: true, action, actionLabel, actionDisabled }
  if (snapshot.phase === 'preview_update_failed') return { message: t('runtime.developmentPreviewFailed'), alert: true, action, actionLabel, actionDisabled }
  return { message: t('runtime.developmentEnded'), action, actionLabel, actionDisabled }
}

export function runtimeDevelopmentErrorMessageKey(code: RuntimeDevelopmentErrorCode | RuntimeCreationErrorCode): string {
  const keys: Record<RuntimeDevelopmentErrorCode | RuntimeCreationErrorCode, string> = {
    'runtime-creation-model-unavailable': 'runtime.creationModelUnavailable',
    'runtime-creation-read-only': 'runtime.creationReadOnly',
    'runtime-creation-project-busy': 'runtime.creationProjectBusy',
    'runtime-creation-rejected': 'runtime.creationRejected',
    'runtime-creation-cancelled': 'runtime.creationCancelled',
    'runtime-development-conflict': 'runtime.developmentConflict',
    'runtime-development-busy': 'runtime.developmentBusy',
    'runtime-scope-stale': 'runtime.developmentStale',
    'runtime-root-missing': 'runtime.developmentRootMissing',
    'runtime-trust-required': 'runtime.developmentTrustRequired',
    'runtime-live-preview-unavailable': 'runtime.developmentLiveUnavailable',
    'runtime-save-unavailable': 'runtime.developmentSaveUnavailable',
    'runtime-save-timeout': 'runtime.developmentSaveTimeout',
    'runtime-build-failed': 'runtime.developmentPreviewFailed',
  }
  return keys[code]
}

/** Route + development generation fence for main-window late events. */
export function applyRuntimeDevelopmentSnapshot(
  current: RuntimeDevelopmentStateMap,
  incoming: RuntimeDevelopmentSnapshot,
): RuntimeDevelopmentStateMap {
  const previous = current[incoming.runtimeScopeId]
  if (previous && incoming.routeGeneration < previous.routeGeneration) return current
  if (previous && incoming.routeGeneration === previous.routeGeneration && incoming.developmentGeneration < previous.developmentGeneration) return current
  return { ...current, [incoming.runtimeScopeId]: incoming }
}

/**
 * Runtime log events are high-frequency and do not need to make the shell
 * render synchronously. All other events carry a state transition and must be
 * committed immediately by the batcher.
 */
export function isPureRuntimeLogEvent(event: RuntimeEvent): boolean {
  return event.type === 'log' && event.line !== undefined
}

/**
 * Apply one event while retaining the existing runtime identity/generation
 * guard and keeping preview health separate from the managed process state.
 */
export function applyRuntimeEvent(current: RuntimeStateMap, event: RuntimeEvent): RuntimeStateMap {
  const runtimeDefinitionId = event.runtimeDefinitionId
  if (!runtimeDefinitionId) return current

  const latest = current[runtimeDefinitionId]
  if (latest && event.generation < latest.generation) return current
  if (latest && event.runtimeId !== latest.runtimeId && event.generation === latest.generation) return current
  // Fields are inherited only within one Runtime instance. A new generation
  // must not show the previous one's failure or build state while it starts.
  const previous = latest && latest.runtimeId === event.runtimeId && latest.generation === event.generation ? latest : undefined
  if (previous && event.timestamp < previous.updatedAt && event.type !== 'log') return current
  const healthy = event.phase !== 'preview' && event.type !== 'log' &&
    (event.status === 'running' || event.status === 'ready' || event.status === 'starting' || event.status === 'building') &&
    event.buildStatus !== 'build_failed'

  const next: RuntimeSnapshot = {
    runtimeDefinitionId,
    runtimeId: event.runtimeId,
    generation: event.generation,
    // Preview failures are view-level health and must not turn a live
    // managed process into a runtime failure.
    status: event.phase === 'preview' ? previous?.status ?? 'running' : event.status,
    mode: event.mode ?? previous?.mode,
    buildStatus: event.buildStatus ?? previous?.buildStatus,
    artifactId: event.artifactId ?? previous?.artifactId,
    buildId: event.buildId ?? previous?.buildId,
    operationId: event.operationId ?? previous?.operationId,
    stale: event.stale ?? previous?.stale,
    lastBuildAt: event.lastBuildAt ?? previous?.lastBuildAt,
    previewUrl: event.previewUrl ?? previous?.previewUrl,
    readyUrl: event.readyUrl ?? previous?.readyUrl,
    port: event.port ?? previous?.port,
    restartAttempt: previous?.restartAttempt ?? 0,
    startedAt: previous?.startedAt,
    updatedAt: Math.max(previous?.updatedAt ?? 0, event.timestamp),
    phase: event.phase ?? previous?.phase,
    errorCode: event.errorCode ?? (healthy ? undefined : previous?.errorCode),
    stopReason: event.status === 'stopped' ? event.stopReason ?? previous?.stopReason : undefined,
    detail: event.detail ?? (healthy ? undefined : previous?.detail),
    previewStatus: event.phase === 'preview' ? event.previewStatus : previous?.previewStatus,
    // Sharing is a property of the event's own runtime identity: never
    // inherited, so leaving a shared root clears the label immediately.
    sharedRootRuntime: event.sharedRootRuntime,
    logs: event.line !== undefined
      ? [...(previous?.logs ?? []).slice(-(MAX_RUNTIME_LOG_LINES - 1)), `[${event.stream ?? 'runtime'}] ${event.line}`]
      : previous?.logs,
  }

  return { ...current, [runtimeDefinitionId]: next }
}

/** Apply a batch in arrival order so queued logs cannot overtake a status event. */
export function applyRuntimeEvents(current: RuntimeStateMap, events: readonly RuntimeEvent[]): RuntimeStateMap {
  let next = current
  for (const event of events) next = applyRuntimeEvent(next, event)
  return next
}

type RuntimeEventTimer = ReturnType<typeof setTimeout>

type RuntimeEventBatcherOptions = {
  commit: (events: RuntimeEvent[]) => void
  schedule?: (callback: () => void, delayMs: number) => RuntimeEventTimer
  cancel?: (timer: RuntimeEventTimer) => void
  windowMs?: number
}

/**
 * Small renderer-side queue for runtime events. Status transitions flush the
 * pending log queue synchronously in the same commit, preserving event order.
 */
export class RuntimeEventBatcher {
  private readonly commit: (events: RuntimeEvent[]) => void
  private readonly schedule: (callback: () => void, delayMs: number) => RuntimeEventTimer
  private readonly cancel: (timer: RuntimeEventTimer) => void
  private readonly windowMs: number
  private queuedLogs: RuntimeEvent[] = []
  private timer: RuntimeEventTimer | undefined
  private disposed = false

  constructor(options: RuntimeEventBatcherOptions) {
    this.commit = options.commit
    this.schedule = options.schedule ?? ((callback, delayMs) => globalThis.setTimeout(callback, delayMs))
    this.cancel = options.cancel ?? ((timer) => globalThis.clearTimeout(timer))
    this.windowMs = options.windowMs ?? RUNTIME_EVENT_BATCH_WINDOW_MS
  }

  handle(event: RuntimeEvent): void {
    if (this.disposed) return

    if (isPureRuntimeLogEvent(event)) {
      this.queuedLogs.push(event)
      if (this.queuedLogs.length > MAX_QUEUED_RUNTIME_LOG_EVENTS) {
        this.queuedLogs.splice(0, this.queuedLogs.length - MAX_QUEUED_RUNTIME_LOG_EVENTS)
      }
      if (this.timer === undefined) {
        this.timer = this.schedule(() => this.flush(), this.windowMs)
      }
      return
    }

    // A state transition is latency-sensitive. Include queued logs in the
    // same ordered commit and cancel the delayed timer before committing.
    this.commitPending(event)
  }

  flush(): void {
    if (this.disposed) return
    this.commitPending()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.timer !== undefined) {
      this.cancel(this.timer)
      this.timer = undefined
    }
    this.queuedLogs = []
  }

  private commitPending(nextEvent?: RuntimeEvent): void {
    if (this.disposed) return
    if (this.timer !== undefined) {
      this.cancel(this.timer)
      this.timer = undefined
    }

    const events = this.queuedLogs
    this.queuedLogs = []
    if (nextEvent) events.push(nextEvent)
    if (events.length > 0) this.commit(events)
  }
}
