import type {
  AgentMcpServerConfig as Server,
  AgentMcpServerProbeSnapshot,
  AgentMcpToolDescriptor,
} from './desktop-types'
import type { ClaudeAgentStatusMcpServer, ClaudeAgentStatusSnapshot } from './claude-chat-types'

export type McpPreset = {
  key: string
  title: string
  url: string
  auth?: 'oauth' | 'token'
  demo?: { name: string; input: Record<string, string> }
}
// 只有完全匹配公开端点的服务可试用。参数固定，不读取项目、聊天或剪贴板。
export const MCP_PRESETS: McpPreset[] = [
  {
    key: 'learn',
    title: 'Microsoft Learn',
    url: 'https://learn.microsoft.com/api/mcp',
    demo: {
      name: 'microsoft_docs_fetch',
      input: { url: 'https://learn.microsoft.com/zh-cn/windows/powertoys/text-extractor' },
    },
  },
  {
    key: 'deepwiki',
    title: 'DeepWiki',
    url: 'https://mcp.deepwiki.com/mcp',
    demo: { name: 'read_wiki_structure', input: { repoName: 'facebook/react' } },
  },
  { key: 'notion', title: 'Notion', url: 'https://mcp.notion.com/mcp', auth: 'oauth' },
  { key: 'github', title: 'GitHub', url: 'https://api.githubcopilot.com/mcp/', auth: 'token' },
  {
    key: 'aws',
    title: 'AWS Knowledge',
    url: 'https://knowledge-mcp.global.api.aws',
    demo: { name: 'aws___list_regions', input: {} },
  },
  {
    key: 'cloudflare',
    title: 'Cloudflare Docs',
    url: 'https://docs.mcp.cloudflare.com/mcp',
    demo: { name: 'search_cloudflare_documentation', input: { query: 'Cloudflare Pages' } },
  },
]

export function presetFor(server: Server) {
  if (server.transport !== 'http') return undefined
  return MCP_PRESETS.find((p) => p.url === server.url || (p.key === 'aws' && p.url + '/' === server.url))
}

export function mcpDisplayName(server: Server) {
  const preset = presetFor(server)
  return preset && server.name === preset.key ? preset.title : server.name
}

export function newMcpServer(root: string, name: string, url = ''): Server {
  return {
    name,
    enabled: true,
    projectPaths: root ? [root] : [],
    transport: url ? 'http' : 'stdio',
    command: '',
    args: [],
    cwd: '',
    env: {},
    url,
    headers: {},
    alwaysLoad: false,
  }
}

export function mcpName(base: string, used: Server[]) {
  const slug =
    base
      .replace(/\s+/g, '-')
      .replace(/[^a-zA-Z0-9._-]/g, '')
      .replace(/__+/g, '-')
      .slice(0, 58) || 'tool'
  let name = slug
  for (let i = 2; used.some((s) => s.name === name) || !validMcpName(name); i++) name = slug + '-' + i
  return name
}
export function validMcpName(name: string) {
  return (
    /^[A-Za-z0-9._-]{1,64}$/.test(name) &&
    !name.includes('__') &&
    !['agentos-web', 'constructor', 'prototype', 'toString'].includes(name)
  )
}
export function validMcpUrl(address: string) {
  try {
    // 主机必须是确认时看到的主机，不能在下一次启动时被环境变量换成另一个目的地。
    const authority = /^https?:\/\/([^/?#]+)/i.exec(address.trim())?.[1]
    if (!authority || authority.includes('${') || /[\r\n\\]/.test(address)) return false
    const url = new URL(address.replace(/\$\{\w+\}/g, 'variable'))
    return (
      !url.username &&
      !url.password &&
      !url.hash &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))
    )
  } catch {
    return false
  }
}
// 旧版接受双下划线名称及非加密远端地址。保留原配置供单项修正，不自动运行。
export function needsMcpRepair(server: Server) {
  return (
    !validMcpName(server.name) || (server.transport === 'stdio' ? !server.command.trim() : !validMcpUrl(server.url))
  )
}

function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
const reserved = ['__proto__', 'prototype', 'constructor']
function strings(v: unknown) {
  if (v === undefined) return {}
  if (
    !record(v) ||
    Object.entries(v).some(
      ([k, x]) => !k.trim() || reserved.includes(k) || typeof x !== 'string' || /[\r\n]/.test(k + x),
    )
  )
    throw Error('fields')
  return v as Record<string, string>
}

/** 本地纯解析。只读白名单字段，导入不继承全局开关、授权、路径范围或内部身份。 */
export function importMcp(text: string, root: string): Server[] {
  if (text.length > 256000) throw Error('large')
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw Error('json')
  }
  if (!record(data)) throw Error('shape')
  const map =
    data.mcpServers ??
    data.servers ??
    (data.url || data.command ? { [typeof data.name === 'string' ? data.name : 'tool']: data } : data)
  if (!record(map) || !Object.keys(map).length || Object.keys(map).length > 50) throw Error('shape')
  return Object.entries(map).map(([name, raw]) => {
    if (!record(raw) || reserved.includes(name) || !name.trim()) throw Error('shape')
    const url = typeof raw.url === 'string' ? raw.url.trim() : ''
    const command = typeof raw.command === 'string' ? raw.command.trim() : ''
    const kind = raw.type ?? raw.transport ?? (url ? 'http' : 'stdio')
    const transport = kind === 'streamable-http' || kind === 'streamableHttp' ? 'http' : kind
    if (transport !== 'stdio' && transport !== 'http' && transport !== 'sse') throw Error('transport')
    if (Boolean(url) === Boolean(command) || (transport === 'stdio') !== !!command) throw Error('shape')
    if (url && !validMcpUrl(url)) throw Error('address')
    if (
      raw.args !== undefined &&
      (!Array.isArray(raw.args) || raw.args.some((v) => typeof v !== 'string' || /[\r\n]/.test(v)))
    )
      throw Error('args')
    if (/\$\{input:/.test(JSON.stringify(raw))) throw Error('variable')
    return {
      ...newMcpServer(root, mcpName(name, []), url),
      transport,
      command,
      args: (raw.args ?? []) as string[],
      cwd: typeof raw.cwd === 'string' ? raw.cwd : '',
      env: strings(raw.env),
      headers: strings(raw.headers),
      alwaysLoad: raw.alwaysLoad === true,
    }
  })
}

export function enabledFor(server: Server, root: string) {
  return server.enabled && !!root && (server.projectOverrides?.[root] ?? server.projectPaths?.includes(root) ?? true)
}

export function mcpStatus(
  server: Server,
  enabled: boolean,
  probe: AgentMcpServerProbeSnapshot | undefined,
  runtime: ClaudeAgentStatusMcpServer | undefined,
  supported: boolean,
  turnActive = false,
): ClaudeAgentStatusMcpServer {
  const base = { name: server.name }
  if (!enabled) return { ...base, status: 'disabled' }
  if (!supported) return { ...base, status: 'unsupported' }
  if (server.requiresLogin && !server.signedIn) return { ...base, status: 'needs-auth' }
  // CLI 在每轮回复结束时释放连接。线程上留下的成功或等待状态不代表下一轮仍然在线。
  if (server.configSignature && runtime?.name === server.name && runtime.configSignature === server.configSignature) {
    if (runtime.status === 'failed' || runtime.status === 'needs-auth') return runtime
    if (turnActive && ['connected', 'pending', 'connecting'].includes(runtime.status)) return runtime
  }
  // 本轮尚未返回状态时，测试历史不能代替聊天的结果。
  if (turnActive) return { ...base, status: 'unreported', configSignature: server.configSignature }
  if (
    server.configSignature &&
    probe?.serverName === server.name &&
    probe.configSignature === server.configSignature &&
    ['connected', 'failed', 'needs-auth'].includes(probe.status)
  ) {
    return {
      ...base,
      status: probe.status === 'connected' ? 'tested' : probe.status,
      toolCount: probe.tools.length,
      error: probe.error,
      checkedAt: probe.checkedAt,
    }
  }
  return { ...base, status: 'untested' }
}

// 列表与详情共享同一判断。测试是独立的一次连接，可以展示历史，但不会让聊天变成已连接。
export function mcpConnectionView(
  server: Server,
  root: string,
  history: AgentMcpServerProbeSnapshot | undefined,
  chat: ClaudeAgentStatusSnapshot | null,
) {
  const probe =
    server.configSignature && history?.serverName === server.name && history.configSignature === server.configSignature
      ? history
      : undefined
  const runtime = chat?.mcpServers?.find((entry) => entry.name === server.name)
  const state = mcpStatus(server, enabledFor(server, root), probe, runtime, mcpSupported(chat), chat?.active)
  const currentCount = state.status === 'connected' ? state.toolCount : undefined
  function connectionKind() {
    if (needsMcpRepair(server)) return 'repair'
    if (!server.enabled) return 'disabled'
    if (!root) return 'noProject'
    if (state.status === 'disabled') return 'outside'
    if (state.status === 'unsupported') return 'unsupported'
    if (server.requiresLogin && !server.signedIn) return 'auth'
    if (!chat) return 'unknown'
    if (state.status === 'connected') return 'connected'
    if (state.status === 'pending' || state.status === 'connecting') return 'connecting'
    if (state.status === 'unreported') return 'notLoaded'
    if (state.status === 'needs-auth') return 'auth'
    if (state.status === 'failed' && state.configSignature) return chat.active ? 'liveFailed' : 'lastFailed'
    if (chat.health === 'unconfigured') return 'noModel'
    if (state.status === 'failed') return 'testFailed'
    if (state.status === 'tested' && !state.toolCount) return 'empty'
    return 'idle'
  }
  return { kind: connectionKind(), currentCount, probe }
}

export function mcpSupported(status: ClaudeAgentStatusSnapshot | null | undefined) {
  return status?.capabilities?.mcpServers ?? (!status?.backendId || status.backendId === 'claude-code')
}

export function mcpRisk(tool: AgentMcpToolDescriptor) {
  if (tool.annotations?.destructive || /(?:delete|remove|drop|destroy|erase|purge)/i.test(tool.name)) return 'delete'
  if (/(?:send|post|publish|invite|share|pay|transfer|upload)/i.test(tool.name)) return 'send'
  if (/(?:write|create|modify|update|move|edit|replace|execute|run_|push|merge|insert)/i.test(tool.name)) return 'write'
  if (tool.annotations?.readOnly || /^(?:read|get|search|list|find|fetch|describe)[_.-]/i.test(tool.name)) return 'read'
  return 'unknown'
}

export function canRememberMcpTool(server: Server, tool: string) {
  // 不依据不受信任的工具名或自报只读标记免审。
  const demo = presetFor(server)?.demo
  return (
    !!demo &&
    demo.name === tool &&
    !server.signedIn &&
    !server.requiresLogin &&
    Object.keys(server.headers).length === 0
  )
}
