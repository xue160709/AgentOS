import { sha } from '../library.mjs'
import { existsVersion, list } from '../publication.mjs'
import { projectJudgment, projectQuestion } from '../entry-trace.mjs'
import { articleSourceBindings } from './status.mjs'
import { byVersion, clean, date, isSlug, named, plain, unique, versions } from './article-review-common.mjs'

const outcome = {
  registered:'已登记', maintained:'维持', strengthened:'增强', narrowed:'收窄', suspended:'暂停',
  withdrawn:'撤回', conditions_refined:'细化条件', unknown:'仍难确定',
}
const state = {
  active:'生效中', published:'已发布', observing:'观察中', watching:'观察中', suspended:'暂停', withdrawn:'已撤回', retired:'已退役',
  provisional:'暂定', draft:'草案', candidate:'候选', archived:'已归档', closed:'已关闭', open:'待核查',
  partial:'部分有回应', answered:'已核出结果', expired:'已到期', accepted:'已接手', maintained:'维持',
}
const changes = new Set(['registered','strengthened','narrowed','suspended','withdrawn'])
const reviews = new Set(['maintained','strengthened','narrowed','suspended','withdrawn','unknown'])
const status = { verified:'已核对', missing:'原件缺失或受限', drifted:'内容变动，待重核', pending:'待打开核对' }
const publicRefs = r => {
  const refs = new Map()
  for (const ref of list(r.references)) {
    if (typeof ref?.id !== 'string' || !ref.id) continue
    const invalid = refs.has(ref.id) || !plain(ref) || (ref.quote != null && typeof ref.quote !== 'string')
    refs.set(ref.id,invalid ? null : ref)
  }
  return refs
}

export function registry({ read }) {
  const claims = new Map()
  const index = read('cortexOS/index.json')
  if (!plain({ ...index, judgments:[] })) return { claims, fetch:() => null }
  for (const row of list(index?.judgments)) {
    if (!isSlug(row?.id)) continue
    claims.set(row.id, claims.has(row.id) || !plain(row) || !existsVersion(row.version) ? null : row)
  }
  const cache = new Map()
  function fetch(id, requested) {
    const row = claims.get(id)
    const version = requested ?? row?.version
    if (!row || !existsVersion(version) || version > row.version) return null
    const key = id + '@' + version
    if (cache.has(key)) return cache.get(key)
    const item = read('cortexOS/judgments/' + id + '/versions/' + byVersion(version))
    const verified = projectJudgment(item,id,version,version === row.version ? row : undefined)
    const result = verified && (item.record.id == null || item.record.id === id) &&
      ![item.record.links, item.record.review].some(value => value != null && !plain(value)) ? item : null
    cache.set(key, result)
    return result
  }
  return { claims, fetch }
}

export function sourceReview(scope, id, allowedClaims) {
  const { library, take, missing } = scope
  // Validate each claim reference independently of the general source viewer. In particular,
  // the public title of a document does not authorize a private or ambiguous evidence link.
  const references = new Set()
  const keyOf = (id, version, path, digest, quote) => JSON.stringify([id, version, path, digest, quote])
  for (const claim of allowedClaims.values()) {
    const refs = publicRefs(claim.record)
    for (const e of list(claim.record.evidence)) {
      if (!plain(e)) continue
      const ref = refs.get(e.ref)
      if (ref) references.add(keyOf(claim.id,claim.version,ref.path,ref.sha256,ref.quote?.trim().replace(/\r\n?/g,'\n') || ''))
    }
  }
  const bindings = articleSourceBindings(library,id).filter(row => row.binding === 'reader' ||
    references.has(keyOf(row.judgment,row.version,row.path,row.sha256,row.quote)))
  const rows = new Map()
  const originals = []
  let remaining = 16 * 1024 * 1024
  for (const row of take(bindings,32)) {
    const { key, path } = row
    const size = library.inspect(path)?.info.size
    const skip = size > remaining || size > 12 * 1024 * 1024 || library.recordBytes > 48 * 1024 * 1024
    const bytes = skip ? null : library.bytes(path, 12 * 1024 * 1024)
    if (bytes) remaining -= bytes.length
    const digest = bytes ? sha(bytes) : ''
    const body = bytes && digest === row.sha256 ? bytes.toString('utf8').replace(/\r\n?/g,'\n') : ''
    const s = skip ? 'pending' : !bytes ? 'missing' :
      digest !== row.sha256 || row.stale || (row.quote && !body.includes(row.quote)) ? 'drifted' : 'verified'
    const readable = s === 'verified'
    const title = (readable && clean(body.slice(0,2000).match(/^(?:# |title:\s*"?)([^\n"]+)/m)?.[1],160)) ||
      clean(path.split('/').at(-1),160) || '原件'
    const record = { path, key, title, status:s, status_zh:status[s], readable,
      date:date(path.match(/20\d\d[-/]\d\d[-/]\d\d/)?.[0].replaceAll('/','-')),
      href:readable ? '/read/' + encodeURIComponent(id) + '/source?k=' + key : '',
      expected_sha_prefix:row.sha256.slice(0,12), sha256_prefix:digest.slice(0,12) }
    rows.set(path,{ record, body, digest, binding: row.binding })
    originals.push(record)
  }
  if (!bindings.length) missing.add('本页没有登记的可核对原件')
  if (originals.some(o => o.status === 'missing')) missing.add('部分原件缺失或读取受限')
  if (originals.some(o => o.status === 'drifted')) missing.add('部分原件与引用时的内容不一致')
  if (originals.some(o => o.status === 'pending')) missing.add('部分较大的原件请单独打开核对')
  return { originals, rows }
}

function matches(ref, source) {
  if (!source?.record.readable || !ref || ref.sha256 !== source.digest) return false
  if (ref.quote != null && typeof ref.quote !== 'string') return false
  const quote = ref.quote?.trim().replace(/\r\n?/g,'\n')
  return !quote || source.body.includes(quote)
}

// A reading-to-claim shortcut requires a registered source, the same complete file digest
// and any quoted passage. A word, date, path or digest prefix alone cannot create a link.
export function sameOriginal(r, rows) {
  const refs = publicRefs(r)
  return list(r.evidence).some(e => {
    if (!plain(e) || list(r.stale_refs).includes(e.ref)) return false
    const ref = refs.get(e.ref)
    const source = rows.get(ref?.path)
    return source?.binding === 'reader' && matches(ref,source)
  })
}

function latestReceipt(scope, entry, fetch) {
  const dir = 'cortexOS/judgments/' + entry.id + '/receipts'
  const name = scope.files(dir,/^\d{4}-\d\d-\d\d-\d+\.json$/,128)
    .sort((a,b) => b.localeCompare(a,'en',{numeric:true}))[0]
  if (!name) return null
  const r = scope.read(dir + '/' + name)
  if (!plain(r) || r.id !== entry.id || !date(r.date) || !name.startsWith(r.date + '-') ||
      !Number.isSafeInteger(r.seq) || Number(name.slice(11,-5)) !== r.seq || r.kind !== 'no_material_update' ||
      !existsVersion(r.judgment_version) || !fetch(r.id,r.judgment_version)) return null
  return { date:r.date, kind_zh:'复核后无实质变化', reason:clean(r.reason), version:r.judgment_version }
}

export function snapshot(scope, head, fetch, sources, cited) {
  const { id, version, record:r } = head
  const { take, library } = scope
  const dir = 'cortexOS/judgments/' + id + '/versions'
  // Even a very old cited version must survive the recent-history limit.
  const recent = take(versions(library,dir).filter(n => n <= version),16)
  const vs = unique([...recent,...cited]).sort((a,b) => b-a).map(n => fetch(id,n)).filter(Boolean)
  const excluded = new Set(vs.flatMap(v => list(v.record.revision?.reclassified).filter(existsVersion)))
  const reviewed = vs.find(v => !v.editorial_of && !excluded.has(v.version) && reviews.has(v.record.revision?.outcome))
  const verdict = vs.find(v => !excluded.has(v.version) && changes.has(v.record.revision?.outcome))
  const receipt = latestReceipt(scope,head,fetch)
  const rev = r.revision
  const refs = publicRefs(r)
  const stale = new Set(list(r.stale_refs).filter(x => typeof x === 'string'))
  const evidence = []
  for (const e of take(list(r.evidence).filter(plain),80)) {
    const ref = refs.get(e.ref)
    if (!ref) continue
    const source = sources.get(ref.path)
    if (!source) continue
    const { record:o } = source
    const ok = !stale.has(e.ref) && matches(ref,source)
    if (!ok && !['pending','missing'].includes(o.status)) stale.add(e.ref)
    evidence.push({ ref:clean(e.ref,80), path:o.path, title:o.title, date:o.date, reason:clean(e.reason),
      role:clean(e.role,32), key:o.key, readable:ok, status_zh: ok || !o.readable ? o.status_zh : status.drifted })
  }
  const last = date(r.review?.last_reviewed)
  const latest = unique([...evidence.filter(e => e.readable).map(e => e.date), receipt?.date, (evidence.length || receipt) && last]).sort().at(-1) || ''
  const changeDate = date(verdict?.saved_at?.slice(0,10))
  return {
    id, version, headline:clean(r.headline) || clean(r.statement) || id,
    lifecycle:clean(r.lifecycle,56), lifecycle_zh:named(r.lifecycle,state),
    before:clean(rev?.before), after:clean(rev?.after), reason:clean(rev?.reason),
    reviewed_version:reviewed?.version ?? null,
    reviewed_outcome_zh:named(reviewed?.record.revision?.outcome,outcome), head_outcome_zh:named(rev?.outcome,outcome),
    last_reviewed:last, next_review:date(r.review?.next_review), wake_event:clean(r.review?.wake_event),
    needs_recheck:r.needs_recheck === true, recheck_reason:clean(r.recheck_reason), stale_count:stale.size,
    material_updated_at:latest, latest_receipt:receipt,
    material_and_verdict_separated:rev?.outcome === 'conditions_refined' || rev?.outcome === 'maintained' ||
      !!(receipt && receipt.version === version && changeDate && receipt.date >= changeDate),
    history:vs.map(v => ({version:v.version, date:date(v.saved_at.slice(0,10)), cited:cited.has(v.version),
      outcome:named(v.record.revision?.outcome,outcome), summary:clean(v.record.revision?.reason || v.record.statement,500)})),
    support_count:evidence.filter(e => e.role === 'support' && e.readable).length,
    counter_count:evidence.filter(e => e.role === 'counter' && e.readable).length,
    counters:evidence.filter(e => e.role === 'counter'),
    counter_conditions:list(r.counter_conditions).filter(plain).slice(0,40)
      .map(c => ({ text:clean(c.text), expected_by:date(c.expected_by) })).filter(c => c.text),
    alternatives:list(r.alternatives).filter(a => plain(a) && !['ruled_out','rejected','retired','resolved'].includes(a.status))
      .slice(0,40).map(a => ({statement:clean(a.statement)})).filter(a => a.statement),
  }
}

export function questionReview(scope, live, fetch, explicit) {
  const questions = new Map(explicit)
  const handoffs = []
  const changed = new Set()
  if (live.size) {
    for (const file of scope.files('cortexOS/pending',/^q-\d{8}-\d{1,6}\.json$/,160)) {
      const q = scope.read('cortexOS/pending/' + file)
      const j = q?.judgment
      if (!plain(j) || !live.has(j.id) || (j.version != null && !fetch(j.id,j.version))) continue
      const p = projectQuestion(q,file.slice(0,-5))
      if (!p) continue
      questions.set(p.id,{id:p.id,title:clean(p.title),status:p.status,day:p.day,expires:date(p.expires),
        last:clean(p.events?.at(-1)?.note), remaining:clean(p.remaining || p.events?.at(-1)?.remaining)})
    }
    for (const name of scope.files('cortexOS/handoffs',/^[A-Za-z0-9_-]+\.json$/,80)) {
      const h = scope.read('cortexOS/handoffs/' + name)
      if (!plain(h) || h.id !== name.slice(0,-5) || !live.has(h.judgment_id) ||
        (h.judgment_version != null && !fetch(h.judgment_id,h.judgment_version))) continue
      handoffs.push({ id:h.id, question:clean(h.question), waiting_condition:clean(h.waiting_condition),
        mission:isSlug(h.mission) ? h.mission : '', status:clean(h.status,40),
        status_zh:named(h.status,{ ...state,open:'待接手',answered:'已有结果待复查' }) })
    }
    const watch = scope.read('cortexOS/judgments/dependency_watch.json')
    if (plain(watch)) for (const w of list(watch.items)) {
      if (plain(w) && live.has(w.judgment) && list(w.why).length) changed.add(w.judgment)
    }
  }
  return { questions:scope.take([...questions.values()],60).filter(q => q.title)
    .map(q => ({ ...q, status_zh:named(q.status,state) })), handoffs, changed }
}

