import {
  dayStart,
  periodStart,
  tokenDimensions,
  type ActivityPeriod,
  type Tokens,
  type ToolId,
  type UsageOverview,
} from '../../src/cli-activity'
import { difference, sumTokens, type Receipt } from './usage'
import type { Daily } from './transcript'

export type MeasuredSession = {
  tool: ToolId
  project: string
  time: number
  daily: Daily[]
  partial?: boolean
  undated?: number
  parentKey?: string
}
export type MessageTotals = Map<string, Map<string, Tokens>>

// 一次回复会出现多条快照。基线属于具体工具、原生会话和计数器，不随界面切换或重启而重置。
export function createReceiptLedger() {
  const sessions = new Map<string, MeasuredSession>()
  const messages: MessageTotals = new Map()
  const owners = new Map<string, string>()
  const counters = new Map<string, Tokens>()
  const seen = new Set<string>()
  const requests = new Set<string>()
  function append(r: Receipt) {
    const root = r.tool + ':' + r.session
    const requestKey = root + '/' + r.requestId
    if (requests.has(requestKey)) return false
    requests.add(requestKey)
    owners.set(root, r.threadId)
    if (!sessions.has(root)) sessions.set(root, { tool: r.tool, project: r.project, time: r.time, daily: [] })
    const thread = messages.get(r.threadId) ?? new Map<string, Tokens>()
    messages.set(r.threadId, thread)
    for (const sample of r.samples) {
      const key = r.tool + ':' + sample.session
      const session: MeasuredSession = sessions.get(key) ?? {
        tool: r.tool,
        project: r.project,
        time: r.time,
        daily: [],
      }
      sessions.set(key, session)
      owners.set(key, r.threadId)
      session.time = Math.max(session.time, r.time)
      const id = key + '/' + sample.key
      const previous = counters.get(id)
      if (!sample.cumulative && seen.has(id)) continue
      seen.add(id)
      let counts: Tokens | undefined = sample.counts
      if (sample.cumulative) {
        // An older sample may arrive after a newer snapshot. It is incomplete
        // evidence, not a new baseline for the next charge.
        if (!previous || sample.counts.total >= previous.total) counters.set(id, sample.counts)
        if (!previous && r.resumed && key === root) {
          // 首次看到的续聊总数包含旧轮次。可计入全部时间，不能挪到今天或某条消息。
          session.undated = (session.undated ?? 0) + sample.counts.total
          continue
        }
        counts = difference(sample.counts, previous)
      }
      if (!counts) {
        session.partial = true
        continue
      }
      if (!counts.total) continue
      thread.set(r.assistantId, sumTokens(thread.get(r.assistantId), counts))
      session.daily.push({ time: dayStart(r.time), model: sample.model || r.model, counts })
    }
    return true
  }
  return { sessions, messages, owners, append }
}

export function summarizeReceipts(records: Receipt[]) {
  const { append, ...result } = createReceiptLedger()
  for (const record of records) append(record)
  return result
}

export function combineSessions(ledger: Map<string, MeasuredSession>, native: Map<string, MeasuredSession>) {
  const combined = new Map(ledger)
  const total = (s: MeasuredSession) => s.daily.reduce((n, d) => n + d.counts.total, s.undated ?? 0)
  // Claude Code 的 result.modelUsage 已汇总主子调用，原生 JSONL 则逐文件分开。
  // 以一个主会话及其全部子文件为单位二选一，不能为每个文件单独选择较大的数。
  const childTokens = new Map<string, number>()
  for (const child of native.values()) {
    if (child.tool === 'claude-code' && child.parentKey && ledger.has(child.parentKey)) {
      childTokens.set(child.parentKey, (childTokens.get(child.parentKey) ?? 0) + total(child))
    }
  }
  const preferApp = new Set<string>()
  for (const [key, children] of childTokens) {
    const app = ledger.get(key)!
    const main = native.get(key)
    const family = children + (main ? total(main) : 0)
    if (total(app) > family || (total(app) === family && !app.undated && !app.partial)) preferApp.add(key)
    else combined.delete(key)
  }
  for (const [key, item] of native) {
    if (preferApp.has(item.parentKey ?? key)) continue
    const app = childTokens.has(key) ? undefined : ledger.get(key)
    // 相同原生会话只能选择一种来源。完整历史优先，尾部未落盘时保留较完整的应用记录。
    if (app && (app.daily.length || app.undated)) {
      if (!item.daily.length || total(app) > total(item)) continue
      if (total(app) === total(item) && !app.undated && !app.partial && !item.daily[0].counts.input) continue
    }
    combined.set(key, item)
  }
  return combined
}

export function summarizePeriod(
  sessions: Iterable<MeasuredSession>,
  period: ActivityPeriod,
  now = Date.now(),
): UsageOverview {
  const summary = createPeriodSummary(period, now)
  for (const session of sessions) summary.include(session)
  return summary.value()
}

// 首次扫描只累加新完成的会话，轮询时只整理日期与排行榜。
export function createPeriodSummary(period: ActivityPeriod, now: number) {
  const start = periodStart(period, now)
  const result: UsageOverview = {
    tools: {},
    known: {},
    days: [],
    models: [],
    projects: [],
    unknown: 0,
    partial: 0,
    undated: 0,
    loading: false,
    unavailable: [],
  }
  const projects = new Map<string, Tokens>(),
    models = new Map<string, Tokens>(),
    days = new Map<number, number>()
  const top = (groups: Map<string, Tokens>) =>
    [...groups]
      .map(([name, counts]) => ({ name, counts }))
      .sort((a, b) => b.counts.total - a.counts.total)
      .slice(0, 10)
  function include(s: MeasuredSession) {
    if (s.time < start && !s.daily.some((d) => d.time >= start)) return
    if (!s.daily.length && !s.undated) result.unknown++
    if (s.partial) result.partial++
    if (s.undated) result.undated += s.undated
    const add = (counts: Tokens) => {
      result.total = sumTokens(result.total, counts)
      result.tools[s.tool] = sumTokens(result.tools[s.tool], counts)
      const known: Omit<Tokens, 'total'> = (result.known[s.tool] ??= {})
      for (const key of tokenDimensions) {
        if (counts[key] !== undefined) known[key] = (known[key] ?? 0) + counts[key]!
      }
      if (s.project) projects.set(s.project, sumTokens(projects.get(s.project), counts))
    }
    if (!start && s.undated) add({ total: s.undated })
    for (const day of s.daily) {
      if (day.time < start || day.time > now) continue
      add(day.counts)
      if (day.model) models.set(day.model, sumTokens(models.get(day.model), day.counts))
      days.set(day.time, (days.get(day.time) ?? 0) + day.counts.total)
    }
  }
  function value(): UsageOverview {
    return {
      ...result,
      tools: { ...result.tools },
      known: structuredClone(result.known),
      days: [...days].sort(([a], [b]) => a - b).map(([date, total]) => ({ date, total })),
      models: top(models),
      projects: top(projects),
    }
  }
  return { include, value }
}
