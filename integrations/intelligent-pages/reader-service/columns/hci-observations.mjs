// Adapted from IntelligentOS-APP/hci/observations.js (MIT).
import { hasTable, Library } from '../library.mjs'
import { catalogDatabase, catalogIds, conceptSummary, normalDoi, ontologyMatches, refKey } from './hci-links.mjs'

const byCode = new Map([
  ['pr.pain_evidence.observed_data', 'observed'],
  ['pr.pain_evidence.participant_report', 'reported'],
  ['pr.pain_evidence.cited_data', 'cited'],
  ['pr.pain_evidence.author_assertion', 'asserted'],
])
const tierFor = { reported: 1, observed: 1, cited: 2, asserted: 3 }
export const firstHand = (row) => row.evidence === 'observed' || row.evidence === 'reported'
export const recordKey = (pid, number) => JSON.stringify([pid, number])

// 精读库按规范 DOI 和论文内编号校对到单条记录。歧义、缺失及重号都保留原图谱分级。
function verifyPains(catalog, papers, byKey, nodes) {
  const index = catalogIds(catalog)
  const byId = new Map()
  for (const p of papers.values()) {
    const id = index.get(normalDoi(p.doi))
    if (id) byId.set(id, byId.has(id) ? null : p.id)
  }
  const rows = catalog.prepare(
    "SELECT paper_id,pain_id,plain_pain,desired_outcome,pain_evidence," +
    "CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.ontology_ids') END ids " +
    'FROM pains',
  )
  // 顺序扫描大库，免去按论文编号排序原始 payload。相同编号出现两次即取消核对。
  const verified = new Map()
  for (const entry of rows.iterate()) {
    const pid = byId.get(entry.paper_id)
    if (!pid) continue
    const item = byKey.get(recordKey(pid, entry.pain_id))
    if (!item) continue
    if (verified.has(item)) {
      verified.set(item, null)
      continue
    }
    const code = byCode.get(entry.pain_evidence)
    const patch = {}
    if (code) {
      patch.disputed = tierFor[code] !== item.tier
      patch.tier = tierFor[code]
      patch.evidence = code
    }
    if (entry.plain_pain !== item.body || entry.desired_outcome !== item.goal) {
      patch.variant = true
      patch.body = entry.plain_pain || item.body
      patch.goal = entry.desired_outcome || item.goal
    }
    let ids
    if (nodes && entry.ids) {
      try { ids = JSON.parse(entry.ids) } catch { /* 无法核对的标注不参与概念联读。 */ }
    }
    if (Array.isArray(ids)) {
      patch.refs = [...new Set(ids)].map((id) => nodes.canonical.get(id)).filter(Boolean)
    }
    verified.set(item, patch)
  }
  // 整批扫描成功后再应用，避免出错时出现只校对了前半批的统计。
  for (const [item, patch] of verified) if (patch) Object.assign(item, patch)
}

// 分页和筛选分属不同读取批次。先重开当前授权的三个只读库，再凭宿主核过的
// 目录身份和版本复用最近一份纯数据索引。弱引用允许系统在闲置或内存紧张时回收。
let latest
function revision(library) {
  if (!(library instanceof Library) || !library.forSource) return null
  const atlas = library.forSource('atlas')
  const knowledge = library.forSource('knowledge')
  if (!atlas || !knowledge) return null
  const status = library.status()
  if (!status.rootExists || !status.libraryRevision) return null
  return JSON.stringify([library.root, atlas.root, knowledge.root, status.libraryRevision])
}

const cache = new WeakMap()
export function observations(library, db) {
  const warnings = []
  let nodes, catalog
  try { nodes = ontologyMatches(library, db) } catch {
    warnings.push('统一本体暂时不可用，无法核对概念标注。')
  }
  try { catalog = catalogDatabase(library) } catch { /* 下方提示精读资料缺失。 */ }
  const prior = cache.get(db)
  if (prior && prior.nodes === nodes && prior.catalog === catalog) return prior.source
  const key = nodes && catalog ? revision(library) : null
  if (key && latest?.key === key) {
    const source = latest.data.deref()
    if (source) {
      cache.set(db, { nodes, catalog, source })
      return source
    }
  }
  latest = undefined
  const topics = new Map()
  for (const t of db.prepare('SELECT id,label name,parent,family,description FROM topics').iterate()) {
    topics.set(t.id, t)
  }
  const papers = new Map()
  for (const p of db.prepare('SELECT id,title,doi,year,venue,category FROM papers').iterate()) {
    papers.set(p.id, p)
  }
  const mapped = hasTable(db, 'observation')
  const sql = 'SELECT p.pid,p.number,p.body,p.goal,p.role rawRole,p.tier,p.pain,p.need' +
    (mapped ? ',o.role,o.method,o.cluster' : '') + ' FROM pains p ' +
    (mapped ? 'LEFT JOIN observation o USING(pid,number) ' : '') +
    'ORDER BY p.pid,p.number'
  const items = []
  const byKey = new Map()
  const byPaper = new Map()
  for (const row of db.prepare(sql).iterate()) {
    if (!papers.has(row.pid)) continue
    const item = {
      ...row, role: row.role || '未映射', rawRole: row.rawRole || '', body: row.body || '',
      goal: row.goal || '', tier: row.tier ?? 0, atlasTier: row.tier ?? 0, evidence: 'atlas', refs: [],
    }
    const key = recordKey(row.pid, row.number)
    byKey.set(key, byKey.has(key) ? null : item)
    if (!byPaper.has(row.pid)) byPaper.set(row.pid, [])
    byPaper.get(row.pid).push(item)
    items.push(item)
  }
  // 以年份稳定排序，保留数据库里同年的论文和痛点编号顺序。
  items.sort((a, b) => (papers.get(b.pid).year || 0) - (papers.get(a.pid).year || 0))
  try { verifyPains(catalog, papers, byKey, nodes) } catch {
    warnings.push('精读痛点暂时不可用，仅显示图谱分级，未核对的记录不计入一手材料。')
  }
  // 论文标签包含整篇论文的所有记录，直接标注只覆盖这一条痛点，两种数量不可相加。
  const direct = new Map()
  for (const row of items) {
    for (const ref of row.refs) {
      const key = refKey(ref.namespace, ref.id)
      if (!direct.has(key)) direct.set(key, [])
      direct.get(key).push(row)
    }
  }
  for (const id of papers.keys()) if (!byPaper.has(id)) papers.delete(id)
  const source = { items, byKey, byPaper, topics, papers, direct, nodes, warnings }
  cache.set(db, { nodes, catalog, source })
  if (key && !warnings.length && key === revision(library)) latest = { key, data: new WeakRef(source) }
  return source
}

export function conceptResearch(library, db, namespace, id) {
  if (!namespace || !id) return null
  const mapping = ontologyMatches(library, db)
  if (mapping.canonical.get(id)?.namespace !== namespace) return null
  const summary = conceptSummary(db, mapping, namespace, id)
  const source = observations(library, db)
  const direct = source.direct.get(refKey(namespace, id))?.length || 0
  return summary || direct ? { summary, direct, warnings: source.warnings } : null
}

export function highlights(db, source, id, family) {
  const { byPaper, papers } = source
  const chosen = family === 'needs' || family === 'pains'
    ? byPaper.keys()
    : db.prepare('SELECT pid FROM tags WHERE tid=?').all(id).map((r) => r.pid)
  const samples = []
  for (const pid of chosen) {
    const rows = (byPaper.get(pid) || []).filter((r) =>
      family === 'pains' ? r.pain === id : family === 'needs' ? r.need === id : true,
    )
    if (rows.length) samples.push(rows.reduce((a, b) => ((a.tier || 99) <= (b.tier || 99) ? a : b)))
  }
  return samples.sort((a, b) =>
    (a.tier || 99) - (b.tier || 99) || papers.get(b.pid).year - papers.get(a.pid).year ||
    String(a.pid).localeCompare(String(b.pid)),
  ).slice(0, 10)
}
