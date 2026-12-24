/** 模型账号与各工具的本机配置共享全局设置页。 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  CLI_AGENT_BACKEND_IDS,
  DEFAULT_AGENT_BACKEND_ID,
  type AgentBackendId,
  type CliAgentBackendConfig,
  type CliAgentBackendId,
  type CliAgentBackendSettings,
} from '../../claude-chat-types'
import { useI18n } from '../../i18n/i18n'
import { createAutoSaveController } from '../../hooks/useAutoSave'
import { backendDisplayName, isCliBackendId } from '../../model-pick'
import { ClaudeAgentSettingsPage } from './ClaudeAgentSettingsPage'
import { SaveStatusIndicator } from '../SaveStatusIndicator'
import { CliBackendSettingsPanel } from './CliBackendSettingsPanel'

const ALL_BACKEND_TABS: readonly AgentBackendId[] = [DEFAULT_AGENT_BACKEND_ID, 'codex', 'deepseek-harness', 'antigravity']

// 当前配置的模型合并和手工编辑共享同一窗口级草稿与队列。
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(listener => listener())
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
let draft: CliAgentBackendSettings | null = null
let loading: Promise<void> | null = null
let loadFailed = false
const autoSave = createAutoSaveController<CliAgentBackendSettings>({
  save: async snapshot => {
    if (!window.claudeChat?.saveBackendSettings) throw new Error('Backend settings bridge unavailable')
    const saved = await window.claudeChat.saveBackendSettings(snapshot)
    if (!draft) return
    for (const id of CLI_AGENT_BACKEND_IDS) {
      const current: CliAgentBackendConfig = draft.backends[id]
      const result = saved.backends[id]
      if (current.executablePath === result.executablePath && current.installed !== result.installed) {
        draft = { ...draft, backends: { ...draft.backends, [id]: { ...current, installed: result.installed } } }
        notify()
      }
    }
  },
  onStateChange: notify,
})

function loadSettings() {
  if (loading || autoSave.hasPendingWork() || autoSave.getState().status === 'error') return
  const before = draft
  loadFailed = false
  notify()
  loading = Promise.resolve().then(async () => {
    const loaded = await window.claudeChat?.getBackendSettings?.()
    if (draft !== before) return
    if (!loaded || !CLI_AGENT_BACKEND_IDS.every(id => loaded.backends?.[id])) throw new Error('Missing CLI settings')
    draft = loaded
  }).catch(() => {
    if (draft !== before) return
    draft = null
    loadFailed = true
  }).finally(() => {
    loading = null
    notify()
  })
}

function applyCliUpdate(
  backendId: CliAgentBackendId,
  updater: (prev: CliAgentBackendConfig) => CliAgentBackendConfig,
  mode: 'immediate' | 'debounced',
  options?: { discreteRollback?: boolean },
) {
  if (!draft) return
  const previous = draft
  const config = updater(previous.backends[backendId])
  if (config === previous.backends[backendId]) return
  draft = { ...previous, backends: { ...previous.backends, [backendId]: config } }
  notify()
  if (mode === 'debounced') {
    autoSave.scheduleSave(draft)
    return
  }
  void autoSave.saveNow(draft, options?.discreteRollback ? {
    previous,
    onRollback: confirmed => {
      draft = confirmed
      notify()
    },
  } : undefined)
}

export function AgentBackendsSettingsPage() {
  const { t } = useI18n()
  const requestedBackend = () => ALL_BACKEND_TABS.find(id => window.location.hash === '#settings/general/' + id)
  const [activeBackend, setActiveBackend] = useState<AgentBackendId | undefined>(requestedBackend)
  useEffect(() => {
    const navigate = () => {
      const requested = requestedBackend()
      setActiveBackend(requested)
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])
  const cliSettings = useSyncExternalStore(subscribe, () => draft)
  const failed = useSyncExternalStore(subscribe, () => loadFailed)
  const saveState = useSyncExternalStore(subscribe, autoSave.getState)
  useEffect(() => {
    loadSettings()
    const flush = () => { void autoSave.flush() }
    const visibility = () => { if (document.hidden) flush() }
    window.addEventListener('blur', flush)
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      flush()
      window.removeEventListener('blur', flush)
      window.removeEventListener('beforeunload', flush)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])

  const handleSelectTab = (backendId: AgentBackendId) => {
    if (activeBackend && isCliBackendId(activeBackend)) {
      void autoSave.flush()
    }
    setActiveBackend(activeBackend === backendId ? undefined : backendId)
  }

  useEffect(() => {
    if (!activeBackend || !requestedBackend()) return
    const frame = requestAnimationFrame(() => document.getElementById('model-tool-'+activeBackend)?.scrollIntoView({block:'nearest'}))
    return () => cancelAnimationFrame(frame)
  }, [activeBackend, cliSettings !== null])
  return (
    <ClaudeAgentSettingsPage cliSettings={cliSettings ?? undefined}>
      <section className="settings-section model-tools" aria-labelledby="model-tools-title">
        <div className="settings-section-header">
          <h2 className="settings-section-heading" id="model-tools-title">{t('settings.models.tools')}</h2>
          {!activeBackend || activeBackend === DEFAULT_AGENT_BACKEND_ID ? (
            <SaveStatusIndicator status={saveState.status} message={saveState.message}
              canRetry={saveState.canRetry} onRetry={() => void autoSave.retry()} testId="cli-tools-save-status" />
          ) : null}
        </div>
        <p className="settings-section-caption">{t('settings.models.toolsHint')}</p>
        {!cliSettings && <div role={failed?'alert':'status'}>
          {failed?t('settings.cli.loadFailed'):t('settings.agentMode.loading')}
          {failed && <button data-mm-label={t('settings.autoSave.retry')} type="button" className="btn btn-ghost" onClick={loadSettings}>{t('settings.autoSave.retry')}</button>}
        </div>}
        <div className="settings-provider-list">
          {ALL_BACKEND_TABS.map(backendId => {
            const selected = activeBackend === backendId
            const config = isCliBackendId(backendId) ? cliSettings?.backends[backendId] : undefined
            const label = backendDisplayName(backendId)
            const state = backendId === DEFAULT_AGENT_BACKEND_ID ? t('settings.models.bundled')
              : !config ? '…' : config.installed === false ? t('settings.models.notInstalled')
              : t(config.enabled ? 'settings.cli.enabled' : 'settings.cli.disabled')
            return (
              <div className="model-tool" key={backendId} id={'model-tool-' + backendId}>
                <div className="model-tool-heading">
                  <button type="button" className="model-tool-row" aria-expanded={selected}
                    onClick={() => handleSelectTab(backendId)} data-mm-label={label}>
                    <span>{label}</span>
                    <span className="model-tool-state">{state}</span>
                    <span>{t(selected ? 'settings.models.collapse' : 'settings.models.manage')}</span>
                  </button>
                  {config && isCliBackendId(backendId) && (
                    <label className="settings-switch-control model-tool-switch">
                      <input type="checkbox" className="settings-switch-input" role="switch"
                        aria-label={t('settings.cli.enable', { name: label })} data-mm-label={t('settings.cli.enable', { name: label })}
                        checked={config.enabled} disabled={config.installed === false && !config.enabled}
                        onChange={event => {
                          const enabled = event.currentTarget.checked
                          applyCliUpdate(backendId, previous => ({ ...previous, enabled }), 'immediate', { discreteRollback: true })
                        }} />
                      <span className="settings-switch-track" aria-hidden="true">
                        <span className="settings-switch-thumb" />
                      </span>
                    </label>
                  )}
                </div>
                {selected && <div className="model-tool-panel">
                  {backendId === DEFAULT_AGENT_BACKEND_ID ? <p className="model-hint">{t('settings.models.claudeLogin')}</p>
                    : config && isCliBackendId(backendId) ? (
                      <CliBackendSettingsPanel
                        key={backendId}
                        backendId={backendId}
                        config={config}
                        saveStatus={saveState.status}
                        saveMessage={saveState.message}
                        canRetry={saveState.canRetry}
                        onRetry={() => void autoSave.retry()}
                        onChangeImmediate={(updater, options) => applyCliUpdate(backendId, updater, 'immediate', options)}
                        onChangeDebounced={updater => applyCliUpdate(backendId, updater, 'debounced')}
                        onFlush={() => void autoSave.flush()}
                      />
                    ) : null}
                </div>}
              </div>
            )
          })}
        </div>
      </section>
    </ClaudeAgentSettingsPage>
  )
}
