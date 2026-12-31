import type { AutoSaveStatus } from '../hooks/auto-save-controller'
import { useI18n } from '../i18n/i18n'

type SaveStatusIndicatorProps = {
  status: AutoSaveStatus
  message?: string | null
  canRetry?: boolean
  onRetry?: () => void
  className?: string
  testId?: string
}

export function SaveStatusIndicator({
  status,
  message,
  canRetry = false,
  onRetry,
  className,
  testId,
}: SaveStatusIndicatorProps) {
  const { t } = useI18n()

  // Keep success announcements available to screen readers. Their two-second
  // fade must not rename ancestor controls or invalidate a later voice preview.
  // Saving, validation errors and retry controls remain in the interaction tree.
  const passive = status === 'idle' || status === 'saved'
    ? { 'data-mm-ignore': 'true', 'data-mm-exposure': 'none' }
    : undefined

  if (status === 'idle') {
    return (
      <span
        className={`auto-save-status is-idle${className ? ` ${className}` : ''}`}
        {...passive}
        aria-live="polite"
        data-testid={testId}
        data-status="idle"
      />
    )
  }

  const isWorking = status === 'pending' || status === 'saving'
  const isSaved = status === 'saved'
  const isInvalid = status === 'invalid'
  const isError = status === 'error'

  const label = isWorking
    ? t('settings.autoSave.saving')
    : isSaved
      ? t('settings.autoSave.saved')
      : message || t('settings.autoSave.failed')

  return (
    <span
      className={`auto-save-status is-${status}${className ? ` ${className}` : ''}`}
      {...passive}
      role={isError || isInvalid ? 'alert' : 'status'}
      aria-live={isError || isInvalid ? 'assertive' : 'polite'}
      data-testid={testId}
      data-status={status}
    >
      {isWorking ? <span className="auto-save-status__spinner" aria-hidden="true" /> : null}
      {isSaved ? (
        <svg className="auto-save-status__icon" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3.5 8.5L6.5 11.5L12.5 4.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : null}
      {(isInvalid || isError) ? (
        <svg className="auto-save-status__icon" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8 4.8V8.5M8 11.2H8.01" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      ) : null}
      <span className="auto-save-status__text">{label}</span>
      {isError && canRetry && onRetry ? (
        <button data-mm-label={t('settings.autoSave.retry')}
          type="button"
          className="auto-save-status__retry"
          onClick={onRetry}
        >
          {t('settings.autoSave.retry')}
        </button>
      ) : null}
    </span>
  )
}
