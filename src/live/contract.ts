/** 密钥只单向写入主进程，读取接口不返回密文、尾号或原始错误。 */
export type LiveKeyStatus = { configured: boolean; error?: 'storage' | 'invalid' | 'unavailable' }
export type LiveFailure = 'missing' | 'invalid' | 'storage' | 'busy' | 'network' | 'timeout'
  | 'audioBacklog' | 'congested' | 'service' | 'quota' | 'protocol' | 'audio' | 'denied' | 'unavailable' | 'changed' | 'expired'

export type LiveAction = 'execute_ui_command' | 'dispatch_agent_task'
export type LiveExcerpt = 'get_conversation_summary' | 'get_task_result'
export type LiveTool = LiveAction | LiveExcerpt | 'get_current_context' | 'get_agent_status' | 'get_bot_count'
export type AgentPhase = 'idle' | 'running' | 'waiting' | 'asking' | 'done' | 'error' | 'cancelled'
export type LiveWorkspace = {
  project: string
  thread: string
  backend: string
  page: string
  phase: AgentPhase
  /** 仅供本机核验，禁止向模型返回内部 ID。 */
  projectId: string
  threadId: string
  questionId?: string
  tracked?: { threadId: string; questionId: string; phase: AgentPhase }
  botCounts?: { active: number; archived: number }
  excerpt?: string
}
export type LiveWatch = {
  projectId: string
  threadId: string
  previousQuestion?: string
  prompt: string
  questionId?: string
}
export type LiveRequest =
  | { type: 'settings' }
  | { type: 'inspect'; id: string; tool?: LiveTool; watch?: LiveWatch }

export type LiveControl =
  | { type: 'start'; id: string; workspace: boolean; language: 'en' | 'zh' }
  | { type: 'stop'; id: string }
  | { type: 'compact'; id: string; compact: boolean }
  | { type: 'mute'; id: string; muted: boolean }
  | { type: 'text'; id: string; text: string }
  | { type: 'decision'; id: string; token: string; approve: boolean }

export type LiveAck = { ok: true } | { ok: false; error: LiveFailure }
export type LiveUpdate =
  | { type: 'ready' | 'interrupted' | 'turnComplete' | 'dismiss' }
  | { type: 'ended'; error?: LiveFailure }
  | { type: 'audio'; pcm: ArrayBuffer }
  | { type: 'input' | 'output'; text: string; finished?: boolean }
  | { type: 'context'; project: string; thread: string; backend: string; phase: AgentPhase }
  | { type: 'proposal'; token: string; tool: LiveAction | LiveExcerpt; content: string; target: string }
  | { type: 'executing'; requestId: string }
  | { type: 'notice'; message: string }
export type LiveEvent = LiveUpdate & { id: string }
