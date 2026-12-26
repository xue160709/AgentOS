import { iso, sha, today } from '../library.mjs'
import { isPrivateRecord } from '../entry-trace.mjs'
import { list, words, slug } from '../publication.mjs'
import { resolveClaims, verifyEvidenceRef } from './research-evidence.mjs'
import { proofSummary } from './research-board.mjs'

const safe = data => data && typeof data === 'object' && !Array.isArray(data) && !isPrivateRecord(data)
export const localDay = stamp => typeof stamp === 'string' && Number.isFinite(Date.parse(stamp))
  ? new Date(Date.parse(stamp) + 8*3600_000).toISOString().slice(0,10) : ''

function trace(library, id, memo) {
  const record = library.json('learningOS/personal/weread/研究选读/追踪/' + id + '.json', 256 << 10)
  if (!safe(record) || record.id !== id) return null
  const snapshot = library.bytes('cortexOS/pending/' + id + '.json', 1 << 20)
  if (!snapshot || sha(snapshot) !== record.snapshot) return { outdated:true }
  const days = list(record.days)
  if (days.length < 2 || days.length > 12 || days.some((day,i) => !iso(day) || day > today() || (i && days[i-1] >= day))) return null
  const rows = []
  for (const row of list(record.rows).slice(0,30)) {
    if (!safe(row) || !words(row.name) || list(row.cells).length !== days.length) return null
    const cells = []
    for (const cell of row.cells) {
      if (!cell) { cells.push(null); continue }
      const proof = safe(cell) && verifyEvidenceRef(library, cell.source, memo)
      if (!proof || !words(cell.label) || !words(cell.note)) return {outdated:true}
      cells.push({label:words(cell.label,40), note:words(cell.note), proof:proofSummary(library,proof)})
    }
    rows.push({name:words(row.name,64),cells})
  }
  return rows.some(r => r.cells.some(Boolean)) ? {days,rows,summary:words(record.summary)} : null
}

export function questionDetail(library, raw, projected) {
  const memo = new Map()
  const events = raw.events.filter(item => safe(item) && localDay(item.at))
    .sort((a,b) => Date.parse(a.at)-Date.parse(b.at) || a.at.localeCompare(b.at))
  const facets = list(raw.facets)
  const pairs = [...projected.events.map((e,i) => [e, events[i]?.at === e.at ? events[i] : null]),
    ...projected.facets.map(f => [f, facets.find((raw,i) => safe(raw) && words(raw.id || 'F' + (i+1),40) === f.id)])]
  const keys = [...new Set(pairs.flatMap(([,row]) => list(row?.claims).filter(x => typeof x === 'string')))].slice(0,120)
  const claims = resolveClaims(library,keys).rows
  let remaining = 240
  for (const [item,row] of pairs) {
    const refs = list(row?.evidence).slice(0,Math.min(24,remaining))
    remaining -= refs.length
    item.expected = list(row?.claims).length + list(row?.evidence).length
    item.proofs = [...list(row?.claims).slice(0,20).map(k => claims[keys.indexOf(k)]),
      ...refs.map(ref => verifyEvidenceRef(library,ref,memo))].filter(Boolean).map(p => proofSummary(library,p))
  }
  return {question:projected, trace:trace(library,projected.id,memo)}
}

export function judgmentDetail(library, record) {
  const references = new Map(), memo = new Map()
  for (const ref of list(record.references)) {
    if (!safe(ref) || !words(ref.id)) continue
    references.set(ref.id,references.has(ref.id) ? null : ref)
  }
  return list(record.evidence).filter(e => safe(e) && ['support','counter','context'].includes(e.role))
    .slice(0,60).map(e => {
      const proof = verifyEvidenceRef(library,references.get(e.ref),memo)
      return { role:e.role, key:e.load_bearing === true, reason:words(e.reason), detail:words(e.discrimination_why),
        proof:proof ? proofSummary(library,proof) : null }
    }).sort((a,b) => Number(b.key)-Number(a.key))
}

export function claimLinks(record) {
  if (!safe(record.links)) return {links:[],direction:''}
  const future = words(record.links.future).match(/^futureOS\/F-(\d+)-/)?.[1]
  const direction = future ? 'future-' + future : ''
  const links = list(record.links.missions).flatMap(value => {
    const id = words(value).replace(/^researchOS\/missions\//,'')
    return slug.test(id) ? [{title:'关联任务 · ' + id, href:'/research/mission-' + id}] : []
  })
  if (direction) links.push({title:'同方向的其他判断', href:'/research?view=changes&direction=' + direction})
  return {links,direction}
}

export function missionDetail(record) {
  const validation = record.validation
  const criteria = list(validation?.criteria).filter(c => safe(c) && words(c.id) && words(c.rule))
  const tests = criteria.map(c => {
    const answers = list(validation.evaluations).filter(e => safe(e) && e.criterion_id === c.id)
    const answer = answers.length === 1 ? answers[0] : null
    return { id:words(c.id), rule:words(c.rule), result:words(answer?.result,2000), outcome:words(answer?.outcome) }
  })
  const observations = list(validation?.observations).filter(o => safe(o) && o.kind === 'real' && words(o.result))
    .map(o => ({day:localDay(o.recorded_at), result:words(o.result,2000)}))
  return { tests, observations, alternatives:list(record.alternatives).map(item => words(item)).filter(Boolean) }
}

export function ledgerFilters(view, rows) {
  const filters = view === 'questions' ? [
    ['live','待核及部分回答'],['sources','有来源或补漏'],['partial','部分回答'],['answered','已回答'],
    ['negative','负结果'],['stopped','已停或结案'],['expired','已过期'],['withdrawn','已撤回'],
  ] : view === 'changes' ? [
    ['material','实质更新'],['maintained','维持'],['strengthened','支持增强'],['weakened','支持减弱'],
    ['narrowed','收窄'],['registered','首次登记'],['withdrawn','已撤回'],
  ] : []
  return filters.map(([id,label]) => ({id,label,count:rows.filter(row => row.scopes?.includes(id)).length}))
}

