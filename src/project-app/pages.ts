import type { NavigationItem } from './navigation'

export type ProjectAppChoice = { name: string; root: string }

export type ProjectPage = {
  owner: string
  key: string
  id: string
  name: string
  root: string
  navigation?: NavigationItem[]
  external: boolean
  disabled: boolean
  version: string
  previous?: { projectId: string; appId: string; item: string }[]
  replaces?: Record<string, string>
}
export type PageCommand =
  | { op: 'pages.list' }
  | { op: 'pages.add'; owner: string }
  | { op: 'pages.enable' | 'pages.disable' | 'pages.remove'; key: string }

export type PageTarget = { page: ProjectPage; item?: string; url?: string }
