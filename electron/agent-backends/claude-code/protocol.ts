/** Claude Code --input-format/--output-format stream-json 的本地协议。只描述宿主消费的字段。 */
import type { ClaudeAgentStatusContextUsage } from '../../../src/claude-chat-types'
import type { LocalTool } from '../../claude-agent-runner/mcp'

type Tool = { name: string }
type Usage = {
  inputTokens: number
  outputTokens: number
  cacheReadInputTokens: number
  cacheCreationInputTokens: number
  costUSD: number
  contextWindow: number
}
export type CliMessage =
  | {
      type: 'system'
      subtype: string
      session_id: string
      model?: string
      tools?: string[]
      skills?: string[]
      slash_commands?: string[]
      agents?: string[]
      mcp_servers?: { name: string; status: string }[]
      plugins?: Tool[]
      cwd?: string
      claude_code_version?: string
      apiKeySource?: string
      permissionMode?: string
      tool_use_id: string
      tool_name: string
      decision_reason?: string
      message?: string
    }
  | { type: 'stream_event'; event: unknown }
  | { type: 'assistant'; message: { id?: string; content: unknown } }
  | { type: 'user'; message: { content: unknown } }
  | {
      type: 'result'
      subtype: string
      session_id: string
      is_error: boolean
      result?: string
      errors?: string[]
      duration_ms: number
      total_cost_usd: number
      num_turns: number
      modelUsage?: Record<string, Usage>
    }
  | { type: 'tool_progress' | 'tool_use_summary' | 'rate_limit_event' | 'auth_status' | 'prompt_suggestion' }

export type ContextUsage = Omit<ClaudeAgentStatusContextUsage, 'apiUsage'> & {
  systemTools?: Tool[]
  deferredBuiltinTools?: Tool[]
  mcpTools: Tool[]
  apiUsage?: {
    input_tokens: number
    output_tokens: number
    cache_creation_input_tokens: number
    cache_read_input_tokens: number
  }
}
export type Initialization = {
  commands: Tool[]
  agents: Tool[]
  claude_code_version?: string
  hooks_applied?: unknown
}
export type McpStatus = { configSignature?:string; name: string; status: string; error?: string; tools?: Tool[] }
export type RewindFilesResult = {
  canRewind: boolean
  error?: string
  filesChanged?: string[]
  insertions?: number
  deletions?: number
}
export type Permission = {
  behavior: 'allow' | 'deny'
  message?: string
  updatedInput?: Record<string, unknown>
  toolUseID?: string
}
export type PermissionOptions = {
  signal: AbortSignal
  toolUseID: string
  title?: string
  description?: string
  displayName?: string
}

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function text(value: unknown) {
  return typeof value === 'string' ? value : ''
}

// 只应答本轮注册的本地工具，搜索凭据和实现留在主进程。
export async function localMcp(name: string, tools: LocalTool[], message: unknown) {
  if (!record(message) || !record(message.params ?? {})) throw new Error('Invalid MCP request')
  const { id, method } = message
  const params = record(message.params) ? message.params : {}
  const base = { jsonrpc: '2.0', id }
  if (id === undefined) return {}
  if (method === 'initialize')
    return {
      ...base,
      result: {
        protocolVersion: text(params.protocolVersion) || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name, version: '1.0.0' },
      },
    }
  if (method === 'ping') return { ...base, result: {} }
  if (method === 'tools/list')
    return {
      ...base,
      result: {
        tools: tools.map(({ name, description, inputSchema }) => ({
          name,
          description,
          inputSchema,
          _meta: { 'anthropic/alwaysLoad': true },
        })),
      },
    }
  if (method === 'tools/call') {
    const tool = tools.find((item) => item.name === params.name)
    if (tool && record(params.arguments)) return { ...base, result: await tool.handler(params.arguments) }
  }
  return { ...base, error: { code: -32601, message: 'Unsupported MCP request' } }
}
