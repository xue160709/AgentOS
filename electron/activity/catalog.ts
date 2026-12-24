import { recentPage } from '../../src/recent-page'
import { hash, replySignature } from './identity'
import { join } from 'node:path'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { CLI_AGENT_BACKEND_IDS } from '../../src/claude-chat-types'
import {
  dayStart,
  periodStart,
  type ActivityPeriod,
  type RecentChat,
  type RecentPage,
  type RecentQuery,
  type ThreadActivity,
  type ToolId,
} from '../../src/cli-activity'
import { fileStamp } from './files'
import { discover, each, type Homes } from './sources'
import { readNative, readSource, resolveRollout, sourceKey, type Source } from './transcript'
import { combineSessions, summarizePeriod, summarizeReceipts, type MeasuredSession } from './summary'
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

export class ActivityCatalog {
  private sources = new Map<string, Source>()
  private visible = new Map<string, Source>()
  private unavailable = new Set<ToolId>()
  private native = new Map<string, MeasuredSession>()
  private entries: Receipt[] = []
  private ledger = summarizeReceipts([])
  private measuring?: Promise<void>
  private progress?: { complete: number; total: number }
  private scanning?: Promise<void>
  private measured = false
  private scannedAt = 0
  private complete = false
  private wantFull = false
  private cache = new Map<string, Cached>()
  private readonly cacheFile: string
  private receiptsDirty = false
  private revision = 0
  private computed = new Map<ActivityPeriod, { rev: number; day: number; value: ReturnType<typeof summarizePeriod> }>()

  constructor(
    private readonly homes: Homes,
    dir: string,
  ) {
    this.cacheFile = join(dir, 'local-activity-v2.json')
  }
  async load(ledgerPath: string) {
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
  }
  record(receipt: Receipt) {
    this.entries.push(receipt)
    this.receiptsDirty = true
    this.revision++
  }
  private receipts() {
    if (this.receiptsDirty) {
      this.ledger = summarizeReceipts(this.entries)
      this.receiptsDirty = false
    }
    return this.ledger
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
          const result = await discover(tool, this.homes[tool], recentOnly)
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
    this.revision++
  }

  list(query: RecentQuery, threads: LocalThread[]): RecentPage {
    const full = Boolean(query.search?.trim()) || (query.limit ?? 8) > 96 ||
      (query.group !== undefined && query.group !== 'none') || (query.sort !== undefined && query.sort !== 'newest')
    void this.scan(query.refresh, full)
    const { owners } = this.receipts()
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
      this.receipts().owners.has(sourceKey(source)) ||
      threads.some((t) => t.nativeKey === sourceKey(source))
    )
      return null
    return readNative(source)
  }

  async thread(row: LocalThread) {
    const summary = empty()
    if (!row.threadId || row.hidden) return summary
    const { messages, owners } = this.receipts()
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
      await scan
      try {
        const saved = JSON.parse(await readFile(this.cacheFile, 'utf8'))
        if (saved.zone === Intl.DateTimeFormat().resolvedOptions().timeZone && Array.isArray(saved.data))
          this.cache = new Map(saved.data)
      } catch {
        /* 缓存可重建 */
      }
      const next = new Map<string, Cached>()
      const sources = [...this.sources.values()].sort((a, b) => b.time - a.time)
      this.native.clear()
      // 近期会话尽量补全输入、输出和缓存。旧库可有十几万条，优先采信同日会话的原生总计。
      const detailed = new Set(sources.filter((s) => s.tool === 'codex' && s.counts).slice(0, 128))
      const byTime = sources.filter((s) => {
        // Codex 已原生索引每条会话的累计总数。同一天的老记录不必解压所有 rollout。
        if (
          s.tool === 'codex' &&
          s.counts &&
          s.start &&
          !s.forked &&
          !detailed.has(s) &&
          dayStart(s.start) === dayStart(s.time) &&
          !this.receipts().owners.has(sourceKey(s))
        ) {
          this.native.set(sourceKey(s), {
            tool: s.tool,
            project: s.project,
            time: s.time,
            daily: [{ time: dayStart(s.time), model: s.model, counts: s.counts }],
          })
          return false
        }
        return true
      })
      this.revision++
      const progress = (this.progress = { complete: sources.length - byTime.length, total: sources.length })
      await each(
        byTime,
        async (s) => {
          const key = sourceKey(s)
          const session: MeasuredSession = {
            tool: s.tool,
            project: s.project,
            time: s.time,
            daily: [],
            parentKey: s.parent ? s.tool + ':' + s.parent : undefined,
          }
          try {
            if (s.tool === 'codex') await resolveRollout(s)
            const stamp = s.stamp ?? (await fileStamp(s.root, s.file).then<string>((v) => v.size + ':' + v.time))
            const cached = this.cache.get(key)
            if (cached && cached.stamp === stamp && Array.isArray(cached.daily)) {
              session.daily = cached.daily
              session.partial = cached.partial
              s.forked ||= cached.forked
            } else {
              const r = await readSource(s, false)
              session.daily = [...r.daily.values()]
              session.partial = r.incomplete
              s.forked ||= r.source.forked
              s.model ||= r.source.model
            }
            // 已有同日原生总计时，即使文件被轮转，也别把这笔数值放到日期未知。
            next.set(key, { stamp, daily: session.daily, partial: session.partial, forked: s.forked || undefined })
          } catch {
            session.partial = true
          }
          if (!session.daily.length && s.counts && !s.forked) {
            if (s.start && dayStart(s.start) === dayStart(s.time))
              session.daily.push({ time: dayStart(s.time), model: s.model, counts: s.counts })
            else session.undated = s.counts.total
          }
          this.native.set(key, session)
          if (++progress.complete % 512 === 0) this.revision++
        },
        3,
      )
      this.cache = next
      // 仅缓存可重建的日期、型号和数值，无标题、输入、文件路径或回复。
      try {
        const temp = this.cacheFile + '.tmp'
        await writeFile(
          temp,
          JSON.stringify({ zone: Intl.DateTimeFormat().resolvedOptions().timeZone, data: [...next] }),
          { mode: 0o600 },
        )
        await rename(temp, this.cacheFile)
      } catch {
        console.warn('[activity] cache not saved')
      }
      this.measured = true
    })().finally(() => {
      this.scannedAt = Date.now()
      this.measuring = undefined
      this.progress = undefined
      this.revision++
    })
    return this.measuring
  }
  overview(period: ActivityPeriod, refresh = false) {
    if (refresh || Date.now() - this.scannedAt > 120_000) void this.scan(refresh)
    void this.measure().catch(() => console.warn('[activity] usage scan unavailable'))
    const day = dayStart(Date.now())
    const old = this.computed.get(period)
    if (!old || old.rev !== this.revision || old.day !== day) {
      const sessions = combineSessions(this.receipts().sessions, this.native)
      const value = summarizePeriod(sessions.values(), period)
      this.computed.set(period, { day, rev: this.revision, value })
    }
    return {
      ...this.computed.get(period)!.value,
      loading: Boolean(this.measuring || this.scanning),
      progress: this.progress,
      unavailable: [...this.unavailable],
    }
  }
}
