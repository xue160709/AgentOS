import { readerMenu, inNavigation, isReader } from '../project-app/collection'
import type { ProjectHomeRuntimeContext } from './chat/ChatStartView'
import { sortProjectsForSidebar } from './project-order'
import type { AppSearchScope, WorkspaceProject } from './types'

/** Fold a view of the registered apps without changing project order, pins or per-project expansion. */
export function sidebarProjects(
  projects: readonly WorkspaceProject[],
  order: readonly string[],
  currentId: string,
  expanded?: boolean,
) {
  const sorted = sortProjectsForSidebar(projects, order)
  const navigation = sorted.filter(inNavigation)
  const readers = navigation.filter(isReader)
  const children = readerMenu.flatMap(item => readers.filter(p => p.space?.home?.appId === item.id)
    .map(project => ({ ...item, id: project.id, label: project.name, project })))
  const collectionIds = new Set(children.map(item => item.id))
  return {
    current: sorted.find(project => project.id === currentId),
    collectionIds, children,
    collectionExpanded: expanded ?? (collectionIds.size <= 5 || collectionIds.has(currentId)),
    navigation: navigation.filter(project => !collectionIds.has(project.id)),
    rows: sorted.filter(project => !inNavigation(project)),
  }
}

export function projectInterfaceTab(context: Pick<ProjectHomeRuntimeContext, 'status' | 'viewMode' | 'hasExistingInterface' | 'runtimeDevelopment'> | null) {
  if (!context) return 'runtime.projectRuntime'
  const edit = context.runtimeDevelopment
  if (edit?.phase === 'live' || (edit?.canReopen && edit.phase !== 'closed' && edit.phase !== 'saving')) {
    return 'runtime.continueEditing'
  }
  const exists = context.viewMode === 'overview' ? context.hasExistingInterface : context.status !== 'not_initialized'
  return exists ? 'runtime.openInterface' : 'runtime.createWithAgent'
}

export const sideChatAliases = 'BTW|/btw|旁聊|顺便问问|Side chat|Ask in BTW'
export const interfaceAliases = 'Runtime|运行时|项目运行时|Project Runtime|让 AI 创建|Ask AI to create|项目界面|创建项目界面|打开项目界面|Project interface|Create project interface|Open project interface'

/** Only exact aliases in global search navigate. A file query must never open a tool. */
export function workspaceDestination(query: string, scope: AppSearchScope, sideChat: boolean, projectInterface: boolean) {
  if (scope !== 'all') return
  const term = query.trim().toLowerCase()
  if (sideChat && sideChatAliases.toLowerCase().split('|').includes(term)) return 'btw'
  if (projectInterface && interfaceAliases.toLowerCase().split('|').includes(term)) return 'runtime'
}
