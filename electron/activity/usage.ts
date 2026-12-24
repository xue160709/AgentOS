import { tokenDimensions as keys, type Tokens, type ToolId } from '../../src/cli-activity'

export type Sample = { session: string; model: string; key: string; cumulative?: boolean; counts: Tokens }
export type Receipt = {
  tool: ToolId
  threadId: string
  requestId: string
  assistantId: string
  session: string
  resumed: boolean
  model: string
  project: string
  time: number
  samples: Sample[]
}

export function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

export function normalizeTokens(tool: ToolId, data: unknown): Tokens | undefined {
  if (!data || typeof data !== 'object') return
  const u = data as Record<string, unknown>
  const read = count(
    u.cachedInputTokens ??
      u.cached_input_tokens ??
      u.cacheReadInputTokens ??
      u.cache_read_input_tokens ??
      u.cacheReadTokens ??
      u.cache_read_tokens ??
      u.cachedReadTokens ??
      u.cachedTokens,
  )
  const write = count(
    u.cacheWriteInputTokens ??
      u.cache_write_input_tokens ??
      u.cacheCreationInputTokens ??
      u.cache_creation_input_tokens ??
      u.cacheWriteTokens ??
      u.cache_write_tokens,
  )
  const reasoning = count(
    u.reasoningOutputTokens ?? u.reasoning_output_tokens ?? u.thinking_tokens ?? u.thinkingTokens ?? u.reasoningTokens,
  )
  const rawInput = count(u.inputTokens ?? u.input_tokens)
  const output = count(u.outputTokens ?? u.output_tokens)
  // Codex 的输入已含命中。agy 的 PLANNER_RESPONSE.input_tokens 仅为未命中部分，
  // 与同轮 ACP 总数核对时需计入 cache_read_tokens。显式 total 始终优先。
  const reported = count(u.totalTokens ?? u.total_tokens)
  const includesCache =
    tool === 'codex' ||
    (reported !== undefined && output !== undefined && rawInput !== undefined && rawInput + output === reported)
  const input = rawInput === undefined ? undefined : rawInput + (!includesCache ? (read ?? 0) + (write ?? 0) : 0)
  const total = reported ?? (input !== undefined && output !== undefined ? count(input + output) : undefined)
  if (total === undefined) return
  if (input !== undefined && output !== undefined && input + output !== total) return { total }
  return { total, input, output, read, write, reasoning }
}

// 只合并两个来源都提供的维度。仅有总数的老记录不能伪装成输入/输出都是零。
export function sumTokens(a: Tokens | undefined, b: Tokens): Tokens {
  if (!a) return { ...b }
  const result: Tokens = { total: a.total + b.total }
  for (const key of keys) if (a[key] !== undefined && b[key] !== undefined) result[key] = a[key]! + b[key]!
  return result
}
export function difference(current: Tokens, previous?: Tokens): Tokens | undefined {
  if (!previous) return current
  if (current.total < previous.total) return
  const result: Tokens = { total: current.total - previous.total }
  for (const key of keys) {
    const a = current[key],
      b = previous[key]
    if (a !== undefined && b !== undefined && a >= b) result[key] = a - b
  }
  return result
}
export function collapseSamples(samples: Sample[]) {
  const unique = new Map<string, Sample>()
  for (const sample of samples) {
    const key = JSON.stringify([sample.session, sample.key])
    const previous = unique.get(key)
    if (!previous || previous.counts.total <= sample.counts.total) unique.set(key, sample)
  }
  return [...unique.values()]
}

export function reportUsage(
  report: ((sample: Sample) => void) | undefined,
  tool: ToolId,
  data: unknown,
  session: string,
  key: string,
  model: string,
  cumulative = false,
) {
  if (!report || !session || !key) return
  const counts = normalizeTokens(tool, data)
  if (counts) report({ session, key, model, counts, cumulative })
}
