import { RUNTIME_PREVIEW_MODAL_EVENT } from '../runtime-preview-events'
/**
 * 应用壳：工作区持久化、侧栏尺寸、聊天路由与设置哈希同步。
 * Root shell owning workspace persistence, sidebar sizing, chat routing, and hash-synced settings.
 */

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent as ReactFormEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { flushSync } from 'react-dom'
import { MultimodalPage } from '@xue160709/omni-ui-react'
import {
  createEmptyChatState,
  createId,
  loadChatWorkspaceState,
  persistChatWorkspaceState,
  persistChatWorkspaceStateToLocalStorage,
  createDefaultChatWorkspaceState,
} from '../chat-workspace-persistence'
import { workspaceRevisionOf } from '../workspace-snapshot-resolution'
import {
  SIDEBAR_HIDDEN_SKILLS_STORAGE_KEY,
  SIDEBAR_WORKBENCH_STORAGE_KEY,
  SIDEBAR_PROJECT_SKILLS_STORAGE_KEY,
  SIDEBAR_WIDTH_STORAGE_KEY,
  SIDEBAR_MAX_RATIO,
  VIEW_HEADING_KEYS,
  settingsCategoryFromLocation,
  settingsWorkspaceTitleKey,
  viewFromLocation,
} from './app-shell-constants.ts'
import {
  canNavigateAppHistory,
  createAppNavigationHistory,
  pushAppNavigationEntry,
  stepAppNavigationHistory,
  type AppNavigationEntry,
  type AppNavigationHistoryState,
} from './app-navigation-history'
import { CHAT_WORKSPACE_CLEARED_EVENT, CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, CLAUDE_AGENT_SETTINGS_CHANGED_EVENT } from '../app-events'
import { defaultThreadTitleSet, getInitialLocale, translate, useI18n } from '../i18n/i18n'
import { IconInline } from '../icon-inline'
import type { DesktopPreferences, HomePluginRunItem, HomePluginTaskEvent } from '../desktop-types'
import type { EditorReturnResult, RuntimeCreationResult, RuntimeInspectResult, WorkspaceTabResult, RuntimeRelocationResult } from '../desktop-api'
import type { ChatModelPick, ClaudeAgentModelProvider, ClaudeAgentProviderAuthMode, ClaudeAgentSettingsSnapshot, ClaudePermissionMode } from '../claude-chat-types'
import {
  LOCAL_PROVIDER_PRESET_CATALOG,
  localizeProviderPresetName,
  normalizePresetCatalog,
  type ProviderPreset,
} from '../model-provider-presets'
import { backendDisplayName, providerHasCredential, resolveEffectiveModelPick, sameModelPick, toolSetupTarget } from '../model-pick'
import { useModelSettings } from './useModelSettings'
import { agentCommandChannel, createProjectChatAgentCommandRuntime } from '../agent-command-channel'
import type {
  AppViewId,
  ChatState,
  ChatWorkspaceState,
  CreateWorkspaceThreadOptions,
  TranscriptItem,
  WorkspaceMetadataState,
  ProjectSkillRunRequest,
  ProjectSkillListState,
  SelectedProjectSkill,
  SettingsCategoryId,
  ThreadCompletionState,
  ThreadRunState,
  WorkspaceProject,
  RuntimeSnapshot,
  WorkspaceTab,
  RuntimeDefinition,
  RuntimeEvent,
} from './types'
import type { RecentChat } from '../cli-activity'
import { BotWorkspace } from './bots/BotWorkspace'
import { isBotHome } from '../bot-profiles'
import { MemoryPage } from './memory/MemoryPage'
import { AppShellSidebar } from './AppShellSidebar'
import { ProjectSettingsDialog, type ProjectSettingsDraft } from './ProjectSettingsDialog'
import type { ConfigureProject } from '../project-app/contract'
import { AppShellWorkspace, GeneralSettings, WorkbenchToolSettings } from './AppShellWorkspace'
import { type ChatPageHandle } from './chat/ChatPage'
import { WorkspaceCommandClient, adoptAuthoritativeWorkspace } from './workspace-command-client'
import { ProjectChatThreadIntentClient, isProjectThreadBusy, type ProjectChatReadiness } from './project-chat-thread-intents'
import { configureProjectHomeRuntime, type ProjectHomeRuntimeContext } from './chat/ChatStartView'
import { ProjectChatSnapshotController, WorkspaceSession, applyProjectChatSnapshot } from './workspace-session'
import { requestKeyFocus } from '../live/key-focus'
import { AgentOsMultimodalRuntime } from '../multimodal/AgentOsMultimodal'
import {
  useThreadChatSelector,
  adoptWorkspaceChatStates,
  hydrateWorkspaceChatStates,
  threadChatStore,
} from './chat/thread-chat-state-store'
import { BrokerSnapshotStore } from './chat/broker-snapshot-source'
import { watchDirectory, workspaceThreadSink } from './chat/thread-directory'
import type { ProjectChatSnapshot } from '../project-chat-contract'
import { WorkbenchNotice } from './WorkbenchNotice'
import { RuntimeOnboardingDialog } from './RuntimeOnboardingDialog'
import { AgentOSPairingDialog } from './AgentOSPairingDialog'
import { RuntimeWorkspace } from './RuntimeWorkspace'
import { RuntimeDetailsDialog } from './RuntimeDetailsDialog'
import { runtimeDevelopmentErrorMessageKey, applyRuntimeDevelopmentSnapshot, applyRuntimeEvents, isStaleRuntimeSnapshot, runtimeDevelopmentStatus, runtimePreviewReady, RuntimeEventBatcher, nextWorkbenchNotices, workbenchOpenAction, type WorkbenchNotices } from './runtime-event-state'
import { projectContent } from '../project-content'
import {
  projectRuntimeScopeId,
  workspaceRuntimeScopeId,
  type RuntimeDevelopmentSnapshot,
  type RuntimeDevelopmentTarget,
  type RuntimeScopeKind,
} from '../runtime-development-contract'

const INITIAL_PROVIDER_SKIP_VALUE = '__skip'
const INITIAL_PROVIDER_CUSTOM_VALUE = '__custom'

function readLegacyProjectChatPermissionMode(): ClaudePermissionMode | undefined {
  const value = window.localStorage.getItem('codex-ui-template:claude-permission-mode')
  return value === 'plan' || value === 'auto' || value === 'default' || value === 'acceptEdits' || value === 'bypassPermissions'
    ? value
    : undefined
}

function mergeAcceptedRuntime(
  current: Record<string, RuntimeSnapshot>,
  incoming: RuntimeSnapshot,
): Record<string, RuntimeSnapshot> {
  const runtimeDefinitionId = incoming.runtimeDefinitionId
  if (!runtimeDefinitionId) return current
  if (isStaleRuntimeSnapshot(current[runtimeDefinitionId], incoming)) return current
  const neutralSnapshot: RuntimeSnapshot = {
    runtimeDefinitionId,
    runtimeId: incoming.runtimeId,
    generation: incoming.generation,
    status: incoming.status,
    mode: incoming.mode,
    buildStatus: incoming.buildStatus,
    artifactId: incoming.artifactId,
    buildId: incoming.buildId,
    operationId: incoming.operationId,
    stale: incoming.stale,
    lastBuildAt: incoming.lastBuildAt,
    previewUrl: incoming.previewUrl,
    readyUrl: incoming.readyUrl,
    port: incoming.port,
    restartAttempt: incoming.restartAttempt,
    startedAt: incoming.startedAt,
    updatedAt: incoming.updatedAt,
    stopReason: incoming.stopReason,
    phase: incoming.phase,
    errorCode: incoming.errorCode,
    detail: incoming.detail,
    logs: incoming.logs,
    previewStatus: incoming.previewStatus ?? (current[runtimeDefinitionId]?.runtimeId === incoming.runtimeId ? current[runtimeDefinitionId]?.previewStatus : undefined),
    sharedRootRuntime: incoming.sharedRootRuntime,
  }
  return { ...current, [runtimeDefinitionId]: neutralSnapshot }
}

function WorkspaceSaveErrorNotice({
  error,
  retrying,
  onRetry,
  retryLabel,
}: {
  error: string
  retrying: boolean
  onRetry: () => void
  retryLabel: string
}) {
  if (!error) return null
  return (
    <div className="workspace-save-error" data-testid="workspace-save-error" role="alert">
      <span>{error}</span>
      <button data-mm-label={retryLabel} type="button" data-testid="workspace-save-retry" onClick={onRetry} disabled={retrying}>
        {retrying ? '…' : retryLabel}
      </button>
    </div>
  )
}

type RuntimeDevelopmentConflict = {
  token: string
  runtimeName: string
  ownerKind: RuntimeScopeKind
}

/**
 * `T4.7`: Main reports a lost root race as a structured payload inside the IPC
 * error message. Browsing paths must show it instead of silently staying
 * stopped, which is how a same-directory Runtime looked broken before.
 */
function parseRuntimeRootConflict(error: unknown): RuntimeDevelopmentConflict | null {
  const message = error instanceof Error ? error.message : ''
  const start = message.indexOf('{')
  if (start < 0) return null
  try {
    const parsed = JSON.parse(message.slice(start)) as {
      code?: unknown
      conflictToken?: unknown
      conflictingRuntimeName?: unknown
      conflictingOwnerKind?: unknown
    }
    if (parsed.code !== 'runtime-root-conflict' || typeof parsed.conflictToken !== 'string') return null
    return {
      token: parsed.conflictToken,
      runtimeName: typeof parsed.conflictingRuntimeName === 'string' ? parsed.conflictingRuntimeName : '',
      ownerKind: parsed.conflictingOwnerKind === 'project' ? 'project' : 'workspace',
    }
  } catch {
    return null
  }
}

function RuntimeDevelopmentConflictNotice({ conflict, onFocus }: { conflict: RuntimeDevelopmentConflict | null; onFocus: () => void }) {
  const { t } = useI18n()
  if (!conflict) return null
  return <div className="workspace-save-error" data-testid="runtime-development-conflict" role="alert">
    <span>{t('runtime.developmentConflict')} · {conflict.runtimeName} · {t(conflict.ownerKind === 'project' ? 'runtime.runtimeOwnerProject' : 'runtime.runtimeOwnerWorkspace')}</span>
    <button data-mm-label={t('runtime.switchToActiveRuntime')} type="button" data-testid="runtime-development-conflict-focus" onClick={onFocus}>{t('runtime.switchToActiveRuntime')}</button>
  </div>
}

function RuntimeOnlySidebar({
  tabs,
  notices,
  activeTabId,
  onNew,
  onAddProject,
  onDetails,
  onSelect,
  onClose,
  onRename,
}: {
  tabs: WorkspaceTab[]
  notices: WorkbenchNotices
  activeTabId: string
  onNew: () => void
  onAddProject: () => void
  onDetails: (id: string) => void
  onSelect: (tabId: string) => void
  onClose: (tabId: string) => void
  onRename: (tabId: string, title: string) => void | Promise<boolean>
}) {
  const { t } = useI18n()
  const [menu, setMenu] = useState<{ tabId: string; x: number; y: number } | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const menuRef = useRef<HTMLDivElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const openMenu = (event: ReactMouseEvent<HTMLElement>, tab: WorkspaceTab) => {
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    returnFocusRef.current = event.currentTarget
    setMenu({ tabId: tab.id, x: event.clientX || rect.left, y: event.clientY || rect.bottom })
  }
  useEffect(() => {
    if (!menu) return
    const closeOnOutside = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenu(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])]
      if (event.key === 'Escape') {
        event.preventDefault()
        setMenu(null)
        requestAnimationFrame(() => returnFocusRef.current?.focus())
      } else if (items.length && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault()
        const index = Math.max(0, items.indexOf(document.activeElement as HTMLButtonElement))
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
        items[next]?.focus()
      }
    }
    document.addEventListener('mousedown', closeOnOutside)
    document.addEventListener('keydown', onKeyDown)
    const frame = requestAnimationFrame(() => menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus())
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('mousedown', closeOnOutside)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menu])
  const tab = menu ? tabs.find((item) => item.id === menu.tabId) : undefined
  const submitRename = async () => {
    if (!tab) return
    const title = editingTitle.trim()
    if (title.length < 1 || title.length > 64) return
    if (await onRename(tab.id, title) !== false) setEditingId(null)
  }
  return <aside className="app-sidebar local-app-only-sidebar draggable" aria-label={t('runtime.section')}>
    <div className="app-sidebar-inner">
      <button data-mm-label={t('runtime.newTab')} type="button" className="app-sidebar-new-thread" data-testid="runtime-new-tab" onClick={onNew}><IconInline name="plus" /><span>{t('runtime.newTab')}</span></button>
      <div className="local-app-sidebar-list runtime-tabs-list">
        {tabs.map((item) => <div key={item.id} className={`local-app-sidebar-row runtime-tab-row${item.id === activeTabId ? ' is-active' : ''}`} data-testid="runtime-tab">
          {editingId === item.id ? <input data-mm-label={t('runtime.rename')} autoFocus data-testid="runtime-tab-title-input" className="runtime-tab-title-input" value={editingTitle} maxLength={64} onChange={(event) => setEditingTitle(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void submitRename() } if (event.key === 'Escape') { event.preventDefault(); setEditingId(null) } }} /> : <button data-mm-label={item.title} type="button" className="local-app-sidebar-select runtime-tab-select" data-runtime-tab-id={item.id} aria-current={item.id === activeTabId ? 'page' : undefined} onClick={() => onSelect(item.id)} onContextMenu={(event) => openMenu(event, item)} onKeyDown={(event) => { if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) { event.preventDefault(); const rect = event.currentTarget.getBoundingClientRect(); returnFocusRef.current = event.currentTarget; setMenu({ tabId: item.id, x: rect.left, y: rect.bottom }) } }}><IconInline name="folder" /><span><strong>{item.title}</strong></span><WorkbenchNotice notice={notices[item.id]} /></button>}
          {editingId !== item.id && <button type="button" className="runtime-tab-menu-trigger"
            data-mm-label={t('runtime.workbenchMenu', { title: item.title })} aria-label={t('runtime.workbenchMenu', { title: item.title })}
            aria-haspopup="menu" aria-expanded={menu?.tabId === item.id} onClick={event => openMenu(event, item)}>
            <IconInline name="moreHorizontal" />
          </button>}
        </div>)}
      </div>
      <button data-mm-label={t('shell.emptyWorkspaceAction')} type="button" className="app-sidebar-new-thread" data-testid="workbench-add-project" onClick={onAddProject}>
        <IconInline name="folder" /><span>{t('shell.emptyWorkspaceAction')}</span>
      </button>
    </div>
    {menu && tab ? <div ref={menuRef} className="app-sidebar-context-menu" data-testid="runtime-tab-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
      <button data-mm-label={t('runtime.viewRuntime')} type="button" role="menuitem" data-testid="runtime-tab-menu-details" className="app-sidebar-context-menu__item" onClick={() => { setMenu(null); onDetails(tab.id) }}>{t('runtime.viewRuntime')}</button>
      <button data-mm-label={t('runtime.rename')} type="button" role="menuitem" data-testid="runtime-tab-menu-rename" className="app-sidebar-context-menu__item" onClick={() => { setEditingId(tab.id); setEditingTitle(tab.title); setMenu(null) }}>{t('runtime.rename')}</button>
      <button data-mm-label={t('runtime.close')} type="button" role="menuitem" data-testid="runtime-tab-menu-close" className="app-sidebar-context-menu__item is-danger" onClick={() => { setMenu(null); onClose(tab.id) }}>{t('runtime.close')}</button>
    </div> : null}
  </aside>
}
const EYE_COMFORT_CLASS = 'is-eye-comfort'

type InitialModelFormState = {
  presetId: string
  name: string
  apiKeyUrl: string
  authMode: ClaudeAgentProviderAuthMode
  apiKey: string
  storedProviderId?: string
  baseUrl: string
  model: string
  modelSupportsImages: boolean
  haikuModel: string
  haikuSupportsImages: boolean
  sonnetModel: string
  sonnetSupportsImages: boolean
  opusModel: string
  opusSupportsImages: boolean
}

type SkillRunModelPickResolution = {
  modelPick?: ChatModelPick
  consumedProjectDraft: boolean
}

type SkillRunModelPickCandidate = {
  source: 'skill-override' | 'skill-explicit' | 'project-draft' | 'project-default' | 'active-thread'
  pick?: ChatModelPick
}

/** 组合侧栏 + 工作区 + 聊天页顶栏 / Composes sidebar rail, workspace chrome, and chat surfaces */
export function AppShell() {
  // --- Shell state / 壳层状态 ---

  const { t, locale } = useI18n()
  const [recent, setRecent] = useState<RecentChat>()
  const [activeViewId, setActiveViewId] = useState<AppViewId>(() => viewFromLocation())
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategoryId>(() => settingsCategoryFromLocation())
  const [navigationHistory, setNavigationHistory] = useState<AppNavigationHistoryState>(() => createAppNavigationHistory())
  const [headerStatus, setHeaderStatus] = useState(() => translate(getInitialLocale(), 'shell.headerDefault'))
  const [chatWorkspace, setChatWorkspace] = useState<WorkspaceMetadataState | null>(null)
  const [projectSettings, setProjectSettings] = useState<ProjectSettingsDraft>()
  const [pendingDeveloper, setPendingDeveloper] = useState<string>()
  const [localAppInspect, setLocalAppInspect] = useState<RuntimeInspectResult | null>(null)
  const [localAppChooserOpen, setLocalAppChooserOpen] = useState(false)
  const [relocatingId, setRelocatingId] = useState<string | null>(null)
  const localAppBusyRef = useRef(false)
  const pendingLaunches = useRef(new Map<string, { requested: boolean }>())
  const [workbenchNotices, setWorkbenchNotices] = useState<WorkbenchNotices>({})
  const [localAppDialogBusy, setLocalAppDialogBusy] = useState(false)
  const [localAppDialogError, setLocalAppDialogError] = useState('')
  const [workspaceSaveError, setWorkspaceSaveError] = useState('')
  const [workspaceSaveRetrying, setWorkspaceSaveRetrying] = useState(false)
  const [runtimeStates, setRuntimeStates] = useState<Record<string, RuntimeSnapshot>>({})
  const [runtimeDevelopmentStates, setRuntimeDevelopmentStates] = useState<Record<string, RuntimeDevelopmentSnapshot>>({})
  const [runtimeDevelopmentConflict, setRuntimeDevelopmentConflict] = useState<RuntimeDevelopmentConflict | null>(null)
  const [runtimeDetailsTabId, setRuntimeDetailsTabId] = useState<string | null>(null)
  const [projectRuntimeState, setProjectRuntimeState] = useState<{ definition?: RuntimeDefinition; runtime: RuntimeSnapshot | null; status: 'not_initialized' | 'trust_required' | 'ready'; runtimeRoot: string; misplacedRuntime?: boolean; trustRequired: boolean; mountId: string; logsOpen: boolean }>({ runtime: null, status: 'not_initialized', runtimeRoot: '', trustRequired: false, mountId: '', logsOpen: false })
  const [projectRuntimeRefreshNonce, setProjectRuntimeRefreshNonce] = useState(0)
  const restoredLocalAppsRef = useRef<Set<string>>(new Set())
  const localAppDialogOpenRef = useRef(false)
  const localAppEntryRef = useRef<HTMLElement | null>(null)
  const localAppFocusTabIdRef = useRef<string | null>(null)
  const localAppVisibilitySeqRef = useRef(0)
  const projectRuntimeRequestRef = useRef(0)
  const [showWorkbenchInSidebar, setShowWorkbenchInSidebar] = useState(() =>
    readStoredBoolean(SIDEBAR_WORKBENCH_STORAGE_KEY, true),
  )
  const [showProjectSkillsInSidebar, setShowProjectSkillsInSidebar] = useState(() =>
    readStoredBoolean(SIDEBAR_PROJECT_SKILLS_STORAGE_KEY, true),
  )
  const [projectSkillStates, setProjectSkillStates] = useState<Record<string, ProjectSkillListState>>({})
  const [projectDefault, setProjectDefault] = useState<{id: string; path: string; pick?: ChatModelPick; failed?: boolean}>()
  const defaultLoad = useRef(0)
  const [projectHomeDraftModelPicks, setProjectHomeDraftModelPicks] = useState<Record<string, ChatModelPick>>({})
  const [threadRunStates, setThreadRunStates] = useState<Record<string, ThreadRunState>>({})
  const [threadCompletionStates, setThreadCompletionStates] = useState<Record<string, ThreadCompletionState>>({})
  // Broker 快照放在外部 store：每条 delta 都会重发整份快照，但 `runs`/`pendingPrompts`
  // 通常没变，订阅方按片段比较后不会重渲染。
  const projectChatSnapshotStoreRef = useRef(new BrokerSnapshotStore<ProjectChatSnapshot>())
  const projectChatSnapshotStore = projectChatSnapshotStoreRef.current
  // `FIX-CHAT-01`: three states. `probing` must never fall back to the legacy
  // durable writer, so only an explicit `legacy` re-enables Revision 1 paths.
  const [projectChatReadiness, setProjectChatReadiness] = useState<ProjectChatReadiness>('probing')
  const projectChatEnabled = projectChatReadiness !== 'legacy'
  // The Revision 3 entry and Runtime facade share the same Main composition
  // flag. During probing/rollback the new entry stays unreachable.
  const runtimeDevelopmentEnabled = projectChatReadiness === 'enabled'
  const projectChatReadinessRef = useRef<ProjectChatReadiness>('probing')
  projectChatReadinessRef.current = projectChatReadiness
  const [pendingPairing, setPendingPairing] = useState<import('../project-chat-contract').AgentOSPairingPrompt | null>(null)
  const [selectedProjectSkill, setSelectedProjectSkill] = useState<SelectedProjectSkill | null>(null)
  const [hiddenSkillPathsByProject, setHiddenSkillPathsByProject] = useState<Record<string, string[]>>(() =>
    readHiddenSkillPathsMap(),
  )
  const [homeModeResetKey, setHomeModeResetKey] = useState(0)
  const [initialModelForm, setInitialModelForm] = useState<InitialModelFormState>(() => createInitialModelFormState())
  const [initialModelEnabled, setInitialModelEnabled] = useState(false)
  const [initialModelTouched, setInitialModelTouched] = useState(false)
  const [initialModelStatus, setInitialModelStatus] = useState('')
  const [initialModelBusy, setInitialModelBusy] = useState(false)
  const [initialProjectPath, setInitialProjectPath] = useState('')
  const initialModelTouchedRef = useRef(false)

  const chatRef = useRef<ChatPageHandle>(null)
  const projectChatSnapshotControllerRef = useRef(new ProjectChatSnapshotController())
  const projectChatPermissionInitializedRef = useRef(false)
  const workspaceSessionRef = useRef<WorkspaceSession | null>(null)
  const workspaceCommandClientRef = useRef<WorkspaceCommandClient | null>(null)
  const threadIntentClientRef = useRef<ProjectChatThreadIntentClient | null>(null)
  const refreshProjectChatSnapshotRef = useRef<(projectId: string) => Promise<ProjectChatSnapshot | null>>(async () => null)
  if (!workspaceSessionRef.current) {
    workspaceSessionRef.current = new WorkspaceSession({
      load: loadChatWorkspaceState,
      save: persistChatWorkspaceState,
      saveImmediately: persistChatWorkspaceStateToLocalStorage,
      onSaveError: (error) => {
        setWorkspaceSaveError(error instanceof Error && error.message ? error.message : t('runtime.workspaceSaveFailed'))
      },
    })
  }
  const workspaceSession = workspaceSessionRef.current
  const retryWorkspaceSave = useCallback(async () => {
    setWorkspaceSaveRetrying(true)
    try {
      await workspaceSession.flush()
      setWorkspaceSaveError('')
    } catch (error) {
      setWorkspaceSaveError(error instanceof Error && error.message ? error.message : t('runtime.workspaceSaveFailed'))
    } finally {
      setWorkspaceSaveRetrying(false)
    }
  }, [t, workspaceSession])
  const projectSkillStatesRef = useRef(projectSkillStates)
  const shellRef = useRef<HTMLDivElement>(null)
  const appBodyRef = useRef<HTMLDivElement>(null)
  const appSidebarRef = useRef<HTMLElement>(null)
  const sidebarSplitterRef = useRef<HTMLDivElement>(null)
  const sidebarResizeActive = useRef(false)

  // --- Workspace mutation helpers (centralized `setChatWorkspace`) / 工作区变更辅助（统一走 setChatWorkspace）---

  const updateChatWorkspace = useCallback((update: (prev: WorkspaceMetadataState) => WorkspaceMetadataState) => {
    setChatWorkspace((prev) => (prev ? update(prev) : prev))
  }, [])

  /** 主进程权威快照进入壳层的唯一入口：对话内容落进 store，React state 只留元数据。 */
  const adoptAuthoritativeSnapshot = useCallback((workspace: ChatWorkspaceState) => {
    setChatWorkspace(adoptWorkspaceChatStates(workspace))
  }, [])

  useEffect(() => {
    return window.desktop?.onRuntimeDevelopmentEvent?.((event) => {
      if (event.type !== 'snapshot') return
      setRuntimeDevelopmentStates((current) => applyRuntimeDevelopmentSnapshot(current, event.snapshot))
    })
  }, [])

  // 信任校验等失败可能发生在 Main 分配新 generation 之前。让错误就地可见，
  // 同时保留仍能查看的旧页面，不用一份 generation=0 的快照覆盖新运行。
  const reportWorkbenchFailure = useCallback((id: string, reason: unknown, code?: string) => {
    const message = reason instanceof Error ? reason.message : String(reason ?? '')
    const missing = code === 'path-missing' || message.includes('local-app-path-missing')
    const trust = code === 'trust-required' || message.includes('local-app-trust-required')
    const errorCode = missing ? 'path-missing' : trust ? 'trust-required' : code ?? 'start-failed'
    console.warn('[workbench/open] failed', { code: errorCode })
    setRuntimeStates(current => {
      const previous = current[id]
      const retained = !missing && !trust && runtimePreviewReady(previous)
      const failure: RuntimeSnapshot = {
        runtimeDefinitionId: id, runtimeId: previous?.runtimeId ?? 'none', generation: previous?.generation ?? 0,
        status: missing ? 'path_missing' : 'failed', restartAttempt: 0, logs: previous?.logs,
        ...(retained ? { ...previous, buildStatus: 'build_failed' as const } : {}),
        updatedAt: Date.now(), phase: 'inspect', errorCode, detail: message,
      }
      return { ...current, [id]: failure }
    })
  }, [])

  const [editFailure, setEditFailure] = useState<{ message: string; retry?: () => void }>()
  const [editorNotice, setEditorNotice] = useState<EditorReturnResult>()
  const returnRequest = useRef(0)
  const resumeEditor = useCallback(async (target?: RuntimeDevelopmentTarget) => {
    const request = ++returnRequest.current
    setEditorNotice(undefined)
    const result = await window.desktop?.returnToEditor?.(target).catch(() => ({ status: 'unavailable' as const, name: '' }))
    if (request === returnRequest.current && result && result.status !== 'none' && result.status !== 'focused') setEditorNotice(result)
  }, [])
  const editRequests = useRef(new Set<string>())
  const runRuntimeDevelopmentAction = useCallback(async (
    target: RuntimeDevelopmentTarget,
    snapshot?: RuntimeDevelopmentSnapshot,
    repair?: import('../workbench-repair').RepairKind,
  ): Promise<void> => {
    if (!runtimeDevelopmentEnabled) return
    if (!repair && snapshot && !snapshot.canEnd && (snapshot.activeRunCount || snapshot.waitingPromptCount)) {
      return resumeEditor(target)
    }
    const end = !repair && snapshot?.canEnd
    const key = JSON.stringify([target, end ? 'end' : repair ?? 'open'])
    if (editRequests.current.has(key)) return
    editRequests.current.add(key)
    setRuntimeDevelopmentConflict(null)
    setEditFailure(undefined)
    const fail = (message: string) => setEditFailure({ message, retry: () => void runRuntimeDevelopmentAction(target, snapshot, repair) })
    try {
      const result = await (end
        ? window.desktop?.endRuntimeDevelopment?.(target)
        : repair ? window.desktop?.openRuntimeDevelopment?.(target, repair) : window.desktop?.openRuntimeDevelopment?.(target))
      if (!result) return fail(t('runtime.developmentLiveUnavailable'))
      if (result.ok) return
      if (result.error.code === 'runtime-development-conflict' && 'conflictToken' in result.error) {
        setRuntimeDevelopmentConflict({ token: result.error.conflictToken, runtimeName: result.error.conflictingRuntimeName, ownerKind: result.error.conflictingOwnerKind })
        return
      }
      if (target.kind === 'workspace-runtime' && (result.error.code === 'runtime-root-missing' || result.error.code === 'runtime-trust-required')) {
        const tab = chatWorkspaceRef.current?.workspaceTabs.find(item => item.id === target.workspaceTabId)
        if (tab) return reportWorkbenchFailure(tab.runtimeDefinitionId, '', result.error.code === 'runtime-root-missing' ? 'path-missing' : 'trust-required')
      }
      fail(t(runtimeDevelopmentErrorMessageKey(result.error.code)))
    } catch {
      fail(t('runtime.developmentLiveUnavailable'))
    } finally {
      editRequests.current.delete(key)
    }
  }, [reportWorkbenchFailure, resumeEditor, runtimeDevelopmentEnabled, t])

  const focusRuntimeDevelopmentConflict = useCallback(async () => {
    const conflict = runtimeDevelopmentConflict
    if (!conflict) return
    const result = await window.desktop?.focusRuntimeDevelopmentConflict?.(conflict.token).catch(() => undefined)
    setRuntimeDevelopmentConflict(null)
    if (!result?.ok) setEditFailure({ message: result ? t(runtimeDevelopmentErrorMessageKey(result.error.code)) : t('runtime.developmentStale') })
  }, [runtimeDevelopmentConflict, t])

  // --- Main-owned workspace commands (`FIX-WS-01`) / 主进程权威工作区命令 ---

  const tRef = useRef(t)
  tRef.current = t
  const threadRunStatesRef = useRef(threadRunStates)
  threadRunStatesRef.current = threadRunStates
  const chatWorkspaceRef = useRef<WorkspaceMetadataState | null>(null)
  chatWorkspaceRef.current = chatWorkspace
  if (!workspaceCommandClientRef.current) {
    workspaceCommandClientRef.current = new WorkspaceCommandClient({
      invoke: (command, expectedRevision) => {
        const apply = window.desktop?.applyWorkspaceCommand
        if (!apply) return Promise.resolve({ ok: false as const, code: 'workspace-unavailable' as const, message: '桌面接口不可用' })
        return apply(command, expectedRevision)
      },
      refresh: () => Promise.resolve(window.desktop?.getChatWorkspace?.() ?? null).then((state) => state ?? null),
      getWorkspace: () => chatWorkspaceRef.current,
      adopt: (workspace, options) => {
        // store.reset 会唤醒订阅者，必须留在 setState updater 之外（updater 必须是纯函数）。
        const current = chatWorkspaceRef.current
        const next = adoptWorkspaceChatStates(
          current ? adoptAuthoritativeWorkspace(current, workspace, options) : workspace,
        )
        chatWorkspaceRef.current = next
        setChatWorkspace(next)
      },
      onError: (message) => setWorkspaceSaveError(message),
    })
  }
  const workspaceCommandClient = workspaceCommandClientRef.current
  if (!threadIntentClientRef.current) {
    threadIntentClientRef.current = new ProjectChatThreadIntentClient({
      api: () => window.projectChat,
      getSnapshot: (projectId) => projectChatSnapshotControllerRef.current.snapshot(projectId),
      refreshSnapshot: (projectId) => refreshProjectChatSnapshotRef.current(projectId),
      onError: (message) => setHeaderStatus(message),
      onBusy: () => setHeaderStatus(tRef.current('sidebar.archiveBusyThread')),
    })
  }
  const threadIntentClient = threadIntentClientRef.current
  useEffect(() => () => {
    void workspaceCommandClient.flushPreferences()
    workspaceCommandClient.dispose()
  }, [workspaceCommandClient])

  const updateShowWorkbenchInSidebar = useCallback((enabled: boolean) => {
    setShowWorkbenchInSidebar(enabled)
    writeStoredBoolean(SIDEBAR_WORKBENCH_STORAGE_KEY, enabled)
  }, [])

  const updateShowProjectSkillsInSidebar = useCallback((enabled: boolean) => {
    setShowProjectSkillsInSidebar(enabled)
    writeStoredBoolean(SIDEBAR_PROJECT_SKILLS_STORAGE_KEY, enabled)
  }, [])

  const updateThreadRunState = useCallback((threadId: string, state: ThreadRunState | null) => {
    // Revision 1：delta 不再推进 `updatedAt`，否则侧栏会按 delta 频率重排。
    // 运行结束是这条线程真正的「最近活动」时刻，在这里补一次即可保持排序语义。
    if (!state && projectChatReadinessRef.current === 'legacy') {
      updateChatWorkspace((prev) => touchWorkspaceThread(prev, threadId, Date.now()))
    }
    setThreadRunStates((prev) => {
      const current = prev[threadId]
      if (!state) {
        if (!current) return prev
        const next = { ...prev }
        delete next[threadId]
        return next
      }
      if (
        current?.requestId === state.requestId &&
        current.status === state.status &&
        current.updatedAt === state.updatedAt
      ) {
        return prev
      }
      return { ...prev, [threadId]: state }
    })
  }, [updateChatWorkspace])

  const updateThreadCompletionState = useCallback((threadId: string, completedAt: number | null) => {
    setThreadCompletionStates((prev) => {
      if (completedAt === null) {
        if (!prev[threadId]) return prev
        const next = { ...prev }
        delete next[threadId]
        return next
      }
      if (prev[threadId]?.completedAt === completedAt) return prev
      return { ...prev, [threadId]: { completedAt } }
    })
  }, [])

  // --- Desktop bridge: mirror `locale` into desktop prefs + tray strings / 桌面桥：将 locale 写入桌面偏好与托盘文案 ---

  useEffect(() => {
    if (!window.desktop?.setDesktopPreferences) return
    void window.desktop.setDesktopPreferences({ locale })
    void window.desktop.syncTrayLocale?.(locale)
  }, [locale])

  useEffect(() => {
    if (!window.desktop?.getDesktopPreferences) return
    let cancelled = false
    void window.desktop.getDesktopPreferences().then((prefs) => {
      if (!cancelled) applyEyeComfortPreference(prefs)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    initialModelTouchedRef.current = initialModelTouched
  }, [initialModelTouched])

  // --- Derived handles: active project/thread powering chat chrome / 派生句柄：驱动聊天框架的当前项目与线程 ---

  const activeWorkspace = chatWorkspace ? workspaceSession.active(chatWorkspace) : {}
  const activeProject = activeWorkspace.project
  // Global new-chat shortcuts return to the user's last real project after a private chat.
  const lastProjectId = useRef<string | undefined>(undefined)
  if (activeProject && !isBotHome(activeProject.id)) lastProjectId.current = activeProject.id
  const regularProject = useCallback((id: string | undefined) => {
    if (id && !isBotHome(id)) return id
    const rows = chatWorkspaceRef.current?.projects.filter(p => !isBotHome(p.id))
    return rows?.find(p => p.id === lastProjectId.current)?.id ?? rows?.[0]?.id
  }, [])
  const loadedDefault = projectDefault?.id === activeProject?.id && projectDefault?.path === activeProject?.path ? projectDefault : undefined
  const projectDefaultModelPick = loadedDefault?.pick
  const projectDefaultStatus = !activeProject || isBotHome(activeProject.id) || !window.desktop?.getAgentModeSettings
    ? undefined : !loadedDefault ? 'loading' : loadedDefault.failed ? 'error' : undefined
  const activeThread = activeWorkspace.thread
  const activeWorkspaceTab = activeWorkspace.workspaceTab
  const activeRuntimeDefinition = activeWorkspace.runtimeDefinition
  useEffect(() => { ++returnRequest.current; setEditorNotice(undefined) }, [activeProject?.id, activeWorkspaceTab?.id])
  const visibleWorkbenchId = activeViewId === 'home' && !recent ? activeWorkspaceTab?.id : undefined
  useEffect(() => { setEditFailure(undefined) }, [visibleWorkbenchId, activeProject?.id])
  useEffect(() => {
    setWorkbenchNotices(previous => nextWorkbenchNotices(previous, chatWorkspace?.workspaceTabs ?? [], runtimeStates, visibleWorkbenchId))
  }, [chatWorkspace?.workspaceTabs, runtimeStates, visibleWorkbenchId])

  const activeWorkspaceRuntimeDevelopment = activeRuntimeDefinition
    ? runtimeDevelopmentStates[workspaceRuntimeScopeId(activeRuntimeDefinition.id)]
    : undefined
  const activeProjectRuntimeDevelopment = activeProject && !isBotHome(activeProject.id)
    ? runtimeDevelopmentStates[projectRuntimeScopeId(activeProject.id)]
    : undefined
  const runtimeDetailsTab = chatWorkspace?.workspaceTabs.find((item) => item.id === runtimeDetailsTabId)
  const runtimeDetailsDefinition = runtimeDetailsTab
    ? chatWorkspace?.runtimeDefinitions.find((item) => item.id === runtimeDetailsTab.runtimeDefinitionId)
    : undefined
  const runtimeDetailsDevelopment = runtimeDetailsDefinition
    ? runtimeDevelopmentStates[workspaceRuntimeScopeId(runtimeDetailsDefinition.id)] : undefined
  const projectHomeModelPick = activeProject
    ? projectHomeDraftModelPicks[activeProject.id] ?? projectDefaultModelPick
    : undefined
  const wxThreadPick = useThreadChatSelector(activeThread?.id, state => state.modelPick, sameModelPick)
  const wxPick = wxThreadPick ?? projectHomeModelPick
  useEffect(() => {
    if (activeProject && !activeThread?.bot && !isBotHome(activeProject.id)) void window.weixin?.invoke({ type: 'model', pick: wxPick }).catch(() => {})
  }, [activeProject?.id, activeThread?.bot, wxPick, activeViewId, settingsCategory])
  // A linked app never starts the legacy Runtime, even if an old preview preference remains.
  const projectHomeViewMode = activeProject && !activeProject.space?.home?.enabled
    ? chatWorkspace?.projectHomeViewModes[activeProject.id] ?? 'overview'
    : 'overview'
  const projectRuntimeMountId = useMemo(
    () => activeProject ? createId('project-mount') : '',
    [activeProject?.id, activeProject?.path],
  )

  const acceptProjectChatSnapshot = useCallback((snapshot: ProjectChatSnapshot) => {
    projectChatSnapshotControllerRef.current.adopt(snapshot)
    projectChatSnapshotStore.set(snapshot.projectId, snapshot)
    // 运行中只有时间戳在动，壳层不需要重渲染；终止快照里 run 不再活跃，精确时间戳照常落地。
    const hasActiveRun = snapshot.runs.some(
      (run) => run.phase !== 'succeeded' && run.phase !== 'failed' && run.phase !== 'cancelled',
    )
    // store 写入会唤醒订阅者，必须留在 setState updater 之外。
    const current = chatWorkspaceRef.current
    if (current) {
      const next = applyProjectChatSnapshot(current, snapshot, {
        store: workspaceThreadSink(threadChatStore),
        deferTimestampOnlyUpdates: hasActiveRun,
      })
      if (next !== current) {
        chatWorkspaceRef.current = next
        setChatWorkspace(next)
      }
    }
    setThreadRunStates((currentRunStates) => {
      const next: Record<string, ThreadRunState> = { ...currentRunStates }
      for (const thread of snapshot.threads) delete next[thread.id]
      for (const run of snapshot.runs) {
        if (run.phase === 'succeeded' || run.phase === 'failed' || run.phase === 'cancelled') continue
        next[run.threadId] = {
          requestId: run.requestId,
          status: run.phase === 'waiting_answer' ? 'asking' : run.phase === 'waiting_permission' ? 'waiting' : 'running',
          startedAt: run.startedAt,
          updatedAt: run.finishedAt ?? run.startedAt,
        }
      }
      return sameThreadRunStates(currentRunStates, next) ? currentRunStates : next
    })
    for (const run of snapshot.runs) {
      const status = run.phase === 'waiting_permission'
        ? 'waiting'
        : run.phase === 'waiting_answer'
          ? 'asking'
          : run.phase === 'submitting' || run.phase === 'running'
            ? 'running'
            : run.phase
      agentCommandChannel.reportThreadStatus(run.threadId, status, run.error?.code)
    }
  }, [projectChatSnapshotStore])

  const refreshProjectChatSnapshot = useCallback(async (projectId: string): Promise<ProjectChatSnapshot | null> => {
    const api = window.projectChat
    if (!api) {
      setProjectChatReadiness('legacy')
      return null
    }
    try {
      const result = await api.getSnapshot(projectId)
      // A reachable channel proves the production composition is installed,
      // even when this particular project is rejected.
      setProjectChatReadiness('enabled')
      if (!result.ok) return null
      acceptProjectChatSnapshot(result.value)
      if (!projectChatPermissionInitializedRef.current) {
        projectChatPermissionInitializedRef.current = true
        const legacy = readLegacyProjectChatPermissionMode()
        const initialized = await api.initializePermissionMode(legacy)
        if (initialized.ok) window.localStorage.removeItem('codex-ui-template:claude-permission-mode')
      }
      return result.value
    } catch {
      // The channel is not registered: this build really is Revision 1.
      setProjectChatReadiness('legacy')
      return null
    }
  }, [acceptProjectChatSnapshot])

  refreshProjectChatSnapshotRef.current = refreshProjectChatSnapshot

  useEffect(() => {
    if (!window.projectChat) setProjectChatReadiness('legacy')
  }, [])

  useEffect(() => {
    if (!activeProject?.id) return
    void refreshProjectChatSnapshot(activeProject.id)
  }, [activeProject?.id, refreshProjectChatSnapshot])

  // 工作台可以先于第一个普通项目添加。用不需要项目身份的只读通道确认新版 Chat 可用。
  useEffect(() => {
    const api = window.projectChat
    if (!api || activeProject || (!activeWorkspaceTab && !projectSettings) || projectChatReadiness !== 'probing') return
    let cancelled = false
    void api.getModelCatalog().then(
      () => { if (!cancelled) setProjectChatReadiness('enabled') },
      () => { if (!cancelled) setProjectChatReadiness('legacy') },
    )
    return () => { cancelled = true }
  }, [activeProject?.id, activeWorkspaceTab?.id, projectChatReadiness, projectSettings])

  useEffect(() => {
    const api = window.projectChat
    if (!api) return
    return api.onEvent((event) => {
      if (event.type === 'agentos-pairing') { setPendingPairing(event.pairing); return }
      if (event.type === 'open-project-preview') {
        if (!chatWorkspaceRef.current?.projects.find(item => item.id === event.projectId)?.space?.home?.enabled) {
          applyProjectHomeViewMode(event.projectId, 'runtime')
        }
        selectProject(event.projectId)
        return
      }
      if (event.type === 'open-project-path-recovery') { selectProject(event.projectId); return }
      if (event.type === 'select-thread') return
      const outcome = projectChatSnapshotControllerRef.current.accept(event)
      if (outcome === 'accepted') acceptProjectChatSnapshot(event.snapshot)
      else if (outcome === 'gap') void refreshProjectChatSnapshot(event.projectId)
    })
  }, [acceptProjectChatSnapshot, refreshProjectChatSnapshot])

  useEffect(() => {
    const project = activeProject
    const request = ++projectRuntimeRequestRef.current
    // Runtime inspection can touch the filesystem and workspace store. Only
    // pay that cost when the Runtime tab is actually visible.
    if (!project || activeThread?.id || projectHomeViewMode !== 'runtime' || !projectRuntimeMountId || !window.desktop?.ensureProjectRuntime) {
      setProjectRuntimeState({ runtime: null, status: 'not_initialized', runtimeRoot: project ? `${project.path}/.agentos` : '', trustRequired: false, mountId: projectRuntimeMountId, logsOpen: false })
      return
    }
    let cancelled = false
    void window.desktop.ensureProjectRuntime(project.id, projectRuntimeMountId).then((result) => {
      if (!result.ok) {
        if (!cancelled && request === projectRuntimeRequestRef.current) setWorkspaceSaveError(result.message)
        return
      }
      const stale = cancelled || request !== projectRuntimeRequestRef.current || result.projectId !== project.id || result.mountId !== projectRuntimeMountId
      if (stale) {
        if (result.definition) {
          void window.desktop?.releaseRuntime?.(result.definition.id, `project-home:${result.projectId}:${result.mountId}`)
        }
        return
      }
      setProjectRuntimeState((current) => ({ ...current, definition: result.definition, runtime: result.runtime, status: result.status, runtimeRoot: result.runtimeRoot, misplacedRuntime: result.misplacedRuntime, trustRequired: result.status === 'trust_required', mountId: result.mountId }))
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [activeProject?.id, activeThread?.id, projectHomeViewMode, projectRuntimeMountId, projectRuntimeRefreshNonce])

  useEffect(() => {
    const project = activeProject
    if (!project || activeThread?.id || projectHomeViewMode !== 'runtime') return
    return projectContent.subscribe(project.path, (event) => {
      const relativePath = event.relativePath?.replaceAll('\\', '/') ?? ''
      if (!relativePath || relativePath === '.agentos' || relativePath.startsWith('.agentos/')) {
        setProjectRuntimeRefreshNonce((value) => value + 1)
      }
    })
  }, [activeProject?.id, activeProject?.path, activeThread?.id, projectHomeViewMode])

  useEffect(() => {
    const definition = projectRuntimeState.definition
    if (!definition) return
    const runtime = runtimeStates[definition.id]
    if (!runtime || runtime === projectRuntimeState.runtime) return
    setProjectRuntimeState((current) => current.runtime === runtime ? current : { ...current, runtime })
  }, [runtimeStates, projectRuntimeState.definition?.id, projectRuntimeState.runtime])

  const applyProjectHomeViewMode = useCallback((projectId: string, mode: 'overview' | 'runtime') => {
    updateChatWorkspace((prev) => prev.projects.some((project) => project.id === projectId)
      ? { ...prev, projectHomeViewModes: { ...prev.projectHomeViewModes, [projectId]: mode } }
      : prev)
    workspaceCommandClient.queuePreferences({ projectHomeViewModes: { [projectId]: mode } })
  }, [updateChatWorkspace, workspaceCommandClient])

  const setProjectHomeViewMode = useCallback((mode: 'overview' | 'runtime') => {
    if (!activeProject) return
    applyProjectHomeViewMode(activeProject.id, mode)
  }, [activeProject, applyProjectHomeViewMode])

  const ensureTrustedProjectRuntime = useCallback(async (): Promise<RuntimeDefinition | null> => {
    const project = activeProject
    const mountId = projectRuntimeMountId
    if (!project || !mountId || !window.desktop?.trustProjectRuntime) return null
    const request = ++projectRuntimeRequestRef.current
    let result
    try {
      result = await window.desktop.trustProjectRuntime(project.id, mountId)
    } catch (error) {
      setWorkspaceSaveError(error instanceof Error ? error.message : t('runtime.workspaceSaveFailed'))
      return null
    }
    const stale = request !== projectRuntimeRequestRef.current || !result.ok || result.projectId !== project.id || result.mountId !== mountId
    if (!result.ok) {
      if (!stale) setWorkspaceSaveError(result.message)
      return null
    }
    if (stale) {
      if (result.definition) void window.desktop?.releaseRuntime?.(result.definition.id, `project-home:${result.projectId}:${result.mountId}`)
      return null
    }
    if (!result.definition) return null
    try {
      const authoritative = await window.desktop?.getChatWorkspace?.()
      if (request !== projectRuntimeRequestRef.current || !authoritative) {
        void window.desktop?.releaseRuntime?.(result.definition.id, `project-home:${result.projectId}:${result.mountId}`)
        return null
      }
      // Trusting a project Runtime must not move the user: adopt Main's facts
      // but keep the renderer's selection, or the project home would flip to
      // whichever Workspace Tab Main still records as active.
      let adopted = authoritative
      flushSync(() => setChatWorkspace((current) => {
        adopted = current ? adoptAuthoritativeWorkspace(current, authoritative, { preserveSelection: true }) : authoritative
        return adopted
      }))
      persistChatWorkspaceStateToLocalStorage(adopted)
    } catch (error) {
      setWorkspaceSaveError(error instanceof Error ? error.message : t('runtime.workspaceSaveFailed'))
      return null
    }
    setProjectRuntimeState((current) => ({ ...current, definition: result.definition, runtime: result.runtime, status: result.status, runtimeRoot: result.runtimeRoot, misplacedRuntime: result.misplacedRuntime, trustRequired: false, mountId }))
    return result.definition
  }, [activeProject, projectRuntimeMountId, setChatWorkspace, t])

  const startProjectRuntime = useCallback(async () => {
    const project = activeProject
    if (!project) return
    let request = projectRuntimeRequestRef.current
    const mountId = projectRuntimeState.mountId
    if (!mountId || mountId !== projectRuntimeMountId) return
    let definition = projectRuntimeState.definition
    if (projectRuntimeState.trustRequired || !definition) {
      const trustedDefinition = await ensureTrustedProjectRuntime()
      request = projectRuntimeRequestRef.current
      if (!trustedDefinition) return
      definition = trustedDefinition
    }
    const consumerId = `project-home:${project.id}:${mountId}`
    try {
      const runtime = await window.desktop?.startRuntime?.(definition.id, 'user', consumerId)
      const stale = request !== projectRuntimeRequestRef.current || mountId !== projectRuntimeMountId || activeProject?.id !== project.id
      if (stale) {
        await window.desktop?.releaseRuntime?.(definition.id, consumerId)
        return
      }
      if (runtime) setProjectRuntimeState((current) => ({ ...current, definition, runtime, trustRequired: false }))
    } catch (error) {
      if (request !== projectRuntimeRequestRef.current || mountId !== projectRuntimeMountId || activeProject?.id !== project.id) {
        await window.desktop?.releaseRuntime?.(definition.id, consumerId)
        return
      }
      const conflict = parseRuntimeRootConflict(error)
      if (conflict) setRuntimeDevelopmentConflict(conflict)
      else setWorkspaceSaveError(error instanceof Error ? error.message : t('runtime.runtimeFailed'))
    }
  }, [activeProject, ensureTrustedProjectRuntime, projectRuntimeMountId, projectRuntimeState, t])

  useEffect(() => {
    const project = activeProject
    const definition = projectRuntimeState.definition
    const mountId = projectRuntimeState.mountId
    if (!project || activeThread?.id || projectHomeViewMode !== 'runtime' || !definition || projectRuntimeState.trustRequired || !mountId || mountId !== projectRuntimeMountId || !window.desktop?.startRuntime) return
    const request = projectRuntimeRequestRef.current
    let cancelled = false
    const consumerId = `project-home:${project.id}:${mountId}`
    void window.desktop.startRuntime(definition.id, 'restore', consumerId).then((runtime) => {
      const stale = cancelled || request !== projectRuntimeRequestRef.current || mountId !== projectRuntimeMountId || activeProject?.id !== project.id
      if (stale) {
        void window.desktop?.releaseRuntime?.(definition.id, consumerId)
        return
      }
      setProjectRuntimeState((current) => ({ ...current, runtime }))
    }).catch((error: unknown) => {
      if (cancelled || request !== projectRuntimeRequestRef.current || mountId !== projectRuntimeMountId || activeProject?.id !== project.id) {
        void window.desktop?.releaseRuntime?.(definition.id, consumerId)
        return
      }
      const conflict = parseRuntimeRootConflict(error)
      if (conflict) setRuntimeDevelopmentConflict(conflict)
    })
    return () => {
      cancelled = true
      void window.desktop?.releaseRuntime?.(definition.id, consumerId)
    }
  }, [activeProject?.id, activeThread?.id, projectHomeViewMode, projectRuntimeMountId, projectRuntimeState.definition?.id, projectRuntimeState.mountId, projectRuntimeState.trustRequired])

  const projectRuntimePreviewId = projectRuntimeState.runtime ? `preview-project-home:${activeProject?.id ?? ''}:${projectRuntimeState.mountId}-${projectRuntimeState.runtime.generation}` : ''
  const projectRuntimeContext = useMemo<ProjectHomeRuntimeContext | null>(() => {
    if (!activeProject) return null
    return {
      project: activeProject,
      mountId: projectRuntimeState.mountId,
      definition: projectRuntimeState.definition,
      runtime: projectRuntimeState.runtime,
      status: projectRuntimeState.status,
      // Overview skips runtime inspection. Use this project's existing registration for the tab label only.
      hasExistingInterface: chatWorkspace?.runtimeDefinitions.some(def => def.owner.kind === 'project' && def.owner.projectId === activeProject.id),
      runtimeRoot: projectRuntimeState.runtimeRoot,
      misplacedRuntime: projectRuntimeState.misplacedRuntime,
      runtimeDevelopment: activeProjectRuntimeDevelopment,
      trustRequired: projectRuntimeState.trustRequired,
      logsOpen: projectRuntimeState.logsOpen,
      viewMode: projectHomeViewMode,
      onViewModeChange: setProjectHomeViewMode,
      onStart: () => { void startProjectRuntime() },
      // 创建错误只由当前项目页展示。离开后卸载本次操作，迟到的失败不会进入全局提示。
      onCreate: runtimeDevelopmentEnabled && activeViewId === 'home' && !recent && !activeThread && !activeWorkspaceTab &&
        projectRuntimeState.mountId === projectRuntimeMountId ? async () => {
          const request = projectRuntimeRequestRef.current
          try {
            return await window.desktop?.openRuntimeDevelopment?.({ kind: 'project-runtime', projectId: activeProject.id, mountId: projectRuntimeState.mountId })
          } finally {
            if (request === projectRuntimeRequestRef.current) setProjectRuntimeRefreshNonce(value => value + 1)
          }
        } : undefined,
      onViewTask: threadId => {
        if (chatWorkspaceRef.current?.threads.some(thread => thread.projectId === activeProject.id && thread.id === threadId)) selectThread(threadId)
        else void window.projectChat?.openProjectWindow(activeProject.id)
      },
      onRefresh: () => {
        const reload = () => { if (projectRuntimePreviewId) void window.desktop?.reloadRuntimePreview?.(projectRuntimePreviewId) }
        const update = projectRuntimeState.definition ? window.desktop?.updateRuntime?.(projectRuntimeState.definition.id) : undefined
        if (!update) { reload(); return }
        // Same order as the workbench ↻: a rebuild brings its own Preview.
        void update.then((runtime) => {
          if (runtime) setProjectRuntimeState((current) => ({ ...current, runtime }))
          if (!runtime || runtime.generation === projectRuntimeState.runtime?.generation) reload()
        }).catch(reload)
      },
      onToggleLogs: () => setProjectRuntimeState((current) => ({ ...current, logsOpen: !current.logsOpen })),
      onRestart: () => { if (projectRuntimeState.definition) void window.desktop?.restartRuntime?.(projectRuntimeState.definition.id).then((runtime) => setProjectRuntimeState((current) => ({ ...current, runtime }))) },
      onStop: () => { if (projectRuntimeState.definition) void window.desktop?.stopRuntime?.(projectRuntimeState.definition.id, 'user').then((runtime) => setProjectRuntimeState((current) => ({ ...current, runtime }))) },
      onBuild: () => {
        if (!projectRuntimeState.definition) return
        void window.desktop?.buildRuntime?.(projectRuntimeState.definition.id).then((result) => {
          if (result.ok) { setProjectRuntimeState((current) => ({ ...current, runtime: result.runtime })); return }
          if (result.runtime) setProjectRuntimeState((current) => ({ ...current, runtime: result.runtime! }))
          if (result.conflict) {
            setRuntimeDevelopmentConflict({
              token: result.conflict.conflictToken,
              runtimeName: result.conflict.conflictingRuntimeName,
              ownerKind: result.conflict.conflictingOwnerKind,
            })
          }
        })
      },
      onCancelBuild: () => {
        const definition = projectRuntimeState.definition
        const buildId = projectRuntimeState.runtime?.buildId
        const request = definition ? window.desktop?.cancelRuntimeBuild?.(definition.id, buildId) : undefined
        void request?.then((runtime) => { if (runtime) setProjectRuntimeState((current) => ({ ...current, runtime })) })
      },
      onDevelopmentAction: runtimeDevelopmentEnabled ? () => { void runRuntimeDevelopmentAction({ kind: 'project-runtime', projectId: activeProject.id, mountId: projectRuntimeState.mountId }, activeProjectRuntimeDevelopment) } : undefined,
      serveOverride: projectRuntimeState.definition?.serveOverride,
      onServeOverrideChange: projectRuntimeState.definition && window.desktop?.setRuntimeServeOverride
        ? (next) => {
            const definitionId = projectRuntimeState.definition?.id
            if (!definitionId) return
            void window.desktop?.setRuntimeServeOverride?.(definitionId, next)
              .then((runtime) => {
                setProjectRuntimeState((current) => (runtime ? { ...current, runtime } : current))
                setProjectRuntimeRefreshNonce((value) => value + 1)
              })
              .catch((error: unknown) => {
                const conflict = parseRuntimeRootConflict(error)
                if (conflict) setRuntimeDevelopmentConflict(conflict)
                else setWorkspaceSaveError(error instanceof Error ? error.message : t('runtime.workspaceSaveFailed'))
              })
          }
        : undefined,
    }
  }, [activeProject, activeProjectRuntimeDevelopment, chatWorkspace?.runtimeDefinitions, activeThread, activeViewId, activeWorkspaceTab, recent, projectHomeViewMode, projectRuntimeMountId, projectRuntimePreviewId, projectRuntimeState, runRuntimeDevelopmentAction, runtimeDevelopmentEnabled, setProjectHomeViewMode, startProjectRuntime])

  useEffect(() => {
    configureProjectHomeRuntime(projectRuntimeContext)
    return () => configureProjectHomeRuntime(null)
  }, [projectRuntimeContext])

  const setActiveLocalAppPreviewVisible = useCallback(async (visible: boolean) => {
    const request = ++localAppVisibilitySeqRef.current
    const tab = activeWorkspaceTab
    const definition = activeRuntimeDefinition
    const runtime = definition ? runtimeStates[definition.id] : undefined
    if (!tab || !definition || !runtime) return true
    if (visible && (runtime.previewStatus === 'failed' || runtime.previewStatus === 'degraded' ||
        document.querySelector('.local-app-dialog-backdrop, .runtime-details-backdrop, .agentos-pairing-backdrop, .project-settings-dialog'))) return false
    const previewId = `preview-${tab.id}-${runtime.generation}`
    let applied: boolean | undefined
    try {
      applied = await window.desktop?.setRuntimePreviewVisible?.(previewId, visible)
    } catch {
      applied = false
    }
    if (localAppVisibilitySeqRef.current !== request) return false
    if (applied === false && !visible) {
      // A native view may have gone away while a chooser was opening. Close
      // only that Preview session as a fallback; the Runtime consumer remains.
      try { await window.desktop?.closeRuntimePreview?.(previewId) } catch { /* preview already gone */ }
    }
    return applied !== false
  }, [activeRuntimeDefinition, activeWorkspaceTab, runtimeStates])

  useEffect(() => {
    if (activeViewId !== 'home') void setActiveLocalAppPreviewVisible(false)
  }, [activeViewId, setActiveLocalAppPreviewVisible])

  useEffect(() => {
    if (!pendingPairing && !projectSettings) return
    window.dispatchEvent(new CustomEvent(RUNTIME_PREVIEW_MODAL_EVENT, { detail: { active: true } }))
    // Native WebContentsViews paint above DOM modals and otherwise intercept their clicks.
    void setActiveLocalAppPreviewVisible(false)
    if (projectRuntimePreviewId) void window.desktop?.setRuntimePreviewVisible?.(projectRuntimePreviewId, false)
    return () => {
      window.dispatchEvent(new CustomEvent(RUNTIME_PREVIEW_MODAL_EVENT, { detail: { active: false } }))
      if (activeViewId === 'home') void setActiveLocalAppPreviewVisible(true)
      if (projectRuntimePreviewId) void window.desktop?.setRuntimePreviewVisible?.(projectRuntimePreviewId, true)
    }
  }, [pendingPairing, projectSettings, activeViewId, projectRuntimePreviewId, setActiveLocalAppPreviewVisible])


  useEffect(() => {
    const open = Boolean(localAppInspect || localAppChooserOpen || runtimeDetailsTab)
    const wasOpen = localAppDialogOpenRef.current
    localAppDialogOpenRef.current = open
    if (open !== wasOpen) window.dispatchEvent(new CustomEvent(RUNTIME_PREVIEW_MODAL_EVENT, { detail: { active: open } }))
    if (wasOpen && !open) {
      void setActiveLocalAppPreviewVisible(true)
      requestAnimationFrame(() => {
        const focusTabId = localAppFocusTabIdRef.current
        localAppFocusTabIdRef.current = null
        const tab = focusTabId
          ? [...document.querySelectorAll<HTMLElement>('[data-runtime-tab-id]')]
              .find((element) => element.dataset.runtimeTabId === focusTabId)
          : null
        ;(tab ?? (localAppEntryRef.current?.isConnected ? localAppEntryRef.current : null) ?? document.querySelector<HTMLElement>('[data-testid="runtime-new-tab"]'))?.focus()
      })
    }
  }, [localAppChooserOpen, localAppInspect, runtimeDetailsTab, setActiveLocalAppPreviewVisible])

  const loadProjectDefaultModelPick = useCallback(async (project = activeProject) => {
    const request = ++defaultLoad.current
    if (!project || isBotHome(project.id)) {setProjectDefault(undefined); return}
    const result = await window.desktop?.getAgentModeSettings?.(project.path).catch(() => undefined)
    if (request !== defaultLoad.current) return
    if (!result?.ok) {
      setProjectDefault({ id: project.id, path: project.path, failed: true })
      return
    }
    // 目录变化不能抹掉已选账号。让输入框显示失效状态并等待显式改选。
    const pick = result.settings.projectModelPick
    setProjectDefault(prev => prev?.id === project.id && prev.path === project.path && !prev.failed && sameModelPick(prev.pick,pick)
      ? prev : { id: project.id, path: project.path, pick })
  }, [activeProject])

  useEffect(() => {
    void loadProjectDefaultModelPick()
  }, [loadProjectDefaultModelPick])

  useEffect(() => {
    const onSettingsChanged = () => {
      void loadProjectDefaultModelPick()
    }
    const onProjectSettingsChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ projectPath?: string; projectModelPickChanged?: boolean }>).detail
      const projectPath = detail?.projectPath
      if (!projectPath || !activeProject || sameProjectPath(projectPath, activeProject.path)) {
        if (detail?.projectModelPickChanged && activeProject) {
          setProjectHomeDraftModelPicks((prev) => {
            if (!prev[activeProject.id]) return prev
            const next = { ...prev }
            delete next[activeProject.id]
            return next
          })
        }
        void loadProjectDefaultModelPick()
      }
    }
    window.addEventListener(CLAUDE_AGENT_SETTINGS_CHANGED_EVENT, onSettingsChanged)
    window.addEventListener(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, onSettingsChanged)
    window.addEventListener('agentos:project-agent-settings-changed', onProjectSettingsChanged)
    return () => {
      window.removeEventListener(CLAUDE_AGENT_SETTINGS_CHANGED_EVENT, onSettingsChanged)
      window.removeEventListener(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, onSettingsChanged)
      window.removeEventListener('agentos:project-agent-settings-changed', onProjectSettingsChanged)
    }
  }, [activeProject, loadProjectDefaultModelPick])

  const projectSkillProjectKey = useMemo(
    () => chatWorkspace?.projects.filter(p => !isBotHome(p.id)).map((project) => `${project.id}:${project.path}`).join('\n') ?? '',
    [chatWorkspace?.projects],
  )

  const setProjectHomeDraftModelPick = useCallback((projectId: string, pick: ChatModelPick | undefined) => {
    setProjectHomeDraftModelPicks((prev) => {
      if (!pick) {
        if (!prev[projectId]) return prev
        const next = { ...prev }
        delete next[projectId]
        return next
      }
      if (sameModelPick(prev[projectId], pick)) return prev
      return { ...prev, [projectId]: pick }
    })
  }, [])

  const projectIdsKey = useMemo(
    () => chatWorkspace?.projects.map((project) => project.id).sort().join('\n') ?? '',
    [chatWorkspace?.projects],
  )

  const threadIdsKey = useMemo(
    () => chatWorkspace?.threads.map((thread) => thread.id).sort().join('\n') ?? '',
    [chatWorkspace?.threads],
  )

  const sidebarCollapsed = chatWorkspace?.sidebarPrefs.collapsed ?? false
  const isWindows = typeof window !== 'undefined' && window.desktop?.platform === 'win32'
  const initialProviderPresets = useMemo(
    () => normalizePresetCatalog(LOCAL_PROVIDER_PRESET_CATALOG, locale).providers.filter(p => p.id !== 'openai'),
    [locale],
  )

  // --- Prune stored maps when projects disappear; keep collapsed ids consistent / 项目删除后裁剪存储映射；折叠 id 列表保持一致 ---

  useEffect(() => {
    if (!projectIdsKey) return
    setHiddenSkillPathsByProject((prev) => {
      const allowed = new Set(projectIdsKey.split('\n'))
      let changed = false
      const next: Record<string, string[]> = {}
      for (const [projectId, paths] of Object.entries(prev)) {
        if (!allowed.has(projectId)) {
          changed = true
          continue
        }
        next[projectId] = paths
      }
      if (changed) writeHiddenSkillPathsMap(next)
      return changed ? next : prev
    })
  }, [projectIdsKey])

  useEffect(() => {
    if (!projectIdsKey) return
    updateChatWorkspace((prev) => workspaceSession.pruneCollapsedProjects(prev))
  }, [projectIdsKey, updateChatWorkspace, workspaceSession])

  // --- Hydrate workspace from persistence (Electron file + localStorage merge) / 从持久化恢复工作区（Electron 文件与 localStorage 合并）---

  useEffect(() => {
    let cancelled = false
    void workspaceSession.load().then((state) => {
      if (!cancelled) adoptAuthoritativeSnapshot(state)
    })
    return () => {
      cancelled = true
    }
  }, [adoptAuthoritativeSnapshot, workspaceSession])

  // Runtime event scope is checked by runtimeDefinitionId/runtimeId/generation; old generations are discarded.
  useEffect(() => {
    let mounted = true
    const batcher = new RuntimeEventBatcher({
      commit: (events) => {
        if (!mounted) return
        setRuntimeStates((current) => applyRuntimeEvents(current, events))
      },
    })
    const unsubscribe = window.desktop?.onRuntimeEvent?.((event: RuntimeEvent) => batcher.handle(event))
    return () => {
      mounted = false
      batcher.dispose()
      unsubscribe?.()
    }
  }, [])

  const applyInitialModelSnapshot = useCallback(
    (snapshot: ClaudeAgentSettingsSnapshot) => {
      if (initialModelTouchedRef.current) return
      const provider = selectInitialModelProvider(snapshot)
      const localizedProvider = provider && !provider.sharedModels ? localizeProviderPresetName(provider, initialProviderPresets) : undefined
      setInitialModelForm({
        presetId: localizedProvider?.presetId ?? '',
        name: localizedProvider?.name ?? '',
        apiKeyUrl: localizedProvider?.apiKeyUrl ?? '',
        authMode: localizedProvider?.authMode ?? 'apiKey',
        apiKey: '',
        storedProviderId: localizedProvider?.hasStoredCredential ? localizedProvider.id : undefined,
        baseUrl: localizedProvider?.baseUrl ?? '',
        model: localizedProvider?.model ?? '',
        modelSupportsImages: localizedProvider?.modelSupportsImages ?? false,
        haikuModel: localizedProvider?.defaultHaikuModel ?? '',
        haikuSupportsImages: localizedProvider?.defaultHaikuSupportsImages ?? false,
        sonnetModel:
          localizedProvider?.defaultSonnetModel ?? localizedProvider?.model ?? '',
        sonnetSupportsImages:
          localizedProvider?.defaultSonnetSupportsImages ?? localizedProvider?.modelSupportsImages ?? false,
        opusModel: localizedProvider?.defaultOpusModel ?? '',
        opusSupportsImages: localizedProvider?.defaultOpusSupportsImages ?? false,
      })
      setInitialModelStatus(t('shell.initModelLoaded'))
    },
    [initialProviderPresets, t],
  )

  const initialCatalog = useModelSettings(chatWorkspace?.projects.length === 0)
  useEffect(() => {
    if (initialCatalog) applyInitialModelSnapshot(initialCatalog.snapshot)
    else if (initialCatalog === null) setInitialModelStatus(t('shell.initModelBridgeUnavailable'))
  }, [applyInitialModelSnapshot, initialCatalog, t])

  // --- Watch active project folder on disk (`pathMissing` badge in UI) / 监视当前项目目录是否存在（侧栏 pathMissing 标记）---

  useEffect(() => {
    if (!activeProject || !window.desktop?.validateProjectPaths) return
    return watchDirectory(activeProject.path, (missing) => {
      if (missing === Boolean(activeProject.pathMissing)) return
      updateChatWorkspace((prev) => ({
        ...prev,
        projects: prev.projects.map((project) =>
          project.id === activeProject.id && project.path === activeProject.path ? { ...project, pathMissing: missing || undefined } : project,
        ),
      }))
    })
  }, [activeProject?.id, activeProject?.path, activeProject?.pathMissing, activeThread?.id, updateChatWorkspace])

  // --- GC: strip orphan skill/run maps after thread & project deletes / 垃圾回收：删除线程/项目后移除孤儿技能与运行态 ---

  useEffect(() => {
    if (!chatWorkspace) return

    setProjectSkillStates((current) => {
      const projectIds = new Set(chatWorkspace.projects.map((project) => project.id))
      let changed = false
      const next: Record<string, ProjectSkillListState> = {}
      for (const [projectId, state] of Object.entries(current)) {
        if (!projectIds.has(projectId)) {
          changed = true
          continue
        }
        next[projectId] = state
      }
      return changed ? next : current
    })

    setThreadRunStates((current) => {
      const threadIds = new Set(chatWorkspace.threads.map((thread) => thread.id))
      let changed = false
      const next: Record<string, ThreadRunState> = {}
      for (const [threadId, state] of Object.entries(current)) {
        if (!threadIds.has(threadId)) {
          changed = true
          continue
        }
        next[threadId] = state
      }
      return changed ? next : current
    })

    setThreadCompletionStates((current) => {
      const threadIds = new Set(chatWorkspace.threads.map((thread) => thread.id))
      let changed = false
      const next: Record<string, ThreadCompletionState> = {}
      for (const [threadId, state] of Object.entries(current)) {
        if (!threadIds.has(threadId)) {
          changed = true
          continue
        }
        next[threadId] = state
      }
      return changed ? next : current
    })
  }, [projectSkillProjectKey, threadIdsKey, chatWorkspace])

  useEffect(() => {
    if (!activeThread?.id) return
    updateThreadCompletionState(activeThread.id, null)
  }, [activeThread?.id, updateThreadCompletionState])

  useEffect(() => {
    projectSkillStatesRef.current = projectSkillStates
  }, [projectSkillStates])

  // --- Sidebar skills rail: debounced `listAgentContext` scan per project / 侧栏技能：按项目惰性扫描 listAgentContext ---

  useEffect(() => {
    if (!showProjectSkillsInSidebar || !chatWorkspace) return

    const listAgentContext = window.desktop?.listAgentContext
    let cancelled = false

    const markUnavailable = (project: WorkspaceProject) => {
      setProjectSkillStates((current) => ({
        ...current,
        [project.id]: {
          path: project.path,
          loading: false,
          loaded: true,
          skills: [],
          message: t('shell.projectSkillUnavailable'),
        },
      }))
    }

    for (const project of chatWorkspace.projects) {
      if (isBotHome(project.id)) continue
      const existing = projectSkillStatesRef.current[project.id]
      if (existing?.path === project.path && (existing.loading || existing.loaded)) continue

      if (!listAgentContext) {
        markUnavailable(project)
        continue
      }

      setProjectSkillStates((current) => ({
        ...current,
        [project.id]: {
          path: project.path,
          loading: true,
          loaded: false,
          skills: [],
        },
      }))

      listAgentContext(project.path)
        .then((result) => {
          if (cancelled) return
          setProjectSkillStates((current) => ({
            ...current,
            [project.id]: {
              path: project.path,
              loading: false,
              loaded: true,
              skills: result.ok
                ? result.skills.filter((skill) => skill.scope === 'project' && skill.kind === 'skill')
                : [],
              message: result.ok ? undefined : result.message,
            },
          }))
        })
        .catch((error) => {
          if (cancelled) return
          setProjectSkillStates((current) => ({
            ...current,
            [project.id]: {
              path: project.path,
              loading: false,
              loaded: true,
              skills: [],
              message: error instanceof Error ? error.message : t('shell.projectSkillReadError'),
            },
          }))
        })
    }

    return () => {
      cancelled = true
    }
  }, [projectSkillProjectKey, showProjectSkillsInSidebar, t])

  // --- Autosave through Workspace Session / 通过 Workspace Session 自动保存 ---
  useEffect(() => {
    if (!chatWorkspace) return
    // Probing is not legacy: staging here would let a renderer mirror overwrite
    // Main before the seam has answered.
    if (projectChatReadiness !== 'legacy') return
    workspaceSession.stage(hydrateWorkspaceChatStates(chatWorkspace))
    // Revision 1 由渲染进程持有耐久副本，对话内容不再经过壳层 state，
    // 因此改由 store 变化驱动同一次 staging；磁盘格式不变，落盘前装回线程。
    return threadChatStore.subscribe(() => {
      const current = chatWorkspaceRef.current
      if (current) workspaceSession.stage(hydrateWorkspaceChatStates(current))
    })
  }, [chatWorkspace, projectChatReadiness, workspaceSession])

  useEffect(() => {
    return () => {
      // React StrictMode probes mount effects by cleaning them up and then
      // immediately mounting again.  The session is retained in a ref, so a
      // cleanup must flush pending work without permanently disposing its
      // queue; otherwise the next stage() would be silently ignored.
      void workspaceSession.flush().catch(() => undefined)
    }
  }, [workspaceSession])

  // --- Routing helper: strip hash to return to main workspace chrome / 路由辅助：清空 hash 回到主工作区框架 ---

  const goHome = useCallback(() => {
    setRecent(undefined)
    window.location.hash = ''
  }, [])

  const leaveSettings = useCallback(() => {
    // 在 hash 变化前消费本次设置来源，避免下一次从主窗口进设置时误聚焦旧窗口。
    void resumeEditor()
    goHome()
  }, [goHome, resumeEditor])

  const handleWorkspaceCleared = useCallback(() => {
    setRecent(undefined)
    setProjectSettings(undefined)
    setPendingDeveloper(undefined)
    workspaceSession.clear()
    adoptAuthoritativeSnapshot(createDefaultChatWorkspaceState())
    setProjectSkillStates({})
    setThreadRunStates({})
    setSelectedProjectSkill(null)
    setNavigationHistory(createAppNavigationHistory())
    setHomeModeResetKey((value) => value + 1)
    setHeaderStatus(t('shell.headerDefault'))
    window.location.hash = ''
  }, [adoptAuthoritativeSnapshot, t, workspaceSession])

  // --- Chat/workspace reducers: merge transcript updates and CRUD threads/projects / 归约器：合并聊天内容并增删改线程与项目 ---

  /**
   * 流式写入口。对话内容只进 `ThreadChatStateStore`，不再触发壳层的 `setState`；
   * 线程时间戳交给运行状态变化那一刻统一推进，避免每条 delta 重排侧栏。
   */
  const updateThreadChatState = useCallback(
    (threadId: string, update: ChatState | ((prev: ChatState) => ChatState)) => {
      const projectId = chatWorkspaceRef.current?.threads.find((thread) => thread.id === threadId)?.projectId
      threadChatStore.set(threadId, update, projectId)
    },
    [],
  )

  const chatIntent = useRef(0)
  const selectThread = useCallback(
    (threadId: string) => {
      chatIntent.current++
      void setActiveLocalAppPreviewVisible(false)
      setSelectedProjectSkill(null)
      updateThreadCompletionState(threadId, null)
      updateChatWorkspace((prev) => workspaceSession.selectThread(prev, threadId))
      goHome()
    },
    [goHome, setActiveLocalAppPreviewVisible, updateChatWorkspace, updateThreadCompletionState, workspaceSession],
  )

  const createBrokerThread = useCallback(
    async (projectId: string, options: CreateWorkspaceThreadOptions = {}) => {
      const intent = options.activate !== false ? ++chatIntent.current : undefined
      const report = (message: string) => {
        setHeaderStatus(message)
        if (intent === chatIntent.current) setEditFailure({ message })
      }
      if (!window.projectChat) { report(t('chat.errorGeneric')); return }
      try {
        const result = await window.projectChat.createThread({
          projectId,
          title: options.title?.trim() || t('thread.newThreadTitle'),
          source: 'user',
        })
        if (!result.ok) { report(result.error.message); return }
        const { threadId } = result.value
        if (options.activate !== false) {
          const snapshot = await refreshProjectChatSnapshot(projectId)
          if (intent !== chatIntent.current) return threadId
          if (!snapshot?.threads.some(thread => thread.id === threadId) &&
              !chatWorkspaceRef.current?.threads.some(thread => thread.id === threadId)) {
            report(t('chat.errorGeneric'))
            return
          }
          setEditFailure(undefined)
          setSelectedProjectSkill(null)
          selectThread(threadId)
          requestAnimationFrame(() => void chatRef.current?.focusComposer())
        }
        return threadId
      } catch {
        report(t('chat.errorGeneric'))
      }
    },
    [refreshProjectChatSnapshot, selectThread, t],
  )

  const createThreadInProject = useCallback(
    (projectId?: string, options: CreateWorkspaceThreadOptions = {}) => {
      const activate = options.activate !== false
      if (projectChatEnabled) {
        const targetProjectId = regularProject(projectId ?? activeProject?.id)
        if (targetProjectId) void createBrokerThread(targetProjectId, options)
        return undefined
      }
      if (activate) setSelectedProjectSkill(null)
      const threadId = createId('thread')
      const draftProjectId = projectId ?? activeProject?.id
      const shouldClearHomeDraft = activate && Boolean(draftProjectId && projectHomeDraftModelPicks[draftProjectId])
      const targetProjectId = projectId ?? chatWorkspaceRef.current?.activeProjectId ?? ''
      const defaultModelPick = targetProjectId === activeProject?.id
        ? (activate ? projectHomeDraftModelPicks[targetProjectId] : undefined) ?? projectDefaultModelPick
        : projectHomeDraftModelPicks[targetProjectId]
      threadChatStore.set(threadId, createEmptyChatState(defaultModelPick), targetProjectId)
      updateChatWorkspace((prev) => workspaceSession.addThread(prev, {
        id: threadId,
        projectId: targetProjectId,
        title: options.title?.trim() || t('thread.newThreadTitle'),
        activate,
      }))
      if (shouldClearHomeDraft && draftProjectId) {
        setProjectHomeDraftModelPick(draftProjectId, undefined)
      }
      void window.claudeChat?.newThread(threadId)
      if (activate) {
        goHome()
        requestAnimationFrame(() => void chatRef.current?.focusComposer())
      }
      return threadId
    },
    [regularProject, activeProject?.id, createBrokerThread, goHome, projectChatEnabled, projectDefaultModelPick, projectHomeDraftModelPicks, setProjectHomeDraftModelPick, updateChatWorkspace, t, workspaceSession],
  )

  useEffect(() => {
    if (!activeProject?.id) return
    return agentCommandChannel.configure({
      projectId: activeProject.id,
      defaultNavigation: 'stay',
      runtime: projectChatEnabled && window.projectChat
        ? createProjectChatAgentCommandRuntime(window.projectChat, (threadId) => selectThread(threadId))
        : {
        createThread: ({ projectId, threadTitle }) =>
          createThreadInProject(projectId, { activate: false, title: threadTitle }) ?? '',
        submitPrompt: async ({ projectId, threadId, prompt }) => {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
          return Boolean(await chatRef.current?.submitPromptInThread(projectId, threadId, prompt, {
            activate: false,
            preserveComposerDraft: true,
          }))
        },
        openThread: (threadId) => selectThread(threadId),
      },
    })
  }, [activeProject?.id, createThreadInProject, projectChatEnabled, selectThread])

  useEffect(() => {
    const openProjectChatWindow = (event: Event) => {
      const projectId = (event as CustomEvent<{ projectId?: unknown }>).detail?.projectId
      const targetProjectId = typeof projectId === 'string' && projectId.trim() ? projectId.trim() : activeProject?.id
      if (!targetProjectId) return
      void window.projectChat?.openProjectWindow(targetProjectId)
    }
    window.addEventListener('agentos:open-project-chat-window', openProjectChatWindow)
    return () => window.removeEventListener('agentos:open-project-chat-window', openProjectChatWindow)
  }, [activeProject?.id])

  const forkThreadInProject = useCallback(
    (projectId: string, items: TranscriptItem[], title: string, model?: string, modelPick?: ChatModelPick) => {
      setSelectedProjectSkill(null)
      const threadId = createId('thread')
      const project = chatWorkspaceRef.current?.projects.find((item) => item.id === projectId)
      threadChatStore.set(
        threadId,
        { model: model ?? 'Claude Agent', modelPick, cwd: project?.path, items },
        projectId,
      )
      updateChatWorkspace((prev) =>
        workspaceSession.addThread(prev, {
          id: threadId,
          projectId,
          title,
        }),
      )
      void window.claudeChat?.newThread(threadId)
      goHome()
      requestAnimationFrame(() => void chatRef.current?.focusComposer())
    },
    [goHome, updateChatWorkspace, workspaceSession],
  )

  const createHomePluginCardThread = useCallback(
    async (projectId: string, initialPrompt: string) => {
      setSelectedProjectSkill(null)
      if (projectChatEnabled) {
        if (!window.projectChat) { setHeaderStatus(t('chat.errorGeneric')); return }
        try {
          const result = await window.projectChat.createThread({ projectId, title: deriveDataCardThreadTitle(initialPrompt, t), source: 'user', purpose: 'home-plugin-card-customization' })
          if (!result.ok) { setHeaderStatus(result.error.message); return }
          updateChatWorkspace((state) => workspaceSession.selectThread(state, result.value.threadId))
          goHome()
          return result.value.threadId
        } catch {
          setHeaderStatus(t('chat.errorGeneric'))
          return
        }
      }
      const threadId = createId('thread')
      threadChatStore.set(threadId, createEmptyChatState(), projectId)
      updateChatWorkspace((prev) =>
        workspaceSession.addThread(prev, {
          id: threadId,
          projectId,
          title: deriveDataCardThreadTitle(initialPrompt, t),
          purpose: 'home-plugin-card-customization',
        }),
      )
      goHome()
      return threadId
    },
    [goHome, projectChatEnabled, t, updateChatWorkspace, workspaceSession],
  )

  const openHomePluginCardThread = useCallback(
    (projectId: string, item: HomePluginRunItem) => {
      setSelectedProjectSkill(null)
      let threadId = ''
      let createdThread = false
      const boundThreadId = item.manifest.threadId?.trim()

      updateChatWorkspace((prev) => {
        if (!prev.projects.some((project) => project.id === projectId)) return prev
        const existing = boundThreadId
          ? prev.threads.find((thread) => thread.id === boundThreadId && thread.projectId === projectId && !thread.archivedAt)
          : undefined
        if (existing) {
          threadId = existing.id
          return {
            ...prev,
            activeProjectId: projectId,
            activeThreadId: existing.id,
          }
        }

        threadId = createId('thread')
        createdThread = true
        return workspaceSession.addThread(prev, {
          id: threadId,
          projectId,
          title: t('thread.homePluginCardEditTitle', { name: item.manifest.name }),
          purpose: 'home-plugin-card-customization',
          homePluginSlug: item.slug,
        })
      })
      goHome()

      void (async () => {
        if (threadId && createdThread) await window.claudeChat?.newThread(threadId)
        requestAnimationFrame(() => {
          if (!threadId || !createdThread) {
            void chatRef.current?.focusComposer()
            return
          }
          const prompt = buildEditHomePluginCardPrompt(item, threadId)
          const submit = chatRef.current?.submitPromptInThread(projectId, threadId, prompt, 'home-plugin-card-customization')
          if (!submit) {
            void chatRef.current?.focusComposer()
            return
          }
          void submit.then((submitted) => {
            if (!submitted) void chatRef.current?.focusComposer()
          })
        })
      })()
    },
    [goHome, t, updateChatWorkspace, workspaceSession],
  )

  const resolveSkillRunModelPick = useCallback(
    async (projectId: string, skill: ProjectSkillRunRequest): Promise<SkillRunModelPickResolution> => {
      const project = chatWorkspace?.projects.find((item) => item.id === projectId)
      const activeThread = chatWorkspace?.threads.find((thread) => thread.id === chatWorkspace.activeThreadId)
      const [snapshot, cliSettings, result] = await Promise.all([
        window.claudeChat?.getSettings?.().catch(() => undefined),
        window.claudeChat?.getBackendSettings?.().catch(() => undefined),
        project ? window.desktop?.getAgentModeSettings?.(project.path).catch(() => undefined) : undefined,
      ])
      const projectModelPick = result?.ok
        ? result.settings.projectModelPick
        : projectId === activeProject?.id
          ? projectDefaultModelPick
          : undefined
      const candidates: SkillRunModelPickCandidate[] = [
        { source: 'skill-override', pick: result?.ok ? result.settings.skillModelOverrides[skill.path] : undefined },
        { source: 'skill-explicit', pick: skill.modelPick },
        { source: 'project-draft', pick: projectHomeDraftModelPicks[projectId] },
        { source: 'project-default', pick: projectModelPick },
        { source: 'active-thread', pick: activeThread?.projectId === projectId ? threadChatStore.read(activeThread.id).modelPick : undefined },
      ]
      if (!snapshot || !cliSettings) throw new Error(t('chat.errorGeneric'))
      const selected = firstDefinedModelPickCandidate(candidates)
      const modelPick = resolveEffectiveModelPick(snapshot.settings, selected?.pick, cliSettings)
      if (!modelPick) throw new Error(t('chat.modelUnavailable'))
      return {
        modelPick,
        consumedProjectDraft: selected?.source === 'project-draft',
      }
    },
    [activeProject?.id, chatWorkspace, projectDefaultModelPick, projectHomeDraftModelPicks, t],
  )

  const runProjectSkill = useCallback(
    async (projectId: string, skill: ProjectSkillRunRequest, preserveComposerDraft = false) => {
      try {
        setSelectedProjectSkill(null)
        const { modelPick, consumedProjectDraft } = await resolveSkillRunModelPick(projectId, skill)
        if (!chatWorkspaceRef.current?.projects.some((project) => project.id === projectId && !project.pathMissing)) return false
        const prompt = skill.command ? `/${skill.command.replace(/^\/+/, '')}` : skill.title
        if (projectChatReadinessRef.current !== 'legacy') {
          const api = window.projectChat
          if (!api) { setHeaderStatus(t('chat.errorGeneric')); return false }
          try {
            const created = await api.createThread({ projectId, title: t('thread.newThreadTitle'), source: 'user', skill: { path: skill.path, command: skill.command, title: skill.title } })
            if (!created.ok) { setHeaderStatus(created.error.message); return false }
            if (preserveComposerDraft) chatRef.current?.preserveDraftForThread(created.value.threadId)
            await refreshProjectChatSnapshot(projectId)
            updateChatWorkspace((prev) => workspaceSession.selectThread(prev, created.value.threadId))
            if (consumedProjectDraft) setProjectHomeDraftModelPick(projectId, undefined)
            goHome()
            const submitted = await api.submitRun({ projectId, threadId: created.value.threadId, text: prompt, modelPick })
            if (!submitted.ok) setHeaderStatus(submitted.error.message)
            return submitted.ok
          } catch {
            setHeaderStatus(t('chat.errorGeneric'))
            return false
          }
        }
        if (!window.claudeChat) return false
        const threadId = createId('thread')
        if (preserveComposerDraft) chatRef.current?.preserveDraftForThread(threadId)

        updateChatWorkspace((prev) =>
          workspaceSession.addThread(prev, {
            id: threadId,
            projectId,
            title: t('thread.newThreadTitle'),
            purpose: 'skill-run',
            skillPath: skill.path,
            skillCommand: skill.command,
            skillTitle: skill.title,
            chatState: createEmptyChatState(modelPick),
          }),
        )
        if (consumedProjectDraft) {
          setProjectHomeDraftModelPick(projectId, undefined)
        }
        goHome()

        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        await window.claudeChat.newThread(threadId)
        const submitted = await chatRef.current?.submitPromptInThread(projectId, threadId, prompt, { modelPick, preserveComposerDraft })
        if (!submitted) setHeaderStatus(t('shell.headerProcessingThread'))
        return Boolean(submitted)
      } catch (error) {
        setHeaderStatus(error instanceof Error && error.message === t('chat.modelUnavailable') ? error.message : t('chat.sendFailedStatus'))
        return false
      }
    },
    [goHome, refreshProjectChatSnapshot, resolveSkillRunModelPick, setProjectHomeDraftModelPick, t, updateChatWorkspace, workspaceSession],
  )

  const stopProjectSkillRun = useCallback(
    async (projectId: string, skillPath: string) => {
      const skill = projectSkillStates[projectId]?.skills.find((item) => item.path === skillPath)
      const runningThread = chatWorkspace?.threads
        .filter((thread) => thread.projectId === projectId && thread.purpose === 'skill-run' && (thread.skillPath === skillPath || (!thread.skillPath && skill && thread.skillCommand === skill.command)) && !thread.archivedAt)
        .filter((thread) => Boolean(threadRunStates[thread.id]))
        .sort((a, b) => b.updatedAt - a.updatedAt)[0]
      const requestId = runningThread ? threadRunStates[runningThread.id]?.requestId : undefined
      if (!requestId || requestId.startsWith('pending-') || !runningThread) return
      if (projectChatReadinessRef.current !== 'legacy') {
        const snapshot = projectChatSnapshotControllerRef.current.snapshot(projectId)
        if (!snapshot || !window.projectChat) return
        const result = await window.projectChat.cancelRun({ projectId, threadId: runningThread.id, requestId, routeGeneration: snapshot.routeGeneration })
        if (!result.ok) setHeaderStatus(result.error.message)
        return
      }
      await window.claudeChat?.cancel(requestId)
    },
    [chatWorkspace?.threads, projectSkillStates, threadRunStates],
  )

  const startingProjectChats = useRef(new Set<string>())
  const startProjectChat = useCallback(async (projectId: string) => {
    if (startingProjectChats.current.has(projectId)) return
    startingProjectChats.current.add(projectId)
    try {
      if (projectChatEnabled) await createBrokerThread(projectId)
      else createThreadInProject(projectId)
    } finally {
      startingProjectChats.current.delete(projectId)
    }
  }, [createBrokerThread, createThreadInProject, projectChatEnabled])

  const selectProject = useCallback(
    (requested: string) => {
      const projectId = regularProject(requested)
      if (!projectId) return
      chatIntent.current++
      void setActiveLocalAppPreviewVisible(false)
      setSelectedProjectSkill(null)
      setHomeModeResetKey((value) => value + 1)
      updateChatWorkspace((prev) => workspaceSession.selectProject(prev, projectId))
      goHome()
    },
    [regularProject, goHome, setActiveLocalAppPreviewVisible, updateChatWorkspace, workspaceSession],
  )

  const createProjectFromExistingPath = useCallback(
    async (projectPath: string, destination: 'home' | 'mcp' = 'home') => {
      const value = projectPath.trim()
      if (!value) return
      const scratchDefault = t('project.scratchDefaultName')
      setSelectedProjectSkill(null)
      // Main owns project creation. A renderer-only project is invisible to the
      // broker (`project-not-found` on every submit) and is lost on restart.
      const result = await workspaceCommandClient.submit(
        { type: 'project.create', name: pathBasename(value, scratchDefault), path: value },
        { preserveSelection: false },
      )
      if (!result.ok) return result
      if (destination === 'mcp') {
        window.location.hash = 'settings/mcp'
      } else {
        goHome()
        requestAnimationFrame(() => void chatRef.current?.focusComposer())
      }
      return result
    },
    [goHome, t, workspaceCommandClient],
  )

  const developProjectApp = useCallback((project: WorkspaceProject, finish = false) => {
    if (isBotHome(project.id)) return
    if (!project.space?.home?.enabled) {
      setProjectSettings({ project, develop: true })
      return
    }
    const snapshot = runtimeDevelopmentStates[projectRuntimeScopeId(project.id)]
    if (finish && !snapshot?.canEnd) return
    void runRuntimeDevelopmentAction(
      { kind: 'project-runtime', projectId: project.id, mountId: 'app' },
      finish ? snapshot : undefined,
    )
  }, [runRuntimeDevelopmentAction, runtimeDevelopmentStates])

  // Wait for the authoritative project, not a stale activeProject from before the dialog closed.
  useEffect(() => {
    if (!pendingDeveloper || projectSettings || projectChatReadiness === 'probing') return
    const target = chatWorkspace?.projects.find(project => project.id === pendingDeveloper)
    setPendingDeveloper(undefined)
    if (!target?.space?.home?.enabled || !runtimeDevelopmentEnabled) {
      setEditFailure({ message: t('runtime.developmentLiveUnavailable') })
      return
    }
    developProjectApp(target)
  }, [pendingDeveloper, projectSettings, projectChatReadiness, chatWorkspace?.projects, runtimeDevelopmentEnabled, developProjectApp, t])

  const createProject = useCallback(
    async (mode: 'scratch' | 'existing', destination: 'home' | 'mcp' = 'home') => {
      if (destination === 'home' && window.desktop?.projectApp) {
        setProjectSettings({})
        return
      }
      let value: string | undefined
      if (mode === 'scratch') {
        value = window.prompt(t('project.promptNewName'), t('project.scratchDefaultName'))?.trim()
      } else if (window.desktop?.pickProjectDirectory) {
        value = (await window.desktop.pickProjectDirectory())?.trim()
      } else {
        value = window.prompt(t('project.promptExistingPath'), '')?.trim()
      }
      if (!value) return

      if (mode === 'existing') {
        await createProjectFromExistingPath(value, destination)
        return
      }

      setSelectedProjectSkill(null)
      const result = await workspaceCommandClient.submit(
        { type: 'project.create', name: value, path: `~/Projects/${value}` },
        { preserveSelection: false },
      )
      if (!result.ok) return
      goHome()
      requestAnimationFrame(() => void chatRef.current?.focusComposer())
    },
    [createProjectFromExistingPath, goHome, t, workspaceCommandClient],
  )

  const startLocalApp = useCallback(async (localAppId: string, cause: 'user' | 'restore' = 'user', tabId?: string) => {
    const state = chatWorkspaceRef.current
    const tab = state?.workspaceTabs.find(item => item.id === (tabId ?? state.activeWorkspaceTabId) && item.runtimeDefinitionId === localAppId)
    if (!tab) return
    const pending = pendingLaunches.current.get(tab.id)
    if (pending) {
      if (cause === 'user') pending.requested = true
      return
    }
    const attempt = { requested: cause === 'user' }
    pendingLaunches.current.set(tab.id, attempt)
    const current = () => pendingLaunches.current.get(tab.id) === attempt &&
      chatWorkspaceRef.current?.workspaceTabs.some(item => item.id === tab.id && item.runtimeDefinitionId === localAppId)
    try {
      if (!window.desktop?.startRuntime) throw new Error('runtime-unavailable')
      const consumer = `tab:${tab.id}`
      let runtime = await window.desktop.startRuntime(localAppId, cause, consumer)
      // 点击可能与逐个恢复标签重叠。仅补做恢复策略刻意跳过的首次准备。
      if (current() && cause === 'restore' && attempt.requested && runtime.status === 'build_required') {
        runtime = await window.desktop.startRuntime(localAppId, 'user', consumer)
      }
      if (current()) setRuntimeStates(previous => mergeAcceptedRuntime(previous, runtime))
    } catch (error) {
      if (!current()) return
      const conflict = parseRuntimeRootConflict(error)
      if (conflict) setRuntimeDevelopmentConflict(conflict)
      reportWorkbenchFailure(localAppId, conflict ? '' : error, conflict ? 'root-busy' : undefined)
    } finally {
      if (pendingLaunches.current.get(tab.id) === attempt) pendingLaunches.current.delete(tab.id)
    }
  }, [reportWorkbenchFailure])

  const selectWorkspaceTab = useCallback((tabId: string) => {
    chatIntent.current++
    const tab = chatWorkspaceRef.current?.workspaceTabs.find(item => item.id === tabId)
    const definition = chatWorkspaceRef.current?.runtimeDefinitions.find(item => item.id === tab?.runtimeDefinitionId)
    if (!tab || !definition || definition.owner.kind !== 'workspace') return
    const action = workbenchOpenAction(runtimeStates[definition.id], definition.trustStatus === 'trusted', runtimeDevelopmentStates[workspaceRuntimeScopeId(definition.id)])
    if (action === 'start') void startLocalApp(definition.id, 'user', tab.id)
    if (action === 'locate' && !runtimeStates[definition.id]) reportWorkbenchFailure(definition.id, 'local-app-trust-required')
    if (activeWorkspaceTab?.id !== tabId) void setActiveLocalAppPreviewVisible(false)
    setSelectedProjectSkill(null)
    // Workspace selection is view state only. Legacy tab.projectId remains
    // readable for rollback, but the Revision 3 entry never follows it.
    updateChatWorkspace((prev) => prev.workspaceTabs.some((tab) => tab.id === tabId)
      ? { ...prev, activeWorkspaceTabId: tabId, activeLocalAppTabId: tabId, activeThreadId: '' }
      : prev)
    goHome()
  }, [activeWorkspaceTab?.id, goHome, reportWorkbenchFailure, runtimeDevelopmentStates, runtimeStates, setActiveLocalAppPreviewVisible, startLocalApp, updateChatWorkspace])

  const busyDialog = useCallback(async (operation: () => Promise<void>) => {
    if (localAppBusyRef.current) return
    localAppBusyRef.current = true
    setLocalAppDialogBusy(true)
    setLocalAppDialogError('')
    try { await operation() }
    catch { setLocalAppDialogError(t('runtime.workspaceSaveFailed')) }
    finally {
      localAppBusyRef.current = false
      setLocalAppDialogBusy(false)
    }
  }, [t])

  const inspectLocalApp = useCallback(async (replaceId?: string) => {
    await busyDialog(async () => {
      let picked = ''
      try {
        if (!window.desktop?.pickProjectDirectory || !window.desktop.inspectRuntimeDirectory) throw new Error('runtime-unavailable')
        picked = (await window.desktop.pickProjectDirectory())?.trim() ?? ''
        if (!picked) return
        if (replaceId) setRelocatingId(replaceId)
        setLocalAppInspect(await window.desktop.inspectRuntimeDirectory(picked))
      } catch {
        if (replaceId) setRelocatingId(replaceId)
        setLocalAppInspect({ ok: false, rootPath: picked, code: 'invalid-root', message: t('runtime.folderUnreadable') })
      }
    })
  }, [busyDialog, t])

  const openLocalAppEntry = useCallback(async (event?: ReactMouseEvent<HTMLElement>) => {
    setRelocatingId(null)
    localAppEntryRef.current = event?.currentTarget ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    setLocalAppDialogError('')
    // 首次添加也先展示支持的项目结构，确认选择后才打开系统文件夹选择器。
    await setActiveLocalAppPreviewVisible(false)
    setLocalAppChooserOpen(true)
  }, [setActiveLocalAppPreviewVisible])

  const trustAndCreateLocalApp = useCallback(async (draft: Pick<RuntimeDefinition, 'rootPath' | 'name'>) => {
    await busyDialog(async () => {
      const desktop = window.desktop
      if (!desktop?.getChatWorkspace || !desktop.createWorkspaceTab) throw new Error('runtime-unavailable')
      // 先保存其余工作区修改。只在主进程持久化并读回后发布，取消时不授权。
      await workspaceSession.flush()
      const authoritative = await desktop.getChatWorkspace()
      if (!authoritative) throw new Error('workspace-unavailable')
      const revision = workspaceRevisionOf(authoritative)
      if (relocatingId) {
        if (!desktop.relocateRuntime) throw new Error('runtime-unavailable')
        const result: RuntimeRelocationResult = await desktop.relocateRuntime(relocatingId, draft.rootPath, revision)
        if (!result.ok) { setLocalAppDialogError(t('runtime.locationFailed')); return }
        flushSync(() => {
          adoptAuthoritativeSnapshot(result.workspace)
          setLocalAppInspect(null)
          setLocalAppChooserOpen(false)
          setRelocatingId(null)
        })
        persistChatWorkspaceStateToLocalStorage(result.workspace)
        if (!result.workspace.workspaceTabs.some(tab => tab.runtimeDefinitionId === relocatingId)) {
          const reopened = await desktop.openWorkspaceTab?.(relocatingId, workspaceRevisionOf(result.workspace))
          if (!reopened?.ok) { setWorkspaceSaveError(t('runtime.workspaceSaveFailed')); return }
          restoredLocalAppsRef.current.add(reopened.tab.id)
          flushSync(() => { adoptAuthoritativeSnapshot(reopened.workspace); goHome() })
          persistChatWorkspaceStateToLocalStorage(reopened.workspace)
          void startLocalApp(relocatingId, 'user', reopened.tab.id)
        } else if (result.runtime) setRuntimeStates(previous => mergeAcceptedRuntime(previous, result.runtime!))
        else reportWorkbenchFailure(relocatingId, result.warning)
        if (result.warning) setWorkspaceSaveError(result.warning)
        return
      }
      const result: RuntimeCreationResult = await desktop.createWorkspaceTab(draft.rootPath, revision, draft.name)
      if (!result.ok) { setLocalAppDialogError(t('runtime.addFailed')); return }
      setWorkspaceSaveError('')
      localAppFocusTabIdRef.current = result.tab.id
      restoredLocalAppsRef.current.add(result.tab.id)
      flushSync(() => {
        adoptAuthoritativeSnapshot(result.workspace)
        setLocalAppInspect(null)
        setLocalAppChooserOpen(false)
        goHome()
      })
      persistChatWorkspaceStateToLocalStorage(result.workspace)
      // 保存完成就释放弹窗，后续准备在后台进行，不阻止继续添加。
      void startLocalApp(result.definition.id, 'user', result.tab.id)
    })
  }, [adoptAuthoritativeSnapshot, busyDialog, goHome, relocatingId, reportWorkbenchFailure, startLocalApp, t, workspaceSession])

  const openExistingLocalApp = useCallback(async (definition: RuntimeDefinition) => {
    if (!chatWorkspace) return
    const existingWorkbench = chatWorkspace.workspaceTabs.find((item) => item.runtimeDefinitionId === definition.id)
    if (existingWorkbench) {
      localAppFocusTabIdRef.current = existingWorkbench.id
      setLocalAppChooserOpen(false)
      setLocalAppInspect(null)
      selectWorkspaceTab(existingWorkbench.id)
      return
    }
    if (!window.desktop?.openWorkspaceTab || !window.desktop?.getChatWorkspace) {
      setLocalAppDialogError(t('runtime.workspaceSaveFailed'))
      return
    }
    await workspaceSession.flush()
    const authoritative = await window.desktop.getChatWorkspace()
    if (!authoritative) throw new Error('workspace-unavailable')
    const result: WorkspaceTabResult = await window.desktop.openWorkspaceTab(definition.id, workspaceRevisionOf(authoritative))
    if (!result.ok) {
      if (result.code === 'trust-required') {
        setRelocatingId(definition.id)
        setLocalAppInspect({ ok: false, rootPath: definition.rootPath, code: 'path-missing', message: result.message })
      } else setLocalAppDialogError(t('runtime.workspaceSaveFailed'))
      return
    }
    localAppFocusTabIdRef.current = result.tab.id
    restoredLocalAppsRef.current.add(result.tab.id)
    flushSync(() => {
      adoptAuthoritativeSnapshot(result.workspace)
      goHome()
      setLocalAppChooserOpen(false)
      setLocalAppInspect(null)
    })
    persistChatWorkspaceStateToLocalStorage(result.workspace)
    void startLocalApp(result.definition.id, 'user', result.tab.id)
  }, [adoptAuthoritativeSnapshot, chatWorkspace, goHome, selectWorkspaceTab, startLocalApp, t, workspaceSession])

  const stopLocalApp = useCallback((localAppId: string) => {
    const request = window.desktop?.stopRuntime?.(localAppId, 'user')
    void request?.then((runtime) => {
      if (runtime) setRuntimeStates((current) => mergeAcceptedRuntime(current, runtime))
    })
  }, [])

  const restartLocalApp = useCallback((localAppId: string) => {
    const request = window.desktop?.restartRuntime?.(localAppId)
    void request?.then((runtime) => {
      if (runtime) setRuntimeStates((current) => mergeAcceptedRuntime(current, runtime))
    }).catch(() => undefined)
  }, [])

  const buildLocalApp = useCallback((localAppId: string) => {
    const request = window.desktop?.buildRuntime?.(localAppId)
    if (!request) { reportWorkbenchFailure(localAppId, 'runtime-unavailable'); return }
    return request.then((result) => {
      if (result.ok) { setRuntimeStates((current) => mergeAcceptedRuntime(current, result.runtime)); return }
      if (result.runtime) setRuntimeStates((current) => mergeAcceptedRuntime(current, result.runtime!))
      if (result.conflict) {
        setRuntimeDevelopmentConflict({
          token: result.conflict.conflictToken,
          runtimeName: result.conflict.conflictingRuntimeName,
          ownerKind: result.conflict.conflictingOwnerKind,
        })
      } else if (!result.runtime || !result.runtime.errorCode) reportWorkbenchFailure(localAppId, result.message, result.code)
    }).catch(error => reportWorkbenchFailure(localAppId, error))
  }, [reportWorkbenchFailure])

  const cancelLocalAppBuild = useCallback((localAppId: string, buildId?: string) => {
    const request = window.desktop?.cancelRuntimeBuild?.(localAppId, buildId)
    void request?.then((runtime) => {
      if (runtime) setRuntimeStates((current) => mergeAcceptedRuntime(current, runtime))
    }).catch(() => undefined)
  }, [])

  const closeLocalAppTab = useCallback(async (tabId: string) => {
    const current = chatWorkspace
    const tab = current?.workspaceTabs.find((item) => item.id === tabId)
    if (!tab || !window.desktop?.closeWorkspaceTab || !window.desktop?.getChatWorkspace) return

    try {
      // Renderer state may include a pending chat/project update.  Flush it
      // first, then ask Main for its authoritative revision so a close cannot
      // overwrite a concurrent durable workspace change.
      await workspaceSession.flush()
      const authoritative = await window.desktop.getChatWorkspace()
      if (!authoritative) throw new Error(t('runtime.workspaceSaveFailed'))
      const result = await window.desktop.closeWorkspaceTab(tabId, workspaceRevisionOf(authoritative))
      if (!result.ok) {
        setWorkspaceSaveError(result.message)
        return
      }

      // Only publish the authoritative post-commit snapshot.  Main closes the
      // Preview and releases the Runtime consumer after this durable commit;
      // there is intentionally no optimistic renderer deletion/release path.
      flushSync(() => adoptAuthoritativeSnapshot(result.workspace))
      persistChatWorkspaceStateToLocalStorage(result.workspace)
      setWorkspaceSaveError(result.warning ?? '')
      setRuntimeStates((current) => {
        if (result.runtime) return mergeAcceptedRuntime(current, result.runtime)
        const next = { ...current }
        delete next[result.runtimeDefinitionId]
        return next
      })
      requestAnimationFrame(() => {
        const activeTabId = result.workspace.activeWorkspaceTabId
        const runtimeTabButtons = [...document.querySelectorAll<HTMLElement>('[data-runtime-tab-id]')]
        const active = runtimeTabButtons.find((element) => element.dataset.runtimeTabId === activeTabId)
        ;(active ?? document.querySelector<HTMLElement>('[data-testid="runtime-new-tab"]'))?.focus()
      })
    } catch (error) {
      setWorkspaceSaveError(error instanceof Error && error.message ? error.message : t('runtime.workspaceSaveFailed'))
    }
  }, [chatWorkspace, setChatWorkspace, t, workspaceSession])

  const renameLocalAppTab = useCallback(async (tabId: string, title: string): Promise<boolean> => {
    if (!window.desktop?.renameWorkspaceTab || !window.desktop.getChatWorkspace) return false
    try {
      const authoritative = await window.desktop.getChatWorkspace()
      if (!authoritative) return false
      const result = await window.desktop.renameWorkspaceTab(tabId, title, workspaceRevisionOf(authoritative))
      if (!result.ok) {
        setWorkspaceSaveError(result.message)
        return false
      }
      flushSync(() => adoptAuthoritativeSnapshot(result.workspace))
      persistChatWorkspaceStateToLocalStorage(result.workspace)
      return true
    } catch (error) {
      setWorkspaceSaveError(error instanceof Error ? error.message : t('runtime.renameFailed'))
      return false
    }
  }, [setChatWorkspace, t])

  const reloadLocalAppPreview = useCallback((tabId: string, localAppId: string) => {
    // `C-RSM-503`: ↻ means "show me the latest". Ask Main first: a rebuild
    // replaces the Preview with a new generation, and reloading before it
    // would only hit the server being rebuilt. When nothing changed, reload.
    const reload = (runtime?: RuntimeSnapshot | null) => {
      const current = runtime ?? runtimeStates[localAppId]
      if (current) void window.desktop?.reloadRuntimePreview?.(`preview-${tabId}-${current.generation}`)
    }
    const update = window.desktop?.updateRuntime?.(localAppId)
    if (!update) { reload(); return }
    void update.then((runtime) => {
      if (runtime) setRuntimeStates((current) => mergeAcceptedRuntime(current, runtime))
      if (!runtime || runtime.generation === runtimeStates[localAppId]?.generation) reload(runtime)
    }).catch(error => {
      const message = error instanceof Error ? error.message : ''
      if (message.includes('local-app-path-missing') || message.includes('local-app-trust-required')) {
        reportWorkbenchFailure(localAppId, error)
      } else reload()
    })
  }, [reportWorkbenchFailure, runtimeStates])

  const navigateLocalAppPreview = useCallback((tabId: string, localAppId: string, direction: 'back' | 'forward') => {
    const runtime = runtimeStates[localAppId]
    if (runtime) void window.desktop?.navigateRuntimePreview?.(`preview-${tabId}-${runtime.generation}`, direction)
  }, [runtimeStates])

  const relocateLocalApp = useCallback((id: string) => {
    localAppEntryRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    return inspectLocalApp(id)
  }, [inspectLocalApp])

  useEffect(() => {
    if (!chatWorkspace || !window.desktop?.startRuntime) return
    const pending: Array<{ definitionId: string; tabId: string }> = []
    for (const definition of chatWorkspace.runtimeDefinitions) {
      if (!definition.autoStart || definition.trustStatus !== 'trusted') continue
      for (const tab of chatWorkspace.workspaceTabs.filter((item) => item.runtimeDefinitionId === definition.id)) {
        if (restoredLocalAppsRef.current.has(tab.id)) continue
        restoredLocalAppsRef.current.add(tab.id)
        pending.push({ definitionId: definition.id, tabId: tab.id })
      }
    }
    // Starting several npm processes at once makes the active tab slower and
    // can saturate disk/CPU. Restore the visible tab first, then warm the rest
    // sequentially in the background.
    pending.sort((left, right) => Number(right.tabId === chatWorkspace.activeWorkspaceTabId) - Number(left.tabId === chatWorkspace.activeWorkspaceTabId))
    void (async () => {
      for (const item of pending) {
        if (!pendingLaunches.current.has(item.tabId)) await startLocalApp(item.definitionId, 'restore', item.tabId)
      }
    })()
  }, [chatWorkspace, startLocalApp])

  const updateInitialModelField = useCallback(
    <K extends keyof InitialModelFormState>(field: K, value: InitialModelFormState[K]) => {
      setInitialModelEnabled(true)
      setInitialModelTouched(true)
      setInitialModelForm((current) => ({ ...current, [field]: value }))
    },
    [],
  )

  const chooseInitialProviderPreset = useCallback(
    (preset: ProviderPreset) => {
      setInitialModelEnabled(true)
      setInitialModelTouched(true)
      setInitialModelForm({
        presetId: preset.id,
        name: preset.name,
        apiKeyUrl: preset.apiKeyUrl,
        authMode: preset.authMode,
        apiKey: '',
        baseUrl: preset.baseUrl,
        model: preset.model,
        modelSupportsImages: preset.modelSupportsImages,
        haikuModel: preset.defaultHaikuModel,
        haikuSupportsImages: preset.defaultHaikuSupportsImages,
        sonnetModel: preset.defaultSonnetModel,
        sonnetSupportsImages: preset.defaultSonnetSupportsImages,
        opusModel: preset.defaultOpusModel,
        opusSupportsImages: preset.defaultOpusSupportsImages,
      })
      setInitialModelStatus(t('shell.initModelProviderSelected', { name: preset.name }))
    },
    [t],
  )

  const chooseInitialCustomProvider = useCallback(() => {
    setInitialModelEnabled(true)
    setInitialModelTouched(true)
    setInitialModelForm(createInitialModelFormState())
    setInitialModelStatus(t('shell.initModelCustomSelected'))
  }, [t])

  const skipInitialModelSetup = useCallback(() => {
    setInitialModelEnabled(false)
    setInitialModelStatus(t('shell.initModelSkipped'))
  }, [t])

  const openInitialModelApiKeyLink = useCallback((event: ReactMouseEvent<HTMLAnchorElement>, url: string) => {
    if (!window.desktop?.openExternal) return
    event.preventDefault()
    void window.desktop.openExternal(url)
  }, [])

  const pickInitialProjectFolder = useCallback(async () => {
    let value: string | undefined
    if (window.desktop?.pickProjectDirectory) {
      value = (await window.desktop.pickProjectDirectory())?.trim()
    } else {
      value = window.prompt(t('project.promptExistingPath'), '')?.trim()
    }
    if (!value) return
    setInitialProjectPath(value)
    setInitialModelStatus(t('shell.initProjectSelected'))
  }, [t])

  const saveInitialModelSettings = useCallback(async () => {
    if (!initialModelEnabled || !hasInitialModelInput(initialModelForm)) {
      return true
    }
    if (!window.claudeChat) {
      setInitialModelStatus(t('shell.initModelBridgeUnavailable'))
      return false
    }

    const primaryModel = initialModelForm.model.trim() || initialModelForm.sonnetModel.trim()
    const sonnetModel = initialModelForm.sonnetModel.trim()
    const haikuModel = initialModelForm.haikuModel.trim()
    const opusModel = initialModelForm.opusModel.trim()
    const selectedModel = primaryModel || sonnetModel || opusModel || haikuModel
    if (!selectedModel) {
      setInitialModelStatus(t('shell.initModelRequired'))
      return false
    }
    if (!initialModelForm.apiKey.trim() && !initialModelForm.storedProviderId) {
      setInitialModelStatus(t('shell.initModelApiKeyRequired'))
      return false
    }

    setInitialModelBusy(true)
    setInitialModelStatus(t('shell.initModelSaving'))

    try {
      const snapshot = await window.claudeChat.getSettings()
      const activeProvider =
        snapshot.settings.providers.find((provider) => provider.id === snapshot.settings.activeProviderId) ??
        snapshot.settings.providers[0] ??
        createInitialModelProvider()
      if (!initialModelForm.apiKey.trim() &&
          (activeProvider.id !== initialModelForm.storedProviderId || !activeProvider.hasStoredCredential)) {
        setInitialModelStatus(t('shell.initModelApiKeyRequired'))
        return false
      }
      const configuredProvider: ClaudeAgentModelProvider = {
        ...(activeProvider.sharedModels ? createInitialModelProvider() : activeProvider),
        presetId: initialModelForm.presetId,
        name: initialModelForm.name.trim(),
        apiKeyUrl: initialModelForm.apiKeyUrl.trim(),
        authMode: initialModelForm.authMode,
        apiKey: initialModelForm.apiKey.trim(),
        authToken: '',
        baseUrl: initialModelForm.baseUrl.trim(),
        model: primaryModel || selectedModel,
        modelSupportsImages: initialModelForm.modelSupportsImages,
        defaultHaikuModel: haikuModel,
        defaultHaikuSupportsImages: initialModelForm.haikuSupportsImages,
        defaultSonnetModel: sonnetModel || selectedModel,
        defaultSonnetSupportsImages: initialModelForm.sonnetSupportsImages,
        defaultOpusModel: opusModel,
        defaultOpusSupportsImages: initialModelForm.opusSupportsImages,
      }
      const existingConfiguredProviders = snapshot.settings.providers.filter(providerHasCredential)
      const nextProviders = existingConfiguredProviders.some((provider) => provider.id === configuredProvider.id)
        ? existingConfiguredProviders.map((provider) =>
            provider.id === configuredProvider.id ? configuredProvider : provider,
          )
        : [configuredProvider, ...existingConfiguredProviders]
      const activeId = configuredProvider.id

      const nextSnapshot = await window.claudeChat.saveSettings({
        configSource: 'settings',
        activeProviderId: activeId,
        activeAnthropicModel: selectedModel,
        providers: nextProviders,
      })
      window.dispatchEvent(new CustomEvent(CLAUDE_AGENT_SETTINGS_CHANGED_EVENT, { detail: nextSnapshot }))
      applyInitialModelSnapshot(nextSnapshot)
      setInitialModelStatus(t('shell.initModelSaved'))
      return true
    } catch (error) {
      setInitialModelStatus(error instanceof Error ? error.message : String(error))
      return false
    } finally {
      setInitialModelBusy(false)
    }
  }, [applyInitialModelSnapshot, initialModelEnabled, initialModelForm, t])

  const saveProjectSettings = useCallback(async (command: ConfigureProject, develop: boolean, modelChange?: { pick?: ChatModelPick }) => {
    if (projectSettings?.initialPath !== undefined && !(await saveInitialModelSettings())) {
      throw new Error(t('shell.initModelBridgeUnavailable'))
    }
    await workspaceCommandClient.flushPreferences()
    const result = await workspaceCommandClient.submit(command, { preserveSelection: false })
    if (!result.ok) {
      setWorkspaceSaveError(previous => previous === result.message ? '' : previous)
      throw new Error(result.message)
    }
    if (modelChange) {
      // 只向主进程确认过的主目录保存偏好，不触碰 Agent 开关或项目文档。
      const savedProject = result.workspace.projects.find(item => item.id === (result.projectId ?? command.projectId))
      const saved = savedProject && await window.desktop?.saveAgentModeSettings?.(savedProject.path, {
        projectModelPick: modelChange.pick,
      }).catch(() => undefined)
      if (!savedProject || !saved?.ok || !sameModelPick(saved.settings.projectModelPick, modelChange.pick)) {
        // 新项目已经创建。重试针对原项目，避免再次提交新建命令或开始开发。
        if (savedProject) setProjectSettings({ project: savedProject, develop })
        throw new Error(t('workspace.projectModelSaveFailed'))
      }
      setProjectHomeDraftModelPick(savedProject.id, undefined)
      window.dispatchEvent(new CustomEvent('agentos:project-agent-settings-changed', {
        detail: { projectPath: savedProject.path, projectModelPickChanged: true },
      }))
    }
    setProjectSettings(undefined)
    setSelectedProjectSkill(null)
    setHomeModeResetKey(value => value + 1)
    goHome()
    if (result.projectId) {
      if (develop) setPendingDeveloper(result.projectId)
      void refreshProjectChatSnapshot(result.projectId)
    }
  }, [goHome, projectSettings, refreshProjectChatSnapshot, saveInitialModelSettings, setProjectHomeDraftModelPick, t, workspaceCommandClient])

  const importCollectionProject = useCallback(async (
    command: ConfigureProject,
    options: { preserveSelection: boolean },
  ) => {
    await workspaceCommandClient.flushPreferences()
    const result = await workspaceCommandClient.submit(command, { preserveSelection: options.preserveSelection })
    if (!result.ok) {
      setWorkspaceSaveError(previous => previous === result.message ? '' : previous)
      throw new Error(result.message)
    }
    if (!options.preserveSelection) {
      setSelectedProjectSkill(null)
      setHomeModeResetKey(value => value + 1)
      goHome()
    }
    if (result.projectId) {
      void refreshProjectChatSnapshot(result.projectId)
    }
  }, [goHome, refreshProjectChatSnapshot, workspaceCommandClient])

  const startInitialSetup = useCallback(
    async (event: ReactFormEvent<HTMLFormElement>) => {
      event.preventDefault()
      if (!initialProjectPath.trim()) {
        setInitialModelStatus(t('shell.initProjectRequired'))
        return
      }
      const saved = await saveInitialModelSettings()
      if (!saved) return
      // The shared workspace error notice is not rendered on this screen, so
      // a refused create must be surfaced in the setup status line itself.
      const result = await createProjectFromExistingPath(initialProjectPath)
      if (result && !result.ok) setInitialModelStatus(result.message)
    },
    [createProjectFromExistingPath, initialProjectPath, saveInitialModelSettings, t],
  )

  // --- OS tray: default locale once + wire menu actions (new thread / open project) / 系统托盘：初始化语言并绑定新建会话与打开项目 ---

  useEffect(() => {
    void window.desktop?.syncTrayLocale?.(getInitialLocale())
  }, [])

  useEffect(() => {
    const onWorkspaceCleared = () => {
      handleWorkspaceCleared()
    }
    window.addEventListener(CHAT_WORKSPACE_CLEARED_EVENT, onWorkspaceCleared)
    return () => window.removeEventListener(CHAT_WORKSPACE_CLEARED_EVENT, onWorkspaceCleared)
  }, [handleWorkspaceCleared])

  useEffect(() => {
    const subscribe = window.desktop?.onTrayMenuAction
    if (!subscribe) return
    return subscribe((action) => {
      if (!chatWorkspace) return
      if (action === 'new-thread') {
        createThreadInProject()
      } else if (action === 'open-project') {
        void createProject('existing')
      }
    })
  }, [chatWorkspace, createProject, createThreadInProject])

  // --- Home plugin tasks: mirror background threads opened from the panel / 首页插件任务：同步面板打开的后台线程 ---

  const ensureTaskRunThread = useCallback(
    (event: HomePluginTaskEvent) => {
      if (!event.thread) return
      updateChatWorkspace((prev) =>
        workspaceSession.ensureTaskRunThread(prev, {
          projectPath: event.projectPath,
          slug: event.slug,
          title: event.task.mode === 'agent' ? '执行agent' : `执行${event.task.title}`,
          thread: event.thread!,
        }),
      )
    },
    [updateChatWorkspace, workspaceSession],
  )

  useEffect(() => {
    const subscribe = window.desktop?.onHomePluginTaskEvent
    if (!subscribe) return
    return subscribe((event) => {
      ensureTaskRunThread(event)
    })
  }, [ensureTaskRunThread])

  const archiveThread = useCallback(
    async (threadId: string) => {
      const target = chatWorkspaceRef.current?.threads.find((thread) => thread.id === threadId)
      if (!target || target.archivedAt) return false
      const wasActive = chatWorkspaceRef.current?.activeThreadId === threadId

      if (projectChatReadinessRef.current === 'legacy') {
        // Revision 1 behavior, unchanged.
        if (target.purpose === 'task-run' && target.homePluginSlug) {
          const project = chatWorkspaceRef.current?.projects.find((item) => item.id === target.projectId)
          if (project?.path && window.desktop?.stopTaskHomePlugin) {
            try {
              await window.desktop.stopTaskHomePlugin(project.path, target.homePluginSlug, target.id)
            } catch {
              /* stop is best-effort when archiving a running task */
            }
          }
        } else if (target.purpose === 'skill-run') {
          const requestId = threadRunStatesRef.current[target.id]?.requestId
          if (requestId && !requestId.startsWith('pending-') && window.claudeChat) {
            try {
              await window.claudeChat.cancel(requestId)
            } catch {
              /* stop is best-effort when archiving a running Skill */
            }
          }
        }
        updateChatWorkspace((prev) => workspaceSession.archiveThread(prev, threadId))
        setSelectedProjectSkill(null)
        if (wasActive) goHome()
        return true
      }

      // Main owns the durable archive; no implicit cancel, and a busy thread is
      // refused rather than silently orphaning its run.
      const archived = await threadIntentClient.archive(target.projectId, threadId)
      if (!archived) return false
      await refreshProjectChatSnapshot(target.projectId)
      setSelectedProjectSkill(null)
      // Only the archived thread's own selection may move.
      if (wasActive) goHome()
      return true
    },
    [goHome, refreshProjectChatSnapshot, threadIntentClient, updateChatWorkspace, workspaceSession],
  )

  /**
   * Busy is a snapshot fact in broker mode. Legacy keeps its own `task-run`
   * confirm flow, so this reports false there.
   */
  const isThreadBusy = useCallback((threadId: string) => {
    if (projectChatReadiness === 'legacy') return false
    const thread = chatWorkspaceRef.current?.threads.find((item) => item.id === threadId)
    if (!thread) return false
    return isProjectThreadBusy(projectChatSnapshotStore.get(thread.projectId), threadId)
  }, [projectChatReadiness, projectChatSnapshotStore])

  const toggleThreadPinned = useCallback(async (threadId: string, pinned?: boolean) => {
    const target = chatWorkspaceRef.current?.threads.find((thread) => thread.id === threadId)
    if (!target || target.archivedAt) return false
    if (pinned === Boolean(target.pinnedAt)) return true
    if (projectChatReadinessRef.current === 'legacy') {
      updateChatWorkspace((prev) => workspaceSession.toggleThreadPinned(prev, threadId))
      return true
    }
    // Explicit boolean target so a retry cannot flip twice.
    return threadIntentClient.setPinned(target.projectId, threadId, pinned ?? !target.pinnedAt)
  }, [threadIntentClient, updateChatWorkspace, workspaceSession])

  const toggleProjectPinned = useCallback(async (projectId: string, desired?: boolean) => {
    // Explicit target value: a toggle intent would flip twice on a retry.
    const pinned = desired ?? !chatWorkspaceRef.current?.projects.find((project) => project.id === projectId)?.pinnedAt
    const result = await workspaceCommandClient.submit({ type: 'project.setPinned', projectId, pinned })
    return result.ok
  }, [workspaceCommandClient])

  const reorderProject = useCallback((projectId: string, targetProjectId: string, position: 'before' | 'after') => {
    void workspaceCommandClient.submit({ type: 'project.reorder', projectId, targetProjectId, position })
  }, [workspaceCommandClient])

  // Preferences stay optimistic for responsiveness and are merged into one
  // debounced Main command; the flush on unmount keeps the last toggle.
  const toggleSidebarCollapsed = useCallback(() => {
    const current = chatWorkspaceRef.current
    if (!current) return
    const next = !current.sidebarPrefs.collapsed
    const updated = { ...current, sidebarPrefs: { ...current.sidebarPrefs, collapsed: next } }
    chatWorkspaceRef.current = updated
    setChatWorkspace(updated)
    workspaceCommandClient.queuePreferences({ sidebarCollapsed: next })
  }, [workspaceCommandClient])

  const setSidebarCollapsedState = useCallback((collapsed: boolean) => {
    const current = chatWorkspaceRef.current
    if (current && current.sidebarPrefs.collapsed !== collapsed) toggleSidebarCollapsed()
  }, [toggleSidebarCollapsed])

  const toggleSidebarProjectCollapsed = useCallback((projectId: string) => {
    const current = chatWorkspaceRef.current?.sidebarPrefs.collapsedProjectIds ?? []
    const next = current.includes(projectId) ? current.filter((id) => id !== projectId) : [...current, projectId]
    updateChatWorkspace((prev) => ({ ...prev, sidebarPrefs: { ...prev.sidebarPrefs, collapsedProjectIds: next } }))
    workspaceCommandClient.queuePreferences({ collapsedProjectIds: next })
  }, [updateChatWorkspace, workspaceCommandClient])

  const removeProject = useCallback(
    async (projectId: string) => {
      const projectDefinition = chatWorkspaceRef.current?.runtimeDefinitions.find((definition) => definition.owner.kind === 'project' && definition.owner.projectId === projectId)
      const wasActive = chatWorkspaceRef.current?.activeProjectId === projectId
      const result = await workspaceCommandClient.submit(
        { type: 'project.remove', projectId },
        { preserveSelection: !wasActive },
      )
      if (!result.ok) return
      if (projectDefinition) {
        const consumerId = `project-home:${projectId}:${projectRuntimeState.mountId}`
        void window.desktop?.releaseRuntime?.(projectDefinition.id, consumerId)
        void window.desktop?.stopRuntime?.(projectDefinition.id, 'last-consumer')
      }
      void window.desktop?.resetRuntimePreviewLayout?.(projectId)
      setSelectedProjectSkill((current) => (current?.projectId === projectId ? null : current))
      goHome()
    },
    [goHome, projectRuntimeState.mountId, workspaceCommandClient],
  )

  const revealProjectInFileManager = useCallback((projectPath: string) => {
    void window.desktop?.showItemInFolder?.(projectPath)
  }, [])

  const relocateProject = useCallback(
    async (projectId: string) => {
      const project = chatWorkspaceRef.current?.projects.find(item => item.id === projectId)
      if (project?.space && window.desktop?.projectApp) {
        setProjectSettings({ project })
        return
      }
      let value: string | undefined
      if (window.desktop?.pickProjectDirectory) {
        value = (await window.desktop.pickProjectDirectory())?.trim()
      } else {
        value = window.prompt(t('project.promptExistingPath'), '')?.trim()
      }
      if (!value) return

      await workspaceCommandClient.submit({ type: 'project.relocate', projectId, path: value })
    },
    [t, workspaceCommandClient],
  )

  const hideProjectSkill = useCallback((projectId: string, skillPath: string) => {
    setHiddenSkillPathsByProject((prev) => {
      const existing = prev[projectId] ?? []
      if (existing.includes(skillPath)) return prev
      const next = { ...prev, [projectId]: [...existing, skillPath] }
      writeHiddenSkillPathsMap(next)
      return next
    })
    setSelectedProjectSkill((current) =>
      current?.projectId === projectId && current.path === skillPath ? null : current,
    )
  }, [])

  const selectProjectSkill = useCallback((projectId: string, skill: Omit<SelectedProjectSkill, 'projectId'>) => {
    setRecent(undefined)
    setSelectedProjectSkill({ ...skill, projectId })
  }, [])

  const handleThreadPromptSubmit = useCallback((threadId: string, prompt: string) => {
    setSelectedProjectSkill(null)
    updateChatWorkspace((prev) =>
      workspaceSession.markPromptSubmitted(
        prev,
        threadId,
        prompt,
        defaultThreadTitleSet,
        t('thread.newThreadTitle'),
        (id) => threadChatStore.read(id).items.some((item) => item.type === 'message' && item.role === 'user'),
      ),
    )
  }, [updateChatWorkspace, t, workspaceSession])

  // --- Read CSS length tokens, clamp sidebar, persist user width / 读取 CSS 长度 token、夹紧侧栏宽度并持久化用户宽度 ---

  const readCssPxVar = useCallback((name: string, fallback: number): number => {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    const n = Number.parseFloat(raw)
    return Number.isFinite(n) ? n : fallback
  }, [])

  const clampSidebarWidth = useCallback(
    (px: number): number => {
      const body = appBodyRef.current
      if (!body) return px
      const min = readCssPxVar('--width-sidebar-min', 160)
      const bodyW = body.getBoundingClientRect().width
      const max = Math.max(min, bodyW * SIDEBAR_MAX_RATIO)
      return Math.min(max, Math.max(min, px))
    },
    [readCssPxVar],
  )

  const applySidebarWidthPx = useCallback(
    (px: number) => {
      const body = appBodyRef.current
      if (!body) return
      const clamped = clampSidebarWidth(px)
      body.style.setProperty('--sidebar-user-width', `${clamped}px`)
      try {
        localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(Math.round(clamped)))
      } catch {
        /* 私密模式或禁用存储时忽略 / Ignore when storage is blocked (private mode, etc.) */
      }
    },
    [clampSidebarWidth],
  )

  const handleWindowResize = useCallback(() => {
    if (sidebarCollapsed || !appBodyRef.current) return
    const width = Number.parseFloat(
      getComputedStyle(appBodyRef.current).getPropertyValue('--sidebar-current-width').trim(),
    )
    if (Number.isFinite(width)) applySidebarWidthPx(width)
  }, [applySidebarWidthPx, sidebarCollapsed])

  const openSettingsCategory = useCallback(
    (category: SettingsCategoryId) => {
      void setActiveLocalAppPreviewVisible(false)
      flushSync(() => {
        setRecent(undefined)
        setActiveViewId('settings')
        setSettingsCategory(category)
      })

      const nextHash = `settings/${category}`
      const currentHash = window.location.hash.replace(/^#\/?/, '')
      if (currentHash !== nextHash) {
        window.location.hash = nextHash
      }
    },
    [setActiveLocalAppPreviewVisible],
  )

  useEffect(() => window.desktop?.onGeminiLiveRequest?.(request => {
    if (request.type !== 'settings') return
    openSettingsCategory('skills')
    requestKeyFocus()
  }), [openSettingsCategory])

  const navigateAppView = useCallback(
    (view: Exclude<AppViewId, 'settings'>) => {
      flushSync(() => {
        setRecent(undefined)
        setActiveViewId(view)
      })

      const nextHash = view === 'home' ? '' : view
      const currentHash = window.location.hash.replace(/^#\/?/, '')
      if (currentHash !== nextHash) {
        window.location.hash = nextHash
      }
    },
    [],
  )

  // --- 应用内视图导航历史（支撑左上角前进/后退键在项目、对话、技能、工作台标签与设置间切换）---

  const isNavigationEntryValid = useCallback(
    (entry: AppNavigationEntry): boolean => {
      if (entry.kind === 'settings' || entry.kind === 'memory' || entry.kind === 'weixin') return true
      const workspace = chatWorkspace
      if (!workspace) return false
      if (entry.kind === 'workspace-tab') {
        return workspace.workspaceTabs.some((tab) => tab.id === entry.tabId)
      }
      if (entry.kind === 'project-skill') {
        if (!workspace.projects.some((project) => project.id === entry.projectId)) return false
        const hidden = hiddenSkillPathsByProject[entry.projectId] ?? []
        return !hidden.includes(entry.skill.path)
      }
      if (entry.kind === 'thread') {
        return workspace.threads.some((thread) => thread.id === entry.threadId && !thread.archivedAt)
      }
      return workspace.projects.some((project) => project.id === entry.projectId)
    },
    [chatWorkspace, hiddenSkillPathsByProject],
  )

  const currentNavigationEntry = useMemo<AppNavigationEntry | null>(() => {
    if (!chatWorkspace) return null
    if (activeViewId === 'memory') return { kind: 'memory' }
    if (activeViewId === 'weixin') return { kind: 'weixin' }
    if (activeViewId === 'settings') {
      return { kind: 'settings', category: settingsCategory }
    }
    if (chatWorkspace.activeWorkspaceTabId) {
      return { kind: 'workspace-tab', tabId: chatWorkspace.activeWorkspaceTabId }
    }
    if (selectedProjectSkill) {
      return { kind: 'project-skill', projectId: selectedProjectSkill.projectId, skill: selectedProjectSkill }
    }
    if (chatWorkspace.activeThreadId) {
      const thread = chatWorkspace.threads.find((item) => item.id === chatWorkspace.activeThreadId)
      return {
        kind: 'thread',
        projectId: thread?.projectId ?? chatWorkspace.activeProjectId,
        threadId: chatWorkspace.activeThreadId,
      }
    }
    if (chatWorkspace.activeProjectId) {
      return { kind: 'project', projectId: chatWorkspace.activeProjectId }
    }
    return null
  }, [activeViewId, chatWorkspace, selectedProjectSkill, settingsCategory])

  useEffect(() => {
    if (!currentNavigationEntry) return
    setNavigationHistory((prev) => pushAppNavigationEntry(prev, currentNavigationEntry))
  }, [currentNavigationEntry])

  const canBack = useMemo(
    () => canNavigateAppHistory(navigationHistory, 'back', isNavigationEntryValid),
    [isNavigationEntryValid, navigationHistory],
  )
  const canForward = useMemo(
    () => canNavigateAppHistory(navigationHistory, 'forward', isNavigationEntryValid),
    [isNavigationEntryValid, navigationHistory],
  )

  const applyNavigationEntry = useCallback(
    (entry: AppNavigationEntry) => {
      if (entry.kind === 'memory') { navigateAppView('memory'); return }
      if (entry.kind === 'weixin') { navigateAppView('weixin'); return }
      if (entry.kind === 'settings') {
        openSettingsCategory(entry.category)
        return
      }
      if (entry.kind === 'workspace-tab') {
        if (activeWorkspaceTab?.id !== entry.tabId) void setActiveLocalAppPreviewVisible(false)
        setActiveViewId('home')
        setSelectedProjectSkill(null)
        updateChatWorkspace((prev) =>
          prev.workspaceTabs.some((tab) => tab.id === entry.tabId)
            ? { ...prev, activeWorkspaceTabId: entry.tabId, activeLocalAppTabId: entry.tabId, activeThreadId: '' }
            : prev,
        )
        goHome()
        return
      }
      void setActiveLocalAppPreviewVisible(false)
      setActiveViewId('home')
      if (entry.kind === 'project-skill') {
        updateChatWorkspace((prev) => workspaceSession.selectProject(prev, entry.projectId))
        setSelectedProjectSkill(entry.skill)
        goHome()
        return
      }
      setSelectedProjectSkill(null)
      if (entry.kind === 'thread') {
        updateThreadCompletionState(entry.threadId, null)
        updateChatWorkspace((prev) => workspaceSession.selectThread(prev, entry.threadId))
        goHome()
        return
      }
      updateChatWorkspace((prev) => workspaceSession.selectProject(prev, entry.projectId))
      goHome()
    },
    [
      activeWorkspaceTab?.id,
      goHome,
      navigateAppView,
      openSettingsCategory,
      setActiveLocalAppPreviewVisible,
      updateChatWorkspace,
      updateThreadCompletionState,
      workspaceSession,
    ],
  )

  const navigateHistory = useCallback(
    (direction: 'back' | 'forward') => {
      const stepped = stepAppNavigationHistory(navigationHistory, direction, isNavigationEntryValid)
      if (!stepped) return
      setNavigationHistory(stepped.history)
      applyNavigationEntry(stepped.entry)
    },
    [applyNavigationEntry, isNavigationEntryValid, navigationHistory],
  )

  const goBack = useCallback(() => {
    if (recent) setRecent(undefined)
    else navigateHistory('back')
  }, [navigateHistory, recent])
  const goForward = useCallback(() => navigateHistory('forward'), [navigateHistory])

  // --- `hashchange` → settings view / hash 变化映射到设置视图 ---

  useEffect(() => {
    const onHash = () => {
      if (viewFromLocation() !== 'home') setRecent(undefined)
      setActiveViewId(viewFromLocation())
      setSettingsCategory(settingsCategoryFromLocation())
    }
    window.addEventListener('hashchange', onHash)
    window.addEventListener('resize', handleWindowResize)
    onHash()
    return () => {
      window.removeEventListener('hashchange', onHash)
      window.removeEventListener('resize', handleWindowResize)
    }
  }, [handleWindowResize])

  // --- On boot, reapply stored sidebar width token / 启动时重新应用已保存的侧栏宽度 ---

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY)
      if (!raw) return
      const n = Number.parseInt(raw, 10)
      if (Number.isFinite(n)) applySidebarWidthPx(n)
    } catch {
      /* 私密模式或禁用存储时忽略 / Ignore when storage is blocked (private mode, etc.) */
    }
  }, [applySidebarWidthPx])

  // --- Splitter drag: pointer capture translates to sidebar width delta / 分割条拖拽：指针捕获映射为侧栏宽度增量 ---

  const handleSidebarPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    if (sidebarCollapsed) return

    event.preventDefault()
    sidebarResizeActive.current = true
    shellRef.current?.classList.add('is-resizing-sidebar')
    const splitter = sidebarSplitterRef.current
    const sidebar = appSidebarRef.current
    const body = appBodyRef.current
    if (!splitter || !sidebar || !body) return

    const startX = event.clientX
    const startWidth = sidebar.getBoundingClientRect().width || readCssPxVar('--width-sidebar-min', 240)

    const onMove = (moveEvent: PointerEvent) => {
      if (!sidebarResizeActive.current) return
      applySidebarWidthPx(startWidth + moveEvent.clientX - startX)
    }
    const onUp = () => {
      sidebarResizeActive.current = false
      shellRef.current?.classList.remove('is-resizing-sidebar')
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    try {
      splitter.setPointerCapture(event.pointerId)
    } catch {
      /* 旧版 Chromium 可能抛错；无捕获时仍可用 mousemove 兜底 / Older Chromium may throw; move handlers still work */
    }
  }

  // --- Title region: settings category vs “project · thread” on home / 标题区：设置分类与首页「项目 · 线程」---

  const workspaceTitle = useMemo(() => {
    if (activeRuntimeDefinition && activeWorkspaceTab) return activeWorkspaceTab.title || activeRuntimeDefinition.name
    if (activeViewId === 'settings') return t(settingsWorkspaceTitleKey(settingsCategory))
    if (activeViewId === 'home') {
      const projectName = activeProject?.name.trim()
      const threadTitle = activeThread?.title.trim()
      if (projectName && threadTitle) return `${projectName} · ${threadTitle}`
      if (projectName) return projectName
    }
    return t(VIEW_HEADING_KEYS[activeViewId])
  }, [activeRuntimeDefinition, activeWorkspaceTab, activeProject?.name, activeThread?.title, activeViewId, settingsCategory, t])

  // --- Render gates: wait for data; empty workspace CTA; guard missing project / 渲染门控：等待数据；空工作区引导；缺少项目则短路 ---

  if (!chatWorkspace) {
    return null
  }

  // 全局密钥不依赖项目，首次运行还没选目录时，也允许从命令窗直接完成配置。
  if (!activeProject && activeViewId === 'settings' && settingsCategory === 'skills') {
    return <div className="app-shell app-shell-empty is-shell-settings" id="app-shell">
      <div className="app-shell-empty__panel no-drag live-first-run">
        <button className="btn btn-ghost" type="button" data-mm-label={t('sidebar.backToApp')}
          onClick={() => navigateAppView('home')}>{t('sidebar.backToApp')}</button>
        <Suspense fallback={null}>
          <GeneralSettings showWorkbench={showWorkbenchInSidebar} onShowWorkbenchChange={updateShowWorkbenchInSidebar}
            enabled={showProjectSkillsInSidebar} onEnabledChange={updateShowProjectSkillsInSidebar} />
        </Suspense>
      </div>
    </div>
  }

  const userProjects = chatWorkspace.projects.filter(p => !isBotHome(p.id))
  const pairingDialog = <AgentOSPairingDialog pairing={pendingPairing} projects={userProjects} />
  const initialProjectComplete = Boolean(initialProjectPath.trim())
  const initialSetupReady = initialProjectComplete && !initialModelBusy
  const initialChecking = initialCatalog === undefined || initialCatalog?.checking
  const initialNeedsTool = !initialChecking && !initialCatalog?.rows.length
  const initialTarget = toolSetupTarget(initialCatalog?.cli)
  const initialTool = initialCatalog?.cli.backends[initialTarget]
  const initialNextStep = initialTool?.nativeIssue === 'login' ? t('chat.signInToChat', { tool: backendDisplayName(initialTarget) })
    : initialTool?.nativeIssue === 'connection' ? t('chat.reconnectToChat', { tool: backendDisplayName(initialTarget) })
    : initialTool?.installed && !initialTool.enabled ? t('settings.cli.enable', { name: backendDisplayName(initialTarget) })
    : t('shell.initInstallTool')
  const initialSubmitLabel = initialModelBusy ? t('shell.initModelSaving')
    : initialNeedsTool && !initialModelEnabled ? t('shell.initBrowse') : t('shell.initSubmit')
  const initialProjectName = initialProjectPath ? pathBasename(initialProjectPath, t('shell.initProjectFolderTitle')) : ''
  const initialModelSummary = buildInitialModelSummary(initialModelForm)
  const initialProviderSelectValue = !initialModelEnabled
    ? INITIAL_PROVIDER_SKIP_VALUE
    : initialModelForm.presetId || INITIAL_PROVIDER_CUSTOM_VALUE
  const selectedInitialProviderPreset = initialModelEnabled && initialModelForm.presetId
    ? initialProviderPresets.find((preset) => preset.id === initialModelForm.presetId)
    : undefined
  const initialProviderSelectMeta = !initialModelEnabled
    ? initialModelSummary
      ? t('shell.initModelCurrentConfig', { summary: initialModelSummary })
      : t('shell.initModelSkipMeta')
    : selectedInitialProviderPreset
      ? selectedInitialProviderPreset.baseUrl
      : t('settings.models.customProviderMeta')
  const initialModelUsesCustomProvider = initialModelEnabled && !initialModelForm.presetId
  const initialModelRows = [
    {
      key: 'primary',
      label: t('settings.models.fieldPrimary'),
      hint: t('settings.models.fieldPrimaryHint'),
      inputId: 'init-model-primary',
      field: 'model' as const,
      value: initialModelForm.model,
      supportField: 'modelSupportsImages' as const,
      supportsImages: initialModelForm.modelSupportsImages,
    },
    {
      key: 'haiku',
      label: t('settings.models.fieldHaiku'),
      hint: t('settings.models.fieldHaikuHint'),
      inputId: 'init-model-haiku',
      field: 'haikuModel' as const,
      value: initialModelForm.haikuModel,
      supportField: 'haikuSupportsImages' as const,
      supportsImages: initialModelForm.haikuSupportsImages,
    },
    {
      key: 'sonnet',
      label: t('settings.models.fieldSonnet'),
      hint: t('settings.models.fieldSonnetHint'),
      inputId: 'init-model-sonnet',
      field: 'sonnetModel' as const,
      value: initialModelForm.sonnetModel,
      supportField: 'sonnetSupportsImages' as const,
      supportsImages: initialModelForm.sonnetSupportsImages,
    },
    {
      key: 'opus',
      label: t('settings.models.fieldOpus'),
      hint: t('settings.models.fieldOpusHint'),
      inputId: 'init-model-opus',
      field: 'opusModel' as const,
      value: initialModelForm.opusModel,
      supportField: 'opusSupportsImages' as const,
      supportsImages: initialModelForm.opusSupportsImages,
    },
  ]

  const returnedSession = editorNotice?.runtimeScopeId ? runtimeDevelopmentStates[editorNotice.runtimeScopeId] : undefined
  const editorFeedback = editorNotice && activeViewId === 'home' && (!returnedSession || returnedSession.developmentGeneration === editorNotice.developmentGeneration) ? (
    <div className="runtime-workbench-updating" data-testid="runtime-return-notice" role="status">
      {editorNotice.name && `${editorNotice.name} · `}
      {returnedSession && (editorNotice.status === 'finishing' || returnedSession.errorCode)
        ? runtimeDevelopmentStatus(t, returnedSession).message
        : t(editorNotice.status === 'ended' ? 'runtime.developmentEnded' : editorNotice.status === 'stale' ? 'runtime.developmentStale'
          : editorNotice.status === 'finishing' ? 'runtime.developmentEnding' : 'runtime.developmentLiveUnavailable')}
      <button type="button" className="btn btn-ghost" data-mm-label={t('runtime.done')} onClick={() => setEditorNotice(undefined)}>{t('runtime.done')}</button>
    </div>
  ) : null
  const runtimeFeedback = runtimeDevelopmentConflict
    ? <RuntimeDevelopmentConflictNotice conflict={runtimeDevelopmentConflict} onFocus={() => void focusRuntimeDevelopmentConflict()} />
    : editFailure ? <div className="workspace-save-error workbench-action-error" data-testid="workbench-action-error" role="alert">
      <span>{editFailure.message}</span>
      {editFailure.retry ? <button type="button" data-mm-label={t('runtime.retry')} onClick={editFailure.retry}>{t('runtime.retry')}</button> : null}
      <button type="button" data-mm-label={t('runtime.done')} onClick={() => setEditFailure(undefined)}>{t('runtime.done')}</button>
    </div> : null

  const workbenchDialogs = <>
    {projectSettings && <ProjectSettingsDialog
      {...projectSettings}
      projects={userProjects}
      canDevelop={runtimeDevelopmentEnabled}
      onClose={() => setProjectSettings(undefined)}
      onSave={saveProjectSettings}
      onImportItem={importCollectionProject}
    />}
    <RuntimeOnboardingDialog
      inspect={localAppInspect}
      chooserOpen={localAppChooserOpen}
      relocating={Boolean(relocatingId)}
      existingDefinitions={chatWorkspace.runtimeDefinitions.filter((definition) => definition.owner.kind === 'workspace')}
      busy={localAppDialogBusy}
      error={localAppDialogError}
      onCancel={() => { setLocalAppInspect(null); setLocalAppChooserOpen(false); setRelocatingId(null); setLocalAppDialogError('') }}
      onChooseNew={() => { void inspectLocalApp() }}
      onOpenExisting={(definition) => void busyDialog(() => openExistingLocalApp(definition))}
      onTrust={(definition) => void trustAndCreateLocalApp(definition)}
    />
    {runtimeDetailsTab && runtimeDetailsDefinition ? <RuntimeDetailsDialog
      tab={runtimeDetailsTab}
      definition={runtimeDetailsDefinition}
      editing={!!runtimeDetailsDevelopment && runtimeDetailsDevelopment.phase !== 'closed'}
      runtime={runtimeStates[runtimeDetailsDefinition.id] ?? null}
      onClose={() => setRuntimeDetailsTabId(null)}
      onRestart={() => { setRuntimeDetailsTabId(null); restartLocalApp(runtimeDetailsDefinition.id) }}
      onStop={() => { setRuntimeDetailsTabId(null); stopLocalApp(runtimeDetailsDefinition.id) }}
      onServeOverrideChange={window.desktop?.setRuntimeServeOverride ? (next) => {
        const definitionId = runtimeDetailsDefinition.id
        void window.desktop?.setRuntimeServeOverride?.(definitionId, next)
          .then((runtime) => { if (runtime) setRuntimeStates((current) => mergeAcceptedRuntime(current, runtime)) })
          .catch((error: unknown) => {
            const conflict = parseRuntimeRootConflict(error)
            if (conflict) setRuntimeDevelopmentConflict(conflict)
          })
      } : undefined}
    /> : null}
  </>

  if (!activeProject && activeViewId === 'memory') {
    return <div className="app-shell" id="app-shell"><main className="memory-standalone">
      <button className="btn btn-ghost no-drag" type="button" data-mm-label={t('sidebar.backToApp')}
        onClick={() => navigateAppView('home')}>{t('sidebar.backToApp')}</button>
      <MemoryPage />
    </main></div>
  }
  const openingMcp = activeViewId === 'settings' && settingsCategory === 'mcp'
  if (!activeProject && !activeWorkspaceTab && activeViewId === 'settings' && settingsCategory === 'general') {
    return <div className="app-shell app-shell-empty is-shell-settings" id="app-shell">
      <main className="app-shell-empty__panel no-drag workbench-tools">
        <button type="button" className="btn btn-ghost" data-testid="initial-tools-back"
          data-mm-label={t('sidebar.backToApp')} onClick={goHome}>{t('sidebar.backToApp')}</button>
        <Suspense fallback={<p className="app-shell-empty__tools-loading" role="status">{t('chat.loadingModels')}</p>}>
          <WorkbenchToolSettings />
        </Suspense>
      </main>
    </div>
  }
  if (chatWorkspace.projects.length === 0 && chatWorkspace.workspaceTabs.length === 0 && !openingMcp) {
    return (
      <div className="app-shell app-shell-empty" id="app-shell">
        {pairingDialog}
        {workbenchDialogs}
        <form className="app-shell-empty__panel no-drag" onSubmit={(event) => void startInitialSetup(event)}>
          <header className="app-shell-empty__header">
            <span className="app-shell-empty__eyebrow">{t('shell.initEyebrow')}</span>
            <h1>{t('shell.emptyWorkspaceHeading')}</h1>
            <p>{t('shell.emptyWorkspaceBody')}</p>
            <div className="app-shell-empty__shortcuts">
              <button type="button" data-mm-label={t('runtime.firstOpen')} data-testid="workbench-first-open"
                className="btn btn-ghost workbench-first-open" disabled={localAppDialogBusy || initialModelBusy} onClick={openLocalAppEntry}>
                <IconInline name="folder" />{t('runtime.firstOpen')}
              </button>
              <button type="button" className="btn btn-ghost" data-mm-label={t('shell.viewMemory')} onClick={() => navigateAppView('memory')}>{t('shell.viewMemory')}</button>
            </div>
          </header>

          <div className="app-shell-empty__flow" aria-label={t('shell.initFlowAria')}>
            <section className="app-shell-empty__step app-shell-empty__step--project" aria-labelledby="init-project-title">
              <div className="app-shell-empty__step-heading">
                <span className="app-shell-empty__step-index">1</span>
                <div>
                  <h2 id="init-project-title">{t('shell.initProjectTitle')}</h2>
                  <p>{t('shell.initProjectBody')}</p>
                </div>
              </div>
              <button
                type="button"
                className={`app-shell-empty__project-preview${initialProjectComplete ? ' is-selected' : ''}`}
                data-mm-label={t('shell.initProjectFolderTitle')}
                title={initialProjectPath || undefined}
                aria-label={initialProjectName ? t('shell.initProjectFolderTitle') + ' · ' + initialProjectName : undefined}
                data-mm-aliases={initialProjectName ? initialProjectPath : t('shell.initProjectFolderHint')}
                onClick={() => void pickInitialProjectFolder()}
                disabled={initialModelBusy}
              >
                <IconInline name="folder" />
                <div>
                  <strong>{initialProjectName || t('shell.initProjectFolderTitle')}</strong>
                  <span>{initialProjectName ? initialProjectPath : t('shell.initProjectFolderHint')}</span>
                </div>
              </button>
              {window.desktop?.projectApp && <button type="button" className="btn btn-ghost" data-testid="project-add"
                data-mm-label={locale === 'en' ? 'Folders and project home' : '文件夹与项目首页'}
                disabled={initialModelBusy} onClick={() => setProjectSettings({ initialPath: initialProjectPath })}>
                {locale === 'en' ? 'Folders and project home' : '文件夹与项目首页'}
              </button>}
            </section>

            <section className="app-shell-empty__step app-shell-empty__step--model" aria-labelledby="init-model-title">
              <div className="app-shell-empty__step-heading">
                <span className="app-shell-empty__step-index">2</span>
                <div>
                  <h2 id="init-model-title">{t('shell.initModelTitle')}</h2>
                  <p role="status" data-testid="initial-model-count">
                    {initialChecking ? t('chat.loadingModels') : initialCatalog
                      ? t('shell.initModelCount', { count: initialCatalog.rows.length })
                      : t('shell.initModelBridgeUnavailable')}
                  </p>
                  {initialNeedsTool && <p>{t('shell.initModelBody')} {initialNextStep}</p>}
                </div>
              </div>

              <details className="app-shell-empty__provider-select-block">
                <summary data-mm-label={t('shell.initPersonalAccount')}>{t('shell.initPersonalAccount')}</summary>
                <label htmlFor="init-provider-select" className="app-shell-empty__provider-select-label">
                  {t('settings.models.addProviderDialogTitle')}
                </label>
                <div className="app-shell-empty__provider-select-wrap">
                  <select
                    id="init-provider-select"
                    className="app-shell-empty__provider-select"
                    value={initialProviderSelectValue}
                    aria-label={t('shell.initModelPresetAria')}
                    disabled={initialModelBusy}
                    data-mm-label={t('shell.initModelPresetAria')}
                    data-mm-aliases={t('settings.models.addProviderDialogTitle')}
                    data-mm-exposure="value"
                    onChange={(event) => {
                      const value = event.target.value
                      if (value === INITIAL_PROVIDER_SKIP_VALUE) {
                        skipInitialModelSetup()
                        return
                      }
                      if (value === INITIAL_PROVIDER_CUSTOM_VALUE) {
                        chooseInitialCustomProvider()
                        return
                      }
                      const preset = initialProviderPresets.find((item) => item.id === value)
                      if (preset) chooseInitialProviderPreset(preset)
                    }}
                  >
                    <option value={INITIAL_PROVIDER_SKIP_VALUE}>{t('shell.initModelSkipTitle')}</option>
                    {initialProviderPresets.map((preset) => (
                      <option value={preset.id} key={preset.id}>
                        {preset.name}
                      </option>
                    ))}
                    <option value={INITIAL_PROVIDER_CUSTOM_VALUE}>{t('settings.models.customProvider')}</option>
                  </select>
                  <span className="app-shell-empty__provider-select-chevron" aria-hidden="true">
                    <IconInline name="chevron" />
                  </span>
                </div>
                <p className="app-shell-empty__provider-select-meta">{initialProviderSelectMeta}</p>

              {initialModelEnabled ? (
                <>
                  {!initialModelUsesCustomProvider ? (
                    <p className="app-shell-empty__preset-hint">{t('shell.initModelPresetHiddenHint')}</p>
                  ) : null}
                  <div className="settings-group settings-group--provider-fields app-shell-empty__model-fields">
                    {initialModelUsesCustomProvider ? (
                      <div className="settings-field-row">
                        <div className="settings-field-row__meta">
                          <label htmlFor="init-model-provider-name" className="settings-field-row__label">
                            <IconInline name="settings" />
                            {t('settings.models.fieldName')}
                          </label>
                          <p className="settings-field-row__hint">{t('settings.models.fieldNameHint')}</p>
                        </div>
                        <input
                          id="init-model-provider-name"
                          type="text"
                          className="settings-input"
                          autoComplete="off"
                          spellCheck={false}
                          placeholder={t('settings.models.fieldNamePlaceholder')}
                          value={initialModelForm.name}
                          data-mm-label={t('settings.models.fieldName')}
                          data-mm-aliases={t('settings.models.fieldNameHint')}
                          data-mm-exposure="value"
                          onChange={(event) => updateInitialModelField('name', event.target.value)}
                          disabled={initialModelBusy}
                        />
                      </div>
                    ) : null}
                    <div className="settings-field-row">
                      <div className="settings-field-row__meta">
                        <label htmlFor="init-model-api-key" className="settings-field-row__label">
                          <IconInline name="key" />
                          {t('settings.models.fieldApiKey')}
                        </label>
                        {/* <p className="settings-field-row__hint">{t('settings.models.fieldApiKeyHint')}</p> */}
                        {initialModelForm.apiKeyUrl ? (
                          <a
                            className="settings-api-key-link"
                            href={initialModelForm.apiKeyUrl}
                            target="_blank"
                            rel="noreferrer"
                            data-mm-label={t('settings.models.getApiKey')}
                            data-mm-aliases={selectedInitialProviderPreset?.name || initialModelForm.name}
                            onClick={(event) => openInitialModelApiKeyLink(event, initialModelForm.apiKeyUrl)}
                          >
                            {t('settings.models.getApiKey')}
                          </a>
                        ) : null}
                      </div>
                      <input
                        id="init-model-api-key"
                        type="password"
                        className="settings-input"
                        autoComplete="off"
                        spellCheck={false}
                        value={initialModelForm.apiKey}
                        placeholder={initialModelForm.storedProviderId ? t('settings.models.storedKeyHint') : undefined}
                        data-mm-label={t('settings.models.fieldApiKey')}
                        data-mm-sensitive="true"
                        onChange={(event) => updateInitialModelField('apiKey', event.target.value)}
                        disabled={initialModelBusy}
                      />
                    </div>
                    {initialModelUsesCustomProvider ? (
                      <div className="settings-field-row">
                        <div className="settings-field-row__meta">
                          <label htmlFor="init-model-base-url" className="settings-field-row__label">
                            <IconInline name="server" />
                            {t('settings.models.fieldBaseUrl')}
                          </label>
                          <p className="settings-field-row__hint">{t('settings.models.fieldBaseUrlHint')}</p>
                        </div>
                        <input
                          id="init-model-base-url"
                          type="url"
                          className="settings-input"
                          autoComplete="off"
                          spellCheck={false}
                          placeholder={t('shell.initModelBaseUrlPlaceholder')}
                          value={initialModelForm.baseUrl}
                          data-mm-label={t('settings.models.fieldBaseUrl')}
                          data-mm-aliases={t('settings.models.fieldBaseUrlHint')}
                          data-mm-exposure="value"
                          onChange={(event) => updateInitialModelField('baseUrl', event.target.value)}
                          disabled={initialModelBusy}
                        />
                      </div>
                    ) : null}
                    {initialModelUsesCustomProvider ? (
                      <div className="settings-model-map" aria-label={t('settings.models.modelMappingsAria')}>
                        {initialModelRows.map((row) => (
                          <div className="settings-field-row settings-model-row" key={row.key}>
                            <div className="settings-field-row__meta">
                              <label htmlFor={row.inputId} className="settings-field-row__label">
                                <IconInline name="chip" />
                                {row.label}
                              </label>
                              <p className="settings-field-row__hint">{row.hint}</p>
                            </div>
                            <input
                              id={row.inputId}
                              type="text"
                              className="settings-input"
                              autoComplete="off"
                              spellCheck={false}
                              placeholder={t('shell.initModelIdPlaceholder')}
                              value={row.value}
                              data-mm-label={row.label}
                              data-mm-aliases={row.hint}
                              data-mm-exposure="value"
                              onChange={(event) => updateInitialModelField(row.field, event.target.value)}
                              disabled={initialModelBusy}
                            />
                            <label
                              className="settings-model-image-toggle"
                              title={t('settings.models.modelImageToggleTitle', { slot: row.label })}
                            >
                              <span className="settings-model-image-toggle__glyph" aria-hidden="true">
                                <IconInline name="image" />
                              </span>
                              <span className="settings-switch-control">
                                <input
                                  type="checkbox"
                                  className="settings-switch-input"
                                  checked={row.supportsImages}
                                  aria-label={t('settings.models.modelImageToggleAria', { slot: row.label })}
                                  data-mm-label={t('settings.models.modelImageToggleAria', { slot: row.label })}
                                  data-mm-aliases={t('settings.models.modelImageToggleTitle', { slot: row.label })}
                                  data-mm-exposure="value"
                                  onChange={(event) => updateInitialModelField(row.supportField, event.target.checked)}
                                  disabled={initialModelBusy}
                                />
                                <span className="settings-switch-track" aria-hidden="true">
                                  <span className="settings-switch-thumb" />
                                </span>
                              </span>
                            </label>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </>
              ) : null}
              </details>
            </section>
          </div>

          <footer className="app-shell-empty__footer">
            <p className="app-shell-empty__status" role="status">
              {initialModelStatus || t(initialChecking ? 'shell.initModelLoading' : 'shell.initModelIdle')}
            </p>
            {initialNeedsTool && <button type="button" data-testid="initial-connect-tool"
              className="btn btn-primary" data-mm-label={t('chat.connectTool')} disabled={initialModelBusy}
              onClick={() => { window.location.hash = 'settings/general/' + initialTarget }}>{t('chat.connectTool')}</button>}
            <button type="submit" className={`btn ${initialNeedsTool ? 'btn-ghost' : 'btn-primary'} app-shell-empty__submit`}
              disabled={!initialSetupReady} data-mm-label={initialSubmitLabel}>
              <IconInline name="check" />
              <span>{initialSubmitLabel}</span>
            </button>
          </footer>
        </form>
      </div>
    )
  }

  if (!activeProject) {
    // A site opened before first-run setup still has a route back from the AI
    // window's “Manage tools”. Settings and credentials stay in the main window.
    if (activeWorkspaceTab && activeViewId === 'settings' && settingsCategory === 'general') {
      return <div className="app-shell app-shell-empty is-shell-settings" id="app-shell">
        <main className="app-shell-empty__panel no-drag workbench-tools">
          <button type="button" className="btn btn-ghost" data-testid="workbench-tools-back"
            data-mm-label={t('runtime.backToWorkbench')} onClick={leaveSettings}>{t('runtime.backToWorkbench')}</button>
          <Suspense fallback={<p role="status">{t('runtime.connecting')}</p>}>
            <WorkbenchToolSettings />
          </Suspense>
        </main>
      </div>
    }
    if (activeWorkspaceTab && activeRuntimeDefinition && activeViewId === 'home') {
      const localTabs = chatWorkspace.workspaceTabs
      return (
        <div className={`app-shell${isWindows ? ' is-platform-win32' : ''}`} id="app-shell">
          {pairingDialog}
          <div className="app-body">
            <WorkspaceSaveErrorNotice error={workspaceSaveError} retrying={workspaceSaveRetrying} onRetry={() => void retryWorkspaceSave()} retryLabel={t('runtime.retryWorkspaceSave')} />
            {runtimeFeedback}
            <RuntimeOnlySidebar
              tabs={localTabs}
              notices={workbenchNotices}
              activeTabId={activeWorkspaceTab.id}
              onNew={() => { void openLocalAppEntry() }}
              onAddProject={() => void createProject('existing')}
              onDetails={setRuntimeDetailsTabId}
              onSelect={selectWorkspaceTab}
              onClose={(tabId) => { void closeLocalAppTab(tabId) }}
              onRename={renameLocalAppTab}
            />
            <main className="app-main local-app-only-main" role="main">
              <RuntimeWorkspace
                tab={activeWorkspaceTab}
                definition={activeRuntimeDefinition}
                runtime={runtimeStates[activeRuntimeDefinition.id] ?? null}
                onRetry={() => startLocalApp(activeRuntimeDefinition.id)}
                onRestart={() => restartLocalApp(activeRuntimeDefinition.id)}
                onStop={() => stopLocalApp(activeRuntimeDefinition.id)}
                onReload={() => reloadLocalAppPreview(activeWorkspaceTab.id, activeRuntimeDefinition.id)}
                onRelocate={() => relocateLocalApp(activeRuntimeDefinition.id)}
                onBuild={() => buildLocalApp(activeRuntimeDefinition.id)}
                onCancelBuild={() => cancelLocalAppBuild(activeRuntimeDefinition.id, runtimeStates[activeRuntimeDefinition.id]?.buildId)}
                runtimeDevelopment={activeWorkspaceRuntimeDevelopment}
                onResumeDevelopment={runtimeDevelopmentEnabled ? () => resumeEditor({ kind: 'workspace-runtime', workspaceTabId: activeWorkspaceTab.id }) : undefined}
                onRepair={runtimeDevelopmentEnabled ? kind => runRuntimeDevelopmentAction({ kind: 'workspace-runtime', workspaceTabId: activeWorkspaceTab.id }, undefined, kind) : undefined}
                onDevelopmentAction={runtimeDevelopmentEnabled ? () => void runRuntimeDevelopmentAction({ kind: 'workspace-runtime', workspaceTabId: activeWorkspaceTab.id }, activeWorkspaceRuntimeDevelopment) : undefined}
              />
            </main>
          </div>
          {editorFeedback}
          {workbenchDialogs}
        </div>
      )
    }
    if (activeViewId === 'settings' && settingsCategory === 'mcp') {
      return (
        <div className={`app-shell${isWindows ? ' is-platform-win32' : ''} is-shell-settings`} id="app-shell">
          {pairingDialog}
          <div className="app-body">
            <WorkspaceSaveErrorNotice error={workspaceSaveError} retrying={workspaceSaveRetrying} onRetry={() => void retryWorkspaceSave()} retryLabel={t('runtime.retryWorkspaceSave')} />
            {runtimeFeedback}
            <div className="app-workspace">
              <div className="app-workspace-top-drag draggable" aria-hidden />
              <div className="app-workspace-content">
                <main className="app-main" role="main">
                  <section
                    className="app-main-inner settings-page settings-page--mcp"
                    id="panel-settings-mcp"
                    data-testid="global-mcp-settings-page"
                    aria-hidden={false}
                  >
                    <header className="settings-page-header">
                      <h1 className="app-main-heading">{t('settings.mcp.pageTitle')}</h1>
                      <p className="settings-lede">{t('settings.mcp.pageLede')}</p>
                    </header>
                    <div className="settings-mcp-empty mcp-project-entry" data-testid="mcp-settings-no-project-empty" role="status">
                      <strong>{t('settings.mcp.noActiveProjectTitle')}</strong>
                      <span>{t('settings.mcp.noActiveProjectBody')}</span>
                      <div>
                        <button type="button" className="btn btn-primary" data-mm-label={t('settings.mcp.openFolder')}
                          onClick={() => void createProject('existing', 'mcp')}>{t('settings.mcp.openFolder')}</button>
                        <button type="button" className="btn btn-ghost" data-mm-label={t('settings.mcp.backToApp')}
                          onClick={() => goHome()}>{t('settings.mcp.backToApp')}</button>
                      </div>
                    </div>
                  </section>
                </main>
              </div>
            </div>
          </div>
        </div>
      )
    }
    return pairingDialog
  }

  // --- Primary layout once a project exists: sidebar rail + workspace stack / 存在项目后的主布局：侧栏轨道 + 工作区堆叠 ---
  // 首页、对话和本地应用共用路由，但在语音上下文里是不同的操作范围。
  const homeScope = activeRuntimeDefinition ? 'runtime' : activeThread ? 'chat' : 'home'
  const multimodalPageId = activeViewId === 'memory' ? 'agentos.page.memory' : activeViewId === 'weixin' ? 'agentos.page.weixin' :
    activeViewId === 'settings'
      ? `agentos.page.settings.${settingsCategory}`
      : activeViewId === 'docs'
        ? 'agentos.page.docs'
        : `agentos.page.${homeScope}`
  const homeTitle = {
    home: t('multimodal.view.home'),
    chat: t('nav.home'),
    runtime: t('localApp.section'),
  }
  const multimodalPageTitle = activeViewId === 'memory' ? t('shell.viewMemory') : activeViewId === 'weixin' ? t('wx.title') :
    activeViewId === 'settings'
      ? t(settingsWorkspaceTitleKey(settingsCategory))
      : activeViewId === 'docs'
        ? t(VIEW_HEADING_KEYS.docs)
        : homeTitle[homeScope]
  const multimodalPageRoute = activeViewId === 'memory' ? '#memory' : activeViewId === 'weixin' ? '#weixin' :
    activeViewId === 'settings'
      ? `#settings/${settingsCategory}`
      : activeViewId === 'docs'
        ? '#docs'
        : '#home'

  return (
    <BotWorkspace enabled={projectChatEnabled} settingsOpen={activeViewId === 'settings'} workspace={chatWorkspace} chatRef={chatRef} intent={chatIntent}
      refresh={refreshProjectChatSnapshot} create={projectId => createBrokerThread(projectId, {activate:false})}
      onSelect={selectThread} isBusy={isThreadBusy}
      onLocation={({project}) => {
        const current = chatWorkspaceRef.current
        if (!current) return
        const projects = current.projects.some(p => p.id === project.id)
          ? current.projects.map(p => p.id === project.id ? project : p)
          : [...current.projects, project]
        const next = {...current, projects}
        chatWorkspaceRef.current = next
        setChatWorkspace(next)
      }}>
    <MultimodalPage
      className="multimodal-page-root"
      style={{ display: 'contents' }}
      id={multimodalPageId}
      title={multimodalPageTitle}
      route={multimodalPageRoute}
      state={{
        activeViewId,
        settingsCategory,
        activeProjectId: activeProject.id,
        activeThreadId: activeThread?.id,
        activeTabId: activeWorkspaceTab?.id,
      }}
    >
      <div
        className={`app-shell${isWindows ? ' is-platform-win32' : ''}${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}${activeViewId === 'settings' ? ' is-shell-settings' : ''}`}
        id="app-shell"
        ref={shellRef}
      >
        <div className="app-body" ref={appBodyRef}>
          <WorkspaceSaveErrorNotice error={workspaceSaveError} retrying={workspaceSaveRetrying} onRetry={() => void retryWorkspaceSave()} retryLabel={t('runtime.retryWorkspaceSave')} />
          {runtimeFeedback}
          <AppShellSidebar
            onOpenMemory={() => {
              void setActiveLocalAppPreviewVisible(false)
              navigateAppView('memory')
            }}
            onOpenWeixin={() => {
              void setActiveLocalAppPreviewVisible(false)
              navigateAppView('weixin')
            }}
            recent={recent}
            onOpenRecent={item => {
              chatIntent.current++
              void setActiveLocalAppPreviewVisible(false)
              setSelectedProjectSkill(null)
              navigateAppView('home')
              setRecent(item)
            }}
            activeViewId={activeViewId}
            settingsCategory={settingsCategory}
            projects={userProjects}
            projectOrderIds={chatWorkspace.sidebarPrefs.projectOrderIds}
            threads={chatWorkspace.threads}
            threadRunStates={threadRunStates}
            threadCompletionStates={threadCompletionStates}
            activeProjectId={chatWorkspace.activeProjectId}
            activeThreadId={chatWorkspace.activeThreadId}
            collapsedProjectIds={chatWorkspace.sidebarPrefs.collapsedProjectIds}
            showWorkbench={showWorkbenchInSidebar}
            showProjectSkills={showProjectSkillsInSidebar}
            projectSkillStates={projectSkillStates}
            selectedProjectSkill={selectedProjectSkill}
            hiddenSkillPathsByProject={hiddenSkillPathsByProject}
            canBack={Boolean(recent) || canBack}
            canForward={!recent && canForward}
            onGoBack={goBack}
            onGoForward={goForward}
            onCreateProject={createProject}
            workspaceTabs={chatWorkspace.workspaceTabs}
            activeWorkspaceTabId={chatWorkspace.activeWorkspaceTabId}
            workbenchNotices={workbenchNotices}
            runtimeStates={runtimeStates}
            runtimeDevelopmentStates={runtimeDevelopmentStates}
            onNewRuntime={openLocalAppEntry}
            onSelectWorkspaceTab={selectWorkspaceTab}
            onCloseWorkspaceTab={closeLocalAppTab}
            onRenameWorkspaceTab={renameLocalAppTab}
            onRuntimeDevelopmentAction={runtimeDevelopmentEnabled ? (tab, snapshot) => {
              void runRuntimeDevelopmentAction({ kind: 'workspace-runtime', workspaceTabId: tab.id }, snapshot)
            } : undefined}
            onViewWorkspaceRuntime={(tab) => setRuntimeDetailsTabId(tab.id)}
            onOpenSearch={() => window.dispatchEvent(new CustomEvent('agentos:open-search', { detail: { scope: 'all' } }))}
            onOpenSettingsCategory={openSettingsCategory}
            onLeaveSettings={leaveSettings}
            onNewProjectChat={startProjectChat}
            onProjectSettings={project => setProjectSettings({ project })}
            onDevelopProjectApp={runtimeDevelopmentEnabled ? developProjectApp : undefined}
            onSelectProject={selectProject}
            onSelectThread={selectThread}
            onSelectProjectSkill={selectProjectSkill}
            onRunProjectSkill={runProjectSkill}
            onToggleThreadPinned={toggleThreadPinned}
            onArchiveThread={archiveThread}
            isThreadBusy={isThreadBusy}
            onToggleProjectPinned={toggleProjectPinned}
            onReorderProject={reorderProject}
            onToggleSidebarProjectCollapsed={toggleSidebarProjectCollapsed}
            onRemoveProject={removeProject}
            onRelocateProject={(projectId) => void relocateProject(projectId)}
            onRevealProjectInFileManager={revealProjectInFileManager}
            onHideProjectSkill={hideProjectSkill}
            onToggleCollapsed={toggleSidebarCollapsed}
            sidebarRef={appSidebarRef}
            splitterRef={sidebarSplitterRef}
            onSplitterPointerDown={handleSidebarPointerDown}
          />
          <AppShellWorkspace
            onOpenMemory={() => {
              void setActiveLocalAppPreviewVisible(false)
              navigateAppView('memory')
            }}
            recent={recent}
            onCloseRecent={() => setRecent(undefined)}
            workspaceTitle={recent ? recent.title || t('activity.untitled') : workspaceTitle}
            headerStatus={headerStatus}
            activeViewId={activeViewId}
            settingsCategory={settingsCategory}
            activeProject={activeProject}
            activeThread={activeThread}
            activeWorkspaceTab={activeWorkspaceTab}
            activeRuntimeDefinition={activeRuntimeDefinition}
            activeRuntime={activeRuntimeDefinition ? runtimeStates[activeRuntimeDefinition.id] ?? null : null}
            onRetryRuntime={activeRuntimeDefinition ? () => startLocalApp(activeRuntimeDefinition.id) : undefined}
            onRestartRuntime={activeRuntimeDefinition ? () => restartLocalApp(activeRuntimeDefinition.id) : undefined}
            onStopRuntime={activeRuntimeDefinition ? () => stopLocalApp(activeRuntimeDefinition.id) : undefined}
            onReloadRuntime={activeWorkspaceTab && activeRuntimeDefinition ? () => reloadLocalAppPreview(activeWorkspaceTab.id, activeRuntimeDefinition.id) : undefined}
            onNavigateRuntime={activeWorkspaceTab && activeRuntimeDefinition ? (direction) => navigateLocalAppPreview(activeWorkspaceTab.id, activeRuntimeDefinition.id, direction) : undefined}
            onRelocateRuntime={activeRuntimeDefinition ? () => relocateLocalApp(activeRuntimeDefinition.id) : undefined}
            onBuildRuntime={activeRuntimeDefinition ? () => buildLocalApp(activeRuntimeDefinition.id) : undefined}
            onCancelBuildRuntime={activeRuntimeDefinition ? () => cancelLocalAppBuild(activeRuntimeDefinition.id, runtimeStates[activeRuntimeDefinition.id]?.buildId) : undefined}
            runtimeDevelopment={activeWorkspaceRuntimeDevelopment}
            onResumeDevelopment={activeWorkspaceTab && runtimeDevelopmentEnabled ? () => resumeEditor({ kind: 'workspace-runtime', workspaceTabId: activeWorkspaceTab.id }) : undefined}
            onRepairRuntime={activeWorkspaceTab && runtimeDevelopmentEnabled ? kind => runRuntimeDevelopmentAction({ kind: 'workspace-runtime', workspaceTabId: activeWorkspaceTab.id }, undefined, kind) : undefined}
            onRuntimeDevelopmentAction={activeWorkspaceTab ? (runtimeDevelopmentEnabled ? () => void runRuntimeDevelopmentAction({ kind: 'workspace-runtime', workspaceTabId: activeWorkspaceTab.id }, activeWorkspaceRuntimeDevelopment) : undefined) : undefined}
            onOpenRuntimeDevelopmentThread={runtimeDevelopmentEnabled ? (threadId) => { void window.desktop?.openRuntimeDevelopmentThread?.(threadId) } : undefined}
            projectDefaultModelPick={projectDefaultModelPick}
            projectDefaultStatus={projectDefaultStatus}
            projectHomeModelPick={projectHomeModelPick}
            projectChatSnapshots={projectChatSnapshotStore}
            projectChatEnabled={projectChatEnabled}
            threads={chatWorkspace.threads}
            projects={userProjects}
            projectOrderIds={chatWorkspace.sidebarPrefs.projectOrderIds}
            threadRunStates={threadRunStates}
            chatRef={chatRef}
            onStatusChange={setHeaderStatus}
            onPrivateThread={async () => {
              if (!activeProject || !window.agentMemory) throw Error(t('chat.errorGeneric'))
              const project = regularProject(activeProject.id)
              if (!project) throw Error(t('chat.errorGeneric'))
              const thread = projectChatEnabled
                ? await createBrokerThread(project, { activate: false })
                : createThreadInProject(project, { activate: false })
              if (!thread) throw Error(t('chat.errorGeneric'))
              await window.agentMemory.invoke('memory_isolate_thread', { thread })
              if (projectChatEnabled) await refreshProjectChatSnapshot(project)
              selectThread(thread)
            }}
            onNewThread={createThreadInProject}
            onForkThread={forkThreadInProject}
            onCreateProject={createProject}
            onDevelopProjectApp={() => developProjectApp(activeProject)}
            onOpenProjectInterface={isBotHome(activeProject.id) || activeProject.pathMissing ? undefined : () => {
              if (!activeProject.space?.home?.enabled) applyProjectHomeViewMode(activeProject.id, 'runtime')
              selectProject(activeProject.id)
            }}
            onProjectSettings={() => setProjectSettings({ project: activeProject })}
            onSelectProject={selectProject}
            onSelectThread={selectThread}
            onThreadChatStateChange={updateThreadChatState}
            onThreadPromptSubmit={handleThreadPromptSubmit}
            onThreadRunStateChange={updateThreadRunState}
            onThreadCompletionStateChange={updateThreadCompletionState}
            onProjectHomeModelPickChange={setProjectHomeDraftModelPick}
            homeModeResetKey={homeModeResetKey}
            onCreateHomePluginCardThread={createHomePluginCardThread}
            onEditHomePluginCard={openHomePluginCardThread}
            hiddenSkillPaths={hiddenSkillPathsByProject[activeProject.id] ?? []}
            projectSkills={projectSkillStates[activeProject.id]?.skills ?? []}
            onRunProjectSkill={runProjectSkill}
            onStopProjectSkillRun={stopProjectSkillRun}
            showWorkbenchInSidebar={showWorkbenchInSidebar}
            showProjectSkillsInSidebar={showProjectSkillsInSidebar}
            onShowWorkbenchInSidebarChange={updateShowWorkbenchInSidebar}
            onShowProjectSkillsInSidebarChange={updateShowProjectSkillsInSidebar}
          />
          {workbenchDialogs}
          {pairingDialog}
          <AgentOsMultimodalRuntime
            liveRuns={threadRunStates}
            activeViewId={activeViewId}
            settingsCategory={settingsCategory}
            sidebarCollapsed={sidebarCollapsed}
            activeProject={activeProject}
            activeThread={activeThread}
            projects={userProjects}
            threads={chatWorkspace.threads}
            projectSkills={projectSkillStates[activeProject.id]?.skills ?? []}
            chatRef={chatRef}
            onNavigateView={navigateAppView}
            onSelectProject={selectProject}
            onSelectThread={selectThread}
            onToggleProjectPinned={toggleProjectPinned}
            onToggleThreadPinned={toggleThreadPinned}
            onRunProjectSkill={runProjectSkill}
            onNewThread={async (projectId) => projectChatEnabled ? createBrokerThread(projectId) : createThreadInProject(projectId)}
            onOpenSettingsCategory={openSettingsCategory}
            onSetSidebarCollapsed={setSidebarCollapsedState}
            onArchiveThread={archiveThread}
          />
        </div>
        {editorFeedback}
      </div>
    </MultimodalPage>
    </BotWorkspace>
  )
}

// --- File-level utilities (pure helpers below `AppShell`) / 文件级工具函数（`AppShell` 下方的纯函数）---

/**
 * Broker 每条 delta 都重发一份 run 列表；运行中的 run 字段其实没变。
 * 不比较就返回新对象，会让整棵壳层树按 delta 频率重渲染。
 */
/** Revision 1 的「最近活动」时间戳补写；Revision 2+ 由 broker 快照携带。 */
function touchWorkspaceThread(
  state: WorkspaceMetadataState,
  threadId: string,
  timestamp: number,
): WorkspaceMetadataState {
  const thread = state.threads.find((item) => item.id === threadId)
  if (!thread || thread.updatedAt >= timestamp) return state
  return {
    ...state,
    projects: state.projects.map((project) =>
      project.id === thread.projectId ? { ...project, updatedAt: timestamp } : project,
    ),
    threads: state.threads.map((item) => (item.id === threadId ? { ...item, updatedAt: timestamp } : item)),
  }
}

function sameThreadRunStates(
  left: Record<string, ThreadRunState>,
  right: Record<string, ThreadRunState>,
): boolean {
  const leftKeys = Object.keys(left)
  if (leftKeys.length !== Object.keys(right).length) return false
  for (const key of leftKeys) {
    const a = left[key]
    const b = right[key]
    if (!b) return false
    if (a.requestId !== b.requestId || a.status !== b.status || a.startedAt !== b.startedAt || a.updatedAt !== b.updatedAt) {
      return false
    }
  }
  return true
}

function deriveDataCardThreadTitle(prompt: string, t: (path: string, vars?: Record<string, string | number>) => string): string {
  const normalized = prompt.replace(/\s+/g, ' ').trim()
  if (!normalized) return t('thread.homePluginCardCreateTitle')
  return normalized.length > 18 ? `${normalized.slice(0, 18)}...` : normalized
}

function buildEditHomePluginCardPrompt(item: HomePluginRunItem, threadId: string): string {
  const pluginDir = `.agents/home-plugins/${item.slug}`
  return [
    `请修改数据卡片：${item.manifest.name}`,
    `当前专用 threadId：${threadId}`,
    `目标插件目录：${pluginDir}`,
    '',
    '开始前请先读取：',
    `${pluginDir}/manifest.json`,
    `${pluginDir}/extractor.js`,
    '',
    '要求：只修改这一张卡片，不要创建或改写其他 Home Plugin；修改后保持 small / medium / large 三种响应式展示契约。',
  ].join('\n')
}

function pathBasename(path: string, fallback: string): string {
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || path || fallback
}

function sameProjectPath(a: string, b: string): boolean {
  return normalizeComparablePath(a) === normalizeComparablePath(b)
}

function normalizeComparablePath(value: string): string {
  return value.replace(/\\/g, '/').replace(/\/+$/, '')
}

function createInitialModelFormState(): InitialModelFormState {
  return {
    presetId: '',
    name: '',
    apiKeyUrl: '',
    authMode: 'apiKey',
    apiKey: '',
    baseUrl: '',
    model: '',
    modelSupportsImages: false,
    haikuModel: '',
    haikuSupportsImages: false,
    sonnetModel: '',
    sonnetSupportsImages: false,
    opusModel: '',
    opusSupportsImages: false,
  }
}

function hasInitialModelInput(form: InitialModelFormState): boolean {
  return [
    form.name,
    form.apiKey,
    form.baseUrl,
    form.model,
    form.haikuModel,
    form.sonnetModel,
    form.opusModel,
  ].some((value) => value.trim())
}

function buildInitialModelSummary(form: InitialModelFormState): string {
  return [form.name, form.model || form.sonnetModel || form.opusModel || form.haikuModel, form.baseUrl]
    .map((value) => value.trim())
    .filter(Boolean)
    .join(' · ')
}

function createInitialModelProvider(): ClaudeAgentModelProvider {
  return {
    id: createId('provider'),
    presetId: '',
    name: '',
    apiKeyUrl: '',
    authMode: 'apiKey',
    apiKey: '',
    authToken: '',
    baseUrl: '',
    model: '',
    modelSupportsImages: false,
    defaultHaikuModel: '',
    defaultHaikuSupportsImages: false,
    defaultOpusModel: '',
    defaultOpusSupportsImages: false,
    defaultSonnetModel: '',
    defaultSonnetSupportsImages: false,
  }
}

function selectInitialModelProvider(snapshot: ClaudeAgentSettingsSnapshot): ClaudeAgentModelProvider | undefined {
  return (
    snapshot.settings.providers.find((provider) => provider.id === snapshot.settings.activeProviderId) ??
    snapshot.settings.providers[0]
  )
}

function firstDefinedModelPickCandidate(
  candidates: SkillRunModelPickCandidate[],
): SkillRunModelPickCandidate | undefined {
  return candidates.find((candidate) => Boolean(candidate.pick))
}

function readStoredBoolean(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key)
    if (raw === '1' || raw === 'true') return true
    if (raw === '0' || raw === 'false') return false
  } catch {
    /* ignore */
  }
  return fallback
}

function writeStoredBoolean(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0')
  } catch {
    /* ignore */
  }
}

function applyEyeComfortPreference(prefs: Pick<DesktopPreferences, 'eyeComfortMode'>) {
  document.documentElement.classList.toggle(EYE_COMFORT_CLASS, prefs.eyeComfortMode)
}

function readHiddenSkillPathsMap(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(SIDEBAR_HIDDEN_SKILLS_STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    const out: Record<string, string[]> = {}
    for (const [projectId, paths] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof projectId !== 'string' || !Array.isArray(paths)) continue
      const list = paths.filter((item): item is string => typeof item === 'string')
      if (list.length > 0) out[projectId] = list
    }
    return out
  } catch {
    return {}
  }
}

function writeHiddenSkillPathsMap(map: Record<string, string[]>): void {
  try {
    localStorage.setItem(SIDEBAR_HIDDEN_SKILLS_STORAGE_KEY, JSON.stringify(map))
  } catch {
    /* ignore */
  }
}
