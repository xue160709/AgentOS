import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { auth, type OAuthClientProvider, type OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { McpFailure, mcpEndpoint } from './mcp-client'

export type McpGrant = {
  client: OAuthClientInformationMixed
  tokens: OAuthTokens
  expiresAt?: number
  redirect: string
  discovery?: OAuthDiscoveryState
}
export type OpenLogin = (url: string) => Promise<void>

// 只在用户发起登录时开一次回环监听。刷新没有交互权限，绝不后台打开浏览器。
async function callback(state: string, signal: AbortSignal) {
  let finish: (result: string) => void
  const code = new Promise<string>((resolve) => {
    finish = resolve
  })
  let redirect = ''
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.setHeader('Referrer-Policy', 'no-referrer')
    let url: URL
    try {
      url = new URL(req.url ?? '/', redirect)
    } catch {
      res.writeHead(400).end()
      return
    }
    if (
      req.method !== 'GET' ||
      req.headers.host !== new URL(redirect).host ||
      url.origin + url.pathname !== redirect ||
      url.searchParams.get('state') !== state
    ) {
      res.writeHead(400).end('链接无效，请返回 AgentOS 重新登录。')
      return
    }
    const value = url.searchParams.has('error') ? '' : (url.searchParams.get('code') ?? '')
    res.end(value ? '已收到授权，请回到 AgentOS 查看连接结果。' : '授权已取消，可以关闭此页面。')
    finish(value)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') {
    server.close()
    throw new McpFailure('auth')
  }
  redirect = 'http://127.0.0.1:' + address.port + '/mcp/oauth/callback'
  const cancel = () => finish('')
  signal.addEventListener('abort', cancel, { once: true })
  return {
    code,
    redirect,
    close: () => {
      signal.removeEventListener('abort', cancel)
      server.close()
      server.closeAllConnections()
    },
  }
}

export async function mcpAuthorize(
  endpoint: string,
  signal: AbortSignal,
  options: { open?: OpenLogin; grant?: McpGrant; resourceMetadataUrl?: URL; scope?: string },
): Promise<McpGrant> {
  const serverUrl = mcpEndpoint(endpoint)
  const state = randomBytes(32).toString('hex')
  const abort = AbortSignal.any([signal, AbortSignal.timeout(options.open ? 180000 : 15000)])
  abort.throwIfAborted()
  const listener = options.open ? await callback(state, abort) : undefined
  let verifier = ''
  let discovery = options.grant?.discovery
  let client = options.grant?.client
  let tokens = options.grant?.tokens
  let received = false
  const redirect = listener?.redirect ?? options.grant?.redirect
  // 外部服务声明的认证端点不能引导浏览器到 file: 或本机服务。
  const checked = (url: string) => {
    const target = mcpEndpoint(url)
    if (
      target.origin !== serverUrl.origin &&
      (target.protocol !== 'https:' || /^(?:localhost|127\.|\[::1\])/.test(target.hostname))
    )
      throw new McpFailure('auth')
    return target
  }
  try {
    if (!redirect || (!listener && !tokens?.refresh_token)) throw new McpFailure('auth')
    const provider: OAuthClientProvider = {
      redirectUrl: redirect,
      clientMetadata: {
        client_name: 'AgentOS',
        redirect_uris: [redirect],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
      state: () => state,
      clientInformation: () => client,
      saveClientInformation: (value) => {
        client = value
      },
      tokens: () => tokens,
      saveTokens: (value) => {
        tokens = value
        received = true
      },
      saveCodeVerifier: (value) => {
        verifier = value
      },
      codeVerifier: () => verifier,
      discoveryState: () => discovery,
      saveDiscoveryState: (value) => {
        discovery = value
      },
      invalidateCredentials: (scope) => {
        if (scope === 'all' || scope === 'client') client = undefined
        if (scope === 'all' || scope === 'tokens') tokens = undefined
        if (scope === 'all' || scope === 'discovery') discovery = undefined
        if (scope === 'all' || scope === 'verifier') verifier = ''
      },
      redirectToAuthorization: async (url) => {
        abort.throwIfAborted()
        if (
          !options.open ||
          url.searchParams.get('state') !== state ||
          url.searchParams.get('code_challenge_method') !== 'S256'
        )
          throw new McpFailure('auth')
        await options.open(checked(url.href).href)
      },
    }
    const run = (authorizationCode?: string) =>
      auth(provider, {
        serverUrl,
        authorizationCode,
        resourceMetadataUrl: options.resourceMetadataUrl,
        scope: options.scope,
        fetchFn: (url, init) => fetch(checked(String(url)), { ...init, signal: abort, redirect: 'error' }),
      })
    abort.throwIfAborted()
    if ((await run()) === 'REDIRECT') {
      const authorizationCode = await listener?.code
      abort.throwIfAborted()
      if (!authorizationCode) throw new McpFailure('cancelled')
      await run(authorizationCode)
    }
    abort.throwIfAborted()
    if (!received || !client || !tokens?.access_token || tokens.token_type.toLowerCase() !== 'bearer')
      throw new McpFailure('auth')
    return {
      client,
      tokens,
      redirect,
      discovery,
      expiresAt: tokens.expires_in !== undefined ? Date.now() + tokens.expires_in * 1000 : undefined,
    }
  } catch (error) {
    if (abort.aborted) throw new McpFailure(signal.aborted ? 'cancelled' : 'timeout')
    if (error instanceof McpFailure) throw error
    throw new McpFailure('auth', '未能完成浏览器登录。请检查服务是否支持自动注册，或使用服务提供的访问令牌。')
  } finally {
    listener?.close()
  }
}
