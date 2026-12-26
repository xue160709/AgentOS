// 本地原稿和收录版通过完整的相对文件名对应，重名或版本不明时留给读者核对。
import { posix } from 'node:path'
import { safeName, sha } from './library.mjs'
import { validId, visible } from './link-records.mjs'
import { linkQueries } from './metrics.mjs'

export function issueName(name) {
  if (typeof name !== 'string') return ''
  const relative = name.replace(/^daily-reports\//, '')
  return relative.length <= 1024 && relative.split('/').every(part => safeName(part) && part.toUpperCase() !== 'EN') &&
    /^\d{4}-(?:W\d{2}|\d{2}).*\.md$/i.test(posix.basename(relative)) ? relative : ''
}

const issueSQL = "kind='report' AND " + visible
const fileField = "json_extract(payload,'$.filename')"

export function draftIndex(db, draft) {
  const name = issueName(draft.selected)
  if (!db || !name || typeof draft.md !== 'string') return draft
  const rows = db.prepare(`SELECT id, day, json_extract(payload,'$.md') md,
      json_extract(payload,'$.reader_md_sha') reader, json_extract(payload,'$.source_md_sha') source
    FROM item WHERE ${issueSQL} AND ${fileField} IN (?,?) LIMIT 2`).all(name, 'daily-reports/' + name)
  if (rows.length > 1) return { ...draft, ambiguous:true }
  const row = rows[0]
  if (!row || !validId(row.id) || typeof row.md !== 'string' || !dayMatches(name, row.day)) return draft
  const matches = row.reader || row.source
    ? sha(row.md) === row.reader && sha(draft.md) === row.source
    : row.md === draft.md
  return { ...draft, indexed:{ id:row.id, day:row.day, matches } }
}

function dayMatches(file, day) {
  const isoDay = /^(\d{4}-\d\d-\d\d)\.md$/i.exec(posix.basename(file))?.[1]
  return !isoDay || isoDay === day
}

// 只在阅读站已收录的目标中解析相对链接。无论链接写了什么，都不据此打开文件。
export function indexedLinks(db, data) {
  const file = issueName(data.filename)
  if (!file || typeof data.md !== 'string' || !/\.md\b/i.test(data.md)) return {}
  const targets = new Map()
  for (const match of data.md.matchAll(/\]\(([^)\n]+\.md)(?:#[^)]*)?\)/gi)) {
    try {
      const raw = decodeURIComponent(match[1])
      if (posix.isAbsolute(raw) || raw.includes('\\') || raw.includes(':')) continue
      const target = issueName(posix.join(posix.dirname(file),raw))
      if (!target || target === file) continue
      targets.set(match[1],target)
      targets.set(encodeURI(raw),target)
    } catch { /* 编码损坏的链接只保留正文。 */ }
  }
  if (!targets.size) return {}
  const names = [...new Set(targets.values())].flatMap(name => [name,'daily-reports/' + name])
  const found = new Map()
  for (const row of db.prepare(`SELECT id,day,${fileField} filename FROM item
    WHERE ${issueSQL} AND ${fileField} IN (SELECT value FROM json_each(?))`).all(JSON.stringify(names))) {
    const name = issueName(row.filename)
    found.set(name, !found.has(name) && validId(row.id) && dayMatches(name,row.day) ? row.id : null)
  }
  return Object.fromEntries([...targets].flatMap(([key,name]) => found.get(name) ? [[key,found.get(name)]] : []))
}

// 与原版 dossierLeg 保持一致。只有两段关系的类型和理由都吻合时才展示中间专题。
function dossierLeg(kind, reason) {
  if (kind === 'topic') return reason === '编选关联' || reason === '编选关联 · 所求专题'
  if (kind === 'report') return reason === '专题引用日报'
  if (kind === 'opportunity') return reason === '对应机会'
  return ['trend','future','voice','note'].includes(kind) && reason === '专题联读'
}
export function traceDossiers(db, item, links) {
  const indirect = new Map(links.filter(row => row.reason === '经痛点专题联读').map(row => [row.id,row]))
  if (!indirect.size) return
  const hubs = new Map(links.filter(row => row.kind === 'need' && dossierLeg(item.kind,row.reason)).map(row => [row.id,row]))
  if (!hubs.size) return
  const ids = JSON.stringify([...hubs.keys()])
  const follow = db.prepare(`WITH hub(id) AS (SELECT value FROM json_each(?))
    SELECT a via,b target,reason FROM edge JOIN hub ON a=hub.id
    UNION ALL SELECT b via,a target,reason FROM edge JOIN hub ON b=hub.id`)
  for (const edge of follow.iterate(ids)) {
    const row = indirect.get(edge.target), hub = hubs.get(edge.via)
    if (!hub || !row || !dossierLeg(row.kind,edge.reason) || row.via?.some(v => v.id === hub.id)) continue
    row.via ??= []
    row.via.push({ id:hub.id, title:hub.title })
  }
}

const privateId = /^(?:innovation|note|quote|line|echo|excerpt|pair|opp|trail|join|day|digest|review|check|record)-/
// 仅在本次原件已通过完整摘要核验后调用，按原件登记表反查，同一类的第二条排在其他类之后。
export function sourceSiblings(db, entry, id) {
  const seen = new Set(), kinds = new Set(), first = [], others = []
  const rows = db.prepare(`SELECT sibling.* FROM (${linkQueries.siblings}) sibling JOIN item USING(id)
    WHERE ${visible.replace('kind','item.kind')} ORDER BY item.day DESC,item.ord`)
  for (const row of rows.iterate(entry.path,entry.sha256,id)) {
    if (!validId(row.id) || seen.has(row.id) || privateId.test(row.id)) continue
    seen.add(row.id)
    if (kinds.has(row.kind)) others.push(row)
    else { first.push(row); kinds.add(row.kind) }
  }
  return first.concat(others)
}
