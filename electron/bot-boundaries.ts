import path from 'node:path'
import { agentHome, insidePath } from './agent-home-paths'
import { realpathSync } from 'node:fs'
import { isInternalHome, isPersonalHome, PERSONAL_HOME_ID } from '../src/bot-profiles'
import type { ChatWorkspaceState } from '../src/components/types'
import type { ClaudeAgentStatusRequest } from '../src/claude-chat-types'
import type { WorkspaceCommand } from '../src/workspace-commands'

// Resolve existing ancestors too. Missing folders selected before a relocation must
// not hide an internal path behind a symlink or a not-yet-created child.
function canonical(file: string): string {
  let ancestor = path.resolve(file)
  const rest: string[] = []
  while (true) {
    try { return path.join(realpathSync.native(ancestor), ...rest) }
    catch {
      const parent = path.dirname(ancestor)
      if (ancestor === parent) return path.resolve(file)
      rest.unshift(path.basename(ancestor))
      ancestor = parent
    }
  }
}

export function internalBotPath(userData: string, input?: string) {
  if (!input || !input.trim()) return false
  const root = canonical(userData)
  const file = canonical(input.trim())
  const home = agentHome()
  if (insidePath(home,input.trim()) || insidePath(canonical(home),file)) return true
  // The parent contains all profiles. Compare exact path components, including on
  // case-insensitive filesystems, without rejecting neighbouring user folders.
  const insensitive = process.platform === 'win32' || process.platform === 'darwin'
  const rel = path.relative(insensitive ? root.toLowerCase() : root, insensitive ? file.toLowerCase() : file)
  const first = rel.split(path.sep)[0]
  return !rel || ['bots','bot-workspaces','groups','library','chat-sessions','runtime-chat-sessions','composer-drafts'].includes(first)
}

export function forbiddenBotProject(userData: string, command: WorkspaceCommand) {
  if ('projectId' in command && isInternalHome(command.projectId)) return true
  if (command.type === 'project.configure') {
    return [...command.paths,command.source,command.collectionRoot].some(file => internalBotPath(userData,file))
  }
  if (command.type === 'project.create' || command.type === 'project.relocate') return internalBotPath(userData,command.path)
  return false
}

export function botSessionOwner(state: ChatWorkspaceState | null | undefined, id?: string) {
  if (!id?.trim()) return
  const match = state?.threads.find(t => (t.bot?.active || isInternalHome(t.projectId)) && t.chatState.sessionId === id.trim())
  return match ? {threadId:match.id, stamp:isPersonalHome(match.projectId) ? PERSONAL_HOME_ID : match.bot?.sessionStamp ?? ''} : undefined
}

// Old IPC accepts native session handles for legacy conversations. Bot sessions
// can only be resumed or rewound by the project broker, including after a restart.
export function guardLegacyBotAccess(userData: string, state: ChatWorkspaceState | null, payload?: ClaudeAgentStatusRequest) {
  const threadId = payload?.threadId?.trim()
  const target = threadId && state?.threads.find(t => t.id === threadId)
  const sessionId = payload?.sessionId?.trim()
  if ((target && (target.bot?.active || isInternalHome(target.projectId))) || internalBotPath(userData,payload?.cwd) ||
      botSessionOwner(state,sessionId) || (sessionId && state && (!target || target.chatState.sessionId !== sessionId))) {
    throw new Error('请在主窗口通过项目聊天操作。 / Use project chat in the main window.')
  }
}
