/**
 * 设置页多后端容器壳（DI-BE-06）：
 * 顶部提供 4 个 Agent 后端切换标签，Claude Code 复用既有设置页，其余 3 个 CLI 后端使用独立配置面板并接入自动保存。
 */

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
import { CliBackendSettingsPanel } from './CliBackendSettingsPanel'

const ALL_BACKEND_TABS: readonly AgentBackendId[] = [DEFAULT_AGENT_BACKEND_ID, ...CLI_AGENT_BACKEND_IDS]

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
    await window.claudeChat.saveBackendSettings(snapshot)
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
  const [activeBackend, setActiveBackend] = useState<AgentBackendId>(() => requestedBackend() ?? DEFAULT_AGENT_BACKEND_ID)
  useEffect(() => {
    const navigate = () => {
      const requested = requestedBackend()
      if (requested) setActiveBackend(requested)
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
    if (backendId === activeBackend) return
    if (isCliBackendId(activeBackend)) {
      void autoSave.flush()
    }
    setActiveBackend(backendId)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div
        role="tablist"
        aria-label={t('settings.cli.tabs')}
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
          padding: '12px 24px 0',
        }}
      >
        {ALL_BACKEND_TABS.map((backendId) => {
          const selected = activeBackend === backendId
          const enabled =
            backendId === DEFAULT_AGENT_BACKEND_ID
              ? true
              : isCliBackendId(backendId)
                ? cliSettings?.backends[backendId]?.enabled === true
                : false
          return (
            <button data-mm-label={backendDisplayName(backendId)}
              key={backendId}
              type="button"
              role="tab"
              aria-selected={selected}
              className={selected ? 'btn btn-primary btn-compact' : 'btn btn-ghost btn-compact'}
              onClick={() => handleSelectTab(backendId)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                border: selected ? '1px solid var(--accent, #2558d9)' : '1px solid transparent',
                background: selected ? 'var(--accent-soft, rgba(37,88,217,0.12))' : undefined,
                fontWeight: selected ? 600 : 400,
              }}
            >
              <span>{backendDisplayName(backendId)}</span>
              {cliSettings && backendId !== DEFAULT_AGENT_BACKEND_ID ? (
                <span
                  style={{
                    fontSize: 11,
                    padding: '1px 6px',
                    borderRadius: 999,
                    background: enabled ? 'var(--color-token-success-background)' : 'var(--color-token-list-hover-background)',
                  }}
                >
                  {enabled ? t('settings.cli.enabled') : t('settings.cli.disabled')}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>

      {activeBackend === DEFAULT_AGENT_BACKEND_ID ? (
        <ClaudeAgentSettingsPage />
      ) : !cliSettings ? (
        <div role={failed ? 'alert' : 'status'}>
          {failed ? t('settings.cli.loadFailed') : t('settings.agentMode.loading')}
          {failed && <button data-mm-label={t('settings.autoSave.retry')} type="button" className="btn btn-ghost" onClick={loadSettings}>{t('settings.autoSave.retry')}</button>}
        </div>
      ) : isCliBackendId(activeBackend) ? (
        <div style={{ padding: '0 24px 24px' }}>
          <CliBackendSettingsPanel
            key={activeBackend}
            backendId={activeBackend}
            config={cliSettings.backends[activeBackend]}
            saveStatus={saveState.status}
            saveMessage={saveState.message}
            canRetry={saveState.canRetry}
            onRetry={() => void autoSave.retry()}
            onChangeImmediate={(updater, options) => applyCliUpdate(activeBackend, updater, 'immediate', options)}
            onChangeDebounced={(updater) => applyCliUpdate(activeBackend, updater, 'debounced')}
            onFlush={() => void autoSave.flush()}
          />
        </div>
      ) : null}
    </div>
  )
}
