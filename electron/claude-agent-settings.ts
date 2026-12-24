/**
 * Claude Agent 凭据与模型映射的持久化及解析（userData JSON）。
 * Persist and resolve Claude Agent credentials/model maps from userData JSON.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { AgentOSSafeStorage } from './website-binding-store'
import { CLAUDE_ALIASES, CLAUDE_NATIVE, TOOL_DEFAULT, MAX_SHARED_MODELS, claudeModels, configuredProtocols, protocolForTool, publicModels } from '../src/shared-models'
import { connectionFor, verifyModelConnection, type ModelConnection } from './model-connection'
import type {
  ActiveChatPickPayload,
  ChatModelPick,
  ClaudeAgentConfigSource,
  ClaudeAgentEnvSnapshot,
  ClaudeAgentModelProvider,
  ClaudeAgentProviderAuthMode,
  ClaudeAgentProviderTestResult,
  ClaudeAgentResolvedConfig,
  ClaudeAgentSettings,
  ClaudeAgentSettingsSnapshot,
} from '../src/claude-chat-types'
import { safeConsoleInfo } from './safe-console'
import providerPresetCatalog from '../src/model-provider-presets.json'

const SETTINGS_FILE_NAME = 'claude-agent-settings.json'
const DEFAULT_PROVIDER_ID = 'default-provider'

/** `claude-agent-settings.json` 读写与 env/settings 融合解析 / Settings store merging env vs UI sources */
export class ClaudeAgentSettingsStore {
  private readonly settingsFilePath: string
  private readonly allowEnvConfigSource: boolean

  private readonly vault?: AgentOSSafeStorage & { getSelectedStorageBackend?(): string }

  constructor(userDataPath: string, options?: { allowEnvConfigSource?: boolean; safeStorage?: AgentOSSafeStorage }) {
    this.vault = options?.safeStorage
    this.settingsFilePath = path.join(userDataPath, SETTINGS_FILE_NAME)
    this.allowEnvConfigSource = options?.allowEnvConfigSource ?? true
    safeConsoleInfo('[ClaudeAgentSettingsStore] using settings file', this.settingsFilePath)
  }

  getSnapshot(): ClaudeAgentSettingsSnapshot {
    const settings = this.read()
    return {
      settings: {
        ...settings,
        providers: settings.providers.map((provider) => ({
          ...provider,
          hasStoredCredential: Boolean(provider.apiKey || provider.authToken),
          apiKey: '',
          authToken: '',
        })),
      },
      env: this.getEnvSnapshot(),
    }
  }

  read(): ClaudeAgentSettings {
    if (!existsSync(this.settingsFilePath)) return createDefaultSettings()

    try {
      const raw: unknown = JSON.parse(readFileSync(this.settingsFilePath, 'utf8'))
      if (!isRecord(raw)) throw new Error()
      if (Array.isArray(raw.providers)) {
        for (const item of raw.providers) {
          if (!isRecord(item)) throw new Error()
          if (!('credentialCiphertext' in item)) continue
          if (typeof item.credentialCiphertext !== 'string') throw new Error()
          const decoded = JSON.parse(this.secureStorage().decryptString(Buffer.from(item.credentialCiphertext, 'base64')))
          if (decoded.binding !== credentialBinding(item) || !normalizeString(decoded.key)) throw new Error()
          item.apiKey = decoded.key
        }
      }
      return normalizeSettings(raw, this.allowEnvConfigSource)
    } catch {
      // 绝不能把锁定、损坏或不可解密的文件当成空配置覆盖。
      throw new Error('无法读取模型设置，请检查系统钥匙串和配置文件后重试。')
    }
  }

  private secureStorage() {
    if (!this.vault?.isEncryptionAvailable() ||
        (process.platform === 'linux' && this.vault.getSelectedStorageBackend?.() === 'basic_text')) {
      throw new Error('系统安全存储不可用，请解锁后重试。')
    }
    return this.vault
  }

  save(settings: unknown): ClaudeAgentSettingsSnapshot {
    // 不按列表位置继承密钥。仅允许同一条记录在同一鉴权方式和地址下复用。
    const previous = this.read().providers
    if (!isRecord(settings) || !Array.isArray(settings.providers)) throw new Error('无效的模型设置。')
    {
      const ids = new Set<string>()
      const providers = settings.providers.map((raw) => {
        const id = isRecord(raw) ? normalizeString(raw.id) : ''
        if (!id || id === CLAUDE_NATIVE || id === TOOL_DEFAULT ||
            (isRecord(raw) && raw.sharedModels !== undefined && ['codex','deepseek-harness','antigravity'].includes(id))) {
          throw new Error('无效的账号标识。')
        }
        if (id && ids.has(id)) throw new Error('模型厂商标识重复，请重新加载设置。')
        ids.add(id)
        return restoreStoredCredential(raw, previous)
      })
      settings = { ...settings, providers }
    }
    const normalized = normalizeSettings(settings, this.allowEnvConfigSource)
    mkdirSync(path.dirname(this.settingsFilePath), { recursive: true })
    const providers = normalized.providers.map(({apiKey, authToken: _token, ...provider}) => {
      if (!apiKey) return provider
      // 密文绑定账号、认证方式和所有服务地址。任何一个改变都不能把旧密钥带过去。
      const secret = JSON.stringify({binding: credentialBinding(provider), key: apiKey})
      return {...provider, credentialCiphertext: this.secureStorage().encryptString(secret).toString('base64')}
    })
    const temp = this.settingsFilePath + '.' + randomUUID() + '.tmp'
    try {
      writeFileSync(temp, JSON.stringify({...normalized, providers}, null, 2) + '\n', {mode: 0o600, flag: 'wx'})
      renameSync(temp, this.settingsFilePath)
    } finally {
      rmSync(temp, {force:true})
    }
    safeConsoleInfo('[ClaudeAgentSettingsStore] saved settings', summarizeSettingsForLog(normalized))
    return this.getSnapshot()
  }

  private readonly checks = new Map<string, AbortController>()

  cancelProviderTest(id: string) {
    this.checks.get(id)?.abort()
  }

  async testProvider(provider: unknown, requestId?: string): Promise<ClaudeAgentProviderTestResult> {
    let normalized: ClaudeAgentModelProvider | undefined
    try {
      normalized = normalizeProvider(restoreStoredCredential(provider, this.read().providers), 'test-provider')
    } catch {
      return { ok: false, message: '服务地址或鉴权方式已改变，请重新输入密钥。' }
    }
    if (!normalized) {
      return { ok: false, message: '配置格式无效。' }
    }

    if (normalized.protocol) {
      if (requestId !== undefined && (typeof requestId !== 'string' || !requestId || requestId.length > 80 || this.checks.has(requestId))) {
        return { ok: false, message: '无效的验证请求。' }
      }
      const controller = new AbortController()
      if (requestId) this.checks.set(requestId, controller)
      try {
        return await verifyModelConnection(normalized, isRecord(provider) && provider.discoverModels === true, controller.signal)
      } finally {
        if (requestId) this.checks.delete(requestId)
      }
    }
    const apiKey = normalizeString(normalized.apiKey)
    const baseUrl = normalizeString(normalized.baseUrl)
    const model = selectProviderTestModel(normalized)
    if (!apiKey) return { ok: false, message: '请先填写 API Key。' }
    if (!baseUrl) return { ok: false, message: '请先填写 Base URL。' }
    if (!model) return { ok: false, message: '请至少填写一个可测试的模型。' }

    let endpoint: string
    try {
      endpoint = buildAnthropicMessagesEndpoint(baseUrl)
    } catch {
      return { ok: false, message: 'Base URL 不是有效的 HTTP(S) 地址。' }
    }

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 20_000)
    const headers: Record<string, string> = {
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    }
    if (normalized.authMode === 'authToken') {
      headers.authorization = `Bearer ${apiKey}`
    } else {
      headers['x-api-key'] = apiKey
    }

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers,
        body: JSON.stringify({
          model,
          max_tokens: 8,
          messages: [{ role: 'user', content: 'ping' }],
        }),
        signal: controller.signal,
      })
      if (response.ok) {
        return { ok: true, status: response.status, message: `连接成功，已验证 ${model}。` }
      }
      // 上游响应和网络异常可能包含请求头，禁止转发原文。
      return { ok: false, status: response.status, message: `连接失败（${response.status}），请检查地址、凭据和模型。` }
    } catch {
      return { ok: false, message: controller.signal.aborted ? '连接超时，请重试。' : '无法连接，请检查服务地址和网络。' }
    } finally {
      clearTimeout(timeout)
    }
  }

  /** 仅切换当前提供商与可选模型 ID（聊天下拉）/ Switch active provider and optional concrete model id from chat picker */
  setActiveChatPick(payload: ActiveChatPickPayload): ClaudeAgentSettingsSnapshot {
    const settings = this.read()
    const id = normalizeString(payload.providerId)
    const provider = settings.providers.find((p) => p.id === id)
    if (!id || !provider) {
      throw new Error(`Unknown provider id: ${payload.providerId}`)
    }
    const incoming = payload.anthropicModel != null ? normalizeString(payload.anthropicModel) : ''
    const primaryModel = normalizeString(provider.model)
    let activeAnthropicModel = ''
    if (incoming && providerAcceptsModel(provider, incoming)) {
      activeAnthropicModel = incoming === primaryModel ? '' : incoming
    }
    return this.save({ ...settings, activeProviderId: id, activeAnthropicModel })
  }

  resolveCli(pick?: ChatModelPick): ModelConnection | undefined {
    if (!pick || pick.providerId === pick.backendId) return undefined
    if (pick.backendId !== 'codex' && pick.backendId !== 'deepseek-harness') throw new Error('该工具不支持个人模型。')
    const provider = this.read().providers.find(p => p.id === pick.providerId)
    const model = provider?.sharedModels?.find(item => item.id === pick.anthropicModel)
    const protocol = model && protocolForTool(model, pick.backendId)
    if (!provider || !model || !protocol) throw new Error('模型不可用，请重新选择。')
    return connectionFor(provider, model, protocol)
  }

  resolve(modelPick?: ChatModelPick): ClaudeAgentResolvedConfig {
    if (modelPick?.backendId && modelPick.backendId !== 'claude-code') throw new Error('模型工具不匹配。')
    if (modelPick?.providerId === CLAUDE_NATIVE && CLAUDE_ALIASES.includes(modelPick.anthropicModel)) {
      return {native:true, configSource:'settings', apiKey:'', authToken:'', baseUrl:'', model:modelPick.anthropicModel,
        supportsImages:true, defaultHaikuModel:'', defaultOpusModel:'', defaultSonnetModel:''}
    }
    const settings = this.read()
    const env = this.getEnvSnapshot()

    const pickedProvider = modelPick ? selectProviderForPick(settings, modelPick) : undefined
    if (modelPick && !pickedProvider?.provider.apiKey) throw new Error('模型或密钥已移除，请重新选择。')
    if (pickedProvider) {
      const resolved = resolveProviderConfig(pickedProvider.provider, pickedProvider.model)
      safeConsoleInfo('[ClaudeAgentSettingsStore] resolved model-pick config', {
        settingsFilePath: this.settingsFilePath,
        requestedProviderId: modelPick?.providerId ?? '',
        requestedModel: modelPick?.anthropicModel ?? '',
        providerName: pickedProvider.provider.name,
        resolved: summarizeResolvedConfigForLog(resolved),
      })
      return resolved
    }

    if (this.allowEnvConfigSource && settings.configSource === 'env') {
      const resolved: ClaudeAgentResolvedConfig = {
        configSource: 'env',
        apiKey: readEnv('ANTHROPIC_API_KEY'),
        authToken: readEnv('ANTHROPIC_AUTH_TOKEN'),
        baseUrl: env.baseUrl,
        model: env.model,
        supportsImages: env.supportsImages,
        defaultHaikuModel: env.defaultHaikuModel,
        defaultOpusModel: env.defaultOpusModel,
        defaultSonnetModel: env.defaultSonnetModel,
      }
      safeConsoleInfo('[ClaudeAgentSettingsStore] resolved env config', summarizeResolvedConfigForLog(resolved))
      return resolved
    }

    const active = selectActiveProvider(settings)
    const provider = active && (!active.sharedModels || claudeModels(active).length) ? active : undefined
    const overlay = normalizeString(settings.activeAnthropicModel)
    const primaryModel = provider ? claudeModels(provider)[0] || '' : ''
    const effectiveOverlay =
      overlay && provider && providerAcceptsModel(provider, overlay) ? overlay : ''
    const resolvedModel = effectiveOverlay || primaryModel

    const resolved = provider ? resolveProviderConfig(provider, resolvedModel) : {
      configSource: 'settings' as ClaudeAgentConfigSource,
      apiKey: '',
      authToken: '',
      baseUrl: '',
      model: '',
      supportsImages: false,
      defaultHaikuModel: '',
      defaultOpusModel: '',
      defaultSonnetModel: '',
    }
    safeConsoleInfo('[ClaudeAgentSettingsStore] resolved settings config', {
      settingsFilePath: this.settingsFilePath,
      activeProviderId: settings.activeProviderId,
      activeProviderName: provider?.name || '',
      activeAnthropicModel: settings.activeAnthropicModel,
      providerModels: {
        model: provider?.model || '',
        haiku: provider?.defaultHaikuModel || '',
        sonnet: provider?.defaultSonnetModel || '',
        opus: provider?.defaultOpusModel || '',
      },
      resolved: summarizeResolvedConfigForLog(resolved),
    })
    return resolved
  }

  private getEnvSnapshot(): ClaudeAgentEnvSnapshot {
    return {
      hasApiKey: Boolean(readEnv('ANTHROPIC_API_KEY')),
      hasAuthToken: Boolean(readEnv('ANTHROPIC_AUTH_TOKEN')),
      baseUrl: readEnv('ANTHROPIC_BASE_URL'),
      model: readEnv('ANTHROPIC_MODEL') || readEnv('CLAUDE_MODEL'),
      supportsImages: readEnvBoolean('ANTHROPIC_SUPPORTS_IMAGES', true),
      defaultHaikuModel: readEnv('ANTHROPIC_DEFAULT_HAIKU_MODEL'),
      defaultOpusModel: readEnv('ANTHROPIC_DEFAULT_OPUS_MODEL'),
      defaultSonnetModel: readEnv('ANTHROPIC_DEFAULT_SONNET_MODEL'),
    }
  }
}

function credentialBinding(p: Record<string, unknown>): string {
  // 和 normalizeProvider 使用同一有效地址，兼容字段也必须经过凭据绑定检查。
  return JSON.stringify([p.id, p.authMode, providerBaseUrl(p), p.protocol || 'anthropic', normalizeString(p.responsesBaseUrl)])
}

function providerBaseUrl(p: Record<string, unknown>): string {
  return normalizeString(p.baseUrl) || normalizeString(p.ANTHROPIC_BASE_URL)
}

function restoreStoredCredential(raw: unknown, previous: ClaudeAgentModelProvider[]): unknown {
  if (!isRecord(raw) || raw.hasStoredCredential !== true || normalizeString(raw.apiKey) || normalizeString(raw.authToken)) return raw
  const original = previous.find((p) => p.id === normalizeString(raw.id))
  // 即使官网预设的两个接口同域，新增接口也必须由用户重新提供密钥。
  if (!original?.apiKey || credentialBinding(original) !== credentialBinding(raw)) {
    throw new Error('模型配置已改变，请重新输入密钥或明确清除已存密钥。')
  }
  return { ...raw, apiKey: original.apiKey }
}

function resolveProviderConfig(provider: ClaudeAgentModelProvider, model: string): ClaudeAgentResolvedConfig {
  const allowed = claudeModels(provider)
  const tier = (id: string) => provider.sharedModels && !allowed.includes(id) ? model : id
  const providerApiKey = provider.apiKey ?? ''
  return {
    configSource: 'settings',
    shared: Boolean(provider.sharedModels),
    apiKey: providerApiKey
      ? provider.authMode === 'authToken'
        ? ''
        : providerApiKey
      : '',
    authToken: providerApiKey
      ? provider.authMode === 'authToken'
        ? providerApiKey
        : ''
      : '',
    baseUrl: provider.baseUrl || '',
    model: model || provider.model || '',
    supportsImages: providerSupportsImagesForModel(provider, model || provider.model || '', false),
    defaultHaikuModel: tier(provider.defaultHaikuModel) || '',
    defaultOpusModel: tier(provider.defaultOpusModel) || '',
    defaultSonnetModel: tier(provider.defaultSonnetModel) || '',
  }
}

function selectProviderForPick(
  settings: ClaudeAgentSettings,
  pick: ChatModelPick,
): { provider: ClaudeAgentModelProvider; model: string } | undefined {
  const provider = settings.providers.find((item) => item.id === normalizeString(pick.providerId))
  const model = normalizeString(pick.anthropicModel)
  if (!provider || !model || !providerAcceptsModel(provider, model)) return undefined
  return { provider, model }
}

function normalizeSettings(raw: unknown, allowEnvConfigSource: boolean): ClaudeAgentSettings {
  if (!isRecord(raw)) return createDefaultSettings()

  const configSource = normalizeSource(raw.configSource, allowEnvConfigSource)
  const providers = pruneLegacySeededProviders(normalizeProviders(raw))
  const activeId = normalizeString(raw.activeProviderId)
  const activeProviderId = activeId === TOOL_DEFAULT || providers.some(provider => provider.id === activeId)
    ? activeId : providers[0].id

  const activeAnthropicModelRaw = normalizeString(raw.activeAnthropicModel)

  return pruneSettings({
    configSource,
    activeProviderId,
    activeAnthropicModel: activeAnthropicModelRaw,
    providers,
  })
}

function normalizeProviders(raw: Record<string, unknown>): ClaudeAgentModelProvider[] {
  const normalized = Array.isArray(raw.providers)
    ? raw.providers
        .map((provider, index) => normalizeProvider(provider, `provider-${index + 1}`))
        .filter((provider): provider is ClaudeAgentModelProvider => Boolean(provider))
    : [normalizeProvider(raw, DEFAULT_PROVIDER_ID)].filter((provider): provider is ClaudeAgentModelProvider =>
        Boolean(provider),
      )

  const providers = normalized.length ? normalized : createDefaultProviders()
  return dedupeProviderIds(providers)
}

function normalizeProvider(raw: unknown, fallbackId: string): ClaudeAgentModelProvider | undefined {
  if (!isRecord(raw)) return undefined

  const legacySupportsImages = normalizeBoolean(raw.supportsImages, false)
  const apiKey =
    normalizeString(raw.apiKey) ||
    normalizeString(raw.ANTHROPIC_API_KEY) ||
    normalizeString(raw.authToken) ||
    normalizeString(raw.ANTHROPIC_AUTH_TOKEN)
  const authMode = normalizeAuthMode(
    raw.authMode,
    normalizeString(raw.authToken) || normalizeString(raw.ANTHROPIC_AUTH_TOKEN) ? 'authToken' : 'apiKey',
  )

  const protocols = configuredProtocols(raw.protocol)
  if ((raw.protocol !== undefined || raw.sharedModels !== undefined) && !protocols.length) throw new Error('模型协议无效。')
  const models = (value: unknown) => publicModels(value).map(m => ({
    ...m, protocols: m.protocols.filter(p => protocols.includes(p)),
  }))
  const sharedModels = models(raw.sharedModels)
  const unselectedModels = models(raw.unselectedModels)
    .filter(m => m.protocols.length && !sharedModels.some(active => active.id === m.id))
    .slice(0, MAX_SHARED_MODELS - sharedModels.length)
  return {
    ...(protocols.length ? {
      protocol: raw.protocol as ClaudeAgentModelProvider['protocol'],
      ...(raw.protocol === 'both' ? {responsesBaseUrl: normalizeString(raw.responsesBaseUrl)} : {}),
      sharedModels,
      ...(unselectedModels.length ? {unselectedModels} : {}),
    } : {}),
    id: normalizeString(raw.id) || fallbackId,
    presetId: normalizeString(raw.presetId),
    name:
      normalizeLocalizedString(raw.name) ||
      normalizeString(raw.label) ||
      normalizeString(raw.providerName),
    apiKeyUrl: normalizeString(raw.apiKeyUrl),
    authMode,
    apiKey,
    authToken: '',
    baseUrl: providerBaseUrl(raw),
    model: normalizeString(raw.model) || normalizeString(raw.ANTHROPIC_MODEL),
    modelSupportsImages: normalizeBoolean(raw.modelSupportsImages, legacySupportsImages),
    defaultHaikuModel:
      normalizeString(raw.defaultHaikuModel) || normalizeString(raw.ANTHROPIC_DEFAULT_HAIKU_MODEL),
    defaultHaikuSupportsImages: normalizeBoolean(raw.defaultHaikuSupportsImages, legacySupportsImages),
    defaultOpusModel: normalizeString(raw.defaultOpusModel) || normalizeString(raw.ANTHROPIC_DEFAULT_OPUS_MODEL),
    defaultOpusSupportsImages: normalizeBoolean(raw.defaultOpusSupportsImages, legacySupportsImages),
    defaultSonnetModel:
      normalizeString(raw.defaultSonnetModel) || normalizeString(raw.ANTHROPIC_DEFAULT_SONNET_MODEL),
    defaultSonnetSupportsImages: normalizeBoolean(raw.defaultSonnetSupportsImages, legacySupportsImages),
  }
}

function dedupeProviderIds(providers: ClaudeAgentModelProvider[]): ClaudeAgentModelProvider[] {
  const seen = new Set<string>()

  return providers.map((provider, index) => {
    let id = provider.id || `provider-${index + 1}`
    if (seen.has(id)) id = `${id}-${index + 1}`
    seen.add(id)
    return { ...provider, id }
  })
}

function selectActiveProvider(settings: ClaudeAgentSettings): ClaudeAgentModelProvider | undefined {
  if (settings.activeProviderId === TOOL_DEFAULT) return undefined
  return (
    settings.providers.find((provider) => provider.id === settings.activeProviderId) ??
    settings.providers[0]
  )
}

function createDefaultSettings(): ClaudeAgentSettings {
  const providers = createDefaultProviders()
  const provider = providers[0]
  return {
    configSource: 'settings',
    activeProviderId: provider.id,
    activeAnthropicModel: '',
    providers,
  }
}

function pruneSettings(settings: ClaudeAgentSettings): ClaudeAgentSettings {
  const provider = selectActiveProvider(settings)
  const overlay = normalizeString(settings.activeAnthropicModel)
  if (!overlay || !provider || !providerAcceptsModel(provider, overlay)) {
    return { ...settings, activeAnthropicModel: '' }
  }
  const primary = normalizeString(provider.model)
  return {
    ...settings,
    activeAnthropicModel: overlay === primary ? '' : overlay,
  }
}

function createDefaultProvider(): ClaudeAgentModelProvider {
  return {
    id: DEFAULT_PROVIDER_ID,
    presetId: '',
    name: '',
    apiKeyUrl: '',
    authMode: 'apiKey',
    apiKey: '',
    authToken: '',
    baseUrl: '',
    model: '',
    modelSupportsImages: false,
    defaultHaikuModel: '',
    defaultHaikuSupportsImages: false,
    defaultOpusModel: '',
    defaultOpusSupportsImages: false,
    defaultSonnetModel: '',
    defaultSonnetSupportsImages: false,
  }
}

function createDefaultProviders(): ClaudeAgentModelProvider[] {
  return [createDefaultProvider()]
}

function pruneLegacySeededProviders(providers: ClaudeAgentModelProvider[]): ClaudeAgentModelProvider[] {
  const retained = providers.filter((provider) => !isLegacySeededProvider(provider))
  return retained.length ? retained : createDefaultProviders()
}

function isLegacySeededProvider(provider: ClaudeAgentModelProvider): boolean {
  if (normalizeString(provider.apiKey) || normalizeString(provider.presetId)) return false
  const rawProviders = isRecord(providerPresetCatalog) && Array.isArray(providerPresetCatalog.providers)
    ? providerPresetCatalog.providers
    : []

  return rawProviders.some((rawProvider, index) => {
    const preset = normalizeProvider(rawProvider, `legacy-preset-${index + 1}`)
    return preset ? providersMatchLegacySeed(provider, preset) : false
  })
}

function providersMatchLegacySeed(
  provider: ClaudeAgentModelProvider,
  preset: ClaudeAgentModelProvider,
): boolean {
  return (
    provider.name === preset.name &&
    provider.apiKeyUrl === preset.apiKeyUrl &&
    provider.authMode === preset.authMode &&
    provider.baseUrl === preset.baseUrl &&
    provider.model === preset.model &&
    provider.modelSupportsImages === preset.modelSupportsImages &&
    provider.defaultHaikuModel === preset.defaultHaikuModel &&
    provider.defaultHaikuSupportsImages === preset.defaultHaikuSupportsImages &&
    provider.defaultSonnetModel === preset.defaultSonnetModel &&
    provider.defaultSonnetSupportsImages === preset.defaultSonnetSupportsImages &&
    provider.defaultOpusModel === preset.defaultOpusModel &&
    provider.defaultOpusSupportsImages === preset.defaultOpusSupportsImages
  )
}

function normalizeSource(value: unknown, allowEnvConfigSource: boolean): ClaudeAgentConfigSource {
  if (!allowEnvConfigSource) return 'settings'
  return value === 'env' ? 'env' : 'settings'
}

function normalizeAuthMode(value: unknown, fallback: ClaudeAgentProviderAuthMode): ClaudeAgentProviderAuthMode {
  return value === 'authToken' || value === 'apiKey' ? value : fallback
}

function normalizeString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeLocalizedString(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (!isRecord(value)) return ''
  return normalizeString(value.zh) || normalizeString(value.en)
}

function readEnv(name: string): string {
  return process.env[name]?.trim() ?? ''
}

function readEnvBoolean(name: string, fallback: boolean): boolean {
  const raw = readEnv(name).toLowerCase()
  if (!raw) return fallback
  if (raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on') return true
  if (raw === '0' || raw === 'false' || raw === 'no' || raw === 'off') return false
  return fallback
}

function summarizeSettingsForLog(settings: ClaudeAgentSettings): Record<string, unknown> {
  const activeProvider = selectActiveProvider(settings)
  return {
    configSource: settings.configSource,
    activeProviderId: settings.activeProviderId,
    activeProviderName: activeProvider?.name || '',
    activeAnthropicModel: settings.activeAnthropicModel,
    providerCount: settings.providers.length,
    providers: settings.providers.map((provider) => ({
      id: provider.id,
      presetId: provider.presetId,
      name: provider.name,
      authMode: provider.authMode,
      hasApiKey: Boolean(provider.apiKey),
      model: provider.model,
      defaultHaikuModel: provider.defaultHaikuModel,
      defaultSonnetModel: provider.defaultSonnetModel,
      defaultOpusModel: provider.defaultOpusModel,
      imageSupport: {
        model: provider.modelSupportsImages,
        haiku: provider.defaultHaikuSupportsImages,
        sonnet: provider.defaultSonnetSupportsImages,
        opus: provider.defaultOpusSupportsImages,
      },
    })),
  }
}

function summarizeResolvedConfigForLog(config: ClaudeAgentResolvedConfig): Record<string, unknown> {
  return {
    configSource: config.configSource,
    hasApiKey: Boolean(config.apiKey),
    hasAuthToken: Boolean(config.authToken),
    model: config.model,
    supportsImages: config.supportsImages,
    defaultHaikuModel: config.defaultHaikuModel,
    defaultSonnetModel: config.defaultSonnetModel,
    defaultOpusModel: config.defaultOpusModel,
  }
}

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on') return true
    if (normalized === '0' || normalized === 'false' || normalized === 'no' || normalized === 'off') return false
  }
  return fallback
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function providerAcceptsModel(provider: ClaudeAgentModelProvider, modelId: string): boolean {
  const m = normalizeString(modelId)
  if (!m) return false
  return claudeModels(provider).includes(m)
}

function providerSupportsImagesForModel(
  provider: ClaudeAgentModelProvider,
  modelId: string,
  fallback: boolean,
): boolean {
  const m = normalizeString(modelId)
  if (!m) return fallback
  if (provider.sharedModels) return provider.sharedModels.find(item => item.id === m)?.supportsImages ?? fallback
  const matches = [
    { model: provider.model, supportsImages: provider.modelSupportsImages },
    { model: provider.defaultHaikuModel, supportsImages: provider.defaultHaikuSupportsImages },
    { model: provider.defaultSonnetModel, supportsImages: provider.defaultSonnetSupportsImages },
    { model: provider.defaultOpusModel, supportsImages: provider.defaultOpusSupportsImages },
  ].filter((row) => normalizeString(row.model) === m)
  if (!matches.length) return fallback
  return matches.some((row) => row.supportsImages)
}

function selectProviderTestModel(provider: ClaudeAgentModelProvider): string {
  return [
    provider.model,
    provider.defaultSonnetModel,
    provider.defaultOpusModel,
    provider.defaultHaikuModel,
  ]
    .map((value) => normalizeString(value))
    .find(Boolean) ?? ''
}

function buildAnthropicMessagesEndpoint(baseUrl: string): string {
  const url = new URL(baseUrl)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Unsupported protocol')
  }
  const pathname = url.pathname.replace(/\/+$/, '')
  url.pathname = pathname.endsWith('/v1') ? `${pathname}/messages` : `${pathname}/v1/messages`
  url.search = ''
  url.hash = ''
  return url.toString()
}
