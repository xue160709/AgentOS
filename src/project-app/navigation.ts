export type NavigationItem = { id: string; label: string; icon?: 'book' | 'calendar' | 'chart' | 'file' | 'home' }
export type NavigationPreferences = { showInNavigation?: boolean; allowNewChat?: boolean }
type Project = { space?: NavigationPreferences & { home?: { appId: string } } }

// 这些内置视图只覆盖当前工作区，不关闭已加载的项目页面。
export function retainsProjectPage(view: unknown) {
  return view === 'settings' || view === 'library' || view === 'docs' || view === 'memory'
}

export function allowsChat(project: Project) {
  return project.space?.allowNewChat ?? true
}

export function validNavigation(value: unknown): value is NavigationItem[] {
  if (!Array.isArray(value) || value.length > 48) return false
  const ids = new Set<string>()
  for (const item of value) {
    if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(item.id) || ids.has(item.id) ||
        typeof item.label !== 'string' || !item.label.trim() || item.label.length > 60 ||
        /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(item.label) ||
        (item.icon !== undefined && !['book','calendar','chart','file','home'].includes(item.icon)) ||
        Object.keys(item).some(key => !['id','label','icon'].includes(key))) return false
    ids.add(item.id)
  }
  return true
}

export function inNavigation(project: Project) { return project.space?.showInNavigation ?? false }
