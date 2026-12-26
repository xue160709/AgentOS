import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../../i18n/i18n'

export type RecoveryIntent = 'restore' | 'append' | 'replace'

type Props = {
  disabled: boolean
  original: string
  needsAttachments: boolean
  draft: string
  attachments: readonly { id: string }[]
  onCopy: () => void
  onRestore: (intent: RecoveryIntent) => void
  onChooseFiles: () => void
}

/** Belongs to the failed turn. No recovery action submits a message. */
export function FailedPromptRecovery({
  disabled, original, needsAttachments, draft, attachments, onCopy, onRestore, onChooseFiles,
}: Props) {
  const { t } = useI18n()
  const [step, setStep] = useState<'idle' | 'choose' | 'confirm'>('idle')
  const restoreButton = useRef<HTMLButtonElement>(null)
  const hasFiles = attachments.length > 0
  const hasDraft = Boolean(draft || hasFiles)
  const alreadyRestored = draft === original
  const choose = step !== 'idle' && !disabled && hasDraft && !alreadyRestored
  // A pending confirmation applies only to the draft for which it was opened.
  useEffect(() => { setStep('idle') }, [draft, attachments, original, disabled])
  const cancel = () => {
    setStep('idle')
    requestAnimationFrame(() => restoreButton.current?.focus())
  }
  const restore = (action: RecoveryIntent) => {
    setStep('idle')
    onRestore(action)
  }

  return (
    <div className="chat-recovery" role="group" aria-label={t('chat.recoverPrompt')}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !choose) return
        event.preventDefault()
        event.stopPropagation()
        cancel()
      }}>
      {choose ? (
        <>
          <span role="status">{step === 'confirm' ? t(hasFiles ? 'chat.replaceDraftFiles' : 'chat.replaceDraftText') : t('chat.keepCurrentDraft')}</span>
          {step === 'choose' ? (
            <>
              <button type="button" className="btn btn-secondary" data-recovery="append" autoFocus
                data-mm-label={t('chat.appendFailed')} onClick={() => restore('append')}>{t('chat.appendFailed')}</button>
              <button type="button" className="btn btn-secondary" data-recovery="replace"
                data-mm-label={t('chat.replaceFailed')} onClick={() => setStep('confirm')}>{t('chat.replaceFailed')}</button>
            </>
          ) : (
            <button type="button" className="btn btn-secondary" data-recovery="confirm"
              data-mm-label={t('chat.confirmReplaceDraft')} onClick={() => restore('replace')}>{t('chat.confirmReplaceDraft')}</button>
          )}
          <button type="button" className="btn btn-ghost" data-recovery="cancel" key={step} autoFocus={step === 'confirm'}
            data-mm-label={t('chat.editCancel')} onClick={cancel}>{t('chat.editCancel')}</button>
        </>
      ) : (
        <>
          {original && !alreadyRestored && (
            <button type="button" className="btn btn-secondary" ref={restoreButton} data-recovery="restore" disabled={disabled}
              data-mm-label={t('chat.restoreFailed')} onClick={() => hasDraft ? setStep('choose') : restore('restore')}>
              {t('chat.restoreFailed')}
            </button>
          )}
          {original && <button type="button" className="btn btn-ghost" data-recovery="copy"
            data-mm-label={t('chat.copyOriginal')} onClick={onCopy}>{t('chat.copyOriginal')}</button>}
          {needsAttachments && (
            <button type="button" className="btn btn-secondary" data-recovery="files" disabled={disabled}
              data-mm-label={t('chat.reselectFiles')} onClick={onChooseFiles}>{t('chat.reselectFiles')}</button>
          )}
        </>
      )}
      {needsAttachments && <span>{t('chat.restoreWithAttachments')}</span>}
    </div>
  )
}
