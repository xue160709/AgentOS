import { createHash } from 'node:crypto'
import {
  botHomeId, botRef, isBotHome, isBotId, normalizeBotRef,
  type BotBinding, type BotProfile, type BotRef,
} from '../src/bot-profiles'
import { buildHandoffContext } from '../src/chat-handoff'
import type { ChatModelPick } from '../src/claude-chat-types'
import type { ChatState, ChatWorkspaceState, WorkspaceProject, WorkspaceThread } from '../src/components/types'
import { normalizeModelPick, resolveBackendId, sameModelPick } from '../src/model-pick'
import { familyLink } from '../src/thread-family'

export type BotChatStore = {
  get(id: string): BotProfile | undefined
  workspacePath(id: string): string
  context(id: string, project: WorkspaceProject): {
    profile: BotProfile
    instructions: string
    memory: string
    stamp: string
  }
}

// This key is local to Main. IPC cannot supply it and JSON cannot persist it.
// The runner removes the symbol before handing the ordinary payload to an adapter.
export const botTurnKey = Symbol('bot-turn')
export type BotTurnPayload = { [botTurnKey]?: { instructions: string; memory: string; stamp: string } }
export const scopedDigestKey = Symbol('scoped-handoff')
export type ScopedDigestPayload = { [scopedDigestKey]?: string }
export const botRewindKey = Symbol('bot-rewind')
export type BotRewindPayload = { [botRewindKey]?: string }
export type BotSessionOwner = { threadId: string; stamp: string }

export function availableBot(bots: BotChatStore | undefined, id: string): BotProfile {
  const profile = isBotId(id) && bots?.get(id)
  if (!profile || profile.id !== id || profile.archived || !normalizeBotRef(profile)) {
    throw new Error('助手已归档或不可用，请先恢复助手或切换身份。')
  }
  return profile
}

export function ensureBotHome(bots: BotChatStore | undefined, project: WorkspaceProject, id?: string) {
  if (isBotHome(project.id) && (!bots || !isBotId(id) || project.id !== botHomeId(id)
    || project.space || project.path !== bots.workspacePath(id))) {
    throw new Error('私聊只能在该助手的工作目录中继续。')
  }
}

export function botParticipants(binding: BotBinding | undefined, refs: (BotRef | undefined)[]): BotRef[] {
  const byId = new Map<string, BotRef>()
  for (const raw of [...(binding?.participants ?? []), ...refs]) {
    const ref = normalizeBotRef(raw)
    if (ref) byId.set(ref.id, ref)
  }
  return Array.from(byId.values())
}

export function publicBotBinding(binding: BotBinding): BotBinding {
  return {
    ...(binding.active ? { active: botRef(binding.active) } : {}),
    participants: binding.participants.map(botRef),
    ...(binding.previousModelPick ? { previousModelPick: normalizeModelPick(binding.previousModelPick) } : {}),
  }
}

export function checkedModelPick(raw?: ChatModelPick): ChatModelPick | undefined {
  const pick = normalizeModelPick(raw)
  if (raw !== undefined && !pick) throw new Error('模型配置无效，请重新选择。')
  return pick
}

type BotRequest = {
  binding: BotBinding & { active: BotRef }
  reset: boolean
  payload: BotTurnPayload
}
type ChatIdentity = { privateAudience: boolean; bot?: BotRequest }

/** Lookup and validate inside the broker queue, including for a retry/edit. */
export function chatIdentity(
  bots: BotChatStore | undefined, project: WorkspaceProject, thread: WorkspaceThread,
  requested: ChatModelPick | undefined, mainWindow: boolean,
): ChatIdentity | string {
  const current = thread.bot?.active
  const family = familyLink(thread.creationSource)
  const privateAudience = thread.chatState.items.some(item => item.type === 'message' && item.group)
    || !!family.parentThreadId || !!(current && family.originThreadId)
  if (!current && !isBotHome(project.id)) return { privateAudience }
  if (!mainWindow || thread.purpose || thread.creationSource?.kind === 'website') return '请在主窗口中使用助手。'
  if (!current || !bots) return '助手不可用，请检查配置。'
  try {
    ensureBotHome(bots, project, current.id)
    const profile = availableBot(bots, current.id)
    if (profile.modelPick && (!sameModelPick(profile.modelPick, thread.chatState.modelPick)
      || (requested && !sameModelPick(profile.modelPick, requested)))) return '助手已固定模型，请重新应用助手配置。'
    const context = bots.context(current.id, project)
    if (context.profile.id !== current.id || context.profile.archived || profile.revision !== context.profile.revision) {
      return '助手配置已变更，请重新发送。'
    }
    const active = botRef(context.profile)
    const pick = thread.chatState.modelPick ?? requested
    const sessionStamp = createHash('sha256').update(JSON.stringify([
      thread.id, project.id, current.id, context.stamp, privateAudience,
      resolveBackendId(pick?.backendId), pick?.providerId, pick?.anthropicModel,
    ])).digest('hex')
    return {
      privateAudience,
      bot: {
        binding: { ...thread.bot, active, participants: botParticipants(thread.bot, [active]), sessionStamp },
        reset: thread.bot?.sessionStamp !== sessionStamp
          && !!(thread.bot?.sessionStamp || thread.chatState.sessionId || thread.chatState.items.some(privateDigest)),
        payload: { [botTurnKey]: { stamp: sessionStamp, instructions: context.instructions, memory: privateAudience ? '' : context.memory } },
      },
    }
  } catch {
    return '助手或记忆不可用，请检查助手配置，或切回通用助手。'
  }
}

// Keep the visible timeline. A private digest and a rewind checkpoint are
// specific to the session that generated them and cannot cross a role switch.
export function withoutSessionSecrets(items: ChatState['items'], keepDigest = false): ChatState['items'] {
  return items.map(item => {
    if (!keepDigest && item.type === 'context_compaction' && item.id.startsWith('handoff-') && item.summary) return { ...item, summary: undefined }
    if (item.type === 'file_diff' && item.checkpointId) return { ...item, checkpointId: undefined, rewindable: false }
    return item
  })
}

export function conflictingBotSession(state: ChatWorkspaceState, thread: WorkspaceThread): boolean {
  const id = thread.chatState.sessionId?.trim()
  return !!id && state.threads.some(other => other.id !== thread.id && (other.bot?.active || thread.bot?.active)
    && other.chatState.sessionId?.trim() === id)
}

function privateDigest(item: ChatState['items'][number]): boolean {
  return item.type === 'context_compaction' && item.status === 'done' && item.id.startsWith('handoff-') && !!item.summary
}

/** A non-native compact result is useful only in the same identity and memory
 * scope. Keep it out of plain submit payloads until the runner also checks mute. */
export function scopedDigest(thread: WorkspaceThread, items: ChatState['items'], identity: ChatIdentity): ScopedDigestPayload {
  if (!thread.bot || identity.privateAudience || !items.some(privateDigest)) return {}
  if (thread.bot.active && (!identity.bot || thread.bot.sessionStamp !== identity.bot.binding.sessionStamp)) return {}
  const eligible: ChatState['items'] = []
  for (const item of items) {
    if (privateDigest(item)) eligible.push(item)
    if (item.type === 'message' && item.status === 'done') eligible.push({ ...item, attachments: undefined })
  }
  return { [scopedDigestKey]: buildHandoffContext(eligible) }
}

export function threadHandoff(thread: WorkspaceThread, items: ChatState['items'], fallback?: string) {
  if (!thread.bot) return buildHandoffContext(items) ?? fallback?.trim().slice(-12000)
  // Never accept renderer-provided history or private summaries across roles.
  return buildHandoffContext(items.flatMap(item => item.type === 'message' && item.status === 'done'
    ? [{ ...item, attachments: undefined }] : []))
}

/** The stream reducer also creates assistant items on an error or a result
 * without deltas. Only stamp new messages of this run, never old speakers. */
export function bindAssistantMessages(thread: WorkspaceThread, chat: ChatState): ChatState {
  const active = thread.bot?.active
  if (!active || thread.chatState.items === chat.items) return chat
  const items = chat.items
  let bound: ChatState['items'] | undefined
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item.type !== 'message') continue
    if (item.role === 'user' || item.group) break
    if (!item.bot && item.id !== thread.chatState.items[i]?.id) {
      bound ??= items.slice()
      bound[i] = { ...item, bot: botRef(active) }
    }
  }
  return bound ? { ...chat, items: bound } : chat
}

/** A first private chat can precede the first renderer workspace save. */
export function emptyBotWorkspace(): ChatWorkspaceState {
  return {
    workspaceRevision: 0, activeProjectId: '', activeThreadId: '', projects: [], threads: [],
    sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: [] },
    runtimeDefinitions: [], workspaceTabs: [], activeWorkspaceTabId: '', projectHomeViewModes: {},
    localAppDefinitions: [], localAppTabs: [], activeLocalAppTabId: '',
    workspaceSchemaVersion: 3, snapshotComplete: true,
  }
}

/** A proposal is editable UI text. It is never a memory write. */
export function botMemoryProposal(prompt: string): string | undefined {
  const request = /(?:^|[，。！？：；,.:;!?\n]\s*)(?:(?:请|麻烦|希望|我想让|我希望|我需要|我要)?你?(?:帮我|替我|务必)?记住(?!了[吗没])|(?:please\s+|(?:can|could|would) you (?:please )?)?remember\b)/i
  if (!request.test(prompt.trim())) return
  return '仅在本轮用户明确要求记住且内容适合长期保留时，在回复末尾单独写一行“建议记住：简短内容”，英文用“Suggested memory: ...”。只有用户确认后系统才会保存，不要声称已经保存。不要复述密码、密钥、令牌等隐私内容，涉及敏感信息时省略建议。'
}
