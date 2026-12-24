import { useCallback, useEffect, useRef, useState } from 'react'
import { useI18n } from '../../i18n/i18n'
import { IconInline } from '../../icon-inline'
import type { WebsiteBindingPublic } from '../../project-chat-contract'
import type { WorkspaceProject } from '../types'
import { WebsiteIdentity } from '../WebsiteIdentity'
import '../../styles/website-bindings.css'

function ConnectionSteps() {
  const { t } = useI18n()
  return (
    <ol className="website-steps">
      <li>{t('websiteBindings.stepWebsite')}</li>
      <li>{t('websiteBindings.stepProject')}</li>
      <li>{t('websiteBindings.stepTask')}</li>
    </ol>
  )
}

function ConnectionHelp({ empty }: { empty: boolean }) {
  const { t } = useI18n()
  return (
    <section className="website-help">
      <h2 className="settings-section-heading">{t('websiteBindings.help')}</h2>
      {!empty && (
        <details>
          <summary data-mm-label={t('websiteBindings.howTo')}>
            <IconInline name="link" />{t('websiteBindings.howTo')}<IconInline name="chevron" />
          </summary>
          <ConnectionSteps />
          <p>{t('websiteBindings.example')}</p>
        </details>
      )}
      {empty && (
        <details>
          <summary data-mm-label={t('websiteBindings.supported')}>
            <IconInline name="link" />{t('websiteBindings.supported')}<IconInline name="chevron" />
          </summary>
          <p>{t('websiteBindings.supportedAnswer')}</p>
          <p>{t('websiteBindings.example')}</p>
        </details>
      )}
      <details>
        <summary data-mm-label={t('websiteBindings.permissions')}>
          <IconInline name="shield" />{t('websiteBindings.permissions')}<IconInline name="chevron" />
        </summary>
        <p>{t('websiteBindings.share')}</p>
        <p>{t('websiteBindings.private')}</p>
      </details>
      {!empty && (
        <details>
          <summary data-mm-label={t('websiteBindings.changeProject')}>
            <IconInline name="folder" />{t('websiteBindings.changeProject')}<IconInline name="chevron" />
          </summary>
          <p>{t('websiteBindings.reconnect')}</p>
        </details>
      )}
    </section>
  )
}

function ConnectionRow({ binding, project, onDisconnect }: {
  binding: WebsiteBindingPublic
  project?: WorkspaceProject
  onDisconnect: () => void
}) {
  const { t, locale } = useI18n()
  const [opening, setOpening] = useState(false)
  const [failed, setFailed] = useState(false)
  const available = project && !project.pathMissing
  const date = new Date(binding.createdAt)
  const openProject = async () => {
    if (opening || !available) return
    setOpening(true)
    setFailed(false)
    try {
      const result = await window.projectChat?.openProjectWindow(binding.projectId)
      setFailed(!result?.ok)
    } catch {
      setFailed(true)
    } finally {
      setOpening(false)
    }
  }

  return (
    <li className="website-binding settings-group">
      <WebsiteIdentity site={binding}>
        <span className={available ? 'website-status' : 'website-status is-unavailable'}>
          {t(available ? 'websiteBindings.connected' : 'websiteBindings.projectUnavailable')}
        </span>
      </WebsiteIdentity>
      <div className="website-binding__footer">
        <div className="website-binding__meta">
          <div><IconInline name="folder" />{t('websiteBindings.project')} <bdi>{project?.name ?? t('websiteBindings.removed')}</bdi></div>
          {Number.isFinite(date.getTime()) && (
            <time dateTime={date.toISOString()}>
              {t('websiteBindings.created', { date: date.toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }) })}
            </time>
          )}
        </div>
        <div className="website-binding__actions">
          <button type="button" className="btn btn-ghost website-open" disabled={!available || opening}
            data-mm-label={t('websiteBindings.openProject')} onClick={openProject}>
            {t(opening ? 'websiteBindings.opening' : 'websiteBindings.openProject')}
          </button>
          <button type="button" className="btn btn-ghost website-disconnect"
            data-mm-label={t('websiteBindings.revoke')} onClick={onDisconnect}>
            {t('websiteBindings.revoke')}
          </button>
        </div>
      </div>
      {!available && <p className="website-binding__hint">{t(project ? 'websiteBindings.missingPath' : 'websiteBindings.noProject')}</p>}
      {failed && available && <p role="alert" className="website-error">{t('websiteBindings.openError')}</p>}
    </li>
  )
}

export function WebsiteBindingsSettingsPage({ projects }: { projects: WorkspaceProject[] }) {
  const { t } = useI18n()
  const [bindings, setBindings] = useState<WebsiteBindingPublic[]>([])
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [confirming, setConfirming] = useState<WebsiteBindingPublic | null>(null)
  const [busy, setBusy] = useState(false)
  const [revokeFailed, setRevokeFailed] = useState(false)
  const [notice, setNotice] = useState('')
  const request = useRef(0)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const byId = new Map(projects.map(project => [project.id, project]))
  const empty = !loading && !loadFailed && bindings.length === 0

  const reload = useCallback(async () => {
    const current = ++request.current
    setLoading(true)
    setNotice('')
    setLoadFailed(false)
    try {
      const result = await window.projectChat?.listWebsiteBindings()
      if (request.current !== current) return
      if (!result?.ok) throw new Error('unavailable')
      setBindings(result.value.filter(binding => binding.status === 'active'))
    } catch {
      if (request.current === current) setLoadFailed(true)
    } finally {
      if (request.current === current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
    // Main publishes the next prompt (or null) after writing a new connection.
    const unsubscribe = window.projectChat?.onEvent(event => {
      if (event.type === 'agentos-pairing') void reload()
    })
    return () => {
      request.current++
      unsubscribe?.()
    }
  }, [reload])

  useEffect(() => {
    if (confirming) dialogRef.current?.showModal()
  }, [confirming])

  const revoke = async () => {
    if (!confirming || busy) return
    setBusy(true)
    setRevokeFailed(false)
    try {
      const result = await window.projectChat?.revokeWebsiteBinding(confirming.bindingId)
      if (!result?.ok) {
        setRevokeFailed(true)
        return
      }
      dialogRef.current?.close()
      // Never let an older list response resurrect the disconnected site.
      request.current++
      setLoading(false)
      setBindings(current => current.filter(item => item.bindingId !== confirming.bindingId))
      setNotice(t('websiteBindings.disconnected', { name: confirming.displayName }))
      headingRef.current?.focus()
    } catch {
      setRevokeFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="app-main-inner settings-page website-settings" aria-label={t('websiteBindings.title')}>
      <header className="settings-page-header website-settings__header">
        <h1 className="app-main-heading">{t('websiteBindings.title')}</h1>
        <p className="settings-lede">{t('websiteBindings.description')}</p>
      </header>
      <div className="settings-stack">
        <section aria-labelledby="website-list-title">
          <div className="settings-section-header">
            <h2 className="settings-section-heading website-list-heading" id="website-list-title" ref={headingRef} tabIndex={-1}>
              {t(empty ? 'websiteBindings.empty' : 'websiteBindings.listTitle')}
              {bindings.length > 0 && <span className="website-count">{bindings.length}</span>}
            </h2>
            <button type="button" className="btn btn-toolbar" disabled={loading}
              aria-label={t('websiteBindings.refresh')} title={t('websiteBindings.refresh')}
              data-mm-label={t('websiteBindings.refresh')} onClick={reload}>
              <IconInline name="refresh" />
            </button>
          </div>
          <div className="website-notice" role="status">{loading ? t('websiteBindings.loading') : notice}</div>
          {loadFailed && (
            <div className="website-error" role="alert">
              {t(bindings.length ? 'websiteBindings.refreshError' : 'websiteBindings.loadError')}
              <button className="btn btn-ghost" type="button" data-mm-label={t('websiteBindings.retry')} onClick={reload}>
                {t('websiteBindings.retry')}
              </button>
            </div>
          )}
          {empty && (
            <div className="settings-group website-empty">
              <h3><IconInline name="globe" />{t('websiteBindings.howTo')}</h3>
              <ConnectionSteps />
            </div>
          )}
          {bindings.length > 0 && (
            <ul className="website-bindings-list">
              {bindings.map(binding => (
                <ConnectionRow key={binding.bindingId} binding={binding} project={byId.get(binding.projectId)}
                  onDisconnect={() => { setRevokeFailed(false); setConfirming(binding) }} />
              ))}
            </ul>
          )}
        </section>
        <ConnectionHelp empty={empty} />
      </div>
      <dialog ref={dialogRef} className="website-dialog" aria-label={t('websiteBindings.revokeTitle')}
        aria-describedby="website-revoke-description" onClose={() => setConfirming(null)}
        onCancel={event => { if (busy) event.preventDefault() }}>
        <h2>{t('websiteBindings.revokeQuestion')}</h2>
        {confirming && (
          <>
            <WebsiteIdentity site={confirming} />
            <p id="website-revoke-description">{t('websiteBindings.revokeDescription', {
              project: byId.get(confirming.projectId)?.name ?? t('websiteBindings.removed'),
            })}</p>
          </>
        )}
        {revokeFailed && <p className="website-error" role="alert">{t('websiteBindings.revokeError')}</p>}
        <footer>
          <button type="button" className="btn btn-ghost" disabled={busy} data-mm-label={t('websiteBindings.cancel')}
            onClick={() => dialogRef.current?.close()}>{t('websiteBindings.cancel')}</button>
          <button type="button" className="btn btn-danger" disabled={busy} data-mm-label={t('websiteBindings.confirmRevoke')}
            onClick={revoke}>{t(busy ? 'websiteBindings.revoking' : 'websiteBindings.confirmRevoke')}</button>
        </footer>
      </dialog>
    </section>
  )
}
