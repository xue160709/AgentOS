/**
 * 应用内视图导航历史栈（供左上角前进/后退按钮使用）。
 * In-app view navigation history stack powering the top-left Back/Forward buttons.
 */

import type { SelectedProjectSkill, SettingsCategoryId } from './types'

export const APP_NAVIGATION_HISTORY_LIMIT = 100

export type AppNavigationEntry =
  | { kind: 'no-projects' }
  | { kind: 'library' }
  | { kind: 'memory' }
  | { kind: 'weixin' }
  | { kind: 'settings'; category: SettingsCategoryId }
  | { kind: 'workspace-tab'; tabId: string }
  | { kind: 'project-skill'; projectId: string; skill: SelectedProjectSkill }
  | { kind: 'thread'; projectId: string; threadId: string }
  | { kind: 'project'; projectId: string }

export type AppNavigationHistoryState = {
  entries: readonly AppNavigationEntry[]
  index: number
}

export function createAppNavigationHistory(): AppNavigationHistoryState {
  return { entries: [], index: -1 }
}

export function sameAppNavigationEntry(
  left: AppNavigationEntry | null | undefined,
  right: AppNavigationEntry | null | undefined,
): boolean {
  if (!left || !right || left.kind !== right.kind) return false
  switch (left.kind) {
    case 'no-projects':
    case 'library':
    case 'memory':
    case 'weixin': return true
    case 'settings':
      return right.kind === 'settings' && left.category === right.category
    case 'workspace-tab':
      return right.kind === 'workspace-tab' && left.tabId === right.tabId
    case 'project-skill':
      return (
        right.kind === 'project-skill' &&
        left.projectId === right.projectId &&
        left.skill.path === right.skill.path
      )
    case 'thread':
      return (
        right.kind === 'thread' &&
        left.projectId === right.projectId &&
        left.threadId === right.threadId
      )
    case 'project':
      return right.kind === 'project' && left.projectId === right.projectId
  }
}

export function currentAppNavigationEntry(
  history: AppNavigationHistoryState,
): AppNavigationEntry | null {
  if (history.index < 0 || history.index >= history.entries.length) return null
  return history.entries[history.index] ?? null
}

/** 推入新导航位置；与当前位置相同时去重，并截断前向分支与超出上限的旧记录。 */
export function pushAppNavigationEntry(
  history: AppNavigationHistoryState,
  entry: AppNavigationEntry,
  limit = APP_NAVIGATION_HISTORY_LIMIT,
): AppNavigationHistoryState {
  const current = currentAppNavigationEntry(history)
  if (sameAppNavigationEntry(current, entry)) return history

  const prefix = history.index >= 0 ? history.entries.slice(0, history.index + 1) : []
  const nextEntries = [...prefix, entry]
  const overflow = Math.max(0, nextEntries.length - Math.max(1, limit))
  const trimmed = overflow > 0 ? nextEntries.slice(overflow) : nextEntries
  return {
    entries: trimmed,
    index: trimmed.length - 1,
  }
}

export function findNavigableHistoryIndex(
  history: AppNavigationHistoryState,
  direction: 'back' | 'forward',
  isValid: (entry: AppNavigationEntry) => boolean,
): number {
  const step = direction === 'back' ? -1 : 1
  for (let i = history.index + step; i >= 0 && i < history.entries.length; i += step) {
    const candidate = history.entries[i]
    if (candidate && isValid(candidate)) return i
  }
  return -1
}

export function canNavigateAppHistory(
  history: AppNavigationHistoryState,
  direction: 'back' | 'forward',
  isValid: (entry: AppNavigationEntry) => boolean,
): boolean {
  return findNavigableHistoryIndex(history, direction, isValid) >= 0
}

export function stepAppNavigationHistory(
  history: AppNavigationHistoryState,
  direction: 'back' | 'forward',
  isValid: (entry: AppNavigationEntry) => boolean,
): { history: AppNavigationHistoryState; entry: AppNavigationEntry } | null {
  const targetIndex = findNavigableHistoryIndex(history, direction, isValid)
  if (targetIndex < 0) return null
  const entry = history.entries[targetIndex]
  if (!entry) return null
  return {
    history: { entries: history.entries, index: targetIndex },
    entry,
  }
}
