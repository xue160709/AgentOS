import { useEffect, useRef, useState } from 'react'
import { focusKeyIfRequested } from '../../live/key-focus'
import { useI18n } from '../../i18n/i18n'
import type { LiveKeyStatus } from '../../live/contract'
import './gemini-live-settings.css'

const keysPage = 'https://aistudio.google.com/apikey'

export function GeminiLiveSettings() {
  const { t } = useI18n()
  const [status, setStatus] = useState<LiveKeyStatus>()
  const field = useRef<HTMLInputElement>(null)
  const [hasInput, setHasInput] = useState(false)
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    focusKeyIfRequested()
    let mounted = true
    void window.desktop?.getGeminiLiveKeyStatus?.().then(value => {
      if (mounted) setStatus(value)
    }).catch(() => { if (mounted) setStatus({ configured: false, error: 'unavailable' }) })
    return () => { mounted = false }
  }, [])

  async function change(remove: boolean) {
    if (busy || !status || !field.current) return
    const key = remove ? null : field.current.value.trim()
    if (key !== null && !key) { field.current.focus(); return }
    setBusy(true)
    setFeedback('')
    try {
      const next = await window.desktop?.setGeminiLiveKey?.(key)
      if (!next) throw new Error()
      setStatus(next)
      if (!next.error) {
        if (field.current) field.current.value = ''
        setHasInput(false)
        setFeedback(remove ? 'removed' : 'saved')
        setRemoving(false)
      }
    } catch { setStatus({ configured: status.configured, error: 'unavailable' }) }
    finally { setBusy(false) }
  }

  if (!window.desktop?.getGeminiLiveKeyStatus) return null
  return (
    <section className="settings-section" aria-labelledby="live-key-heading" data-testid="gemini-live-settings">
      <h2 id="live-key-heading" className="settings-section-heading">{t('live.settingsTitle')}</h2>
      <form className="settings-group live-key" onSubmit={event => { event.preventDefault(); if (!removing) void change(false) }}>
        <div className="live-key__row">
          <label className="settings-field-row__label" htmlFor="gemini-live-key">Gemini Live API Key</label>
          <a className="settings-api-key-link" href={keysPage} target="_blank" rel="noreferrer"
            data-mm-label={t('settings.models.getApiKey')}>{t('settings.models.getApiKey')} ↗</a>
        </div>
        <p className="settings-field-row__hint" id="live-key-help">{t('live.settingsHint')}</p>
        <div className="live-key__row">
          <input type="password" id="gemini-live-key" data-testid="gemini-live-key" className="settings-input"
            ref={field} autoComplete="off" spellCheck={false} maxLength={512} aria-describedby="live-key-help"
            data-mm-label="Gemini Live API Key" data-mm-sensitive="true" disabled={busy || removing}
            placeholder={t(status?.configured ? 'live.replace' : 'live.placeholder')}
            onChange={event => { setHasInput(!!event.currentTarget.value.trim()); setFeedback(''); if (status?.error) setStatus({ configured: status.configured }) }} />
          {!removing && <button className="btn btn-primary" type="submit" data-mm-sensitive="true" data-mm-label={t('live.save')}
            data-testid="gemini-live-save" disabled={!status || busy || !hasInput}>{t('live.save')}</button>}
          {status?.configured && <button type="button" className="btn btn-ghost" disabled={busy} data-mm-sensitive="true"
            data-mm-label={t('live.remove')} data-testid="gemini-live-remove"
            onClick={() => { setRemoving(!removing); setFeedback('') }}>{t(removing ? 'live.cancel' : 'live.remove')}</button>}
        </div>
        {removing && <div className="live-key__row">
          <span>{t('live.removeHint')}</span>
          <button type="button" className="btn btn-ghost" data-mm-sensitive="true" data-mm-label={t('live.confirmRemove')}
            data-testid="gemini-live-confirm-remove" disabled={busy} onClick={() => void change(true)}>{t('live.confirmRemove')}</button>
        </div>}
        <div className="settings-field-row__hint" role="status" data-error={!!status?.error}>
          {status?.error ? t(`live.errors.${status.error}`) : feedback ? t(`live.${feedback}`)
            : status?.configured ? t('live.configured') : t('live.notConfigured')}
        </div>
      </form>
    </section>
  )
}
