import type { CliAgentBackendId } from './claude-chat-types'

export type ToolOrigin =
  | 'managed'
  | 'native'
  | 'npm'
  | 'brew'
  | 'pnpm'
  | 'bun'
  | 'yarn'
  | 'volta'
  | 'app'
  | 'manual'
  | 'missing'
export type ToolAction =
  | 'inspect'
  | 'check'
  | 'install'
  | 'update'
  | 'mirrorInstall'
  | 'mirrorUpdate'
  | 'cancel'
  | 'account'
  | 'login'
  | 'website'
  | 'releaseNotes'
  | 'node'
  | 'installGit'
  | 'cancelGit'
  | 'inspectGit'
export type ToolPhase =
  | 'idle'
  | 'checking'
  | 'waiting'
  | 'downloading'
  | 'installing'
  | 'verifying'
  | 'signingIn'
export type ToolProblem =
  | 'network'
  | 'integrity'
  | 'version'
  | 'permission'
  | 'node'
  | 'unsupported'
  | 'changed'
  | 'login'
  | 'failed'
export type ToolCopy = {
  path: string
  origin: ToolOrigin
  version?: string
  recommended?: boolean
  incompatible?: boolean
}
export type ToolAccount =
  | 'token'
  | 'signedIn'
  | 'chatgpt'
  | 'apiKey'
  | 'signedOut'
  | 'expired'
  | 'unknown'
  | 'configured'
export type ToolState = {
  connected?: boolean
  account?: ToolAccount | 'checking'

  guided?: boolean
  copies?: ToolCopy[]
  mirrorVersion?: string

  id: CliAgentBackendId
  origin: ToolOrigin
  path?: string
  version?: string
  latest?: string
  updateAvailable?: boolean
  phase: ToolPhase
  percent?: number
  problem?: ToolProblem
  notice?: 'installed' | 'updated' | 'signedIn' | 'cancelled'
  operation?: 'install' | 'update' | 'login'
}
export type GitState = Pick<ToolState, 'path' | 'version' | 'phase' | 'percent' | 'problem'> & {
  managed?: boolean
  installing?: boolean
}
export type ToolsSnapshot = { git?: GitState; sequence: number; tools: Partial<Record<CliAgentBackendId, ToolState>> }
export type ToolCommand = { action: ToolAction; id?: CliAgentBackendId }
