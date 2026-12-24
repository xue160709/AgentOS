import { isDeepStrictEqual } from 'node:util'
import { exampleItems } from './mcp-example'
import type {
  AgentMcpServerConfig as Server,
  AgentMcpServerProbeResult,
  McpAction,
  McpActionResult,
} from '../src/desktop-types'
import { canRememberMcpTool, needsMcpRepair, presetFor, validMcpName, validMcpUrl } from '../src/mcp-connections'
import { AgentModeSettingsStore } from './agent-mode-settings-store'
import { probeMcpServer, mcpConnectionFor } from './claude-agent-runner/mcp-probe'
import { mcpFailure, McpFailure, type McpChallenge } from './mcp-client'
import { mcpAuthorize, type OpenLogin, type McpGrant } from './mcp-oauth'

export function validMcpPayload(
  payload: unknown,
  previous?: Server[],
): payload is { mcpServers: Server[]; revision: string } {
  if (!payload || typeof payload !== 'object') return false
  const { mcpServers, revision } = payload as { mcpServers: Server[]; revision: string }
  const names = new Set<string>()
  const fields = (v: unknown) =>
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.entries(v).every(
      ([k, x]) =>
        typeof x === 'string' &&
        !!k.trim() &&
        !['__proto__', 'prototype', 'constructor'].includes(k) &&
        !/[\r\n\0]/.test(k + x),
    )
  return (
    typeof revision === 'string' &&
    Array.isArray(mcpServers) &&
    mcpServers.length <= 500 &&
    mcpServers.every((s) => {
      if (!s || typeof s.name !== 'string' || names.has(s.name)) return false
      names.add(s.name)
      // 除了原封不动保留已停用的旧记录外，任何新增或变更仍须通过全部检查。
      if (
        s.id &&
        !s.enabled &&
        previous?.some((old) => old.id === s.id && needsMcpRepair(old) && isDeepStrictEqual(s, old))
      )
        return true
      if (!validMcpName(s.name)) return false
      if (
        s.projectPaths !== undefined &&
        (!Array.isArray(s.projectPaths) || !s.projectPaths.every((p) => typeof p === 'string' && p.trim()))
      )
        return false
      return (
        typeof s.enabled === 'boolean' &&
        ['stdio', 'http', 'sse'].includes(s.transport) &&
        typeof s.url === 'string' &&
        typeof s.command === 'string' &&
        typeof s.cwd === 'string' &&
        Array.isArray(s.args) &&
        s.args.every((a) => typeof a === 'string' && !a.includes('\0')) &&
        fields(s.env) &&
        fields(s.headers) &&
        (s.transport === 'stdio' ? !!s.command.trim() && !s.command.includes('\0') : validMcpUrl(s.url))
      )
    })
  )
}

/** 操作只按主进程已保存的服务身份执行。相同服务上的新操作取消旧操作，注销或改址后旧令牌不得写回。 */
export class McpService {
  private readonly pending = new Map<string, AbortController>()
  private readonly challenges = new Map<string, McpChallenge>()
  private readonly refreshing = new Map<string, Promise<McpGrant>>()
  constructor(
    private readonly store: AgentModeSettingsStore,
    private readonly open: OpenLogin,
  ) {}

  async save(payload: unknown) {
    if (!validMcpPayload(payload)) {
      const current = await this.store.getGlobalMcpSettings()
      if (!current.ok || !validMcpPayload(payload, current.settings.mcpServers))
        return { ok: false as const, message: '请检查连接的名称、地址和配置格式。' }
    }
    return this.store.saveGlobalMcpSettings(payload)
  }

  cancel(id: string) {
    this.pending.get(id)?.abort()
  }
  close() {
    for (const c of this.pending.values()) c.abort()
    this.challenges.clear()
  }

  private start(ref: Server) {
    if (!ref?.id || typeof ref.id !== 'string') throw new McpFailure('protocol')
    this.cancel(ref.id)
    const c = new AbortController()
    this.pending.set(ref.id, c)
    return c
  }
  private finish(ref: Server, c?: AbortController) {
    if (c && this.pending.get(ref.id!) === c) this.pending.delete(ref.id!)
  }

  private async withAuth(server: Server, forceRefresh = false): Promise<Server> {
    if (server.requiresLogin && !server.signedIn) throw new McpFailure('auth')
    if (!server.signedIn) return server
    let grant = this.store.getMcpGrant<McpGrant>(server)
    if (!grant) throw new McpFailure('auth')
    if (forceRefresh || (grant.expiresAt !== undefined && grant.expiresAt <= Date.now() + 30000)) {
      const key = server.configSignature!
      let pending = this.refreshing.get(key)
      if (!pending) {
        pending = mcpAuthorize(server.url, AbortSignal.timeout(15000), { grant })
          .then((updated) => {
            this.store.setMcpGrant(server, updated, true)
            return updated
          })
          .finally(() => this.refreshing.delete(key))
        this.refreshing.set(key, pending)
      }
      grant = await pending
    }
    return { ...server, headers: { ...server.headers, Authorization: 'Bearer ' + grant.tokens.access_token } }
  }

  async resolve(root: string) {
    const settings = await this.store.resolveForRuntime(root)
    settings.mcpServers = await Promise.all(
      settings.mcpServers.map(async (server) => {
        if (!server.enabled || (!server.signedIn && !server.requiresLogin)) return server
        try {
          return await this.withAuth(server)
        } catch {
          return { ...server, enabled: false, authFailed: true }
        }
      }),
    )
    return settings
  }

  async test(ref: Server): Promise<AgentMcpServerProbeResult> {
    let c: AbortController | undefined
    try {
      c = this.start(ref)
      const server = this.store.getMcpConnection(ref)
      if (!server.enabled) throw new McpFailure('cancelled')
      let result: AgentMcpServerProbeResult
      try {
        const request = async (refresh = false) => {
          const target = await this.withAuth(server, refresh)
          return probeMcpServer(target, {
            signal: c!.signal,
            onChallenge: (challenge) => {
              if (!c?.signal.aborted) this.challenges.set(server.configSignature!, challenge)
            },
          })
        }
        result = await request()
        if (result.snapshot?.status === 'needs-auth' && server.signedIn && !c.signal.aborted)
          result = await request(true)
      } catch (error) {
        const failure = mcpFailure(error)
        result = {
          ok: false,
          message: failure.message,
          snapshot: {
            serverName: server.name,
            checkedAt: new Date().toISOString(),
            configSignature: server.configSignature!,
            status: failure.issue === 'auth' ? 'needs-auth' : 'failed',
            error: failure.message,
            issue: failure.issue,
            tools: [],
          },
        }
      }
      c.signal.throwIfAborted()
      if (result.snapshot) {
        const saved = await this.store.saveGlobalMcpProbeSnapshot(result.snapshot)
        if (!saved.ok || saved.settings.mcpServerProbeCache[server.name]?.checkedAt !== result.snapshot.checkedAt)
          throw new McpFailure('cancelled')
      }
      return result
    } catch (error) {
      return { ok: false, message: mcpFailure(error).message }
    } finally {
      this.finish(ref, c)
    }
  }

  async action(action: McpAction, ref: Server, root: string): Promise<McpActionResult> {
    let c: AbortController | undefined
    try {
      c = this.start(ref)
      const server = this.store.getMcpConnection(ref)
      if (action === 'logout') {
        this.store.setMcpGrant(server, undefined)
        return { ok: true }
      }
      if (!server.enabled) throw new McpFailure('cancelled')
      if (action === 'login' && server.transport !== 'stdio') {
        if (Object.keys(server.headers).some((k) => k.toLowerCase() === 'authorization'))
          throw new McpFailure('auth', '请先移除手动填写的 Authorization，再使用浏览器登录。')
        let challenge = this.challenges.get(server.configSignature!)
        if (!challenge) {
          // 推荐卡片可以直接登录。先只协商连接，读取服务在 401/403 中指定的授权元数据与范围。
          const discovery = mcpConnectionFor(server, {
            onChallenge: (value) => {
              challenge = value
            },
          })
          try {
            await discovery.connect(c.signal)
          } catch (error) {
            if (mcpFailure(error).issue !== 'auth') throw error
          } finally {
            await discovery.close()
          }
        }
        c.signal.throwIfAborted()
        const grant = await mcpAuthorize(server.url, c.signal, { open: this.open, ...challenge })
        c.signal.throwIfAborted()
        this.store.setMcpGrant(server, grant)
        this.challenges.delete(server.configSignature!)
        return { ok: true }
      }
      if (action !== 'example' || !root) throw new McpFailure('protocol')
      const preset = presetFor(server)
      const demo = preset?.demo
      const settings = await this.store.resolve(root)
      if (
        !demo ||
        !canRememberMcpTool(server, demo.name) ||
        !settings.mcpServers.some(
          (s) => s.id === server.id && s.enabled && s.configSignature === server.configSignature,
        ) ||
        settings.mcpToolPolicies['mcp__' + server.name + '__' + demo.name] === 'deny'
      )
        return { ok: false, message: '此项目未允许该工具，请检查项目权限。' }
      c.signal.throwIfAborted()
      const connection = mcpConnectionFor(server)
      try {
        await connection.connect(c.signal)
        const current = await this.store.resolve(root)
        if (
          !current.mcpServers.some(
            (s) => s.enabled && s.id === server.id && s.configSignature === server.configSignature,
          ) ||
          current.mcpToolPolicies['mcp__' + server.name + '__' + demo.name] === 'deny'
        )
          throw new McpFailure('cancelled')
        const result = await connection.client.callTool({ name: demo.name, arguments: demo.input }, undefined, {
          signal: c.signal,
          timeout: 20000,
        })
        c.signal.throwIfAborted()
        if (result.isError || !Array.isArray(result.content)) throw new McpFailure('protocol')
        const output = result.content
          .filter((item) => item.type === 'text')
          .map((item) => item.text)
          .join('\n')
          .trim()
        if (!output) throw new McpFailure('protocol')
        return { ok: true, output: exampleItems(preset.key, output) }
      } finally {
        await connection.close()
      }
    } catch (error) {
      const failure = mcpFailure(error)
      return { ok: false, message: failure.message, issue: failure.issue }
    } finally {
      this.finish(ref, c)
    }
  }
}
