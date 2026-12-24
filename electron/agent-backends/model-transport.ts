import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ChatModelPick, ClaudeAgentResolvedConfig, CliAgentBackendConfig } from '../../src/claude-chat-types'
import { requestHeaders, type ModelConnection } from '../model-connection'
import { modelEndpoint } from '../../src/shared-models'
import { resolveConfiguredCliBinary } from './cli-shared'
import type { AgentBackendStatusContext, AgentBackendStatusPatch } from './types'

export type ResolveCliModel = (pick: ChatModelPick) => ModelConnection | undefined
export type CliModelLaunch = { args: string[]; env: NodeJS.ProcessEnv; provider: string }

// 工具和它能启动的 shell 只持有一次性本地令牌。真实密钥不进入环境、命令行、工作目录或 SDK 会话。
// 仅透传当前模型的协议，不开放通用代理，不允许子进程更改上游地址、转发认证头或跟随重定向。
export async function openModelRelay(connection: ModelConnection, allowedModels = [connection.model]) {
  const token = 'sk-' + randomBytes(32).toString('hex')
  const { protocol, endpoint } = connection
  const route = protocol === 'anthropic' ? '/v1/messages' : protocol === 'responses' ? '/responses' : '/chat/completions'
  const lifetime = new AbortController()
  const serve = async (req: IncomingMessage, res: ServerResponse) => {
    const pathname = req.url?.split('?')[0]
    const counting = protocol === 'anthropic' && pathname === route + '/count_tokens'
    const authenticated = req.headers.authorization === 'Bearer ' + token || req.headers['x-api-key'] === token
    if (!authenticated || req.headers.origin || req.method !== 'POST' || (!counting && pathname !== route)) {
      res.writeHead(403).end()
      return
    }
    const abort = new AbortController()
    const stop = () => abort.abort()
    lifetime.signal.addEventListener('abort', stop, {once:true})
    res.once('close', stop)
    try {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 64 * 1024 * 1024) { res.writeHead(413).end(); return }
        chunks.push(chunk)
      }
      const body = Buffer.concat(chunks)
      if (!allowedModels.includes(JSON.parse(body.toString('utf8')).model)) {
        res.writeHead(400).end('Model is not enabled for this account')
        return
      }
      const headers = requestHeaders(connection)
      if (protocol === 'anthropic' && typeof req.headers['anthropic-beta'] === 'string') {
        headers['anthropic-beta'] = req.headers['anthropic-beta']
      }
      const response = await fetch(counting ? endpoint + '/count_tokens' : endpoint, {
        method: 'POST', headers, redirect: 'error', body, signal: abort.signal,
      })
      if (!response.ok || !response.body) {
        await response.body?.cancel()
        const status = response.status || 502
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify({type:'error', error:{type:'api_error', message:'Model service returned HTTP ' + status}}))
        return
      }
      res.writeHead(response.status, { 'content-type': response.headers.get('content-type') ?? 'application/json' })
      await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), res)
    } finally {
      lifetime.signal.removeEventListener('abort', stop)
    }
  }
  const server = createServer((req,res) => {
    void serve(req,res).catch(() => {
      if (!res.headersSent) res.writeHead(502).end('Model connection failed')
      else res.destroy()
    })
  })
  await new Promise<void>((resolve,reject) => {
    server.once('error',reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') { server.close(); throw new Error('本地模型连接无法启动。') }
  return {
    baseUrl: 'http://127.0.0.1:' + address.port, token,
    close() {
      lifetime.abort()
      server.close()
      server.closeAllConnections()
    },
  }
}

// 个人账号没有借用 CLI 的原生登录。展开状态面板也不应触发原生账号的握手或复用其缓存。
export function personalCliStatus(
  tool: 'codex' | 'deepseek-harness', config: CliAgentBackendConfig,
  context: AgentBackendStatusContext, resolve?: ResolveCliModel,
): AgentBackendStatusPatch | undefined {
  const pick = context.modelPick
  if (!pick || pick.providerId === tool) return
  const binary = resolveConfiguredCliBinary(tool, config)
  const status = { configSource: 'settings' as const, route: 'cli' as const, configuredModel: pick.anthropicModel }
  if (!config.enabled) return {...status, health: 'unconfigured', lastError: '工具已停用。'}
  if (!binary.ok) return {...status, health: 'error', lastError: binary.reason}
  try {
    const current = resolve?.(pick)
    if (current && current.model === pick.anthropicModel && pick.backendId === tool) {
      return {
        ...status, health: context.sessionId ? 'ready' : 'idle', authentication: 'api-key',
        endpointHost: new URL(current.endpoint).host,
      }
    }
  } catch {
    // 账号可能已经被删除或无法解密。
  }
  return {...status, health: 'unconfigured', authentication:'missing', lastError:'个人模型不可用，请重新选择。'}
}

export async function withCliModel<T>(
  tool: 'codex' | 'deepseek-harness', pick: ChatModelPick | undefined, resolve: ResolveCliModel | undefined,
  run: (launch?: CliModelLaunch) => Promise<T>,
): Promise<T> {
  if (!pick || pick.providerId === tool) return run()
  const connection = resolve?.(pick)
  if (!connection || pick.backendId !== tool || connection.model !== pick.anthropicModel ||
      (tool === 'codex' && connection.protocol !== 'responses')) throw new Error('个人模型不可用，请重新选择。')
  const relay = await openModelRelay(connection)
  let folder: string | undefined
  try {
    const provider = 'agentos-personal'
    const keyName = 'AGENTOS_MODEL_' + randomBytes(10).toString('hex').toUpperCase()
    const env = { ...process.env, [keyName]: relay.token }
    if (tool === 'codex') {
      const config = '{name="AgentOS",base_url="' + relay.baseUrl + '",env_key="' + keyName + '",wire_api="responses",requires_openai_auth=false}'
      return await run({ provider, env, args: ['app-server', '-c', 'model_providers.' + provider + '=' + config,
        '-c', 'model_provider="' + provider + '"'] })
    }
    folder = mkdtempSync(path.join(tmpdir(), 'agentos-dsh-'))
    const patch = path.join(folder, 'model.yml')
    const api = {anthropic:'anthropic-messages', responses:'openai-responses', chat:'openai-completions'}[connection.protocol]
    const route = {
      api, apiKeyEnv: keyName, baseURL: relay.baseUrl,
      models: [{ id: connection.model, name: connection.model, input: connection.supportsImages ? ['text','image'] : ['text'] }],
    }
    writeFileSync(patch, JSON.stringify([{id:'llm-pi-ai',config:{providers:{[provider]:route}}}]), {mode:0o600})
    return await run({ provider, env, args: ['--profile','sdk','--patch',patch] })
  } finally {
    relay.close()
    if (folder) rmSync(folder,{recursive:true,force:true})
  }
}

export async function withClaudeModel<T>(config: ClaudeAgentResolvedConfig, run: (scoped: ClaudeAgentResolvedConfig) => Promise<T>) {
  if (!config.shared) return run(config)
  const relay = await openModelRelay({
    protocol:'anthropic', endpoint:modelEndpoint({baseUrl:config.baseUrl}, 'anthropic'),
    authMode: config.authToken ? 'authToken' : 'apiKey', apiKey:config.apiKey || config.authToken,
    model:config.model, supportsImages:config.supportsImages,
  }, [config.model,config.defaultHaikuModel,config.defaultOpusModel,config.defaultSonnetModel].filter(Boolean))
  try {
    return await run({...config, apiKey: relay.token, authToken:'', baseUrl:relay.baseUrl})
  } finally {
    relay.close()
  }
}
