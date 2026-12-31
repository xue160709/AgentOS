import { validNavigation, type NavigationItem, type NavigationPreferences } from './navigation'
import type { AppExtensions, WebBounds } from './extensions'
/** The first folder is the default cwd. Positions never identify a folder. */
export type ProjectFolder = { id: string; path: string; name: string }
export type HomeBinding = { root: string; appId: string; enabled: boolean }
export type ProjectSpace = NavigationPreferences & { navigation?: NavigationItem[]; folders: ProjectFolder[]; home?: HomeBinding }
export type ConfigureProject = NavigationPreferences & {
  type: 'project.configure'
  projectId?: string
  name: string
  paths: string[]
  /** Explicit relocation only, aligned with paths. null uses canonical path identity. */
  folderIds?: (string | null)[]
  home: 'default' | 'create' | 'use' | 'import' | 'detach'
  webPageId?: string
  source?: string
  collectionRoot?: string
}

export function normalizeProjectSpace(value: unknown, primary: string): ProjectSpace | undefined {
  if (!value || typeof value !== 'object') return
  const { folders, home } = value as ProjectSpace
  if (!Array.isArray(folders) || !folders.length || folders.length > 32 || folders[0]?.path !== primary) return
  const ids = new Set<string>(), paths = new Set<string>()
  for (const folder of folders) {
    if (!folder || typeof folder.path !== 'string' || !folder.path || typeof folder.name !== 'string' ||
        typeof folder.id !== 'string' || !folder.id || ids.has(folder.id) || paths.has(folder.path)) return
    ids.add(folder.id)
    paths.add(folder.path)
  }
  const result: ProjectSpace = { folders: folders.map(({ id, path, name }) => ({ id, path, name })) }
  if (home && typeof home.root === 'string' && home.root && typeof home.appId === 'string' &&
      /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(home.appId) && typeof home.enabled === 'boolean') {
    result.home = { root: home.root, appId: home.appId, enabled: home.enabled }
  }
  const prefs = value as ProjectSpace
  if (typeof prefs.showInNavigation === 'boolean') result.showInNavigation = prefs.showInNavigation
  if (typeof prefs.allowNewChat === 'boolean') result.allowNewChat = prefs.allowNewChat
  if (validNavigation(prefs.navigation)) result.navigation = prefs.navigation
  return result
}

export const APP_CAPABILITIES = ['files.read', 'files.write', 'sqlite.read', 'sqlite.write', 'tasks', 'node', 'reading', 'writing', 'agent', 'history', 'tools', 'group', 'services'] as const
export type AppCapability = typeof APP_CAPABILITIES[number]
/** Shared by the SDK, the application bridge and the main-process permission check. */
export const PROJECT_APP_METHODS = {
  'project.get': null,
  'pages.open': null,
  'pages.dirty': null,
  'pages.export': null,
  'pages.pickFolder': 'node',
  'storage.get': null,
  'storage.set': null,
  'files.list': 'files.read',
  'files.readText': 'files.read',
  'files.writeText': 'files.write',
  'database.query': 'sqlite.read',
  'database.updateCell': 'sqlite.write',
  'tasks.capabilities': 'tasks',
  'tasks.run': 'tasks',
  'tasks.get': 'tasks',
  'tasks.cancel': 'tasks',
  'server.call': 'node',
  'agent.capabilities': 'agent',
  'agent.run': 'agent',
  'agent.get': 'agent',
  'agent.events': 'agent',
  'agent.list': 'agent',
  'agent.cancel': 'agent',
  'agent.retry': 'agent',
  'agent.open': 'agent',
  'agent.openBotDraft': 'agent',
  'agent.pickThread': 'agent',
  'agent.history': 'history',
  'agent.followup': 'agent',
  'agent.read': 'agent',

  'reading.call': 'reading',
  'writing.call': 'writing',
} as const satisfies Record<string, AppCapability | null>
export type ProjectAppMethod = keyof typeof PROJECT_APP_METHODS
export type AppManifest = { replaces?: Record<string,string>; navigation?: NavigationItem[]; id: string; name: string; version: string; api: 1 | 2; permissions: AppCapability[] } & AppExtensions
export type AppMount = {
  session: string
  /** Sidebar choice used when starting this session, before the first Web view. */
  navigationId?: string
  manifest: AppManifest
  script: string
  /** Trusted, shipped QuickJS Web Worker. Never concatenated with project code. */
  worker: string
  revision: string
  previous?: string
  warning?: string
}
export type AppCommand =
  | import("./pages").PageCommand
  | { op: 'open'; entryUrl?: string; navigationId?: string; projectId: string; resume?: boolean; openingId?: string }
  | { op: 'openingNavigate'; projectId: string; openingId: string; navigationId: string }
  | { op: 'ready' | 'failed'; session: string; message?: string }
  | { op: 'update' | 'rollback' | 'revoke' | 'stop'; projectId: string }
  | { op: 'close'; session: string }
  | { op: 'webNavigate'; session: string; navigationId: string }
  | { op: 'web'; session: string; bounds: WebBounds | null }
  | { op: 'runs' }
  | { op: 'cancelRun'; id: string }
  | { op: 'call'; session: string; method: string; args: unknown[] }
export type AppResponse = { ok: true; mount?: AppMount; value?: unknown } | { ok: false; message: string }
export type AppBuildStage = 'restore' | 'dependencies' | 'install' | 'client' | 'server'
export type AppStartup = { stage: AppBuildStage; jobId: string } | { stage: 'backend' }
export type AppNotice = { projectId: string; startup?: AppStartup; openPage?: { id:string; url:string }; sourceChanged?: boolean; webReady?: string; runsChanged?: boolean; error?: string; failed?: boolean; stopped?: boolean; changed?: boolean }
