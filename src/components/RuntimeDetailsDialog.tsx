import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/i18n'
import type { RuntimeDefinition, RuntimeServeOverride, RuntimeSnapshot, WorkspaceTab } from './types'

export function RuntimeDetailsDialog({
  tab,
  definition,
  runtime,
  editing = false,
  onClose,
  onRestart,
  onStop,
  onServeOverrideChange,
}: {
  tab: WorkspaceTab
  definition: RuntimeDefinition
  runtime: RuntimeSnapshot | null
  editing?: boolean
  onClose: () => void
  onRestart: () => void
  onStop: () => void
  /** `C-RSM-404` / `Q-R5-01`: the view-mode override lives here, not on the workbench. */
  onServeOverrideChange?: (next: RuntimeServeOverride | null) => void
}) {
  const { t } = useI18n()
  const [serveOverride, setServeOverride] = useState<RuntimeServeOverride | undefined>(definition.serveOverride)
  const chooseOverride = (next: RuntimeServeOverride | null) => {
    setServeOverride(next ?? undefined)
    onServeOverrideChange?.(next)
  }
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const dialogRef = useRef<HTMLElement>(null)
  const logs = runtime?.logs?.slice(-40) ?? []

  useEffect(() => {
    const frame = requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLElement>('button')?.focus())
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        const buttons = dialogRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
        if (!buttons?.length) return
        const last = buttons[buttons.length - 1]
        if (document.activeElement === (event.shiftKey ? buttons[0] : last)) {
          event.preventDefault()
          ;(event.shiftKey ? last : buttons[0]).focus()
        }
        return
      }
      if (event.key !== 'Escape') return
      event.preventDefault()
      closeRef.current()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  return <div className="runtime-details-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section ref={dialogRef} className="runtime-details-dialog" role="dialog" aria-modal="true" aria-labelledby="runtime-details-title">
      <header className="runtime-details-dialog__header">
        <div><span>{t('runtime.viewRuntime')}</span><h2 id="runtime-details-title">{tab.title}</h2></div>
        <button data-mm-label={t('runtime.done')} type="button" className="btn btn-ghost" onClick={onClose}>{t('runtime.done')}</button>
      </header>
      <dl className="runtime-details-dialog__facts">
        <div><dt>{t('runtime.status')}</dt><dd>{runtime ? t(runtimeStatusKey(runtime.status)) : t('runtime.runtimeStopped')}</dd></div>
        <div><dt>{t('runtime.mode')}</dt><dd>{runtime?.mode === 'development' ? t('runtime.viewModeDevelopment') : t('runtime.viewModeArtifact')}</dd></div>
        <div><dt>{t('runtime.directory')}</dt><dd title={definition.rootPath}>{definition.rootPath}</dd></div>
        {runtime?.detail ? <div><dt>{t('runtime.detail')}</dt><dd>{runtime.detail}</dd></div> : null}
      </dl>
      {editing ? <p role="status">{t('runtime.waitForEdit')}</p> : null}
      {!editing && onServeOverrideChange && runtime?.buildStatus !== 'building' ? <div className="runtime-details-dialog__view-mode" role="group" aria-label={t('runtime.viewMode')} data-testid="runtime-details-view-mode">
        <span>{t('runtime.viewMode')}</span>
        <button data-mm-label={t('runtime.viewModeArtifact')} type="button" className="btn btn-toolbar" aria-pressed={serveOverride === 'artifact'} onClick={() => chooseOverride('artifact')}>{t('runtime.viewModeArtifact')}</button>
        <button data-mm-label={t('runtime.viewModeDevelopment')} type="button" className="btn btn-toolbar" aria-pressed={serveOverride === 'server'} onClick={() => chooseOverride('server')}>{t('runtime.viewModeDevelopment')}</button>
        {serveOverride ? <button data-mm-label={t('runtime.viewModeAuto')} type="button" className="btn btn-ghost" onClick={() => chooseOverride(null)}>{t('runtime.viewModeAuto')}</button> : null}
      </div> : null}
      {runtime && !editing ? <div className="runtime-details-dialog__view-mode">
        <button data-mm-label={t('runtime.restart')} type="button" className="btn btn-ghost" onClick={onRestart}
          disabled={['starting', 'building', 'preparing', 'path_missing'].includes(runtime.status) || runtime.buildStatus === 'building'}>{t('runtime.restart')}</button>
        <button data-mm-label={t('runtime.stop')} data-testid="runtime-stop" type="button" className="btn btn-ghost" onClick={onStop}
          disabled={!['preparing', 'starting', 'running', 'development', 'degraded'].includes(runtime.status) || runtime.buildStatus === 'building'}>{t('runtime.stop')}</button>
      </div> : null}
      <section className="runtime-details-dialog__logs" aria-label={t('runtime.logs')}>
        <h3>{t('runtime.logs')}</h3>
        <pre>{logs.join('\n') || t('runtime.noLogs')}</pre>
      </section>
    </section>
  </div>
}

function runtimeStatusKey(status: RuntimeSnapshot['status']): string {
  return ({
    ready: 'runtime.runtimeReady', stale: 'runtime.runtimeStale', build_required: 'runtime.runtimeBuildRequired',
    building: 'runtime.runtimeBuilding', build_failed: 'runtime.runtimeBuildFailed', development: 'runtime.runtimeRunning',
    preparing: 'runtime.runtimePreparing', starting: 'runtime.runtimeStarting', running: 'runtime.runtimeRunning',
    degraded: 'runtime.runtimeDegraded', failed: 'runtime.runtimeFailed', path_missing: 'runtime.runtimePathMissing',
    stopped: 'runtime.runtimeStopped',
  } as Record<RuntimeSnapshot['status'], string>)[status]
}
