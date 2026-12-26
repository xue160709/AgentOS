// Adapted from IntelligentOS-APP agentos/ui/model/review-display.ts (MIT).
import type { Attributes } from '../../ui/client/types'
const ORIGINAL_PREFIXES = ['raw/', 'wiki/sources/', 'researchOS/sources/']
const RECEIPT_RE = /^researchOS\/missions\/[^/]+\/receipts\/[^/]+\.json$/
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const EMBED_DATE_RE = /(?<!\d)(\d{4}-\d{2}-\d{2})(?!\d)/
const STOPPED_SET = new Set([
  'stopped',
  'paused',
  'suspended',
  'halted',
  'inactive',
  'terminated',
  '已停止',
  '停止',
])
const RETIRED_SET = new Set(['retired', 'archived', 'deprecated', 'closed', 'obsolete', '已退役', '退役'])

const isDate = (v: unknown): v is string =>
  typeof v === 'string' &&
  ISO_DATE_RE.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v
const beijingToday = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)

export function reviewDisplay({
  originals = [],
  judgments = [],
  review_dates = [],
  today,
}: { originals?: Attributes[]; judgments?: Attributes[]; review_dates?: string[]; today?: string } = {}) {
  const currentDay = isDate(today) ? today : beijingToday()
  const extOriginals = []
  const receipts = []
  const unclassified = []
  let verifiedCount = 0

  for (const item of Array.isArray(originals) ? originals : []) {
    const p = typeof item?.path === 'string' ? item.path : ''
    if (
      p.includes('\\') ||
      p.split('/').some((part) => !part || part === '.' || part === '..') ||
      p.startsWith('raw/lists/')
    ) {
      unclassified.push(item)
    } else if (ORIGINAL_PREFIXES.some((prefix) => p.startsWith(prefix))) {
      extOriginals.push(item)
      if (
        item?.status === 'verified' &&
        item?.readable === true &&
        typeof item?.href === 'string' &&
        item.href.trim() !== ''
      ) {
        verifiedCount += 1
      }
    } else if (RECEIPT_RE.test(p)) {
      receipts.push(item)
    } else {
      unclassified.push(item)
    }
  }

  const entries = []
  const seenIds = new Set()
  const counts = {
    overdue: 0,
    dueToday: 0,
    upcoming: 0,
    conditional: 0,
    reviewed: 0,
    unscheduled: 0,
    stopped: 0,
    retired: 0,
    pendingVerify: 0,
  }
  let earliestUpcoming = ''
  let seq = 0

  for (const j of Array.isArray(judgments) ? judgments : []) {
    const id = typeof j?.id === 'string' ? j.id.trim() : ''
    if (id) {
      if (seenIds.has(id)) continue
      seenIds.add(id)
    }
    const title = (typeof j?.headline === 'string' && j.headline.trim()) || id || '未命名'
    const next = isDate(j?.next_review) ? j.next_review : ''
    const last = isDate(j?.last_reviewed) ? j.last_reviewed : ''
    const wake = typeof j?.wake_event === 'string' ? j.wake_event.trim() : ''
    const lc = typeof j?.lifecycle === 'string' ? j.lifecycle.trim().toLowerCase() : ''
    const lastPart = last ? `上次已复查 ${last}` : ''
    const wakePart = wake ? `条件触发 · ${wake}` : ''

    if (RETIRED_SET.has(lc) || STOPPED_SET.has(lc)) {
      const retired = RETIRED_SET.has(lc)
      counts[retired ? 'retired' : 'stopped'] += 1
      entries.push({
        rank: 6,
        date: '',
        seq: seq++,
        text: `${title} · ${[retired ? '已退役' : '已停止', lastPart].filter(Boolean).join(' · ')}`,
      })
      continue
    }

    const reviewedPast = Boolean(next && next <= currentDay && last && last >= next)
    if (next && !reviewedPast && next < currentDay) {
      counts.overdue += 1
      entries.push({
        rank: 0,
        date: next,
        seq: seq++,
        text: `${title} · ${[`已过计划日且未复核（原计划 ${next}）`, lastPart, wakePart].filter(Boolean).join(' · ')}`,
      })
    } else if (next && !reviewedPast && next === currentDay) {
      counts.dueToday += 1
      entries.push({
        rank: 1,
        date: next,
        seq: seq++,
        text: `${title} · ${[`今日到期（计划 ${next}）`, lastPart, wakePart].filter(Boolean).join(' · ')}`,
      })
    } else if (next && next > currentDay) {
      counts.upcoming += 1
      if (!earliestUpcoming || next < earliestUpcoming) earliestUpcoming = next
      entries.push({
        rank: 2,
        date: next,
        seq: seq++,
        text: `${title} · ${[`下次计划 ${next}`, lastPart, wakePart].filter(Boolean).join(' · ')}`,
      })
    } else if (wake) {
      counts.conditional += 1
      entries.push({
        rank: 3,
        date: '',
        seq: seq++,
        text: `${title} · ${[lastPart, wakePart].filter(Boolean).join(' · ')}`,
      })
    } else if (last) {
      counts.reviewed += 1
      entries.push({ rank: 5, date: '', seq: seq++, text: `${title} · ${lastPart}（已复核，暂无下次计划）` })
    } else {
      counts.unscheduled += 1
      entries.push({ rank: 5, date: '', seq: seq++, text: `${title} · 未设复查计划` })
    }
  }

  const seenPreserved = new Set()
  for (const raw of Array.isArray(review_dates) ? review_dates : []) {
    if (typeof raw !== 'string') continue
    const text = raw.trim()
    if (!text.endsWith('待核实到期') || seenPreserved.has(text)) continue
    seenPreserved.add(text)
    counts.pendingVerify += 1
    const date = text.match(EMBED_DATE_RE)?.[1] || ''
    const rank = !date ? 4 : date < currentDay ? 0 : date === currentDay ? 1 : 2
    entries.push({ rank, date, seq: seq++, text })
  }

  entries.sort((a, b) => a.rank - b.rank || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || a.seq - b.seq)

  let topDate = ''
  if (counts.overdue || counts.dueToday) {
    topDate = [
      counts.overdue && `${counts.overdue} 项已过计划日`,
      counts.dueToday && `${counts.dueToday} 项今日到期`,
    ]
      .filter(Boolean)
      .join(' · ')
  } else if (counts.upcoming) {
    const nextPart =
      counts.upcoming === 1 ? `下次 ${earliestUpcoming}` : `下次 ${earliestUpcoming}（共 ${counts.upcoming} 项）`
    topDate = [nextPart, counts.conditional && `${counts.conditional} 项仅条件触发`].filter(Boolean).join(' · ')
  } else if (counts.conditional) {
    topDate = `${counts.conditional} 项仅条件触发`
  } else if (counts.pendingVerify) {
    topDate = `${counts.pendingVerify} 项待核实到期`
  } else if (counts.reviewed) {
    topDate = `${counts.reviewed} 项已复核`
  } else if (counts.stopped || counts.retired) {
    topDate = [counts.stopped && `${counts.stopped} 项已停止`, counts.retired && `${counts.retired} 项已退役`]
      .filter(Boolean)
      .join(' · ')
  } else if (counts.unscheduled) {
    topDate = `${counts.unscheduled} 项未设计划`
  }

  return {
    originals: extOriginals,
    receipts,
    unclassified,
    verifiedCount,
    review_dates: entries.map((e) => e.text),
    topDate,
  }
}
