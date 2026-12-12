/**
 * 通用 CLI Agent 后端配置面板（Codex / Antigravity / DeepSeek Harness 复用）。
 * Reusable CLI backend configuration panel with path detection, availability test, and auto-save.
 */

import { useI18n } from '../../i18n/i18n'
import { useEffect, useRef, useState } from 'react'
import type {
  CliAgentBackendConfig,
  CliAgentBackendId,
  CliAgentBackendTestResult,
} from '../../claude-chat-types'
import type { AutoSaveStatus } from '../../hooks/useAutoSave'
import { backendDisplayName } from '../../model-pick'
import { SaveStatusIndicator } from '../SaveStatusIndicator'

type CliBackendSettingsPanelProps = {
  backendId: CliAgentBackendId
  config: CliAgentBackendConfig
  hydrated: boolean
  saveStatus: AutoSaveStatus
  saveMessage: string | null
  canRetry: boolean
  onRetry: () => void
  onChangeImmediate: (
    updater: (prev: CliAgentBackendConfig) => CliAgentBackendConfig,
    options?: { discreteRollback?: boolean },
  ) => void
  onChangeDebounced: (updater: (prev: CliAgentBackendConfig) => CliAgentBackendConfig) => void
  onFlush: () => void
}

const BACKEND_HINTS: Record<CliAgentBackendId, { binary: string; protocol: string; installHint: string }> = {
  codex: {
    binary: 'codex',
    protocol: 'codex app-server (JSON-RPC 2.0 over stdio)',
    installHint: 'npm i -g @openai/codex',
  },
  antigravity: {
    binary: 'agy',
    protocol: 'agy acp (ACP JSON-RPC 2.0 over stdio)',
    installHint: '安装 Antigravity CLI 并确保 agy 在 PATH 中',
  },
  'deepseek-harness': {
    binary: 'dsh',
    protocol: 'dsh --profile sdk (JSON-RPC 2.0 over stdio)',
    installHint: '安装 DeepSeek Harness CLI (dsh) 并在设置中配置路径',
  },
}

export function CliBackendSettingsPanel({
  backendId,
  config,
  hydrated,
  saveStatus,
  saveMessage,
  canRetry,
  onRetry,
  onChangeImmediate,
  onChangeDebounced,
  onFlush,
}: CliBackendSettingsPanelProps) {
  const { t } = useI18n()
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<CliAgentBackendTestResult | null>(null)
  const [newModelInput, setNewModelInput] = useState('')
  const generation = useRef(0)
  const mountedRef = useRef(true)
  const configRef = useRef(config)
  configRef.current = config

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      generation.current++
    }
  }, [])

  useEffect(() => {
    generation.current++
    setTestResult(null)
    setTesting(false)
  }, [backendId, config.executablePath, config.profile, config.provider, config.defaultModel])

  const hint = BACKEND_HINTS[backendId]
  const displayName = backendDisplayName(backendId)

  const handleTest = async () => {
    if (!window.claudeChat?.testBackend) return
    const targetBackendId = backendId
    const current = configRef.current
    const request = ++generation.current
    const isCurrent = () => mountedRef.current && request === generation.current &&
      current.executablePath === configRef.current.executablePath && current.profile === configRef.current.profile &&
      current.provider === configRef.current.provider && current.defaultModel === configRef.current.defaultModel
    setTesting(true)
    setTestResult(null)
    try {
      const result = await window.claudeChat.testBackend({
        backendId: targetBackendId,
        executablePath: current.executablePath,
        profile: current.profile, provider: current.provider, model: current.defaultModel,
      })
      if (!isCurrent() || result.backendId !== targetBackendId) return
      setTestResult(result)
      if (result.available && result.discoveredModels && result.discoveredModels.length > 0) {
        const discovered = result.discoveredModels
        onChangeImmediate((prev) => {
          if (!isCurrent() || current !== prev) return prev
          const merged = Array.from(new Set([...prev.models, ...discovered]))
          return {
            ...prev,
            models: merged,
            defaultModel: prev.defaultModel || merged[0] || '',
          }
        })
      }
    } catch (error) {
      if (!isCurrent()) return
      setTestResult({
        backendId: targetBackendId,
        available: false,
        reason: error instanceof Error ? error.message : String(error),
      })
    } finally {
      if (isCurrent()) setTesting(false)
    }
  }

  const handleAddModel = () => {
    const trimmed = newModelInput.trim()
    if (!trimmed) return
    if (config.models.includes(trimmed)) {
      setNewModelInput('')
      return
    }
    onChangeImmediate((prev) => {
      if (prev.models.includes(trimmed)) return prev
      const nextModels = [...prev.models, trimmed]
      return {
        ...prev,
        models: nextModels,
        defaultModel: prev.defaultModel || trimmed,
      }
    })
    setNewModelInput('')
  }

  const handleRemoveModel = (model: string) => {
    onChangeImmediate((prev) => {
      const nextModels = prev.models.filter((item) => item !== model)
      return {
        ...prev,
        models: nextModels,
        defaultModel: prev.defaultModel === model ? nextModels[0] ?? '' : prev.defaultModel,
      }
    })
  }

  return (
    <div className="settings-section-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{displayName}</h3>
          <p style={{ margin: '4px 0 0', fontSize: 12, opacity: 0.72 }}>
            协议：{hint.protocol}
          </p>
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 12 }}>
          <SaveStatusIndicator
            status={saveStatus}
            message={saveMessage}
            canRetry={canRetry}
            onRetry={onRetry}
            testId={`cli-backend-save-status-${backendId}`}
          />
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13 }}>
            <input
              type="checkbox"
              checked={config.enabled}
              disabled={!hydrated}
              onChange={(e) =>
                onChangeImmediate(
                  (prev) => ({ ...prev, enabled: e.target.checked }),
                  { discreteRollback: true },
                )
              }
            />
            <span>启用 {displayName}</span>
          </label>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <label style={{ fontSize: 13, fontWeight: 500 }}>
          CLI 可执行文件路径（留空自动探测 <code>{hint.binary}</code>）
        </label>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            type="text"
            className="settings-input"
            style={{ flex: 1 }}
            placeholder={`留空自动探测 ${hint.binary}（如 ~/.npm-global/bin/${hint.binary}）`}
            value={config.executablePath}
            onChange={(e) => {
              const value = e.target.value
              onChangeDebounced((prev) => ({ ...prev, executablePath: value }))
            }}
            onBlur={onFlush}
          />
          <button
            type="button"
            className="btn btn-secondary"
            disabled={testing}
            onClick={() => void handleTest()}
          >
            {testing ? '检测中...' : '检测'}
          </button>
        </div>
        <div style={{ fontSize: 12, opacity: 0.68 }}>
          安装参考：{hint.installHint}
        </div>
      </div>

      {backendId === 'deepseek-harness' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label htmlFor="dsh-provider">Provider</label>
          <input id="dsh-provider" className="settings-input" placeholder="deepseek-official"
            value={config.provider ?? 'deepseek-official'} onBlur={onFlush}
            onChange={event => {
              const provider = event.currentTarget.value
              onChangeDebounced(prev => ({ ...prev, provider }))
            }} />
          <label style={{ fontSize: 13, fontWeight: 500 }}>运行 Profile</label>
          <input
            type="text"
            className="settings-input"
            placeholder="sdk"
            value={config.profile ?? 'sdk'}
            onChange={(e) => {
              const value = e.target.value
              onChangeDebounced((prev) => ({ ...prev, profile: value }))
            }}
            onBlur={onFlush}
          />
        </div>
      ) : null}

      {testResult ? (
        <div
          role="status"
          style={{
            padding: '10px 12px',
            borderRadius: 8,
            fontSize: 12,
            border: '1px solid',
            borderColor: testResult.available ? 'rgba(34,197,94,0.35)' : 'rgba(239,68,68,0.35)',
            background: testResult.available ? 'rgba(34,197,94,0.08)' : 'rgba(239,68,68,0.08)',
          }}
        >
          <div>{t('chat.probeVersion')} · {testResult.version || t('chat.probeUnknown')}</div>
          <div>{t('chat.probeProtocol')} · {t(testResult.handshake === 'passed' ? 'chat.probePassed' : testResult.handshake === 'failed' ? 'chat.probeFailed' : 'chat.probeUnknown')}</div>
          <div>{t('chat.probeAccount')} · {t('chat.probeUnknown')}</div>
          <div>{t('chat.probeModels')} · {testResult.discoveredModels?.length ? t('chat.detectedModels', { count: testResult.discoveredModels.length }) : t('chat.probeUnknown')}</div>
          {testResult.executablePath && <div>{testResult.executablePath}</div>}
          {!testResult.available && <strong>{testResult.reason || t('chat.probeFailed')}</strong>}
        </div>
      ) : null}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <label style={{ fontSize: 13, fontWeight: 500 }}>默认模型</label>
        <select
          className="settings-input"
          value={config.defaultModel}
          onChange={(e) => {
            const value = e.target.value
            onChangeImmediate((prev) => ({ ...prev, defaultModel: value }))
          }}
        >
          {config.models.length === 0 ? <option value="">（请先添加至少 1 个模型）</option> : null}
          {config.models.map((model) => (
            <option key={model} value={model}>
              {model}
            </option>
          ))}
        </select>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <label style={{ fontSize: 13, fontWeight: 500 }}>候选模型列表（将聚合展示在对话框模型选择器中）</label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {config.models.map((model) => (
            <span
              key={model}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 10px',
                borderRadius: 999,
                fontSize: 12,
                background: 'var(--bg-subtle, rgba(128,128,128,0.12))',
              }}
            >
              <span>{model}</span>
              <button
                type="button"
                aria-label={`移除 ${model}`}
                style={{
                  border: 'none',
                  background: 'transparent',
                  cursor: 'pointer',
                  padding: 0,
                  lineHeight: 1,
                  opacity: 0.7,
                }}
                onClick={() => handleRemoveModel(model)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            type="text"
            className="settings-input"
            style={{ flex: 1 }}
            placeholder="输入模型 ID，如 gpt-5.4 / gemini-3-pro / deepseek-reasoner"
            value={newModelInput}
            onChange={(e) => setNewModelInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                handleAddModel()
              }
            }}
          />
          <button type="button" className="btn btn-secondary" onClick={handleAddModel}>
            添加模型
          </button>
        </div>
      </div>
    </div>
  )
}
