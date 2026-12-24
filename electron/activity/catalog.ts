import { recentPage } from '../../src/recent-page'
import { hash, replySignature } from './identity'
import { join } from 'node:path'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { CLI_AGENT_BACKEND_IDS } from '../../src/claude-chat-types'
import {
  dayStart,
  periodStart,
  periods,
  type UsageOverview,
  type ActivityPeriod,
  type RecentChat,
  type RecentPage,
  type RecentQuery,
  type ThreadActivity,
  type ToolId,
} from '../../src/cli-activity'
import { fileStamp } from './files'
import { discover, each, indexStamp, type Homes } from './sources'
import { codexBaseline, readNative, readSource, resolveRollout, sourceKey, type Source } from './transcript'
import {
  combineSessions,
  summarizePeriod,
  createPeriodSummary,
  createReceiptLedger,
  type MeasuredSession,
} from './summary'
import { sumTokens, type Receipt } from './usage'

export type LocalThread = RecentChat & {
  nativeKey?: string
  hidden?: boolean
  assistants?: string[]
  signatures?: string[]
  withAgents?: string[]
}
type Cached = { stamp: string; forked?: boolean; daily: MeasuredSession['daily']; partial?: boolean }
const empty = (): ThreadActivity => ({ messages: {} })

// 缓存命中共享 daily 引用。仅目录总计和缺失文件的兜底值需要逐项比较。
function sameMeasurement(old: MeasuredSession | undefined, current: MeasuredSession) {
  if (
    !old ||
    old.time !== current.time ||
    old.project !== current.project ||
    old.parentKey !== current.parentKey ||
    old.partial !== current.partial ||
    old.undated !== current.undated
  )
    return false
  if (old.daily === current.daily) return true
  if (old.daily.length !== current.daily.length) return false
  return old.daily.every((day, i) => {
    const next = current.daily[i]
    return day.time === next.time && day.model === next.model && day.counts.total === next.counts.total
  })
}

// 旧版只有字节数和毫秒时间。首次命中后随下一次保存升级为精确标记。
function matchesStamp(cached: Cached, stamp: string) {
  if (cached.stamp === stamp) return true
  if (!/^\d+:\d+$/.test(cached.stamp)) return false
  const [size, time] = stamp.split(':')
  return cached.stamp === size + ':' + Math.floor(Number(time))
}

export class ActivityCatalog {
  private indexes = new Map<ToolId, string>()
  private sources = new Map<string, Source>()
  private visible = new Map<string, Source>()
  private unavailable = new Set<ToolId>()
  private native = new Map<string, MeasuredSession>()
  private ledger = createReceiptLedger()
  private restored?: Promise<void>
  private snapshot?: { day: number; values: Record<ActivityPeriod, UsageOverview> }
  private readonly scope: string
  private published = false
  private pendingUsage?: Map<string, MeasuredSession>
  private preview?: {
    period: ActivityPeriod
    day: number
    revision: number
    summary: ReturnType<typeof createPeriodSummary>
  }
  private diskDigest?: string
  private savedRevision = -1
  private savedDay = 0
  private measuring?: Promise<void>
  private progress?: { complete: number; total: number }
  private scanning?: Promise<void>
  private measured = false
  private scannedAt = 0
  private complete = false
  private wantFull = false
  private baselines = new Map<string, number>()
  private legacyCounters = false
  private cache = new Map<string, Cached>()
  private readonly cacheFile: string
  private revision = 0
  private computed = new Map<ActivityPeriod, { rev: number; day: number; value: ReturnType<typeof summarizePeriod> }>()

  constructor(
    private readonly homes: Homes,
    dir: string,
  ) {
    this.cacheFile = join(dir, 'local-activity-v2.json')
    this.scope = hash(JSON.stringify(CLI_AGENT_BACKEND_IDS.map((tool) => homes[tool])))
  }
  private restore() {
    return (this.restored ??= this.readCache())
  }
  private async readCache() {
    try {
      const raw = await readFile(this.cacheFile, 'utf8')
      const saved = JSON.parse(raw)
      if (
        saved.zone !== Intl.DateTimeFormat().resolvedOptions().timeZone ||
        (saved.scope !== undefined && saved.scope !== this.scope)
      )
        return
      const cache = new Map<string, Cached>(saved.data)
      this.legacyCounters = saved.counterVersion !== 2
      for (const item of cache.values()) {
        if (
          !Array.isArray(item.daily) ||
          !item.daily.every((d) => Number.isFinite(d.time) && Number.isSafeInteger(d.counts?.total))
        )
          return
      }
      if (saved.counterVersion === 2 && Array.isArray(saved.baselines)) {
        this.baselines = new Map(saved.baselines)
      } else {
        // 旧版把部分分页会话的父线程累计量计入了首轮。只作废相关工具的旧计量。
        for (const [key, item] of cache) {
          if (key.startsWith('codex:') && item.forked) cache.delete(key)
        }
      }
      this.diskDigest = hash(raw)
      this.cache = cache
      const snapshot = saved.snapshot
      if (
        saved.counterVersion === 2 &&
        saved.scope === this.scope &&
        snapshot?.day === dayStart(Date.now()) &&
        periods.every((p) => {
          const v = snapshot.values?.[p]
          return (
            v?.tools &&
            v.known &&
            Array.isArray(v.days) &&
            Array.isArray(v.models) &&
            Array.isArray(v.projects) &&
            (v.total === undefined || Number.isSafeInteger(v.total.total))
          )
        })
      )
        this.snapshot = snapshot
    } catch {
      // 旧版或中断的缓存不影响原始记录。
    }
  }
  async load(ledgerPath: string) {
    const restoring = this.restore()
    try {
      const lines = (await readFile(ledgerPath, 'utf8')).split('\n')
      for (const line of lines) {
        if (!line) continue
        try {
          const r = JSON.parse(line) as Receipt
          if (
            CLI_AGENT_BACKEND_IDS.includes(r.tool) &&
            typeof r.threadId === 'string' &&
            typeof r.session === 'string' &&
            Array.isArray(r.samples) &&
            r.samples.every((s) => s?.counts && Number.isSafeInteger(s.counts.total))
          )
            this.record(r)
        } catch {
          /* 忽略中断写入的单行 */
        }
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[activity] ledger unavailable')
    }
    await restoring
  }
  record(receipt: Receipt) {
    if (this.ledger.append(receipt)) this.revision++
  }

  scan(force = false, full = true) {
    if (this.scanning) {
      this.wantFull ||= full
      return this.scanning
    }
    if (this.measuring || (!force && (this.complete || !full) && Date.now() - this.scannedAt < 120_000))
      return this.measuring
    this.measured = false
    this.wantFull = full
    const extend = !force && this.scannedAt && Date.now() - this.scannedAt < 120_000
    this.scanning = (async () => {
      await this.discoverAll(!full, Boolean(extend))
      this.complete = full
      if (!full && this.wantFull) {
        await this.discoverAll(false, true)
        this.complete = true
      }
    })().finally(() => {
      this.scannedAt = Date.now()
      this.scanning = undefined
    })
    return this.scanning
  }
  private async discoverAll(recentOnly: boolean, extend: boolean) {
    if (!extend) this.unavailable.clear()
    // 各来源独立发布，某个工具损坏不能拖垮其他工具。只把可信目录中枚举到的主会话加入可打开映射。
    await Promise.all(
      CLI_AGENT_BACKEND_IDS.map(async (tool) => {
        if (extend && tool !== 'codex') return
        try {
          const stamp = await indexStamp(tool, this.homes[tool])
          // 首屏索引不完整，展开或统计时必须升级到完整索引。
          const version = stamp && stamp + (tool === 'codex' && recentOnly ? ':recent' : ':full')
          if (version && this.indexes.get(tool) === version) return
          this.indexes.delete(tool)
          const result = await discover(tool, this.homes[tool], recentOnly, this.sources)
          if (version && !result.partial) this.indexes.set(tool, version)
          this.unavailable.delete(tool)
          if (result.partial) this.unavailable.add(tool)
          for (const [key, source] of this.sources) if (source.tool === tool) this.sources.delete(key)
          for (const [key, source] of this.visible) if (source.tool === tool) this.visible.delete(key)
          for (const source of result.sources) {
            const key = sourceKey(source)
            this.sources.set(key, source)
            if (!source.parent && !source.hidden) this.visible.set(hash(key), source)
          }
        } catch {
          this.unavailable.add(tool)
          console.warn('[activity] index unavailable', tool)
        }
      }),
    )
  }

  list(query: RecentQuery, threads: LocalThread[]): RecentPage {
    const full = Boolean(query.search?.trim()) || (query.limit ?? 8) > 96 ||
      (query.group !== undefined && query.group !== 'none') || (query.sort !== undefined && query.sort !== 'newest')
    void this.scan(query.refresh, full)
    const { owners } = this.ledger
    const linked = new Set(threads.map((t) => t.nativeKey).filter(Boolean))
    const now = Date.now()
    const start = periodStart(query.period ?? 'all', now)
    const term = (query.search ?? '').trim().toLowerCase()
    const limit = query.limit ?? 8
    const rows: RecentChat[] = []
    const matches = (tool: ToolId | undefined, updated: number, title: string, project: string, model: string) =>
      updated >= start &&
      (!query.tool || tool === query.tool) &&
      (!term || [title, project, model].some((s) => s.toLowerCase().includes(term)))
    for (const t of threads) {
      if (
        t.hidden ||
        (t.nativeKey && this.sources.get(t.nativeKey)?.parent) ||
        !matches(t.tool, t.updatedAt, t.title, t.project, t.model)
      )
        continue
      const { key, title, project, model, updatedAt, tool, threadId } = t
      rows.push({ key, title, project, model, updatedAt, tool, threadId })
    }
    for (const [key, s] of this.visible) {
      if (!matches(s.tool, s.time, s.title, s.project, s.model)) continue
      const nativeKey = sourceKey(s)
      if (linked.has(nativeKey) || owners.has(nativeKey)) continue
      rows.push({ key, title: s.title, project: s.project, updatedAt: s.time, model: s.model, tool: s.tool })
    }
    const page = recentPage(rows, query, limit, now)
    return {
      ...page,
      loading: Boolean(this.scanning),
      unavailable: [...this.unavailable],
    }
  }

  async read(key: string, threads: LocalThread[]) {
    // 空闲后工作线程会被回收。保留在侧栏中的旧标识仍须经过原生索引重新核准。
    if (!this.scannedAt) await this.scan(false, false)
    if (!this.visible.has(key) && !this.complete) await this.scan()
    const source = this.visible.get(key)
    if (
      !source ||
      source.parent ||
      source.hidden ||
      this.ledger.owners.has(sourceKey(source)) ||
      threads.some((t) => t.nativeKey === sourceKey(source))
    )
      return null
    return readNative(source)
  }

  async thread(row: LocalThread) {
    const summary = empty()
    if (!row.threadId || row.hidden) return summary
    const { messages, owners } = this.ledger
    const linked = messages.get(row.threadId)
    for (const [id, counts] of linked ?? []) {
      if (row.assistants && !row.assistants.includes(id)) continue
      summary.messages[id] = counts
      summary.total = sumTokens(summary.total, counts)
    }
    if (!row.nativeKey || !row.assistants?.length) return summary
    const complete = row.assistants.every((id) => summary.messages[id])
    if (complete && !row.signatures) return summary
    if (!this.scannedAt) await this.scan(false, false)
    if (!this.complete && row.nativeKey.startsWith('codex:') && !this.sources.has(row.nativeKey) && !complete)
      await this.scan()
    const source = this.sources.get(row.nativeKey)
    if (
      !source ||
      source.hidden ||
      source.parent ||
      (owners.has(row.nativeKey) && owners.get(row.nativeKey) !== row.threadId)
    )
      return summary
    const recover =
      source.children?.length &&
      (row.assistants.some((id) => !row.withAgents?.includes(id)) ||
        source.children.some((child) => !owners.has(sourceKey(child))))
    if (complete && !recover) return summary
    try {
      const native = await readNative(source)
      const replies = native.items.filter((i) => i.type === 'message' && i.role === 'assistant')
      // 编辑、截断和切换后端时不能仅按序号猜测回复归属。
      if (
        !row.signatures ||
        replies.length !== row.assistants.length ||
        replies.some(
          (msg, i) =>
            msg.type !== 'message' || !msg.content.trim() || replySignature(msg.content) !== row.signatures![i],
        )
      )
        return summary
      replies.forEach((message, i) => {
        const id = row.assistants![i],
          counts = native.messages[message.id]
        if (counts && counts.total >= (summary.messages[id]?.total ?? 0)) summary.messages[id] = counts
        if (row.withAgents?.includes(id) || !id.startsWith('assistant-')) return
        const requestId = id.slice('assistant-'.length)
        const agents = native.items.flatMap((item) =>
          item.type === 'subagent' && 'assistant-' + item.requestId === message.id
            ? [{ ...item, id: 'agent:' + requestId + ':restored-' + item.agentKey, requestId }]
            : [],
        )
        if (agents.length) (summary.agents ??= {})[id] = agents
      })
      summary.total = Object.values(summary.messages).reduce<typeof summary.total>(
        (sum, value) => sumTokens(sum, value),
        undefined,
      )
      if (native.total && native.total.total > (summary.total?.total ?? 0)) summary.total = native.total
    } catch {
      /* 原文件已清理时仍能查看应用记录 */
    }
    return summary
  }

  async measure() {
    if (this.measuring) return this.measuring
    if (this.measured) return
    const scan = this.scan()
    this.measuring = (async () => {
      await Promise.all([scan, this.restore()])
      const next = new Map<string, Cached>()
      const native = new Map<string, MeasuredSession>()
      const sources = [...this.sources.values()].sort((a, b) => b.time - a.time)
      let changed = !this.published || sources.length !== this.native.size
      if (!this.published) this.pendingUsage = native
      const publishSession = (key: string, session: MeasuredSession) => {
        const old = this.native.get(key)
        if (!changed && !sameMeasurement(old, session)) changed = true
        native.set(key, session)
        if (this.preview && !this.coveredByReceipt(key, session)) this.preview.summary.include(session)
      }
      // 近期会话尽量补全输入、输出和缓存。旧库可有十几万条，优先采信同日会话的原生总计。
      const detailed = new Set(sources.filter((s) => s.tool === 'codex' && s.counts).slice(0, 128))
      const progress = (this.progress = { complete: 0, total: sources.length })
      const baselines = new Map<string, number>()
      await each(
        sources,
        async (s) => {
          const key = sourceKey(s)
          if (
            s.tool === 'codex' &&
            s.counts &&
            s.start &&
            !s.forked &&
            !detailed.has(s) &&
            dayStart(s.start) === dayStart(s.time) &&
            !this.ledger.owners.has(key)
          ) {
            // 分页索引的 user 记录也可能是分支。基线由原生会话 ID 确定，后续只读索引总量。
            const offset = s.paginated
              ? (this.baselines.get(key) ?? (await codexBaseline(s).catch(() => undefined)))
              : 0
            const known =
              offset !== undefined && Number.isSafeInteger(offset) && offset >= 0 && offset <= s.counts.total
            if (s.paginated && known) baselines.set(key, offset)
            const counts = known && offset ? { total: s.counts.total - offset } : s.counts
            publishSession(key, {
              tool: s.tool,
              project: s.project,
              time: s.time,
              daily: known ? [{ time: dayStart(s.time), model: s.model, counts }] : [],
              partial: known ? undefined : true,
            })
            progress.complete++
            return
          }
          const session: MeasuredSession = {
            tool: s.tool,
            project: s.project,
            time: s.time,
            daily: [],
            parentKey: s.parent ? s.tool + ':' + s.parent : undefined,
          }
          try {
            if (s.tool === 'codex') await resolveRollout(s)
            const stamp = s.stamp ?? (await fileStamp(s.root, s.file)).stamp
            const cached = this.cache.get(key)
            const cachedUsage = !(this.legacyCounters && s.paginated) && cached
            if (cachedUsage && matchesStamp(cachedUsage, stamp)) {
              session.daily = cachedUsage.daily
              session.partial = cachedUsage.partial
              s.forked ||= cachedUsage.forked
            } else {
              changed = true
              const r = await readSource(s, false)
              session.daily = [...r.daily.values()]
              session.partial = r.incomplete
              s.forked ||= r.source.forked
              s.model ||= r.source.model
            }
            // 已有同日原生总计时，即使文件被轮转，也别把这笔数值放到日期未知。
            next.set(
              key,
              cachedUsage && cachedUsage.stamp === stamp
                ? cachedUsage
                : { stamp, daily: session.daily, partial: session.partial, forked: s.forked || undefined },
            )
          } catch {
            session.partial = true
          }
          if (!session.daily.length && s.counts && !s.forked && !s.paginated) {
            if (s.start && dayStart(s.start) === dayStart(s.time))
              session.daily = [{ time: dayStart(s.time), model: s.model, counts: s.counts }]
            else session.undated = s.counts.total
          }
          publishSession(key, session)
          progress.complete++
        },
        3,
      )
      this.pendingUsage = undefined
      this.preview = undefined
      this.native = native
      this.published = true
      this.measured = true
      this.snapshot = undefined
      if (changed || next.size !== this.cache.size) this.revision++
      this.legacyCounters = false
      this.baselines = baselines
      this.cache = next
      const now = Date.now()
      const day = dayStart(now)
      const revision = this.revision
      if (revision === this.savedRevision && day === this.savedDay) return
      const sessions = combineSessions(this.ledger.sessions, native)
      const values = {} as Record<ActivityPeriod, UsageOverview>
      for (const period of periods) {
        const value = summarizePeriod(sessions.values(), period, now)
        this.computed.set(period, { rev: revision, day, value })
        // 项目名仅供当前工作线程展示，不写入本地快照。
        values[period] = { ...value, projects: [] }
      }
      try {
        const temp = this.cacheFile + '.tmp'
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
        const payload = JSON.stringify({
          zone,
          scope: this.scope,
          counterVersion: 2,
          baselines: [...baselines],
          data: [...next].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
          snapshot: { day, values },
        })
        const digest = hash(payload)
        if (digest !== this.diskDigest) {
          await writeFile(temp, payload, { mode: 0o600 })
          await rename(temp, this.cacheFile)
          this.diskDigest = digest
        }
        this.savedRevision = revision
        this.savedDay = day
      } catch {
        console.warn('[activity] cache not saved')
      }
    })().finally(() => {
      this.scannedAt = Date.now()
      this.measuring = undefined
      this.pendingUsage = undefined
      this.preview = undefined
      this.progress = undefined
    })
    return this.measuring
  }
  // 扫描中先采用应用收据，避免把已包含的 Claude 子任务再加一次。完成后统一择优。
  private coveredByReceipt(key: string, session: MeasuredSession) {
    const owner = session.tool === 'claude-code' && session.parentKey ? session.parentKey : key
    const app = this.ledger.sessions.get(owner)
    return Boolean(app?.daily.length || app?.undated)
  }
  overview(period: ActivityPeriod, refresh = false) {
    if (refresh || Date.now() - this.scannedAt > 120_000) void this.scan(refresh)
    void this.measure().catch(() => console.warn('[activity] usage scan unavailable'))
    const day = dayStart(Date.now())
    if (this.snapshot?.day === day && this.measuring) {
      return {
        ...this.snapshot.values[period],
        preview: 'previous' as const,
        loading: true,
        progress: this.progress,
        unavailable: [...this.unavailable],
      }
    }
    if (this.pendingUsage) {
      if (this.preview?.period !== period || this.preview.day !== day || this.preview.revision !== this.revision) {
        const summary = createPeriodSummary(period, Date.now())
        for (const session of this.ledger.sessions.values()) summary.include(session)
        for (const [key, session] of this.pendingUsage) {
          if (!this.coveredByReceipt(key, session)) summary.include(session)
        }
        this.preview = { period, day, revision: this.revision, summary }
      }
      return {
        ...this.preview.summary.value(),
        preview: 'partial' as const,
        loading: true,
        progress: this.progress,
        unavailable: [...this.unavailable],
      }
    }
    const old = this.computed.get(period)
    if (!old || old.rev !== this.revision || old.day !== day) {
      const sessions = combineSessions(this.ledger.sessions, this.native)
      const value = summarizePeriod(sessions.values(), period)
      this.computed.set(period, { day, rev: this.revision, value })
    }
    return {
      ...this.computed.get(period)!.value,
      preview: this.measuring ? (this.published ? ('previous' as const) : ('partial' as const)) : undefined,
      loading: Boolean(this.measuring || this.scanning),
      progress: this.progress,
      unavailable: [...this.unavailable],
    }
  }
}
