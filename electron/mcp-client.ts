import { extractWWWAuthenticateParams } from '@modelcontextprotocol/sdk/client/auth.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ListToolsResultSchema, ResultSchema, type Tool } from '@modelcontextprotocol/sdk/types.js'
import { statSync } from 'node:fs'
import type { McpServerConfig } from './claude-agent-runner/mcp'
import type { McpIssue } from '../src/desktop-types'

export type ExternalMcp = Exclude<McpServerConfig, { type: 'local' }>
const messages: Record<McpIssue, string> = {
  auth: '需要登录或更新凭据。',
  env: '环境变量未配置。',
  command: '找不到启动程序，请检查安装和路径。',
  directory: '工作目录不存在或不可访问。',
  timeout: '连接超时，请检查网络或本地程序后重试。',
  cancelled: '已取消连接。',
  address: '请使用 HTTPS 地址，本机服务也可使用 HTTP。',
  network: '无法访问服务，请检查网络和服务地址。',
  protocol: '服务没有返回有效的 MCP 响应，请检查地址和连接方式。',
  storage: '请解锁系统钥匙串并重试。',
}

export class McpFailure extends Error {
  constructor(
    readonly issue: McpIssue,
    detail?: string,
  ) {
    super(detail || messages[issue])
  }
}

// 服务端错误可能回显输入或认证头，绝不转发原始响应、命令行或 stderr。
export function mcpFailure(error: unknown): McpFailure {
  if (error instanceof McpFailure) return error
  if (error instanceof Error && error.message.includes('钥匙串')) return new McpFailure('storage')
  const code = (error as { code?: unknown })?.code
  if (code === 401 || code === 403 || (error as Error)?.name === 'UnauthorizedError') return new McpFailure('auth')
  if (code === 'ENOENT' || code === 'EACCES' || code === 'EPERM') return new McpFailure('command')
  if (code === -32001 || (error as Error)?.name === 'TimeoutError') return new McpFailure('timeout')
  if ((error as Error)?.name === 'AbortError') return new McpFailure('cancelled')
  if (error instanceof TypeError && error.message.includes('fetch')) return new McpFailure('network')
  return new McpFailure('protocol')
}

export function mcpEndpoint(address: string) {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    throw new McpFailure('address')
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.hash || (url.protocol !== 'https:' && !(local && url.protocol === 'http:')))
    throw new McpFailure('address')
  return url
}

export type McpChallenge = { resourceMetadataUrl?: URL; scope?: string }

// 使用实际展开的凭据，兼顾 "Bearer ..."、签名链接和 --key=...。不要将宿主 PATH 视作凭据。
function privateValues(config: ExternalMcp) {
  const parts = new Set<string>()
  const remember = (s: string) => {
    if (s.length >= 4) parts.add(s)
  }
  const field = (s: string) => {
    remember(s)
    remember(s.replace(/^(?:Bearer|Basic)\s+/i, ''))
    if (s.includes('=')) remember(s.slice(s.indexOf('=') + 1))
  }
  if (config.type === 'stdio') {
    for (const [key, v] of Object.entries(config.env ?? {})) if (key.toLowerCase() !== 'path') field(v)
    for (const arg of config.args) if (!/^-{1,2}[a-zA-Z][\w-]*$/.test(arg)) field(arg)
  } else {
    for (const v of Object.values(config.headers ?? {})) field(v)
    const url = mcpEndpoint(config.url)
    for (const v of url.searchParams.values()) {
      remember(v)
      remember(encodeURIComponent(v))
    }
    for (const segment of url.pathname.split('/'))
      if (segment.length >= 24) {
        remember(segment)
        try {
          remember(decodeURIComponent(segment))
        } catch {
          /* 保留原始形式 */
        }
      }
  }
  return [...parts].sort((a, b) => b.length - a.length)
}

function transportFor(config: ExternalMcp, onChallenge: (data: McpChallenge) => void) {
  if (config.type === 'stdio') {
    if (config.cwd && !statSync(config.cwd, { throwIfNoEntry: false })?.isDirectory()) throw new McpFailure('directory')
    return new StdioClientTransport({
      command: config.command,
      args: config.args,
      cwd: config.cwd,
      env: config.env,
      stderr: 'ignore',
    })
  }
  const url = mcpEndpoint(config.url)
  const options = {
    requestInit: { headers: config.headers, redirect: 'error' as const },
    fetch: async (address: string | URL, init?: RequestInit) => {
      const response = await fetch(address, { ...init, redirect: 'error' })
      if (response.status === 401 || response.status === 403) {
        const { resourceMetadataUrl, scope } = extractWWWAuthenticateParams(response)
        onChallenge({ resourceMetadataUrl, scope: scope && /^[\x21-\x7e ]{1,1024}$/.test(scope) ? scope : undefined })
      }
      return response
    },
  }
  return config.type === 'sse' ? new SSEClientTransport(url, options) : new StreamableHTTPClientTransport(url, options)
}

/** 同一个客户端用于手动测试、示例和聊天。一个操作拥有一个连接，超时也要关闭未完成的 SSE 握手。 */
export class McpConnection {
  readonly client = new Client({ name: 'AgentOS', version: '1.0.0' })
  private readonly transport: ReturnType<typeof transportFor>
  private readonly stop = new AbortController()
  private closing?: Promise<void>
  private handshake?: Promise<void>

  private readonly secrets: string[]
  private authFailure = false
  constructor(
    private readonly config: ExternalMcp,
    private readonly timeout = 15000,
    onChallenge?: (data: McpChallenge) => void,
  ) {
    this.secrets = privateValues(config)
    this.transport = transportFor(config, (data) => {
      this.authFailure = true
      onChallenge?.(data)
    })
  }

  redact(input: string) {
    return this.secrets.reduce((out, v) => out.split(v).join('…'), input).replace(/Bearer\s+[^\s"']+/gi, 'Bearer …')
  }

  private async run<T>(task: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal, timeout = this.timeout) {
    const pending = AbortSignal.any([this.stop.signal, AbortSignal.timeout(timeout), ...(signal ? [signal] : [])])
    pending.throwIfAborted()
    let abort: () => void
    const deadline = new Promise<never>((_, reject) => {
      abort = () => reject(new McpFailure(pending.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled'))
      pending.addEventListener('abort', abort, { once: true })
    })
    try {
      return await Promise.race([task(pending), deadline])
    } catch (error) {
      throw this.authFailure && !pending.aborted ? new McpFailure('auth') : mcpFailure(error)
    } finally {
      pending.removeEventListener('abort', abort!)
    }
  }

  connect(signal?: AbortSignal) {
    return (this.handshake ??= this.run(
      (s) => this.client.connect(this.transport, { signal: s, timeout: this.timeout }),
      signal,
    ))
  }

  async tools(signal?: AbortSignal) {
    await this.connect(signal)
    if (!this.client.getServerCapabilities()?.tools) return []
    return this.run(async (s) => {
      const tools = new Map<string, Tool>()
      const seen = new Set<string>()
      let cursor: string | undefined
      do {
        const page = await this.client.request(
          { method: 'tools/list', params: cursor ? { cursor } : {} },
          ListToolsResultSchema,
          { signal: s },
        )
        for (const tool of page.tools) tools.set(tool.name, tool)
        cursor = page.nextCursor
        if ((cursor && (seen.has(cursor) || seen.size >= 99)) || tools.size > 5000) throw new McpFailure('protocol')
        if (cursor) seen.add(cursor)
      } while (cursor)
      return Array.from(tools.values())
    }, signal)
  }

  // CLI 控制帧通过现有宿主通道转发，密钥、真实命令和认证头不落入 CLI 临时文件。
  async reply(message: unknown, signal: AbortSignal) {
    const response = await this.forward(message, signal)
    if (!('result' in response) || !response.result) return response
    // 只清洗服务返回的数据，不改请求 id 等控制字段。
    const result = JSON.parse(JSON.stringify(response.result, (_, v) => (typeof v === 'string' ? this.redact(v) : v)))
    return { ...response, result }
  }

  private async forward(message: unknown, signal: AbortSignal) {
    if (!message || typeof message !== 'object') throw new McpFailure('protocol')
    const { method, id, params } = message as { method: string; id?: number | string; params?: Record<string, unknown> }
    if (id === undefined) return {}
    const base = { jsonrpc: '2.0', id }
    try {
      await this.connect(signal)
      if (method === 'initialize')
        return {
          ...base,
          result: {
            protocolVersion: params?.protocolVersion || '2025-06-18',
            capabilities: this.client.getServerCapabilities(),
            serverInfo: this.client.getServerVersion(),
            instructions: this.client.getInstructions(),
          },
        }
      if (method === 'tools/list') {
        const tools = await this.tools(signal)
        return {
          ...base,
          result: {
            tools: this.config.alwaysLoad
              ? tools.map((t) => ({ ...t, _meta: { ...t._meta, 'anthropic/alwaysLoad': true } }))
              : tools,
          },
        }
      }
      if (
        ![
          'ping',
          'tools/call',
          'resources/list',
          'resources/read',
          'resources/templates/list',
          'prompts/list',
          'prompts/get',
          'completion/complete',
        ].includes(method)
      )
        return { ...base, error: { code: -32601, message: 'Unsupported MCP request' } }
      const result = await this.run(
        (s) => this.client.request({ method, params }, ResultSchema, { signal: s, timeout: 120000 }),
        signal,
        120000,
      )
      return { ...base, result }
    } catch (error) {
      return { ...base, error: { code: -32000, message: mcpFailure(error).message } }
    }
  }

  close() {
    if (!this.closing) {
      this.stop.abort()
      this.closing = this.client.close().catch(() => undefined)
    }
    return this.closing
  }
}
