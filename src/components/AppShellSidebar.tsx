/**
 * 左侧会话列表、项目切换与设置导航。
 * Conversation rail listing threads/projects plus settings navigation chrome.
 */

import {
  useEffect,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import { MultimodalGroup } from '@xue160709/omni-ui-react'
import { BookOpen, LocateFixed } from 'lucide-react'
import { IconInline } from '../icon-inline'
import { SemanticButton, semanticAliases } from '../multimodal/semantic-controls'
import type { RecentChat } from '../cli-activity'
import { ThreadIdentity, BotManageButton, BotRail, NewGroupChatButton } from './bots/BotRail'
import { RecentChats } from './RecentChats'
import { BackgroundRuns } from '../project-app/BackgroundRuns'
import type { AppUpdaterState } from '../desktop-types'
import type { AppLocale } from '../i18n/i18n'
import { orderedFamily } from '../thread-family'
import { useUnreadThreads } from './collaboration/unread'
import { useLabels } from './collaboration/labels'
import { useI18n } from '../i18n/i18n'
import type {
  AppViewId,
  ProjectSkillRunRequest,
  ProjectSkillListState,
  SelectedProjectSkill,
  SettingsCategoryId,
  ThreadCompletionState,
  ThreadRunState,
  WorkspaceProject,
  ThreadMetadata,
  RuntimeSnapshot,
  WorkspaceTab,
} from './types'
import { getSettingsSidebarNav } from './app-shell-constants.ts'
import { sidebarProjects } from './sidebar-navigation'
import { projectRuntimeScopeId, workspaceRuntimeScopeId, type RuntimeDevelopmentSnapshot } from '../runtime-development-contract'
import { WorkbenchNotice } from './WorkbenchNotice'
import { runtimeDevelopmentStatus, runtimeNeedsTroubleshooting, workbenchToolbar, type WorkbenchNotices } from './runtime-event-state'

/** 侧栏单区块预览条数（超过则显示「展开显示」）/ Max items before "show more" in sidebar sections */
const SIDEBAR_SECTION_PREVIEW_LIMIT = 5
const COLLECTION_EXPANDED_KEY = 'CodeX-UI-Template-sidebar-collection-expanded-v1'

type ContextMenuItem = {
  id: string
  label: string
  danger?: boolean
  disabled?: boolean
  accent?: boolean
  separatorBefore?: boolean
  onSelect: () => void
}

type ContextMenuState = {
  x: number
  y: number
  items: ContextMenuItem[]
}

import { useWeixinVisible } from './WeixinPage'
type AppShellSidebarProps = {
  onOpenMemory: () => void
  onOpenWeixin: () => void
  recent?: RecentChat
  onOpenRecent?: (item: RecentChat) => void
  activeViewId: AppViewId
  settingsCategory: SettingsCategoryId
  projects: WorkspaceProject[]
  projectOrderIds: readonly string[]
  threads: ThreadMetadata[]
  threadRunStates: Record<string, ThreadRunState>
  threadCompletionStates: Record<string, ThreadCompletionState>
  activeProjectId: string
  activeThreadId: string
  collapsedProjectIds: readonly string[]
  showWorkbench: boolean
  showProjectSkills: boolean
  projectSkillStates: Record<string, ProjectSkillListState>
  selectedProjectSkill: SelectedProjectSkill | null
  hiddenSkillPathsByProject: Record<string, string[]>
  canBack: boolean
  canForward: boolean
  onGoBack: () => void
  onGoForward: () => void
  onCreateProject: (mode: 'scratch' | 'existing') => void | Promise<void>
  workspaceTabs: WorkspaceTab[]
  activeWorkspaceTabId: string
  workbenchNotices: WorkbenchNotices
  runtimeStates: Record<string, RuntimeSnapshot>
  runtimeDevelopmentStates: Record<string, RuntimeDevelopmentSnapshot>
  onNewRuntime: (event?: ReactMouseEvent<HTMLElement>) => void | Promise<void>
  onSelectWorkspaceTab: (tabId: string) => void
  onCloseWorkspaceTab: (tabId: string) => void
  onRenameWorkspaceTab?: (tabId: string, title: string) => void | Promise<boolean>
  onRuntimeDevelopmentAction?: (tab: WorkspaceTab, snapshot?: RuntimeDevelopmentSnapshot) => void
  onViewWorkspaceRuntime: (tab: WorkspaceTab) => void
  onOpenSearch: () => void
  onOpenSettingsCategory: (category: SettingsCategoryId) => void
  onLeaveSettings: () => void
  onNewProjectChat: (projectId: string) => void
  onProjectSettings: (project: WorkspaceProject) => void
  onDevelopProjectApp?: (project: WorkspaceProject, finish: boolean) => void
  onSelectProject: (projectId: string) => void
  onSelectThread: (threadId: string) => void
  onSelectProjectSkill: (projectId: string, skill: Omit<SelectedProjectSkill, 'projectId'>) => void
  onRunProjectSkill: (projectId: string, skill: ProjectSkillRunRequest) => void
  onToggleThreadPinned: (threadId: string) => void
  onArchiveThread: (threadId: string) => void
  /** True when Main will refuse the archive because the thread still has a run or prompt. */
  isThreadBusy?: (threadId: string) => boolean
  onToggleProjectPinned: (projectId: string) => void
  onReorderProject: (projectId: string, targetProjectId: string, position: 'before' | 'after') => void
  onToggleSidebarProjectCollapsed: (projectId: string) => void
  onRemoveProject: (projectId: string) => void
  onRelocateProject: (projectId: string) => void
  onRevealProjectInFileManager: (projectPath: string) => void
  onHideProjectSkill: (projectId: string, skillPath: string) => void
  onToggleCollapsed: () => void
  sidebarRef: RefObject<HTMLElement | null>
  splitterRef: RefObject<HTMLDivElement | null>
  onSplitterPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
}

/** 可拖拽分割的可折叠侧栏 / Resizable collapsible sidebar with splitter affordance */
export function AppShellSidebar({
  onOpenMemory,
  onOpenWeixin,
  recent,
  onOpenRecent,
  activeViewId,
  settingsCategory,
  projects,
  projectOrderIds,
  threads,
  threadRunStates,
  threadCompletionStates,
  activeProjectId,
  activeThreadId,
  collapsedProjectIds,
  showWorkbench,
  showProjectSkills,
  projectSkillStates,
  selectedProjectSkill,
  hiddenSkillPathsByProject,
  canBack,
  canForward,
  onGoBack,
  onGoForward,
  onCreateProject,
  workspaceTabs,
  activeWorkspaceTabId,
  runtimeStates,
  workbenchNotices,
  runtimeDevelopmentStates,
  onNewRuntime,
  onSelectWorkspaceTab,
  onCloseWorkspaceTab,
  onRenameWorkspaceTab,
  onRuntimeDevelopmentAction,
  onViewWorkspaceRuntime,
  onOpenSearch,
  onOpenSettingsCategory,
  onLeaveSettings,
  onNewProjectChat,
  onProjectSettings,
  onDevelopProjectApp,
  onSelectProject,
  onSelectThread,
  onSelectProjectSkill,
  onRunProjectSkill,
  onToggleThreadPinned,
  onArchiveThread,
  isThreadBusy,
  onToggleProjectPinned,
  onReorderProject,
  onToggleSidebarProjectCollapsed,
  onRemoveProject,
  onRelocateProject,
  onRevealProjectInFileManager,
  onHideProjectSkill,
  onToggleCollapsed,
  sidebarRef,
  splitterRef,
  onSplitterPointerDown,
}: AppShellSidebarProps) {
  // --- Local UI state: context menu, skill tooltip, drag-reorder, per-project list expansion / 本地 UI：右键菜单、技能浮层、拖拽排序、各项目列表折叠 ---

  const { locale, t } = useI18n()
  const unreadThreads = useUnreadThreads()
  const collaborationLabel = useLabels()
  const visibleWeixin = useWeixinVisible()
  const isSettingsSidebar = activeViewId === 'settings'
  const [confirmingArchiveThreadId, setConfirmingArchiveThreadId] = useState<string | null>(null)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const [editingRuntimeTabId, setEditingRuntimeTabId] = useState<string | null>(null)
  const [editingRuntimeTabTitle, setEditingRuntimeTabTitle] = useState('')
  const [runtimeTabRenameError, setRuntimeTabRenameError] = useState('')
  const collapsedProjectIdSet = useMemo(() => new Set(collapsedProjectIds), [collapsedProjectIds])
  const [skillTip, setSkillTip] = useState<{
    text: string
    skillPath: string
    anchor: { left: number; top: number; width: number; height: number }
  } | null>(null)
  const [expandedSkillListByProject, setExpandedSkillListByProject] = useState<Record<string, boolean>>({})
  const [expandedThreadListByProject, setExpandedThreadListByProject] = useState<Record<string, boolean>>({})
  const [draggingProjectId, setDraggingProjectId] = useState<string | null>(null)
  const [projectDropTarget, setProjectDropTarget] = useState<{
    projectId: string
    position: 'before' | 'after'
  } | null>(null)
  const menuPanelRef = useRef<HTMLDivElement>(null)
  const contextMenuReturnRef = useRef<HTMLElement | null>(null)
  const skillTipPanelRef = useRef<HTMLDivElement>(null)
  const isDarwin = typeof window !== 'undefined' && window.desktop?.platform === 'darwin'
  const [appUpdaterState, setAppUpdaterState] = useState<AppUpdaterState | null>(null)
  const desktopUpdaterReady =
    typeof window !== 'undefined' &&
    typeof window.desktop?.getAppUpdaterState === 'function' &&
    typeof window.desktop?.onAppUpdaterState === 'function'

  // --- Sorted project list (manual order > pin > recency) / 已排序项目列表（手工顺序优先于置顶与时间）---

  const [collectionPreference, setCollectionPreference] = useState(() => {
    try {
      const stored = localStorage.getItem(COLLECTION_EXPANDED_KEY)
      return stored === '1' ? true : stored === '0' ? false : undefined
    } catch { return undefined }
  })
  const { current: currentProject, collectionIds, collectionExpanded, rows: sortedProjects } = useMemo(
    () => sidebarProjects(projects, projectOrderIds, activeProjectId, collectionPreference),
    [projects, projectOrderIds, activeProjectId, collectionPreference],
  )
  const isProjectHome = activeViewId === 'home' && !recent && !activeWorkspaceTabId && !activeThreadId &&
    !!currentProject?.space?.home?.enabled
  const changeCollection = (expanded: boolean) => {
    setCollectionPreference(expanded)
    setConfirmingArchiveThreadId(null)
    setSkillTip(null)
    try { localStorage.setItem(COLLECTION_EXPANDED_KEY, expanded ? '1' : '0') } catch { /* Keep the in-session preference. */ }
  }

  const [locating, setLocating] = useState(false)
  const locateCurrentProject = () => {
    if (collectionIds.has(activeProjectId) && !collectionExpanded) changeCollection(true)
    if (activeThreadId && activeViewId === 'home' && !recent && !activeWorkspaceTabId) {
      if (collapsedProjectIdSet.has(activeProjectId)) onToggleSidebarProjectCollapsed(activeProjectId)
      setExpandedThreadListByProject(prev => ({ ...prev, [activeProjectId]: true }))
    }
    setLocating(true)
  }
  useLayoutEffect(() => {
    if (!locating) return
    const row = sidebarRef.current?.querySelector('.app-project-group.is-active')
    const target = row?.querySelector<HTMLButtonElement>('.app-thread-select[aria-current="page"]') ??
      row?.querySelector<HTMLButtonElement>('.app-project-select')
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest' })
    setLocating(false)
  }, [locating, sidebarRef])

  // --- Project row HTML5 DnD: set dataTransfer + compute drop “before/after” / 项目行原生拖拽：写入 dataTransfer 并计算插入前后 ---

  const closeContextMenu = () => setContextMenu(null)

  const openRuntimeMenu = (target: HTMLElement, next: ContextMenuState) => {
    contextMenuReturnRef.current = target
    setContextMenu(next)
  }

  const beginRuntimeTabRename = (tab: WorkspaceTab) => {
    closeContextMenu()
    setRuntimeTabRenameError('')
    setEditingRuntimeTabId(tab.id)
    setEditingRuntimeTabTitle(tab.title)
  }

  const commitRuntimeTabRename = async (tab: WorkspaceTab) => {
    const title = editingRuntimeTabTitle.trim()
    if (title.length < 1 || title.length > 64) {
      setRuntimeTabRenameError(t('runtime.invalidTitle'))
      return
    }
    if (!onRenameWorkspaceTab) {
      setEditingRuntimeTabId(null)
      return
    }
    const result = await onRenameWorkspaceTab(tab.id, title)
    if (result === false) {
      setRuntimeTabRenameError(t('runtime.renameFailed'))
      return
    }
    setEditingRuntimeTabId(null)
    setRuntimeTabRenameError('')
  }

  const openRuntimeTabMenu = (event: ReactMouseEvent | React.KeyboardEvent, tab: WorkspaceTab) => {
    event.preventDefault()
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    const runtime = runtimeStates[tab.runtimeDefinitionId]
    const development = runtimeDevelopmentStates[workspaceRuntimeScopeId(tab.runtimeDefinitionId)]
    const developmentUi = runtimeDevelopmentStatus(t, development)
    // 将进程操作收进详情。故障时让排查入口更靠前，正常时不打扰首选动作。
    const troubleshoot = runtimeNeedsTroubleshooting(runtime)
    const details = { id: 'runtime-tab-view-runtime', label: t('runtime.viewRuntime'), onSelect: () => { closeContextMenu(); onViewWorkspaceRuntime(tab) } }
    const troubleshootItems: ContextMenuItem[] = troubleshoot ? [details] : []
    openRuntimeMenu(event.currentTarget as HTMLElement, {
      x: ('clientX' in event && event.clientX) || rect.left,
      y: ('clientY' in event && event.clientY) || rect.bottom,
      items: [
        { id: 'runtime-tab-open', label: t('runtime.openWorkbench'), onSelect: () => { closeContextMenu(); onSelectWorkspaceTab(tab.id) } },
        ...(onRuntimeDevelopmentAction && workbenchToolbar(runtime, development).edit ? [{
          id: 'runtime-tab-development', label: developmentUi.actionLabel, accent: developmentUi.action === 'open',
          disabled: developmentUi.actionDisabled, onSelect: () => { closeContextMenu(); onRuntimeDevelopmentAction(tab, development) },
        }] : []),
        ...troubleshootItems,
        { id: 'runtime-tab-rename', label: t('runtime.rename'), separatorBefore: true, onSelect: () => beginRuntimeTabRename(tab) },
        { id: 'runtime-tab-close', label: t('runtime.close'), danger: true, onSelect: () => { closeContextMenu(); onCloseWorkspaceTab(tab.id) } },
        ...(!troubleshoot ? [details] : []),
      ],
    })
  }

  const clearProjectDragState = () => {
    setDraggingProjectId(null)
    setProjectDropTarget(null)
  }

  const startProjectDrag = (event: ReactDragEvent, projectId: string) => {
    closeContextMenu()
    setSkillTip(null)
    setConfirmingArchiveThreadId(null)
    setDraggingProjectId(projectId)
    setProjectDropTarget(null)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-codex-project-id', projectId)
    event.dataTransfer.setData('text/plain', projectId)
  }

  const updateProjectDropTarget = (event: ReactDragEvent, targetProjectId: string) => {
    const sourceProjectId = draggingProjectId || event.dataTransfer.getData('application/x-codex-project-id')
    if (!sourceProjectId || sourceProjectId === targetProjectId) {
      setProjectDropTarget(null)
      return
    }
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const rect = event.currentTarget.getBoundingClientRect()
    const position = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
    setProjectDropTarget((current) =>
      current?.projectId === targetProjectId && current.position === position
        ? current
        : { projectId: targetProjectId, position },
    )
  }

  const dropProject = (event: ReactDragEvent, targetProjectId: string) => {
    event.preventDefault()
    const sourceProjectId = draggingProjectId || event.dataTransfer.getData('application/x-codex-project-id')
    const position =
      projectDropTarget?.projectId === targetProjectId
        ? projectDropTarget.position
        : event.currentTarget.getBoundingClientRect().top + event.currentTarget.getBoundingClientRect().height / 2 > event.clientY
          ? 'before'
          : 'after'
    if (sourceProjectId && sourceProjectId !== targetProjectId) {
      onReorderProject(sourceProjectId, targetProjectId, position)
    }
    clearProjectDragState()
  }

  // --- Floating panels: skill description tooltip + context menu clamp inside viewport / 浮动层：技能说明提示与右键菜单视口内夹紧 ---

  useEffect(() => {
    if (contextMenu) setSkillTip(null)
  }, [contextMenu])

  useLayoutEffect(() => {
    if (!skillTip) return
    const panel = skillTipPanelRef.current
    if (!panel) return
    const pad = 8
    const gap = 8
    const rect = panel.getBoundingClientRect()
    const { left: ax, top: ay, width: aw, height: ah } = skillTip.anchor
    let top = ay - rect.height - gap
    if (top < pad) {
      top = ay + ah + gap
    }
    let left = ax + aw / 2 - rect.width / 2
    left = Math.min(Math.max(pad, left), window.innerWidth - pad - rect.width)
    top = Math.min(Math.max(pad, top), window.innerHeight - pad - rect.height)
    panel.style.left = `${left}px`
    panel.style.top = `${top}px`
  }, [skillTip])

  useEffect(() => {
    if (!skillTip) return
    const close = () => setSkillTip(null)
    window.addEventListener('resize', close)
    const scrollRoot = sidebarRef.current?.querySelector(
      isSettingsSidebar ? '.app-sidebar-scroll' : '.app-project-list',
    )
    scrollRoot?.addEventListener('scroll', close, { passive: true })
    return () => {
      window.removeEventListener('resize', close)
      scrollRoot?.removeEventListener('scroll', close)
    }
  }, [isSettingsSidebar, skillTip, sidebarRef])

  useEffect(() => {
    if (!contextMenu) return
    const onDocMouseDown = (event: MouseEvent) => {
      const panel = menuPanelRef.current
      if (panel && event.target instanceof Node && panel.contains(event.target)) return
      closeContextMenu()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const panel = menuPanelRef.current
      const items = panel ? [...panel.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')] : []
      if (event.key === 'Escape') {
        event.preventDefault()
        closeContextMenu()
        requestAnimationFrame(() => contextMenuReturnRef.current?.focus())
        return
      }
      if (!items.length || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const currentIndex = Math.max(0, items.indexOf(document.activeElement as HTMLButtonElement))
      const nextIndex = event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : (currentIndex + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
      items[nextIndex]?.focus()
    }
    document.addEventListener('mousedown', onDocMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [contextMenu])

  useLayoutEffect(() => {
    if (!contextMenu) return
    const panel = menuPanelRef.current
    if (!panel) return
    const pad = 8
    const sidebar = sidebarRef.current?.getBoundingClientRect()
    // 原生网页视图位于 DOM 之上，菜单必须留在侧栏内才能避免被遮挡。
    const right = Math.min(window.innerWidth - pad, (sidebar?.right ?? window.innerWidth) - pad)
    const leftEdge = Math.max(pad, (sidebar?.left ?? 0) + pad)
    panel.style.maxWidth = `${Math.max(0, right - leftEdge)}px`
    panel.style.minWidth = `${Math.min(180, Math.max(0, right - leftEdge))}px`
    const rect = panel.getBoundingClientRect()
    let left = contextMenu.x
    let top = contextMenu.y
    left = Math.max(leftEdge, Math.min(left, right - rect.width))
    if (top + rect.height > window.innerHeight - pad) top = Math.max(pad, window.innerHeight - pad - rect.height)
    panel.style.left = `${left}px`
    panel.style.top = `${top}px`
  }, [contextMenu, sidebarRef])

  useEffect(() => {
    if (!contextMenu) return
    const frame = requestAnimationFrame(() => menuPanelRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus())
    return () => cancelAnimationFrame(frame)
  }, [contextMenu])

  // --- App update CTA: mirror updater state into the sidebar footer / 应用更新入口：将更新状态映射到侧栏页脚 ---

  useEffect(() => {
    if (!desktopUpdaterReady) return
    let cancelled = false
    void window.desktop?.getAppUpdaterState?.().then((next) => {
      if (!cancelled) setAppUpdaterState(next)
    })
    const unsubscribe = window.desktop?.onAppUpdaterState?.((next) => {
      setAppUpdaterState(next)
    })
    return () => {
      cancelled = true
      unsubscribe?.()
    }
  }, [desktopUpdaterReady])

  const hasSidebarUpdate =
    appUpdaterState?.updatesSupported === true &&
    appUpdaterState.phase === 'downloaded'

  const handleSidebarUpdate = useCallback(() => {
    if (appUpdaterState?.phase === 'downloaded') {
      void window.desktop?.quitAndInstallAppUpdate?.()
      return
    }
    window.location.hash = 'settings/updates'
  }, [appUpdaterState])

  // --- Data prep: visible threads grouped & sorted per project / 数据准备：按项目分组并排序未归档线程 ---

  const openRecentRef = useRef(onOpenRecent)
  useLayoutEffect(() => { openRecentRef.current = onOpenRecent }, [onOpenRecent])
  const openRecent = useCallback((item: RecentChat) => {
    if (item.threadId) onSelectThread(item.threadId)
    else openRecentRef.current?.(item)
  }, [onSelectThread])
  const recentTime = useCallback((time: number) => formatThreadTime(time, locale, t), [locale, t])
  const threadsByProject = useMemo(() => {
    const visibleThreads = threads.filter((thread) => !thread.archivedAt)
    const threadsByProject = new Map<string, ThreadMetadata[]>()
    for (const thread of visibleThreads) {
      const list = threadsByProject.get(thread.projectId) ?? []
      list.push(thread)
      threadsByProject.set(thread.projectId, list)
    }
    for (const list of threadsByProject.values()) {
      list.sort((a, b) => {
        const pinDiff = (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0)
        return pinDiff || b.updatedAt - a.updatedAt
      })
    }
    return new Map([...threadsByProject].map(([id,rows])=>[id,orderedFamily(rows)]))
  }, [threads])

  // --- Context menu factories (project / skill / thread rows) / 右键菜单构造（项目、技能、线程）---

  const requestArchive = (thread: ThreadMetadata, source: 'button' | 'menu') => {
    // Broker mode refuses a busy thread regardless of purpose; the shell shows
    // the "stop first" message instead of an auto-stop confirm.
    if (isThreadBusy?.(thread.id)) {
      setConfirmingArchiveThreadId(null)
      void onArchiveThread(thread.id)
      return
    }
    const isRunningTask = thread.purpose === 'task-run' && Boolean(threadRunStates[thread.id])
    if (isRunningTask) {
      const confirmed = window.confirm(t('sidebar.confirmRemoveRunningTask', { title: thread.title }))
      if (!confirmed) return
      setConfirmingArchiveThreadId(null)
      void onArchiveThread(thread.id)
      return
    }

    if (source === 'menu') {
      setConfirmingArchiveThreadId(null)
      void onArchiveThread(thread.id)
      return
    }

    if (confirmingArchiveThreadId === thread.id) {
      void onArchiveThread(thread.id)
      setConfirmingArchiveThreadId(null)
      return
    }
    setConfirmingArchiveThreadId(thread.id)
  }

  const openProjectMenu = (event: ReactMouseEvent, project: WorkspaceProject) => {
    setSkillTip(null)
    event.preventDefault()
    event.stopPropagation()
    const isPinned = Boolean(project.pinnedAt)
    const canRemove = projects.length > 1
    const en = locale === 'en'
    const development = runtimeDevelopmentStates[projectRuntimeScopeId(project.id)]
    const rect = event.currentTarget.getBoundingClientRect()
    const actions: ContextMenuItem[] = []
    if (window.desktop?.projectApp) {
      actions.push({
        id: 'project-settings-open', label: en ? 'Project settings' : '项目设置',
        onSelect: () => { closeContextMenu(); onProjectSettings(project) },
      })
      if (onDevelopProjectApp) {
        actions.push({
          id: 'project-develop', label: en ? 'Develop interface' : '开发界面',
          disabled: runtimeDevelopmentStatus(t, development).actionDisabled,
          onSelect: () => { closeContextMenu(); onDevelopProjectApp(project, false) },
        })
        if (project.space?.home?.enabled && development?.canEnd) actions.push({
          id: 'project-finish', label: t('runtime.endModification'),
          onSelect: () => { closeContextMenu(); onDevelopProjectApp(project, true) },
        })
      }
    }
    openRuntimeMenu(event.currentTarget as HTMLElement, {
      x: event.clientX || rect.left,
      y: event.clientY || rect.bottom,
      items: [
        ...actions,
        {
          id: 'pin-project',
          separatorBefore: actions.length > 0,
          label: isPinned ? t('sidebar.menuUnpinProject') : t('sidebar.menuPinProject'),
          onSelect: () => {
            closeContextMenu()
            setConfirmingArchiveThreadId(null)
            onToggleProjectPinned(project.id)
          },
        },
        {
          id: 'reveal',
          label: isDarwin ? t('sidebar.menuRevealInFinder') : t('sidebar.menuRevealInFileManager'),
          disabled: !window.desktop?.showItemInFolder || project.pathMissing,
          onSelect: () => {
            closeContextMenu()
            setConfirmingArchiveThreadId(null)
            onRevealProjectInFileManager(project.path)
          },
        },
        {
          id: 'relocate-project',
          label: t('sidebar.menuRelocateProject'),
          onSelect: () => {
            closeContextMenu()
            setConfirmingArchiveThreadId(null)
            onRelocateProject(project.id)
          },
        },
        {
          id: 'remove-project',
          label: t('sidebar.menuRemoveProject'),
          danger: true,
          disabled: !canRemove,
          onSelect: () => {
            closeContextMenu()
            setConfirmingArchiveThreadId(null)
            if (canRemove) onRemoveProject(project.id)
          },
        },
      ],
    })
  }

  const openSkillMenu = (event: ReactMouseEvent, projectId: string, skill: ProjectSkillRunRequest) => {
    setSkillTip(null)
    event.preventDefault()
    event.stopPropagation()
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      items: [
        {
          id: 'run-skill',
          label: t('sidebar.menuRunSkill'),
          onSelect: () => {
            closeContextMenu()
            setConfirmingArchiveThreadId(null)
            onRunProjectSkill(projectId, skill)
          },
        },
        {
          id: 'hide-skill',
          label: t('sidebar.menuHideSkill'),
          onSelect: () => {
            closeContextMenu()
            setConfirmingArchiveThreadId(null)
            onHideProjectSkill(projectId, skill.path)
          },
        },
      ],
    })
  }

  const openThreadMenu = (event: ReactMouseEvent, thread: ThreadMetadata) => {
    setSkillTip(null)
    event.preventDefault()
    event.stopPropagation()
    const isPinned = Boolean(thread.pinnedAt)
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      items: [
        {
          id: 'pin-thread',
          label: isPinned ? t('sidebar.menuUnpinThread') : t('sidebar.menuPinThread'),
          onSelect: () => {
            closeContextMenu()
            setConfirmingArchiveThreadId(null)
            onToggleThreadPinned(thread.id)
          },
        },
        {
          id: 'remove-thread',
          label: t('sidebar.menuRemoveThread'),
          danger: true,
          onSelect: () => {
            closeContextMenu()
            setConfirmingArchiveThreadId(null)
            requestArchive(thread, 'menu')
          },
        },
      ],
    })
  }

  // --- Render: settings vs app rail, window toolbar (after sidebar so no-drag wins), portal menus / 渲染：侧栏、左上角窗口工具条（置于侧栏之后防止拖拽区吞点击）、传送门菜单 ---

  return (
    <>
      <aside
        className={`app-sidebar draggable${isSettingsSidebar ? ' is-settings-mode' : ''}`}
        aria-label={isSettingsSidebar ? t('sidebar.settingsNav') : t('sidebar.appNav')}
        ref={sidebarRef}
      >
        <div className="app-sidebar-scroll">
          <div className="app-sidebar-inner">
            {isSettingsSidebar ? (
              <>
                <SemanticButton
                  type="button"
                  className="app-sidebar-new-thread"
                  id="btn-settings-back-app"
                  semantic={{
                    id: 'agentos.control.settings.backToApp',
                    role: 'button',
                    label: t('sidebar.backToApp'),
                    actions: ['press'],
                    hint: { aliases: semanticAliases(t, 'omni.aliases.back') },
                  }}
                  onClick={onLeaveSettings}
                >
                  <IconInline name="back" />
                  <span>{t('sidebar.backToApp')}</span>
                </SemanticButton>
                <div className="app-sidebar-section-label">{t('sidebar.settingsSection')}</div>
                {getSettingsSidebarNav().map((item) => (
                  <SemanticButton
                    key={item.id}
                    type="button"
                    disabled={item.disabled}
                    title={item.disabled ? t('sidebar.notImplemented') : undefined}
                    className={`app-nav-item${settingsCategory === item.id ? ' is-active' : ''}`}
                    data-settings-category={item.id}
                    semantic={{
                      id: `agentos.control.settings.category.${item.id}`,
                      role: 'button',
                      label: t(item.labelKey),
                      actions: ['press'],
                      state: { active: settingsCategory === item.id, enabled: !item.disabled, category: item.id },
                    }}
                    onClick={() => {
                      if (item.disabled) {
                        return
                      }
                      onOpenSettingsCategory(item.id)
                    }}
                  >
                    <IconInline name={item.icon} />
                    <span>{t(item.labelKey)}</span>
                  </SemanticButton>
                ))}
              </>
            ) : (
              <>
                <section className="sidebar-action-group" aria-labelledby="sidebar-chats">
                  <h2 className="app-sidebar-section-label" id="sidebar-chats">{t('sidebar.chatsSection')}</h2>
                  <div className="sidebar-action-pair">
                    <SemanticButton
                      type="button"
                      className="app-sidebar-new-thread"
                      id="btn-sidebar-new-thread"
                      semantic={{
                        id: 'agentos.control.sidebar.newThread',
                        role: 'button',
                        label: t('sidebar.newThread'),
                        actions: ['press'],
                        hint: { aliases: semanticAliases(t, 'omni.aliases.newThread') },
                      }}
                      title={currentProject ? t('sidebar.newThreadInProjectAria', { name: currentProject.name }) : t('sidebar.newThread')}
                      onClick={() => currentProject?.space?.home?.enabled ? onNewProjectChat(activeProjectId) : onSelectProject(activeProjectId)}
                    >
                      <IconInline name="message" />
                      <span>{t('sidebar.newThread')}</span>
                    </SemanticButton>
                    <NewGroupChatButton />
                  </div>
                </section>
                <div className="app-sidebar-section-heading sidebar-project-heading">
                  <h2 className="app-sidebar-section-label" id="sidebar-projects">{t('sidebar.projectsSection')}</h2>
                  {currentProject && <button type="button" className="sidebar-locate-project"
                    data-testid="locate-current-project" data-mm-label={t('sidebar.locateProject', { name: currentProject.name })}
                    title={t('sidebar.locateProject', { name: currentProject.name })}
                    aria-label={t('sidebar.locateProject', { name: currentProject.name })}
                    onClick={locateCurrentProject}>
                    <LocateFixed size={14} strokeWidth={1.8} aria-hidden="true"/>
                    <span>{currentProject.name}</span>
                  </button>}
                  <SemanticButton
                    type="button"
                    className="app-sidebar-section-action"
                    data-testid="project-add"
                    title={t('sidebar.addProject')}
                    aria-label={t('sidebar.addProject')}
                    semantic={{
                      id: 'agentos.control.sidebar.addProject',
                      role: 'button',
                      label: t('sidebar.addProject'),
                      actions: ['press'],
                      hint: { aliases: semanticAliases(t, 'omni.aliases.addProject') },
                    }}
                    onClick={() => void onCreateProject('existing')}
                  >
                    <IconInline name="plus" />
                  </SemanticButton>
                </div>
                {collectionIds.size > 0 && <button type="button" className="sidebar-collection-toggle"
                  data-testid="sidebar-collection-toggle" data-mm-label={t('sidebar.collection')}
                  aria-expanded={collectionExpanded} onClick={() => changeCollection(!collectionExpanded)}>
                  <IconInline name="chevron" />
                  <span>{t('sidebar.collection')}</span>
                  <small>{collectionIds.size}</small>
                </button>}
                <div className="app-project-list" role="group" aria-labelledby="sidebar-projects">
                  {sortedProjects.map((project, projectIndex) => {
                    const projectThreads = threadsByProject.get(project.id) ?? []
                    const projectActive = activeProjectId === project.id
                    const appEnabled = !!project.space?.home?.enabled
                    const newChatLabel = `${project.name} · ${t('sidebar.newThread')}`
                    const menuLabel = `${project.name} · ${t('sidebar.contextMenuAria')}`
                    const projectExpanded = !collapsedProjectIdSet.has(project.id)
                    const projectSkillState = projectSkillStates[project.id]
                    const projectSkills = projectSkillState?.skills ?? []
                    const hiddenPaths = new Set(hiddenSkillPathsByProject[project.id] ?? [])
                    const visibleSkills = projectSkills.filter((skill) => !hiddenPaths.has(skill.path))
                    const showSkillsSection = Boolean(projectSkillState?.loading) || visibleSkills.length > 0
                    const showThreadHistoryDivider = showProjectSkills && showSkillsSection && projectThreads.length > 0
                    const skillsListOverflow = visibleSkills.length > SIDEBAR_SECTION_PREVIEW_LIMIT
                    const skillsListFullyExpanded = expandedSkillListByProject[project.id] ?? false
                    const displayedSkills =
                      skillsListOverflow && !skillsListFullyExpanded
                        ? visibleSkills.slice(0, SIDEBAR_SECTION_PREVIEW_LIMIT)
                        : visibleSkills
                    const threadsListOverflow = projectThreads.length > SIDEBAR_SECTION_PREVIEW_LIMIT
                    const threadsListFullyExpanded = expandedThreadListByProject[project.id] ?? projectThreads.slice(SIDEBAR_SECTION_PREVIEW_LIMIT).some(r=>r.thread.id===activeThreadId)
                    const displayedThreads =
                      threadsListOverflow && !threadsListFullyExpanded
                        ? projectThreads.slice(0, SIDEBAR_SECTION_PREVIEW_LIMIT)
                        : projectThreads
                    const projectDropPosition =
                      projectDropTarget?.projectId === project.id ? projectDropTarget.position : null
                    return (
                      <MultimodalGroup
                        key={project.id}
                        id={`agentos.project.${project.id}`}
                        role="list_item"
                        label={project.name}
                        aliases={[project.path]}
                        entity={{ type: 'project', id: project.id }}
                        state={{ index: projectIndex + 1, active: projectActive, pathMissing: Boolean(project.pathMissing) }}
                        indexBy="visible_order"
                        className={`app-project-group${projectActive ? ' is-active' : ''}${project.pinnedAt ? ' is-pinned' : ''}${draggingProjectId === project.id ? ' is-dragging' : ''}${projectDropPosition ? ` is-drop-${projectDropPosition}` : ''}`}
                      >
                        <div
                          className={`app-project-row${appEnabled ? ' has-project-app' : ''}`}
                          data-project-id={project.id}
                          draggable
                          onContextMenu={(event) => openProjectMenu(event, project)}
                          onDragStart={(event) => startProjectDrag(event, project.id)}
                          onDragOver={(event) => updateProjectDropTarget(event, project.id)}
                          onDragLeave={(event) => {
                            const related = event.relatedTarget
                            if (related instanceof Node && event.currentTarget.contains(related)) return
                            setProjectDropTarget((current) => (current?.projectId === project.id ? null : current))
                          }}
                          onDrop={(event) => dropProject(event, project.id)}
                          onDragEnd={clearProjectDragState}
                        >
                          <SemanticButton
                            type="button"
                            className="app-project-select"
                            title={project.name}
                            aria-current={projectActive && (!appEnabled || !activeThreadId) ? 'true' : undefined}
                            semantic={{
                              id: `agentos.control.project.${project.id}.select`,
                              role: 'button',
                              label: t('omni.controls.projectSelect', { name: project.name }),
                              actions: ['press'],
                              state: {
                                active: projectActive,
                                pathMissing: Boolean(project.pathMissing),
                                projectId: project.id,
                              },
                              hint: { aliases: [project.name, project.path].filter(Boolean) },
                            }}
                            onClick={() => {
                              setConfirmingArchiveThreadId(null)
                              onSelectProject(project.id)
                            }}
                          >
                            {collectionIds.has(project.id)
                              ? <span><BookOpen size={16} strokeWidth={1.65} aria-hidden="true" /></span>
                              : <IconInline name="folder" />}
                            <span className="app-project-copy">
                              <span className="app-project-name">{project.name}</span>
                              {project.pathMissing ? (
                                <span className="app-project-path-missing">{t('sidebar.projectPathMissingBadge')}</span>
                              ) : null}
                            </span>
                          </SemanticButton>
                          {appEnabled && <SemanticButton
                            type="button"
                            className="app-project-toggle project-chat-trigger"
                            data-testid="project-new-chat"
                            title={newChatLabel}
                            aria-label={newChatLabel}
                            semantic={{
                              id: `agentos.control.project.${project.id}.newThread`, role: 'button',
                              label: newChatLabel, actions: ['press'],
                              state: { projectId: project.id },
                            }}
                            onClick={() => { setConfirmingArchiveThreadId(null); onNewProjectChat(project.id) }}
                          ><IconInline name="plus" /></SemanticButton>}
                          {window.desktop?.projectApp && <button
                            type="button"
                            className="app-project-toggle project-menu-trigger"
                            data-testid="project-menu"
                            title={menuLabel}
                            aria-label={menuLabel}
                            aria-haspopup="menu"
                            data-mm-label={menuLabel}
                            onClick={event => openProjectMenu(event, project)}
                          ><IconInline name="moreHorizontal" /></button>}
                          <SemanticButton
                            type="button"
                            className={`app-project-toggle${projectExpanded ? ' is-expanded' : ' is-collapsed'}`}
                            title={projectExpanded ? t('sidebar.collapseProject') : t('sidebar.expandProject')}
                            aria-label={
                              projectExpanded
                                ? t('sidebar.collapseProjectAria', { name: project.name })
                                : t('sidebar.expandProjectAria', { name: project.name })
                            }
                            aria-expanded={projectExpanded}
                            semantic={{
                              id: `agentos.control.project.${project.id}.toggle`,
                              role: 'button',
                              label: projectExpanded
                                ? t('sidebar.collapseProjectAria', { name: project.name })
                                : t('sidebar.expandProjectAria', { name: project.name }),
                              actions: ['press'],
                              state: { expanded: projectExpanded, projectId: project.id },
                              hint: { aliases: [project.name] },
                            }}
                            onClick={(event) => {
                              event.stopPropagation()
                              setConfirmingArchiveThreadId(null)
                              onToggleSidebarProjectCollapsed(project.id)
                            }}
                          >
                            <IconInline name="chevron" />
                          </SemanticButton>
                        </div>
                        {projectExpanded ? (
                          <div className="app-project-content">
                            {showProjectSkills && showSkillsSection ? (
                              <div className="app-project-skill-block" aria-label={`${project.name} Skills`}>
                                <div className="app-sidebar-divider">
                                  <span>{t('sidebar.skillsDivider')}</span>
                                </div>
                                <div className="app-skill-list">
                                  {projectSkillState?.loading ? (
                                    <div className="app-skill-empty">{t('sidebar.scanning')}</div>
                                  ) : (
                                    <>
                                      {displayedSkills.map((skill) => {
                                      const tipText = skill.description.trim()
                                      const tipActive = Boolean(tipText) && skillTip?.skillPath === skill.path
                                      const skillActive =
                                        selectedProjectSkill?.projectId === project.id &&
                                        selectedProjectSkill.path === skill.path
                                      return (
                                        <div
                                          key={skill.path}
                                          className={`app-skill-row-wrap${skillActive ? ' is-active' : ''}`}
                                          role="presentation"
                                          onPointerEnter={(event) => {
                                            if (!tipText) return
                                            const r = event.currentTarget.getBoundingClientRect()
                                            setSkillTip({
                                              text: tipText,
                                              skillPath: skill.path,
                                              anchor: { left: r.left, top: r.top, width: r.width, height: r.height },
                                            })
                                          }}
                                          onPointerLeave={() => {
                                            setSkillTip((prev) => (prev?.skillPath === skill.path ? null : prev))
                                          }}
                                          onContextMenu={(event) => openSkillMenu(event, project.id, skill)}
                                        >
                                          <span className="app-skill-lead" aria-hidden="true">
                                            <span className="app-skill-icon">
                                              <IconInline name="chip" />
                                            </span>
                                          </span>
                                          <SemanticButton
                                            type="button"
                                            className="app-skill-select"
                                            title={tipText ? undefined : skill.relativePath}
                                            aria-current={skillActive ? 'page' : undefined}
                                            aria-describedby={tipActive ? 'app-sidebar-skill-tip' : undefined}
                                            semantic={{
                                              id: `agentos.control.skill.${stableSemanticId(skill.path)}.select`,
                                              role: 'button',
                                              label: t('omni.controls.skillSelect', { title: skill.title }),
                                              actions: ['press'],
                                              state: {
                                                active: skillActive,
                                                projectId: project.id,
                                                command: skill.command,
                                                relativePath: skill.relativePath,
                                              },
                                              hint: {
                                                aliases: [skill.title, skill.command, skill.relativePath, skill.description].filter(Boolean),
                                              },
                                            }}
                                            onClick={() => {
                                              setConfirmingArchiveThreadId(null)
                                              if (skillActive) {
                                                setSkillTip(null)
                                                onRunProjectSkill(project.id, skill)
                                                return
                                              }
                                              onSelectProjectSkill(project.id, {
                                                title: skill.title,
                                                description: skill.description,
                                                path: skill.path,
                                                relativePath: skill.relativePath,
                                                argumentHint: skill.argumentHint,
                                              })
                                            }}
                                          >
                                            <span className="app-skill-title">{skill.title}</span>
                                          </SemanticButton>
                                          <div className="app-skill-trailing">
                                            {skillActive ? (
                                              <SemanticButton
                                                type="button"
                                                className="app-skill-run"
                                                title={t('sidebar.menuRunSkill')}
                                                aria-label={t('sidebar.runSkillAria', { title: skill.title })}
                                                semantic={{
                                                  id: `agentos.control.skill.${stableSemanticId(skill.path)}.run`,
                                                  role: 'button',
                                                  label: t('omni.controls.skillRun', { title: skill.title }),
                                                  actions: ['press'],
                                                  state: {
                                                    active: skillActive,
                                                    projectId: project.id,
                                                    command: skill.command,
                                                    relativePath: skill.relativePath,
                                                  },
                                                  hint: {
                                                    aliases: [
                                                      ...semanticAliases(t, 'omni.aliases.skillRun'),
                                                      skill.title,
                                                      skill.command,
                                                      skill.relativePath,
                                                    ].filter(Boolean),
                                                  },
                                                }}
                                                onClick={(event) => {
                                                  event.stopPropagation()
                                                  setSkillTip(null)
                                                  setConfirmingArchiveThreadId(null)
                                                  onRunProjectSkill(project.id, skill)
                                                }}
                                              >
                                                <span>{t('sidebar.menuRunSkill')}</span>
                                              </SemanticButton>
                                            ) : null}
                                          </div>
                                        </div>
                                      )
                                    })}
                                      {skillsListOverflow && !skillsListFullyExpanded ? (
                                        <SemanticButton
                                          type="button"
                                          className="app-sidebar-expand-section"
                                          aria-label={t('sidebar.expandListShowAria', { section: t('sidebar.skillsDivider') })}
                                          semantic={{
                                            id: `agentos.control.project.${project.id}.skills.expand`,
                                            role: 'button',
                                            label: t('sidebar.expandListShowAria', { section: t('sidebar.skillsDivider') }),
                                            actions: ['press'],
                                            state: { projectId: project.id, expanded: false },
                                          }}
                                          onClick={() => {
                                            setConfirmingArchiveThreadId(null)
                                            setExpandedSkillListByProject((prev) => ({ ...prev, [project.id]: true }))
                                          }}
                                        >
                                          {t('sidebar.expandListShow')}
                                        </SemanticButton>
                                      ) : null}
                                      {skillsListOverflow && skillsListFullyExpanded ? (
                                        <SemanticButton
                                          type="button"
                                          className="app-sidebar-expand-section"
                                          aria-label={t('sidebar.collapseListShowAria', { section: t('sidebar.skillsDivider') })}
                                          semantic={{
                                            id: `agentos.control.project.${project.id}.skills.collapse`,
                                            role: 'button',
                                            label: t('sidebar.collapseListShowAria', { section: t('sidebar.skillsDivider') }),
                                            actions: ['press'],
                                            state: { projectId: project.id, expanded: true },
                                          }}
                                          onClick={() => {
                                            setConfirmingArchiveThreadId(null)
                                            setSkillTip(null)
                                            setExpandedSkillListByProject((prev) => ({ ...prev, [project.id]: false }))
                                          }}
                                        >
                                          {t('sidebar.collapseListShow')}
                                        </SemanticButton>
                                      ) : null}
                                    </>
                                  )}
                                </div>
                              </div>
                            ) : null}
                            {showThreadHistoryDivider ? (
                              <div className="app-sidebar-divider app-sidebar-divider--threads">
                                <span>{t('sidebar.threadHistory')}</span>
                              </div>
                            ) : null}
                            <div className="app-thread-list" aria-label={t('sidebar.threadsForProjectAria', { name: project.name })}>
                              {projectThreads.length === 0 && projectActive ? (
                                <div className="app-thread-empty">{t('sidebar.noThreadHistory')}</div>
                              ) : null}
                              {displayedThreads.map(({thread,depth}, threadIndex) => {
                                const isThreadActive = activeViewId !== 'weixin' && activeViewId !== 'memory' && !recent && activeThreadId === thread.id
                                const isConfirming = confirmingArchiveThreadId === thread.id
                                const isPinned = Boolean(thread.pinnedAt)
                                const isHomePluginThread =
                                  thread.purpose === 'home-plugin-customization' || thread.purpose === 'home-plugin-card-customization'
                                const isTaskRunThread = thread.purpose === 'task-run'
                                const isSkillRunThread = thread.purpose === 'skill-run'
                                const runState = threadRunStates[thread.id]
                                const isThreadRunning = Boolean(runState)
                                const showCompletionDot = Boolean(threadCompletionStates[thread.id] && !isThreadActive && !runState)
                                const timeLabel = formatThreadTime(thread.updatedAt, locale, t)
                                return (
                                  <MultimodalGroup
                                    key={thread.id}
                                    id={`agentos.thread.${thread.id}`}
                                    role="list_item"
                                    label={thread.title}
                                    entity={{ type: 'thread', id: thread.id }}
                                    state={{
                                      index: threadIndex + 1,
                                      active: isThreadActive,
                                      projectId: thread.projectId,
                                      archived: Boolean(thread.archivedAt),
                                      running: isThreadRunning,
                                    }}
                                    indexBy="visible_order"
                                    style={depth?{marginInlineStart:Math.min(depth,4)*12}:undefined}
                                    className={`app-thread-row${isThreadActive ? ' is-active' : ''}${isPinned ? ' is-pinned' : ''}${isThreadRunning ? ' is-running' : ''}${isConfirming ? ' is-confirming-archive' : ''}`}
                                    onContextMenu={(event) => openThreadMenu(event, thread)}
                                  >
                                    <SemanticButton
                                      type="button"
                                      className={`app-thread-pin${isPinned ? ' is-pinned' : ''}`}
                                      title={isPinned ? t('sidebar.unpin') : t('sidebar.pin')}
                                      aria-label={
                                        isPinned
                                          ? t('sidebar.unpinThreadAria', { title: thread.title })
                                          : t('sidebar.pinThreadAria', { title: thread.title })
                                      }
                                      aria-pressed={isPinned}
                                      semantic={{
                                        id: `agentos.control.thread.${thread.id}.pin`,
                                        role: 'button',
                                        label: isPinned
                                          ? t('sidebar.unpinThreadAria', { title: thread.title })
                                          : t('sidebar.pinThreadAria', { title: thread.title }),
                                        actions: ['press'],
                                        state: {
                                          pinned: isPinned,
                                          active: isThreadActive,
                                          running: isThreadRunning,
                                          threadId: thread.id,
                                          projectId: thread.projectId,
                                        },
                                        hint: { aliases: [thread.title] },
                                      }}
                                      onClick={(event) => {
                                        event.stopPropagation()
                                        setConfirmingArchiveThreadId(null)
                                        onToggleThreadPinned(thread.id)
                                      }}
                                    >
                                      <IconInline name="pin" />
                                    </SemanticButton>
                                    <SemanticButton
                                      type="button"
                                      className="app-thread-select"
                                      aria-current={isThreadActive ? 'page' : undefined}
                                      semantic={{
                                        id: `agentos.control.thread.${thread.id}.select`,
                                        role: 'button',
                                        label: t('omni.controls.threadSelect', { title: thread.title }),
                                        actions: ['press'],
                                        state: {
                                          active: isThreadActive,
                                          pinned: isPinned,
                                          running: isThreadRunning,
                                          threadId: thread.id,
                                          projectId: thread.projectId,
                                        },
                                        hint: { aliases: [thread.title] },
                                      }}
                                      onClick={() => {
                                        setConfirmingArchiveThreadId(null)
                                        onSelectThread(thread.id)
                                      }}
                                    >
                                      {depth>0&&<span className="family-branch" data-testid="child-thread" title={collaborationLabel('branch')} aria-hidden="true">↳</span>}
                                      <ThreadIdentity thread={thread} />
                                      <span className="app-thread-title">{thread.title}</span>
                                      {unreadThreads.has(thread.id) && (
                                        <span className="app-thread-completed-dot" data-testid="collaboration-unread"
                                          title={collaborationLabel('unread')} aria-label={collaborationLabel('unread')} />
                                      )}
                                      {isHomePluginThread || isTaskRunThread || isSkillRunThread ? (
                                        <IconInline name={isTaskRunThread ? 'play' : isSkillRunThread ? 'chip' : 'agent'} className="app-thread-purpose-icon" />
                                      ) : null}
                                    </SemanticButton>
                                    <div className="app-thread-trailing">
                                      {runState?.status === 'asking' ? (
                                        <span
                                          className="app-thread-ask-tag"
                                          title={t('sidebar.threadAsking')}
                                          aria-label={t('sidebar.threadAsking')}
                                        >
                                          {t('sidebar.threadAskingTag')}
                                        </span>
                                      ) : runState ? (
                                        <span
                                          className={`app-thread-running${runState.status === 'waiting' ? ' is-waiting' : ''}`}
                                          title={
                                            runState.status === 'waiting'
                                              ? t('sidebar.threadWaiting')
                                              : t('sidebar.threadRunning')
                                          }
                                          aria-label={
                                            runState.status === 'waiting'
                                              ? t('sidebar.threadWaiting')
                                              : t('sidebar.threadRunning')
                                          }
                                        />
                                      ) : showCompletionDot ? (
                                        <span
                                          className="app-thread-completed-dot"
                                          title={t('sidebar.threadCompleted')}
                                          aria-label={t('sidebar.threadCompleted')}
                                        />
                                      ) : (
                                        <span className="app-thread-time" aria-label={t('sidebar.lastChatAria', { time: timeLabel })}>
                                          {timeLabel}
                                        </span>
                                      )}
                                      <SemanticButton
                                        type="button"
                                        className={`app-thread-archive${isConfirming ? ' is-confirming' : ''}`}
                                        title={isConfirming ? t('sidebar.confirmArchive') : t('sidebar.archive')}
                                        aria-label={
                                          isConfirming
                                            ? t('sidebar.confirmArchiveAria', { title: thread.title })
                                            : t('sidebar.archiveAria', { title: thread.title })
                                        }
                                        semantic={{
                                          id: `agentos.control.thread.${thread.id}.archive`,
                                          role: 'button',
                                          label: isConfirming
                                            ? t('sidebar.confirmArchiveAria', { title: thread.title })
                                            : t('sidebar.archiveAria', { title: thread.title }),
                                          actions: ['press'],
                                          state: {
                                            confirming: isConfirming,
                                            active: isThreadActive,
                                            running: isThreadRunning,
                                            threadId: thread.id,
                                            projectId: thread.projectId,
                                          },
                                          hint: { aliases: [thread.title] },
                                        }}
                                        onClick={(event) => {
                                          event.stopPropagation()
                                          requestArchive(thread, 'button')
                                        }}
                                      >
                                        {isConfirming ? <span>{t('sidebar.confirm')}</span> : <IconInline name="trash" />}
                                      </SemanticButton>
                                    </div>
                                  </MultimodalGroup>
                                )
                              })}
                              {threadsListOverflow && !threadsListFullyExpanded ? (
                                <SemanticButton
                                  type="button"
                                  className="app-sidebar-expand-section"
                                  aria-label={t('sidebar.expandListShowAria', { section: t('sidebar.threadHistory') })}
                                  semantic={{
                                    id: `agentos.control.project.${project.id}.threads.expand`,
                                    role: 'button',
                                    label: t('sidebar.expandListShowAria', { section: t('sidebar.threadHistory') }),
                                    actions: ['press'],
                                    state: { projectId: project.id, expanded: false },
                                  }}
                                  onClick={() => {
                                    setConfirmingArchiveThreadId(null)
                                    setExpandedThreadListByProject((prev) => ({ ...prev, [project.id]: true }))
                                  }}
                                >
                                  {t('sidebar.expandListShow')}
                                </SemanticButton>
                              ) : null}
                              {threadsListOverflow && threadsListFullyExpanded ? (
                                <SemanticButton
                                  type="button"
                                  className="app-sidebar-expand-section"
                                  aria-label={t('sidebar.collapseListShowAria', { section: t('sidebar.threadHistory') })}
                                  semantic={{
                                    id: `agentos.control.project.${project.id}.threads.collapse`,
                                    role: 'button',
                                    label: t('sidebar.collapseListShowAria', { section: t('sidebar.threadHistory') }),
                                    actions: ['press'],
                                    state: { projectId: project.id, expanded: true },
                                  }}
                                  onClick={() => {
                                    setConfirmingArchiveThreadId(null)
                                    setExpandedThreadListByProject((prev) => ({ ...prev, [project.id]: false }))
                                  }}
                                >
                                  {t('sidebar.collapseListShow')}
                                </SemanticButton>
                              ) : null}
                            </div>
                          </div>
                        ) : null}
                      </MultimodalGroup>
                    )
                  })}
                  <BotRail active={activeViewId === 'home' && !recent ? activeThreadId : undefined}
                    confirming={confirmingArchiveThreadId} onArchive={thread=>requestArchive(thread,'button')} onPin={onToggleThreadPinned} />
                  <RecentChats
                    threads={threads}
                    current={activeViewId === 'weixin' ? undefined : recent?.key ?? (activeThreadId ? 'app:' + activeThreadId : undefined)}
                    onOpen={openRecent}
                    formatTime={recentTime}
                  />
                </div>
                <div className="sidebar-secondary no-drag">
                  <section className="sidebar-action-group" aria-labelledby="sidebar-resources">
                    <h2 className="app-sidebar-section-label" id="sidebar-resources">{t('sidebar.resourcesSection')}</h2>
                    <div className="sidebar-action-pair">
                      <SemanticButton
                        type="button"
                        className="app-sidebar-search"
                        id="btn-sidebar-search"
                        semantic={{
                          id: 'agentos.control.sidebar.search',
                          role: 'button',
                          label: t('omni.controls.globalSearch'),
                          actions: ['press'],
                          hint: { aliases: semanticAliases(t, 'omni.aliases.globalSearch') },
                        }}
                        onClick={onOpenSearch}
                      >
                        <IconInline name="search" />
                        <span>{t('search.open')}</span>
                      </SemanticButton>
                      <button type="button" data-testid="memory-nav" data-mm-label={t('shell.viewMemory')} onClick={onOpenMemory}
                        aria-current={activeViewId === 'memory' ? 'page' : undefined}
                        className={`app-nav-item${activeViewId === 'memory' ? ' is-active' : ''}`}>
                        <BookOpen size={16} strokeWidth={1.65} /><span>{t('shell.viewMemory')}</span>
                      </button>
                    </div>
                  </section>
                  <section className="sidebar-action-group" aria-labelledby="sidebar-tools">
                    <h2 className="app-sidebar-section-label" id="sidebar-tools">{t('sidebar.toolsSection')}</h2>
                    <div className="sidebar-action-pair">
                      <BotManageButton />
                      {visibleWeixin && <button data-mm-label={t('wx.title')} type="button" data-testid="weixin-nav" onClick={onOpenWeixin}
                        aria-current={activeViewId === 'weixin' ? 'page' : undefined}
                        className={`app-nav-item${activeViewId === 'weixin' ? ' is-active' : ''}`}>
                        <IconInline name="weixin" /><span>{t('wx.title')}</span>
                      </button>}
                    </div>
                    {showWorkbench && (
                      <div className="app-sidebar-section runtime-tabs-section" data-testid="runtime-tabs-section">
                        <div className="app-sidebar-section-heading">
                          <div className="app-sidebar-section-label">{t('runtime.section')}</div>
                          <button data-mm-label={t('runtime.newTab')} data-mm-aliases="Runtime|运行时|Workbench" type="button" className="app-sidebar-section-action" data-testid="runtime-new-tab" aria-label={t('runtime.newTab')} title={t('runtime.newTab')} onClick={onNewRuntime}>
                            <IconInline name="plus" />
                          </button>
                        </div>
                        {workspaceTabs.length > 0 ? (
                          <div className="local-app-sidebar-list runtime-tabs-list" aria-label={t('runtime.section')}>
                            {workspaceTabs.map((tab) => {
                              const editing = editingRuntimeTabId === tab.id
                              return <div className={`local-app-sidebar-row runtime-tab-row${activeWorkspaceTabId === tab.id ? ' is-active' : ''}`} key={tab.id} data-testid="runtime-tab">
                                {editing ? <input data-mm-label={t('runtime.rename')}
                                  autoFocus
                                  className="runtime-tab-title-input"
                                  data-testid="runtime-tab-title-input"
                                  value={editingRuntimeTabTitle}
                                  maxLength={64}
                                  onChange={(event) => setEditingRuntimeTabTitle(event.target.value)}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter') { event.preventDefault(); void commitRuntimeTabRename(tab) }
                                    if (event.key === 'Escape') { event.preventDefault(); setEditingRuntimeTabId(null); setRuntimeTabRenameError('') }
                                  }}
                                  aria-label={t('runtime.rename')}
                                /> : <button data-mm-label={tab.title}
                                  type="button"
                                  className="local-app-sidebar-select runtime-tab-select"
                                  data-runtime-tab-id={tab.id}
                                  aria-current={activeWorkspaceTabId === tab.id ? 'page' : undefined}
                                  onClick={() => onSelectWorkspaceTab(tab.id)}
                                  onContextMenu={(event) => openRuntimeTabMenu(event, tab)}
                                  onKeyDown={(event) => {
                                    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
                                      event.preventDefault()
                                      openRuntimeTabMenu(event, tab)
                                    }
                                  }}
                                >
                                  <IconInline name="laptop" />
                                  <span>{tab.title}</span>
                                  <WorkbenchNotice notice={workbenchNotices[tab.id]} />
                                </button>}
                                {!editing ? <button data-mm-label={t('runtime.workbenchMenu', { title: tab.title })} type="button" className="runtime-tab-menu-trigger" aria-label={t('runtime.workbenchMenu', { title: tab.title })} title={t('runtime.workbenchMenu', { title: tab.title })} onClick={(event) => openRuntimeTabMenu(event, tab)}><IconInline name="moreHorizontal" /></button> : null}
                                {editing && runtimeTabRenameError ? <small className="runtime-tab-rename-error">{runtimeTabRenameError}</small> : null}
                              </div>
                            })}
                          </div>
                        ) : <button type="button" data-mm-label={t('runtime.empty')} className="local-app-sidebar-empty workbench-add-empty" data-testid="workbench-add-empty" onClick={onNewRuntime}>
                          <IconInline name="folder" />{t('runtime.empty')}
                        </button>}
                      </div>
                    )}
                  </section>
                </div>
              </>
            )}
          </div>
        </div>
        <BackgroundRuns />
        {!isSettingsSidebar && (
          <footer className="app-sidebar-footer">
            <SemanticButton
              type="button"
              className="app-sidebar-footer-settings"
              id="btn-footer-settings"
              title={t('sidebar.globalSettings')}
              aria-label={t('sidebar.globalSettings')}
              semantic={{
                id: 'agentos.control.sidebar.globalSettings',
                role: 'button',
                label: t('sidebar.globalSettings'),
                actions: ['press'],
                hint: { aliases: semanticAliases(t, 'omni.aliases.globalSettings') },
              }}
              onClick={() => {
                onOpenSettingsCategory('general')
              }}
            >
              <IconInline name="settings" />
              <span>{t('sidebar.globalSettings')}</span>
            </SemanticButton>
            {hasSidebarUpdate ? (
              <SemanticButton
                type="button"
                className="app-sidebar-update-button"
                title={t('sidebar.versionUpdateTitle')}
                aria-label={t('sidebar.versionUpdateTitle')}
                semantic={{
                  id: 'agentos.control.sidebar.installUpdate',
                  role: 'button',
                  label: t('sidebar.versionUpdateTitle'),
                  actions: ['press'],
                  state: { updateReady: true },
                }}
                onClick={handleSidebarUpdate}
              >
                {t('sidebar.versionUpdate')}
              </SemanticButton>
            ) : null}
          </footer>
        )}
      </aside>
      <div
        className="app-sidebar-splitter no-drag"
        id="app-sidebar-splitter"
        ref={splitterRef}
        role="separator"
        aria-orientation="vertical"
        aria-label={t('sidebar.resizeSidebar')}
        data-mm-label={t('sidebar.resizeSidebar')}
        data-mm-aliases={t('sidebar.toggleSidebar')}
        onPointerDown={onSplitterPointerDown}
      />
      {/* 置于 `.app-sidebar.draggable` 之后并显式声明 no-drag，避免 Electron macOS 拖拽区覆盖左上角三键 */}
      <div className="app-chrome-toolbar no-drag" aria-label={t('sidebar.windowNav')}>
        <SemanticButton
          type="button"
          className="btn btn-toolbar no-drag"
          id="btn-toggle-sidebar"
          title={t('sidebar.toggleSidebar')}
          aria-label={t('sidebar.toggleSidebar')}
          semantic={{
            id: 'agentos.control.sidebar.toggle',
            role: 'button',
            label: t('sidebar.toggleSidebar'),
            actions: ['press'],
            hint: { aliases: semanticAliases(t, 'omni.aliases.toggleSidebar') },
          }}
          onClick={onToggleCollapsed}
        >
          <IconInline name="sidebar" />
        </SemanticButton>
        {!isProjectHome && <>
          <SemanticButton
            type="button"
            className="btn btn-toolbar no-drag"
            id="btn-back"
            title={t('sidebar.back')}
            aria-label={t('sidebar.back')}
            disabled={!canBack}
            semantic={{
              id: 'agentos.control.history.back',
              role: 'button',
              label: t('sidebar.back'),
              actions: ['press'],
              state: { enabled: canBack },
              hint: { aliases: semanticAliases(t, 'omni.aliases.back') },
            }}
            onClick={onGoBack}
          >
            <IconInline name="back" />
          </SemanticButton>
          <SemanticButton
            type="button"
            className="btn btn-toolbar no-drag"
            id="btn-forward"
            title={t('sidebar.forward')}
            aria-label={t('sidebar.forward')}
            disabled={!canForward}
            semantic={{
              id: 'agentos.control.history.forward',
              role: 'button',
              label: t('sidebar.forward'),
              actions: ['press'],
              state: { enabled: canForward },
              hint: { aliases: semanticAliases(t, 'omni.aliases.forward') },
            }}
            onClick={onGoForward}
          >
            <IconInline name="forward" />
          </SemanticButton>
        </>}
      </div>
      {contextMenu ? (
        <div
          ref={menuPanelRef}
          className="app-sidebar-context-menu"
          data-testid={contextMenu.items.some((item) => item.id.startsWith('runtime-tab-')) ? 'runtime-tab-menu' : undefined}
          role="menu"
          aria-label={t('sidebar.contextMenuAria')}
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          {contextMenu.items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              className={`app-sidebar-context-menu__item${item.danger ? ' is-danger' : ''}${item.accent ? ' is-accent' : ''}${item.separatorBefore ? ' has-separator' : ''}`}
              data-testid={item.id === 'runtime-tab-rename' ? 'runtime-tab-menu-rename' : item.id === 'runtime-tab-close' ? 'runtime-tab-menu-close' : item.id === 'runtime-tab-view-runtime' ? 'runtime-tab-menu-details' : item.id.startsWith('project-') ? item.id : undefined}
              data-mm-label={item.label}
              data-mm-aliases={t('sidebar.contextMenuAria')}
              onClick={(event) => {
                event.stopPropagation()
                if (item.disabled) return
                item.onSelect()
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
      {skillTip ? (
        <div
          ref={skillTipPanelRef}
          id="app-sidebar-skill-tip"
          className="app-sidebar-context-menu app-sidebar-context-menu--skill-tip"
          role="tooltip"
          style={{ left: 0, top: 0 }}
        >
          <p className="app-sidebar-context-menu__tip-text">{skillTip.text}</p>
        </div>
      ) : null}
    </>
  )
}

// --- Module helpers / 模块内工具 ---

/** 侧栏线程相对时间（刚刚、分钟、小时、否则月日）/ Relative timestamp label for sidebar threads */
const shortDates = {
  zh: new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' }),
  en: new Intl.DateTimeFormat('en-US', { month: 'numeric', day: 'numeric' }),
}

function formatThreadTime(timestamp: number, locale: AppLocale, t: (path: string, vars?: Record<string, string | number>) => string): string {
  const diff = Date.now() - timestamp
  if (diff < 60_000) return t('sidebar.justNow')
  if (diff < 3_600_000) return t('sidebar.minutesShort', { n: Math.max(1, Math.floor(diff / 60_000)) })
  if (diff < 86_400_000) return t('sidebar.hoursShort', { n: Math.floor(diff / 3_600_000) })
  return shortDates[locale].format(timestamp)
}

function stableSemanticId(value: string): string {
  const normalized = value.trim().replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
  return normalized || 'item'
}
