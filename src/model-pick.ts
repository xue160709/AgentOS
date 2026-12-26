import { effortField } from './reasoning-effort'
import { CLAUDE_ALIASES, CLAUDE_NATIVE, TOOL_DEFAULT, claudeModels, protocolForTool } from './shared-models'
/**
 * Shared helpers for concrete backend/provider/model picks used by composer, threads, and Skill settings.
 */

import {
  CLI_AGENT_BACKEND_IDS,
  DEFAULT_AGENT_BACKEND_ID,
  type AgentBackendCapabilities,
  type AgentBackendId,
  type ChatModelPick,
  type ClaudeAgentModelProvider,
  type ClaudeAgentSettings,
  type CliAgentBackendId,
  type CliAgentBackendSettings,
} from './claude-chat-types'

export type ModelPickMenuRow = {
  pickKey: string
  backendId?: AgentBackendId
  backendLabel?: string
  providerId: string
  anthropicModelId: string
  useOverlayPick: boolean
  supportsImages: boolean
  headline: string
  metaLine: string
}

const CLI_BACKEND_DISPLAY_NAMES: Record<CliAgentBackendId, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  'deepseek-harness': 'DeepSeek Harness',
}

export function resolveBackendId(backendId?: string | null): AgentBackendId {
  const normalized = typeof backendId === 'string' ? backendId.trim() : ''
  return normalized || DEFAULT_AGENT_BACKEND_ID
}

export function isCliBackendId(backendId: AgentBackendId): backendId is CliAgentBackendId {
  return (CLI_AGENT_BACKEND_IDS as readonly string[]).includes(backendId)
}

// 老目录缺少 Claude 条目时沿用原选择；主进程始终以实际路径复核。
export function toolReady(settings: CliAgentBackendSettings | undefined, id: CliAgentBackendId): boolean {
  const config = settings?.backends?.[id]
  return config ? config.enabled && config.installed !== false : id === 'claude-code'
}

function nativeToolReady(settings: CliAgentBackendSettings | undefined, id: CliAgentBackendId) {
  return toolReady(settings, id) && !settings?.backends?.[id]?.nativeIssue
}

/** 未选择工具时，先处理已经安装的登录或启用步骤。明确指定的工具始终定位到原行。 */
export function toolSetupTarget(settings: CliAgentBackendSettings | undefined, preferred?: string): CliAgentBackendId {
  if (preferred && isCliBackendId(preferred)) return preferred
  const config = settings?.backends
  return CLI_AGENT_BACKEND_IDS.find(id => config?.[id]?.installed && config[id].enabled && config[id].nativeIssue === 'login')
    ?? CLI_AGENT_BACKEND_IDS.find(id => config?.[id]?.installed && !config[id].enabled)
    ?? CLI_AGENT_BACKEND_IDS.find(id => config?.[id]?.installed)
    ?? 'claude-code'
}

export function backendDisplayName(backendId?: AgentBackendId): string {
  const resolved = resolveBackendId(backendId)
  if (resolved === DEFAULT_AGENT_BACKEND_ID) return 'Claude Code'
  if (isCliBackendId(resolved)) return CLI_BACKEND_DISPLAY_NAMES[resolved]
  return resolved
}

export function buildModelPickRows(
  providers: ClaudeAgentModelProvider[],
  slots: { primary: string; haiku: string; sonnet: string; opus: string },
  fallbackLabel: string,
): ModelPickMenuRow[] {
  const rows: ModelPickMenuRow[] = []
  for (const provider of providers) {
    if (!providerHasCredential(provider)) continue
    const seen = new Set<string>()
    const base = providerMenuSubtitle(provider)
    const add = (raw: string, slotLabel: string, useOverlayPick: boolean, supportsImages: boolean) => {
      const modelId = raw.trim()
      if (!modelId || seen.has(modelId)) return
      seen.add(modelId)
      rows.push({
        pickKey: modelPickKey({ backendId: DEFAULT_AGENT_BACKEND_ID, providerId: provider.id, anthropicModel: modelId }),
        backendId: DEFAULT_AGENT_BACKEND_ID,
        backendLabel: 'Claude Code',
        providerId: provider.id,
        anthropicModelId: modelId,
        useOverlayPick,
        supportsImages,
        headline: compactModelName(modelId, fallbackLabel),
        metaLine: [base || null, slotLabel].filter(Boolean).join(' · '),
      })
    }

    if (provider.sharedModels) {
      for (const model of provider.sharedModels) {
        if (protocolForTool(model, 'claude-code')) add(model.id, '', model.id !== provider.model, model.supportsImages)
      }
      continue
    }
    add(provider.model, slots.primary, false, providerSupportsImagesForModel(provider, provider.model, false))
    add(provider.defaultHaikuModel, slots.haiku, true, providerSupportsImagesForModel(provider, provider.defaultHaikuModel, false))
    add(provider.defaultSonnetModel, slots.sonnet, true, providerSupportsImagesForModel(provider, provider.defaultSonnetModel, false))
    add(provider.defaultOpusModel, slots.opus, true, providerSupportsImagesForModel(provider, provider.defaultOpusModel, false))
  }
  return rows
}

/**
 * 构建已启用且至少有 1 个模型的 CLI 后端候选行（AC-BACKEND-004）。
 * Build candidate rows for enabled CLI backends that have at least one configured model.
 */
export function buildCliBackendModelPickRows(
  cliSettings: CliAgentBackendSettings | undefined,
  fallbackLabel: string,
  capabilitiesByBackend?: Partial<Record<AgentBackendId, AgentBackendCapabilities>>,
): ModelPickMenuRow[] {
  if (!cliSettings?.backends) return []
  const rows: ModelPickMenuRow[] = []
  for (const backendId of CLI_AGENT_BACKEND_IDS) {
    const config = cliSettings.backends[backendId]
    if (backendId === 'claude-code' || !config || !nativeToolReady(cliSettings, backendId)) continue
    const candidateModels = collectCliBackendModels(config.defaultModel, [...config.models,...(config.discoveredModels ?? [])])
    if (candidateModels.length === 0) continue
    const label = backendDisplayName(backendId)
    const supportsImages = capabilitiesByBackend?.[backendId]?.images ?? defaultCliBackendSupportsImages(backendId)
    for (const modelId of candidateModels) {
      const pick: ChatModelPick = {
        backendId,
        providerId: backendId,
        anthropicModel: modelId,
      }
      rows.push({
        pickKey: modelPickKey(pick),
        backendId,
        backendLabel: label,
        providerId: backendId,
        anthropicModelId: modelId,
        useOverlayPick: false,
        supportsImages,
        headline: compactModelName(modelId, fallbackLabel),
        metaLine: label,
      })
    }
  }
  return rows
}

export function buildAllModelPickRows(
  providers: ClaudeAgentModelProvider[],
  slots: { primary: string; haiku: string; sonnet: string; opus: string },
  fallbackLabel: string,
  cliSettings?: CliAgentBackendSettings,
  capabilitiesByBackend?: Partial<Record<AgentBackendId, AgentBackendCapabilities>>,
): ModelPickMenuRow[] {
  const rows = [
    ...(toolReady(cliSettings, 'claude-code') ? buildModelPickRows(providers, slots, fallbackLabel) : []),
    ...buildCliBackendModelPickRows(cliSettings, fallbackLabel, capabilitiesByBackend),
  ]
  // 自带模型使用本机 Claude 的登录。
  for (const model of nativeToolReady(cliSettings, 'claude-code') ? CLAUDE_ALIASES : []) {
    rows.push({
      pickKey: modelPickKey({ providerId: CLAUDE_NATIVE, anthropicModel: model }),
      backendId: 'claude-code', backendLabel: 'Claude Code', providerId: CLAUDE_NATIVE,
      anthropicModelId: model, useOverlayPick: false, supportsImages: true,
      headline: 'Claude ' + model[0].toUpperCase() + model.slice(1), metaLine: 'Claude Code',
    })
  }
  for (const backendId of ['codex', 'deepseek-harness'] as const) {
    if (!toolReady(cliSettings, backendId)) continue
    const label = backendDisplayName(backendId)
    for (const provider of providers) {
      if (!providerHasCredential(provider)) continue
      for (const model of provider.sharedModels ?? []) {
        if (!protocolForTool(model, backendId)) continue
        rows.push({
          pickKey: modelPickKey({ backendId, providerId: provider.id, anthropicModel: model.id }),
          backendId, backendLabel: label, providerId: provider.id, anthropicModelId: model.id, useOverlayPick: false,
          supportsImages: model.supportsImages && (capabilitiesByBackend?.[backendId]?.images ?? defaultCliBackendSupportsImages(backendId)),
          headline: compactModelName(model.id, fallbackLabel), metaLine: providerMenuSubtitle(provider),
        })
      }
    }
  }
  return rows
}

export function modelPickFromRow(row: ModelPickMenuRow): ChatModelPick {
  const backendId = resolveBackendId(row.backendId)
  return backendId === DEFAULT_AGENT_BACKEND_ID
    ? { providerId: row.providerId, anthropicModel: row.anthropicModelId }
    : { backendId, providerId: row.providerId, anthropicModel: row.anthropicModelId }
}

export function modelPickKey(pick: ChatModelPick): string {
  const backendId = resolveBackendId(pick.backendId)
  if (backendId === DEFAULT_AGENT_BACKEND_ID) {
    return `${pick.providerId}:${pick.anthropicModel}`
  }
  return `${backendId}:${pick.providerId}:${pick.anthropicModel}`
}

// 未保存 pick 的历史来自旧版 Claude。CLI 只能通过显式 setThreadModel 接手。
type ThreadModelState = { modelPick?: ChatModelPick; sessionId?: string; items: readonly unknown[] }
export function isLegacyClaudeThread(state: ThreadModelState): boolean {
  return !state.modelPick && Boolean(state.sessionId || state.items.length)
}

export function implicitBackendSwitch(
  state: ThreadModelState,
  requested?: ChatModelPick,
): boolean {
  return isLegacyClaudeThread(state) && resolveBackendId(requested?.backendId) !== DEFAULT_AGENT_BACKEND_ID
}

export function sameModelPick(a: ChatModelPick | undefined, b: ChatModelPick | undefined): boolean {
  return sameModelTarget(a,b) && a?.reasoningEffort === b?.reasoningEffort
}

/** 未知目录的默认值只能在授权后确认。没有选择表示保留，明确选全局则需要清除目录偏好。 */
export function projectModelDraft(
  primaryPath: string | undefined,
  saved: { path: string; pick?: ChatModelPick; failed?: boolean } | undefined,
  edit: { path?: string; pick?: ChatModelPick } | undefined,
) {
  const known = saved && !saved.failed && saved.path === primaryPath ? saved : undefined
  const choice = edit?.path === primaryPath ? edit : undefined
  const change = choice && (!known || !sameModelPick(choice.pick, known.pick)) ? { pick: choice.pick } : undefined
  return { known, current: choice ?? known, change }
}

// 仅调整思考强度不切换账号、模型或原生会话。
export function sameModelTarget(a: ChatModelPick | undefined, b: ChatModelPick | undefined): boolean {
  if (!a && !b) return true
  if (!a || !b) return false
  return (
    resolveBackendId(a.backendId) === resolveBackendId(b.backendId) &&
    (a.providerId ?? '') === (b.providerId ?? '') &&
    (a.anthropicModel ?? '') === (b.anthropicModel ?? '')
  )
}

export function normalizeModelPick(value: unknown): ChatModelPick | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const rawBackendId = typeof record.backendId === 'string' ? record.backendId.trim() : ''
  const providerId = typeof record.providerId === 'string' ? record.providerId.trim() : ''
  const anthropicModel = typeof record.anthropicModel === 'string' ? record.anthropicModel.trim() : ''
  if (!providerId || !anthropicModel) return undefined
  if (rawBackendId && rawBackendId !== DEFAULT_AGENT_BACKEND_ID) {
    return { backendId: rawBackendId, providerId, anthropicModel, ...effortField(record.reasoningEffort) }
  }
  return { providerId, anthropicModel, ...effortField(record.reasoningEffort) }
}

export function resolveEffectiveModelPick(
  settings: ClaudeAgentSettings,
  preferredPick?: ChatModelPick,
  cliSettings?: CliAgentBackendSettings,
): ChatModelPick | undefined {
  return preferredPick ? validateModelPick(settings, preferredPick, cliSettings) : defaultModelPickForSettings(settings, cliSettings)
}

export function validateModelPick(
  settings: ClaudeAgentSettings,
  pick: ChatModelPick | undefined,
  cliSettings?: CliAgentBackendSettings,
): ChatModelPick | undefined {
  if (!pick) return undefined
  const backendId = resolveBackendId(pick.backendId)
  if (backendId !== DEFAULT_AGENT_BACKEND_ID) {
    if (!isCliBackendId(backendId)) return undefined
    const config = cliSettings?.backends?.[backendId]
    if (!config || !toolReady(cliSettings, backendId)) return undefined
    const model = pick.anthropicModel.trim()
    if (pick.providerId !== backendId) {
      const provider = settings.providers.find(p => p.id === pick.providerId)
      const shared = provider?.sharedModels?.find(item => item.id === model)
      if (!provider || !providerHasCredential(provider) || !shared || !protocolForTool(shared, backendId)) return undefined
    } else if (config.nativeIssue || !model || !collectCliBackendModels(config.defaultModel, [...config.models,...(config.discoveredModels ?? [])]).includes(model)) return undefined
    return {
      backendId,
      providerId: pick.providerId.trim() || backendId,
      ...effortField(pick.reasoningEffort),
      anthropicModel: model,
    }
  }
  if (!toolReady(cliSettings, 'claude-code')) return undefined
  if (pick.providerId === CLAUDE_NATIVE) return nativeToolReady(cliSettings, 'claude-code') && CLAUDE_ALIASES.includes(pick.anthropicModel) ? pick : undefined
  const provider = settings.providers.find((item) => item.id === pick.providerId)
  if (!provider || !providerHasCredential(provider) || !providerAcceptsAnthropicId(provider, pick.anthropicModel)) {
    return undefined
  }
  return { providerId: provider.id, anthropicModel: pick.anthropicModel.trim(), ...effortField(pick.reasoningEffort) }
}

export function defaultModelPickForSettings(
  settings: ClaudeAgentSettings,
  cliSettings?: CliAgentBackendSettings,
): ChatModelPick | undefined {
  const claudeReady = toolReady(cliSettings, 'claude-code')
  if (!claudeReady && settings.activeProviderId && settings.activeProviderId !== TOOL_DEFAULT &&
      settings.providers.some(p => p.id === settings.activeProviderId && firstModelForProvider(p))) return undefined
  const personal = !claudeReady || settings.activeProviderId === TOOL_DEFAULT ? [] : settings.providers
  const activeProvider = personal.find(item => item.id === settings.activeProviderId) ?? personal[0]
  const activeModel = settings.activeAnthropicModel.trim()
  if (activeProvider && providerHasCredential(activeProvider)) {
    if (activeModel && providerAcceptsAnthropicId(activeProvider, activeModel)) {
      return { providerId: activeProvider.id, anthropicModel: activeModel }
    }
    const first = firstModelForProvider(activeProvider)
    if (first) return { providerId: activeProvider.id, anthropicModel: first }
  }

  for (const provider of personal) {
    if (!providerHasCredential(provider)) continue
    const model = firstModelForProvider(provider)
    if (model) return { providerId: provider.id, anthropicModel: model }
  }

  // 若无 Claude 凭据，回退至首个已启用且至少有 1 个模型的 CLI 后端（AC-BACKEND-004）
  if (cliSettings?.backends) {
    for (const backendId of CLI_AGENT_BACKEND_IDS) {
      const config = cliSettings.backends[backendId]
      if (backendId === 'claude-code' || !config || !nativeToolReady(cliSettings, backendId)) continue
      const models = collectCliBackendModels(config.defaultModel, [...config.models,...(config.discoveredModels ?? [])])
      if (models.length > 0) {
        return {
          backendId,
          providerId: backendId,
          anthropicModel: models[0],
        }
      }
    }
  }

  return nativeToolReady(cliSettings, 'claude-code') ? {providerId: CLAUDE_NATIVE, anthropicModel: CLAUDE_ALIASES[0]} : undefined
}

/** 新增、删号或取消型号时只保留原先的明确选择，不能将另一把密钥设为默认。 */
export function retainAccountDefault(settings: ClaudeAgentSettings, providers: ClaudeAgentModelProvider[]) {
  const previous = settings.providers.find(p => p.id === settings.activeProviderId)
  const active = providers.find(p => p.id === previous?.id)
  const model = settings.activeAnthropicModel || (previous && firstModelForProvider(previous))
  if (previous && providerHasCredential(previous) && active && providerHasCredential(active) &&
      model && providerAcceptsAnthropicId(active, model)) {
    return { activeProviderId: active.id, activeAnthropicModel: model === active.model ? '' : model }
  }
  return { activeProviderId: TOOL_DEFAULT, activeAnthropicModel: '' }
}

export function isNativeRow(row: Pick<ModelPickMenuRow, 'backendId' | 'providerId'>) {
  const backend = resolveBackendId(row.backendId)
  return row.providerId === (backend === 'claude-code' ? CLAUDE_NATIVE : backend)
}

type ChatDefaults = {
  activeProviderId: string
  activeAnthropicModel: string
  providers: { id: string; model: string }[]
}

// 新安装时的空账号只是占位项，不能把它当成用户明确绑定的 Claude 账号。
function globalChatRow(rows: ModelPickMenuRow[], defaults?: ChatDefaults) {
  if (!defaults) return undefined
  const { activeProviderId: id, activeAnthropicModel: model } = defaults
  const provider = defaults.providers.find(item => item.id === id)
  if (!id || id === TOOL_DEFAULT || (id === 'default-provider' && !model && !provider?.model)) {
    return rows.find(isNativeRow)
  }
  const target = model || provider?.model
  return rows.find(row => resolveBackendId(row.backendId) === 'claude-code' && row.providerId === id &&
    (!target || row.anthropicModelId === target))
}

/** 失效的明确选择不能被其他工具、同名模型或其他付费账号接管。 */
export function chatModelSelection(
  rows: ModelPickMenuRow[], defaults: ChatDefaults | undefined,
  source: { thread?: ChatModelPick; draft?: ChatModelPick; project?: ChatModelPick; legacy?: boolean },
): { pick?: ChatModelPick; row?: ModelPickMenuRow } {
  if (source.legacy) return {}
  const pick = source.thread ?? source.draft ?? source.project
  if (pick) return { pick, row: modelRowForPick(rows, pick) }
  const row = globalChatRow(rows, defaults)
  return row ? { row, pick: modelPickFromRow(row) } : {}
}

/** 每个工具列一条可直接切换的候选。完整列表仍在模型菜单，个人账号必须显式选择。 */
export function modelSwitchOptions(rows: ModelPickMenuRow[], defaults?: ChatDefaults): ModelPickMenuRow[] {
  const preferred = globalChatRow(rows, defaults)
  const options = new Map<string, ModelPickMenuRow>()
  for (const row of [...(preferred ? [preferred] : []), ...rows.filter(isNativeRow), ...rows]) {
    const backend = resolveBackendId(row.backendId)
    if (!options.has(backend)) options.set(backend, row)
  }
  return [...options.values()]
}

export function matchingAccountRow(rows: ModelPickMenuRow[], current: ModelPickMenuRow | undefined, next: string) {
  if (!current || isNativeRow(current)) return undefined
  return rows.find(row => !isNativeRow(row) && resolveBackendId(row.backendId) === next &&
    row.providerId === current.providerId && row.anthropicModelId === current.anthropicModelId)
}

export function modelRowForPick(rows: ModelPickMenuRow[], pick: ChatModelPick | undefined): ModelPickMenuRow | undefined {
  if (!pick) return undefined
  const targetBackendId = resolveBackendId(pick.backendId)
  return rows.find(
    (row) =>
      resolveBackendId(row.backendId) === targetBackendId &&
      row.providerId === pick.providerId &&
      row.anthropicModelId === pick.anthropicModel,
  )
}

export function displayModelForPick(
  settings: ClaudeAgentSettings,
  pick: ChatModelPick | undefined,
  fallbackLabel: string,
  cliSettings?: CliAgentBackendSettings,
): string {
  const valid = validateModelPick(settings, pick, cliSettings)
  if (valid) return valid.anthropicModel
  return fallbackLabel
}

export function supportsImagesForPick(
  settings: ClaudeAgentSettings,
  pick: ChatModelPick | undefined,
  fallback: boolean,
  cliSettings?: CliAgentBackendSettings,
  capabilitiesByBackend?: Partial<Record<AgentBackendId, AgentBackendCapabilities>>,
): boolean {
  if (pick) {
    const backendId = resolveBackendId(pick.backendId)
    if (backendId !== DEFAULT_AGENT_BACKEND_ID) {
      if (pick.providerId !== backendId) {
        const valid = validateModelPick(settings, pick, cliSettings)
        if (!valid || !isCliBackendId(backendId)) return false
        const model = settings.providers.find(p => p.id === valid.providerId)?.sharedModels?.find(m => m.id === valid.anthropicModel)
        return Boolean(model?.supportsImages && (capabilitiesByBackend?.[backendId]?.images ?? defaultCliBackendSupportsImages(backendId)))
      }
      const cap = capabilitiesByBackend?.[backendId]
      if (cap) return cap.images
      if (isCliBackendId(backendId)) return defaultCliBackendSupportsImages(backendId)
      return false
    }
  }
  const valid = validateModelPick(settings, pick, cliSettings)
  if (!valid) return fallback
  if (valid.providerId === CLAUDE_NATIVE) return true
  const provider = settings.providers.find((item) => item.id === valid.providerId)
  return provider ? providerSupportsImagesForModel(provider, valid.anthropicModel, fallback) : fallback
}

export function providerAcceptsAnthropicId(provider: ClaudeAgentModelProvider, modelId: string): boolean {
  const normalized = modelId.trim()
  if (!normalized) return false
  return claudeModels(provider).includes(normalized)
}

export function providerHasCredential(provider: ClaudeAgentModelProvider): boolean {
  return Boolean(provider.hasStoredCredential || provider.apiKey.trim() || provider.authToken.trim())
}

export function providerSupportsImagesForModel(
  provider: ClaudeAgentModelProvider,
  modelId: string,
  fallback: boolean,
): boolean {
  const normalized = modelId.trim()
  if (!normalized) return fallback
  if (provider.sharedModels) return provider.sharedModels.find(m => m.id === normalized)?.supportsImages ?? fallback
  const matches = [
    { model: provider.model, supportsImages: provider.modelSupportsImages },
    { model: provider.defaultHaikuModel, supportsImages: provider.defaultHaikuSupportsImages },
    { model: provider.defaultSonnetModel, supportsImages: provider.defaultSonnetSupportsImages },
    { model: provider.defaultOpusModel, supportsImages: provider.defaultOpusSupportsImages },
  ].filter((row) => row.model.trim() === normalized)
  if (!matches.length) return fallback
  return matches.some((row) => row.supportsImages)
}

export function compactModelName(model: string, fallbackLabel: string): string {
  if (!/^claude-/i.test(model)) return model || fallbackLabel
  return model
    .replace(/^claude-/i, '')
    .replace(/-/g, ' ')
    .replace(/\b(\w)/g, (letter) => letter.toUpperCase())
}

export function collectCliBackendModels(defaultModel: string, models: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const push = (raw: string) => {
    const trimmed = typeof raw === 'string' ? raw.trim() : ''
    if (!trimmed || seen.has(trimmed)) return
    seen.add(trimmed)
    out.push(trimmed)
  }
  push(defaultModel)
  for (const model of models) {
    push(model)
  }
  return out
}

function defaultCliBackendSupportsImages(backendId: CliAgentBackendId): boolean {
  // DeepSeek Harness SDK 支持图片块；Codex / Antigravity 首版暂以文本为主，除非能力表显式覆盖
  return backendId === 'deepseek-harness'
}

function firstModelForProvider(provider: ClaudeAgentModelProvider): string {
  return claudeModels(provider)[0] ?? ''
}

function providerMenuSubtitle(provider: ClaudeAgentModelProvider): string {
  return provider.name.trim() || provider.id
}
