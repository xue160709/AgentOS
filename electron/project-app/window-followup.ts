import type { ChatWorkspaceState } from '../../src/components/types'
import { currentGuests, lastGroup } from '../../src/group-chat'
import type { ProjectAppWindowRequest, ProjectAppWindowTarget } from '../../src/project-chat-contract'
import { maxAppText, type AppRun } from '../../src/project-app/extensions'
import type { ProjectChatBroker } from '../project-chat-broker'
import type { ProjectAppEngine } from './engine'

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const windowReceipt = new RegExp('^window:' + uuid + ':' + uuid + '$')

/** A project window can continue an application run. It never receives the run body or an SDK handle. */
export async function appWindowFollowup(
  input: ProjectAppWindowRequest,
  engine: Pick<ProjectAppEngine, 'thread' | 'followup'> | null,
  broker: Pick<ProjectChatBroker, 'routeGenerationOf' | 'threadBusy'>,
  state?: ChatWorkspaceState | null,
): Promise<ProjectAppWindowTarget | null> {
  const { projectId, threadId } = input
  const thread = state?.threads.find((t) => t.id === threadId && t.projectId === projectId)
  if (
    !engine ||
    !thread ||
    thread.archivedAt ||
    thread.purpose ||
    broker.routeGenerationOf(projectId) !== input.routeGeneration
  )
    return null
  const active = engine.thread(projectId, threadId)
  if (!active) return null
  const { run, appName } = active
  const kind = run.kind === 'group' ? 'group' : run.kind === 'bot' ? 'bot' : 'chat'
  const group = lastGroup(thread.chatState.items)
  const roster = (run.result as { members?: { id: string }[] } | undefined)?.members
  const members =
    kind === 'group'
      ? currentGuests(group).flatMap(({ bot }) =>
          bot && (!roster || roster.some((t) => t.id === bot.id)) ? [{ id: bot.id, name: bot.name }] : [],
        )
      : kind === 'bot' && thread.bot?.active
        ? [{ id: thread.bot.active.id, name: thread.bot.active.name }]
        : []
  const describe = (r: AppRun): ProjectAppWindowTarget => ({
    runId: r.id,
    appName,
    kind,
    members,
    ...(r.followup && windowReceipt.test(r.key) ? { receiptKey: r.key } : {}),
    busy: ['queued', 'approving', 'waiting', 'running'].includes(r.status) || broker.threadBusy(projectId, threadId),
    failed: ['partial', 'failed', 'cancelled', 'interrupted'].includes(r.status),
  })
  if (input.op === 'inspect') return describe(run)
  if (
    typeof input.text !== 'string' ||
    !input.text.trim() ||
    input.text.length > maxAppText(kind) ||
    input.runId !== run.id ||
    describe(run).busy ||
    (kind === 'group' ? !members.some((m) => m.id === input.targetId) : input.targetId !== undefined)
  )
    return null
  return describe(await engine.followup(projectId, threadId, run.id, input.text, input.key, input.targetId))
}
