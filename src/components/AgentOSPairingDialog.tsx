import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/i18n'
import type { AgentOSPairingPrompt, WebsiteBindingPublic } from '../project-chat-contract'
import type { WorkspaceProject } from './types'
import { WebsiteIdentity } from './WebsiteIdentity'

type PairingProps = { pairing: AgentOSPairingPrompt | null; projects: WorkspaceProject[] }

export function AgentOSPairingDialog({ pairing, projects }: PairingProps) {
  const [notice, setNotice] = useState<{ message: string; failed: boolean } | null>(null)
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), notice.failed ? 9000 : 5000)
    return () => window.clearTimeout(timer)
  }, [notice])

  // Main can dismiss the prompt before its response arrives. Keep feedback
  // outside the keyed form, and never carry a selection into the next request.
  if (pairing) return <PairingForm key={pairing.pairingId} pairing={pairing} projects={projects} onResult={setNotice} />
  return notice && (
    <div className="website-feedback" role={notice.failed ? 'alert' : 'status'}>
      {notice.message}
    </div>
  )
}

function PairingForm({ pairing, projects, onResult }: {
  pairing: AgentOSPairingPrompt
  projects: WorkspaceProject[]
  onResult: (result: { message: string; failed: boolean }) => void
}) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const [selection, setSelection] = useState('')
  const [existing, setExisting] = useState<WebsiteBindingPublic | null>(null)
  const [checking, setChecking] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const available = projects.filter(project => !project.pathMissing)
  const projectId = existing?.projectId ?? (selection || (available.length === 1 ? available[0].id : ''))
  const project = available.find(item => item.id === projectId)

  useLayoutEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])

  useEffect(() => {
    let current = true
    async function checkBinding() {
      try {
        const result = await window.projectChat?.listWebsiteBindings()
        if (!current) return
        if (!result?.ok) throw new Error('unavailable')
        setExisting(result.value.find(item => item.status === 'active' && item.origin === pairing.origin) ?? null)
      } catch {
        if (current) setError(t('websiteBindings.checkError'))
      } finally {
        if (current) setChecking(false)
      }
    }
    void checkBinding()
    return () => { current = false }
  }, [pairing.origin, t])

  const submit = async (action: 'accept' | 'reject', manage = false) => {
    if (busy || (action === 'accept' && (checking || error))) return
    setBusy(true)
    try {
      const api = window.projectChat
      if (!api) throw new Error('unavailable')
      const pairingId = pairing.pairingId
      if (action === 'reject') {
        const response = api.respondToWebsitePairing({ pairingId, action })
        if (manage) window.location.hash = 'settings/website-bindings'
        await response
        return
      }
      if (!project) return
      const result = await api.respondToWebsitePairing({ pairingId, action, projectId: project.id })
      const message = result.ok
        ? t('websiteBindings.paired', { site: pairing.displayName, project: project.name })
        : t('websiteBindings.pairError')
      onResult({ message, failed: !result.ok })
      if (!result.ok) setError(message)
    } catch {
      setError(t('websiteBindings.pairError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    // RuntimePreview uses this marker to keep native previews behind the prompt.
    <dialog className="website-dialog agentos-pairing-dialog agentos-pairing-backdrop" ref={dialog}
      aria-label={t('websiteBindings.pairTitle')} aria-describedby="website-permissions"
      onCancel={event => { event.preventDefault(); void submit('reject') }}>
      <h2>{t('websiteBindings.pairTitle')}</h2>
      <WebsiteIdentity site={pairing} />
      <div id="website-permissions">
        <p>{t('websiteBindings.share')}</p>
        <p>{t('websiteBindings.private')}</p>
      </div>
      {!projects.length ? (
        <p role="status">{t('websiteBindings.initialSetup')}</p>
      ) : checking ? (
        <p role="status">{t('websiteBindings.loading')}</p>
      ) : existing ? (
        <p>{t('websiteBindings.alreadyConnected', {
          project: projects.find(item => item.id === existing.projectId)?.name ?? t('websiteBindings.removed'),
        })}</p>
      ) : available.length ? (
        <label className="agentos-pairing-dialog__project">
          {t('websiteBindings.target')}
          <select data-mm-label={t('websiteBindings.target')} aria-label={t('websiteBindings.target')}
            disabled={busy || !!error} value={project?.id ?? ''} onChange={event => setSelection(event.target.value)}>
            <option value="" disabled>{t('websiteBindings.chooseProject')}</option>
            {available.map(item => (
              <option key={item.id} value={item.id}>
                {available.some(other => other.id !== item.id && other.name === item.name)
                  ? item.name + ' · ' + item.path : item.name}
              </option>
            ))}
          </select>
        </label>
      ) : <p role="status">{t('websiteBindings.noAvailable')}</p>}
      {error && <p className="website-error" role="alert">{error}</p>}
      <footer>
        {existing && projects.length > 0 && (
          <button className="btn btn-ghost" type="button" disabled={busy} data-mm-label={t('websiteBindings.manage')}
            onClick={() => submit('reject', true)}>{t('websiteBindings.manage')}</button>
        )}
        <button className="btn btn-ghost" type="button" disabled={busy} data-mm-label={t('websiteBindings.cancel')}
          onClick={() => submit('reject')}>{t('websiteBindings.cancel')}</button>
        {projects.length > 0 && (!existing || project) && (
          <button className="btn btn-primary" type="button" disabled={!project || checking || busy || !!error}
            data-mm-label={t('websiteBindings.connect')} onClick={() => submit('accept')}>{t('websiteBindings.connect')}</button>
        )}
      </footer>
    </dialog>
  )
}
