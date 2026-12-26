// Adapted from IntelligentOS-APP agentos/data/research/desk.js (MIT).
import { iso } from '../library.mjs'
import { existsVersion, list, qid, slug, words } from '../publication.mjs'
import { isPrivateRecord, projectJudgment, projectQuestion } from '../entry-trace.mjs'

const homePath = 'learningOS/personal/views/home.json'
const agendaPath = 'learningOS/personal/views/research_agenda.json'
const logPath = 'learningOS/personal/receipts.jsonl'
const stamp = value => {
  if (typeof value !== 'string') return ''
  const s = value.trim()
  const valid = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)
  return valid && iso(s.slice(0, 10)) && Number.isFinite(Date.parse(s)) ? s : ''
}

// 质疑与回执必须指向当时的版本。关注则跟随当前判断，两者都先核对唯一索引及当前文件。
function claimLookup(library) {
  let registry
  const versions = new Map()
  function read(id, version, index) {
    const file = 'cortexOS/judgments/' + id + '/versions/' + String(version).padStart(8, '0') + '.json'
    if (!versions.has(file)) {
      const record = projectJudgment(library.json(file), id, version, index)?.record
      versions.set(file, record ? { id, version, title: words(record.headline || record.statement, 240) } : null)
    }
    return versions.get(file)
  }
  return (id, version, current = false) => {
    if (typeof id !== 'string' || !slug.test(id) || (!current && !existsVersion(version))) return null
    if (!registry) {
      registry = new Map()
      for (const entry of list(library.json('cortexOS/index.json')?.judgments)) {
        if (typeof entry?.id !== 'string' || !slug.test(entry.id)) continue
        registry.set(entry.id, registry.has(entry.id) ? null : entry)
      }
    }
    const index = registry.get(id)
    if (!index || isPrivateRecord(index) || !existsVersion(index.version) || (!current && version > index.version)) return null
    const latest = read(id, index.version, index)
    return !latest || current || index.version === version ? latest : read(id, version)
  }
}

function researchAgenda(library, count) {
  const agenda = library.json(agendaPath)
  if (!Array.isArray(agenda?.items) || agenda.items.length !== count) return null
  const resolve = claimLookup(library)
  const items = []
  for (const item of agenda.items) {
    const why = item?.why
    if (!['interested', 'question', 'challenge', 'proposition'].includes(why)) continue
    const row = { why, text: words(item.text, 2000), since: stamp(item.since) }
    if (why === 'interested' || why === 'challenge') {
      const claim = resolve(item.judgment, item.version, why === 'interested')
      if (claim) row.claim = claim
    } else if (why === 'question' && typeof item.pending_id === 'string' && qid.test(item.pending_id)) {
      const id = item.pending_id
      const question = projectQuestion(library.json('cortexOS/pending/' + id + '.json'), id)
      if (question) row.question = { id, title: question.title }
    }
    items.push(row)
  }
  return items
}

function activity(items) {
  const rows = []
  const seen = new Set()
  for (const item of items) {
    const id = item?.event_id
    if (typeof id !== 'string' || !/^[\w-]{1,160}$/.test(id) || seen.has(id)) continue
    seen.add(id)
    rows.push({
      id, type: words(item.type, 48), status: words(item.status, 32),
      at: stamp(item.at), occurred: stamp(item.occurred_at),
      text: words(item.text, 2000), detail: words(item.detail, 2000),
    })
  }
  return rows.sort((a, b) => (Date.parse(b.at || b.occurred) || 0) - (Date.parse(a.at || a.occurred) || 0))
}

// 同一秒可有多个处理状态。只允许与首页事件、时间及状态唯一匹配的回执补入细节。
// 处理经过也限于该事件及本次快照时间内，只暴露时间和状态，不返回日志原文、目标或路径。
function matchLog(library, rows) {
  const wanted = new Map(rows.filter(row => row.at && row.status).map(row => [row.id, row]))
  const matched = new Map()
  if (!wanted.size) return matched
  const log = library.bytes(logPath, 16 << 20)
  if (!log) return matched
  const history = new Map()
  for (const line of log.toString('utf8').split('\n')) {
    let receipt
    try { receipt = JSON.parse(line) } catch { continue }
    const row = wanted.get(receipt?.event_id)
    if (!row || (receipt.type && row.type && receipt.type !== row.type)) continue
    const at = stamp(receipt.at)
    const status = words(receipt.status, 32)
    if (!at || !status || Date.parse(at) > Date.parse(row.at)) continue
    if (at === row.at && receipt.status === row.status) {
      matched.set(row.id, matched.has(row.id) ? null : receipt)
    }
    const steps = history.get(row.id) ?? []
    if (steps.length < 100) steps.push({ at, status })
    history.set(row.id, steps)
  }
  for (const [id, receipt] of matched) {
    if (!receipt) continue
    const steps = history.get(id)
    const end = steps.findIndex(step => step.at === receipt.at && step.status === receipt.status)
    if (end > 0) wanted.get(id).history = steps.slice(0, end + 1).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  }
  return matched
}

function addClaims(library, rows, log) {
  const resolve = claimLookup(library)
  for (const row of rows) {
    const receipt = log.get(row.id)
    if (receipt?.status !== 'resolved') continue
    const refs = new Set(list(receipt.refs).filter(ref =>
      typeof ref === 'string' && /^cortexOS\/judgments\/[a-z0-9][a-z0-9_-]{0,119}\/versions\/\d{8}\.json$/.test(ref)))
    if (refs.size !== 1) continue
    const [, , id, , filename] = [...refs][0].split('/')
    const claim = resolve(id, Number(filename.slice(0, 8)))
    if (claim) row.claim = claim
  }
}

function addPending(rows, log) {
  const byId = new Map(rows.map(row => [row.id, row]))
  const excerpts = items => list(items).map(item => words(item?.text, 1000)).filter(Boolean)
  for (const row of rows) {
    const receipt = log.get(row.id)
    if (!receipt) continue
    const proposals = excerpts(receipt.split?.awaiting_confirmation)
    const clues = excerpts(receipt.candidates)
    if (proposals.length) row.proposals = proposals
    if (clues.length) row.clues = clues
    const questions = new Set()
    for (const child of list(receipt.children)) {
      const match = byId.get(child?.event_id)
      if (match && match !== row && match.type === 'question.ask' && child.type === match.type && child.status === match.status)
        questions.add(match.id)
    }
    if (questions.size) row.questions = [...questions]
  }
}

function personalSummary(library, section) {
  const home = library.json(homePath)
  if (!Array.isArray(home?.open_actions) || !Array.isArray(home.pending)) return null
  const actions = home.open_actions.filter(a =>
    typeof a?.id === 'string' && /^P-\d{4}-\d\d-\d\d-\d+$/.test(a.id) && words(a.text))
  const receipts = list(home.recent_receipts)
  // 只下发所选分区的个人内容。收藏、素材与跨栏入口只取数量。
  const summary = {
    asOf: stamp(home.generated_at),
    agenda: Number.isSafeInteger(home.research_agenda) && home.research_agenda > 0 ? home.research_agenda : 0,
    actionCount: actions.length, pending: home.pending.length, receiptCount: receipts.length,
  }
  if (section === 'agenda') summary.agendaItems = researchAgenda(library, summary.agenda)
  if (section === 'actions') {
    summary.actions = actions.map(a => ({
      id: a.id, day: iso(a.date) && a.date === a.id.slice(2, 12) ? a.date : '',
      status: words(a.status, 32), text: words(a.text, 2000),
    }))
  }
  if (section === 'participation' || section === 'receipts') {
    const items = section === 'receipts' ? receipts : home.pending
    const rows = activity(items)
    const log = matchLog(library, rows)
    if (section === 'receipts') addClaims(library, rows, log)
    else addPending(rows, log)
    summary.rows = rows
    summary.omitted = items.length - rows.length
  }
  return summary
}

export function deskQueries(library) {
  return { 'columnDesk.summary': section => personalSummary(library, section) }
}
