import { iso } from '../library.mjs'
import { existsVersion, qid, slug, words } from '../publication.mjs'
import { boardDays, boardFor } from './research-board.mjs'

const logs = (library, name, key = 'event_id') => {
  const bytes = library.bytes('learningOS/personal/' + name, 16 << 20)
  if (!bytes) return []
  return bytes.toString('utf8').split('\n').flatMap(line => {
    try {
      const row = JSON.parse(line)
      return typeof row?.[key] === 'string' && /^[\w.:-]{1,180}$/.test(row[key]) ? [row] : []
    } catch { return [] }
  })
}

function activity(library) {
  const receipts = new Map()
  for (const receipt of logs(library, 'receipts.jsonl')) {
    const rows = receipts.get(receipt.event_id) ?? []
    rows.push(receipt)
    receipts.set(receipt.event_id, rows)
  }
  const all = logs(library, 'events.jsonl')
  const events = new Map()
  for (const row of all) events.set(row.event_id, events.has(row.event_id) ? null : row)
  const visible = [...events.values()].filter(Boolean)
  const revoked = new Set(visible.filter(e => e.type === 'retract' && receipts.get(e.event_id)?.at(-1)?.status === 'applied')
    .map(e => e.target?.id))
  return { receipts, events: visible.reverse().filter(e => !revoked.has(e.event_id)) }
}

const statusLabel = status => new Map([
  ['queued','排队中'], ['in_progress','处理中'], ['applied','已应用'], ['resolved','已处理'], ['rejected','未接受'],
  ['failed','处理失败'], ['presented','已呈现'], ['adopted','已采纳'], ['pending','待处理'],
]).get(status) || '状态待核对'

// A personal event must explicitly identify this page. Titles, similar text,
// unqualified IDs and coincident dates cannot establish a relationship.
export function participation(library, id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,240}$/.test(id) || id.includes('..') ||
      /^(?:innovation|note|quote|line|echo|excerpt|pair|opp|trail|join|day|digest|review|check|record)-/.test(id)) return []
  const { receipts, events } = activity(library)
  return events.flatMap(e => {
    if (!['question.ask','challenge'].includes(e.type)) return []
    const ids = [e.reader_id, e.value?.reader_id, e.target?.reader_id, e.origin?.reader_id, e.source?.reader_id,
      e.target?.kind === 'reader' ? e.target?.id : null].filter(Boolean)
    if (!ids.length || ids.some(value => value !== id)) return []
    const versions = [e.target_version,e.value?.target_version,e.target?.version].filter(v => v != null)
    const version = versions[0]
    if (versions.some(v => v !== version) || (e.type === 'challenge' && !existsVersion(version))) return []
    const text = words(e.value?.text || e.text, 2000)
    const rows = receipts.get(e.event_id)
    if (!text || !rows?.length || rows.some(r =>
        (r.reader_id != null && r.reader_id !== id) ||
        (r.target_version != null && r.target_version !== version))) return []
    const first = rows[0], last = rows.at(-1)
    const describe = r => ({ at:words(r.at,64), status_zh:statusLabel(r.status), detail:words(r.detail,2000) })
    return [{ event_id:e.event_id, type:e.type, text,
      received:{ ...describe(first), target_version:existsVersion(version) ? version : words(version,128) },
      reply:rows.length > 1 ? describe(last) : null,
      not_adopted:last.status === 'rejected' ? {reason:words(last.reason || last.detail)} : null,
    }]
  }).slice(0,200)
}

function sourceLink(raw, kind, id, version) {
  if (typeof raw !== 'string' || !/^\/(?:read|research|reports|library|pitches|attention|novelty|discovery|today|decisions)(?:[/?#][^\\\s]*)?$/.test(raw)) return ''
  try {
    const path = decodeURIComponent(raw.split(/[?#]/)[0])
    if (/\\|[\x00-\x1f]|(?:^|\/)\.{1,2}(?:\/|$)/.test(path)) return ''
  } catch { return '' }
  if (kind === 'research') {
    if (!qid.test(id) || raw.split(/[?#]/)[0] !== '/research/' + id) return ''
  }
  if (kind === 'stance') {
    if (!slug.test(id) || !['/research/judgment-' + id, '/read/judgment-' + id].includes(raw.split(/[?#]/)[0])) return ''
    if (version) return '/research/judgment-' + id + '?v=' + version
  }
  return raw
}

export function history(library) {
  const { events, receipts } = activity(library)
  const effects = new Map()
  for (const effect of logs(library, '参与/执行.jsonl', 'event')) {
    const detail = words(effect.detail, 1000)
    if (!detail) continue
    const records = effects.get(effect.event) ?? []
    if (records.length < 100) records.push([iso(effect.day) ? effect.day : '', words(effect.stage,40), detail].filter(Boolean).join(' · '))
    effects.set(effect.event, records)
  }
  const seen = new Set()
  return events.flatMap(e => {
    const v = e.value
    if (e.type !== 'desk.set' || receipts.get(e.event_id)?.at(-1)?.status !== 'applied' ||
        !words(v?.title) || !words(v.kind) || !words(v.id) || !words(v.action)) return []
    const kind = words(v.kind), id = words(v.id), link = words(v.link)
    const pin = kind === 'stance' && link.split('?')[0] === '/research/judgment-' + id
      ? Number(/[?&]v=(\d+)(?:&|$)/.exec(link)?.[1]) : 0
    const version = existsVersion(v.version) ? v.version : existsVersion(pin) ? pin : null
    if (existsVersion(pin) && version !== pin) return []
    const key = JSON.stringify([kind,id,version])
    const current = !seen.has(key)
    seen.add(key)
    return [{
      event:e.event_id, id, title:words(v.title), kind, action:words(v.action),
      at:words(e.recorded_at || e.occurred_at,64), reason:words(v.reason,3000), current,
      effects:effects.get(e.event_id) ?? [], link:sourceLink(link,kind,id,version), ...(version ? {version} : {}),
    }]
  })
}

// Never attribute a later version/round or an action that happened at the
// same instant to an earlier choice. Only source events can have receipts.
export function feedback(library, event, detail) {
  if (typeof event !== 'string') return null
  const all = history(library)
  const row = all.find(item => item.event === event)
  if (!row || row.action === 'reset' || !['research','stance'].includes(row.kind)) return null
  const start = Date.parse(row.at)
  if (!Number.isFinite(start)) return null
  const replacements = all.filter(item => item.kind === row.kind && item.id === row.id && Date.parse(item.at) > start)
  const end = Math.min(...replacements.map(item => Date.parse(item.at)))
  if (!row.current && !Number.isFinite(end)) return null
  let upper = end
  const after = stamp => Date.parse(stamp) > start && Date.parse(stamp) < upper
  const response = { records: [], schedule: [], board: [], note: '' }
  let round = 0
  if (row.kind === 'research') {
    if (!qid.test(row.id)) return null
    const question = detail(row.id)?.question
    if (!question || Date.parse(question.since) > start + 8*3600_000) return null
    round = 1
    for (let i=2; i<=question.round; i++) {
      const at = Date.parse(question.rounds.find(r => r.round === i)?.startedAt)
      if (!Number.isFinite(at)) return null
      if (at > start) { upper=Math.min(upper,at); break }
      round = i
    }
    if (round !== question.round) response.note = '这条选择属于第 ' + round + ' 轮，目前已重开至第 ' + question.round + ' 轮。'
    response.records = question.events.flatMap((e,i) => e.round === round && after(e.at) ? [{
      day:e.day, title:e.note || e.kind, verified:e.proofs?.length || 0, count:e.evidenceCount,
      href:'/research/' + row.id + '#receipt-' + (i+1),
    }] : []).slice(-5)
  } else {
    if (!slug.test(row.id) || !existsVersion(row.version)) return null
    const claim = detail('judgment-' + row.id, {v:row.version})
    if (!claim || Date.parse(claim.savedAt) > start) return null
    const next = claim.versions.filter(v => v.version > row.version).at(-1)
    if (next && Date.parse(next.at) <= start) return null
    if (next && after(next.at)) {
      response.records.push({day:next.day,title:'判断第 ' + next.version + ' 版 · ' + next.title, href:next.href})
      upper = Date.parse(next.at)
    }
  }
  const related = entry => row.kind === 'research'
    ? (entry.pending_id || entry.pending) === row.id && (entry.pending_round ?? 1) === round && entry.pendingMatched !== false
    : entry.judgment === row.id && entry.judgment_version === row.version
  const from = new Date(start + 8*3600_000).toISOString().slice(0,10)
  for (const day of boardDays(library).filter(d => d >= from).slice(0,3)) {
    const result = boardFor(library,day,true)
    if (after(result.publishedAt)) {
      for (const item of result.rows.filter(related)) response.board.push({ day, title:item.title, href:item.href })
    }
    if (result.selection && after(result.selection.createdAt)) {
      for (const item of result.selection.items.filter(related)) response.schedule.push({
        day, title:item.reason || item.title, state:item.state, href:'/research?view=board&day=' + day + '#selection',
      })
    }
  }
  return response
}

