import { createContext, useContext } from 'react'

export interface ReaderNavigationValue {
  url: string
  pathname: string
  search: string
  hash: string
  push: (target: string) => void
  replace: (target: string) => void
  refresh: () => void
  returnLabel?: string
  hasOrigin?: boolean
  goBack: (fallback?: string) => void
  selection?: Map<string, string>
}

export const ReaderNavigationContext = createContext<ReaderNavigationValue | null>(null)

export function useReaderNavigation() {
  const nav = useContext(ReaderNavigationContext)
  if (!nav) throw new Error('缺少桌面工作区导航')
  return nav
}
