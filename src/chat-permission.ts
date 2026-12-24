import type { AgentBackendCapabilities, ChatModelPick, ClaudePermissionMode } from './claude-chat-types'

// Shared by the picker and the runner. The main process always uses the registered
// adapter's own capabilities, never policy data submitted by a renderer.
export function effectiveChatPermission(
  requested: ClaudePermissionMode,
  capabilities: Pick<AgentBackendCapabilities, 'autoReview'> | undefined,
  pick: ChatModelPick | undefined,
  runtime: boolean,
): ClaudePermissionMode {
  if (runtime && requested === 'bypassPermissions') return 'default'
  if (requested !== 'auto') return requested
  // An external reviewer must never approve an escape from a development scope.
  if (runtime) return 'default'
  switch (capabilities?.autoReview) {
    case 'native': return 'auto'
    case 'native-account': return !pick || pick.providerId === pick.backendId ? 'auto' : 'default'
    case 'classifier': {
      // Compatible endpoints may carry arbitrary non-Claude models.
      const model = pick?.anthropicModel ?? ''
      return /^(?:claude-)?(?:(?:opus|sonnet)-(?:4[.-][6-9]|[5-9])|haiku-(?:5[.-][5-9]|[6-9])|fable)(?:[.-]|$)/i.test(model)
        || (pick?.providerId === '@claude-code' && /^(?:opus|sonnet)$/.test(model)) ? 'auto' : 'default'
    }
    default: return 'default'
  }
}
