/**
 * 聊天工作区 localStorage + Electron 双写与迁移归一化逻辑。
 * Dual-write chat workspace state (localStorage + Electron) with normalization helpers.
 */

import { isBotHome, isInternalHome, isPersonalHome, PERSONAL_HOME_ID, normalizeBotRef, withoutSessionSecrets, type BotBinding } from './bot-profiles'
import { normalizeProjectSpace } from './project-app/contract'
import { publicGroup } from './group-chat'
import { normalizeThreadLinks } from './thread-family'
import { effortField } from './reasoning-effort'
import type {
  ChatModelPick,
  ClaudeFileChangeSetStatus,
  ClaudeFileDiffFile,
  ClaudeFileDiffFileStatus,
  ClaudeFileDiffHunk,
  ClaudeFileDiffLine,
  ClaudeFileDiffLineKind,
} from './claude-chat-types'
import type {
  AgentStep, ChatContextCompactionItem,
  ChatMessageAttachment,
  ChatState,
  ChatThreadBase,
  ChatTaskItem,
  ChatTaskState,
  ChatWorkspaceState,
  RuntimeDefinition,
  WorkspaceTab,
  WorkspaceProject,
  ProjectThreadCreationSource,
  WorkspaceSidebarPrefs,
  WorkspaceThread,
} from './components/types'
import {
  migrateLegacySeedProjects,
  stripRuntimeProjectFields,
} from './project-path'
import { restoreWorkspaceSessionState } from './components/workspace-session'
import {
  CHAT_WORKSPACE_SAVED_AT_FIELD,
  CHAT_WORKSPACE_REVISION_FIELD,
  readWorkspaceRevision,
  readWorkspaceSavedAt,
  resolveChatWorkspaceSnapshot,
  withNextWorkspaceRevision,
  workspaceRevisionOf,
  type ChatWorkspaceSnapshot,
} from './workspace-snapshot-resolution'

// --- Factories & selectors / 默认值与查询 ---

/** localStorage 主键（桌面端另有 JSON 文件）/ Primary storage key; Electron mirrors JSON file */
const workspaceNamespace = typeof window !== 'undefined' ? window.desktop?.workspaceNamespace : undefined
export const CHAT_WORKSPACE_STORAGE_KEY = 'CodeX-UI-Template-chat-workspace-v1' + (workspaceNamespace ? ':'+workspaceNamespace : '')

/** 新建空 ChatState / Fresh chat transcript shell */
export function createEmptyChatState(modelPick?: ChatModelPick): ChatState {
  return { model: modelPick?.anthropicModel ?? 'Claude Agent', modelPick, items: [] }
}

/** 生成带前缀的稳定随机 id / Stable-ish random id with prefix */
export function createId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/** 新建侧栏偏好默认值 / Default sidebar prefs */
export function createDefaultSidebarPrefs(): WorkspaceSidebarPrefs {
  return { collapsed: false, collapsedProjectIds: [], projectOrderIds: [] }
}

const WORKSPACE_LOAD_DEADLINE_MS = 3_000
const PROJECT_PATH_VALIDATION_DEADLINE_MS = 1_500

async function withDeadline<T>(promise: Promise<T>, timeoutMs: number): Promise<T | undefined> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => {
        timeout = setTimeout(() => resolve(undefined), timeoutMs)
      }),
    ])
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

// --- Persistence IO / 持久化读写 ---

export function isBotThread(thread: WorkspaceThread): boolean {
  return isInternalHome(thread.projectId) || !!thread.bot || thread.chatState.items.some(item => {
    if (item.type !== 'message') return false
    if (item.bot) return true
    const g = item.group
    return !!g && [g.host, ...g.members, g.speaker, ...(g.failed ?? []), ...(g.excluded ?? [])]
      .some(pick => pick && 'bot' in pick && !!pick.bot)
  })
}

/** Bot resume capabilities belong only to the authoritative workspace snapshot. */
export function publicBotThread(thread: WorkspaceThread): WorkspaceThread {
  if (!isBotThread(thread)) return thread
  const { sessionId: _session, sessionBackendId: _backend, ...chatState } = thread.chatState
  if (!thread.bot) return { ...thread, chatState }
  const { sessionStamp: _stamp, ...bot } = thread.bot
  return { ...thread, bot, chatState }
}

function hasBotData(state: ChatWorkspaceState): boolean {
  return state.projects.some(project => isInternalHome(project.id)) || state.threads.some(isBotThread)
}

// Only store a navigation hint. The transcript and native session are owned by Main.
const personalLocation = CHAT_WORKSPACE_STORAGE_KEY + ':personal-location'
export function rememberPersonalSelection(projectId: string, threadId: string) {
  try {
    if (isPersonalHome(projectId)) localStorage.setItem(personalLocation, threadId)
    else localStorage.removeItem(personalLocation)
  } catch { /* Navigation can still work with storage disabled. */ }
}

export async function loadMainChatWorkspace(): Promise<ChatWorkspaceState> {
  // Finish the legacy import first. An empty Main snapshot with a new private
  // home would otherwise win over an older renderer's only copy of a project.
  const { state: loaded, ready } = await readChatWorkspace()
  const desktop = typeof window === 'undefined' ? undefined : window.desktop
  if (!ready || !desktop?.preparePersonalChat || desktop.legacyChat || !window.projectChat) {
    return withoutPersonalHome(loaded)
  }
  try {
    const raw = await withDeadline(desktop.preparePersonalChat(), WORKSPACE_LOAD_DEADLINE_MS)
    if (raw && raw.projects.some(p => isPersonalHome(p.id)) &&
        loaded.projects.every(p => raw.projects.some(current => current.id === p.id))) {
      const state = normalizeChatWorkspaceState(raw)
      const missing = new Set(loaded.projects.filter(p => p.pathMissing).map(p => p.path))
      state.projects = state.projects.map(p => !isInternalHome(p.id) && missing.has(p.path) ? { ...p, pathMissing: true } : p)
      let last: string | null = null
      try { last = localStorage.getItem(personalLocation) } catch { /* optional */ }
      if (last === '' || (last && state.threads.some(t => t.id === last && isPersonalHome(t.projectId) && !t.archivedAt))) {
        return { ...state, activeProjectId: PERSONAL_HOME_ID, activeThreadId: last, activeWorkspaceTabId: '', activeLocalAppTabId: '' }
      }
      return state
    }
  } catch { /* Leave normal projects available and offer a retry in the shell. */ }
  return withoutPersonalHome(loaded)
}

function withoutPersonalHome(state: ChatWorkspaceState): ChatWorkspaceState {
  if (!state.projects.some(p => isPersonalHome(p.id))) return state
  return restoreWorkspaceSessionState({
    ...state, projects: state.projects.filter(p => !isPersonalHome(p.id)),
    threads: state.threads.filter(t => !isPersonalHome(t.projectId)),
  })
}

/** 合并 Electron 与本地缓存加载工作区 / Load workspace preferring Electron then local fallback */
export async function loadChatWorkspaceState(): Promise<ChatWorkspaceState> {
  return (await readChatWorkspace()).state
}

async function seedMainWorkspace(state: ChatWorkspaceState): Promise<boolean> {
  if (!window.desktop?.saveChatWorkspace) return false
  const saved = await withDeadline(window.desktop.saveChatWorkspace(state), WORKSPACE_LOAD_DEADLINE_MS)
  return !!saved && state.projects.every(p => saved.projects.some(current => current.id === p.id))
}

async function readChatWorkspace(): Promise<{ state: ChatWorkspaceState; ready: boolean }> {
  const fromLocal = loadChatWorkspaceFromLocalStorage()

  if (typeof window !== 'undefined' && window.desktop?.getChatWorkspace) {
    try {
      const raw = await withDeadline(window.desktop.getChatWorkspace(), WORKSPACE_LOAD_DEADLINE_MS)
      if (raw === undefined) {
        return { state: await finalizeChatWorkspaceState(fromLocal?.state ?? createDefaultChatWorkspaceState(), false), ready: false }
      }
      if (raw != null) {
        const desktop = createChatWorkspaceSnapshot(raw, 'desktop-mirror')
        // A renderer cache can predate a binding change or omit a whole private
        // project. Only Main can restore these identities and session handles.
        const selected = hasBotData(desktop.state) || (fromLocal && hasBotData(fromLocal.state))
          ? desktop : resolveChatWorkspaceSnapshot([desktop, fromLocal])
        const importLocal = !!fromLocal && selected === fromLocal
        const state = await finalizeChatWorkspaceState(selected?.state ?? normalizeChatWorkspaceState(raw), !importLocal)
        return { state, ready: !importLocal || await seedMainWorkspace(state) }
      }
      // Main has no durable workspace yet (first launch). It is the only writer
      // for project commands, so seed it now or every `project.create` is
      // refused with `workspace-unavailable`.
      const seed = fromLocal?.state ?? createDefaultChatWorkspaceState()
      const finalized = await finalizeChatWorkspaceState(hasBotData(seed) ? {
        ...seed,
        projects: seed.projects.filter(project => !isInternalHome(project.id)),
        threads: seed.threads.filter(thread => !isBotThread(thread)),
      } : seed, false)
      return { state: finalized, ready: await seedMainWorkspace(finalized) }
    } catch {
      // Do not prepare the personal home or write a fallback over a failed import.
    }
  }

  return { state: await finalizeChatWorkspaceState(fromLocal?.state ?? createDefaultChatWorkspaceState(), false), ready: false }
}

/** 迁移旧种子项目、校验路径并修正活动项目 / Migrate legacy seeds, validate paths, fix active project */
export async function finalizeChatWorkspaceState(state: ChatWorkspaceState, persist = true): Promise<ChatWorkspaceState> {
  let next = migrateLegacySeedProjects(state)
  next = await annotateProjectPathAvailability(next)
  next = restoreWorkspaceSessionState(next)

  const changed =
    JSON.stringify(stripRuntimeProjectFields(next)) !== JSON.stringify(stripRuntimeProjectFields(state))
  if (persist && changed && typeof window !== 'undefined' && window.desktop?.saveChatWorkspace) {
    try {
      next = withNextWorkspaceRevision(next, workspaceRevisionOf(state))
      await withDeadline(window.desktop.saveChatWorkspace(next), WORKSPACE_LOAD_DEADLINE_MS)
    } catch {
      /* ignore */
    }
  }

  return next
}

async function annotateProjectPathAvailability(state: ChatWorkspaceState): Promise<ChatWorkspaceState> {
  const validate = typeof window !== 'undefined' ? window.desktop?.validateProjectPaths : undefined
  if (!validate || state.projects.length === 0) {
    return {
      ...state,
      projects: state.projects.map(({ pathMissing: _pathMissing, ...project }) => project),
    }
  }

  try {
    const availability = await withDeadline(
      validate(state.projects.map((project) => project.path)),
      PROJECT_PATH_VALIDATION_DEADLINE_MS,
    )
    if (!availability) return state
    return {
      ...state,
      projects: state.projects.map((project) => ({
        ...project,
        pathMissing: availability[project.path] === false ? true : undefined,
      })),
    }
  } catch {
    return {
      ...state,
      projects: state.projects.map(({ pathMissing: _pathMissing, ...project }) => project),
    }
  }
}

/** 写入主进程快照；失败必须传播给显式调用方 / Persist main snapshot and propagate failures */
export async function persistChatWorkspaceState(state: ChatWorkspaceState): Promise<void> {
  const toSave = stripLegacyRuntimeFields(stripRuntimeProjectFields(state))
  const save = typeof window !== 'undefined' ? window.desktop?.saveChatWorkspace : undefined
  if (save) {
    await save(toSave)
  }
}

/** 兼容旧窗口的退出保护。由主进程提交的聊天不再复制到浏览器存储。 */
export function persistChatWorkspaceStateToLocalStorage(state: ChatWorkspaceState): void {
  if (typeof window !== 'undefined' && window.desktop?.getChatWorkspace &&
      ((window.projectChat && !window.desktop.legacyChat) || hasBotData(state))) return
  try {
    const toSave = stripLegacyRuntimeFields(stripRuntimeProjectFields(state))
    const payload = {
      ...toSave,
      [CHAT_WORKSPACE_SAVED_AT_FIELD]: Date.now(),
      [CHAT_WORKSPACE_REVISION_FIELD]: workspaceRevisionOf(toSave),
    }
    localStorage.setItem(CHAT_WORKSPACE_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    /* ignore */
  }
}

function stripLegacyRuntimeFields(state: ChatWorkspaceState): ChatWorkspaceState {
  const { localAppDefinitions: _definitions, localAppTabs: _tabs, activeLocalAppTabId: _active, ...neutral } = state
  return neutral as unknown as ChatWorkspaceState
}

function loadChatWorkspaceFromLocalStorage(): ChatWorkspaceSnapshot | null {
  try {
    const raw = localStorage.getItem(CHAT_WORKSPACE_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    return createChatWorkspaceSnapshot(parsed, 'renderer-local')
  } catch {
    /* ignore */
  }
  return null
}

/** 首次启动空工作区 / Empty workspace for first launch */
export function createDefaultChatWorkspaceState(): ChatWorkspaceState {
  return attachLegacyRuntimeView({
    activeProjectId: '',
    activeThreadId: '',
    workspaceRevision: 0,
    projects: [],
    threads: [],
    sidebarPrefs: createDefaultSidebarPrefs(),
    runtimeDefinitions: [],
    workspaceTabs: [],
    activeWorkspaceTabId: '',
    projectHomeViewModes: {},
    localAppDefinitions: [],
    localAppTabs: [],
    activeLocalAppTabId: '',
    workspaceSchemaVersion: 3,
    snapshotComplete: true,
  })
}

/**
 * Keep the Revision 1 renderer alive while every durable adapter speaks the
 * neutral Revision 2 vocabulary.  The adapter strips these compatibility
 * fields before writing snapshots.
 */
function attachLegacyRuntimeView(state: ChatWorkspaceState): ChatWorkspaceState {
  return {
    ...state,
    localAppDefinitions: state.runtimeDefinitions,
    localAppTabs: state.workspaceTabs.map((tab) => ({ ...tab, localAppId: tab.runtimeDefinitionId })),
    activeLocalAppTabId: state.activeWorkspaceTabId,
  }
}

function createChatWorkspaceSnapshot(value: unknown, source: string): ChatWorkspaceSnapshot {
  return {
    state: normalizeChatWorkspaceState(value),
    savedAt: readWorkspaceSavedAt(value),
    revision: readWorkspaceRevision(value),
    source,
  }
}

function normalizeSidebarPrefs(value: unknown, projectIds: Set<string>): WorkspaceSidebarPrefs {
  const defaults = createDefaultSidebarPrefs()
  if (!isRecord(value)) return defaults
  const raw = value.sidebarPrefs
  if (!isRecord(raw)) return defaults

  const collapsed = raw.collapsed === true

  let collapsedProjectIds = defaults.collapsedProjectIds
  if (Array.isArray(raw.collapsedProjectIds)) {
    collapsedProjectIds = raw.collapsedProjectIds.filter(
      (id): id is string => typeof id === 'string' && projectIds.has(id),
    )
  }

  let projectOrderIds = defaults.projectOrderIds
  if (Array.isArray(raw.projectOrderIds)) {
    const seen = new Set<string>()
    projectOrderIds = raw.projectOrderIds.filter((id): id is string => {
      if (typeof id !== 'string' || !projectIds.has(id) || seen.has(id)) return false
      seen.add(id)
      return true
    })
  }

  return { collapsed, collapsedProjectIds, projectOrderIds,
  }
}

// --- Normalization / 状态规范化 ---

/** 将未知 JSON 负载清洗为 ChatWorkspaceState / Coerce arbitrary JSON into workspace state */
export function normalizeChatWorkspaceState(value: unknown): ChatWorkspaceState {
  if (!isRecord(value) || !Array.isArray(value.projects) || !Array.isArray(value.threads)) {
    return createDefaultChatWorkspaceState()
  }

  const runtimeDefinitions = normalizeRuntimeDefinitions(value.runtimeDefinitions ?? value.localAppDefinitions)
  const workspaceTabs = normalizeWorkspaceTabs(
    value.workspaceTabs ?? value.localAppTabs,
    new Map(runtimeDefinitions.map((item) => [item.id, item])),
  )
  const activeWorkspaceTabId =
    typeof (value.activeWorkspaceTabId ?? value.activeLocalAppTabId) === 'string' &&
    workspaceTabs.some((item) => item.id === (value.activeWorkspaceTabId ?? value.activeLocalAppTabId))
      ? (value.activeWorkspaceTabId ?? value.activeLocalAppTabId) as string
      : ''
  const workspaceSchemaVersion = Math.max(3, toFiniteNumber(value.workspaceSchemaVersion, 1))
  const snapshotComplete = value.snapshotComplete !== false
  const projectHomeViewModes = normalizeProjectHomeViewModes(value.projectHomeViewModes)

  const projects = value.projects.flatMap((project): WorkspaceProject[] => {
    if (!isRecord(project) || typeof project.id !== 'string' || typeof project.name !== 'string') return []
    return [
      {
        id: project.id,
        name: project.name || 'Untitled Project',
        path: typeof project.path === 'string' ? project.path : '',
        ...(project.space ? { space: normalizeProjectSpace(project.space, typeof project.path === 'string' ? project.path : '') } : {}),
        createdAt: toFiniteNumber(project.createdAt, Date.now()),
        updatedAt: toFiniteNumber(project.updatedAt, Date.now()),
        pinnedAt: toOptionalFiniteNumber(project.pinnedAt),
      },
    ]
  })

  if (projects.length === 0) {
    const workspaceRuntimeDefinitions = runtimeDefinitions.filter((definition) => definition.owner.kind === 'workspace')
    return attachLegacyRuntimeView({
      ...migrateLegacySeedProjects(createDefaultChatWorkspaceState()),
      sidebarPrefs: normalizeSidebarPrefs(value, new Set()),
      workspaceRevision: readWorkspaceRevision(value) ?? 0,
      runtimeDefinitions: workspaceRuntimeDefinitions,
      workspaceTabs,
      activeWorkspaceTabId,
      projectHomeViewModes,
      localAppDefinitions: workspaceRuntimeDefinitions,
      localAppTabs: workspaceTabs,
      activeLocalAppTabId: activeWorkspaceTabId,
      workspaceSchemaVersion,
      snapshotComplete,
    })
  }
  const projectIds = new Set(projects.map((project) => project.id))
  const visibleProjectIds = new Set(projects.filter(project => !isInternalHome(project.id)).map(project => project.id))
  const scopedRuntimeDefinitions = runtimeDefinitions.filter((definition) => definition.owner.kind === 'workspace' || visibleProjectIds.has(definition.owner.projectId))
  const threads = normalizeThreadLinks(value.threads.flatMap((thread): WorkspaceThread[] => {
    if (!isRecord(thread) || typeof thread.id !== 'string' || typeof thread.projectId !== 'string') return []
    if (!projectIds.has(thread.projectId)) return []
    const bot = normalizeStoredBotBinding(thread.bot)
    const chatState = normalizeStoredChatState(thread.chatState)
    // Never resume a CLI under an identity that was lost to corrupt metadata.
    const lostIdentity = isRecord(thread.bot) && !bot?.active &&
      (thread.bot.active !== undefined || thread.bot.sessionStamp !== undefined)
    if ((thread.bot != null && !bot) || lostIdentity || (isBotHome(thread.projectId) && !bot?.active) ||
        (bot?.active && !bot.sessionStamp)) {
      delete chatState.sessionId
      delete chatState.sessionBackendId
      chatState.items = withoutSessionSecrets(chatState.items)
    }
    return [
      {
        id: thread.id,
        projectId: thread.projectId,
        title: typeof thread.title === 'string' && thread.title.trim() ? thread.title : '新对话',
        purpose: normalizeThreadPurpose(thread.purpose),
        homePluginSlug: typeof thread.homePluginSlug === 'string' && thread.homePluginSlug.trim() ? thread.homePluginSlug.trim() : undefined,
        skillPath: typeof thread.skillPath === 'string' && thread.skillPath.trim() ? thread.skillPath.trim() : undefined,
        skillCommand:
          typeof thread.skillCommand === 'string' && thread.skillCommand.trim() ? thread.skillCommand.trim() : undefined,
        skillTitle: typeof thread.skillTitle === 'string' && thread.skillTitle.trim() ? thread.skillTitle.trim() : undefined,
        createdAt: toFiniteNumber(thread.createdAt, Date.now()),
        updatedAt: toFiniteNumber(thread.updatedAt, Date.now()),
        pinnedAt: toOptionalFiniteNumber(thread.pinnedAt),
        archivedAt: toOptionalFiniteNumber(thread.archivedAt),
        creationSource: normalizeProjectThreadCreationSource(thread.creationSource),
        ...(bot && { bot }),
        chatState,
      },
    ]
  }))

  const sidebarPrefs = normalizeSidebarPrefs(value, visibleProjectIds)

  return attachLegacyRuntimeView({
    workspaceRevision: readWorkspaceRevision(value) ?? 0,
    activeProjectId: typeof value.activeProjectId === 'string' ? value.activeProjectId : '',
    activeThreadId: typeof value.activeThreadId === 'string' ? value.activeThreadId : '',
    projects,
    threads,
    sidebarPrefs,
    runtimeDefinitions: scopedRuntimeDefinitions,
    workspaceTabs,
    activeWorkspaceTabId,
    projectHomeViewModes,
    localAppDefinitions: scopedRuntimeDefinitions,
    localAppTabs: workspaceTabs,
    activeLocalAppTabId: activeWorkspaceTabId,
    workspaceSchemaVersion,
    snapshotComplete,
  })
}

function normalizeRuntimeDefinitions(value: unknown): RuntimeDefinition[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const seenProjectOwners = new Set<string>()
  return value.flatMap((item): RuntimeDefinition[] => {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id.trim() || seen.has(item.id)) return []
    const rootPath = typeof item.rootPath === 'string' ? item.rootPath.trim() : ''
    if (!rootPath) return []
    seen.add(item.id)
    const devCommand = { executable: 'npm' as const, args: ['run', 'dev'] as ['run', 'dev'] }
    const agentos = normalizeStaticDeclaration(item.agentos)
    const owner: RuntimeDefinition['owner'] = isRecord(item.owner) && item.owner.kind === 'project' && typeof item.owner.projectId === 'string' && item.owner.projectId.trim()
      ? { kind: 'project', projectId: item.owner.projectId.trim() }
      : { kind: 'workspace' }
    if (owner.kind === 'project') {
      if (seenProjectOwners.has(owner.projectId)) return []
      seenProjectOwners.add(owner.projectId)
    }
    return [{
      id: item.id,
      owner,
      name: typeof item.name === 'string' && item.name.trim()
        ? item.name.trim()
        : rootPath.split(/[\\/]/).filter(Boolean).slice(-1)[0] || 'Runtime',
      rootPath,
      canonicalRoot: typeof item.canonicalRoot === 'string' && item.canonicalRoot.trim() ? item.canonicalRoot.trim() : undefined,
      packageManager: 'npm',
      devCommand,
      mode: agentos ? 'static' : undefined,
      agentos,
      // `C-RSM-404`: an explicit "how to view this" choice is durable, and the
      // strict whitelist has to carry it or the readback check rejects it.
      serveOverride: item.serveOverride === 'artifact' || item.serveOverride === 'server' ? item.serveOverride : undefined,
      // Unknown/newly corrupted trust fields must never become executable by
      // default. The binding remains visible so the user can re-trust it.
      trustStatus: item.trustStatus === 'trusted' ? 'trusted' : 'revoked',
      autoStart: item.autoStart === true,
      createdAt: toFiniteNumber(item.createdAt, Date.now()),
      updatedAt: toFiniteNumber(item.updatedAt, Date.now()),
    }]
  })
}

function normalizeStaticDeclaration(value: unknown): RuntimeDefinition['agentos'] {
  if (!isRecord(value) || value.mode !== 'static' || value.buildCommand !== 'npm run build') return undefined
  if (typeof value.outputRoot !== 'string' || typeof value.entryFile !== 'string') return undefined
  if (!isSafeStaticRelativePath(value.outputRoot) || !isSafeStaticRelativePath(value.entryFile)) return undefined
  return {
    mode: 'static',
    buildCommand: 'npm run build',
    outputRoot: value.outputRoot.split('/').join('/'),
    entryFile: value.entryFile.split('/').join('/'),
  }
}

function isSafeStaticRelativePath(value: string): boolean {
  if (!value || value.includes('\\') || value.includes('\0') || value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false
  return value.split('/').every((segment) => segment && segment !== '.' && segment !== '..')
}

function normalizeWorkspaceTabs(value: unknown, definitions: Map<string, RuntimeDefinition>): WorkspaceTab[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  return value.flatMap((item): WorkspaceTab[] => {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id.trim() || seen.has(item.id)) return []
    const runtimeDefinitionId = typeof item.runtimeDefinitionId === 'string'
      ? item.runtimeDefinitionId
      : typeof item.localAppId === 'string'
        ? item.localAppId
        : ''
    const definition = definitions.get(runtimeDefinitionId)
    if (!definition || definition.owner.kind !== 'workspace') return []
    seen.add(item.id)
    return [{
      id: item.id,
      runtimeDefinitionId,
      // Main attaches legacy pages to projects before opening the first window.
      projectId: typeof item.projectId === 'string' && item.projectId.trim() && !isInternalHome(item.projectId.trim()) ? item.projectId.trim() : undefined,
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : 'Runtime',
      createdAt: toFiniteNumber(item.createdAt, Date.now()),
      updatedAt: toFiniteNumber(item.updatedAt, Date.now()),
    }]
  })
}

function normalizeProjectHomeViewModes(value: unknown): Record<string, 'overview' | 'runtime' | `web:${string}`> {
  if (!isRecord(value)) return {}
  const result: Record<string, 'overview' | 'runtime' | `web:${string}`> = {}
  for (const [projectId, mode] of Object.entries(value)) {
    if (projectId.trim() && !isInternalHome(projectId) && (mode === 'overview' || mode === 'runtime' || (typeof mode === 'string' && mode.startsWith('web:')))) result[projectId] = mode as typeof result[string]
  }
  return result
}

export function normalizeStoredChatState(value: unknown): ChatState {
  if (!isRecord(value)) return createEmptyChatState()
  return {
    sessionId: typeof value.sessionId === 'string' ? value.sessionId : undefined,
    sessionBackendId: isStoredBackendId(value.sessionBackendId) ? value.sessionBackendId : undefined,
    model: typeof value.model === 'string' ? value.model : 'Claude Agent',
    modelPick: normalizeStoredModelPick(value.modelPick),
    cwd: typeof value.cwd === 'string' ? value.cwd : undefined,
    tasks: normalizeStoredTaskState(value.tasks),
    items: Array.isArray(value.items) ? value.items.flatMap(normalizeTranscriptItem) : [],
  }
}

/** 两类 Thread 共用同一 rollout 编码，避免 Runtime 复制后逐渐偏离普通对话格式。 */
export function serializeChatThreadRollout(
  thread: ChatThreadBase,
  identity: Record<string, unknown>,
): string {
  const timestamp = new Date(thread.updatedAt || Date.now()).toISOString()
  const lines = [
    {
      timestamp,
      type: 'session_meta',
      payload: {
        id: thread.id,
        title: thread.title,
        createdAt: thread.createdAt,
        updatedAt: thread.updatedAt,
        pinnedAt: thread.pinnedAt,
        archivedAt: thread.archivedAt,
        model: thread.chatState.model,
        modelPick: thread.chatState.modelPick,
        cwd: thread.chatState.cwd,
        sessionId: thread.chatState.sessionId,
        sessionBackendId: thread.chatState.sessionBackendId,
        source: 'agentos',
        ...identity,
      },
    },
    {
      timestamp,
      type: 'thread_state',
      payload: {
        sessionId: thread.chatState.sessionId,
        sessionBackendId: thread.chatState.sessionBackendId,
        model: thread.chatState.model,
        modelPick: thread.chatState.modelPick,
        cwd: thread.chatState.cwd,
        tasks: thread.chatState.tasks,
      },
    },
    ...thread.chatState.items.map((item) => ({
      timestamp: new Date(chatTranscriptItemTimestamp(item, thread.updatedAt)).toISOString(),
      type: 'response_item',
      payload: item,
    })),
  ]
  return `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`
}

/** rollout 损坏时保留已成功解析的前缀，让旧普通对话维持原有的部分恢复语义。 */
export function readChatThreadRollout(text: string, fallback: ChatState): ChatState {
  const state: ChatState = {
    sessionId: fallback.sessionId,
    sessionBackendId: fallback.sessionBackendId,
    model: fallback.model,
    modelPick: fallback.modelPick,
    cwd: fallback.cwd,
    tasks: fallback.tasks,
    items: [],
  }
  try {
    for (const line of text.split(/\n/).filter(Boolean)) {
      const event = JSON.parse(line) as unknown
      if (!isRecord(event) || !isRecord(event.payload)) continue
      const payload = event.payload
      if (event.type === 'session_meta' || event.type === 'thread_state') {
        state.sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : state.sessionId
        state.sessionBackendId = isStoredBackendId(payload.sessionBackendId) ? payload.sessionBackendId : state.sessionBackendId
        state.model = typeof payload.model === 'string' ? payload.model : state.model
        state.modelPick = normalizeStoredModelPick(payload.modelPick) ?? state.modelPick
        state.cwd = typeof payload.cwd === 'string' ? payload.cwd : state.cwd
        if (event.type === 'thread_state') state.tasks = normalizeStoredTaskState(payload.tasks) ?? state.tasks
      } else if (event.type === 'response_item') {
        state.items.push(...normalizeTranscriptItem(payload))
      }
    }
  } catch {
    return state
  }
  return state
}

function isStoredBackendId(value: unknown): value is ChatState['sessionBackendId'] {
  return value === 'claude-code' || value === 'codex' || value === 'antigravity' || value === 'deepseek-harness'
}

export function chatTranscriptItemTimestamp(item: ChatState['items'][number], fallback: number): number {
  if (item.type === 'message') return item.completedAt ?? item.createdAt ?? fallback
  if (item.type === 'context_compaction') return item.updatedAt ?? item.createdAt ?? fallback
  return fallback
}

function normalizeStoredTaskState(value: unknown): ChatTaskState | undefined {
  if (!isRecord(value) || !Array.isArray(value.items)) return undefined
  const items = value.items.flatMap(normalizeStoredTaskItem)
  if (items.length === 0) return undefined
  return {
    requestId: typeof value.requestId === 'string' ? value.requestId : undefined,
    updatedAt: toFiniteNumber(value.updatedAt, Date.now()),
    items,
  }
}

function normalizeStoredTaskItem(value: unknown): ChatTaskItem[] {
  if (!isRecord(value) || typeof value.id !== 'string') return []
  const subject = typeof value.subject === 'string' ? value.subject.trim() : ''
  if (!subject) return []
  const status =
    value.status === 'in_progress' || value.status === 'completed' || value.status === 'deleted'
      ? value.status
      : 'pending'
  return [
    {
      id: value.id,
      toolUseId: typeof value.toolUseId === 'string' ? value.toolUseId : undefined,
      subject,
      description: typeof value.description === 'string' ? value.description : undefined,
      activeForm: typeof value.activeForm === 'string' ? value.activeForm : undefined,
      status,
      owner: typeof value.owner === 'string' ? value.owner : undefined,
      blocks: Array.isArray(value.blocks) ? value.blocks.filter((item): item is string => typeof item === 'string') : undefined,
      blockedBy: Array.isArray(value.blockedBy) ? value.blockedBy.filter((item): item is string => typeof item === 'string') : undefined,
      metadata: isRecord(value.metadata) ? value.metadata : undefined,
      createdAt: toFiniteNumber(value.createdAt, Date.now()),
      updatedAt: toFiniteNumber(value.updatedAt, Date.now()),
      order: toFiniteNumber(value.order, 0),
    },
  ]
}

export function normalizeStoredModelPick(value: unknown): ChatModelPick | undefined {
  if (!isRecord(value)) return undefined
  const rawBackendId = typeof value.backendId === 'string' ? value.backendId.trim() : ''
  const providerId = typeof value.providerId === 'string' ? value.providerId.trim() : ''
  const anthropicModel = typeof value.anthropicModel === 'string' ? value.anthropicModel.trim() : ''
  if (!providerId || !anthropicModel) return undefined
  return rawBackendId && rawBackendId !== 'claude-code'
    ? { backendId: rawBackendId, providerId, anthropicModel, ...effortField(value.reasoningEffort) }
    : { providerId, anthropicModel, ...effortField(value.reasoningEffort) }
}

/** The roster and model are stable public references. Never store profile data here. */
function normalizeStoredBotBinding(value: unknown): BotBinding | undefined {
  if (!isRecord(value)) return
  const active = normalizeBotRef(value.active)
  const participants = new Map<string, BotBinding['participants'][number]>()
  if (Array.isArray(value.participants)) {
    for (const candidate of value.participants) {
      const ref = normalizeBotRef(candidate)
      if (ref) participants.set(ref.id, ref)
    }
  }
  if (active) participants.set(active.id, active)
  if (!participants.size) return
  const previousModelPick = normalizeStoredModelPick(value.previousModelPick)
  const stamp = value.sessionStamp
  return {
    ...(active && { active }),
    participants: [...participants.values()],
    ...(previousModelPick && { previousModelPick }),
    ...(active && typeof stamp === 'string' && stamp.trim().length > 0 && stamp.length <= 128 &&
      !/[\u0000-\u001f]/.test(stamp) && { sessionStamp: stamp }),
  }
}

function normalizeTranscriptItem(value: unknown): ChatState['items'] {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.type !== 'string') return []

  const requestId = typeof value.requestId === 'string' ? value.requestId : undefined
  if (value.type === 'commentary' && typeof value.content === 'string') {
    return [{ type: 'commentary', id: value.id, requestId, content: value.content,
      ...(typeof value.blockId === 'string' ? {blockId:value.blockId} : {}) }]
  }
  if (value.type === 'subagent' && typeof value.agentKey === 'string') {
    // 磁盘只恢复公开的步骤，拒绝任意嵌套消息、授权或会话元数据。
    const steps = Array.isArray(value.steps) ? value.steps.flatMap(step =>
      isRecord(step) && (step.type === 'commentary' || step.type === 'tool' || step.type === 'thinking')
        ? normalizeTranscriptItem(step) as AgentStep[] : []) : []
    return [{ type: 'subagent', id: value.id, requestId, agentKey: value.agentKey, steps,
      status: value.status === 'running' || value.status === 'done' || value.status === 'error' || value.status === 'cancelled'
        ? value.status : 'unavailable',
      title: typeof value.title === 'string' ? value.title : undefined,
      task: typeof value.task === 'string' ? value.task : undefined,
      result: typeof value.result === 'string' ? value.result : undefined,
      summaryOnly: value.summaryOnly === true,
      parentKey: typeof value.parentKey === 'string' ? value.parentKey : undefined,
      startedAt: toOptionalFiniteNumber(value.startedAt), durationMs: toOptionalFiniteNumber(value.durationMs),
    }]
  }
  if (value.type === 'message' && (value.role === 'user' || value.role === 'assistant')) {
    const bot = normalizeBotRef(value.bot)
    return [
      {
        type: 'message',
        id: value.id,
        role: value.role,
        ...(bot && { bot }),
        ...(value.group ? {group:publicGroup(value.group)} : {}),
        blockId: typeof value.blockId === 'string' ? value.blockId : undefined,
        content: typeof value.content === 'string' ? value.content : '',
        status:
          value.status === 'streaming' || value.status === 'error' || value.status === 'cancelled'
            ? value.status
            : 'done',
        createdAt: toOptionalFiniteNumber(value.createdAt),
        startedAt: toOptionalFiniteNumber(value.startedAt),
        completedAt: toOptionalFiniteNumber(value.completedAt),
        durationMs: toOptionalFiniteNumber(value.durationMs),
        ...(value.role === 'user' && value.hadLibraryReferences === true && { hadLibraryReferences:true }),
        attachments: normalizeMessageAttachments(value.attachments),
      },
    ]
  }

  if (value.type === 'tool' && typeof value.toolUseId === 'string' && typeof value.name === 'string') {
    return [
      {
        type: 'tool',
        id: value.id,
        requestId: typeof value.requestId === 'string' ? value.requestId : undefined,
        startedAt: toOptionalFiniteNumber(value.startedAt), durationMs: toOptionalFiniteNumber(value.durationMs),
        output: typeof value.output === 'string' ? value.output : undefined,
        toolUseId: value.toolUseId,
        name: value.name,
        inputPreview: typeof value.inputPreview === 'string' ? value.inputPreview : '',
        status:
          value.status === 'running' || value.status === 'error' || value.status === 'denied' || value.status === 'cancelled' ? value.status : 'done',
        detail: typeof value.detail === 'string' ? value.detail : undefined,
      },
    ]
  }

  if (value.type === 'thinking' && typeof value.thinkingId === 'string') {
    return [
      {
        type: 'thinking',
        id: value.id,
        requestId: typeof value.requestId === 'string' ? value.requestId : undefined,
        summary: value.summary === true,
        startedAt: toOptionalFiniteNumber(value.startedAt), durationMs: toOptionalFiniteNumber(value.durationMs),
        thinkingId: value.thinkingId,
        title: typeof value.title === 'string' ? value.title : 'Think',
        content: typeof value.content === 'string' ? value.content : '',
        status: value.status === 'running' || value.status === 'error' || value.status === 'cancelled' ? value.status : 'done',
      },
    ]
  }

  if (value.type === 'context_compaction') {
    return normalizeContextCompactionItem(value)
  }

  if (value.type === 'activity' && typeof value.title === 'string') {
    if (isLegacyContextCompactionActivity(value)) {
      return normalizeLegacyContextCompactionActivity(value)
    }
    return [
      {
        type: 'activity',
        id: value.id,
        requestId: typeof value.requestId === 'string' ? value.requestId : undefined,
        title: value.title,
        status:
          value.status === 'running' || value.status === 'done' || value.status === 'error' || value.status === 'info'
            ? value.status
            : 'info',
        detail: typeof value.detail === 'string' ? value.detail : undefined,
        preview: typeof value.preview === 'string' ? value.preview : undefined,
      },
    ]
  }

  if (value.type === 'file_diff' && typeof value.changeSetId === 'string' && Array.isArray(value.files)) {
    return [
      {
        type: 'file_diff',
        id: value.id,
        requestId: typeof value.requestId === 'string' ? value.requestId : '',
        changeSetId: value.changeSetId,
        checkpointId: typeof value.checkpointId === 'string' ? value.checkpointId : undefined,
        backendId: typeof value.backendId === 'string' && value.backendId.trim() ? value.backendId.trim() : undefined,
        rewindable: typeof value.rewindable === 'boolean' ? value.rewindable : undefined,
        files: normalizeFileDiffFiles(value.files),
        status: normalizeFileChangeSetStatus(value.status),
        detail: typeof value.detail === 'string' ? value.detail : undefined,
      },
    ]
  }

  return []
}

function normalizeContextCompactionItem(value: Record<string, unknown>): ChatContextCompactionItem[] {
  return [
    {
      type: 'context_compaction',
      id: typeof value.id === 'string' ? value.id : 'context-compact-unknown',
      requestId: typeof value.requestId === 'string' ? value.requestId : undefined,
      status: normalizeContextCompactionStatus(value.status),
      trigger: normalizeContextCompactionTrigger(value.trigger),
      preTokens: toOptionalFiniteNumber(value.preTokens),
      postTokens: toOptionalFiniteNumber(value.postTokens),
      durationMs: toOptionalFiniteNumber(value.durationMs),
      preservedMessageCount: toOptionalFiniteNumber(value.preservedMessageCount),
      summary: typeof value.summary === 'string' ? value.summary : undefined,
      error: typeof value.error === 'string' ? value.error : undefined,
      createdAt: toOptionalFiniteNumber(value.createdAt),
      updatedAt: toOptionalFiniteNumber(value.updatedAt),
    },
  ]
}

function normalizeLegacyContextCompactionActivity(value: Record<string, unknown>): ChatContextCompactionItem[] {
  const detail = typeof value.detail === 'string' ? value.detail : ''
  const tokenMatch = detail.match(/([0-9,]+)\s*tokens(?:\s*·\s*->\s*([0-9,]+))?/i)
  return [
    {
      type: 'context_compaction',
      id: value.id === 'sdk-compact' ? 'context-compact-legacy' : typeof value.id === 'string' ? value.id : 'context-compact-legacy',
      requestId: typeof value.requestId === 'string' ? value.requestId : undefined,
      status: normalizeContextCompactionStatus(value.status),
      trigger: normalizeContextCompactionTrigger(detail.includes('自动') || /auto/i.test(detail) ? 'auto' : detail.includes('手动') || /manual/i.test(detail) ? 'manual' : undefined),
      preTokens: tokenMatch ? numberFromCompactToken(tokenMatch[1]) : undefined,
      postTokens: tokenMatch?.[2] ? numberFromCompactToken(tokenMatch[2]) : undefined,
      summary: typeof value.preview === 'string' ? value.preview : undefined,
    },
  ]
}

function isLegacyContextCompactionActivity(value: Record<string, unknown>): boolean {
  const title = typeof value.title === 'string' ? value.title.trim() : ''
  const id = typeof value.id === 'string' ? value.id : ''
  return id.includes('cli-compact') || id.includes('sdk-compact') || title === '压缩上下文' || title.toLowerCase() === 'compact context'
}

// --- Module helpers / 模块内工具 ---

function normalizeMessageAttachments(value: unknown): ChatMessageAttachment[] | undefined {
  if (!Array.isArray(value)) return undefined
  const attachments = value
    .map((item): ChatMessageAttachment | undefined => {
      if (!isRecord(item) || typeof item.id !== 'string' || typeof item.name !== 'string') return undefined
      const kind = item.kind === 'image' || item.kind === 'text' ? item.kind : undefined
      if (!kind) return undefined
      return {
        id: item.id,
        kind,
        name: item.name,
        path: typeof item.path === 'string' ? item.path : '',
        mimeType: typeof item.mimeType === 'string' ? item.mimeType : '',
        size: toFiniteNumber(item.size, 0),
        preview: typeof item.preview === 'string' ? item.preview : undefined,
        dataUrl: typeof item.dataUrl === 'string' ? item.dataUrl : undefined,
      }
    })
    .filter((item): item is ChatMessageAttachment => Boolean(item))
  return attachments.length ? attachments : undefined
}

function normalizeFileDiffFiles(value: unknown): ClaudeFileDiffFile[] {
  if (!Array.isArray(value)) return []
  return value
    .map((file): ClaudeFileDiffFile | undefined => {
      if (!isRecord(file)) return undefined
      return {
        path: typeof file.path === 'string' ? file.path : '',
        relativePath: typeof file.relativePath === 'string' ? file.relativePath : typeof file.path === 'string' ? file.path : '',
        status: normalizeFileDiffStatus(file.status),
        additions: toFiniteNumber(file.additions, 0),
        deletions: toFiniteNumber(file.deletions, 0),
        hunks: normalizeFileDiffHunks(file.hunks),
        truncated: file.truncated === true || undefined,
      }
    })
    .filter((file): file is ClaudeFileDiffFile => Boolean(file))
}

function normalizeFileDiffHunks(value: unknown): ClaudeFileDiffFile['hunks'] {
  if (!Array.isArray(value)) return []
  return value
    .map((hunk): ClaudeFileDiffHunk | undefined => {
      if (!isRecord(hunk) || !Array.isArray(hunk.lines)) return undefined
      const lines = hunk.lines
        .map((line): ClaudeFileDiffLine | undefined => {
          if (!isRecord(line)) return undefined
          const kind = normalizeFileDiffLineKind(line.kind)
          return {
            kind,
            content: typeof line.content === 'string' ? line.content : '',
            oldLineNumber: typeof line.oldLineNumber === 'number' ? line.oldLineNumber : undefined,
            newLineNumber: typeof line.newLineNumber === 'number' ? line.newLineNumber : undefined,
          }
        })
        .filter((line): line is ClaudeFileDiffLine => Boolean(line))
      return {
        oldStart: toFiniteNumber(hunk.oldStart, 0),
        oldLines: toFiniteNumber(hunk.oldLines, 0),
        newStart: toFiniteNumber(hunk.newStart, 0),
        newLines: toFiniteNumber(hunk.newLines, 0),
        lines,
      }
    })
    .filter((hunk): hunk is ClaudeFileDiffHunk => Boolean(hunk))
}

function normalizeFileChangeSetStatus(value: unknown): ClaudeFileChangeSetStatus {
  if (value === 'reviewed' || value === 'reverted' || value === 'error') return value
  return 'captured'
}

function normalizeContextCompactionStatus(value: unknown): ChatContextCompactionItem['status'] {
  if (value === 'running' || value === 'error') return value
  return 'done'
}

function normalizeContextCompactionTrigger(value: unknown): ChatContextCompactionItem['trigger'] {
  if (value === 'manual' || value === 'auto') return value
  return 'unknown'
}

function normalizeFileDiffStatus(value: unknown): ClaudeFileDiffFileStatus {
  if (value === 'added' || value === 'modified' || value === 'deleted') return value
  return 'unknown'
}

function normalizeFileDiffLineKind(value: unknown): ClaudeFileDiffLineKind {
  if (value === 'add' || value === 'delete') return value
  return 'context'
}

function toFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function toOptionalFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function numberFromCompactToken(value: string): number | undefined {
  const number = Number(value.replace(/,/g, ''))
  return Number.isFinite(number) ? number : undefined
}

function normalizeThreadPurpose(value: unknown): WorkspaceThread['purpose'] {
  return value === 'home-plugin-customization' ||
    value === 'home-plugin-card-customization' ||
    value === 'task-run' ||
    value === 'skill-run'
    ? value
    : undefined
}

export function normalizeProjectThreadCreationSource(value: unknown): ProjectThreadCreationSource {
  if (!isRecord(value)) return { kind: 'user' }
  if (value.kind === 'user') {
    // 沿用已有的 creationSource JSON。老版本没有父级，不按标题或会话 ID 猜。
    for (const key of ['parentThreadId','originThreadId'] as const) {
      const id=value[key]
      if (typeof id==='string' && id.trim() && id.length<=256) return {kind:'user',[key]:id.trim()}
    }
  }
  if (value.kind === 'app-command') return { kind: 'app-command' }
  if (
    value.kind === 'website' &&
    typeof value.bindingId === 'string' &&
    value.bindingId.trim() &&
    typeof value.receivedAt === 'number' &&
    Number.isFinite(value.receivedAt)
  ) {
    return { kind: 'website', bindingId: value.bindingId.trim(), receivedAt: value.receivedAt }
  }
  return { kind: 'user' }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
