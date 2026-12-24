// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
import {hasTable, sha} from './library.mjs'
import {registry, resolved, validId, visible} from './link-records.mjs'
import {searchPapers} from './papers.mjs'
import {matchTextAndUrls} from './matches.mjs'

const read = (id) => ({ space: 'read', id })
const key = (t) => [t.space, t.id, t.version, t.space === 'finding' ? t.day : ''].join('|')
// Round robin by kind: one busy source or a hundred notes cannot bury the other routes.
function diversify(matches, limit) {
  const rank = new Map()
  return matches
    .map((row) => {
      const n = rank.get(row.pin.kind) ?? 0
      rank.set(row.pin.kind, n + 1)
      return { row, n }
    })
    .sort((a, b) => a.n - b.n)
    .slice(0, limit)
    .map((r) => r.row)
}


const sourceFamily = /^(raw\/(?:bodies|legacy\/news|producthunt)|wiki\/sources|researchOS\/sources)\/.+\.md$/
function sourceMatches(library, db, entry, add) {
  const blocked = new Set()
  if (!hasTable(db,'source') || !hasTable(db,'source_file')) return blocked
  const find = db.prepare('SELECT s.id FROM source s JOIN source_file f USING(path) WHERE s.path=? AND f.sha256=?')
  for (const ref of entry.refs.slice(0,60)) {
    if (!sourceFamily.test(ref.path) || !/^[a-f0-9]{64}$/.test(ref.sha256)) continue
    const rows = find.all(ref.path,ref.sha256)
    const bytes = library.bytes(ref.path,12*1024*1024)
    if (!bytes || sha(bytes) !== ref.sha256) {
      for (const row of rows) blocked.add(row.id)
      continue
    }
    for (const row of rows) add(read(row.id), '同一原件 · 已核对版本', 'source')
  }
  return blocked
}

export function linkQueries(library) {
  const reader = () => {
    const db = library.book()
    return hasTable(db, 'item') ? db : null
  }
  async function resolveLinks(targets) {
    if (!Array.isArray(targets) || targets.length > 64) throw new Error('invalid_target_count')
    const lookup = registry(library, targets.some(t => t?.space === 'read') ? reader() : null)
    return Promise.all(targets.map(async t => resolved(await lookup(t))))
  }
  async function searchLinks(text, group) {
    const term = typeof text === 'string' ? text.trim().toLowerCase() : ''
    if (term.length < 2 || term.length > 80) return []
    if (group === 'paper') return searchPapers(library,term)
    if (group !== 'reader') return []
    const db = reader()
    if (!db) return []
    const lookup = registry(library,db)
    const rows = db.prepare(
      'SELECT id FROM item WHERE ' + visible +
      ' AND instr(lower(title || char(10) || lead),?)>0 ORDER BY instr(lower(title),?)=0,day DESC,ord LIMIT 12'
    ).all(term,term)
    const hits = []
    for (const {id} of rows) {
      const {entry} = await lookup(read(id))
      if (entry) hits.push({...entry.pin, preview:entry.passages[0]?.text.slice(0,76)})
    }
    return hits
  }
  async function relatedLinks(target, phase) {
    const db = reader()
    const lookup = registry(library, db)
    const result = await lookup(target)
    if (!result.entry) return resolved(result)
    const { pin } = result.entry
    const seen = new Set([key(pin)])
    const targets = []
    function add(t, reason, group) {
      if (!validId(t.id) || seen.has(key(t))) return
      if (t.space === 'read' && pin.space === 'read' && t.id === pin.id) return
      seen.add(key(t))
      targets.push({ t, reason, group })
    }

    const blocked = sourceMatches(library,db,result.entry,add)
    const {same, quotes, possible} = phase === 'primary' || !db
      ? {same: [], quotes: [], possible: []}
      : await matchTextAndUrls(result.entry,db,[])
    for (const id of same) if (!blocked.has(id)) add(read(id), '同一网页 · 完整地址相同', 'web')
    for (const id of quotes) if (!blocked.has(id)) add(read(id), '摘录文字相同 · 归属和语境待核', 'excerpt')
    const counts = new Map()
    for (const hit of possible) {
      const kind = hit.kind || hit.space
      if (seen.has(key(hit)) || (hit.space === 'read' && blocked.has(hit.id))) continue
      if ((counts.get(kind) || 0) >= 2) continue
      counts.set(kind, (counts.get(kind) || 0) + 1)
      add(hit, hit.reason, 'words')
    }
    const known = [],
      candidates = []
    const countsBySpace = new Map()
    for (const { t, reason, group } of targets) {
      // Leave space for other channels even when one original has hundreds of cards.
      const bucket = group + ':' + t.space
      const n = countsBySpace.get(bucket) ?? 0
      if (n >= (t.space === 'read' ? 96 : 12)) continue
      countsBySpace.set(bucket, n + 1)
      const { entry } = await lookup(t)
      if (!entry || entry.pin.hash === pin.hash) continue
      const item = { pin: entry.pin, reason, group, preview: entry.passages[0]?.text.slice(0, 90) }
      if (group === 'words' || group === 'excerpt') candidates.push(item)
      else known.push(item)
    }
    return { ...resolved(result), known: diversify(known, 16), candidates: diversify(candidates, 8) }
  }


  return {
    'links.resolve': resolveLinks, 'links.search': searchLinks, 'links.related': relatedLinks,
  }
}
