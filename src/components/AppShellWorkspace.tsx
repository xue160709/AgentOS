import { isGroupHome, isInternalHome, isPersonalHome } from '../bot-profiles'
import { LibraryPage } from './library/LibraryPage'
import { libraryThreadAllowed } from './chat/composer-references'
import { MemoryPage } from './memory/MemoryPage'
import type { MemoryTarget } from '../memory-contract'
import { WorkspaceFileActions } from './WorkspaceFileActions'
/**
 * 中央工作区：聊天页、文档、设置与侧栏抽屉协同。
 * Center pane coordinating Chat/Docs/Settings routes plus auxiliary drawers.
 */

import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useUnreadThreads } from './collaboration/unread'
import { sideChatAliases } from './sidebar-navigation'
import { CollaborationPanel, type Fields, type Prefill } from './collaboration/Panel'
import { useLabels } from './collaboration/labels'
import { lastGroup } from '../group-chat'
import { SelectionActions } from './collaboration/SelectionActions'
import { RecentReader } from './RecentChats'
import { IconInline } from '../icon-inline'
import { useI18n } from '../i18n/i18n'
import { SemanticButton, semanticAliases } from '../multimodal/semantic-controls'
import { mcpStatus, mcpSupported } from '../mcp-connections'
import { isLegacyClaudeThread, sameModelPick } from '../model-pick'
import type { AgentContextSlashItem, AgentKnowledgeSearchItem, ChatModelPick, ClaudeAgentStatusSnapshot, ProjectFileSearchItem } from '../claude-chat-types'
import { CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, CLAUDE_AGENT_SETTINGS_CHANGED_EVENT, OPEN_AGENT_STATUS_EVENT } from '../app-events'
import type {
  TranscriptItem,
  AgentSettingsPanelId,
  AppSearchScope,
  AppViewId,
  ChatState,
  CreateWorkspaceThreadOptions,
  FileTreeNode,
  ProjectSkillRunRequest,
  SettingsCategoryId,
  ThreadRunState,
  WorkspaceProject,
  ThreadMetadata,
  RuntimeDefinition,
  RuntimeSnapshot,
  WorkspaceTab,
} from './types'
import { AgentModeMenu } from './AgentModeMenu'
import { AppAgentStatusPopover } from './AppAgentStatusPopover'
import { AppFileTreePane, type AppFileTreePaneHandle } from './AppFileTreePane'
// Opened only from the search shortcut; keep it out of first paint.
const AppSearchModal = lazy(async () => ({ default: (await import('./AppSearchModal')).AppSearchModal }))
import { fileNamed, one, useWorkspaceVoice, voiceEdit, voiceVisible } from '../multimodal/workspace-voice'
import { mediaParts, workspaceMedia } from '../workspace-media'
import { AppWorkspaceSidePanel, type OpenMedia, type WorkspaceSidePanelTab } from './AppWorkspaceSidePanel'
import { allowsChat, retainsProjectPage } from '../project-app/navigation'
import { ProjectAppHome } from '../project-app/ProjectAppHome'
import { projectSurface } from './project-surface'
import { ChatPage, type ChatPageHandle } from './chat/ChatPage'
import { projectAgentContextRoot, selectedAgentStatus } from './chat/chat-bridge'
import { DocsPage } from './DocsPage'
import { ProjectFilePreviewOverlay, type ProjectFilePreviewOverlayState } from './ProjectFilePreviewOverlay'
// Settings pulls in the whole agent/MCP/skills configuration subtree (the
// single largest renderer route). It is only reachable from an explicit
// navigation, so it must not sit in the first-paint bundle.
export const SettingsPage = lazy(async () => ({ default: (await import('./setting/SettingsPage')).SettingsPage }))
import { useWorkspaceAgentMode } from './useWorkspaceAgentMode'
import type { AgentModeSettingsResult, HomePluginRunItem } from '../desktop-types'
import { projectContent } from '../project-content'
import { fileProjectKey } from './app-file-search'
import { folderLabel, projectFolderHandle } from '../project-folder-files'
import { RuntimeWorkspace } from './RuntimeWorkspace'
import type { ChatBrokerSnapshotSource } from './chat/broker-snapshot-source'
import { WeixinPage } from './WeixinPage'
import { useThreadChatSelector } from './chat/thread-chat-state-store'
import type { RuntimeDevelopmentSnapshot } from '../runtime-development-contract'
import { runtimeDevelopmentStatus, workbenchToolbar } from './runtime-event-state'

/** 右侧辅助抽屉开关与当前标签 / Auxiliary side panel open flag and active tab */
type SidePanelState = {
  open: boolean
  tab: WorkspaceSidePanelTab
}

function withProjectMcpProbeStatus(
  snapshot: ClaudeAgentStatusSnapshot,
  agentModeResult: AgentModeSettingsResult | undefined,
): ClaudeAgentStatusSnapshot {
  if (!agentModeResult?.ok) return snapshot
  const enabledServers = agentModeResult.settings.mcpServers.filter((server) => server.enabled)
  const runtimeByName = new Map((snapshot.mcpServers ?? []).map((server) => [server.name, server]))
  const mcpServers = enabledServers.map(server => mcpStatus(
    server, true, agentModeResult.settings.mcpServerProbeCache[server.name],
    runtimeByName.get(server.name), mcpSupported(snapshot), snapshot.active,
  ))
  return {
    ...snapshot,
    health: statusHealthWithMcpServers(snapshot, mcpServers),
    mcpServers,
  }
}

function statusHealthWithMcpServers(
  snapshot: ClaudeAgentStatusSnapshot,
  mcpServers: NonNullable<ClaudeAgentStatusSnapshot['mcpServers']>,
): ClaudeAgentStatusSnapshot['health'] {
  if (snapshot.health === 'unconfigured' || snapshot.health === 'running' || snapshot.health === 'error') return snapshot.health
  const hasMcpIssue = mcpServers.some((server) => ['failed','needs-auth'].includes(server.status))
  if (hasMcpIssue) return 'partial'
  return snapshot.sessionId ? 'ready' : 'idle'
}

/** `AppShellWorkspace` 的 props：标题、活动视图、聊天委托与侧栏联动 / Props wiring title, active view, chat callbacks, and drawer prefs */
type AppShellWorkspaceProps = {
  recent?: import('../cli-activity').RecentChat
  onCloseRecent?: () => void
  workspaceTitle: string
  headerStatus: string
  activeViewId: AppViewId
  settingsCategory: SettingsCategoryId
  activeProject: WorkspaceProject
  activeThread: ThreadMetadata | undefined
  activeWorkspaceTab?: WorkspaceTab
  activeRuntimeDefinition?: RuntimeDefinition
  activeRuntime?: RuntimeSnapshot | null
  onRetryRuntime?: () => void
  onRestartRuntime?: () => void
  onStopRuntime?: () => void
  onReloadRuntime?: () => void
  onNavigateRuntime?: (direction: 'back' | 'forward') => void
  onRelocateRuntime?: () => void
  onRepairRuntime?: (kind: import('../workbench-repair').RepairKind) => Promise<void>
  onBuildRuntime?: () => void
  onCancelBuildRuntime?: () => void
  runtimeDevelopment?: RuntimeDevelopmentSnapshot
  onRuntimeDevelopmentAction?: () => void
  onResumeDevelopment?: () => Promise<void>
  onOpenRuntimeDevelopmentThread?: (threadId: string) => Promise<boolean>
  onOpenProjectInterface?: () => void
  projectDefaultModelPick?: ChatModelPick
  projectDefaultStatus?: 'loading' | 'error'
  projectHomeModelPick?: ChatModelPick
  /** Broker 快照 seam：传 store 而不是快照对象，避免每条 delta 都换一次 prop。 */
  projectChatSnapshots?: ChatBrokerSnapshotSource
  projectChatEnabled: boolean
  flushLegacyWorkspace?: () => Promise<void>
  threads: ThreadMetadata[]
  projects: WorkspaceProject[]
  projectOrderIds: readonly string[]
  threadRunStates: Record<string, ThreadRunState>
  chatRef: RefObject<ChatPageHandle | null>
  onStatusChange: (text: string) => void
  onPrivateThread: () => Promise<void>
  onOpenLibrary: () => void
  onReturnToChat: () => void
  onOpenMemory: () => void
  onNewThread: (projectId?: string, options?: CreateWorkspaceThreadOptions) => string | void
  onForkThread: (projectId: string, items: TranscriptItem[], title: string, model?: string, modelPick?: ChatModelPick) => void
  onCreateProject: (mode: 'scratch' | 'existing') => void | Promise<void>
  onDevelopProjectApp: () => void
  onProjectSettings: () => void
  onSelectProject: (projectId: string) => void
  onSelectThread: (threadId: string) => void
  onThreadChatStateChange: (threadId: string, update: ChatState | ((prev: ChatState) => ChatState)) => void
  onThreadPromptSubmit: (threadId: string, prompt: string) => void
  onThreadRunStateChange: (threadId: string, state: ThreadRunState | null) => void
  onThreadCompletionStateChange: (threadId: string, completedAt: number | null) => void
  onProjectHomeModelPickChange: (projectId: string, pick: ChatModelPick | undefined) => void
  pageTarget?: import('../project-app/pages').PageTarget
  navigationId?: string
  publishMenu: (projectId: string, items: import('../project-app/navigation').NavigationItem[]) => void
  homeModeResetKey: number
  onCreateHomePluginCardThread: (projectId: string, initialPrompt: string) => Promise<string | void> | string | void
  onEditHomePluginCard: (projectId: string, item: HomePluginRunItem) => void
  hiddenSkillPaths: string[]
  projectSkills: AgentContextSlashItem[]
  onRunProjectSkill: (projectId: string, skill: ProjectSkillRunRequest) => void
  onStopProjectSkillRun: (projectId: string, skillPath: string) => void
  showProjectSkillsInSidebar: boolean
  onShowProjectSkillsInSidebarChange: (enabled: boolean) => void
}

/** Shell 主体渲染路由器 / Shell workspace router mounting routed surfaces */
export function AppShellWorkspace({
  recent,
  onCloseRecent,
  workspaceTitle,
  headerStatus: _headerStatus,
  activeViewId,
  settingsCategory,
  activeProject,
  activeThread,
  activeWorkspaceTab,
  activeRuntimeDefinition,
  activeRuntime,
  onRetryRuntime,
  onRestartRuntime,
  onStopRuntime,
  onReloadRuntime,
  onNavigateRuntime,
  onRelocateRuntime,
  onBuildRuntime,
  onRepairRuntime,
  onCancelBuildRuntime,
  runtimeDevelopment,
  onRuntimeDevelopmentAction,
  onResumeDevelopment,
  onOpenRuntimeDevelopmentThread,
  onOpenProjectInterface,
  projectDefaultModelPick,
  projectDefaultStatus,
  projectHomeModelPick,
  projectChatSnapshots,
  projectChatEnabled,
  flushLegacyWorkspace,
  threads,
  projects,
  projectOrderIds,
  threadRunStates,
  chatRef,
  onStatusChange,
  onNewThread,
  onPrivateThread,
  onOpenLibrary,
  onReturnToChat,
  onOpenMemory,
  onForkThread,
  onCreateProject,
  onDevelopProjectApp,
  onProjectSettings,
  onSelectProject,
  onSelectThread,
  onThreadChatStateChange,
  onThreadPromptSubmit,
  onThreadRunStateChange,
  onThreadCompletionStateChange,
  onProjectHomeModelPickChange,
  pageTarget, navigationId, publishMenu, homeModeResetKey,
  onCreateHomePluginCardThread,
  onEditHomePluginCard,
  hiddenSkillPaths,
  projectSkills,
  onRunProjectSkill,
  onStopProjectSkillRun,
  showProjectSkillsInSidebar,
  onShowProjectSkillsInSidebarChange,
}: AppShellWorkspaceProps) {
  // --- Derived chrome flags (settings hide header; home “surface” vs chat stream) / 派生框架标志（设置页隐藏顶栏；首页表面对话流）---

  const { t } = useI18n()
  const runtimeDevelopmentUi = runtimeDevelopmentStatus(t, runtimeDevelopment)
  const workbenchControls = workbenchToolbar(activeRuntime, runtimeDevelopment)
  const isSettingsChromeHidden = activeViewId === 'settings'
  const [panels, updatePanels] = useState(new Map<string, SidePanelState>())
  const sidePanel = panels.get(activeProject.id) ?? { open: false, tab: 'files' as const }
  const setSidePanel = useCallback((next: SidePanelState | ((old: SidePanelState) => SidePanelState)) => {
    updatePanels(prev => {
      const old = prev.get(activeProject.id) ?? { open: false, tab: 'files' as const }
      const value = typeof next === 'function' ? next(old) : next
      return value === old ? prev : new Map(prev).set(activeProject.id, value)
    })
  }, [activeProject.id])
  const [filePreview, setFilePreview] = useState<ProjectFilePreviewOverlayState | null>(null)
  const [treeTarget, setTreeTarget] = useState<ProjectFileSearchItem>()
  const [pendingFile, setPendingFile] = useState<{ item: ProjectFileSearchItem; owner: string; findQuery?: string }>()
  const folderScope = JSON.stringify(activeProject.space?.folders)
  const [searchOpen, setSearchOpen] = useState(false)
  const [libraryTarget, setLibraryTarget] = useState<import('../library-contract').LibraryTarget>()
  useEffect(() => {
    if (activeViewId !== 'library') setLibraryTarget(undefined)
    const open = (event: Event) => {
      const target = (event as CustomEvent<import('../library-contract').LibraryTarget>).detail
      if (!target?.documentId) return
      setLibraryTarget(target)
      onOpenLibrary()
    }
    window.addEventListener('agentos:open-library', open)
    return () => window.removeEventListener('agentos:open-library', open)
  }, [activeViewId, onOpenLibrary])
  const [memoryRequest, setMemoryRequest] = useState<{ target: MemoryTarget; id: number }>()
  useEffect(() => {
    if (activeViewId !== 'memory') setMemoryRequest(undefined)
  }, [activeViewId])
  const [searchRequest, setSearchRequest] = useState<{ scope: AppSearchScope; query?: string; id: number; revision: number }>({
    scope: 'all', id: 0, revision: 0,
  })
  const [agentSettingsOpen, setAgentSettingsOpen] = useState(false)
  const [agentSettingsPanel, setAgentSettingsPanel] = useState<AgentSettingsPanelId>('project')
  const [agentStatusOpen, setAgentStatusOpen] = useState(false)
  const [agentStatusLoading, setAgentStatusLoading] = useState(false)
  const [agentStatusReply, setAgentStatusSnapshot] = useState<ClaudeAgentStatusSnapshot | null>(null)
  const [localAppLogsOpen, setLocalAppLogsOpen] = useState(false)
  const [runtimeNavigation, setRuntimeNavigation] = useState({ canGoBack: false, canGoForward: false })
  const mediaRef = useRef<OpenMedia|null>(null)
  const filePaneRef = useRef<AppFileTreePaneHandle>(null)
  const filePreviewRequestRef = useRef(0)
  const agentStatusRequestSeqRef = useRef(0)
  const statusReceipt = useRef<{ snapshot: ClaudeAgentStatusSnapshot; onRead: () => void } | undefined>(undefined)
  const autoContextRefreshKeysRef = useRef<Set<string>>(new Set())
  const agentMode = useWorkspaceAgentMode(activeProject)
  const activeThreadRunning = Boolean(activeThread && threadRunStates[activeThread.id])
  // 只订阅会话身份和目录，不订阅流式内容。
  const activeThreadSessionId = useThreadChatSelector(activeThread?.id, (chatState) => chatState.sessionId)
  const activeThreadModelPick = useThreadChatSelector(activeThread?.id, (chatState) => chatState.modelPick, sameModelPick)
  const activeThreadCwd = useThreadChatSelector(activeThread?.id, (chatState) => chatState.cwd)
  const agentStatusCwd = isInternalHome(activeProject.id) ? undefined : projectAgentContextRoot(activeProject, activeThread ? activeThreadCwd : undefined)
  const agentStatusSnapshot = selectedAgentStatus(agentStatusReply, agentStatusCwd, activeThread?.id)
  useLayoutEffect(() => {
    const receipt = statusReceipt.current
    if (!receipt || agentStatusLoading) return
    statusReceipt.current = undefined
    if (agentStatusOpen && agentStatusSnapshot === receipt.snapshot) receipt.onRead()
  }, [agentStatusOpen, agentStatusLoading, agentStatusSnapshot])
  const legacyClaude = useThreadChatSelector(activeThread?.id, isLegacyClaudeThread)
  // Only subscribe while the popover is open. The selector caches by thread snapshot.
  const lastSharedContext = useThreadChatSelector(agentStatusOpen ? activeThread?.id : undefined,
    (state) => lastGroup(state.items)?.shared,
  )
  const agentStatusRequest = useMemo(
    () => ({
      threadId: activeThread?.id,
      sessionId: activeThreadSessionId,
      modelPick: legacyClaude ? undefined : activeThreadModelPick ?? projectHomeModelPick ?? projectDefaultModelPick,
      cwd: agentStatusCwd,
    }),
    [agentStatusCwd, activeThreadModelPick, activeThreadSessionId, activeThread?.id, legacyClaude, projectDefaultModelPick, projectHomeModelPick],
  )

  const previousMessage = useThreadChatSelector(activeThread?.id, state =>
    state.items.findLast(item => item.type === 'message'))
  useWorkspaceVoice(activeThread && previousMessage?.type === 'message' && activeViewId === 'home' &&
    [activeProject.id, activeThread.id, previousMessage.id, previousMessage.content], {
    previewArtifact: ([name]) => {
      if (previousMessage?.type !== 'message' || !mediaRef.current) return
      const media = one(mediaParts(previousMessage.content).flatMap(part => {
        const file = part.source ? workspaceMedia(part.source) : undefined
        return file && !file.remote ? [file] : []
      }), file => fileNamed(file.title, name))
      if (!media) return
      return voiceEdit([previousMessage.id, media.source], () => mediaRef.current?.(media), () =>
        Array.from(document.querySelectorAll('.side-tab [aria-selected=true]')).some(node =>
          voiceVisible(node) && node.getAttribute('title') === media.title))
    },
  }, '.chat-page.has-messages')
  const hasThreadMessages = useThreadChatSelector(activeThread?.id, (chatState) => chatState.items.length > 0)
  const surface = pageTarget ? 'app' : projectSurface(activeProject, activeThread, hasThreadMessages)
  const inGroupChat = useThreadChatSelector(activeThread?.id, state => Boolean(lastGroup(state.items)))
  const canQuoteLibrary = projectChatEnabled && !activeWorkspaceTab && !activeProject.pathMissing && (activeThread || allowsChat(activeProject)) &&
    surface !== 'app' && !inGroupChat && libraryThreadAllowed(activeProject.id, activeThread)
  const showConversationFlow = surface === 'chat'
  const showProjectApp = surface === 'app' && activeViewId === 'home' && !activeWorkspaceTab && !recent
  // 打开内置视图时保留原项目页面，避免销毁网页表单或写作草稿。
  // 只有实际显示过的同一页面可保留，直接启动到设置时不启动项目应用。
  const surfaceKey = JSON.stringify([activeProject.id, pageTarget?.page.key, pageTarget?.url, pageTarget?.item ?? navigationId])
  const mountedSurface = useRef<string | undefined>(undefined)
  const retainProjectApp = retainsProjectPage(activeViewId) &&
    surface === 'app' && !activeWorkspaceTab && !recent && mountedSurface.current === surfaceKey
  useLayoutEffect(() => {
    mountedSurface.current = showProjectApp || retainProjectApp ? surfaceKey : undefined
  }, [showProjectApp, retainProjectApp, surfaceKey])
  const privateChat = isInternalHome(activeProject.id)
  const showAgentModeToolbar = !privateChat && activeViewId === 'home' && !showConversationFlow
  const showAgentStatusToolbar = !privateChat && activeViewId !== 'memory' && activeViewId !== 'library' && activeViewId !== 'weixin' && (activeViewId !== 'home' || showConversationFlow)
  const isRuntimeActive = Boolean(!recent && activeWorkspaceTab && activeRuntimeDefinition && activeViewId === 'home')
  const activeRuntimePreviewId = isRuntimeActive && activeWorkspaceTab && activeRuntime
    ? `preview-${activeWorkspaceTab.id}-${activeRuntime.generation}`
    : null

  useEffect(() => {
    setRuntimeNavigation({ canGoBack: false, canGoForward: false })
    if (!activeRuntimePreviewId) return
    let current = true
    void window.desktop?.getRuntimePreviewNavigationState?.(activeRuntimePreviewId).then((state) => {
      if (current && state?.previewId === activeRuntimePreviewId) setRuntimeNavigation({ canGoBack: state.canGoBack, canGoForward: state.canGoForward })
    })
    const unsubscribe = window.desktop?.onRuntimePreviewNavigationState?.((state) => {
      if (state.previewId === activeRuntimePreviewId) setRuntimeNavigation({ canGoBack: state.canGoBack, canGoForward: state.canGoForward })
    })
    return () => { current = false; unsubscribe?.() }
  }, [activeRuntimePreviewId])

  useEffect(() => {
    setLocalAppLogsOpen(false)
  }, [activeWorkspaceTab?.id, activeRuntime?.generation])

  // Reset inherited drawers on entry. A deliberate search can still reveal a folder from the app.

  useEffect(() => {
    if (activeViewId === 'settings' || showProjectApp) {
      setSidePanel(prev => prev.open ? { ...prev, open: false } : prev)
      setAgentStatusOpen(false)
    }
  }, [activeViewId, showProjectApp, activeProject.id, homeModeResetKey])

  useEffect(() => {
    if (!showAgentStatusToolbar && agentStatusOpen) setAgentStatusOpen(false)
  }, [agentStatusOpen, showAgentStatusToolbar])

  useLayoutEffect(() => {
    filePreviewRequestRef.current += 1
    setFilePreview(null)
    setTreeTarget(undefined)
  }, [activeProject.id, activeProject.path, activeProject.pathMissing, folderScope])

  useEffect(() => {
    if (activeViewId !== 'home' || showProjectApp) {
      filePreviewRequestRef.current += 1
      setFilePreview(null)
    }
  }, [activeViewId, showProjectApp, homeModeResetKey])

  // 固定工具入口再次点击时收起侧栏，保留项目内的标签。

  const toggleSidePanelTab = useCallback((tab: WorkspaceSidePanelTab) => {
    setSidePanel((prev) => {
      if (prev.open && prev.tab === tab) {
        return { ...prev, open: false }
      }
      return { open: true, tab }
    })
  }, [setSidePanel])

  const openSearch = useCallback((scope: AppSearchScope, query?: string) => {
    // A new spoken query replaces an open search. Switching tabs manually
    // keeps the text that is already in the search box.
    setSearchRequest(previous => ({
      scope, query, id: previous.id + (query ? 1 : 0), revision: previous.revision + 1,
    }))
    setSearchOpen(true)
  }, [])

  useEffect(() => {
    setAgentSettingsOpen(false)
  }, [activeProject.id, activeThread?.id, isRuntimeActive, showProjectApp])

  useEffect(() => {
    if (activeViewId === 'settings') setAgentSettingsOpen(false)
  }, [activeViewId])

  const openAgentSettings = useCallback((panel: AgentSettingsPanelId) => {
    if (activeViewId !== 'home') {
      window.location.hash = ''
    }
    setAgentSettingsPanel(panel)
    setAgentSettingsOpen(true)
  }, [activeViewId])

  const refreshAgentStatus = useCallback(async (refresh = false, onRead?: () => void) => {
    const getStatus = window.claudeChat?.getStatus
    const requestSeq = ++agentStatusRequestSeqRef.current
    statusReceipt.current = undefined
    if (!getStatus || agentStatusRequest.cwd === undefined) {
      setAgentStatusSnapshot(null)
      setAgentStatusLoading(false)
      return
    }
    setAgentStatusLoading(true)
    try {
      // In legacy mode Main must see a newly issued session before accepting
      // it from the renderer. During a run the runner already owns the handle.
      const liveLegacyRun = !!flushLegacyWorkspace && activeThreadRunning
      if (flushLegacyWorkspace && agentStatusRequest.sessionId && !liveLegacyRun) {
        await flushLegacyWorkspace()
        if (agentStatusRequestSeqRef.current !== requestSeq) return
      }
      const [snapshot, agentModeResult] = await Promise.all([
        getStatus({ ...agentStatusRequest, ...(liveLegacyRun ? { sessionId: undefined } : {}), refresh }),
        window.desktop?.getAgentModeSettings?.(agentStatusRequest.cwd).catch(() => undefined),
      ])
      if (agentStatusRequestSeqRef.current === requestSeq) {
        const received = withProjectMcpProbeStatus(snapshot, agentModeResult)
        if (onRead) statusReceipt.current = { snapshot: received, onRead }
        setAgentStatusSnapshot(received)
      }
    } catch {
      if (agentStatusRequestSeqRef.current === requestSeq) setAgentStatusSnapshot(null)
    } finally {
      if (agentStatusRequestSeqRef.current === requestSeq) setAgentStatusLoading(false)
    }
  }, [agentStatusRequest, activeThreadRunning, flushLegacyWorkspace])

  useEffect(() => {
    // Never attribute a previous thread's statistics to a newly selected model.
    setAgentStatusSnapshot(null)
  }, [agentStatusRequest])

  const viewingMcp = activeViewId === 'settings' && settingsCategory === 'mcp'
  useEffect(() => {
    void refreshAgentStatus(false)
    const update = () => void refreshAgentStatus(false)
    window.addEventListener('agentos:project-agent-settings-changed',update)
    return () => window.removeEventListener('agentos:project-agent-settings-changed',update)
  }, [activeThreadRunning, refreshAgentStatus, viewingMcp])

  // 只在查看状态且聊天仍在运行时读取已有会话，不启动测试、不恢复 CLI，也不并发堆积请求。
  const watchingMcp = viewingMcp || (agentSettingsOpen && agentSettingsPanel === 'mcp') || agentStatusOpen
  useEffect(() => {
    if (!watchingMcp || agentStatusLoading || !(activeThreadRunning || agentStatusSnapshot?.active)) return
    if (!mcpSupported(agentStatusSnapshot) || agentStatusSnapshot?.mcpServers?.length === 0) return
    const timer = window.setTimeout(() => void refreshAgentStatus(false), 3000)
    return () => window.clearTimeout(timer)
  }, [watchingMcp, activeThreadRunning, agentStatusLoading, agentStatusSnapshot, refreshAgentStatus])

  useEffect(() => {
    const threadId = activeThread?.id
    const sessionId = activeThreadSessionId?.trim()
    if (activeViewId !== 'home' || !threadId || !sessionId || activeThreadRunning || agentStatusCwd === undefined) return
    if (
      agentStatusSnapshot?.threadId === threadId &&
      agentStatusSnapshot.sessionId === sessionId &&
      agentStatusSnapshot.contextUsage
    ) {
      return
    }

    const refreshKey = `${agentStatusCwd}:${threadId}:${sessionId}`
    if (autoContextRefreshKeysRef.current.has(refreshKey)) return
    autoContextRefreshKeysRef.current.add(refreshKey)
    void refreshAgentStatus(true)
  }, [
    agentStatusCwd,
    activeThreadSessionId,
    activeThread?.id,
    activeThreadRunning,
    activeViewId,
    agentStatusSnapshot?.contextUsage,
    agentStatusSnapshot?.sessionId,
    agentStatusSnapshot?.threadId,
    refreshAgentStatus,
  ])

  useEffect(() => {
    const openStatus = (event: Event) => {
      setAgentStatusOpen(true)
      const detail = (event as CustomEvent<{ refresh?: boolean; onRead?: () => void }>).detail
      if (detail?.refresh) {
        void refreshAgentStatus(true, typeof detail.onRead === 'function' ? detail.onRead : undefined)
      }
    }
    window.addEventListener(OPEN_AGENT_STATUS_EVENT, openStatus)
    return () => window.removeEventListener(OPEN_AGENT_STATUS_EVENT, openStatus)
  }, [refreshAgentStatus])

  useEffect(() => {
    if (!watchingMcp) return
    const refresh = () => void refreshAgentStatus(false)
    const unsubscribe = window.claudeChat?.onEvent((event) => {
      if (
        event.type === 'session_start' ||
        event.type === 'result' ||
        event.type === 'error' ||
        event.type === 'cancelled'
      ) {
        refresh()
      }
    })
    window.addEventListener(CLAUDE_AGENT_SETTINGS_CHANGED_EVENT, refresh)
    window.addEventListener(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, refresh)
    return () => {
      unsubscribe?.()
      window.removeEventListener(CLAUDE_AGENT_SETTINGS_CHANGED_EVENT, refresh)
      window.removeEventListener(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, refresh)
    }
  }, [watchingMcp, refreshAgentStatus])

  useEffect(() => {
    const onOpenSearch = (event: Event) => {
      const { scope, query } = (event as CustomEvent<{ scope?: AppSearchScope; query?: string }>).detail ?? {}
      openSearch(scope === 'files' || scope === 'chats' || scope === 'messages' || scope === 'memory' || scope === 'skills' || scope === 'tasks' ? scope : 'all', typeof query === 'string' ? query : undefined)
    }
    window.addEventListener('agentos:open-search', onOpenSearch)
    return () => window.removeEventListener('agentos:open-search', onOpenSearch)
  }, [openSearch])

  useEffect(() => {
    const onOpenSidePanel = (event: Event) => {
      const detail = (event as CustomEvent<{ panel?: WorkspaceSidePanelTab; open?: boolean }>).detail
      const tab = detail?.panel === 'files' ? 'files' : 'files'
      setSidePanel({ tab, open: detail?.open !== false })
    }
    window.addEventListener('agentos:open-side-panel', onOpenSidePanel)
    return () => window.removeEventListener('agentos:open-side-panel', onOpenSidePanel)
  }, [setSidePanel])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      const key = event.key.toLowerCase()
      // The native writing editor uses Mod-K to edit a link in the current selection.
      if (key === 'k' && event.target instanceof Element &&
        event.target.closest('.project-app-native [data-testid="writing-article"]')) return
      const scope: AppSearchScope | null = key === 'k' ? 'all' : key === 'p' ? 'files' : key === 'g' ? 'chats' : null
      if (!scope) return
      event.preventDefault()
      event.stopPropagation()
      openSearch(scope)
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [openSearch])

  const openProjectFilePreview = useCallback(
    async (node: FileTreeNode, folderId?: string, findQuery?: string) => {
      const media = workspaceMedia(node.path)
      if (media && mediaRef.current) {
        filePreviewRequestRef.current++
        setFilePreview(null)
        mediaRef.current(media, folderId)
        return
      }
      const folders = activeProject.space?.folders
      const folder = folderId ? folders?.find(item => item.id === folderId) : folders?.[0]
      if (folderId && !folder) return
      const root = folder ? projectFolderHandle(activeProject.id, folder.id) : activeProject.path
      const prefix = folders && folders.length > 1 && folder ? folderLabel(folder, folders) + '/' : ''
      const requestId = filePreviewRequestRef.current + 1
      filePreviewRequestRef.current = requestId
      setFilePreview({
        status: 'loading',
        path: node.path,
        relativePath: prefix + node.relativePath,
        name: node.name,
      })

      try {
        const result = await projectContent.preview(root, node.path)
        if (filePreviewRequestRef.current !== requestId) return
        if (!result) {
          setFilePreview({
            status: 'error',
            path: node.path,
            relativePath: node.relativePath,
            name: node.name,
            message: t('filePanel.previewUnsupported'),
          })
          return
        }
        if (result.ok) {
          setFilePreview({ status: 'ready', file: { ...result, relativePath: prefix + result.relativePath }, findQuery })
          return
        }
        setFilePreview({
          status: 'error',
          path: result.path || node.path,
          relativePath: result.relativePath || node.relativePath,
          name: result.name || node.name,
          message: result.message,
        })
      } catch (error) {
        if (filePreviewRequestRef.current !== requestId) return
        setFilePreview({
          status: 'error',
          path: node.path,
          relativePath: node.relativePath,
          name: node.name,
          message: error instanceof Error ? error.message : t('filePanel.previewUnavailable'),
        })
      }
    },
    [activeProject.id, activeProject.path, activeProject.space?.folders, t],
  )

  const openSearchFileResult = useCallback(
    (item: ProjectFileSearchItem, projectId = activeProject.id, findQuery?: string) => {
      const target = projects.find(project => project.id === projectId)
      if (!target || isInternalHome(target.id)) return
      setPendingFile({ item, owner: fileProjectKey(target), findQuery })
      if (target.id !== activeProject.id || activeViewId !== 'home' || recent || isRuntimeActive) onSelectProject(target.id)
    },
    [projects, activeProject.id, activeViewId, recent, isRuntimeActive, onSelectProject],
  )

  // 等目标项目及文件夹绑定生效后再打开，避免同名相对路径在原项目下解析。
  useEffect(() => {
    if (!pendingFile) return
    if (pendingFile.owner !== fileProjectKey(activeProject)) {
      setPendingFile(undefined)
      return
    }
    if (activeViewId !== 'home' || recent || isRuntimeActive) return
    setPendingFile(undefined)
    const { item, findQuery } = pendingFile
    if (item.type === 'directory') {
      setTreeTarget(item)
      setSidePanel({ open: true, tab: 'files' })
      return
    }
    void openProjectFilePreview({
      name: item.label,
      path: item.path,
      relativePath: item.relativePath,
      type: item.type,
    }, item.folderId, findQuery)
  }, [pendingFile, activeProject, activeViewId, recent, isRuntimeActive, openProjectFilePreview, setSidePanel])

  const openSearchMessageResult = useCallback(
    (threadId: string, itemId?: string) => {
      onSelectThread(threadId)
      if (!itemId) return

      let attempts = 0
      const reveal = () => {
        attempts += 1
        const found = chatRef.current?.revealMessage(itemId) ?? false
        if (!found && attempts < 8) requestAnimationFrame(reveal)
      }
      requestAnimationFrame(reveal)
    },
    [chatRef, onSelectThread],
  )

  const askAboutKnowledgeResult = useCallback(
    (item: AgentKnowledgeSearchItem) => {
      const prompt = [
        t('search.askPromptIntro', { title: item.title }),
        item.relativePath ? t('search.askPromptPath', { path: item.relativePath }) : '',
        item.snippet ? t('search.askPromptSnippet', { snippet: item.snippet }) : '',
      ]
        .filter(Boolean)
        .join('\n')
      void chatRef.current?.submitPromptInNewThread(item.projectId, prompt)
    },
    [chatRef, t],
  )

  const insertKnowledgeContext = useCallback(
    (item: AgentKnowledgeSearchItem) => {
      const contextText = [
        item.relativePath ? `@${item.relativePath}` : item.title,
        item.snippet ? item.snippet : '',
      ]
        .filter(Boolean)
        .join('\n')
      chatRef.current?.insertComposerText(contextText)
    },
    [chatRef],
  )

  const label = useLabels()
  const [prefill, setPrefill] = useState<Prefill>()
  const unread = useUnreadThreads().has(activeThread?.id ?? '')
  const drafts = useRef(new Map<string,Fields>())
  const canDiscuss = !privateChat && !!(window.desktop?.collaborate && activeThread && !activeThread.purpose && !activeThread.archivedAt && !activeProject.pathMissing &&
    !isRuntimeActive && !recent && activeViewId==='home' && activeThread.projectId===activeProject.id)
  const discussionTab = sidePanel.open && (sidePanel.tab==='btw' || sidePanel.tab==='team') ? sidePanel.tab : undefined
  const clearPrefill = useCallback(()=>setPrefill(undefined),[])
  useEffect(()=>{
    if (!canDiscuss) setSidePanel(v=>v.tab==='btw' || v.tab==='team'?{open:false,tab:'files'}:v)
    setPrefill(undefined)
  },[canDiscuss,activeThread?.id,setSidePanel])
  // 主进程只定位已明确关联的写作和粉丝看板。链接只随这次项目切换生效。
  const [peerTarget, setPeerTarget] = useState<{ projectId: string; url: string }>()
  useEffect(() => {
    if (peerTarget && activeProject.id === peerTarget.projectId) setPeerTarget(undefined)
  }, [activeProject.id, peerTarget])
  const settingsProps = { hidden: false, settingsCategory, projects, showProjectSkillsInSidebar, onShowProjectSkillsInSidebarChange }
  const folderToolbarActive = sidePanel.open && sidePanel.tab === 'files'
  const activePreviewPath = filePreview?.status === 'ready' ? filePreview.file.path : filePreview?.path ?? null
  // --- Layout: title bar (hidden in settings), routed `<main>`, right drawer / 布局：标题栏（设置页隐藏）、路由主区、右侧抽屉 ---

  return (
    <WorkspaceFileActions project={activeProject.id}>
      {showProjectApp ? null : isSettingsChromeHidden ? (
        <div className="app-workspace-top-drag draggable" aria-hidden />
      ) : (
        <header className="app-workspace-header" role="banner">
          {isRuntimeActive && workbenchControls.navigate ? <nav className="runtime-preview-navigation no-drag" aria-label={t('runtime.previewNavigation')}>
            <button data-mm-label={t('sidebar.back')} type="button" className="btn btn-toolbar" data-testid="runtime-preview-back" title={t('sidebar.back')} aria-label={t('sidebar.back')} onClick={() => onNavigateRuntime?.('back')} disabled={!onNavigateRuntime || !runtimeNavigation.canGoBack}>
              <IconInline name="back" />
            </button>
            <button data-mm-label={t('sidebar.forward')} type="button" className="btn btn-toolbar" data-testid="runtime-preview-forward" title={t('sidebar.forward')} aria-label={t('sidebar.forward')} onClick={() => onNavigateRuntime?.('forward')} disabled={!onNavigateRuntime || !runtimeNavigation.canGoForward}>
              <IconInline name="forward" />
            </button>
            {workbenchControls.refresh ? <button data-mm-label={t('runtime.refresh')} type="button" className="btn btn-toolbar" data-testid="runtime-preview-refresh" title={t('runtime.refresh')} aria-label={t('runtime.refresh')} onClick={onReloadRuntime} disabled={!onReloadRuntime}>
              <IconInline name="refresh" />
            </button> : null}
          </nav> : <span className="app-workspace-title no-drag" id="workspace-title" title={workspaceTitle}>
            {workspaceTitle}
          </span>}
          <div className="app-workspace-drag-gap draggable" aria-hidden="true" />
          <div className={`app-workspace-actions no-drag${isRuntimeActive ? ' local-app-runtime-actions' : ''}`}>
            {recent && <button type="button" className="btn btn-toolbar" data-mm-label={t('activity.close')}
              aria-label={t('activity.close')} title={t('activity.close')} onClick={onCloseRecent}>
              <IconInline name="x" />
            </button>}
            {!recent && !isRuntimeActive && showAgentModeToolbar ? <AgentModeMenu agent={agentMode} onOpenSettings={() => openAgentSettings('project')} /> : null}
            {!recent && !isRuntimeActive && showAgentStatusToolbar ? (
              <AppAgentStatusPopover
                open={agentStatusOpen}
                loading={agentStatusLoading}
                running={activeThreadRunning}
                snapshot={agentStatusSnapshot}
                shared={lastSharedContext}
                onOpenChange={setAgentStatusOpen}
                onRefresh={() => void refreshAgentStatus(true)}
                onOpenMcpSettings={() => {
                  setAgentStatusOpen(false)
                  openAgentSettings('mcp')
                }}
              />
            ) : null}
            {isRuntimeActive && workbenchControls.edit && onRuntimeDevelopmentAction ? <button data-mm-label={runtimeDevelopmentUi.actionLabel} type="button" className="btn btn-toolbar runtime-chat-window-action" data-testid={runtimeDevelopmentUi.action === 'end' ? 'runtime-end-development' : 'runtime-open-development'} aria-label={runtimeDevelopmentUi.actionLabel} onClick={onRuntimeDevelopmentAction} disabled={runtimeDevelopmentUi.actionDisabled}>
              <IconInline name="message" />
              <span>{runtimeDevelopmentUi.actionLabel}</span>
            </button> : null}
            {canDiscuss && (['btw','team'] as const).map(tab=><button data-mm-label={label(tab==='btw'?'btw':'teamTab')} type="button" key={tab}
              data-mm-aliases={tab === 'btw' ? sideChatAliases : undefined}
              className="btn btn-toolbar discussion-trigger" data-testid={'open-'+tab}
              title={label(tab==='btw'?'btwHint':unread?'unread':'teamTab')} data-unread={tab==='team'&&unread}
              aria-expanded={discussionTab===tab} onClick={()=>toggleSidePanelTab(tab)}>
              {label(tab==='btw'?'btw':'teamTab')}
            </button>)}
            {!isPersonalHome(activeProject.id) && !recent && !isRuntimeActive && activeViewId !== 'memory' && activeViewId !== 'library' && activeViewId !== 'weixin' ? <SemanticButton
              type="button"
              className={`btn btn-toolbar${folderToolbarActive ? ' is-active' : ''}`}
              id="btn-toggle-file-panel"
              title={t('workspace.fileTree')}
              aria-label={t('workspace.toggleFilePanel')}
              aria-controls="app-file-panel"
              aria-expanded={folderToolbarActive}
              semantic={{
                id: 'agentos.control.workspace.filePanel',
                role: 'button',
                label: t('omni.controls.filePanel'),
                actions: ['press'],
                state: { open: folderToolbarActive, panel: 'files' },
                hint: { aliases: semanticAliases(t, 'omni.aliases.filePanel') },
              }}
              onClick={() => toggleSidePanelTab('files')}
            >
              <IconInline name="folder" />
            </SemanticButton> : null}
          </div>
        </header>
      )}
      <div className="app-workspace-content" onClick={event => {
        const anchor = (event.target as Element).closest('a')
        if (!anchor?.closest('.chat-message__bubble, .btw-turn') || !mediaRef.current) return
        const media = workspaceMedia(anchor.dataset.media || anchor.getAttribute('href') || '')
        if (!media) return
        event.preventDefault()
        event.stopPropagation()
        mediaRef.current(media)
      }}>
        <main className="app-main" role="main" data-project-subpage={pageTarget || navigationId ? 'true' : undefined}>
          {/* 三视图互斥：`hidden` 保留挂载以维持 Chat 内存态 / Mutually exclusive routes; `hidden` keeps Chat mounted */}
          {isRuntimeActive && activeWorkspaceTab && activeRuntimeDefinition ? <RuntimeWorkspace key={activeWorkspaceTab.id}
            tab={activeWorkspaceTab}
            definition={activeRuntimeDefinition}
            runtime={activeRuntime ?? null}
            runtimeDevelopment={runtimeDevelopment}
            onRetry={onRetryRuntime ?? (() => undefined)}
            onRestart={onRestartRuntime ?? (() => undefined)}
            onStop={onStopRuntime ?? (() => undefined)}
            onReload={onReloadRuntime ?? (() => undefined)}
            onRelocate={onRelocateRuntime ?? (() => undefined)}
            onBuild={onBuildRuntime}
            onRepair={onRepairRuntime}
            onCancelBuild={onCancelBuildRuntime}
            onDevelopmentAction={onRuntimeDevelopmentAction}
            onResumeDevelopment={onResumeDevelopment}
            logsOpen={localAppLogsOpen}
            onLogsToggle={() => setLocalAppLogsOpen((open) => !open)}
            showToolbar={false}
          /> : null}
          {recent && <RecentReader key={recent.key} row={recent} onClose={onCloseRecent} />}
          {(showProjectApp || retainProjectApp) && <ProjectAppHome
            hidden={retainProjectApp} isProjectHome={!pageTarget}
            key={JSON.stringify([pageTarget?.page.key,pageTarget?.url])}
            navigationId={pageTarget?.item ?? navigationId} publishMenu={publishMenu}
            project={pageTarget?{...activeProject,id:pageTarget.page.key,name:pageTarget.page.name}:activeProject}
            entryUrl={pageTarget ? pageTarget.url : peerTarget?.projectId === activeProject.id ? peerTarget.url : undefined}
            onPeer={(projectId, url) => {
              setPeerTarget({ projectId, url })
              onSelectProject(projectId)
            }}
            onDevelop={onDevelopProjectApp}
            onSettings={onProjectSettings}
          />}
          <ChatPage
            submitBlockedReason={!activeThread && !allowsChat(activeProject) ? t('sidebar.chatDisabled') : undefined}
            ref={chatRef}
            hidden={Boolean(recent) || activeViewId !== 'home' || isRuntimeActive || showProjectApp}
            activeProject={activeProject}
            activeThread={activeThread}
            projectDefaultModelPick={projectDefaultModelPick}
            projectDefaultStatus={projectDefaultStatus}
            projectHomeModelPick={projectHomeModelPick}
            projectChatSnapshots={projectChatSnapshots}
            projectChatEnabled={projectChatEnabled}
            flushLegacyWorkspace={flushLegacyWorkspace}
            agentStatusSnapshot={agentStatusSnapshot}
            threads={threads}
            projects={projects}
            projectOrderIds={projectOrderIds}
            threadRunStates={threadRunStates}
            onStatusChange={onStatusChange}
            onNewThread={onNewThread}
            onMessageThread={canDiscuss&&activeThread?target=>{
              setPrefill({threadId:activeThread.id,tab:'team',text:'',target:{threadId:target.id,projectId:target.projectId}})
              setSidePanel({open:true,tab:'team'})
            }:undefined}
            allowGroup={canDiscuss || (isGroupHome(activeProject.id) && !!activeThread && !!window.desktop?.collaborate) || !!(!privateChat && !activeThread && window.desktop?.collaborate && !recent && !isRuntimeActive && activeViewId==='home' && !activeProject.pathMissing)}
            onOpenAside={canDiscuss && activeThread ? (text) => {
              if (text) {
                const question = [drafts.current.get(activeThread.id)?.question, text].filter(Boolean).join('\n')
                if (question.length > 6000) return false
                setPrefill({ threadId: activeThread.id, tab: 'btw', text: question, asQuestion: true })
              }
              setSidePanel({ open: true, tab: 'btw' })
              return true
            } : undefined}
            onForkThread={onForkThread}
            onCreateProject={onCreateProject}
            onSelectProject={onSelectProject}
            onSelectThread={onSelectThread}
            onThreadChatStateChange={onThreadChatStateChange}
            onThreadPromptSubmit={onThreadPromptSubmit}
            onThreadRunStateChange={onThreadRunStateChange}
            onThreadCompletionStateChange={onThreadCompletionStateChange}
            onProjectHomeModelPickChange={onProjectHomeModelPickChange}
            onRefreshAgentStatus={refreshAgentStatus}
            agentMode={agentMode}
            agentModeEnabled={agentMode.enabled}
            todoEnabled={agentMode.todoEnabled}
            agentModeLoading={agentMode.loading}
            agentSettingsOpen={agentSettingsOpen}
            agentSettingsPanel={agentSettingsPanel}
            onOpenAgentSettings={openAgentSettings}
            onAgentSettingsPanelChange={setAgentSettingsPanel}
            onCloseAgentSettings={() => setAgentSettingsOpen(false)}
            homeModeResetKey={homeModeResetKey}
            hiddenSkillPaths={hiddenSkillPaths}
            onCreateHomePluginCardThread={onCreateHomePluginCardThread}
            onEditHomePluginCard={onEditHomePluginCard}
            onOpenProjectFile={openProjectFilePreview}
            onRunProjectSkill={onRunProjectSkill}
            onStopProjectSkillRun={onStopProjectSkillRun}
          />
          {activeViewId === 'library' && <LibraryPage
            projectId={canQuoteLibrary ? activeProject.id : undefined}
            initialTarget={libraryTarget}
            onAsk={async ref => {
              if (!canQuoteLibrary) return false
              const inserted = await chatRef.current?.insertLibraryReference(ref, activeProject.id)
              if (inserted && window.location.hash === '#library') onReturnToChat()
              return !!inserted
            }}
          />}
          {activeViewId === 'memory' && <MemoryPage key={memoryRequest?.id} initialTarget={memoryRequest?.target} onPrivateThread={onPrivateThread} />}
          {activeViewId === 'weixin' && <WeixinPage />}
          {!isRuntimeActive ? <DocsPage hidden={activeViewId !== 'docs'} /> : null}
          {!isRuntimeActive && activeViewId === 'settings' ? (
            <Suspense fallback={null}>
              {privateChat ? <SettingsPage {...settingsProps} /> : <SettingsPage
                {...settingsProps}
                activeProject={activeProject}
                mcpAgentStatus={agentStatusSnapshot?.cwd && agentStatusSnapshot.cwd !== activeProject.path ? null : agentStatusSnapshot}
                onTryMcp={prompt => {
                  onCloseRecent?.()
                  window.location.hash = ''
                  chatRef.current?.insertComposerText(prompt)
                }}
                onOpenAgentSettings={openAgentSettings}
              />}
            </Suspense>
          ) : null}
          {!recent && filePreview ? (
            <ProjectFilePreviewOverlay
              key={filePreview.status === 'ready' ? filePreview.file.path : filePreview.status}
              preview={filePreview}
              onClose={() => {
                filePreviewRequestRef.current++
                setFilePreview(null)
              }}
            />
          ) : null}
        </main>
        {canDiscuss && activeThread && <SelectionActions key={activeThread.id} open={(tab, text, asTeamGoal) => {
          setPrefill({threadId:activeThread.id, tab, text, asTeamGoal})
          setSidePanel({open:true,tab})
        }}/>}
        <AppWorkspaceSidePanel
          project={activeProject} projects={projects}
          discussion={canDiscuss && activeThread && <CollaborationPanel key={activeThread.id} thread={activeThread}
            threads={threads} projects={projects} model={activeThreadModelPick} active={discussionTab}
            drafts={drafts.current} prefill={prefill} consumed={clearPrefill}
            insert={text=>chatRef.current?.insertComposerText(text)}
            navigate={id => {
              const target = threads.find(thread => thread.id === id)
              if (discussionTab === 'team' && target) {
                // Following a participant explicitly opens their conversation record.
                updatePanels(prev => new Map(prev).set(target.projectId, { open: true, tab: 'team' }))
              }
              if (discussionTab === 'btw') setSidePanel({ open: false, tab: 'btw' })
              onSelectThread(id)
            }}/>}
          open={!isPersonalHome(activeProject.id) && activeViewId !== 'memory' && activeViewId !== 'library' && activeViewId !== 'weixin' && !recent && sidePanel.open}
          activeTab={sidePanel.tab}
          onActiveTabChange={(tab) => setSidePanel((prev) => ({ ...prev, open: true, tab }))}
          onClose={() => setSidePanel((prev) => ({ ...prev, open: false }))}
          mediaRef={mediaRef}
          filePaneRef={filePaneRef}
          filesPane={
            <AppFileTreePane
              ref={filePaneRef}
              key={activeProject.id}
              project={activeProject}
              target={treeTarget}
              isVisible={sidePanel.open && sidePanel.tab === 'files'}
              activeFilePath={activePreviewPath}
              onOpenFile={openProjectFilePreview}
            />
          }
        />
      </div>
      {searchOpen ? (
        <Suspense fallback={null}>
        <AppSearchModal
          activeProject={activeProject}
          projects={projects}
          threads={threads}
          projectSkills={projectSkills}
          threadRunStates={threadRunStates}
          key={searchRequest.id}
          initialScope={searchRequest.scope}
          scopeRevision={searchRequest.revision}
          initialQuery={searchRequest.query}
          onClose={() => setSearchOpen(false)}
          onOpenFile={openSearchFileResult}
          onOpenMemory={target => {
            setMemoryRequest(previous => ({ target, id: (previous?.id ?? 0) + 1 }))
            onOpenMemory()
          }}
          onRunProjectSkill={onRunProjectSkill}
          onAskKnowledge={askAboutKnowledgeResult}
          onInsertKnowledgeContext={insertKnowledgeContext}
          onSelectMessage={openSearchMessageResult}
          onSelectThread={onSelectThread}
          onOpenRuntimeDevelopmentThread={onOpenRuntimeDevelopmentThread}
          onOpenProjectInterface={onOpenProjectInterface}
          onOpenSideChat={canDiscuss ? () => setSidePanel({ open: true, tab: 'btw' }) : undefined}
        />
        </Suspense>
      ) : null}
    </WorkspaceFileActions>
  )
}
