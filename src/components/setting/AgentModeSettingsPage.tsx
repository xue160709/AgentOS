/**
 * Agent Mode 项目设置：USER/IDENTITY 自动保存（600ms 防抖 + 失焦/切项目/卸载 flush）。
 * Agent Mode project panel editing USER/IDENTITY blobs via desktop IPC.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { IconInline } from '../../icon-inline'
import { useI18n } from '../../i18n/i18n'
import { useAutoSave } from '../../hooks/useAutoSave'
import { SaveStatusIndicator } from '../SaveStatusIndicator'
import type { WorkspaceProject } from '../types'

type AgentModeSettingsPageProps = {
  project: WorkspaceProject
}

type AgentModeSnapshot = {
  projectPath: string
  user: string
  identity: string
}

/** `#settings/agent` 视图 / Agent Mode settings route */
export function AgentModeSettingsPage({ project }: AgentModeSettingsPageProps) {
  const { t } = useI18n()
  const [user, setUser] = useState('')
  const [identity, setIdentity] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadNotice, setLoadNotice] = useState('')
  const [hydrated, setHydrated] = useState(false)

  const loadSeqRef = useRef(0)
  const activeProjectPathRef = useRef(project.path)
  const draftRef = useRef({ user: '', identity: '' })
  const bridgeAvailable = typeof window !== 'undefined' && typeof window.desktop?.saveAgentModeSettings === 'function'

  const autoSave = useAutoSave<AgentModeSnapshot>({
    save: async (snapshot) => {
      const saveAgentModeSettings = window.desktop?.saveAgentModeSettings
      if (!saveAgentModeSettings) {
        return { ok: false, error: t('settings.agentMode.bridgeUnavailable') }
      }
      const result = await saveAgentModeSettings(snapshot.projectPath, {
        user: snapshot.user,
        identity: snapshot.identity,
      })
      if (!result.ok) {
        return { ok: false, error: result.message }
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('agentos:project-agent-settings-changed', {
            detail: { projectPath: snapshot.projectPath },
          }),
        )
      }
      return { ok: true }
    },
  })

  const loadProject = useCallback(async (projectPath: string) => {
    const getAgentModeSettings = window.desktop?.getAgentModeSettings
    if (!getAgentModeSettings) {
      setHydrated(false)
      setLoadNotice(t('settings.agentMode.bridgeUnavailable'))
      return
    }

    const seq = ++loadSeqRef.current
    setHydrated(false)
    setLoading(true)
    setLoadNotice(t('settings.agentMode.loading'))
    try {
      const result = await getAgentModeSettings(projectPath)
      if (seq !== loadSeqRef.current || activeProjectPathRef.current !== projectPath) return
      if (!result.ok) {
        setLoadNotice(result.message)
        return
      }
      draftRef.current = { user: result.settings.user, identity: result.settings.identity }
      setUser(result.settings.user)
      setIdentity(result.settings.identity)
      setHydrated(true)
      setLoadNotice('')
    } catch (error) {
      if (seq !== loadSeqRef.current || activeProjectPathRef.current !== projectPath) return
      setLoadNotice(error instanceof Error ? error.message : String(error))
    } finally {
      if (seq === loadSeqRef.current) setLoading(false)
    }
  }, [t])

  useEffect(() => {
    // SettingsPage 按路径挂载。卸载由 useAutoSave 排空原项目队列。
    void loadProject(project.path)
  }, [loadProject, project.path])

  const handleUserChange = (nextUser: string) => {
    draftRef.current.user = nextUser
    setUser(nextUser)
    if (!hydrated || !bridgeAvailable) return
    autoSave.scheduleSave({
      projectPath: project.path,
      user: nextUser,
      identity: draftRef.current.identity,
    })
  }

  const handleIdentityChange = (nextIdentity: string) => {
    draftRef.current.identity = nextIdentity
    setIdentity(nextIdentity)
    if (!hydrated || !bridgeAvailable) return
    autoSave.scheduleSave({
      projectPath: project.path,
      user: draftRef.current.user,
      identity: nextIdentity,
    })
  }

  const handleBlur = () => {
    if (!hydrated || !bridgeAvailable) return
    void autoSave.flush()
  }

  return (
    <section className="app-main-inner settings-page settings-page--agent-mode" id="panel-settings" aria-hidden={false}>
      <header className="settings-page-header settings-page-header--with-status">
        <div className="settings-page-header__main">
          <h1 className="app-main-heading">{t('settings.agentMode.pageTitle')}</h1>
          <p className="settings-lede">{t('settings.agentMode.pageLede', { name: project.name })}</p>
        </div>
        <SaveStatusIndicator
          status={autoSave.status}
          message={autoSave.message}
          canRetry={autoSave.canRetry}
          onRetry={() => void autoSave.retry()}
          testId="agent-mode-save-status"
        />
      </header>

      <div className="settings-stack">
        <section className="settings-section" aria-labelledby="agent-mode-context-heading">
          <h2 id="agent-mode-context-heading" className="settings-section-heading">
            {t('settings.agentMode.contextHeading')}
          </h2>
          <p className="settings-section-caption">{t('settings.agentMode.contextCaption')}</p>

          {loadNotice && (
            <div className="settings-inline-notice" role={loading ? 'status' : 'alert'}>
              {loadNotice}
              {!loading && bridgeAvailable && (
                <button type="button" className="btn btn-ghost btn-compact" data-mm-label={t('settings.autoSave.retry')} onClick={() => void loadProject(project.path)}>
                  {t('settings.autoSave.retry')}
                </button>
              )}
            </div>
          )}
          <div className="settings-group">
            <div className="settings-field-row settings-field-row--textarea">
              <div className="settings-field-row__meta">
                <label htmlFor="agent-mode-user" className="settings-field-row__label">
                  <IconInline name="user" />
                  {t('settings.agentMode.userLabel')}
                </label>
                <p className="settings-field-row__hint">{t('settings.agentMode.userHint')}</p>
              </div>
              <textarea
                id="agent-mode-user"
                className="settings-input settings-textarea"
                rows={5}
                value={user}
                disabled={!hydrated || !bridgeAvailable}
                spellCheck={false}
                placeholder={t('settings.agentMode.userPlaceholder')}
                data-mm-label={t('settings.agentMode.userLabel')}
                data-mm-aliases={t('settings.agentMode.userHint')}
                data-mm-exposure="value"
                onChange={(event) => handleUserChange(event.target.value)}
                onBlur={handleBlur}
              />
            </div>

            <div className="settings-field-row settings-field-row--textarea">
              <div className="settings-field-row__meta">
                <label htmlFor="agent-mode-identity" className="settings-field-row__label">
                  <IconInline name="agent" />
                  {t('settings.agentMode.identityLabel')}
                </label>
                <p className="settings-field-row__hint">{t('settings.agentMode.identityHint')}</p>
              </div>
              <textarea
                id="agent-mode-identity"
                className="settings-input settings-textarea"
                rows={5}
                value={identity}
                disabled={!hydrated || !bridgeAvailable}
                spellCheck={false}
                placeholder={t('settings.agentMode.identityPlaceholder')}
                data-mm-label={t('settings.agentMode.identityLabel')}
                data-mm-aliases={t('settings.agentMode.identityHint')}
                data-mm-exposure="value"
                onChange={(event) => handleIdentityChange(event.target.value)}
                onBlur={handleBlur}
              />
            </div>
          </div>
        </section>
      </div>
    </section>
  )
}
