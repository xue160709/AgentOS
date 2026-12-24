import type {
  ClaudeAgentModelProvider, ClaudeAgentProviderTestResult, ModelProbeFailure, ModelProtocol, SharedModel,
} from '../src/claude-chat-types'
import { configuredProtocols, modelEndpoint, publicModels } from '../src/shared-models'

export type ModelConnection = {
  protocol: ModelProtocol
  endpoint: string
  apiKey: string
  authMode: ClaudeAgentModelProvider['authMode']
  model: string
  supportsImages: boolean
}

export function connectionFor(provider: ClaudeAgentModelProvider, model: SharedModel, protocol: ModelProtocol): ModelConnection {
  if (!configuredProtocols(provider.protocol).includes(protocol) || !provider.apiKey) throw new Error('模型服务配置无效，请重新验证。')
  return {
    protocol, endpoint: modelEndpoint(provider, protocol), apiKey: provider.apiKey,
    authMode: protocol === 'anthropic' ? provider.authMode : 'authToken',
    model: model.id, supportsImages: model.supportsImages,
  }
}

export function requestHeaders({protocol, authMode, apiKey}: ModelConnection): Record<string, string> {
  return {
    'content-type': 'application/json',
    ...(protocol === 'anthropic' ? { 'anthropic-version': '2023-06-01' } : {}),
    ...(authMode === 'apiKey' ? { 'x-api-key': apiKey } : { authorization: 'Bearer ' + apiKey }),
  }
}

// 只向当前账号明确选择的服务发出验证请求。绝不转发用户消息、厂商错误原文或重定向。
async function probe(connection: ModelConnection, cancelled: AbortSignal): Promise<ModelProbeFailure | undefined> {
  const { model: id, protocol, endpoint } = connection
  const signal = AbortSignal.any([cancelled, AbortSignal.timeout(18_000)])
  try {
    const body = protocol === 'responses'
      ? { model: id, input: 'ping', max_output_tokens: 16, store: false }
      : { model: id, messages: [{role: 'user', content: 'ping'}], max_tokens: 16 }
    const response = await fetch(endpoint, {
      method: 'POST', headers: requestHeaders(connection), body: JSON.stringify(body), redirect: 'error', signal,
    })
    if (!response.ok) {
      await response.body?.cancel()
      return { id, protocol, status: response.status, reason: 'http' }
    }
    const data = await response.json().catch(() => null)
    const valid = data && !data.error && (protocol === 'anthropic'
      ? data.type === 'message' && Array.isArray(data.content)
      : protocol === 'responses' ? Array.isArray(data.output) && data.status !== 'failed'
      : Boolean(data.choices?.[0]?.message))
    return valid ? undefined : { id, protocol, reason: 'invalid' }
  } catch {
    return { id, protocol, reason: signal.aborted ? 'timeout' : 'network' }
  }
}

// 已知目录仅用于更新预设。自定义地址不会被自动拼出其他探测目标。
async function discover(provider: ClaudeAgentModelProvider, candidates: SharedModel[], cancelled: AbortSignal): Promise<SharedModel[]> {
  const deepseek = provider.presetId === 'deepseek' && provider.baseUrl === 'https://api.deepseek.com/anthropic'
  const openai = provider.presetId === 'openai' && provider.baseUrl === 'https://api.openai.com/v1'
  if (!deepseek && !openai) return candidates
  try {
    const response = await fetch(deepseek ? 'https://api.deepseek.com/models' : 'https://api.openai.com/v1/models', {
      headers: { authorization: 'Bearer ' + provider.apiKey }, signal: AbortSignal.any([cancelled, AbortSignal.timeout(4000)]), redirect: 'error',
    })
    if (!response.ok) { await response.body?.cancel(); return candidates }
    const list = (await response.json()).data
    if (!Array.isArray(list)) return candidates
    const ids = list.map(x => x?.id).filter((id): id is string => typeof id === 'string' &&
      (deepseek ? /^deepseek-(?:v[\d.]+-)?(?:pro|flash)$/.test(id) : /^gpt-5(?:\.\d+)?(?:-mini|-nano)?$/.test(id)))
    if (!ids.length) return candidates
    const available = candidates.filter(m => ids.includes(m.id))
    for (const id of ids.sort((a,b) => b.localeCompare(a, 'en', {numeric: true}))) {
      if (available.length >= 3) break
      if (!available.some(m => m.id === id)) available.push({id, protocols: [], supportsImages: openai || id === 'deepseek-flash'})
    }
    return available
  } catch {
    return candidates
  }
}

export async function verifyModelConnection(
  provider: ClaudeAgentModelProvider, useCatalog: boolean, cancelled = new AbortController().signal,
): Promise<ClaudeAgentProviderTestResult> {
  const protocols = configuredProtocols(provider.protocol)
  const candidates = publicModels(provider.sharedModels)
  if (!provider.apiKey || !protocols.length || !candidates.length) return { ok: false, message: '请填写密钥、服务地址和模型。' }
  try {
    for (const protocol of protocols) modelEndpoint(provider, protocol)
  } catch {
    return {ok:false, message:'请使用 HTTPS 服务地址或本机回环地址，不要包含密钥、查询参数或片段。'}
  }
  const stopped = { ok: false, message: '已取消验证。' }
  if (cancelled.aborted) return stopped
  const offered = useCatalog ? await discover(provider, candidates, cancelled) : candidates
  const checks = offered.flatMap(model => protocols.map(protocol => connectionFor(provider, model, protocol)))
  const failures: ModelProbeFailure[] = []
  // 有限并发，逐个型号记录成功协议，防止同一账号的局部错误导致全部不可用。
  let index = 0
  await Promise.all(Array.from({ length: Math.min(checks.length, 3) }, async () => {
    while (!cancelled.aborted && index < checks.length) {
      const failure = await probe(checks[index++], cancelled)
      if (failure) failures.push(failure)
    }
  }))
  if (cancelled.aborted) return stopped
  const models = offered.map(m => ({...m,
    protocols: protocols.filter(p => !failures.some(f => f.id === m.id && f.protocol === p)),
  })).filter(m => m.protocols.length)
  return { ok: models.length > 0, message: models.length ? '连接成功' : '未验证通过，请检查密钥、地址和模型。', models, failures }
}
