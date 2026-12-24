import type { AgentBackendId, ClaudeAgentModelProvider, ModelProtocol, SharedModel } from './claude-chat-types'

// 没有明确选择的个人默认账号。添加候选不能改掉原先使用工具自身登录的新对话。
export const TOOL_DEFAULT = '@tool-default'
export const CLAUDE_NATIVE = '@claude-code'
export const CLAUDE_ALIASES = ['sonnet', 'opus', 'haiku']
export const MAX_SHARED_MODELS = 8

// The two endpoints of a built-in preset must stay on the same, explicitly recognized origin.
const pairedServices = [
  { messages: 'https://api.deepseek.com/anthropic', responses: 'https://api.deepseek.com' },
  { messages: 'https://openrouter.ai/api', responses: 'https://openrouter.ai/api/v1' },
] as const

export function pairedService(baseUrl: string) {
  return pairedServices.find(service => baseUrl === service.messages || baseUrl === service.responses)
}

export function validSharedModelId(id: string): boolean {
  return id.length > 0 && id.length <= 180 && !/[\s\x00-\x1f]/.test(id)
}

export function configuredProtocols(value: unknown): ModelProtocol[] {
  switch (value) {
    case 'both': return ['anthropic', 'responses']
    case 'anthropic': case 'responses': case 'chat': return [value]
    default: return []
  }
}

// 目录跨 IPC 时只允许型号、协议和图片能力。空列表不能回退到旧 Claude 档位。
export function publicModels(raw: unknown): SharedModel[] {
  if (!Array.isArray(raw)) return []
  const models = new Map<string, SharedModel>()
  for (const item of raw.slice(0, MAX_SHARED_MODELS)) {
    const id = typeof item?.id === 'string' ? item.id.trim() : ''
    if (!validSharedModelId(id) || models.has(id)) continue
    const protocols = (['anthropic', 'responses', 'chat'] as const).filter(p => Array.isArray(item.protocols) && item.protocols.includes(p))
    models.set(id, { id, protocols, supportsImages: item.supportsImages === true })
  }
  return [...models.values()]
}

export function protocolForTool(model: SharedModel, backend: AgentBackendId): ModelProtocol | undefined {
  if (backend === 'claude-code') return model.protocols.find(p => p === 'anthropic')
  if (backend === 'codex') return model.protocols.find(p => p === 'responses')
  if (backend === 'deepseek-harness') return model.protocols[0]
  return undefined
}

export function supportedTools(models: SharedModel[]) {
  return (['claude-code', 'codex', 'deepseek-harness'] as const).filter(id => models.some(m => protocolForTool(m, id)))
}

export function claudeModels(provider: ClaudeAgentModelProvider): string[] {
  if (provider.sharedModels) return provider.sharedModels.filter(m => protocolForTool(m, 'claude-code')).map(m => m.id)
  return [...new Set([provider.model, provider.defaultSonnetModel, provider.defaultOpusModel, provider.defaultHaikuModel]
    .map(s => s?.trim()).filter(Boolean))]
}

export function modelEndpoint(provider: Pick<ClaudeAgentModelProvider, 'baseUrl' | 'protocol' | 'responsesBaseUrl'>, protocol: ModelProtocol): string {
  const base = protocol === 'responses' && provider.protocol === 'both' ? provider.responsesBaseUrl : provider.baseUrl
  const url = new URL(base || '')
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) throw new Error('Invalid model service address')
  const path = url.pathname.replace(/\/+$/, '')
  const suffix = protocol === 'anthropic' ? '/messages' : protocol === 'responses' ? '/responses' : '/chat/completions'
  url.pathname = path.endsWith(suffix) ? path : path + (protocol === 'anthropic' && !path.endsWith('/v1') ? '/v1' : '') + suffix
  return url.toString()
}
