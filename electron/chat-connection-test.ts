import { isDeepStrictEqual } from 'node:util'
import type { ChatModelPick, CliAgentBackendId } from '../src/claude-chat-types'
import { backendDisplayName, isCliBackendId, normalizeModelPick, resolveBackendId } from '../src/model-pick'
import type { TextRequest, TextReply } from './collaboration/turn'

type Target = { label: string; identity: unknown }
type Services = {
  resolve(id: CliAgentBackendId, pick: ChatModelPick): Target | undefined
  confirm(label: string): Promise<boolean>
  prepare(pick: ChatModelPick): Promise<string | undefined>
  turn(request: TextRequest): Promise<TextReply>
}

// The only input from a renderer is the pick. Main supplies the text, requests
// native confirmation and re-checks the exact account and executable afterwards.
export function createConnectionTest() {
  let pending = false
  return async (raw: unknown, services: Services) => {
    if (pending) return 'busy' as const
    const pick = normalizeModelPick(raw)
    const id = resolveBackendId(pick?.backendId)
    if (!pick || !isCliBackendId(id)) return 'changed' as const
    pending = true
    try {
      const initial = services.resolve(id, pick)
      if (!initial) return 'changed' as const
      const label = [backendDisplayName(id), initial.label, pick.anthropicModel].filter(Boolean).join(' · ')
      if (!await services.confirm(label)) return 'cancelled' as const
      const current = () => isDeepStrictEqual(initial, services.resolve(id, pick))
      if (!current()) return 'changed' as const
      if (await services.prepare(pick)) return 'failed' as const
      if (!current()) return 'changed' as const
      const reply = await services.turn({
        pick, project: 'Connection test', prompt: 'Reply only with OK.', signal: AbortSignal.timeout(45000),
      })
      if (!current()) return 'changed' as const
      return reply.text.trim() ? 'replied' as const : 'failed' as const
    } catch {
      return 'failed' as const
    } finally {
      pending = false
    }
  }
}
