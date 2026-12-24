import type { ChatModelPick } from './claude-chat-types'
import type { TranscriptItem } from './components/types'
import { backendDisplayName, normalizeModelPick, sameModelTarget } from './model-pick'

import { MAX_SHARED_CHARS, MAX_SHARED_MESSAGES, type SharedSize } from './discussion-context'
export { publicName, interruptedRounds, groupDelta } from './discussion-context'

export type GroupKind = 'request' | 'plan' | 'answer' | 'question' | 'summary' | 'decision'
type GroupUsage = { calls: number; tokens: number }
export type GroupMessage = {
  round: string
  kind: GroupKind
  host: ChatModelPick
  members: ChatModelPick[]
  speaker?: ChatModelPick
  tokens?: number
  reportedModel?: string
  usage?: GroupUsage
  failed?: ChatModelPick[]
  excluded?: ChatModelPick[]
  through: number
  shared?: SharedSize
  outcome?: string
  closed?: boolean
  // Copied speech keeps its author, without reactivating the parent's roster.
  copied?: true
}
export type GroupActivity = {
  round: string
  pending: ChatModelPick[]
  calls: number
  spent: number
  budget: number
}
export type GroupStart = {
  kind: 'group'
  id: string
  threadId: string
  host: ChatModelPick
  text: string
  members: ChatModelPick[]
  targets: ChatModelPick[]
  budget: number
  revisions: number
}
export type GroupChange = {
  threadId: string
  expectedTail: string
  host: ChatModelPick
  signal?: AbortSignal
} & (
  | { op: 'append'; message: import('./components/types').ChatMessageItem }
  | { op: 'end'; round: string; outcome: string; failed: ChatModelPick[]; usage: GroupUsage }
  | { op: 'leave'; round: string }
  | { op: 'exclude'; round: string; pick: ChatModelPick }
)

// 只保留公开身份和调度结果，避免把适配器或会话的私有字段带进快照。
export function publicGroup(raw: unknown): GroupMessage | undefined {
  if (!raw || typeof raw !== 'object') return
  const g = raw as GroupMessage
  const host = normalizeModelPick(g.host)
  if (
    !host ||
    typeof g.round !== 'string' ||
    !g.round ||
    g.round.length > 128 ||
    !['request', 'plan', 'answer', 'question', 'summary', 'decision'].includes(g.kind) ||
    !Array.isArray(g.members) ||
    g.members.length > 3
  )
    return
  const members = g.members.map(normalizeModelPick).filter((p): p is ChatModelPick => !!p)
  if (!members.length || members.length !== g.members.length) return
  const speaker = normalizeModelPick(g.speaker)
  if (g.kind === 'request' && speaker) return
  if (g.kind === 'answer' && (!speaker || !members.some((p) => sameModelTarget(p, speaker)))) return
  if (g.kind !== 'request' && g.kind !== 'answer' && !sameModelTarget(speaker, host)) return
  const participants = (list?: ChatModelPick[]) =>
    Array.isArray(list)
      ? list
          .slice(0, 4)
          .map(normalizeModelPick)
          .filter((p): p is ChatModelPick => !!p && [host, ...members].some((q) => sameModelTarget(q, p)))
      : []
  const failed = participants(g.failed)
  const excluded = participants(g.excluded)
  const shared = g.shared
  const validShare =
    shared &&
    Number.isSafeInteger(shared.messages) &&
    shared.messages > 0 &&
    shared.messages <= MAX_SHARED_MESSAGES &&
    Number.isSafeInteger(shared.characters) &&
    shared.characters > 0 &&
    shared.characters <= MAX_SHARED_CHARS &&
    typeof shared.compacted === 'boolean'
  const usage = g.usage
  const validUsage =
    usage &&
    Number.isSafeInteger(usage.calls) &&
    usage.calls >= 0 &&
    usage.calls <= 9 &&
    Number.isSafeInteger(usage.tokens) &&
    usage.tokens >= 0
  return {
    round: g.round,
    kind: g.kind,
    host,
    members,
    ...(failed.length ? { failed } : {}),
    ...(excluded.length ? { excluded } : {}),
    ...(validUsage ? { usage: { calls: usage.calls, tokens: usage.tokens } } : {}),
    ...(typeof g.reportedModel === 'string' && /^[a-zA-Z0-9_+.:/-]{1,128}$/.test(g.reportedModel)
      ? { reportedModel: g.reportedModel }
      : {}),
    through: Number.isSafeInteger(g.through) ? g.through : 0,
    ...(speaker ? { speaker } : {}),
    ...(speaker && validShare
      ? { shared: { messages: shared.messages, characters: shared.characters, compacted: shared.compacted } }
      : {}),
    ...(g.tokens && Number.isSafeInteger(g.tokens) && g.tokens > 0 ? { tokens: g.tokens } : {}),
    ...(typeof g.outcome === 'string' ? { outcome: g.outcome.slice(0, 32) } : {}),
    ...(g.closed ? { closed: true } : {}),
    ...(g.closed && g.copied === true ? { copied: true as const } : {}),
  }
}

export function lastGroup(items: TranscriptItem[]) {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item.type === 'message' && item.group) return item.group.closed ? undefined : item.group
  }
}

// 换主持时，若新主持原本就是嘉宾，由上任主持补位。历史发言始终保留原作者。
export function currentGuests(group?: GroupMessage, host = group?.host) {
  if (!group || group.closed) return []
  return group.members
    .map((m) => (sameModelTarget(m, host) ? group.host : m))
    .filter(
      (m) => !sameModelTarget(m, host) && !group.excluded?.some((removed) => sameModelTarget(m, removed)),
    )
}

export function speakerName(p: ChatModelPick) {
  const model = p.anthropicModel
  if (model.includes('orchestrator')) return model
  const short = model.match(/(?:^|[-_. ])(neon|opus|sonnet|haiku|luna)(?:$|[-_. ])/i)?.[1]
  return short ? short[0].toUpperCase() + short.slice(1).toLowerCase() : model
}

export function identity(p: ChatModelPick) {
  return [backendDisplayName(p.backendId), p.anthropicModel, p.providerId, p.reasoningEffort]
    .filter(Boolean)
    .join(' · ')
}

// 复制的是对话文本和来源。新线程既不继承进行中的群聊，也不为既有用量再记账。
export function copiedGroup(group: GroupMessage): GroupMessage {
  return { ...group, closed: true, copied: true, usage: undefined, tokens: undefined, failed: undefined }
}
