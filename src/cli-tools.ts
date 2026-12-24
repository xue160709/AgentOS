import type { CliAgentBackendId } from './claude-chat-types'

export type ToolOrigin = 'managed' | 'native' | 'npm' | 'brew' | 'manual' | 'missing'
export type ToolAction =
  | 'inspect'
  | 'check'
  | 'install'
  | 'update'
  | 'cancel'
  | 'login'
  | 'website'
  | 'releaseNotes'
  | 'node'
export type ToolPhase = 'idle' | 'checking' | 'waiting' | 'downloading' | 'installing' | 'verifying' | 'signingIn'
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
export type ToolState = {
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
export type ToolsSnapshot = { sequence: number; tools: Partial<Record<CliAgentBackendId, ToolState>> }
export type ToolCommand = { action: ToolAction; id?: CliAgentBackendId }
