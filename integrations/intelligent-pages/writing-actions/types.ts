import type { PublishingConfig } from './config'
import type { ProjectChatRunPhase } from '../../../src/project-chat-contract'

export type ArticleRef = { id: string; revision: string }
export type SourceArticle = { path: string; text: string; readonly: boolean }
export type IllustrationInput = ArticleRef & { path: string; text: string; instructions: string }
export type IllustrationJob = {
  projectId: string
  threadId: string
  requestId: string
  phase: ProjectChatRunPhase
  summary?: string
}
export type WritingActionOptions = {
  directory: string
  check: () => void
  confirm: (title: string, detail: string) => Promise<boolean>
  resolveArticle: (ref: ArticleRef) => Promise<SourceArticle>
  resolveImage?: (ref: ArticleRef, source: string) => Promise<{ bytes: Buffer; file: string }>
  illustrate?: (input: IllustrationInput, signal: AbortSignal) => Promise<IllustrationJob>
  progress?: (job: IllustrationJob) => Promise<IllustrationJob>
  modelLabel?: () => string
  publishing?: PublishingConfig
  /** Test transport for isolated fixtures. Never passed through the page bridge. */
  send?: typeof fetch
}
