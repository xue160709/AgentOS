import { createContext, useContext, type ReactNode } from 'react'
import type { HostCall } from '../writing-ui/bridge'
export type { HostCall }

export type Mark = { id: string; title: string; url: string; group: string; date: string; note?: string }
export type Preferences = { metric: string; raw: boolean; saved: Mark[] }
export const defaults: Preferences = { metric: 'state', raw: false, saved: [] }

export type DeskOrigin = { slug: string; name: string }
export function deskName({ projectName, sharedDesk }: { projectName?: string; sharedDesk?: boolean }) {
  if (sharedDesk) return '已关联书桌'
  if (projectName === '书桌') return '书桌项目'
  return projectName ? projectName + '的书桌' : '书桌'
}

export const ReaderHost = createContext<{
  previewKey?: string
  sourceId?: string
  sharedDesk?: boolean
  projectName?: string
  deskOrigins?: DeskOrigin[]
  toggleCollection?: () => Promise<void>
  collectionBusy?: boolean
  settings: Preferences
  writingAvailable?: boolean
  sourceSelector?: ReactNode
  patch: (update: Partial<Preferences>) => void | Promise<boolean>
  call: HostCall
  notify: (message: string) => void
} | null>(null)

export function useReaderHost() {
  const context = useContext(ReaderHost)
  if (!context) throw new Error('尚未绑定项目')
  return context
}

export async function checkedCall(call: HostCall, method: string, ...args: unknown[]) {
  const result = await call(method, ...args)
  if (result?.ok === false) throw new Error(result.error || result.message || '操作未完成')
  return result
}
export const message = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)
