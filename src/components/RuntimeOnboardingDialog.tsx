import { useEffect, useRef } from 'react'
import { useI18n } from '../i18n/i18n'
import { IconInline } from '../icon-inline'
import type { RuntimeDefinition } from './types'
import type { RuntimeInspectResult } from '../desktop-api'

export type RuntimeOnboardingDialogProps = {
  inspect: RuntimeInspectResult | null
  existingDefinitions?: RuntimeDefinition[]
  chooserOpen?: boolean
  relocating?: boolean
  busy?: boolean
  error?: string
  onCancel: () => void
  onChooseNew?: () => void
  onOpenExisting?: (definition: RuntimeDefinition) => void
  onTrust: (draft: { rootPath: string; name: string }) => void
}

const inspectionHints: Record<string, string> = {
  'invalid-root': 'runtime.folderUnreadable',
  'path-missing': 'runtime.folderUnreadable',
  'package-json-missing': 'runtime.packageRequired',
  'standalone-html': 'runtime.standaloneHtmlHelp',
  'dev-script-missing': 'runtime.unsupportedProjectHelp',
  'package-json-invalid': 'runtime.folderDamaged',
  'static-declaration-invalid': 'runtime.folderDamaged',
}

/** 检查文件夹不会授权或运行代码。首次添加和重新定位使用同一份明确确认。 */
export function RuntimeOnboardingDialog({
  inspect, existingDefinitions = [], chooserOpen = false, relocating = false, busy = false, error = '',
  onCancel, onChooseNew, onOpenExisting, onTrust,
}: RuntimeOnboardingDialogProps) {
  const { t } = useI18n()
  const dialogRef = useRef<HTMLElement>(null)
  const cancelRef = useRef(onCancel)
  cancelRef.current = onCancel
  const open = Boolean(inspect || chooserOpen)
  useEffect(() => {
    if (!open) return
    // 不随父窗口高频日志重新聚焦，也不让首次 Enter 就确认陌生项目。
    const frame = requestAnimationFrame(() => dialogRef.current?.focus())
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!busy) cancelRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const dialog = dialogRef.current
      const controls = [...(dialog?.querySelectorAll<HTMLElement>('button:not([disabled]), summary') ?? [])]
      const first = controls[0]
      const last = controls[controls.length - 1]
      if (!first) { event.preventDefault(); return }
      if (document.activeElement === dialog || !dialog?.contains(document.activeElement) ||
          (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { cancelAnimationFrame(frame); document.removeEventListener('keydown', onKeyDown) }
  }, [busy, open, inspect])
  if (!open) return null
  const name = inspect?.ok ? inspect.name.trim().slice(0, 64) : ''
  const chooseLabel = t(inspect || relocating ? 'runtime.relocate' : 'runtime.chooseOtherProject')
  const confirmLabel = t(relocating ? 'runtime.confirmLocation' : 'runtime.trust')
  const heading = !inspect ? t(relocating ? 'runtime.relocate' : 'runtime.newWorkbench')
    : inspect.ok ? t(relocating ? 'runtime.confirmFolderTitle' : 'runtime.addTitle', { name })
      : t(inspect.code === 'standalone-html' ? 'runtime.standaloneHtmlTitle' : 'runtime.wrongFolder')
  return <div className="local-app-dialog-backdrop" role="presentation" onMouseDown={(event) => {
    if (!busy && event.target === event.currentTarget) onCancel()
  }}>
    <section ref={dialogRef} tabIndex={-1} className="local-app-dialog workbench-dialog" data-testid={inspect ? 'runtime-onboarding' : 'runtime-chooser'}
      role="dialog" aria-modal="true" aria-labelledby="runtime-dialog-title" aria-describedby="runtime-dialog-help" aria-busy={busy}>
      <h2 id="runtime-dialog-title">{heading}</h2>
      {!inspect ? <>
        <p id="runtime-dialog-help">{t('runtime.chooseHelp')}</p>
        <button type="button" className="workbench-folder-button" data-mm-label={chooseLabel} data-testid="runtime-choose-new" onClick={onChooseNew} disabled={busy}>
          <IconInline name="folder" />{chooseLabel}
        </button>
        {!relocating && existingDefinitions.length > 0 ? <>
          <h3>{t('runtime.added')}</h3>
          <div className="local-app-existing-list">{existingDefinitions.map((definition) =>
            <button data-mm-label={definition.name} key={definition.id} type="button" className="local-app-existing-item"
              onClick={() => onOpenExisting?.(definition)} disabled={busy}>
              <strong>{definition.name}</strong><span title={definition.rootPath}>{definition.rootPath}</span>
            </button>)}</div>
        </> : null}
      </> : inspect.ok ? <>
        <p id="runtime-dialog-help">{t('runtime.trustHelp')}</p>
        <div className="workbench-folder-path"><IconInline name="folder" /><span>{inspect.canonicalRoot}</span></div>
        <details key={inspect.canonicalRoot}>
          <summary data-mm-label={t('runtime.viewRuntime')}>{t('runtime.viewRuntime')}</summary>
          <p>{t('runtime.commandHelp')}</p>
          <code>{[inspect.hasLockfile ? 'npm ci' : 'npm install', inspect.hasBuildScript && 'npm run build',
            inspect.hasStartScript && 'npm run start', inspect.hasDevScript && 'npm run dev'].filter(Boolean).join(' · ')}</code>
        </details>
      </> : <>
        <p id="runtime-dialog-help" role="alert">{t(inspectionHints[inspect.code] ?? 'runtime.folderHelp')}</p>
        <details key={inspect.rootPath} data-testid="runtime-supported-folders">
          <summary data-mm-label={t('runtime.supportedFolders')}>{t('runtime.supportedFolders')}</summary>
          <p>{t('runtime.chooseHelp')}</p>
          <p>{t('runtime.supportedScripts')}</p>
        </details>
        <details><summary data-mm-label={t('runtime.viewRuntime')}>{t('runtime.viewRuntime')}</summary><p>{inspect.rootPath}</p><code>{inspect.message}</code></details>
      </>}
      {error ? <p role="alert" className="local-app-dialog__error">{error}</p> : null}
      <footer className="local-app-dialog__actions">
        {busy ? <span role="status">{t('runtime.connecting')}</span> : null}
        {inspect?.ok ? <button type="button" className="btn btn-ghost workbench-repick" data-mm-label={chooseLabel} data-testid="runtime-repick" onClick={onChooseNew} disabled={busy}>{chooseLabel}</button> : null}
        <button data-mm-label={t('runtime.cancel')} type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>{t('runtime.cancel')}</button>
        {inspect && !inspect.ok ? <button type="button" className="btn btn-primary" data-mm-label={chooseLabel} data-testid="runtime-repick" onClick={onChooseNew} disabled={busy}>{chooseLabel}</button> : null}
        {inspect?.ok ? <button data-mm-label={confirmLabel} type="button" className="btn btn-primary" data-testid="runtime-trust-confirm" disabled={!name || busy}
          onClick={() => onTrust({ rootPath: inspect.canonicalRoot, name })}>{confirmLabel}</button> : null}
      </footer>
    </section>
  </div>
}
