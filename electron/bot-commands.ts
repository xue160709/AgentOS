import { z } from 'zod'
import { isBotId, type BotResponse } from '../src/bot-profiles'
import { CLI_AGENT_BACKEND_IDS } from '../src/claude-chat-types'
import { effortLevels } from '../src/reasoning-effort'
import type { ChatWorkspaceState } from '../src/components/types'
import type { BotProfileStore } from './bot-profile-store'
import type { ProjectChatBroker } from './project-chat-broker'
import type { ChatPreflight } from './chat-preflight'

const id = z.string().trim().min(1).max(256)
const pick = z.object({
  backendId: z.enum(CLI_AGENT_BACKEND_IDS).optional(), providerId: id, anthropicModel: id,
  reasoningEffort: z.enum(effortLevels).optional(),
}).strict()
const botId = z.string().refine(isBotId)
const start = z.object({
  kind: z.literal('new'), botId, title: z.string().trim().min(1).max(100), modelPick: pick.optional(),
}).strict()
const newGroup = z.object({
  kind:z.literal('new-group'), requestId:z.string().uuidv4(), title:z.string().trim().min(1).max(100), modelPick:pick,
}).strict()
const bind = z.object({
  kind: z.literal('bind'), botId: botId.optional(), projectId: id, threadId: id,
  routeGeneration: z.number().int().nonnegative().safe(), modelPick: pick.optional(),
}).strict()

// 在 Main 的文档鉴权后调用。目录、身份、记忆范围均由主进程重建，不接受任意文本注入运行时。
export async function dispatchBotCommand(
  raw: unknown,
  store: Pick<BotProfileStore, 'handle' | 'list'>,
  broker: Pick<ProjectChatBroker, 'bindBot' | 'createBotChat' | 'createGroupHome'> | null,
  workspace: ChatWorkspaceState | null,
  preflight: ChatPreflight,
): Promise<BotResponse> {
  const invalid = 'Bot 请求无效。Invalid bot request.'
  try {
    if (!raw || typeof raw !== 'object' || !('kind' in raw)) return { ok: false, message: invalid }
    if (raw.kind === 'bind' || raw.kind === 'new' || raw.kind === 'new-group') {
      if (!broker) return { ok: false, message: '聊天服务未就绪。Chat service unavailable.' }
      const parsed = z.discriminatedUnion('kind', [start, bind, newGroup]).safeParse(raw)
      if (!parsed.success) return { ok: false, message: invalid }
      const command = parsed.data
      if (command.kind !== 'bind') {
        const location = command.kind === 'new' ? await broker.createBotChat(command) : await broker.createGroupHome(command)
        return { ok: true, value: { profiles: store.list(), location } }
      }
      await broker.bindBot(command)
      return { ok: true, value: { profiles: store.list() } }
    }
    if (raw.kind === 'save' && 'draft' in raw && raw.draft && typeof raw.draft === 'object'
        && 'modelPick' in raw.draft && raw.draft.modelPick !== undefined) {
      const parsed = pick.safeParse(raw.draft.modelPick)
      if (!parsed.success) return { ok: false, message: invalid }
      const issue = preflight({modelPick: parsed.data})
      if (issue) return { ok: false, message: issue }
    }
    return { ok: true, value: store.handle(raw, workspace) }
  } catch (error) {
    // 不把文件系统路径、序列化错误或堆栈带回页面。
    const message = error instanceof Error && !('code' in error) && error.message.length < 300
      ? error.message : '无法完成 Bot 操作，请重试。Could not update the bot.'
    return { ok: false, message }
  }
}
