/**
 * 空状态起始卡片网格（快捷提示插入 Composer）。
 * Empty-state starter grid feeding canned prompts into the composer.
 */

import { useVoiceState, useWorkspaceVoice, voiceEdit, voiceShown } from '../../multimodal/workspace-voice'
import { useSyncExternalStore, type ReactNode } from 'react'
import type { ClaudeAgentStatusSnapshot } from '../../claude-chat-types'
import { useI18n } from '../../i18n/i18n'
import type { HomePluginRunItem } from '../../desktop-types'
import type { AgentSettingsPanelId, FileTreeNode, ProjectSkillRunRequest, ThreadMetadata, ThreadRunState, WorkspaceProject } from '../types'
import type { WorkspaceAgentModeState } from '../useWorkspaceAgentMode'
import { ProjectHomeProjectSelector, ProjectHomeSurface } from './ProjectHomeSurface'
import { ProjectHomeRuntimeView, type ProjectHomeRuntimeController } from './ProjectHomeRuntimeView'
import { interfaceAliases, projectInterfaceTab } from '../sidebar-navigation'

export type ProjectHomeRuntimeContext = ProjectHomeRuntimeController & {
  hasExistingInterface?: boolean
  viewMode: 'overview' | 'runtime'
  onViewModeChange: (mode: 'overview' | 'runtime') => void
}
let projectHomeRuntimeContext: ProjectHomeRuntimeContext | null = null
const projectHomeRuntimeListeners = new Set<() => void>()

/** AppShell configures the project-home-only Runtime host without changing the existing overview surface. */
export function configureProjectHomeRuntime(context: ProjectHomeRuntimeContext | null) {
  projectHomeRuntimeContext = context
  projectHomeRuntimeListeners.forEach((listener) => listener())
}

function useProjectHomeRuntimeContext() {
  return useSyncExternalStore(
    (listener) => { projectHomeRuntimeListeners.add(listener); return () => projectHomeRuntimeListeners.delete(listener) },
    () => projectHomeRuntimeContext,
    () => null,
  )
}

type ChatStartViewProps = {
  settingsOnly?: boolean
  project: WorkspaceProject
  projects: WorkspaceProject[]
  projectOrderIds: readonly string[]
  composer: ReactNode
  agentMode: WorkspaceAgentModeState
  agentModeEnabled: boolean
  todoEnabled: boolean
  agentModeLoading: boolean
  agentStatusSnapshot: ClaudeAgentStatusSnapshot | null
  agentSettingsOpen: boolean
  agentSettingsPanel: AgentSettingsPanelId
  onOpenAgentSettings: (panel: AgentSettingsPanelId) => void
  onAgentSettingsPanelChange: (panel: AgentSettingsPanelId) => void
  onCloseAgentSettings: () => void
  threads: ThreadMetadata[]
  threadRunStates: Record<string, ThreadRunState>
  hiddenSkillPaths: string[]
  heading?: string
  chatBlocked?: boolean
  onStartDataCardDraft: () => void
  onCreateProject: (mode: 'scratch' | 'existing') => void | Promise<void>
  onSelectProject: (projectId: string) => void
  onEditHomePluginCard: (item: HomePluginRunItem) => void
  onOpenProjectFile: (node: FileTreeNode) => void
  onRunProjectSkill: (projectId: string, skill: ProjectSkillRunRequest) => void
  onStopProjectSkillRun: (projectId: string, skillPath: string) => void
  onRefreshAgentStatus: (refresh?: boolean) => void
}

/** 项目主页空状态 / Project home empty rail */
export function ChatStartView({
  settingsOnly = false,
  project,
  projects,
  projectOrderIds,
  composer,
  agentMode,
  agentModeEnabled,
  agentModeLoading,
  heading,
  chatBlocked,
  onCreateProject,
  onSelectProject,
  ...homeProps
}: ChatStartViewProps) {
  const { t } = useI18n()
  const context = useProjectHomeRuntimeContext()
  const runtimeContext = context?.project.id === project.id ? context : null
  const projectHomeViewMode = runtimeContext?.viewMode ?? 'overview'
  const currentMode = useVoiceState(projectHomeViewMode)
  useWorkspaceVoice(!settingsOnly && runtimeContext && [project.id, projectHomeViewMode], {
    projectInterface: () => runtimeContext && voiceEdit(project.id,
      () => runtimeContext.onViewModeChange('runtime'), () => currentMode.current === 'runtime' && voiceShown('.project-home-runtime-panel')),
  }, '.project-home-view-tabs')
  const interfaceLabel = t(projectInterfaceTab(runtimeContext))

  const showCards = !settingsOnly && agentModeEnabled && projectHomeViewMode === 'overview'
  const surface = (
    <ProjectHomeSurface
      key={project.path}
      {...homeProps}
      project={project}
      projects={projects}
      projectOrderIds={projectOrderIds}
      agent={agentMode}
      loading={agentModeLoading}
      onCreateProject={onCreateProject}
      onSelectProject={onSelectProject}
      settingsOnly={!showCards}
    />
  )
  if (settingsOnly) return surface

  return (
    <div className="chat-start-view">
      {project.pathMissing ? (
        <div className="project-path-missing-banner" role="status">
          <strong>{t('shell.projectPathMissing')}</strong>
          <p>{t('shell.projectPathMissingHint')}</p>
        </div>
      ) : null}
      {!showCards && homeProps.agentSettingsOpen ? surface : null}
      <div className="chat-start-view__hero" id="chat-project-home">
        <h1>{heading ?? t('chat.emptyHeading')}</h1>
        {!heading && !chatBlocked && !project.pathMissing && <p className="chat-start-guide">
          {t('chat.projectChatGuide', { name: project.name })}
        </p>}
      </div>
      {composer}
      <div className="chat-start-view__below-composer">
        <div className="project-home-view-tabs" data-testid="project-home-view-tabs" role="tablist" aria-label={t('runtime.projectRuntime')}
          data-mm-label={t('runtime.projectRuntime')}
          onKeyDown={event => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const overview = event.key === 'Home' || (event.key !== 'End' && projectHomeViewMode !== 'overview')
            event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[overview ? 0 : 1]?.focus()
            runtimeContext?.onViewModeChange(overview ? 'overview' : 'runtime')
          }}>
          <button data-mm-label={t('runtime.overview')} type="button" role="tab" aria-selected={projectHomeViewMode === 'overview'}
            tabIndex={projectHomeViewMode === 'overview' ? 0 : -1} data-testid="project-home-view-tab-overview"
            onClick={() => runtimeContext?.onViewModeChange('overview')}>{t('runtime.overview')}</button>
          <button data-mm-label={interfaceLabel} data-mm-aliases={interfaceAliases}
            type="button" role="tab" aria-selected={projectHomeViewMode === 'runtime'}
            tabIndex={projectHomeViewMode === 'runtime' ? 0 : -1} data-testid="project-home-view-tab-runtime"
            title={interfaceLabel + ' · ' + t('runtime.runtimeTab')} onClick={() => runtimeContext?.onViewModeChange('runtime')}>
            {interfaceLabel}
          </button>
        </div>
        {projectHomeViewMode === 'runtime' && runtimeContext ? (
          <div className="project-home-runtime-panel" data-testid="project-home-runtime-panel">
            <ProjectHomeRuntimeView controller={runtimeContext} />
          </div>
        ) : (
          <div className="project-home-overview-panel" data-testid="project-home-overview-panel">
            {agentModeEnabled ? (
              surface
            ) : (
              <ProjectHomeProjectSelector
                project={project}
                projects={projects}
                projectOrderIds={projectOrderIds}
                onCreateProject={onCreateProject}
                onSelectProject={onSelectProject}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}
