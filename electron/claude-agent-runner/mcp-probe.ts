import type {
  AgentMcpServerConfig,
  AgentMcpServerProbeResult,
  AgentMcpServerProbeSnapshot,
} from '../../src/desktop-types'
import { buildAgentMcpServerConfigSignature } from '../agent-mode-settings-store'
import { McpConnection, mcpFailure, McpFailure, type McpChallenge } from '../mcp-client'
import { buildMcpRuntimeOptions } from './mcp'

type ProbeOptions = {
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
  signal?: AbortSignal
  onChallenge?: (challenge: McpChallenge) => void
}
export function mcpConnectionFor(server: AgentMcpServerConfig, options: ProbeOptions = {}) {
  const runtime = buildMcpRuntimeOptions({ mcpServers: [server], mcpToolPolicies: {} }, [], options.env ?? process.env)
  if (runtime.unresolvedEnv.length) {
    const names = [...new Set(runtime.unresolvedEnv.map((e) => e.variable))].join(', ')
    throw new McpFailure('env', '未解析环境变量：' + names)
  }
  const config = runtime.mcpServers?.[server.name]
  if (!config || config.type === 'local') throw new McpFailure(server.transport === 'stdio' ? 'command' : 'address')
  return new McpConnection(config, options.timeoutMs, options.onChallenge)
}

export async function probeMcpServer(
  server: AgentMcpServerConfig,
  options: ProbeOptions = {},
): Promise<AgentMcpServerProbeResult> {
  const base: AgentMcpServerProbeSnapshot = {
    serverName: server.name,
    checkedAt: new Date().toISOString(),
    configSignature: server.configSignature ?? buildAgentMcpServerConfigSignature(server),
    status: 'disabled',
    tools: [],
  }
  if (!server.enabled) return { ok: true, snapshot: base }
  let connection: McpConnection | undefined
  try {
    connection = mcpConnectionFor(server, options)
    const tools = await connection.tools(options.signal)
    const info = connection.client.getServerVersion()
    // 不缓存工具 schema 或服务端日志。即使服务回显已提交的凭据也要脱敏。
    const clean = (s: string) => connection!.redact(s).slice(0, 1000)
    return {
      ok: true,
      snapshot: {
        ...base,
        status: 'connected',
        checkedAt: new Date().toISOString(),
        serverInfo: info ? { name: clean(info.name), version: clean(info.version) } : undefined,
        tools: tools.map((tool) => ({
          name: clean(tool.name),
          description: tool.description ? clean(tool.description) : undefined,
          annotations: tool.annotations
            ? {
                readOnly: tool.annotations.readOnlyHint,
                destructive: tool.annotations.destructiveHint,
                openWorld: tool.annotations.openWorldHint,
              }
            : undefined,
        })),
      },
    }
  } catch (error) {
    const failure = mcpFailure(error)
    return {
      ok: false,
      message: failure.message,
      snapshot: {
        ...base,
        status: failure.issue === 'auth' ? 'needs-auth' : 'failed',
        error: failure.message,
        issue: failure.issue,
      },
    }
  } finally {
    await connection?.close()
  }
}
