// Report-specific subset of IntelligentOS-APP agentos/data/data.js (MIT).
import { hasTable, sha } from './library.mjs'
import { reportLead, reportSeries, citedRanges, selectedLines } from './format.mjs'
import { reportLinks, registeredCards, cardMentions } from './report-links.mjs'
import { readOriginal, selectedOriginal } from './originals.mjs'
import { localReports } from './local-reports.mjs'
import { readerHash, validId, visible } from './link-records.mjs'
import { draftIndex, indexedLinks, sourceSiblings, traceDossiers } from './report-navigation.mjs'
import { readingLinks, topicBook, trendAtlas } from './columns/library-editorial.mjs'

const fields = 'id,kind,grp,title,substr(lead,1,220) lead,day'
const full = 'id,kind,grp,title,lead,day,payload'
function archiveNumber(value) {
  if (typeof value === 'string' && /^(?:0|[1-9]\d{0,15})$/.test(value)) value = Number(value)
  return Number.isSafeInteger(value) && value >= 0 ? value : null
}
const report = "kind='report' AND " + visible
const sort = `case
  when instr(day,' 至 ') then substr(day,-10)
  when substr(day,6,1)='W' then date(substr(day,1,4)||'-01-04','-6 days','weekday 1','+'||(cast(substr(day,7,2) as int)*7-1)||' days')
  when length(day)=7 then date(day||'-01','+1 month','-1 day') else day end desc, ord`
const cut = x => typeof x === 'string' ? x.trim().slice(0,100) : ''
function shape({payload,...row}) {
  if (row.kind !== 'report') return row
  const md = JSON.parse(payload || '{}')?.md
  return {...row, lead:reportLead(typeof md === 'string' ? md : '', row.lead || '')}
}

export function reportQueries(library) {
  const book = () => {
    const db = library.book()
    return hasTable(db, 'item') ? db : null
  }
  const stats = () => {
    const db = book()
    const row = hasTable(db, 'meta') && db.prepare("SELECT v FROM meta WHERE k='stats'").get()
    const {reportsExist, runsExist} = library.status()
    const saved = row ? JSON.parse(row.v) : {}
    return {
      counts: {}, feeds: {}, ...saved,
      localOnly: !db && reportsExist, runsOnly: !db && !reportsExist && runsExist,
    }
  }
  const latest = () => book()?.prepare(`SELECT ${fields},payload FROM item JOIN
    (SELECT grp AS category, MAX(day) AS date FROM item WHERE ${report} GROUP BY grp)
    ON category=grp AND date=day WHERE ${report} ORDER BY ord`).all().map(shape) || []
  const recent = (kind, n, day) => book()?.prepare(`SELECT ${fields} FROM item WHERE kind=? AND ${visible}
    ${day ? 'AND day=?' : ''} ORDER BY day DESC,ord LIMIT ?`)
    .all(cut(kind), ...(day ? [cut(day)] : []), Number.isInteger(n) && n > 0 ? Math.min(n, 200) : 10) || []

  function browse(kind, params) {
    if (!['report','thread'].includes(kind)) throw new Error('unsupported_listing')
    const db = book()
    const q = cut(params?.q), group = cut(params?.group), day = cut(params?.day)
    const section = kind === 'report' ? report : "kind='thread'"
    const groups = db?.prepare(`SELECT grp,count(*) n FROM item WHERE ${section} GROUP BY grp ORDER BY min(ord)`).all() ?? []
    const values = []
    let filter = section
    if (group) { filter += ' AND grp=?'; values.push(group) }
    const periods = kind === 'report' && db
      ? db.prepare(`SELECT day,count(*) n FROM item WHERE ${filter} GROUP BY day ORDER BY day DESC`).all(...values) : []
    if (day) { filter += ' AND day=?'; values.push(day) }
    for (const term of q.split(/\s+/).filter(Boolean).slice(0,6)) {
      filter += ' AND instr(lower(search),lower(?))>0'
      values.push(term)
    }
    const count = db?.prepare('SELECT count(*) n FROM item WHERE ' + filter).get(...values).n ?? 0
    const pages = Math.max(1, Math.ceil(count / 24))
    const page = Math.max(1, Math.min(pages, parseInt(cut(String(params?.page))) || 1))
    const ordering = kind === 'report' ? sort : 'day DESC,ord'
    const rows = db?.prepare(`SELECT ${fields}, payload FROM item WHERE ${filter} ORDER BY ${ordering} LIMIT 24 OFFSET ?`)
      .all(...values, (page - 1) * 24).map(shape) ?? []
    return { count, groups, rows, q, group, day, page, pages, periods,
      scope:'', scopes:[], facet:'', lens:'', tag:'', atlas:null, buckets:null, tab:'' }
  }

  function sourceEntries(id) {
    const db = book()
    if (!validId(id) || !hasTable(db,'source') || !hasTable(db,'source_file')) return []
    return db.prepare(`SELECT DISTINCT s.path,f.sha256,f.proof FROM source s JOIN source_file f USING(path)
      JOIN item i ON i.id=s.id WHERE s.id=? AND ${visible} ORDER BY s.path`).all(id)
  }
  function detail(id) {
    if (!validId(id)) return null
    if (id.startsWith('record-')) {
      const number = archiveNumber(id.slice(7))
      if (number === null) return null
      const archive = library.archive()
      if (!hasTable(archive, 'records')) return null
      const row = archive.prepare(
        'SELECT kind,title,note,d,who,tag,quote,url,src FROM records WHERE id=?'
      ).get(number)
      if (!row) return null
      return {
        id, kind:'archive', title:row.title || row.kind, grp:row.kind, day:row.d, lead:row.note,
        links:[], materials:[], md:'',
        blocks:[{title:row.who, body:row.tag, quote:row.quote, url:row.url, meta:row.src}],
      }
    }
    const db = book()
    if (!db) return null
    const item = db.prepare(`SELECT ${full} FROM item WHERE id=? AND ${visible}`).get(id)
    if (!item) {
      if (!/^pitch-\d{4}-\d\d-\d\d-topic-/.test(id) || !hasTable(db,'meta')) return null
      const prior = db.prepare("SELECT i.id,i.title FROM meta m JOIN item i ON i.id=m.v WHERE m.k=? AND i.kind='topic'").get('prior:' + id)
      return prior && validId(prior.id) ? { prior, title:prior.title } : null
    }
    const data = JSON.parse(item.payload || '{}') || {}
    const links = readingLinks(library, id)
    traceDossiers(db,item,links)
    if (item.kind === 'report') {
      const related = new Set([id, ...links.map(x => x.id)])
      const others = db.prepare(`SELECT ${fields} FROM item WHERE ${report} AND day=? ORDER BY grp`).all(item.day)
      for (const row of others) if (!related.has(row.id)) links.push({...row, reason:'同期栏目 · 按日期浏览', weight:10})
    }
    const ids = Array.isArray(data.records) ? data.records.map(archiveNumber).filter(n => n !== null).slice(0,200) : []
    const archive = ids.length ? library.archive() : null
    const materials = hasTable(archive,'records') ? archive.prepare(`SELECT 'record-'||id id, kind grp, title, d day
      FROM records WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) : []
    return { ...data, ...item, blocks:Array.isArray(data.blocks) ? data.blocks : [],
      reportLinks:item.kind === 'report' ? indexedLinks(db,data) : undefined,
      md:typeof data.md === 'string' ? data.md : '', links, materials, linkHash:readerHash(item,sourceEntries(id)) }
  }
  function neighbours(item) {
    const db = book()
    if (!db || !['report','digest','weekly'].includes(item?.kind)) return []
    return ['<','>'].map(op => {
      const sql = `SELECT ${fields},json_extract(payload,'$.filename') filename FROM item
        WHERE kind=? AND grp=? AND day${op}? AND ${visible} ORDER BY day ${op === '<' ? 'DESC' : 'ASC'},ord`
      for (const row of db.prepare(sql).iterate(item.kind,cut(item.grp),cut(item.day))) {
        if (item.kind !== 'report' || reportSeries(row.filename || '') === reportSeries(typeof item.filename === 'string' ? item.filename : '')) return row
      }
      return null
    })
  }
  function original(id, query) {
    if (!validId(id)) return null
    query = query && typeof query === 'object' ? query : {}
    const entry = selectedOriginal(id, sourceEntries(id), query)
    if (!entry || query.digest !== undefined && query.digest !== entry.sha256) return null
    const raw = readOriginal(library,id,entry)
    if (raw === null) return null
    const pinned = query.sha !== undefined || query.at !== undefined
    if (pinned && (!id.startsWith('report-') || query.sha !== entry.sha256 || typeof query.at !== 'string' ||
        !/^[1-9]\d{0,7}$/.test(query.at))) return null
    const body = raw.replace(/\r\n/g,'\n')
    const parent = detail(id)
    if (!parent || parent.id !== id) return null
    const topic = parent.kind === 'topic' ? topicBook(library)?.index.get(id) : null
    const citations = Array.isArray(parent.citations) ? parent.citations : []
    const cited = topic ? topic.raw.originals.filter(o => o.src === entry.path)
      : citations.filter(o => o?.ref === entry.path).map(o => ({line:o.line,text:o.fact}))
    // 观澜标注另有自己的版本。旧版的行号不能套用到摘要已经变化的原文上。
    const refs = parent.kind === 'trend' ? trendAtlas(library)?.changes.get(id)?.refs : null
    const mark = refs?.find(r => r.path === entry.path)
    const sameFile = !!mark && mark.sha === entry.sha256 && Array.isArray(mark.lines)
    const ranges = pinned ? selectedLines(body, [Number(query.at)]) : mark
      ? (sameFile ? selectedLines(body,mark.lines) : []) : citedRanges(body,cited)
    if (pinned && !ranges.length) return null
    return { entry, body, hasTopic:!!topic, parentKind:parent.kind, citedCount:cited.length,
      ref:mark ? { title:mark.title, lines:mark.lines } : null, sameFile, ranges, pinned,
      siblings:sourceSiblings(book(),entry,id) }
  }
  const cards = () => hasTable(book(),'report_card')
  return {
    'data.stats': stats,
    'data.latestReports': latest,
    'data.recent': recent,
    'data.localReports': (series, issue, day) => {
      const draft = localReports(library, typeof series === 'string' ? series.slice(0,512) : '',
        typeof issue === 'string' ? issue.slice(0,1024) : '', day)
      if (draft.error || !draft.selected) return draft
      // 阅读站暂不可用时仍可独立阅读授权目录中的原稿。
      try { return draftIndex(book(), draft) }
      catch { return { ...draft, indexUnavailable:true } }
    },
    'data.browse': browse,
    'data.detail': detail,
    'data.neighbours': neighbours,
    'data.sourceFiles': id => sourceEntries(id).map(row => row.path),
    'data.originalDocument': original,
    'data.issueCards': x => x?.kind === 'report' && validId(x.id) ? (cards() ? registeredCards(book(),x.id) : new Map()) : null,
    'data.citedBy': x => validId(x?.id) && cards() ? cardMentions(book(),x) : [],
    'data.mentionedLater': x => x?.kind === 'product' && validId(x.id) && cards() ? cardMentions(book(),x,true) : [],
    'data.sameWebpage': x => validId(x?.id) && cards() && hasTable(book(),'edge') ?
      reportLinks(book(),cut(x.day)).filter(r => r.issue.id === x.id || r.pitch.id === x.id) : [],
    'research.readingMaterials': id => sourceEntries(id).map(({path,sha256}) => ({path,sha256,ref:sha(path).slice(0,20)})),
  }
}
