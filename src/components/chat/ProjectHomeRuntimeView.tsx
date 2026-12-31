import { useVoiceState, useWorkspaceVoice, voiceEdit, voiceShown } from '../../multimodal/workspace-voice'
import { useRef, useState } from 'react'
import { useI18n } from '../../i18n/i18n'
import type { RuntimeDefinition, RuntimeServeOverride, RuntimeSnapshot, WorkspaceProject } from '../types'
import { RuntimePreview } from '../RuntimePreview'
import { ResizableRuntimePreview } from '../ResizableRuntimePreview'
import { runtimeDevelopmentErrorMessageKey, runtimeDevelopmentStatus, runtimeServeStatus } from '../runtime-event-state'
import type { OpenRuntimeDevelopmentResult, RuntimeDevelopmentSnapshot } from '../../runtime-development-contract'

export type ProjectHomeRuntimeController = {
  project: WorkspaceProject
  mountId: string
  definition?: RuntimeDefinition
  runtime: RuntimeSnapshot | null
  status: 'not_initialized' | 'trust_required' | 'ready'
  runtimeRoot: string
  misplacedRuntime?: boolean
  trustRequired: boolean
  logsOpen: boolean
  onStart: () => void
  onCreate?: () => Promise<OpenRuntimeDevelopmentResult | undefined>
  onViewTask?: (threadId: string) => void
  onRefresh: () => void
  onToggleLogs: () => void
  onRestart: () => void
  onStop: () => void
  onBuild?: () => void
  onCancelBuild?: () => void
  onDevelopmentAction?: () => void
  runtimeDevelopment?: RuntimeDevelopmentSnapshot
  serveOverride?: RuntimeServeOverride
  onServeOverrideChange?: (next: RuntimeServeOverride | null) => void
}

type CreationFailure = Extract<OpenRuntimeDevelopmentResult, { ok: false }>['error']

function RuntimeCreationActions({ controller }: { controller: ProjectHomeRuntimeController }) {
  const { t } = useI18n()
  const [failure, setFailure] = useState<CreationFailure>()
  const [pending, setPending] = useState(false)
  const requesting = useRef(false)
  const editing = Boolean(controller.runtimeDevelopment && controller.runtimeDevelopment.phase !== 'closed')
  const create = async () => {
    if (requesting.current || !controller.onCreate) return
    requesting.current = true
    setPending(true)
    setFailure(undefined)
    try {
      const result = await controller.onCreate()
      if (!result) throw new Error('runtime-unavailable')
      if (!result.ok) setFailure(result.error)
    } catch {
      setFailure({ code: 'runtime-live-preview-unavailable', message: '', retryable: true })
    } finally {
      requesting.current = false
      setPending(false)
    }
  }
  const recover = async (error: CreationFailure, button: HTMLButtonElement) => {
    if (error.code === 'runtime-creation-model-unavailable') {
      window.location.hash = 'settings/general/models'
    } else if (error.code === 'runtime-creation-read-only') {
      // 只打开本项目输入框已有的权限菜单，由用户自行选择权限。
      const picker = button.closest('.chat-start-view')?.querySelector<HTMLButtonElement>('.composer-mode-button')
      picker?.focus()
      if (picker?.getAttribute('aria-expanded') !== 'true') picker?.click()
      setFailure(undefined)
    } else if (error.code === 'runtime-creation-project-busy' && error.threadId) {
      controller.onViewTask?.(error.threadId)
      setFailure(undefined)
    } else if (error.code === 'runtime-development-conflict') {
      if (requesting.current) return
      requesting.current = true
      setPending(true)
      try {
        const result = await window.desktop?.focusRuntimeDevelopmentConflict?.(error.conflictToken)
        setFailure(result?.ok ? undefined : { code: 'runtime-scope-stale', message: '', retryable: true })
      } catch {
        setFailure({ code: 'runtime-scope-stale', message: '', retryable: true })
      } finally {
        requesting.current = false
        setPending(false)
      }
    } else await create()
  }
  const label = t(pending ? 'runtime.developmentOpening' : editing ? 'runtime.creationReturn' : 'runtime.createWithAgent')
  const recoveryLabel = t(failure?.code === 'runtime-creation-model-unavailable' ? 'runtime.creationConfigure'
    : failure?.code === 'runtime-creation-project-busy' ? 'runtime.creationViewTask'
    : failure?.code === 'runtime-creation-read-only' ? 'runtime.creationReviewPermission'
    : failure?.code === 'runtime-development-conflict' ? 'runtime.switchToActiveRuntime'
    : editing ? 'runtime.creationReturn' : 'runtime.retry')
  return <>
    {controller.onCreate ? <button data-mm-label={label} data-mm-aliases="Runtime|运行时|让 AI 创建" type="button"
      className="btn btn-primary" data-testid="project-runtime-create" disabled={pending} aria-busy={pending}
      onClick={() => void create()}>{label}</button> : null}
    {failure ? <div className="project-runtime-page__failure" data-testid="project-runtime-creation-error" role="alert">
      <span>{t(runtimeDevelopmentErrorMessageKey(failure.code))}{failure.code === 'runtime-development-conflict' ? ' · ' + failure.conflictingRuntimeName : ''}</span>
      <button className="btn btn-toolbar" data-mm-label={recoveryLabel} type="button" data-testid="project-runtime-recover"
        disabled={pending} onClick={event => void recover(failure, event.currentTarget)}>{recoveryLabel}</button>
    </div> : null}
  </>
}

export function ProjectHomeRuntimeView({ controller }: { controller: ProjectHomeRuntimeController }) {
  const { t } = useI18n()
  const { project, definition, runtime } = controller
  const notInitialized = controller.status === 'not_initialized'
  const status = runtime?.status ?? 'stopped'
  const staticMode = runtime?.mode ? runtime.mode === 'static' : definition?.mode === 'static'
  const buildStatus = runtime?.buildStatus ?? (staticMode ? status : 'idle')
  const displayStatus = staticMode && !['stopped', 'failed', 'path_missing'].includes(status) ? buildStatus : status
  const canStop = staticMode ? displayStatus === 'building' : ['preparing', 'starting', 'running', 'degraded'].includes(status)
  const canRestart = Boolean(definition) && (staticMode ? status === 'stopped' || ['ready', 'stale', 'build_failed'].includes(displayStatus) : ['running', 'degraded', 'failed', 'stopped'].includes(status))
  const isBuilding = staticMode && displayStatus === 'building'
  // Borrowed Runtime: this page owns no process, so stopping only leaves it.
  const shared = runtime?.sharedRootRuntime
  const hasLastGood = Boolean(runtime?.artifactId && runtime?.previewUrl)
  const developmentStatus = runtimeDevelopmentStatus(t, controller.runtimeDevelopment)
  // Two independent facts (`C-RSM-407`): how the page is served, and what the
  // AI session is doing. The development status must not hide a stopped Runtime.
  const serveStatus = runtimeServeStatus(t, runtime)
  const serveAction = notInitialized
    ? undefined
    : serveStatus.action === 'update' || serveStatus.action === 'retry'
      ? (controller.onBuild ?? controller.onStart)
      : serveStatus.action === 'start' ? controller.onStart : undefined
  const logsOpen = useVoiceState(controller.logsOpen)
  useWorkspaceVoice(!notInitialized && [project.id, runtime?.runtimeId, controller.logsOpen], {
    runtimeLog: () => voiceEdit(project.id, () => {
      const log = document.querySelector<HTMLDetailsElement>('.project-runtime-page details')
      if (!controller.logsOpen) controller.onToggleLogs()
      else if (log) log.open = true
    }, () => logsOpen.current && voiceShown('.project-runtime-page details[open] pre')),
  }, '.project-runtime-page')
  const logs = runtime?.logs?.slice(-20) ?? []
  return <section className="project-runtime-page" data-testid="project-runtime-page" aria-labelledby="project-runtime-title">
    <header className="project-runtime-page__header">
      <div>
        <p className="eyebrow">{t('runtime.projectRuntime')}</p>
        <h2 id="project-runtime-title">{project.name}</h2>
        <p>{controller.runtimeRoot || definition?.rootPath}</p>
      </div>
      <div className="project-runtime-page__actions">
        {notInitialized ? null : <span data-testid="project-runtime-serve-status" role={serveStatus.alert ? 'alert' : 'status'} aria-busy={serveStatus.busy}>{serveStatus.message}</span>}
        {serveAction && serveStatus.actionLabel ? <button data-mm-label={serveStatus.actionLabel} type="button" className="btn btn-toolbar" data-testid="project-runtime-serve-action" onClick={serveAction}>{serveStatus.actionLabel}</button> : null}
        {controller.onDevelopmentAction || controller.onCreate ? <span data-testid="project-runtime-status" role={developmentStatus.alert ? 'alert' : 'status'} aria-busy={developmentStatus.busy}>
          {notInitialized && (!controller.runtimeDevelopment || controller.runtimeDevelopment.phase === 'closed') ? t('runtime.notInitialized') : developmentStatus.message}
        </span> : null}
        {notInitialized ? (controller.onCreate ? <RuntimeCreationActions key={controller.mountId} controller={controller} /> : null)
          : controller.onDevelopmentAction ? <button data-mm-label={developmentStatus.actionLabel} type="button" className="btn btn-primary" data-testid={developmentStatus.action === 'end' ? 'project-runtime-end-development' : 'project-runtime-open-development'} aria-label={developmentStatus.actionLabel} onClick={controller.onDevelopmentAction} disabled={developmentStatus.actionDisabled}>{developmentStatus.actionLabel}</button> : null}
      </div>
    </header>
    {controller.misplacedRuntime ? <p className="project-runtime-page__detail" role="alert" data-testid="project-runtime-misplaced">{t('runtime.misplacedRuntime')} {controller.runtimeRoot}</p> : null}
    {!notInitialized && controller.onServeOverrideChange ? <div className="project-runtime-page__actions project-runtime-page__secondary" role="group" aria-label={t('runtime.viewMode')} data-testid="project-runtime-view-mode">
      <span>{t('runtime.viewMode')}</span>
      <button data-mm-label={t('runtime.viewModeArtifact')} type="button" className="btn btn-toolbar" aria-pressed={controller.serveOverride === 'artifact'} data-testid="project-runtime-view-artifact" onClick={() => controller.onServeOverrideChange?.('artifact')}>{t('runtime.viewModeArtifact')}</button>
      <button data-mm-label={t('runtime.viewModeDevelopment')} type="button" className="btn btn-toolbar" aria-pressed={controller.serveOverride === 'server'} data-testid="project-runtime-view-development" onClick={() => controller.onServeOverrideChange?.('server')}>{t('runtime.viewModeDevelopment')}</button>
      {controller.serveOverride ? <button data-mm-label={t('runtime.viewModeAuto')} type="button" className="btn btn-ghost" data-testid="project-runtime-view-auto" onClick={() => controller.onServeOverrideChange?.(null)}>{t('runtime.viewModeAuto')}</button> : null}
    </div> : null}
    {!notInitialized ? <div className="project-runtime-page__actions project-runtime-page__secondary"><button data-mm-label={t('runtime.refresh')} type="button" className="btn btn-toolbar" data-testid="project-runtime-refresh" onClick={controller.onRefresh} disabled={!runtime?.readyUrl && !runtime?.previewUrl}>{t('runtime.refresh')}</button><button data-mm-label={t('runtime.logs')} type="button" className="btn btn-toolbar" data-testid="project-runtime-logs" onClick={controller.onToggleLogs} aria-expanded={controller.logsOpen}>{t('runtime.logs')}</button><button data-mm-label={t('runtime.restart')} type="button" className="btn btn-toolbar" data-testid="project-runtime-restart" onClick={controller.onRestart} disabled={!canRestart}>{t('runtime.restart')}</button>{staticMode ? <button data-mm-label={hasLastGood ? t('runtime.rebuild') : t('runtime.build')} type="button" className="btn btn-ghost" data-testid="project-runtime-build" onClick={controller.onBuild ?? controller.onStart} disabled={displayStatus === 'building'}>{hasLastGood ? t('runtime.rebuild') : t('runtime.build')}</button> : null}<button data-mm-label={isBuilding ? t('runtime.cancel') : shared ? t('runtime.leaveShared') : t('runtime.stop')} type="button" className="btn btn-ghost" data-testid={isBuilding ? 'project-runtime-cancel-build' : 'project-runtime-stop'} onClick={isBuilding ? (controller.onCancelBuild ?? controller.onStop) : controller.onStop} disabled={!canStop}>{isBuilding ? t('runtime.cancel') : shared ? t('runtime.leaveShared') : t('runtime.stop')}</button></div> : null}
    {notInitialized ? <div className="project-runtime-page__preview" data-testid="project-runtime-empty"><p>{t('runtime.notInitializedHint')}</p></div> : <ResizableRuntimePreview projectId={project.id}><div className="project-runtime-page__preview"><RuntimePreview host={{ kind: 'project-home', projectId: project.id, mountId: controller.mountId, runtimeDefinitionId: definition?.id ?? '' }} runtime={runtime} active={Boolean(definition && (runtime?.status === 'running' || (staticMode && ['ready', 'stale', 'building', 'build_failed'].includes(displayStatus))))} testId="project-runtime-preview" /></div></ResizableRuntimePreview>}
    {controller.logsOpen ? <details data-testid="project-runtime-log" open><summary data-mm-label={t('runtime.logs')}>{t('runtime.logs')}</summary><pre>{logs.join('\n') || t('runtime.noLogs')}</pre></details> : null}
  </section>
}
