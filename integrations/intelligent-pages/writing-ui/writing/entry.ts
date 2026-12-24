import type { OpenLibrary } from './contract'
import type { Draft } from './ui/draft'

export type WritingProps = {
  active: boolean
  url: string
  warning?: string
  dismissWarning?: () => void
  navigate: (url: string, replace?: boolean) => void
  initial: OpenLibrary & { drafts: Record<string, Draft> }
}
