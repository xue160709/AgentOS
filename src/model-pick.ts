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
    if (!config?.enabled) continue
    const candidateModels = collectCliBackendModels(config.defaultModel, config.models)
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
  return [
    ...buildModelPickRows(providers, slots, fallbackLabel),
    ...buildCliBackendModelPickRows(cliSettings, fallbackLabel, capabilitiesByBackend),
  ]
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
export function implicitBackendSwitch(
  state: { modelPick?: ChatModelPick; sessionId?: string; items: readonly unknown[] },
  requested?: ChatModelPick,
): boolean {
  return !state.modelPick && Boolean(state.sessionId || state.items.length) &&
    resolveBackendId(requested?.backendId) !== DEFAULT_AGENT_BACKEND_ID
}

export function sameModelPick(a: ChatModelPick | undefined, b: ChatModelPick | undefined): boolean {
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
    return { backendId: rawBackendId, providerId, anthropicModel }
  }
  return { providerId, anthropicModel }
}

export function resolveEffectiveModelPick(
  settings: ClaudeAgentSettings,
  preferredPick?: ChatModelPick,
  cliSettings?: CliAgentBackendSettings,
): ChatModelPick | undefined {
  const preferred = preferredPick ? validateModelPick(settings, preferredPick, cliSettings) : undefined
  return preferred ?? defaultModelPickForSettings(settings, cliSettings)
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
    if (!config?.enabled) return undefined
    const model = pick.anthropicModel.trim()
    const allowedModels = collectCliBackendModels(config.defaultModel, config.models)
    if (!model || !allowedModels.includes(model)) return undefined
    return {
      backendId,
      providerId: pick.providerId.trim() || backendId,
      anthropicModel: model,
    }
  }
  const provider = settings.providers.find((item) => item.id === pick.providerId)
  if (!provider || !providerHasCredential(provider) || !providerAcceptsAnthropicId(provider, pick.anthropicModel)) {
    return undefined
  }
  return { providerId: provider.id, anthropicModel: pick.anthropicModel.trim() }
}

export function defaultModelPickForSettings(
  settings: ClaudeAgentSettings,
  cliSettings?: CliAgentBackendSettings,
): ChatModelPick | undefined {
  const activeProvider =
    settings.providers.find((item) => item.id === settings.activeProviderId) ?? settings.providers[0]
  const activeModel = settings.activeAnthropicModel.trim()
  if (activeProvider && providerHasCredential(activeProvider)) {
    if (activeModel && providerAcceptsAnthropicId(activeProvider, activeModel)) {
      return { providerId: activeProvider.id, anthropicModel: activeModel }
    }
    const first = firstModelForProvider(activeProvider)
    if (first) return { providerId: activeProvider.id, anthropicModel: first }
  }

  for (const provider of settings.providers) {
    if (!providerHasCredential(provider)) continue
    const model = firstModelForProvider(provider)
    if (model) return { providerId: provider.id, anthropicModel: model }
  }

  // 若无 Claude 凭据，回退至首个已启用且至少有 1 个模型的 CLI 后端（AC-BACKEND-004）
  if (cliSettings?.backends) {
    for (const backendId of CLI_AGENT_BACKEND_IDS) {
      const config = cliSettings.backends[backendId]
      if (!config?.enabled) continue
      const models = collectCliBackendModels(config.defaultModel, config.models)
      if (models.length > 0) {
        return {
          backendId,
          providerId: backendId,
          anthropicModel: models[0],
        }
      }
    }
  }

  return undefined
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
      const cap = capabilitiesByBackend?.[backendId]
      if (cap) return cap.images
      if (isCliBackendId(backendId)) return defaultCliBackendSupportsImages(backendId)
      return false
    }
  }
  const valid = validateModelPick(settings, pick, cliSettings)
  if (!valid) return fallback
  const provider = settings.providers.find((item) => item.id === valid.providerId)
  return provider ? providerSupportsImagesForModel(provider, valid.anthropicModel, fallback) : fallback
}

export function providerAcceptsAnthropicId(provider: ClaudeAgentModelProvider, modelId: string): boolean {
  const normalized = modelId.trim()
  if (!normalized) return false
  return [
    provider.model,
    provider.defaultHaikuModel,
    provider.defaultSonnetModel,
    provider.defaultOpusModel,
  ]
    .map((value) => value.trim())
    .filter(Boolean)
    .includes(normalized)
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
  return [
    provider.model,
    provider.defaultSonnetModel,
    provider.defaultOpusModel,
    provider.defaultHaikuModel,
  ]
    .map((value) => value.trim())
    .find(Boolean) ?? ''
}

function providerMenuSubtitle(provider: ClaudeAgentModelProvider): string {
  const parts = [
    provider.name.trim() && provider.model.trim() && provider.name.trim() !== provider.model.trim()
      ? provider.name.trim()
      : '',
    provider.baseUrl.trim(),
  ].filter(Boolean)
  return parts.join(' · ')
}
