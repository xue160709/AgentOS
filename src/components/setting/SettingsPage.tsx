/**
 * 设置路由分发器：模型 / 技能 / Agent Mode 子页。
 * Router component switching settings categories (models, skills, agent mode).
 */

import '../../styles/settings-page.css'
import { AgentModeSettingsPage } from './AgentModeSettingsPage'
import { AppUpdateSettingsPage } from './AppUpdateSettingsPage'
import { DeveloperSettingsPage } from './DeveloperSettingsPage'
import { AgentBackendsSettingsPage } from './AgentBackendsSettingsPage'
import { WeixinPage } from '../WeixinPage'
import { GlobalMcpSettingsPage } from './McpSettingsPage'
import type { ClaudeAgentStatusSnapshot } from '../../claude-chat-types'
import { GlobalWebSearchSettingsPage } from './ClaudeAgentSettingsPage'
import { ProjectSkillsSettingsPage } from './ProjectSkillsSettingsPage'
import { WebsiteBindingsSettingsPage } from './WebsiteBindingsSettingsPage'
import { isDeveloperSettingsEnabled } from '../app-shell-constants'
import type { AgentSettingsPanelId, SettingsCategoryId, WorkspaceProject } from '../types'

export { AgentBackendsSettingsPage, ProjectSkillsSettingsPage }

type SettingsPageProps = {
  mcpAgentStatus: ClaudeAgentStatusSnapshot | null
  onTryMcp: (prompt:string)=>void
  hidden: boolean
  settingsCategory: SettingsCategoryId
  activeProject: WorkspaceProject
  projects: WorkspaceProject[]
  showWorkbenchInSidebar: boolean
  showProjectSkillsInSidebar: boolean
  onShowWorkbenchInSidebarChange: (enabled: boolean) => void
  onShowProjectSkillsInSidebarChange: (enabled: boolean) => void
  onOpenAgentSettings: (panel: AgentSettingsPanelId) => void
}

/** `#settings/<category>` 容器 / Host for hash-routed settings sections */
export function SettingsPage({
  hidden, mcpAgentStatus, onTryMcp,
  settingsCategory,
  activeProject,
  projects,
  showWorkbenchInSidebar,
  showProjectSkillsInSidebar,
  onShowWorkbenchInSidebarChange,
  onShowProjectSkillsInSidebarChange,
  onOpenAgentSettings,
}: SettingsPageProps) {
  if (hidden) {
    return null
  }

  if (settingsCategory === 'weixin') return <WeixinPage settings />
  if (settingsCategory === 'skills') {
    return (
      <ProjectSkillsSettingsPage
        showWorkbench={showWorkbenchInSidebar}
        onShowWorkbenchChange={onShowWorkbenchInSidebarChange}
        enabled={showProjectSkillsInSidebar}
        onEnabledChange={onShowProjectSkillsInSidebarChange}
      />
    )
  }

  if (settingsCategory === 'agent') {
    return <AgentModeSettingsPage key={activeProject.path} project={activeProject} />
  }

  if (settingsCategory === 'website-bindings') {
    return <WebsiteBindingsSettingsPage projects={projects} />
  }

  if (settingsCategory === 'mcp') {
    return <GlobalMcpSettingsPage key={activeProject.path} projects={projects} agentStatus={mcpAgentStatus} onTryMcp={onTryMcp} activeProject={activeProject} onOpenAgentSettings={onOpenAgentSettings} />
  }

  if (settingsCategory === 'search') {
    return <GlobalWebSearchSettingsPage />
  }

  if (settingsCategory === 'updates') {
    return <AppUpdateSettingsPage />
  }

  if (settingsCategory === 'developer' && isDeveloperSettingsEnabled()) {
    return <DeveloperSettingsPage />
  }

  return <AgentBackendsSettingsPage />
}
