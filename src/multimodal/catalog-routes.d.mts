import type { AppSearchScope, AppViewId, SettingsCategoryId } from '../components/types'

type Destination =
  | { action: 'app.navigate'; params: { view: Exclude<AppViewId, 'settings' | 'weixin'> } }
  | { action: 'settings.leave'; params: Record<string, never> }
  | { action: 'settings.open'; params: { category: Exclude<SettingsCategoryId, 'weixin'> } }
  | { action: 'search.open'; params: { scope: AppSearchScope } }
  | { action: 'side-panel.open'; params: { panel: 'files'; open: true } }
  | { action: 'agent-status.open'; params: { refresh: false } }
  | { action: 'sidebar.set'; params: { collapsed: boolean } }

export type NavigationRoute = Readonly<Destination & {
  id: string
  label: string
  aliases: readonly string[]
  path?: string
}>

export const settingsReturnCommands: readonly string[]
export const navigationRoutes: readonly NavigationRoute[]
export const manualRoutes: readonly Readonly<{ id: string; label: string; path: string }>[]
export const manualControls: Readonly<Record<string, string>>
export function isManualDestination(name: string): boolean
