/**
 * 设置页多后端容器壳（DI-BE-06）：
 * 顶部提供 4 个 Agent 后端切换标签，Claude Code 复用既有设置页，其余 3 个 CLI 后端使用独立配置面板并接入自动保存。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CLI_AGENT_BACKEND_IDS,
  DEFAULT_AGENT_BACKEND_ID,
  type AgentBackendId,
  type CliAgentBackendConfig,
  type CliAgentBackendId,
  type CliAgentBackendSettings,
} from '../../claude-chat-types'
import { useAutoSave } from '../../hooks/useAutoSave'
import { backendDisplayName, isCliBackendId } from '../../model-pick'
import { ClaudeAgentSettingsPage } from './ClaudeAgentSettingsPage'
import { CliBackendSettingsPanel } from './CliBackendSettingsPanel'

const ALL_BACKEND_TABS: readonly AgentBackendId[] = [DEFAULT_AGENT_BACKEND_ID, ...CLI_AGENT_BACKEND_IDS]

const FALLBACK_CLI_SETTINGS: CliAgentBackendSettings = {
  version: 1,
  backends: {
    codex: { enabled: false, executablePath: '', defaultModel: 'gpt-5.4', models: ['gpt-5.4', 'gpt-5.3-codex', 'o3'], extraArgs: [] },
    antigravity: { enabled: false, executablePath: '', defaultModel: 'gemini-3-pro', models: ['gemini-3-pro', 'gemini-3-flash'], extraArgs: [] },
    'deepseek-harness': { enabled: false, executablePath: '', defaultModel: 'deepseek-reasoner', models: ['deepseek-reasoner', 'deepseek-chat'], extraArgs: [], profile: 'sdk' },
  },
}

export function AgentBackendsSettingsPage() {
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
  const [cliSettings, setCliSettings] = useState<CliAgentBackendSettings>(FALLBACK_CLI_SETTINGS)
  const [hydrated, setHydrated] = useState(false)

  const cliSettingsRef = useRef<CliAgentBackendSettings>(FALLBACK_CLI_SETTINGS)
  const hydratedRef = useRef(false)

  const autoSave = useAutoSave<CliAgentBackendSettings>({
    save: async (snapshot) => {
      if (!window.claudeChat?.saveBackendSettings) {
        return { ok: false, error: 'Backend settings bridge unavailable' }
      }
      await window.claudeChat.saveBackendSettings(snapshot)
      return { ok: true }
    },
  })

  useEffect(() => {
    let cancelled = false
    window.claudeChat?.getBackendSettings?.()
      .then((loaded) => {
        if (!cancelled && loaded?.backends) {
          cliSettingsRef.current = loaded
          setCliSettings(loaded)
        }
        if (!cancelled) {
          hydratedRef.current = true
          setHydrated(true)
        }
      })
      .catch(() => {
        if (!cancelled) {
          hydratedRef.current = true
          setHydrated(true)
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const applyCliUpdate = useCallback(
    (
      backendId: CliAgentBackendId,
      updater: (prev: CliAgentBackendConfig) => CliAgentBackendConfig,
      mode: 'immediate' | 'debounced',
      options?: { discreteRollback?: boolean },
    ) => {
      const prevSettings = cliSettingsRef.current
      const prevConfig = prevSettings.backends[backendId]
      const nextConfig = updater(prevConfig)
      const nextSettings: CliAgentBackendSettings = {
        ...prevSettings,
        backends: {
          ...prevSettings.backends,
          [backendId]: nextConfig,
        },
      }
      cliSettingsRef.current = nextSettings
      setCliSettings(nextSettings)

      if (!hydratedRef.current) return

      if (mode === 'immediate') {
        void autoSave.saveNow(
          nextSettings,
          options?.discreteRollback
            ? {
                onRollback: () => {
                  const rolledBack: CliAgentBackendSettings = {
                    ...cliSettingsRef.current,
                    backends: {
                      ...cliSettingsRef.current.backends,
                      [backendId]: prevConfig,
                    },
                  }
                  cliSettingsRef.current = rolledBack
                  setCliSettings(rolledBack)
                },
              }
            : undefined,
        )
      } else {
        autoSave.scheduleSave(nextSettings)
      }
    },
    [autoSave.saveNow, autoSave.scheduleSave],
  )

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
        aria-label="Agent 后端选择"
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
                ? cliSettings.backends[backendId]?.enabled === true
                : false
          return (
            <button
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
              {backendId !== DEFAULT_AGENT_BACKEND_ID ? (
                <span
                  style={{
                    fontSize: 11,
                    padding: '1px 6px',
                    borderRadius: 999,
                    background: enabled ? 'rgba(34,197,94,0.18)' : 'rgba(128,128,128,0.18)',
                  }}
                >
                  {enabled ? '已启用' : '未启用'}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>

      {activeBackend === DEFAULT_AGENT_BACKEND_ID ? (
        <ClaudeAgentSettingsPage />
      ) : isCliBackendId(activeBackend) ? (
        <div style={{ padding: '0 24px 24px' }}>
          <CliBackendSettingsPanel
            key={activeBackend}
            backendId={activeBackend}
            config={cliSettings.backends[activeBackend]}
            hydrated={hydrated}
            saveStatus={autoSave.status}
            saveMessage={autoSave.message}
            canRetry={autoSave.canRetry}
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
