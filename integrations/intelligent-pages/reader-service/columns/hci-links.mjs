// Adapted from IntelligentOS-APP/hci/links.js (MIT).
// 所有路径由宿主和 Library 决定。已撤销的关联不能退回其他根目录。
const lenses = new Set(['people', 'mind', 'places', 'devices', 'actions', 'tech', 'policy'])
export const isLens = (family) => lenses.has(family)
export const refKey = (namespace, id) => namespace + ':' + id
export const normalDoi = (value) => typeof value === 'string' ? value.trim().toLowerCase() : ''
export const atlasDatabase = (library) =>
  (library?.forSource ? library.forSource('atlas') : library)?.database?.('data/atlas.sqlite')
export const catalogDatabase = (library) =>
  library.forSource?.('knowledge')?.database('reports/v7-library/db/catalog.sqlite')

// 缓存绑定本批只读连接。每次使用前仍向宿主取得授权来源，跨项目或刷新后不共享。
const byAtlas = new WeakMap()
export function ontologyMatches(library, atlas = atlasDatabase(library)) {
  const core = library.forSource?.('knowledge')?.database('Core-Ontology/dist/ontology_unified.sqlite')
  if (!core || !atlas) throw Error('missing_ontology_or_atlas')
  const previous = byAtlas.get(atlas)
  if (previous?.core === core) return previous.mapping
  const canonical = new Map()
  const nodes = core.prepare(
    "SELECT n.namespace,n.id,coalesce(nullif(i.zh,''),n.label) label FROM canonical_nodes n " +
    "LEFT JOIN node_i18n i USING(namespace,id) WHERE coalesce(n.status,'') NOT IN ('retired','merged','deprecated')",
  )
  for (const { namespace, id, label } of nodes.iterate()) {
    if (!namespace || !id) continue
    canonical.set(id, canonical.has(id) ? null : { namespace, id, name: label || id })
  }
  const byTopic = new Map()
  const byNode = new Map()
  for (const row of atlas.prepare('SELECT id,family,label,n FROM topics').iterate()) {
    if (!isLens(row.family)) continue
    const namespace = canonical.get(row.id)?.namespace
    if (!namespace) continue
    const link = { ...row, namespace }
    byTopic.set(row.id, link)
    byNode.set(refKey(namespace, row.id), link)
  }
  const mapping = { byTopic, byNode, canonical }
  byAtlas.set(atlas, { core, mapping })
  return mapping
}

export function conceptSummary(db, mapping, namespace, id) {
  const match = mapping.byNode.get(refKey(namespace, id))
  if (!match || match.namespace !== namespace || match.id !== id) return null
  const scope = ' FROM tags t JOIN pains p USING(pid) WHERE t.tid=?'
  const counts = db.prepare(
    'SELECT count(*) n,count(DISTINCT p.need) needs,count(DISTINCT p.pain) pains' + scope,
  ).get(id)
  const top = db.prepare(
    'SELECT p.need id,coalesce((SELECT label FROM topics WHERE id=p.need),p.need) name,count(*) n' +
    scope + ' GROUP BY p.need ORDER BY n DESC,id LIMIT 3',
  ).all(id)
  return { ...match, counts, top }
}

// DOI 只用于核对两份目录。两端任何一端有重号，都不得把第一篇的证据套到另一篇。
const catalogIndexes = new WeakMap()
export function catalogIds(catalog) {
  if (!catalog) throw Error('missing_catalog')
  if (catalogIndexes.has(catalog)) return catalogIndexes.get(catalog)
  const ids = new Map()
  for (const row of catalog.prepare("SELECT paper_id,doi FROM papers WHERE doi IS NOT NULL AND doi<>''").iterate()) {
    const key = normalDoi(row.doi)
    if (key) ids.set(key, ids.has(key) ? null : row.paper_id)
  }
  catalogIndexes.set(catalog, ids)
  return ids
}

export function catalogId(atlas, catalog, doi) {
  const key = normalDoi(doi)
  if (!key) return undefined
  const id = catalogIds(catalog).get(key)
  if (!id) return id
  const found = atlas.prepare('SELECT id FROM papers WHERE lower(trim(doi))=? LIMIT 2').all(key)
  return found.length === 1 ? id : null
}

export function enrichPaper(library, db, paper, warnings) {
  if (paper.doi) {
    const matches = db.prepare('SELECT id FROM papers WHERE trim(doi)=? COLLATE NOCASE LIMIT 2').all(paper.doi.trim())
    if (matches.length > 1) {
      paper.ambiguousDoi = true
      warnings.push('此 DOI 对应多篇论文，仅显示当前图谱记录。')
    }
  }
  if (paper.doi && !paper.ambiguousDoi) {
    try {
      const catalog = catalogDatabase(library)
      const id = catalogIds(catalog).get(normalDoi(paper.doi))
      if (id) {
        paper.evidence = catalog.prepare(
          'SELECT prompt_version,core_takeaway,real_world_problem,practical_implication,core_mechanism FROM papers WHERE paper_id=?',
        ).get(id)
      } else if (id === null) {
        paper.ambiguousDoi = true
        warnings.push('此 DOI 对应多条目录记录，无法唯一核对精读资料。')
      }
    } catch {
      warnings.push('精读库暂时不可用，以下保留图谱资料。')
    }
  }

  // 站库曾复用编号，必须同时核对来源库、旧编号、年份和英文原题。
  if (paper.origin && paper.legacy != null && paper.year != null && paper.en) {
    try {
      const site = library.forSource?.('site')?.database('db/hci_questions.db')
      if (!site) throw Error('missing_site')
      paper.site = site.prepare(
        'SELECT DISTINCT question FROM papers JOIN questions USING(paper_ref_id) ' +
        'WHERE database_file=? AND paper_id=? AND paper_year=? AND paper_title=? ' +
        "AND trim(question)<>'' ORDER BY question LIMIT 5",
      ).all(paper.origin + '.db', paper.legacy, paper.year, paper.en)
    } catch {
      warnings.push('网站问题库暂时不可用，以下保留图谱资料。')
    }
  } else {
    paper.siteMissingIdentity = true
  }
}

const doiSets = new WeakMap()
export function uniqueAtlasDois(library) {
  try {
    const db = atlasDatabase(library)
    if (!db) return new Set()
    if (doiSets.has(db)) return doiSets.get(db)
    const values = new Set()
    for (const row of db.prepare(
      "SELECT lower(trim(doi)) doi FROM papers WHERE trim(doi)<>'' GROUP BY lower(trim(doi)) HAVING count(*)=1",
    ).iterate()) values.add(row.doi)
    doiSets.set(db, values)
    return values
  } catch {
    return new Set()
  }
}
