import { randomUUID } from 'node:crypto'
import type { AgentMcpServerConfig as Server } from '../src/desktop-types'
import type { AgentOSSafeStorage } from './website-binding-store'

export type McpVault = AgentOSSafeStorage & { getSelectedStorageBackend?: () => string }
export type SealedMcp = { fields?: string; oauth?: string }
const MASK = '••••••••'
const storageError = '系统钥匙串不可用，请解锁后重试。也可以改用环境变量。'

export function seal(vault: McpVault | undefined, value: unknown): string {
  try {
    if (
      vault?.isEncryptionAvailable() &&
      (process.platform !== 'linux' || vault.getSelectedStorageBackend?.() !== 'basic_text')
    ) {
      return vault.encryptString(JSON.stringify(value)).toString('base64')
    }
  } catch {
    /* 不回显系统错误或输入 */
  }
  throw new Error(storageError)
}

export function unseal<T>(vault: McpVault | undefined, encrypted: string): T {
  try {
    if (
      vault?.isEncryptionAvailable() &&
      (process.platform !== 'linux' || vault.getSelectedStorageBackend?.() !== 'basic_text')
    )
      return JSON.parse(vault.decryptString(Buffer.from(encrypted, 'base64')))
  } catch {
    /* 无法解密时保留原密文，不回退到明文 */
  }
  throw new Error(storageError)
}

type PrivateFields = Record<string, string>
function mapFields(server: Server, map: (field: string, value: string) => string): Server {
  const record = (key: 'env' | 'headers') =>
    Object.fromEntries(Object.entries(server[key]).map(([k, v]) => [k, map(key + '.' + k, v)]))
  return {
    ...server,
    env: record('env'),
    headers: record('headers'),
    args: server.args.map((arg, i) => map('arg.' + i, arg)),
    url: map('url', server.url),
  }
}

// 参数可放任意令牌，除常规标志和变量引用外均加密。URL 查询串、签名路径也不回传。
function needsProtection(key: string, value: string) {
  if (!value || /^(?:Bearer )?\$\{[a-zA-Z_][a-zA-Z0-9_]*\}$/i.test(value)) return false
  if (key === 'url') {
    try {
      const url = new URL(value.replace(/\$\{\w+\}/g, 'variable'))
      return !!(url.search || url.hash || url.username || url.password) || /\/[\w.-]{24,}(?:\/|$)/.test(url.pathname)
    } catch {
      return true
    }
  }
  if (key.startsWith('arg.')) return !/^(?:-{1,2}[a-zA-Z][\w-]*|@[\w-]+\/[\w-]+(?:@[\d.]+)?)$/.test(value)
  return true
}

export function materializeMcp(server: Server, entry: SealedMcp | undefined, vault: McpVault | undefined): Server {
  if (!entry?.fields) return server
  const privateFields = unseal<PrivateFields>(vault, entry.fields)
  return mapFields(server, (key, value) => privateFields[key] ?? value)
}

export function secureMcp(
  draft: Server,
  previous: Server | undefined,
  prior: SealedMcp | undefined,
  vault: McpVault | undefined,
): { server: Server; secrets: SealedMcp } {
  const id = previous?.id ?? randomUUID()
  const sameSource =
    previous &&
    previous.transport === draft.transport &&
    previous.command === draft.command &&
    previous.cwd === draft.cwd &&
    previous.url === draft.url &&
    (draft.transport !== 'stdio' || JSON.stringify(previous.args) === JSON.stringify(draft.args))
  const sameFields =
    sameSource &&
    !!previous.requiresLogin === !!draft.requiresLogin &&
    JSON.stringify([previous.args, previous.headers, previous.env]) ===
      JSON.stringify([draft.args, draft.headers, draft.env])
  if (sameFields)
    return {
      server: { ...draft, id, credentialVersion: previous.credentialVersion, signedIn: !!prior?.oauth },
      secrets: prior ?? {},
    }
  if (previous && !sameSource) {
    const references = (s: Server) =>
      new Set(
        [s.command, s.url, s.cwd, ...s.args, ...Object.values(s.headers), ...Object.values(s.env)].flatMap(
          (value) => value.match(/\$\{[A-Za-z_][A-Za-z0-9_]*\}/g) ?? [],
        ),
      )
    const priorRefs = references(previous)
    if ([...references(draft)].some((ref) => priorRefs.has(ref)))
      throw new Error('更换连接来源后不能沿用原环境变量。请移除引用，或将新来源作为独立连接添加。')
  }
  let stored: PrivateFields | undefined
  const privateFields: PrivateFields = {}
  const server = mapFields(draft, (key, v) => {
    if (v === MASK || (key === 'url' && v.endsWith('/' + MASK))) {
      // 占位符绑定原服务、来源和字段，修改目标绝不把原密钥转交新地址。
      if (!previous || !prior?.fields || (!sameSource && key !== 'url') || (key === 'url' && v !== previous.url))
        throw new Error('连接来源已改变，请移除隐藏值或重新输入凭据。')
      stored ??= unseal<PrivateFields>(vault, prior.fields)
      if (!Object.hasOwn(stored, key)) throw new Error('请重新输入隐藏的值。')
      privateFields[key] = stored[key]
      return v
    }
    if (!needsProtection(key, v)) return v
    privateFields[key] = v
    if (key === 'url') {
      try {
        const url = new URL(v)
        return ['https:', 'http:'].includes(url.protocol) ? url.origin + '/' + MASK : MASK
      } catch {
        return MASK
      }
    }
    return MASK
  })
  const secrets: SealedMcp = {}
  if (Object.keys(privateFields).length) secrets.fields = seal(vault, privateFields)
  return {
    server: { ...server, id, credentialVersion: secrets.fields ? randomUUID() : undefined, signedIn: false },
    secrets,
  }
}
