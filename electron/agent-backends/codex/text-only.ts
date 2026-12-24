import type { StdioJsonRpcClient } from '../stdio-jsonrpc'

type Client = Pick<StdioJsonRpcClient, 'request'>
const disabled = [
  'apps',
  'plugins',
  'hooks',
  'shell_tool',
  'unified_exec',
  'multi_agent',
  'shell_snapshot',
  'browser_use',
  'computer_use',
  'image_generation',
  'view_image',
  'code_mode',
  'skill_mcp_dependency_install',
]
export function textOnlyArgs(launch?: string[]) {
  return [
    ...(launch ?? ['app-server']),
    '-c',
    'web_search="disabled"',
    ...disabled.flatMap((key) => ['--disable', key]),
  ]
}

// Codex 对空表做合并，传空 mcp_servers 仍可能继承本机服务。按名字禁用，不转发配置内容。
export async function textOnlyOptions(client: Client, cwd: string, signal: AbortSignal) {
  const { config } = await client.request<{ config?: { mcp_servers?: Record<string, unknown> } }>(
    'config/read',
    { includeLayers: false, cwd },
    { signal, timeoutMs: 10000 },
  )
  if (!config || typeof config !== 'object' || Array.isArray(config))
    throw new Error('Missing Codex tool configuration')
  const servers = config.mcp_servers ?? {}
  if (typeof servers !== 'object' || Array.isArray(servers)) throw new Error('Unexpected MCP settings')
  return {
    ephemeral: true,
    environments: [],
    dynamicTools: [],
    selectedCapabilityRoots: [],
    config: { mcp_servers: Object.fromEntries(Object.keys(servers).map((name) => [name, { enabled: false }])) },
    baseInstructions: 'You can only answer from the supplied text. No tools or workspace access.',
  }
}

// 实际线程可以叠加托管配置。无法证明所有服务都已停用时，在发送用户正文前终止。
export async function textOnlyReady(client: Client, threadId: string, signal: AbortSignal) {
  let cursor: string | undefined
  const seen = new Set<string>()
  do {
    const result = await client.request<{
      data?: { runtimeStatus: string; tools?: Record<string, unknown> }[]
      nextCursor?: string | null
    }>(
      'mcpServerStatus/list',
      { threadId, detail: 'toolsAndAuthOnly', limit: 100, ...(cursor ? { cursor } : {}) },
      { signal, timeoutMs: 10000 },
    )
    if (
      !Array.isArray(result.data) ||
      result.data.some((s) => s.runtimeStatus !== 'disabled' || Object.keys(s.tools ?? {}).length > 0)
    )
      throw new Error('Codex MCP is not disabled')
    cursor = result.nextCursor ?? undefined
    if (cursor) {
      if (typeof cursor !== 'string' || seen.has(cursor) || seen.size >= 32)
        throw new Error('Unexpected Codex MCP inventory')
      seen.add(cursor)
    }
  } while (cursor)
}
