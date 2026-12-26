// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
import { hasTable, iso, ReaderLimit, safeName, sha } from './library.mjs'
import { existsVersion, list, qid, slug } from './publication.mjs'
import { isPrivateRecord, projectJudgment, projectQuestion } from './entry-trace.mjs'
import { claimLinks, localDay } from './columns/research-detail.mjs'
import { claimAddress, originalPrefix, resolveClaims, verifyEvidenceRef } from './columns/research-evidence.mjs'
import { researchColumnQueries } from './columns/research.mjs'
import { socialRecord } from './columns/social-links.mjs'
import {paperRecord} from './papers.mjs'
const digest = value => sha(JSON.stringify(value))
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/
const hashPattern = /^[0-9a-f]{64}$/
export const visible =
  "(kind<>'report' or instr('/'||upper(coalesce(json_extract(payload,'$.filename'),'')),'/EN/')=0)"
const fields = 'id,kind,grp,title,lead,day,payload'
const clean = (text) => (typeof text === 'string' ? text.trim().replace(/\s+/g, ' ') : '')
export const validId = (id) => typeof id === 'string' && idPattern.test(id) && !id.includes('..')
const refsFor = (db) =>
  db.prepare(
    'SELECT s.path,f.sha256,f.proof FROM source s JOIN source_file f USING(path) WHERE s.id=? ORDER BY s.path',
  )

// Capture the full passage, not a short display title. Moving an export line is
// harmless. Changing the passage, speaker, source version or wording is not.
export function readerHash(row, refs) {
  const payload = JSON.parse(row.payload)
  if (row.kind === 'note') {
    for (const block of payload.blocks || []) {
      if (/^本地导出第 \d+ 行$/.test(block.meta)) delete block.meta
    }
  }
  return digest([
    row.kind,
    row.grp,
    row.title,
    row.lead,
    row.day,
    payload,
    refs.map((r) => [r.path, r.sha256]),
  ])
}

export function bookHash(db, row) {
  return readerHash(row, refsFor(db).all(row.id))
}

function bookRow(row, refs) {
  if (!row || !validId(row.id)) return null
  const data = JSON.parse(row.payload)
  const pin = {
    space: 'read',
    id: row.id,
    kind: row.kind,
    group: row.grp,
    title: row.title,
    day: row.day,
    hash: readerHash(row, refs),
  }
  // These are preview/insert choices. Keep personal comments separate from quotations.
  const passages = []
  if (row.kind === 'note') {
    for (const b of data.blocks || []) {
      if (b.quote)
        passages.push({ label: '书中原文', text: clean(b.quote), by: clean(b.body), chapter: clean(b.title) })
      if (b.title === '我的想法' && b.body) passages.push({ label: '我的想法', text: clean(b.body) })
    }
  }
  // Keep a short comparison for explicit saves, never a copy of personal thoughts.
  const excerpt = row.kind === 'note' ? passages.find((p) => p.label === '书中原文')?.text : clean(row.lead)
  if (excerpt && excerpt !== row.title) pin.excerpt = excerpt.slice(0, 120)
  return { pin, refs, passages, row: { ...row, data } }
}

const sourceFamily = /^(raw\/(?:bodies|legacy\/news|producthunt)|wiki\/sources|researchOS\/sources)\/.+\.md$/
const privateSegment = /(?:^|\/)(?:private|personal|weread|见机|context)(?:\/|$)/i
export function materialKey(ref) {
  const path = ref?.path
  return typeof path === 'string' && sourceFamily.test(path) && !privateSegment.test(path) &&
    path.split('/').every(safeName) && typeof ref.sha256 === 'string' && hashPattern.test(ref.sha256)
    ? JSON.stringify([path,ref.sha256]) : ''
}

function external(space, id, version, title, day, content, row, refs = []) {
  const pin = { space, id, kind:space, title, day, hash:digest([space,id,version,content]) }
  if (version != null) pin.version = version
  return { pin, row, refs, passages:[] }
}

const publicRecord = row => row && typeof row === 'object' && !Array.isArray(row) && !isPrivateRecord(row)
const questionDay = id => id.slice(2,6) + '-' + id.slice(6,8) + '-' + id.slice(8,10)
const versionFile = version => String(version).padStart(8,'0') + '.json'
const missing = () => ({status:'missing'})
const cached = (load) => {
  const values = new Map()
  return (...args) => {
    const key = JSON.stringify(args)
    if (!values.has(key)) values.set(key,load(...args))
    return values.get(key)
  }
}

// A batch has a single, private research directory. Use the same public
// projections and exact-version checks as the research pages. Only pins and
// short display fields cross the worker boundary, never evidence paths.
export function researchRecords(library) {
  const current = cached(() => {
    const index = library.json('cortexOS/index.json')
    const rows = new Map()
    if (!publicRecord(index)) return rows
    for (const row of list(index.judgments)) {
      if (typeof row?.id !== 'string' || !slug.test(row.id)) continue
      rows.set(row.id,rows.has(row.id) ? null : row)
    }
    return rows
  })
  const loadClaim = cached((id,version) => {
    const index = current().get(id)
    if (!publicRecord(index) || !existsVersion(index.version) || version > index.version) return null
    if (version !== index.version && !loadClaim(id,index.version)) return null
    const raw = library.json('cortexOS/judgments/' + id + '/versions/' + versionFile(version))
    const projected = projectJudgment(raw,id,version,version === index.version ? index : undefined)
    if (!projected) return null
    const record = projected.record
    const { links,direction } = claimLinks(raw.record)
    const missions = links.filter(link => link.href.startsWith('/research/mission-')).map(link => link.href.slice('/research/mission-'.length))
    // A newer edition does not rewrite the fingerprint of an old judgment.
    return external('claim',id,version,record.headline || record.statement,localDay(projected.saved_at),raw.record,
      { statement:record.statement, current:index.version, direction, missions },
      list(raw.record.references).filter(ref => publicRecord(ref) && materialKey(ref)).slice(0,60))
  })
  const question = cached(id => {
    if (!qid.test(id) || !iso(questionDay(id))) return null
    const raw = library.json('cortexOS/pending/' + id + '.json')
    const row = projectQuestion(raw,id)
    if (!row) return null
    const projectedDates = new Set(row.events.map(e => e.at))
    const events = raw.events.filter(e => publicRecord(e) && projectedDates.has(e.at))
    const evidence = events.flatMap(e => list(e.evidence).filter(ref => publicRecord(ref) && materialKey(ref)))
    const citations = [...new Set(events.flatMap(e => list(e.claims).filter(key => claimAddress(key))))]
    if (evidence.length > 4096 || citations.length > 4096) throw new ReaderLimit()
    // A question's judgment version is a link, not the question's own version.
    const entry = external('question',id,undefined,row.title,row.day,[row,evidence,citations],row)
    entry.evidence = evidence
    entry.citations = citations
    return entry
  })
  const mission = cached((id,version) => {
    const detail = researchColumnQueries(library)['columnResearch.detail']('mission-' + id,{v:version})
    if (!detail || !existsVersion(detail.version) || !detail.title) return null
    const file = 'researchOS/missions/' + id + '/versions/' + versionFile(detail.version)
    const raw = library.json(file)
    if (raw?.version !== detail.version || raw.record?.mission_id !== id) return null
    return external('mission',id,detail.version,detail.title,detail.day,raw.record,
      { current:detail.current, question:qid.test(raw.record.question) ? raw.record.question : '' })
  })
  const catalog = cached(() => {
    // Match the research ledger's bounded windows. A known question ID can
    // still be resolved directly even if it predates the current window.
    const claims = [...current()].filter(([,row]) => row && existsVersion(row.version)).slice(0,300)
      .map(([id,row]) => loadClaim(id,row.version)).filter(Boolean)
    const questions = library.entries('cortexOS/pending').filter(e => e.isFile() && e.name.endsWith('.json'))
      .map(e => e.name.slice(0,-5)).filter(id => qid.test(id) && iso(questionDay(id)))
      .sort((a,b) => b.localeCompare(a,'en',{numeric:true})).slice(0,240).map(id => question(id)).filter(Boolean)
    const missions = library.entries('researchOS/missions').filter(e => e.isDirectory() && slug.test(e.name))
      .slice(0,100).map(e => mission(e.name)).filter(Boolean)
    return { claims,questions,missions }
  })

  function resolve({space,id,version,hash}) {
    if (version != null && !existsVersion(version)) return missing()
    let entry
    if (space === 'question' && version == null) entry = question(id)
    if (space === 'mission' && slug.test(id)) entry = mission(id,version ?? undefined)
    if (space === 'claim' && slug.test(id)) {
      const index = current().get(id)
      if (index === null) return {status:'ambiguous'}
      if (existsVersion(index?.version)) entry = loadClaim(id,version ?? index.version)
    }
    if (!entry) return missing()
    return hash && hash !== entry.pin.hash ? {status:'changed'} : {status:'ok',entry}
  }

  // A short claim key only narrows the lookup. Always verify the source
  // page, body digest and passage before joining on its full material key.
  function questionRefs(entry, wanted) {
    const prefixes = wanted && new Set(wanted.map(ref => originalPrefix(ref.path)).filter(Boolean))
    const keys = wanted && new Set(wanted.map(materialKey))
    const citations = entry.citations.filter(key => !prefixes || prefixes.has(claimAddress(key).prefix)).slice(0,120)
    const memo = new Map()
    const proofs = entry.evidence.filter(ref => !keys || keys.has(materialKey(ref))).slice(0,240)
      .map(ref => verifyEvidenceRef(library,ref,memo))
    const claims = resolveClaims(library,citations).rows
    return [...claims,...proofs].map(p => p?.material).filter(ref => materialKey(ref) && (!keys || keys.has(materialKey(ref))))
  }

  return {resolve,catalog,questionRefs}
}


export function registry(library, db, research = researchRecords(library)) {
  const queries = db && {
    byId: db.prepare('SELECT ' + fields + ' FROM item WHERE id=? AND ' + visible + ' LIMIT 2'),
    refs: hasTable(db, 'source') && hasTable(db, 'source_file') ? refsFor(db) : { all: () => [] },
    same: db.prepare(
      'SELECT ' + fields + ' FROM item WHERE kind=? AND title=? AND day=? AND ' + visible + ' LIMIT 101',
    ),
  }
  return async (target) => {
    if (target?.space === 'paper') return paperRecord(library, target)
    if (['entity','finding','discovery'].includes(target?.space)) return socialRecord(library,target)
    if (
      !target ||
      !validId(target.id) ||
      (target.hash != null && (typeof target.hash !== 'string' || !hashPattern.test(target.hash)))
    )
      return { status: 'missing' }
    if (['question','claim','mission'].includes(target.space)) return research.resolve(target)
    if (!queries || target.space !== 'read') return { status: 'missing' }
    const byId = queries.byId.all(target.id)
    if (byId.length > 1) return {status:'ambiguous'}
    const entry = bookRow(byId[0], queries.refs.all(target.id))
    if (entry && target.version != null && entry.pin.version !== target.version) return { status: 'changed' }
    if (entry && (!target.hash || entry.pin.hash === target.hash)) return { status: 'ok', entry }
    // A renamed id must match the entire content and registered material versions.
    // Neither a duplicate nor a reused id may silently take over a saved reference.
    if (
      target.space === 'read' &&
      target.hash &&
      typeof target.title === 'string' &&
      target.title.length <= 512 &&
      typeof target.kind === 'string' &&
      typeof target.day === 'string'
    ) {
      const rows = queries.same.all(target.kind, target.title, target.day)
      if (rows.length > 100) return { status: 'ambiguous' }
      const matches = rows
        .map((row) => bookRow(row, queries.refs.all(row.id)))
        .filter((x) => x?.pin.hash === target.hash)
      if (matches.length > 1) return { status: 'ambiguous' }
      if (matches.length === 1) return { status: 'moved', entry: matches[0] }
    }
    return { status: entry ? 'changed' : 'missing' }
  }
}

export function resolved({ status, entry }) {
  if (!entry) return { status }
  const { pin, passages } = entry
  return { status, pin, passages: passages.filter((p) => p.text && p.text.length <= 5000).slice(0, 4) }
}
