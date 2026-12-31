import type { ChatModelPick } from './claude-chat-types'
import type { ChatState, WorkspaceProject } from './components/types'

// 仅姓名与稳定 ID 能进入公开发言。配置、记忆和账号凭证不随消息序列化。
export type BotRef = { id: string; name: string }
export type BotProfile = BotRef & {
  role: string
  instructions: string
  modelPick?: ChatModelPick
  revision: number
  archived?: boolean
}
export type BotDraft = Pick<BotProfile, 'name' | 'role' | 'instructions' | 'modelPick'>
export type BotMemory = {
  scopeUnavailable?: boolean
  id: string
  text: string
  projectId?: string
  sourceThreadId?: string
  updatedAt: number
}
export type BotMemoryView = 'general' | 'paused' | `project:${string}`
export function botMemoryView(projectId?: string): BotMemoryView {
  return projectId && !isInternalHome(projectId) ? `project:${projectId}` : 'general'
}
export type BotBinding = {
  active?: BotRef
  participants: BotRef[]
  previousModelPick?: ChatModelPick
  /** 仅主进程创建和解释。用于隔离同一型号下的不同身份和不同记忆版本。 */
  sessionStamp?: string
}
export type BotStoreCommand =
  | { kind: 'list' }
  | { kind: 'save'; id?: string; revision?: number; draft: BotDraft }
  | { kind: 'archive'; id: string; revision: number; archived: boolean }
  | { kind: 'memories'; id: string; view?: BotMemoryView }
  | { kind: 'remember'; view?: BotMemoryView; allowScopeChange?: true; id: string; revision: number; memoryId?: string; text: string; projectId?: string; sourceThreadId?: string }
  | { kind: 'forget'; view?: BotMemoryView; id: string; revision: number; memoryId: string }
export type BotStoreResult = { profiles: BotProfile[]; memories?: BotMemory[]; canAddMemory?: boolean; savedId?: string }
export type BotBindInput = {
  projectId: string
  threadId: string
  routeGeneration: number
  botId?: string
  modelPick?: ChatModelPick
}
export type BotNewInput = { botId: string; title: string; modelPick?: ChatModelPick }
export type NewGroupHome = { kind:'new-group'; requestId:string; title:string; modelPick:ChatModelPick }
export type BotLocation = { project: WorkspaceProject; threadId: string }
export type BotCommand = BotStoreCommand | NewGroupHome | ({kind:'bind'} & BotBindInput) | ({kind:'new'} & BotNewInput)
export type BotResponse = {ok:true; value: BotStoreResult & {location?:BotLocation}} | {ok:false; message:string}
export interface BotBridge {
  invoke(command:BotCommand): Promise<BotResponse>
  draft(id:string, request:string, current:import('./bot-draft').BotSuggestion, projectId?:string): Promise<import('./bot-draft').DraftReply | undefined>
  stopDraft(id:string):void
  onDraft(listener:(draft:import('./bot-draft').BotSuggestion)=>void):()=>void
}
declare global { interface Window { botProfiles?: BotBridge } }

export const BOT_CHANNEL = 'agentos:bot-profiles'
export const GROUP_HOME_PREFIX = 'group-home:'
export function groupHomeId(id:string) { return GROUP_HOME_PREFIX + id }
export function isGroupHome(projectId?:string) { return !!projectId?.startsWith(GROUP_HOME_PREFIX) }
export const PERSONAL_HOME_ID = 'personal-home:default'
export function isPersonalHome(projectId?: string) { return projectId === PERSONAL_HOME_ID }
export function isInternalHome(projectId?:string) { return isPersonalHome(projectId) || isGroupHome(projectId) || isBotHome(projectId) }
export const BOT_HOME_PREFIX = 'bot-home:'
export function botHomeId(id: string) { return BOT_HOME_PREFIX + id }
export function isBotHome(projectId?: string) { return !!projectId?.startsWith(BOT_HOME_PREFIX) }
export function botRef(bot: BotRef): BotRef { return { id:bot.id, name:bot.name } }
export function isBotId(value:unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(value)
}
export function normalizeBotRef(value:unknown): BotRef | undefined {
  if (!value || typeof value !== 'object') return
  const { id, name } = value as BotRef
  if (isBotId(id) && typeof name === 'string' && name.trim() && name.length <= 40 && !/[\u0000-\u001f]/.test(name)) {
    return {id, name:name.trim()}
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
