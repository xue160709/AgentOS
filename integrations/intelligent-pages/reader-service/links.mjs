// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
import { hasTable, ReaderLimit, sha } from './library.mjs'
import { materialKey, registry, researchRecords, resolved, validId, visible } from './link-records.mjs'
import { searchPapers } from './papers.mjs'
import { matchTextAndUrls } from './matches.mjs'
import { existsVersion, list, qid } from './publication.mjs'
import { verifyEvidenceRef } from './columns/research-evidence.mjs'
import { attentionQueries } from './columns/social-attention.mjs'
import { listFindings } from './columns/social-novelty.mjs'
import { problemsQueries } from './columns/social-problems.mjs'

const read = id => ({ space:'read', id })
const key = t => JSON.stringify([t.space,t.id,t.version,t.space === 'finding' ? t.day : ''])
const finding = row => ({ space:'finding', id:row.topic_id, day:row.date })
const matches = (entry,keys) => entry.refs.some(ref => keys.has(materialKey(ref)))
const preview = (entry,n) => {
  const text = entry.passages[0]?.text.slice(0,n)
  return text ? {preview:text} : {}
}

// Round robin by kind so one busy source cannot bury the other routes.
function diversify(matches,limit) {
  const rank = new Map()
  return matches.map(row => {
    const n = rank.get(row.pin.kind) ?? 0
    rank.set(row.pin.kind,n + 1)
    return {row,n}
  }).sort((a,b) => a.n - b.n).slice(0,limit).map(r => r.row)
}

function addSources(library,db,research,entry,add) {
  const blocked = new Set(), good = []
  const find = hasTable(db,'source') && hasTable(db,'source_file')
    ? db.prepare('SELECT s.id FROM source s JOIN source_file f USING(path) WHERE s.path=? AND f.sha256=?')
    : null
  const refs = entry.pin.space === 'question' ? research.questionRefs(entry) : entry.refs
  const checked = new Set(), witnesses = new Map()
  const stamp = path => {
    const s = library.inspect(path)?.info
    return s && [s.dev,s.ino,s.size,s.ctimeMs,s.mtimeMs].join(':')
  }
  const validPassage = ref => !ref.quote || !!verifyEvidenceRef(library,ref,new Map())
  for (const ref of refs.slice(0,60)) {
    const id = materialKey(ref)
    if (!id || checked.has(id) || !validPassage(ref)) continue
    checked.add(id)
    const rows = find?.all(ref.path,ref.sha256) ?? []
    const before = stamp(ref.path)
    const bytes = library.bytes(ref.path,12*1024*1024)
    if (!bytes || sha(bytes) !== ref.sha256) {
      for (const row of rows) blocked.add(row.id)
      continue
    }
    witnesses.set(ref.path,before)
    good.push(ref)
    for (const row of rows) add(read(row.id),'同一原件 · 已核对版本','source')
  }
  const keys = new Set(good.map(materialKey))
  if (good.length) {
    const { claims,questions } = research.catalog()
    for (const claim of claims) {
      if (claim.refs.some(ref => keys.has(materialKey(ref)) && validPassage(ref))) {
        add(claim.pin,'判断引用了同一份原件','source')
      }
    }
    for (const q of questions) {
      if (research.questionRefs(q,good).length) add(q.pin,'待查问题引用了同一份原件','source')
    }
  }
  // A full-text scan may yield while another process replaces a Markdown
  // body. Its earlier verification cannot authorize a stale relationship.
  return { keys,blocked,changed:() => [...witnesses].some(([path,before]) => stamp(path) !== before) }
}

// Only an explicit DOI field or a complete DOI resolver URL counts as a
// registered reference. A DOI mentioned in prose is not a citation.
function paperIds(data) {
  const ids = new Set()
  for (const item of [data,...list(data?.blocks)].slice(0,256)) {
    const doi = typeof item?.doi === 'string' ? item.doi : ''
    const url = typeof item?.url === 'string' ? item.url : ''
    const linked = /^https?:\/\/(?:dx\.)?doi\.org\/(10\.\d{4,9}\/[^\s?#\\]+)$/i.exec(url)?.[1]
    if (doi && linked && doi.toLowerCase() !== linked.toLowerCase()) continue
    if (doi || linked) ids.add((doi || linked).toLowerCase())
  }
  return ids
}

function paperLinks(db,{pin,row},add) {
  if (pin.space === 'read') {
    for (const id of paperIds(row.data)) add({space:'paper',id},'材料登记的论文 DOI','record')
  } else if (pin.space === 'paper' && db) {
    const records = db.prepare('SELECT id,payload FROM item WHERE instr(lower(payload),?)>0 AND ' + visible + ' LIMIT 256')
    for (const item of records.iterate(pin.id)) {
      let payload
      try { payload = JSON.parse(item.payload) } catch { continue }
      if (paperIds(payload).has(pin.id)) add(read(item.id),'阅读材料登记了同一 DOI','record')
    }
  }
}

async function addRegistered(db,research,entry,discoveries,add) {
  const { pin,row } = entry
  const record = (target,reason) => add(target,reason,'record')
  paperLinks(db,entry,add)
  if (pin.space === 'entity') {
    const link = /^\/research\/judgment-([a-z0-9_-]+)\?v=([1-9]\d{0,7})$/.exec(row.judgment)
    if (link) record({space:'claim',id:link[1],version:Number(link[2])},'该档案登记的跟踪判断')
  }
  if (pin.space === 'question' && row.judgment && existsVersion(row.version)) {
    record({space:'claim',id:row.judgment,version:row.version},'登记问题时对应的判断')
  }
  if (!['claim','mission','discovery','future','judgment','review'].includes(pin.kind)) return
  const { claims,questions,missions } = research.catalog()
  const directions = new Set()
  if (pin.space === 'claim') {
    for (const q of questions) {
      if (q.row.judgment === pin.id && q.row.version === pin.version) record(q.pin,'为这版判断登记的待查问题')
    }
    if (row.current !== pin.version) {
      record({space:'claim',id:pin.id,version:row.current},'同一判断的最新版本')
      return
    }
    for (const m of missions) if (row.missions.includes(m.pin.id)) record(m.pin,'判断提及的研究任务 · 当前版')
    if (db) {
      const items = db.prepare("SELECT id FROM item WHERE kind IN ('judgment','review') AND json_extract(payload,'$.code')=?")
      for (const item of items.all(pin.id)) record(read(item.id),'同一判断的阅读条目')
    }
    if (row.direction) directions.add(row.direction)
  }
  if (pin.space === 'mission') {
    if (row.question) record({space:'question',id:row.question},'研究任务登记的待查问题')
    if (row.current !== pin.version) {
      record({space:'mission',id:pin.id,version:row.current},'同一研究任务的最新版本')
      return
    }
    for (const c of claims) if (c.row.missions.includes(pin.id)) {
      record(c.pin,'引用这项研究任务的判断')
      if (c.row.direction) directions.add(c.row.direction)
    }
  }
  if (pin.space === 'discovery') {
    for (const d of list(row.directions?.linked)) {
      if (/^F-\d+$/.test(d?.code)) directions.add('future-' + d.code.slice(2))
    }
  }
  if (pin.space === 'read' && pin.kind === 'future' && /^future-\d+$/.test(pin.id)) directions.add(pin.id)
  if (pin.space === 'read' && ['judgment','review'].includes(pin.kind)) {
    const current = claims.find(c => c.pin.id === row.data?.code)
    if (current) record(current.pin,'判断档案 · 最新版本')
  }
  if (!db || !directions.size) return
  const linked = hasTable(db,'edge') && db.prepare("SELECT i.id FROM edge e JOIN item i ON i.id=CASE WHEN e.a=? THEN e.b ELSE e.a END " +
    "WHERE (e.a=? OR e.b=?) AND i.kind IN ('trend','review') AND e.reason NOT LIKE '关键词%'")
  const future = db.prepare("SELECT 1 FROM item WHERE id=? AND kind='future'")
  for (const id of directions) {
    if (!future.get(id)) continue
    const code = 'F-' + id.slice(7)
    record(read(id),'已登记方向 · ' + code)
    const tasks = new Set()
    for (const c of claims) if (c.row.direction === id) {
      record(c.pin,'同一方向的判断 · ' + code)
      c.row.missions.forEach(m => tasks.add(m))
    }
    for (const m of missions) if (tasks.has(m.pin.id)) record(m.pin,'同一方向的研究 · ' + code)
    for (const d of await discoveries()) {
      if (list(d.row.directions?.linked).some(t => t.code === code)) record(d.pin,'同一方向的问题 · ' + code)
    }
    if (linked) for (const r of linked.all(id,id,id)) record(read(r.id),'经方向联读 · ' + code)
  }
}

export function linkQueries(library) {
  const reader = () => {
    const db = library.book()
    return hasTable(db,'item') ? db : null
  }
  const research = researchRecords(library)
  const external = registry(library,null,research)
  let allDiscoveries, allFindings
  const findings = () => allFindings ??= listFindings(library)
  const discoveries = () => allDiscoveries ??= (async () => {
    const { items } = await problemsQueries(library)['columnSocial.problems']()
    const verified = []
    for (const problem of list(items).filter(item => item.valid).slice(0,48)) {
      const {entry} = await external({space:'discovery',id:problem.problem_id,version:problem.latest_version})
      if (entry) verified.push(entry)
    }
    return verified
  })()
  async function researchTargets() {
    const { claims,missions,questions } = research.catalog()
    return [...claims,...missions,...questions,...await discoveries()].map(entry => entry.pin)
  }

  async function resolveLinks(targets) {
    if (!Array.isArray(targets)) throw new Error('invalid_target_count')
    if (targets.length > 64) throw new ReaderLimit()
    const lookup = targets.some(t => t?.space === 'read') ? registry(library,reader(),research) : external
    const results = []
    for (const target of targets) results.push(resolved(await lookup(target)))
    return results
  }

  async function searchLinks(text,group) {
    const term = typeof text === 'string' ? text.trim().toLowerCase() : ''
    if (term.length < 2 || term.length > 80) return []
    if (group === 'paper') return searchPapers(library,term)
    let targets, lookup = external
    if (group === 'finding') {
      targets = (await findings()).filter(item => item.row.title.toLowerCase().includes(term)).map(item => finding(item.row))
    } else if (group === 'entity') {
      const page = await attentionQueries(library)['columnSocial.attention']({tab:'entities',q:term})
      targets = list(page.entities?.items).map(item => ({space:'entity',id:item.decisionId || item.id}))
    } else if (group === 'research') {
      if (qid.test(term)) targets = [{space:'question',id:term}]
      else targets = (await researchTargets()).filter(t => t.title.toLowerCase().includes(term) || t.id === term)
    } else if (group === 'reader') {
      const db = reader()
      if (!db) return []
      lookup = registry(library,db,research)
      targets = db.prepare(
        'SELECT id FROM item WHERE ' + visible +
        " AND instr(lower(title || char(10) || coalesce(lead,'')),?)>0 ORDER BY instr(lower(title),?)=0,day DESC,ord LIMIT 12",
      ).all(term,term).map(r => read(r.id))
    } else return []
    const hits = []
    for (const target of targets.slice(0,12)) {
      const {entry} = await lookup(target)
      if (entry) hits.push({...entry.pin,...preview(entry,76)})
    }
    return hits
  }

  async function relatedLinks(target,phase) {
    const db = reader()
    const lookup = registry(library,db,research)
    const result = await lookup(target)
    if (!result.entry) return resolved(result)
    const { pin } = result.entry
    const seen = new Set([key(pin)])
    const targets = []
    function add(t,reason,group) {
      if (typeof t?.id !== 'string' || t.id.length > 240 || seen.has(key(t))) return
      if (t.space === 'read' && (!validId(t.id) || (pin.space === 'read' && t.id === pin.id))) return
      seen.add(key(t))
      targets.push({t,reason,group})
    }
    const {keys,blocked,changed} = addSources(library,db,research,result.entry,add)
    await addRegistered(db,research,result.entry,discoveries,add)
    if (phase !== 'primary' && keys.size) {
      for (const item of await findings()) {
        if (matches(item,keys)) add(finding(item.row),'新发现核对了同一份原件','source')
      }
      for (const item of await discoveries()) {
        if (matches(item,keys)) add(item.pin,'主动问题引用了同一份原件','source')
      }
    }
    const {same,quotes,possible} = phase === 'primary' || !db
      ? {same:[],quotes:[],possible:[]}
      : await matchTextAndUrls(result.entry,db,await researchTargets())
    for (const id of same) if (!blocked.has(id)) add(read(id),'同一网页 · 完整地址相同','web')
    for (const id of quotes) if (!blocked.has(id)) add(read(id),'摘录文字相同 · 归属和语境待核','excerpt')
    const counts = new Map()
    for (const hit of possible) {
      const kind = hit.kind || hit.space
      if (seen.has(key(hit)) || (hit.space === 'read' && blocked.has(hit.id))) continue
      if ((counts.get(kind) || 0) >= 2) continue
      counts.set(kind,(counts.get(kind) || 0) + 1)
      add(hit,hit.reason,'words')
    }
    const known = [], candidates = []
    const countsBySpace = new Map()
    for (const {t,reason,group} of targets) {
      const bucket = group + ':' + t.space
      const n = countsBySpace.get(bucket) ?? 0
      if (n >= (t.space === 'read' ? 96 : 12)) continue
      countsBySpace.set(bucket,n + 1)
      const {entry} = await lookup(t)
      if (!entry || entry.pin.hash === pin.hash) continue
      const item = {pin:entry.pin,reason,group,...preview(entry,90)}
      if (group === 'words' || group === 'excerpt') candidates.push(item)
      else known.push(item)
    }
    if (changed()) return {status:'changed'}
    return { ...resolved(result), known:diversify(known,16), candidates:diversify(candidates,8) }
  }

  return {
    'links.resolve':resolveLinks, 'links.search':searchLinks, 'links.related':relatedLinks,
  }
}
