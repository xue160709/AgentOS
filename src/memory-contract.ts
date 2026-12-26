export const memoryOperations = [
  'memory_search',
  'memory_snapshot',
  'memory_source',
  'memory_sources',
  'memory_change',
  'memory_history',
  'memory_feed',
  'memory_reveal',
  'memory_access',
  'memory_clear_work',
  'legacy_local',
  'memory_connect',
  'memory_isolate_thread',
  'memory_migrate_daily',
  'memory_retention',
  'memory_usage',
] as const
export type MemoryOperation = (typeof memoryOperations)[number]
export type ClientName = 'codex' | 'claude' | 'agy' | 'dsh'
export type MemoryConnection = {
  name: ClientName
  configured: boolean
  skill: boolean
  command: string
  conflict?: boolean
  disabled?: boolean
  repair?: boolean
}
export type MemoryRoot = { id: string; name: string; root: string; additional: string[] }
export type MemoryTarget = { id: string; scopeId?: string; archived: boolean }
export type MemoryMatch = MemoryTarget & {
  title: string
  kind: string
  snippet: string
  updatedAt: number
}
export type MemoryMatches = { items: MemoryMatch[]; partial: boolean; connected: boolean }
export type MemoryContent = { title: string; kind: string; body: string; project: string }
export type MemorySeed = Partial<MemoryContent> & { scopeId?: string; links?: string[] }
export type MemoryUsage = { operation: string; client: string; at: number; current: boolean }
export type MemoryNote = MemoryContent & {
  id: string
  revision: string
  changed: string
  pinned: boolean
  author: string
  status: string
  source: string
  links: string[]
  details: [string, string][]
  scopeId?: string
  scopeName?: string
  path: string
  action: string
  reason: string
  target: string
  base: string
  referenceKey?: string
  referenceAliases?: string[]
  evidence?: string
}
export type MemorySources = { dream: string; context: string; codex: boolean; claude: boolean; agy: boolean }
export type MemorySnapshot = {
  cards: MemoryNote[]
  stamp: string
  source_revision: string
  sources: MemorySources
  warnings: string[]
  legacyDaily: Record<string, number>
  observed: Partial<Record<ClientName, number>>
  access: { personal: boolean; projects: MemoryRoot[]; usage_days: number }
  projects: MemoryRoot[]
  connections: MemoryConnection[]
  root: string
}
export type MemoryBridge = {
  invoke<T>(operation: MemoryOperation, input?: Record<string, unknown>): Promise<T>
}
declare global {
  interface Window {
    agentMemory?: MemoryBridge
  }
}
