import type { ChatModelPick, CliAgentBackendSettings } from './claude-chat-types'

// 省略即“跟随工具”，off / none 则是用户显式关闭。协议值不转换成通用 1–5 分。
export const effortLevels = [
  'off',
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'persistent',
] as const
export type ReasoningEffort = (typeof effortLevels)[number]
export type EffortCatalog = Record<string, ReasoningEffort[]>
export function isEffort(value: unknown): value is ReasoningEffort {
  return typeof value === 'string' && (effortLevels as readonly string[]).includes(value)
}

export function cleanEffortCatalog(raw: unknown): EffortCatalog | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return
  const entries = Object.entries(raw)
    .slice(0, 512)
    .filter(([k, v]) => /^[a-z0-9][\w.:/-]{0,159}$/i.test(k) && Array.isArray(v))
  return Object.fromEntries(
    entries.map(([key, options]) => [key, effortLevels.filter((k) => (options as unknown[]).includes(k))]),
  )
}

export function effortField(raw: unknown): Pick<ChatModelPick, 'reasoningEffort'> {
  return isEffort(raw) ? { reasoningEffort: raw } : {}
}

// agy models 列出完整变体，ACP 暴露模型系列和独立的 thought_level。
// 仅识别已知后缀，绝不裁剪其他 CLI 或任意第三方模型名。
export function agyVariant(model: string) {
  const match = /^(.+)-(none|low|medium|high|xhigh|max)$/.exec(model)
  return match ? { family: match[1], effort: match[2] as ReasoningEffort } : { family: model, effort: undefined }
}

export function availableEfforts(pick?: ChatModelPick, settings?: CliAgentBackendSettings): ReasoningEffort[] {
  if (!pick) return []
  const model = pick.anthropicModel
  switch (pick.backendId ?? 'claude-code') {
    case 'claude-code':
      if (/\bhaiku\b/i.test(model)) return []
      if (/\bopus\b/i.test(model)) return ['low', 'medium', 'high', 'xhigh', 'max']
      if (/\bsonnet\b/i.test(model)) return ['low', 'medium', 'high', 'xhigh']
      // 兼容账号只开放 CLI 基础档，不推断供应商私有扩展。
      return ['low', 'medium', 'high']
    case 'codex': {
      const catalog = settings?.backends.codex?.reasoningEfforts
      if (catalog && Object.hasOwn(catalog, model)) return catalog[model]
      if (/^gpt-5\.[2-9]/.test(model)) return ['low', 'medium', 'high', 'xhigh']
      if (/^(?:gpt-5\b|o[134]\b)/.test(model)) return ['low', 'medium', 'high']
      return []
    }
    case 'deepseek-harness':
      return pick.providerId === 'deepseek-harness' && /^deepseek-/i.test(model) ? ['off', 'low', 'high', 'max'] : []
    case 'antigravity': {
      const { family, effort } = agyVariant(model)
      const variants = new Set(
        [...(settings?.backends.antigravity?.models ?? []), ...(settings?.backends.antigravity?.discoveredModels ?? [])]
          .map(agyVariant)
          .filter((v) => v.family === family)
          .map((v) => v.effort),
      )
      variants.delete(undefined)
      if (effort) variants.add(effort)
      if (variants.size > 1) return effortLevels.filter((value) => variants.has(value))
      if (/^(gemini-4-(?:neon|hydrogen)|gemini-helium)$/.test(family)) return ['low', 'medium', 'high', 'xhigh']
      if (/^(gemini-4-carbon|claude-(opus|sonnet)-5-5)$/.test(family)) return ['low', 'medium', 'high']
      return effort ? [effort] : []
    }
    default:
      return []
  }
}
