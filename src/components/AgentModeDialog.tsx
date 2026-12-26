import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AgentModeFileChange, AgentModeFilesResult } from '../desktop-types'
import { useI18n } from '../i18n/i18n'
import type { WorkspaceAgentModeState } from './useWorkspaceAgentMode'

type Props = {
  agent: WorkspaceAgentModeState
  project: NonNullable<WorkspaceAgentModeState['project']>
  initial: 'enable' | 'disable'
  documentsBusy?: boolean
  onCancel: () => void
  onComplete: (enabled: boolean) => void
}

type Preview = Extract<AgentModeFilesResult, { type: 'preview' }>
type Failure = Extract<AgentModeFilesResult, { ok: false }>
type Intent = 'enable' | 'undo' | 'disable'

function FileRow({ file }: { file: AgentModeFileChange }) {
  const { t } = useI18n()
  const remove = file.action === 'restore' || file.action === 'remove'
  const path = <code>{file.relativePath}{file.directory ? '/' : ''}</code>
  const action = file.result ?? file.action
  return (
    <li className="mode-files__row" data-action={action}>
      <span>{t(`workspace.modeFiles.${action}`)}</span>
      <div>
        {file.diff && !file.result ? (
          <details>
            <summary data-mm-label={t('workspace.modeFiles.diff') + ' ' + file.relativePath}>
              {path}<span>{t('workspace.modeFiles.diff')}</span>
            </summary>
            <pre data-mm-sensitive="true" data-remove={remove}>
              {file.diff.split('\n').map(line => (remove ? '− ' : '+ ') + line).join('\n')}
            </pre>
          </details>
        ) : path}
        {file.reason ? <small>{t(`workspace.modeFiles.${file.reason}`)}</small> : null}
      </div>
    </li>
  )
}

export function AgentModeDialog({ agent, project, initial, documentsBusy, onCancel, onComplete }: Props) {
  const { t, locale } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const saving = useRef(false)
  const [writing, setWriting] = useState(false)
  const [intent, setIntent] = useState<Intent>(initial)
  const [revision, setRevision] = useState(0)
  const [preview, setPreview] = useState<Preview>()
  const [failure, setFailure] = useState<Failure>()
  const [unavailable, setUnavailable] = useState(false)
  const files = failure?.files ?? preview?.files ?? []
  const loading = intent !== 'disable' && !preview && !failure && !unavailable
  const undo = intent === 'undo'
  const title = intent === 'disable' ? t('workspace.disableAgentModeConfirmTitle')
    : undo ? t('workspace.modeFiles.previewUndo') : t('workspace.modeFiles.previewEnable')
  const detail = intent === 'disable' ? t('workspace.disableAgentModeConfirmBody')
    : undo ? t('workspace.modeFiles.undoHint') : t('workspace.modeFiles.enableHint')
  const changeIntent = (next: Intent) => {
    if (saving.current) return
    setPreview(undefined)
    setFailure(undefined)
    setUnavailable(false)
    setIntent(next)
    setRevision(value => value + 1)
  }

  useLayoutEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])

  useLayoutEffect(() => {
    if (intent === 'disable') return
    const invoke = window.desktop?.agentModeFiles
    if (!invoke) { setUnavailable(true); return }
    let active = true
    let token: string | undefined
    const cancel = () => {
      if (token) void invoke(project.id, { type: 'cancel', token }, locale).catch(() => undefined)
    }
    // 预览未返回前可取消。迟到的凭据立即失效，绝不自动确认。
    void invoke(project.id, { type: 'preview', intent }, locale).then(result => {
      if (result.ok && result.type === 'preview') {
        token = result.token
        if (active) setPreview(result)
        else cancel()
      } else if (active) {
        if (!result.ok) setFailure(result)
        else setUnavailable(true)
      }
    }).catch(() => { if (active) setUnavailable(true) })
    return () => { active = false; cancel() }
  }, [intent, locale, project.id, project.path, revision])

  const commit = async () => {
    const invoke = window.desktop?.agentModeFiles
    if (!invoke) { setUnavailable(true); return }
    if (saving.current || (intent !== 'disable' && !preview) || (intent !== 'disable' && documentsBusy)) return
    saving.current = true
    setWriting(true)
    try {
      const result = await invoke(project.id, intent === 'disable'
        ? { type: 'disable' }
        : { type: 'confirm', token: preview!.token }, locale)
      if (!dialog.current?.open) return
      if (!result.ok) { setPreview(undefined); setFailure(result); return }
      if (result.type !== 'applied') { setUnavailable(true); return }
      agent.onApplied?.(result)
      onComplete(result.enabled)
    } catch {
      if (dialog.current?.open) setUnavailable(true)
    } finally {
      saving.current = false
      setWriting(false)
    }
  }

  const button = (label: string, action: () => void, primary = false, disabled = false) => (
    <button type="button" className={primary ? 'btn btn-primary' : 'btn btn-ghost'} disabled={writing || disabled}
      data-mm-label={t(label)} onClick={action}>{t(label)}</button>
  )
  const canUndo = files.some(file => file.action === 'remove' || file.action === 'restore')
  const cancel = () => { if (!saving.current) onCancel() }
  return createPortal(
    <dialog className="mode-files no-drag" aria-labelledby="mode-files-title" ref={dialog}
      onCancel={event => { event.preventDefault(); cancel() }}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }}
      onMouseDown={event => {
        event.stopPropagation()
        if (event.target === dialog.current) cancel()
      }}>
      <div className="mode-files__panel">
        <header>
          <h2 id="mode-files-title">{title}</h2>
          <code data-mm-sensitive="true">{preview?.rootPath ?? project.path}</code>
        </header>
        <div className="mode-files__body">
          <p>{detail}</p>
          {documentsBusy ? <p role="status">{t('workspace.modeFiles.documentsBusy')}</p> : null}
          {loading || writing ? <p role="status">{t(writing ? 'workspace.modeFiles.saving' : 'workspace.modeFiles.loading')}</p> : null}
          {unavailable ? <p role="alert">{t('workspace.agentModeUnavailable')}</p> : null}
          {failure ? (
            <p role="alert">{t(`workspace.modeFiles.error.${failure.code}`)} {failure.path ? <code>{failure.path}</code> : null}</p>
          ) : null}
          {preview && undo && !canUndo ? <p role="status">{t('workspace.modeFiles.nothingToUndo')}</p> : null}
          {preview?.pendingUndo && !undo ? <p role="status">{t('workspace.modeFiles.partialHint')}</p> : null}
          {files.length > 0 ? <ul>{files.map(file => <FileRow key={file.relativePath} file={file} />)}</ul> : null}
        </div>
        <footer>
          {button('settings.agentMode.cancel', cancel)}
          {intent === 'disable' ? (
            <>
              {button('workspace.modeFiles.previewUndo', () => changeIntent('undo'), false, documentsBusy)}
              {button('workspace.disableAgentModeConfirmAction', () => void commit(), true)}
            </>
          ) : (
            <>
              {!undo && (failure?.pendingUndo || preview?.pendingUndo)
                ? button('workspace.modeFiles.previewUndo', () => changeIntent('undo')) : null}
              {undo && initial === 'disable' ? button('workspace.modeFiles.back', () => changeIntent('disable')) : null}
              {failure || unavailable
                ? button('workspace.modeFiles.retry', () => changeIntent(intent), true)
                : button(undo ? (initial === 'disable' ? 'workspace.modeFiles.confirmUndo' : 'workspace.modeFiles.confirmPartialUndo') : 'workspace.modeFiles.confirmEnable',
                  () => void commit(), true, !preview || documentsBusy || (undo && !canUndo))}
            </>
          )}
        </footer>
      </div>
    </dialog>, document.body,
  )
}
