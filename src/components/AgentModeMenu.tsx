import { useEffect, useState } from 'react'
import { IconInline } from '../icon-inline'
import { useI18n } from '../i18n/i18n'
import { AgentModeDialog } from './AgentModeDialog'
import type { WorkspaceAgentModeState } from './useWorkspaceAgentMode'

type AgentModeMenuProps = {
  agent: WorkspaceAgentModeState
  onOpenSettings: () => void
}

/** 工具栏开关仅请求预览，确认后才进入设置。 */
export function AgentModeMenu({ agent, onOpenSettings }: AgentModeMenuProps) {
  const { t } = useI18n()
  const [previewFor, setPreviewFor] = useState('')
  const projectKey = JSON.stringify([agent.project?.id, agent.project?.path])
  useEffect(() => setPreviewFor(''), [projectKey])
  if (agent.enabled) {
    return (
      <button
        type="button"
        className="btn btn-toolbar"
        id="btn-agent-mode-settings"
        title={t('workspace.agentSettings')}
        aria-label={t('workspace.agentSettings')}
        disabled={agent.loading}
        data-mm-label={t('workspace.agentSettings')}
        onClick={onOpenSettings}
      >
        <IconInline name="settings" />
      </button>
    )
  }

  return (
    <>
      <label
        className={`agent-mode-toolbar-switch${agent.loading ? ' is-loading' : ''}`}
        title={t('workspace.modeFiles.previewEnable')}
      >
        <input
          className="agent-mode-toolbar-switch__input"
          type="checkbox"
          role="switch"
          aria-label={t('workspace.agentModeTitle')}
          aria-haspopup="dialog"
          checked={false}
          disabled={agent.loading || !agent.project}
          data-mm-label={t('workspace.agentModeTitle')}
          data-mm-aliases={t('workspace.agentModeToggle')}
          data-mm-exposure="value"
          onChange={() => setPreviewFor(projectKey)}
        />
        <span className="agent-mode-toolbar-switch__track" aria-hidden="true">
          <span className="agent-mode-toolbar-switch__thumb">
            <IconInline name="agent" />
          </span>
        </span>
      </label>
      {previewFor === projectKey && agent.project ? (
        <AgentModeDialog agent={agent} project={agent.project} initial="enable"
          onCancel={() => setPreviewFor('')}
          onComplete={enabled => {
            setPreviewFor('')
            if (enabled) onOpenSettings()
          }} />
      ) : null}
    </>
  )
}
