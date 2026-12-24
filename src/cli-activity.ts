import type { CliAgentBackendId } from './claude-chat-types'
import type { ChatSubagentItem, TranscriptItem } from './components/types'

export type ToolId = CliAgentBackendId
export type ActivityPeriod = 'today' | 'week' | 'month' | 'all'
export const periods: ActivityPeriod[] = ['today', 'week', 'month', 'all']

// 输入含缓存、输出含推理。缺少拆分时只返回有依据的总数。
export type Tokens = {
  total: number
  input?: number
  output?: number
  read?: number
  write?: number
  reasoning?: number
}
export const tokenDimensions = ['input', 'output', 'read', 'write', 'reasoning'] as const
export type RecentChat = {
  key: string
  title: string
  project: string
  model: string
  updatedAt: number
  tool?: ToolId
  threadId?: string
}
export type ActivityState = {
  loading: boolean
  unavailable: ToolId[]
  progress?: { complete: number; total: number }
}
export type RecentGroup = 'today' | 'yesterday' | 'lastWeek' | 'older' | ToolId | 'AgentOS'
export type RecentQuery = {
  group?: 'none' | 'time' | 'cli'
  sort?: 'newest' | 'oldest' | 'cliAsc' | 'cliDesc'
  search?: string
  tool?: ToolId
  period?: ActivityPeriod
  limit?: number
  refresh?: boolean
}
export type RecentPage = ActivityState & {
  rows: (RecentChat & { group?: RecentGroup })[]
  more: boolean
}
export type TokenSummary = {
  total?: Tokens
  messages: Record<string, Tokens>
}
export type ThreadActivity = TokenSummary & {
  // 仅显示时补回旧线程缺少的子任务，不写入工作区或下一轮提示词。
  agents?: Record<string, ChatSubagentItem[]>
}
export type NativeChat = TokenSummary & {
  items: TranscriptItem[]
  incomplete: boolean
}
export type UsageGroup = { name: string; counts: Tokens }
export type UsageOverview = ActivityState & {
  preview?: 'partial' | 'previous'
  total?: Tokens
  tools: Partial<Record<ToolId, Tokens>>
  // 同一维度仅部分会话有明细时，保留可证实的下限。
  known: Partial<Record<ToolId, Omit<Tokens, 'total'>>>
  models: UsageGroup[]
  projects: UsageGroup[]
  days: { date: number; total: number }[]
  unknown: number
  partial: number
  undated: number
}
export type ActivityAPI = {
  listRecentChats?: (query: RecentQuery) => Promise<RecentPage>
  readRecentChat?: (key: string) => Promise<NativeChat | null>
  getTokenOverview?: (period: ActivityPeriod, refresh?: boolean) => Promise<UsageOverview>
  getThreadTokens?: (threadId: string) => Promise<ThreadActivity>
}

export function dayStart(time: number) {
  const date = new Date(time)
  return date.setHours(0, 0, 0, 0)
}
export function periodStart(period: ActivityPeriod, now: number) {
  if (period === 'all') return 0
  const start = new Date(dayStart(now))
  return start.setDate(start.getDate() - (period === 'today' ? 0 : period === 'week' ? 6 : 29))
}
