/** Shared wire types. The main process owns identity, grants and state transitions. */
export type ServicePlan = {
  id: string
  kind: 'python' | 'cli' | 'http'
  /** Relative to services/<id> for Python, executable basename for a CLI. */
  entry?: string
  args?: string[]
  /** External loopback service, or owned service's listening port. */
  url?: string
  port?: number
  health?: string
  requirements?: string
}
export type AppExtensions = {
  mode?: 'native' | 'web'
  services?: ServicePlan[]
  /** Exact, individually approved HTTPS origins for Web requests. */
  origins?: string[]
  installScripts?: boolean
}
export type AppTarget = { id: string; name: string }
export type AppDiscovery = {
  bots: AppTarget[]
  models: AppTarget[]
  skills: { command: string; description: string }[]
  threads: AppTarget[]
  features: string[]
  unavailable: { name: string; reason: string }[]
}
export type AppRunInput = {
  key: string
  kind: 'model' | 'skill' | 'bot' | 'chat' | 'group' | 'service' | 'server'
  text: string
  subject?: { id: string; version: string; label?: string }
  botId?: string
  modelId?: string
  skill?: string
  threadId?: string
  tools?: boolean
  candidates?: string[]
  targetId?: string
  budget?: number
  serviceId?: string
  method?: string
  input?: unknown
}
export type AppRunStatus =
  | 'queued'
  | 'approving'
  | 'running'
  | 'waiting'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'interrupted'
  | 'cancelled'
export type AppPublicLine = { speaker: string; text: string; kind?: string }
export function maxAppText(kind: AppRunInput['kind']): number {
  return kind === 'group' ? 6000 : kind === 'server' || kind === 'service' ? 32000 : 8000
}
export type AppRunEvent = { sequence: number; at: number; status: AppRunStatus; progress?: string }
export type AppRun = {
  events?: AppRunEvent[]
  needsInput?: boolean
  followup?: boolean
  rootKey?: string
  id: string
  key: string
  kind: AppRunInput['kind']
  subject?: AppRunInput['subject']
  status: AppRunStatus
  createdAt: number
  updatedAt: number
  sequence: number
  threadId?: string
  requestId?: string
  round?: string
  text: string
  result?: unknown
  lines?: AppPublicLine[]
  progress?: string
  error?: string
}
export type AppUpdate = Partial<
  Pick<AppRun, 'threadId' | 'requestId' | 'round' | 'text' | 'lines' | 'progress' | 'result'>
> & { status?: 'running' | 'waiting' | 'approving' | 'partial' }
export type AppRunContext = {
  signal: AbortSignal
  check: () => void
  update: (value: AppUpdate) => void
  confirm: (title: string, detail: string) => Promise<boolean>
}
export type AppWidgetProps = {
  mode: 'direct' | 'sidebar' | 'inline' | 'floating' | 'window'
  input: AppRunInput
  title?: string
  runId?: string
  theme?: 'light' | 'dark' | 'auto'
  width?: number
  actions?: ('stop' | 'retry' | 'use' | 'open' | 'followup')[]
  onResult?: (text: string) => void
}
export type AppAgentSDK = {
  capabilities(): Promise<AppDiscovery>
  run(input: AppRunInput): Promise<AppRun>
  get(id: string): Promise<AppRun>
  events(id: string, after?: number): Promise<AppRunEvent[]>
  list(): Promise<AppRun[]>
  cancel(id: string): Promise<AppRun>
  retry(id: string, key: string, input?: AppRunInput): Promise<AppRun>
  open(id: string): Promise<{ threadId: string }>
  openBotDraft(draft: {name:string; role:string; instructions:string}): Promise<boolean>
  pickThread(): Promise<AppTarget | null>
  history(threadId: string): Promise<AppPublicLine[]>
  followup(id: string, text: string, key: string, targetId?: string): Promise<AppRun>
  read(id: string, offset?: number, length?: number): Promise<{ base64: string; size: number }>
}
export type WebBounds = { x: number; y: number; width: number; height: number }
