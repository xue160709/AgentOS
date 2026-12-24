import type { CliAgentBackendId } from '../../src/claude-chat-types'
import type { StdioJsonRpcClient } from './stdio-jsonrpc'

// 检测与对话使用相同的协议协商，不用版本号推断账号或访问权限。
export async function initializeCli(client: StdioJsonRpcClient, id: CliAgentBackendId, cwd: string,
  options: { reasoningEffort?: import('../../src/reasoning-effort').ReasoningEffort; model?: string; provider?: string; signal?: AbortSignal; timeoutMs?: number } = {}) {
  const clientInfo = { name: 'agentos', version: '0.1.0' }
  const params = id === 'codex' ? { clientInfo, capabilities: { experimentalApi: true } }
    : id === 'antigravity' ? { protocolVersion: 1, clientInfo, clientCapabilities: {} }
      : { cwd, model: options.model, provider: options.provider?.trim() || 'deepseek-official', approvalRequests: true,
        ...(options.reasoningEffort ? {reasoningEffort: options.reasoningEffort} : {}) }
  const reply = await client.request<{serverInfo?: {name?: string}; protocolVersion?: number; userAgent?: string}>(
    'initialize', params, { signal: options.signal, timeoutMs: options.timeoutMs },
  )
  if (id === 'codex') {
    if (!reply?.userAgent) throw new Error('Codex app-server 未返回有效版本。')
    await client.notify('initialized', {})
  } else if (id === 'antigravity') {
    if (reply?.protocolVersion !== 1) throw new Error('Antigravity 不支持 ACP 1。')
  } else if (reply?.serverInfo?.name !== 'deepseek-harness-sdk-runtime') {
    throw new Error('dsh 未返回 SDK 运行时标识，请检查版本和 Profile。')
  }
}
