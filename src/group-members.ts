import { botRef, normalizeBotRef, type BotProfile, type BotRef } from './bot-profiles'
import type { ChatModelPick } from './claude-chat-types'
import { modelPickKey, normalizeModelPick, sameModelPick, sameModelTarget } from './model-pick'

// 群聊身份与执行型号分开。普通模型仍使用既有的模型键，Bot 使用稳定 ID。
export type GroupParticipant = ChatModelPick & { bot?: BotRef }

export function participantKey(p: GroupParticipant) {
  return p.bot ? 'bot/' + p.bot.id : modelPickKey(p)
}

export function sameParticipant(a?: GroupParticipant, b?: GroupParticipant) {
  if (a?.bot || b?.bot) return !!a?.bot && a.bot.id === b?.bot?.id
  return sameModelTarget(a, b)
}

// 当前调度或一条已存发言的作者还必须能和当时的姓名及执行配置对应。
export function sameGroupPick(a: GroupParticipant, b?: GroupParticipant) {
  return sameParticipant(a, b) && a.bot?.name === b?.bot?.name && sameModelPick(a, b)
}

export function normalizeParticipant(value: unknown): GroupParticipant | undefined {
  const pick = normalizeModelPick(value)
  if (!pick) return
  const candidate = (value as GroupParticipant).bot
  if (candidate === undefined) return pick
  const bot = normalizeBotRef(candidate)
  if (bot) return { ...pick, bot }
}

export function groupHost(
  pick: ChatModelPick | undefined,
  active?: BotRef,
  bots?: readonly BotProfile[],
): GroupParticipant | undefined {
  const model = normalizeModelPick(pick)
  if (!model || !active) return model
  return { ...model, bot: botRef(bots?.find((p) => p.id === active.id) ?? active) }
}

export function groupBotPicks(bots: readonly BotProfile[] | undefined, host?: ChatModelPick): GroupParticipant[] {
  return (bots ?? []).flatMap((profile) => {
    const pick = normalizeModelPick(profile.modelPick ?? host)
    return !profile.archived && pick ? [{ ...pick, bot: botRef(profile) }] : []
  })
}
