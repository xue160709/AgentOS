import { useMemo, useRef, useState } from 'react'
import { repairBrief, type RepairKind } from '../workbench-repair'
import { useI18n } from '../i18n/i18n'
import type { RuntimeDefinition, RuntimeSnapshot, WorkspaceTab } from './types'
import { RuntimePreview } from './RuntimePreview'
import { runtimeDevelopmentStatus, runtimeWorkbenchState, workbenchToolbar } from './runtime-event-state'
import type { RuntimeDevelopmentSnapshot } from '../runtime-development-contract'

export type RuntimeWorkspaceProps = {
  tab: WorkspaceTab
  definition: RuntimeDefinition
  runtime: RuntimeSnapshot | null
  onRepair?: (kind: RepairKind) => Promise<void>
  onRetry: () => void
  onRestart: () => void
  onStop: () => void
  onReload: () => void
  onRelocate: () => void
  onBuild?: () => void
  onCancelBuild?: () => void
  onDevelopmentAction?: () => void
  onResumeDevelopment?: () => Promise<void>
  logsOpen?: boolean
  onLogsToggle?: () => void
  showToolbar?: boolean
  runtimeDevelopment?: RuntimeDevelopmentSnapshot
}

export function RuntimeWorkspace({ tab, definition, runtime, onRepair, onRetry, onReload, onRelocate, onBuild, onDevelopmentAction, onResumeDevelopment, logsOpen = false, onLogsToggle, showToolbar = true, runtimeDevelopment }: RuntimeWorkspaceProps) {
  const { t } = useI18n()
  const logs = useMemo(() => runtime?.logs?.slice(-12) ?? [], [runtime?.logs])
  const developmentStatus = runtimeDevelopmentStatus(t, runtimeDevelopment)
  const view = !runtime && definition.trustStatus !== 'trusted' ? { kind: 'trust-required' as const }
    : !runtime && !definition.autoStart ? { kind: 'stopped' as const } : runtimeWorkbenchState(runtime)
  const controls = workbenchToolbar(runtime, runtimeDevelopment)
  const [ownLogsOpen, setOwnLogsOpen] = useState(false)
  const showLogs = onLogsToggle ? logsOpen : ownLogsOpen
  const toggleLogs = onLogsToggle ?? (() => setOwnLogsOpen(open => !open))
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const run = async (action: () => void) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try { await action() } finally { pending.current = false; setBusy(false) }
  }
  const name = tab.title || definition.name
  const resume = onResumeDevelopment && runtimeDevelopment?.canEnd ? <button
    type="button" className="btn btn-toolbar" data-testid="runtime-resume-development"
    data-mm-label={t('runtime.resumeModification')} disabled={busy}
    onClick={() => void run(onResumeDevelopment)}>{t('runtime.resumeModification')}</button> : null
  const refresh = onBuild ?? onRetry
  const retry = { label: t('runtime.retry'), run: refresh, testId: 'runtime-retry' }
  const relocate = { label: t('runtime.relocate'), run: onRelocate, testId: 'runtime-relocate' }
  const actions = (action: typeof retry, kind?: RepairKind) => {
    const canRepair = kind && onRepair && runtime?.errorCode !== 'root-busy'
    return <div className="runtime-workbench-recovery__actions">
      {canRepair ? <button type="button" data-mm-label={t('runtime.repair')} className="btn btn-primary" data-testid="runtime-repair"
        disabled={busy} onClick={() => void run(() => onRepair(kind))}>{t('runtime.repair')}</button> : null}
      <button type="button" data-mm-label={action.label} className={canRepair ? 'btn btn-ghost' : 'btn btn-primary'}
        data-testid={action.testId} disabled={busy || (controls.editing && kind !== 'preview')} onClick={() => void run(action.run)}>{action.label}</button>
      {kind ? <button data-mm-label={t('runtime.viewRuntime')} type="button" className="btn btn-ghost"
        data-testid="runtime-view-logs" onClick={toggleLogs} aria-expanded={showLogs}>{t('runtime.viewRuntime')}</button> : null}
    </div>
  }
  const recovery = (title: string, hint: string, action: typeof retry, kind?: RepairKind) => (
    <div className="runtime-workbench-recovery" role="alert" data-testid="runtime-recovery" aria-busy={busy}>
      <strong>{title}</strong><span>{hint}</span>
      {actions(action, kind)}
    </div>
  )
  const previewRecovery = (retryView: () => void) =>
    recovery(t('runtime.previewFailed'), t('runtime.previewHint'), { ...retry, run: retryView }, 'preview')
  const progress = (title: string) => <div className="runtime-workbench-progress" role="status" aria-busy="true">
    <i className="workbench-spinner" aria-hidden="true" />
    <strong>{title}</strong>
    <span>{t('runtime.backgroundHelp')}</span>
  </div>
  const placeholder = () => {
    switch (view.kind) {
      case 'path-missing':
      case 'trust-required':
        return recovery(t(view.kind === 'path-missing' ? 'runtime.servePathMissing' : 'runtime.permissionTitle'),
          t('runtime.locateHelp', { name }), relocate)
      case 'open-failed': {
        if (runtime?.errorCode === 'root-busy') return recovery(t('runtime.developmentConflict'), t('runtime.waitForEdit'), { ...retry, run: onRetry })
        if (runtime?.errorCode === 'standalone-html') return recovery(t('runtime.standaloneHtmlTitle'), t('runtime.standaloneHtmlHelp'), relocate)
        if (['invalid-root', 'package-json-missing', 'package-json-invalid', 'dev-script-missing', 'static-declaration-invalid'].includes(runtime?.errorCode ?? '')) {
          return recovery(t('runtime.wrongFolder'), t('runtime.folderHelp'), relocate)
        }
        const problem = repairBrief('open', runtime, '').problem
        return recovery(t('runtime.cannotOpen', { name }), t(`runtime.repairHint.${problem}`),
          runtime?.status === 'stopped' || !runtime?.generation ? { ...retry, run: onRetry } : retry, 'open')
      }
      case 'not-ready':
      case 'stopped':
        return recovery(t('runtime.readyToOpen', { name }), t('runtime.openHelp'), {
          label: t('runtime.openPage'), run: onRetry, testId: view.kind === 'stopped' ? 'runtime-start' : 'runtime-open-page',
        })
      case 'updating': return progress(t('runtime.serveUpdating'))
      case 'preparing':
        return progress(t(runtime?.phase === 'prepare' ? 'runtime.preparingComponents'
          : runtime?.phase === 'start' ? 'runtime.openingPage' : 'runtime.preparingPage', { name }))
      default: return progress(t('runtime.openingPage', { name }))
    }
  }
  return <section className={`runtime-workspace runtime-workspace--${view.kind}`} data-testid="runtime-workspace" aria-label={name}>
    {showToolbar ? <header className="local-app-workspace__toolbar">
      <div className="local-app-workspace__toolbar-title"><strong id="runtime-workspace-title">{tab.title || definition.name}</strong></div>
      <div className="local-app-workspace__actions">
        {onDevelopmentAction && controls.edit ? <>{controls.editing ? <span className="local-app-runtime-compact-status" data-testid="runtime-status" role={developmentStatus.alert ? 'alert' : 'status'} aria-busy={developmentStatus.busy}>{developmentStatus.message}</span> : null}
        {resume}
        <button data-mm-label={developmentStatus.actionLabel} type="button" className="btn btn-primary" data-testid={developmentStatus.action === 'end' ? 'runtime-end-development' : 'runtime-open-development'} aria-label={developmentStatus.actionLabel} onClick={onDevelopmentAction} disabled={developmentStatus.actionDisabled}>{developmentStatus.actionLabel}</button></> : null}
        {controls.refresh ? <button data-mm-label={t('runtime.refresh')} type="button" className="btn btn-toolbar" data-testid="runtime-refresh" onClick={onReload}>{t('runtime.refresh')}</button> : null}
      </div>
    </header> : null}
    {!showToolbar && onDevelopmentAction && runtimeDevelopment && runtimeDevelopment.phase !== 'closed' && view.kind !== 'update-failed'
      ? <div className={developmentStatus.alert ? 'runtime-workbench-warning' : 'runtime-workbench-updating'} data-testid="runtime-status"
        role={developmentStatus.alert ? 'alert' : 'status'} aria-busy={developmentStatus.busy}>{developmentStatus.message} {resume}</div> : null}
    {view.kind === 'update-failed' ? <div className="runtime-workbench-warning" role="alert" data-testid="runtime-update-failed">
      <span>{t('runtime.keptPrevious')}</span>{!showToolbar && resume}{actions(retry, 'update')}
    </div> : null}
    {/* Outside the stage: the native Preview view paints over any DOM inside its bounds. */}
    {view.kind === 'updating' && view.pageVisible ? <div className="runtime-workbench-updating" role="status" aria-busy="true" data-testid="runtime-updating">{t('runtime.serveUpdating')}</div> : null}
    <div className="local-app-preview-stage">
      <RuntimePreview host={{ kind: 'workspace-tab', workspaceTabId: tab.id, runtimeDefinitionId: definition.id }} runtime={runtime} active placeholder={placeholder()} failure={previewRecovery} />
    </div>
    {showLogs && ['open-failed', 'update-failed', 'preview-failed'].includes(view.kind) ? <section className="local-app-runtime-log" data-testid="runtime-log" aria-label={t('runtime.logs')}><pre>{[runtime?.detail, ...logs].filter(Boolean).join('\n') || t('runtime.noLogs')}</pre></section> : null}
  </section>
}
