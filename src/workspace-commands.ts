/**
 * Main-owned durable workspace commands.
 *
 * `FIX-WS-01`: project lifecycle and sidebar/home preferences used to be
 * mutated by the renderer's `WorkspaceSession` and persisted by its autosave.
 * The Project Chat cutover disabled that autosave, so those mutations stopped
 * reaching Main at all.  This module is the single pure definition of those
 * transitions; Main applies it inside the workspace operation coordinator and
 * the renderer only submits intents.
 *
 * The command union deliberately carries **no** snapshot payload (no threads,
 * projects, chatState or revision).  Main always derives durable content from
 * its own store, so a redacted renderer projection can never be written back.
 */

import { isBotHome } from './bot-profiles'
import { usesBotHomePath } from './project-path'
import type { ChatWorkspaceState, ProjectHomeViewMode, WorkspaceMetadataState, WorkspaceProject } from './components/types'
import { COLLECTION_ITEMS, collectionLibraries } from './project-app/collection'

export type WorkspaceCommand =
  | import('./project-app/contract').ConfigureProject
  | { type: 'project.create'; name: string; path: string }
  | { type: 'project.remove'; projectId: string }
  | { type: 'project.relocate'; projectId: string; path: string }
  | { type: 'project.setPinned'; projectId: string; pinned: boolean }
  | { type: 'project.reorder'; projectId: string; targetProjectId: string; position: 'before' | 'after' }
  | {
      type: 'preferences.set'
      sidebarCollapsed?: boolean
      collapsedProjectIds?: string[]
      projectHomeViewModes?: Record<string, ProjectHomeViewMode>
    }

export type WorkspaceCommandType = WorkspaceCommand['type']

export type WorkspaceCommandErrorCode =
  | 'invalid-command'
  | 'workspace-unavailable'
  | 'workspace-conflict'
  | 'project-missing'
  | 'project-last-remaining'
  | 'workspace-save-failed'

export type WorkspaceCommandResult =
  | { ok: true; workspace: ChatWorkspaceState; projectId?: string }
  | { ok: false; code: WorkspaceCommandErrorCode; message: string }

export type WorkspaceCommandApplyResult =
  | { ok: true; state: ChatWorkspaceState; changed: boolean; projectId?: string }
  | { ok: false; code: WorkspaceCommandErrorCode; message: string }

export type WorkspaceCommandContext = {
  now: number
  createProjectId: () => string
  preparedSpace?: import('./project-app/contract').ProjectSpace
}

const MAX_NAME_LENGTH = 120
const MAX_PATH_LENGTH = 4_096
const MAX_ID_LENGTH = 200
const MAX_COLLAPSED_IDS = 2_000

/** Allowed keys per variant. Anything else is rejected, never ignored. */
const COMMAND_KEYS: Record<WorkspaceCommandType, readonly string[]> = {
  'project.create': ['type', 'name', 'path'],
  'project.configure': ['type', 'projectId', 'name', 'paths', 'folderIds', 'webPageId', 'home', 'source', 'collectionRoot', 'allowNewChat', 'showInNavigation'],
  'project.remove': ['type', 'projectId'],
  'project.relocate': ['type', 'projectId', 'path'],
  'project.setPinned': ['type', 'projectId', 'pinned'],
  'project.reorder': ['type', 'projectId', 'targetProjectId', 'position'],
  'preferences.set': ['type', 'sidebarCollapsed', 'collapsedProjectIds', 'projectHomeViewModes'],
}

function invalid(message: string): { ok: false; code: 'invalid-command'; message: string } {
  return { ok: false, code: 'invalid-command', message }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readId(value: unknown, label: string): { ok: true; value: string } | { ok: false; code: 'invalid-command'; message: string } {
  if (typeof value !== 'string') return invalid(`${label} 无效`)
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > MAX_ID_LENGTH) return invalid(`${label} 无效`)
  return { ok: true, value: trimmed }
}

function targetsBotHome(command: { projectId?: unknown; targetProjectId?: unknown }) {
  return [command.projectId, command.targetProjectId].some(id => typeof id === 'string' && isBotHome(id.trim()))
}

/**
 * Strict parser. Unknown or extra keys fail the whole command; there is no
 * lenient path that silently drops a field.
 */
export function parseWorkspaceCommand(
  value: unknown,
): { ok: true; command: WorkspaceCommand } | { ok: false; code: 'invalid-command'; message: string } {
  if (!isRecord(value)) return invalid('工作区命令无效')
  if (targetsBotHome(value)) return invalid('助手私聊不支持项目管理')
  const type = value.type
  if (typeof type !== 'string' || !(type in COMMAND_KEYS)) return invalid('工作区命令类型无效')
  const allowed = COMMAND_KEYS[type as WorkspaceCommandType]
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) return invalid(`工作区命令包含不允许的字段：${key}`)
  }

  if (type === 'project.configure') {
    const { name, paths, home, source, projectId, folderIds, collectionRoot } = value
    const { showInNavigation, allowNewChat } = value
    if ([showInNavigation, allowNewChat].some(v => v !== undefined && typeof v !== 'boolean')) return invalid('导航和对话设置无效')
    const validPath = (path: unknown): path is string => typeof path === 'string' && !!path.trim() && path.length <= MAX_PATH_LENGTH && !path.includes('\0')
    if (typeof name !== 'string' || !name.trim() || name.length > MAX_NAME_LENGTH ||
        !Array.isArray(paths) || !paths.length || paths.length > 32 || ![...paths].every(validPath) ||
        (projectId !== undefined && !readId(projectId, '项目').ok) ||
        (home !== 'default' && home !== 'use' && home !== 'create' && home !== 'import' && home !== 'detach') ||
        (home === 'import' ? !validPath(source) : source !== undefined)) return invalid('项目目录或应用设置无效')
    const webPageId = value.webPageId
    if (webPageId !== undefined && (!projectId || home !== 'default' || typeof webPageId !== 'string' || !readId(webPageId, '网页').ok)) return invalid('项目网页设置无效')
    const trimmedName = name.trim()
    let validatedCollectionRoot: string | undefined
    if (collectionRoot !== undefined) {
      if (!validPath(collectionRoot)) return invalid('合集根目录无效')
      if (projectId !== undefined || folderIds !== undefined) return invalid('合集导入仅支持新建项目')
      if (home !== 'import') return invalid('合集导入必须使用导入应用模式')
      const item = COLLECTION_ITEMS.find((entry) => entry.name === trimmedName)
      if (!item) return invalid('合集项目名称无效')
      const expectedPathCount = 1 + collectionLibraries(item).length
      if (paths.length !== expectedPathCount) {
        return invalid(`合集导入必须提供应用目录与资料目录共 ${expectedPathCount} 个目录`)
      }
      validatedCollectionRoot = collectionRoot
    }
    if (folderIds !== undefined) {
      if (!projectId || !Array.isArray(folderIds) || folderIds.length !== paths.length) return invalid('重新定位的文件夹列表无效')
      const seen = new Set<string>()
      for (const id of folderIds) {
        if (id === null) continue
        if (typeof id !== 'string' || id.trim() !== id || !readId(id, '文件夹').ok || id.includes('\0') || seen.has(id)) {
          return invalid('重新定位的文件夹标识无效或重复')
        }
        seen.add(id)
      }
      if (!seen.size) return invalid('未指定重新定位的文件夹')
    }
    return { ok: true, command: {
      type, projectId: projectId as string | undefined, name: trimmedName, paths: [...paths], home, source: source as string | undefined,
      ...(typeof showInNavigation === 'boolean' && { showInNavigation }),
      ...(typeof allowNewChat === 'boolean' && { allowNewChat }),
      ...(webPageId && { webPageId }),
      ...(folderIds && { folderIds: [...folderIds] }),
      ...(validatedCollectionRoot !== undefined && { collectionRoot: validatedCollectionRoot }),
    } }
  }

  if (type === 'project.create') {
    if (typeof value.name !== 'string') return invalid('项目名称无效')
    const name = value.name.trim()
    if (!name || name.length > MAX_NAME_LENGTH) return invalid('项目名称无效')
    if (typeof value.path !== 'string') return invalid('项目路径无效')
    const path = value.path.trim()
    if (!path || path.length > MAX_PATH_LENGTH) return invalid('项目路径无效')
    return { ok: true, command: { type, name, path } }
  }

  if (type === 'project.remove') {
    const projectId = readId(value.projectId, '项目标识')
    if (!projectId.ok) return projectId
    return { ok: true, command: { type, projectId: projectId.value } }
  }

  if (type === 'project.relocate') {
    const projectId = readId(value.projectId, '项目标识')
    if (!projectId.ok) return projectId
    if (typeof value.path !== 'string') return invalid('项目路径无效')
    const path = value.path.trim()
    if (!path || path.length > MAX_PATH_LENGTH) return invalid('项目路径无效')
    return { ok: true, command: { type, projectId: projectId.value, path } }
  }

  if (type === 'project.setPinned') {
    const projectId = readId(value.projectId, '项目标识')
    if (!projectId.ok) return projectId
    if (typeof value.pinned !== 'boolean') return invalid('置顶目标值必须是布尔值')
    return { ok: true, command: { type, projectId: projectId.value, pinned: value.pinned } }
  }

  if (type === 'project.reorder') {
    const projectId = readId(value.projectId, '项目标识')
    if (!projectId.ok) return projectId
    const targetProjectId = readId(value.targetProjectId, '目标项目标识')
    if (!targetProjectId.ok) return targetProjectId
    if (value.position !== 'before' && value.position !== 'after') return invalid('排序位置无效')
    return { ok: true, command: { type, projectId: projectId.value, targetProjectId: targetProjectId.value, position: value.position } }
  }

  const command: WorkspaceCommand = { type: 'preferences.set' }
  if (value.sidebarCollapsed !== undefined) {
    if (typeof value.sidebarCollapsed !== 'boolean') return invalid('侧栏折叠状态无效')
    command.sidebarCollapsed = value.sidebarCollapsed
  }
  if (value.collapsedProjectIds !== undefined) {
    if (!Array.isArray(value.collapsedProjectIds) || value.collapsedProjectIds.length > MAX_COLLAPSED_IDS) return invalid('折叠项目列表无效')
    const ids: string[] = []
    for (const entry of value.collapsedProjectIds) {
      const id = readId(entry, '折叠项目标识')
      if (!id.ok) return id
      if (!ids.includes(id.value)) ids.push(id.value)
    }
    command.collapsedProjectIds = ids
  }
  if (value.projectHomeViewModes !== undefined) {
    if (!isRecord(value.projectHomeViewModes)) return invalid('项目首页视图模式无效')
    const modes: Record<string, ProjectHomeViewMode> = {}
    for (const [key, mode] of Object.entries(value.projectHomeViewModes)) {
      const id = readId(key, '项目标识')
      if (!id.ok) return id
      if (mode !== 'overview' && mode !== 'runtime') return invalid('项目首页视图模式无效')
      modes[id.value] = mode
    }
    command.projectHomeViewModes = modes
  }
  if (
    command.sidebarCollapsed === undefined &&
    command.collapsedProjectIds === undefined &&
    command.projectHomeViewModes === undefined
  ) {
    return invalid('偏好命令至少需要一个字段')
  }
  return { ok: true, command }
}

/** Stable sidebar order: persisted manual order first, then pinned + recency. */
export function orderedWorkspaceProjectIds(
  projects: readonly WorkspaceProject[],
  persistedOrder: readonly string[],
): string[] {
  const visible = projects.filter(project => !isBotHome(project.id))
  const projectIds = new Set(visible.map((project) => project.id))
  const ordered = persistedOrder.filter((id) => projectIds.has(id))
  const orderedSet = new Set(ordered)
  const remaining = visible
    .filter((project) => !orderedSet.has(project.id))
    .sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0) || b.createdAt - a.createdAt)
    .map((project) => project.id)
  return [...ordered, ...remaining]
}

function withActiveWorkspaceTab<S extends WorkspaceMetadataState>(state: S, activeWorkspaceTabId: string): S {
  return { ...state, activeWorkspaceTabId, activeLocalAppTabId: activeWorkspaceTabId } as S
}

export function createWorkspaceProject<S extends WorkspaceMetadataState>(
  input: { id: string; name: string; path: string },
  state: S,
  now: number,
): S {
  if (isBotHome(input.id) || usesBotHomePath(state.projects, input.path) ||
      state.projects.some((project) => project.id === input.id)) return state
  const project: WorkspaceProject = {
    id: input.id,
    name: input.name,
    path: input.path,
    createdAt: now,
    updatedAt: now,
  }
  return withActiveWorkspaceTab({
    ...state,
    activeProjectId: input.id,
    activeThreadId: '',
    projects: [project, ...state.projects],
    sidebarPrefs: {
      ...state.sidebarPrefs,
      projectOrderIds: [input.id, ...orderedWorkspaceProjectIds(state.projects, state.sidebarPrefs.projectOrderIds)],
    },
  }, '')
}

export function removeWorkspaceProject<S extends WorkspaceMetadataState>(state: S, projectId: string): S {
  if (isBotHome(projectId) || state.projects.filter(project => !isBotHome(project.id)).length <= 1) return state
  if (!state.projects.some((project) => project.id === projectId)) return state
  const projects = state.projects.filter((project) => project.id !== projectId)
  const projectHomeViewModes = { ...(state.projectHomeViewModes ?? {}) }
  delete projectHomeViewModes[projectId]
  const removed = new Set((state.workspaceTabs ?? []).filter(t => t.projectId === projectId).map(t => t.runtimeDefinitionId))
  const workspaceTabs = (state.workspaceTabs ?? []).filter(t => t.projectId !== projectId)
  const selected = workspaceTabs.some(t => t.id === state.activeWorkspaceTabId) ? state.activeWorkspaceTabId : ''
  return {
    ...state, workspaceTabs, localAppTabs: workspaceTabs, activeWorkspaceTabId: selected, activeLocalAppTabId: selected,
    projects,
    threads: state.threads.filter((thread) => thread.projectId !== projectId),
    runtimeDefinitions: (state.runtimeDefinitions ?? []).filter(
      (definition) => !removed.has(definition.id) && (definition.owner?.kind !== 'project' || definition.owner.projectId !== projectId),
    ),
    projectHomeViewModes,
    activeProjectId: state.activeProjectId === projectId ? projects.find(project => !isBotHome(project.id))?.id ?? '' : state.activeProjectId,
    activeThreadId: state.activeProjectId === projectId ? '' : state.activeThreadId,
    sidebarPrefs: {
      ...state.sidebarPrefs,
      collapsedProjectIds: state.sidebarPrefs.collapsedProjectIds.filter((id) => id !== projectId),
      projectOrderIds: state.sidebarPrefs.projectOrderIds.filter((id) => id !== projectId),
    },
  } as S
}

export function relocateWorkspaceProject<S extends WorkspaceMetadataState>(
  state: S,
  projectId: string,
  path: string,
  now: number,
): S {
  if (isBotHome(projectId) || usesBotHomePath(state.projects, path)) return state
  let changed = false
  const projects = state.projects.map((project) => {
    if (project.id !== projectId) return project
    changed = true
    const space = project.space
    if (!space) return { ...project, path, pathMissing: undefined, updatedAt: now }
    const primary = { ...space.folders[0], path, name: path.split(/[\\/]/).pop() || path }
    return { ...project, path, pathMissing: undefined, updatedAt: now,
      space: { ...space, folders: [primary, ...space.folders.slice(1).filter(f => f.path !== path)] } }
  })
  return changed ? { ...state, projects } as S : state
}

export function setWorkspaceProjectPinned<S extends WorkspaceMetadataState>(
  state: S,
  projectId: string,
  pinned: boolean,
  now: number,
): S {
  if (isBotHome(projectId)) return state
  const target = state.projects.find((project) => project.id === projectId)
  if (!target) return state
  if (Boolean(target.pinnedAt) === pinned) return state
  const currentOrder = orderedWorkspaceProjectIds(state.projects, state.sidebarPrefs.projectOrderIds)
  return {
    ...state,
    projects: state.projects.map((project) =>
      project.id === projectId ? { ...project, pinnedAt: pinned ? now : undefined, updatedAt: now } : project,
    ),
    sidebarPrefs: {
      ...state.sidebarPrefs,
      projectOrderIds: pinned ? [projectId, ...currentOrder.filter((id) => id !== projectId)] : currentOrder,
    },
  } as S
}

export function reorderWorkspaceProject<S extends WorkspaceMetadataState>(
  state: S,
  projectId: string,
  targetProjectId: string,
  position: 'before' | 'after',
): S {
  if (isBotHome(projectId) || isBotHome(targetProjectId) || projectId === targetProjectId) return state
  const projectIds = new Set(state.projects.map((project) => project.id))
  if (!projectIds.has(projectId) || !projectIds.has(targetProjectId)) return state
  const currentOrder = orderedWorkspaceProjectIds(state.projects, state.sidebarPrefs.projectOrderIds)
  const withoutDragged = currentOrder.filter((id) => id !== projectId)
  const targetIndex = withoutDragged.indexOf(targetProjectId)
  if (targetIndex === -1) return state
  const insertIndex = position === 'before' ? targetIndex : targetIndex + 1
  const nextOrder = [...withoutDragged.slice(0, insertIndex), projectId, ...withoutDragged.slice(insertIndex)]
  if (nextOrder.join('\n') === currentOrder.join('\n')) return state
  return { ...state, sidebarPrefs: { ...state.sidebarPrefs, projectOrderIds: nextOrder } } as S
}

export function setWorkspacePreferences(
  state: ChatWorkspaceState,
  patch: {
    sidebarCollapsed?: boolean
    collapsedProjectIds?: readonly string[]
    projectHomeViewModes?: Record<string, ProjectHomeViewMode>
  },
): ChatWorkspaceState {
  const projectIds = new Set(state.projects.filter(project => !isBotHome(project.id)).map((project) => project.id))
  const sidebarPrefs = {
    ...state.sidebarPrefs,
    collapsed: patch.sidebarCollapsed ?? state.sidebarPrefs.collapsed,
    collapsedProjectIds: patch.collapsedProjectIds
      ? patch.collapsedProjectIds.filter((id) => projectIds.has(id))
      : state.sidebarPrefs.collapsedProjectIds,
  }
  // Unknown projects are dropped rather than rejected: a stale renderer view
  // must not be able to resurrect a removed project id in durable prefs.
  const projectHomeViewModes = patch.projectHomeViewModes
    ? {
        ...(state.projectHomeViewModes ?? {}),
        ...Object.fromEntries(
          Object.entries(patch.projectHomeViewModes).filter(([projectId]) => projectIds.has(projectId)),
        ),
      }
    : state.projectHomeViewModes
  return { ...state, sidebarPrefs, projectHomeViewModes }
}

function normalizeComparePath(value: string): string {
  return value.length > 1 ? value.replace(/[\\/]+$/, '') : value
}

function sameComparePath(left: string, right: string): boolean {
  return normalizeComparePath(left) === normalizeComparePath(right)
}

export function applyWorkspaceCommand(
  state: ChatWorkspaceState,
  command: WorkspaceCommand,
  context: WorkspaceCommandContext,
): WorkspaceCommandApplyResult {
  if ('projectId' in command && targetsBotHome(command)) return invalid('助手私聊不支持项目管理')
  if (('path' in command && usesBotHomePath(state.projects, command.path)) ||
      context.preparedSpace?.folders.some(folder => usesBotHomePath(state.projects, folder.path))) {
    return invalid('助手私聊目录无法用作项目')
  }
  if (command.type === 'project.configure') {
    const space = context.preparedSpace
    if (!space?.folders.length) return invalid('目录尚未验证')
    const projectId = command.projectId ?? context.createProjectId()
    if (isBotHome(projectId)) return invalid('助手私聊不支持项目管理')
    const old = state.projects.find(p => p.id === projectId)
    if (command.projectId && !old) return { ok: false, code: 'project-missing', message: '项目不存在' }
    if (!command.projectId && old) return invalid('项目标识冲突')
    const path = space.folders[0].path
    if (command.collectionRoot !== undefined) {
      if (command.projectId || command.folderIds || old) return invalid('合集导入仅支持新建项目')
      const targetName = command.name.trim()
      const item = COLLECTION_ITEMS.find((entry) => entry.name === targetName)
      if (!item) return invalid('合集项目名称无效')
      const expectedPathCount = 1 + collectionLibraries(item).length
      if (
        command.home !== 'import' ||
        command.paths.length !== expectedPathCount ||
        space.folders.length !== expectedPathCount ||
        !space.home?.enabled ||
        !space.home.appId
      ) {
        return invalid('合集项目空间配置无效')
      }
      const seenFolderPaths = new Set<string>()
      for (const folder of space.folders) {
        const normalized = normalizeComparePath(folder.path)
        if (seenFolderPaths.has(normalized)) return invalid('合集项目空间包含重复目录')
        seenFolderPaths.add(normalized)
      }
      const targetHomeRoot = space.home.root
      const targetAppId = space.home.appId
      for (const existing of state.projects) {
        if (existing.id === projectId) continue
        if (existing.name.trim() === targetName) {
          return { ok: false, code: 'workspace-conflict', message: `已存在同名项目：${existing.name}` }
        }
        if (
          sameComparePath(existing.path, path) ||
          existing.space?.folders.some((folder) => sameComparePath(folder.path, path)) ||
          (existing.space?.home?.root && sameComparePath(existing.space.home.root, targetHomeRoot))
        ) {
          return { ok: false, code: 'workspace-conflict', message: `已存在同路径项目：${existing.name}` }
        }
        if (existing.space?.home?.appId === targetAppId) {
          return { ok: false, code: 'workspace-conflict', message: `已存在同应用 ID 项目：${existing.name}` }
        }
      }
    }
    const base = old ? state : createWorkspaceProject({ id: projectId, name: command.name, path }, state, context.now)
    // Explicit relocations move history by identity. Removing or reordering folders
    // must never redirect a thread to whichever path now occupies its former index.
    const relocated = new Map<string, string>()
    for (const [index, id] of command.folderIds?.entries() ?? []) {
      if (id === null) continue
      const from = old?.space ? old.space.folders.find(f => f.id === id)?.path : old?.id === id ? old.path : undefined
      const to = space.folders[index]
      if (!from || !to || (old?.space && to.id !== id)) return invalid('无法确认重新定位的文件夹')
      relocated.set(from, to.path)
    }
    // On first upgrade only, the old path may still be a symlink or OS alias.
    // Match its exact input, then use the canonical path already verified by Main.
    if (old && !old.space && !relocated.has(old.path)) {
      const index = command.paths.indexOf(old.path)
      if (index >= 0) {
        const canonical = space.folders[index]
        if (!canonical) return invalid('无法确认原项目文件夹')
        relocated.set(old.path, canonical.path)
      }
    }
    const rootsChanged = JSON.stringify(old?.space?.folders.map(f => f.path) ?? [old?.path]) !== JSON.stringify(space.folders.map(f => f.path))
    const threads = old ? base.threads.map(t => {
      if (t.projectId !== projectId) return t
      const cwd = t.chatState.cwd || old.path
      return { ...t, chatState: {
        ...t.chatState, cwd: relocated.get(cwd) ?? cwd,
        ...(rootsChanged ? { sessionId: undefined, sessionBackendId: undefined } : {}),
      } }
    }) : base.threads
    const projects = base.projects.map(p => p.id !== projectId ? p : {
      ...p, path, name: command.name, space, pathMissing: undefined, updatedAt: context.now,
    })
    if (command.webPageId && !base.workspaceTabs.some(page => page.projectId === projectId && page.id === command.webPageId)) return invalid('该网页不属于此项目')
    const projectHomeViewModes: Record<string, ProjectHomeViewMode> = {
      ...base.projectHomeViewModes, [projectId]: command.webPageId ? `web:${command.webPageId}` : 'overview',
    }
    return { ok: true, changed: true, projectId, state: withActiveWorkspaceTab({
      ...base, projects, threads, projectHomeViewModes, activeProjectId: projectId, activeThreadId: '',
    }, '') }
  }
  if (command.type === 'project.create') {
    const projectId = context.createProjectId()
    const next = createWorkspaceProject({ id: projectId, name: command.name, path: command.path }, state, context.now)
    if (next === state) return { ok: false, code: 'invalid-command', message: '项目标识冲突，请重试' }
    return { ok: true, state: next, changed: true, projectId }
  }

  if (command.type === 'project.remove') {
    if (!state.projects.some((project) => project.id === command.projectId)) {
      return { ok: false, code: 'project-missing', message: '项目不存在' }
    }
    if (state.projects.filter(project => !isBotHome(project.id)).length <= 1) {
      return { ok: false, code: 'project-last-remaining', message: '至少需要保留一个项目' }
    }
    const next = removeWorkspaceProject(state, command.projectId)
    return { ok: true, state: next, changed: next !== state, projectId: command.projectId }
  }

  if (command.type === 'project.relocate') {
    if (!state.projects.some((project) => project.id === command.projectId)) {
      return { ok: false, code: 'project-missing', message: '项目不存在' }
    }
    const previous = state.projects.find(p => p.id === command.projectId)
    const next = relocateWorkspaceProject(state, command.projectId, command.path, context.now)
    if (previous?.path !== command.path) next.threads = next.threads.map(t => t.projectId === command.projectId
      ? { ...t, chatState: { ...t.chatState, sessionId: undefined, sessionBackendId: undefined,
          cwd: !t.chatState.cwd || t.chatState.cwd === previous?.path ? command.path : t.chatState.cwd } } : t)
    return { ok: true, state: next, changed: next !== state, projectId: command.projectId }
  }

  if (command.type === 'project.setPinned') {
    if (!state.projects.some((project) => project.id === command.projectId)) {
      return { ok: false, code: 'project-missing', message: '项目不存在' }
    }
    const next = setWorkspaceProjectPinned(state, command.projectId, command.pinned, context.now)
    return { ok: true, state: next, changed: next !== state, projectId: command.projectId }
  }

  if (command.type === 'project.reorder') {
    const known = new Set(state.projects.map((project) => project.id))
    if (!known.has(command.projectId) || !known.has(command.targetProjectId)) {
      return { ok: false, code: 'project-missing', message: '项目不存在' }
    }
    const next = reorderWorkspaceProject(state, command.projectId, command.targetProjectId, command.position)
    return { ok: true, state: next, changed: next !== state, projectId: command.projectId }
  }

  const next = setWorkspacePreferences(state, command)
  return { ok: true, state: next, changed: next !== state }
}

/** Readback assertion shared by Main and its tests. */
export function workspaceCommandApplied(
  persisted: ChatWorkspaceState,
  command: WorkspaceCommand,
  projectId?: string,
): boolean {
  switch (command.type) {
    case 'project.configure':
      return persisted.projects.some(p => p.id === projectId && p.name === command.name &&
        p.space?.folders.length === command.paths.length && p.path === p.space.folders[0].path &&
        (!command.webPageId || persisted.projectHomeViewModes[p.id] === `web:${command.webPageId}`) &&
        Boolean(p.space.home?.enabled) === ['use', 'create', 'import'].includes(command.home))
    case 'project.create':
      return Boolean(projectId) && persisted.projects.some((project) => project.id === projectId)
    case 'project.remove':
      return !persisted.projects.some((project) => project.id === command.projectId)
    case 'project.relocate':
      return persisted.projects.some((project) => project.id === command.projectId && project.path === command.path)
    case 'project.setPinned':
      return persisted.projects.some(
        (project) => project.id === command.projectId && Boolean(project.pinnedAt) === command.pinned,
      )
    case 'project.reorder': {
      const order = orderedWorkspaceProjectIds(persisted.projects, persisted.sidebarPrefs.projectOrderIds)
      const from = order.indexOf(command.projectId)
      const to = order.indexOf(command.targetProjectId)
      if (from < 0 || to < 0) return false
      return command.position === 'before' ? from < to : from > to
    }
    case 'preferences.set': {
      if (command.sidebarCollapsed !== undefined && persisted.sidebarPrefs.collapsed !== command.sidebarCollapsed) return false
      if (command.projectHomeViewModes) {
        const known = new Set(persisted.projects.filter(project => !isBotHome(project.id)).map((project) => project.id))
        for (const [id, mode] of Object.entries(command.projectHomeViewModes)) {
          if (known.has(id) && persisted.projectHomeViewModes?.[id] !== mode) return false
        }
      }
      return true
    }
  }
}
