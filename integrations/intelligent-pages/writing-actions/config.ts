import { isIP } from 'node:net'

export type WechatAccount = { id: string; name: string } & (
  | { appId: string; appSecret: string; thumbMediaId?: string }
  | { serviceUrl: string; token: string }
)
export type Website = { repository: string; branch: string; token: string }
export type PublishingConfig = { accounts: WechatAccount[]; website?: Website; error?: string }

export const SETTING = 'AGENTOS_WRITING_PUBLISHING_JSON'
export class ActionError extends Error {}
export const controls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/
export const protectedName = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '').includes('newagentos') ||
  /(?:^|[\\/])newage~\d+(?:$|[\\/])/i.test(value)
export const record = (input: unknown): input is Record<string, unknown> =>
  !!input && typeof input === 'object' && !Array.isArray(input)

function field(raw: unknown, allowed: RegExp, length = 256) {
  if (typeof raw !== 'string' || !raw || raw.length > length || !allowed.test(raw) || controls.test(raw)) throw Error()
  return raw
}
function secret(value: unknown) {
  return field(value, /^[\x21-\x7e]+$/, 4096)
}
function service(raw: unknown) {
  const url = new URL(field(raw, /^https:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:\/[a-zA-Z0-9_/-]*)?$/, 512))
  if (url.username || url.password || !url.hostname.includes('.') || isIP(url.hostname) ||
      /(?:^|\.)(?:localhost|local|internal)\.?$/i.test(url.hostname) || protectedName(url.href)) throw Error()
  url.pathname = url.pathname.replace(/\/+$/, '')
  if (!url.pathname.endsWith('/api/wechat/draft')) url.pathname = url.pathname.replace(/\/+$/, '') + '/api/wechat/draft'
  return url.href
}
function parseAccount(value: unknown): WechatAccount {
  if (!record(value)) throw Error()
  const id = field(value.id, /^[\w-]+$/, 64)
  const name = field(value.name, /^[^\r\n]+$/, 80).trim()
  if (!name || protectedName(name) || protectedName(id)) throw Error()
  if ('serviceUrl' in value) {
    if ('appId' in value || 'appSecret' in value) throw Error()
    return { id, name, serviceUrl: service(value.serviceUrl), token: secret(value.token) }
  }
  const appId = field(value.appId, /^[a-zA-Z0-9_-]+$/, 128)
  const thumbMediaId = value.thumbMediaId === undefined ? undefined : field(value.thumbMediaId, /^[a-zA-Z0-9_-]+$/)
  return { id, name, appId, appSecret: secret(value.appSecret), thumbMediaId }
}

function parseWebsite(value: unknown): Website {
  if (!record(value)) throw Error()
  const repository = field(value.repository, /^[\w-]+\/[a-zA-Z0-9_][\w.-]*$/, 150)
  const branch = field(value.branch, /^[a-zA-Z0-9_][\w.-]*(?:\/[a-zA-Z0-9_][\w.-]*)*$/, 120)
  if ([repository, branch].some(item => protectedName(item) || item.includes('..') || item.endsWith('.') || item.endsWith('.lock'))) throw Error()
  return { repository, branch, token: secret(value.token) }
}

/** Called once, before launching any CLI, app server, compiler or other child. */
export function takePublishingConfig(env: NodeJS.ProcessEnv = process.env): PublishingConfig {
  const json = env[SETTING]
  delete env[SETTING]
  if (!json) return { accounts: [] }
  try {
    if (json.length > 64 * 1024) throw Error()
    const raw = JSON.parse(json)
    if (!record(raw) || (raw.accounts !== undefined && !Array.isArray(raw.accounts))) throw Error()
    const accounts: WechatAccount[] = (raw.accounts ?? []).map(parseAccount)
    if (accounts.length > 16 || new Set(accounts.map(item => item.id)).size !== accounts.length) throw Error()
    const website = raw.website === undefined ? undefined : parseWebsite(raw.website)
    return { accounts, website }
  } catch {
    // Never pass parsing errors, credentials or endpoints that failed validation to app code.
    return { accounts: [], error: '发布配置无效，请核对 ' + SETTING + ' 的账号、服务域名、仓库和分支后重启。' }
  }
}
