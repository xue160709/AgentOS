import { readerHash, validId } from '../link-records.mjs'
import { editorialQueries, metadata, previewLinks, topicBook, trendAtlas } from './library-editorial.mjs'
import { linkedChanges, selectTopics } from './library-projection.mjs'
import { hasTable, iso, today } from '../library.mjs'
import { browsePitches } from './pitches.mjs'

const PAGE_SIZE = 24
const MAX_BLOCKS = 12
const MAX_GROUPS = 500
const MAX_NOTE_GROUPS = 1000

const KINDS = new Set([
  'all', 'archive', 'inspiration', 'quote', 'note', 'trend', 'review', 'digest', 'future', 'judgment', 'need',
  'case', 'pulse', 'opportunity', 'product', 'tech', 'topic', 'innovation',
  'story', 'weekly', 'fresh', 'new', 'angle', 'old', 'pitches',
])

const ADVICE = new Map([
  ['try', '先试'],
  ['observe', '观察'],
  ['hold', '暂缓'],
])

const FUTURE_TABS = ['all', 'recent', 'attention', 'selected', 'archived']
const SELECTED_STATUSES = new Set(['selected', 'under_test', 'realized'])

const cut = (value, max = 100) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const clip = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '')

function clipScalar(value, max) {
  if (typeof value === 'string') return value.trim() ? value.slice(0, max) : ''
  if (typeof value === 'number' && Number.isFinite(value)) return String(value).slice(0, max)
  return ''
}

function clampPage(raw, pages) {
  const n = Number.isInteger(raw)
    ? raw
    : parseInt(typeof raw === 'string' ? raw.trim().slice(0, 12) : '', 10)
  return Math.max(1, Math.min(pages, Number.isFinite(n) && n > 0 ? n : 1))
}

const jsonField = path => `CASE WHEN json_valid(payload) THEN json_extract(payload,'${path}') END`

function parseObject(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('{')) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function pruneValue(value, depth = 0) {
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string') return value.slice(0, 300)
  if (depth >= 3 || typeof value !== 'object') return undefined
  if (Array.isArray(value)) {
    const out = []
    for (const entry of value.slice(0, 20)) {
      const next = pruneValue(entry, depth + 1)
      if (next !== undefined) out.push(next)
    }
    return out
  }
  const out = {}
  for (const [key, entry] of Object.entries(value).slice(0, 24)) {
    const next = pruneValue(entry, depth + 1)
    if (next !== undefined) out[key] = next
  }
  return out
}

function shapeBlocks(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('[')) return undefined
  let parsed
  try { parsed = JSON.parse(raw) } catch { return undefined }
  if (!Array.isArray(parsed)) return undefined
  const out = []
  for (const entry of parsed) {
    if (out.length >= MAX_BLOCKS) break
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const block = {}
    if (typeof entry.title === 'string' && entry.title) block.title = entry.title.slice(0, 200)
    if (typeof entry.body === 'string' && entry.body) block.body = entry.body.slice(0, 800)
    if (typeof entry.quote === 'string' && entry.quote) block.quote = entry.quote.slice(0, 800)
    if (typeof entry.meta === 'string' && entry.meta) block.meta = entry.meta.slice(0, 240)
    if (Object.keys(block).length) out.push(block)
  }
  return out.length ? out : undefined
}

function shapeGuest(raw) {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('[')) {
    try {
      const arr = JSON.parse(trimmed)
      if (Array.isArray(arr)) {
        const joined = arr.filter(x => typeof x === 'string' && x.trim()).join('、')
        return joined.slice(0, 200)
      }
    } catch { /* fall through to plain string */ }
  }
  return raw.slice(0, 200)
}

function shapeGrowth(raw) {
  const obj = parseObject(raw)
  if (!Object.keys(obj).length) return undefined
  const pruned = pruneValue(obj, 0)
  return pruned && Object.keys(pruned).length ? pruned : undefined
}

function shapeItem(row) {
  const item = {
    id: String(row.id ?? ''),
    kind: String(row.kind ?? ''),
    grp: clip(row.grp, 120),
    title: clip(row.title, 400),
    lead: clip(row.lead, 220),
    day: clip(row.day, 64),
  }
  const blocks = shapeBlocks(row.blocks)
  if (blocks) item.blocks = blocks
  const code = clipScalar(row.code, 80)
  if (code) item.code = code
  const ask = clipScalar(row.ask, 400)
  if (ask) item.ask = ask
  const guest = shapeGuest(row.guest)
  if (guest) item.guest = guest
  if (row.revision) item.revision = clipScalar(row.revision, 128)
  if (row.test) item.test = clipScalar(row.test, 400)
  if (row.angles) {
    try {
      const angles = JSON.parse(row.angles)
      if (Array.isArray(angles)) item.angles = angles.filter(a => typeof a?.name === 'string')
        .slice(0, 12).map(a => ({name:clip(a.name,100),plan:clip(a.plan,800)}))
    } catch { /* 旧版摘要可能没有结构化写法。 */ }
  }
  const growth = shapeGrowth(row.growth)
  if (growth) item.growth = growth
  return item
}

function sliceFutures(rows, todayStr) {
  const buckets = Object.fromEntries(FUTURE_TABS.map(key => [key, []]))
  const baseMs = Date.parse(todayStr)
  const cutoff30 = new Date(baseMs - 29 * 86_400_000).toISOString().slice(0, 10)
  const within30 = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && d <= todayStr && d >= cutoff30
  for (const row of rows) {
    const g = parseObject(row.growth)
    if (g.status === 'abandoned') {
      buckets.archived.push(row.id)
      continue
    }
    buckets.all.push(row.id)
    if (within30(g.created)) buckets.recent.push(row.id)
    if (g.recommendation?.recommend || within30(g.attention)) buckets.attention.push(row.id)
    if (SELECTED_STATUSES.has(g.status)) buckets.selected.push(row.id)
  }
  return buckets
}

function archivePage(library, p, q, group, day) {
  const db = library.archive?.()
  const base = {available:false,rows:[],count:0,page:1,pages:1,q,group,day,groups:[],facet:'',tab:''}
  if (!hasTable(db, 'records')) return base
  const groups = db.prepare('SELECT kind grp,count(*) n FROM records GROUP BY kind ORDER BY n DESC LIMIT 500').all()
  const filters = ['id >= 0'], bind = []
  if (group) { filters.push('kind=?'); bind.push(group) }
  if (day) { filters.push('d=?'); bind.push(day) }
  for (const term of q.split(/\s+/).filter(Boolean).slice(0,6)) {
    filters.push("instr(lower(coalesce(title,'')||' '||coalesce(note,'')),lower(?))>0")
    bind.push(term)
  }
  const where = filters.join(' AND ')
  const count = db.prepare('SELECT count(*) n FROM records WHERE '+where).get(...bind).n
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE)), page = clampPage(p.page,pages)
  const rows = db.prepare(`SELECT 'record-'||id id,'archive' kind,kind grp,coalesce(title,kind) title,
    substr(note,1,180) lead,d day FROM records WHERE ${where} ORDER BY id DESC LIMIT ${PAGE_SIZE} OFFSET ?`)
    .all(...bind,(page-1)*PAGE_SIZE).map(shapeItem)
  return {...base,available:true,groups,rows,count,page,pages}
}

// 书桌和关联操作以完整原文及已登记摘要固定版本，不使用显示用的 220 字摘要。
function addVersions(db,rows) {
  const original = db.prepare('SELECT id,kind,grp,title,lead,day,payload FROM item WHERE id=? AND json_valid(payload)')
  const refs = hasTable(db,'source') && hasTable(db,'source_file') && db.prepare(
    'SELECT s.path,f.sha256 FROM source s JOIN source_file f USING(path) WHERE s.id=? ORDER BY s.path')
  for (const row of rows) {
    const raw = original.get(row.id)
    if (!raw) continue
    try {
      row.linkHash = readerHash(raw,refs ? refs.all(row.id) : [])
      row.linkTitle = raw.title
    } catch { /* 结构损坏的旧条目只提供可读摘要，不为它生成版本凭据。 */ }
  }
}

export function libraryQueries(library) {
  const book = () => {
    const db = library?.book?.()
    if (!db || !hasTable(db, 'item')) return null
    return db.prepare('SELECT 1 FROM item LIMIT 1').get() ? db : null
  }

  function browse(kind, params) {
    if (typeof kind !== 'string' || !KINDS.has(kind)) throw new Error('unsupported_listing')
    if (kind === 'pitches') return browsePitches(library, params)

    const p = params && typeof params === 'object' ? params : {}
    const q = cut(p.q)
    const group = cut(p.group)
    const day = cut(p.day)
    if (kind === 'archive') return archivePage(library,p,q,group,day)
    const rawFacet = cut(p.facet)
    const facet = kind === 'opportunity'
      ? (ADVICE.has(rawFacet) ? rawFacet : '')
      : (kind === 'need' && rawFacet === 'dilemma' ? 'dilemma' : '')
    const rawTab = cut(p.tab)
    const tab = kind === 'future' ? (FUTURE_TABS.includes(rawTab) ? rawTab : 'all') : ''
    const view = kind === 'note' && cut(p.view) === 'books' ? 'books' : ''
    const bookTitle = kind === 'note' && typeof p.book === 'string' ? p.book.slice(0, 500) : ''
    const chapterName = bookTitle && typeof p.chapter === 'string' ? p.chapter.slice(0, 1024) : ''
    const chapterRef = bookTitle && typeof p.chapterRef === 'string' ? p.chapterRef.slice(0, 128) : ''

    const db = book()
    if (!db) {
      return {
        available: false,
        count: 0,
        page: 1,
        pages: 1,
        rows: [],
        groups: [],
        q,
        group,
        day,
        facet,
        tab,
      }
    }

    const groups = kind === 'all' ? [] : db.prepare(
      `SELECT coalesce(grp,'') grp, count(*) n
       FROM item WHERE kind=?
       GROUP BY 1
       ORDER BY min(ord), 1
       LIMIT ${MAX_GROUPS}`
    ).all(kind).map(r => ({ grp: clip(r.grp, 120), n: r.n }))

    const all = kind === 'all'
    const wh = all ? [`(kind<>'report' OR instr('/'||upper(coalesce(${jsonField('$.filename')},'')),'/EN/')=0)`] : ['kind=?']
    const bind = all ? [] : [kind]
    const atlas = kind === 'trend' ? trendAtlas(library) : null
    const {lens,tag,ids} = linkedChanges(atlas,p)
    const add = (sql, ...vals) => { wh.push(sql); bind.push(...vals) }

    if (ids) add('id IN (SELECT value FROM json_each(?))', JSON.stringify(ids))
    let buckets, activeIds
    if (kind === 'future') {
      const inventory = db.prepare(
        `SELECT id, ${jsonField('$.growth')} growth FROM item WHERE kind='future' ORDER BY ord`
      ).all()
      const idBuckets = sliceFutures(inventory, today())
      activeIds = idBuckets.all
      buckets = Object.fromEntries(FUTURE_TABS.map(key => [key, idBuckets[key].length]))
      add('id IN (SELECT value FROM json_each(?))', JSON.stringify(idBuckets[tab]))
    }

    if (group) add('grp=?', group)
    if (day) add('day=?', day)

    const terms = q.split(/\s+/).filter(Boolean).slice(0, 6)
    if (terms.length) {
      const simple = `coalesce(search,'')||' '||coalesce(title,'')||' '||coalesce(lead,'')`
      const hay = all || kind === 'topic' || kind === 'story'
        ? `${simple}||CASE WHEN kind IN ('topic','story') THEN ' '||substr(id,7)||' '||coalesce(${jsonField('$.code')},'')||' '||coalesce(${jsonField('$.guest')},'')||' '||coalesce(${jsonField('$.ask')},'')||' '||coalesce(${jsonField('$.angles')},'')||' '||coalesce(${jsonField('$.section')},'') ELSE '' END`
        : simple
      const topics = all ? topicBook(library) : null
      const pins = topics ? selectTopics(topics,{view:'index',q}).rows.map(t=>t.id) : []
      const match = terms.map(() => `instr(lower(${hay}),lower(?))>0`).join(' AND ')
      if (pins.length) add(`((${match}) OR id IN (SELECT value FROM json_each(?)))`,...terms,JSON.stringify(pins))
      else add(match,...terms)
    }

    // 先统计关键词下的所有类型，再应用单个类型，切换期间保持同一组计数。
    const scopes = all ? db.prepare(`SELECT kind,count(*) n FROM item WHERE ${wh.join(' AND ')}
      GROUP BY kind ORDER BY n DESC,kind`).all(...bind) : []
    const scope = all && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(cut(p.scope)) ? cut(p.scope) : ''
    if (scope) add('kind=?',scope)

    let suggestions
    if (kind === 'opportunity') {
      const counts = new Map(
        db.prepare(
          `SELECT ${jsonField('$.blocks[0].title')} title, count(*) n
           FROM item WHERE ${wh.join(' AND ')}
           GROUP BY 1`
        ).all(...bind).map(r => [r.title, r.n])
      )
      suggestions = [...ADVICE]
        .map(([key, label]) => ({ key, label, n: counts.get('建议 · ' + label) || 0 }))
        .filter(v => v.n > 0)
    }

    if (kind === 'opportunity' && facet) {
      add(`${jsonField('$.blocks[0].title')}=?`, '建议 · ' + ADVICE.get(facet))
    } else if (kind === 'need' && facet === 'dilemma') {
      wh.push(`${jsonField('$.blocks[0].title')}='两难之间'`)
    }

    let notes
    if (kind === 'note') {
      const sectionExpr = `coalesce(${jsonField('$.blocks[0].title')},'')`
      const authorExpr = `coalesce(${jsonField('$.blocks[0].body')},'')`
      if (!bookTitle && view === 'books') {
        const books = db.prepare(
          `SELECT coalesce(title,'') title, max(${authorExpr}) author, count(*) n, max(coalesce(day,'')) latest
           FROM item WHERE ${wh.join(' AND ')}
           GROUP BY coalesce(title,'')
           ORDER BY latest DESC, title
           LIMIT ${MAX_NOTE_GROUPS}`
        ).all(...bind).map(b => ({
          title: clip(b.title, 300),
          author: clip(b.author, 200),
          n: b.n,
          latest: clip(b.latest, 64),
        }))
        return {
          available: true,
          count: books.reduce((sum, b) => sum + b.n, 0),
          page: 1,
          pages: 1,
          rows: [],
          groups,
          q,
          group,
          day,
          facet,
          tab,
          notes: { books },
        }
      }
      if (bookTitle) {
        add('title=?', bookTitle)
        const chapters = db.prepare(
          `SELECT ${sectionExpr} name, count(*) n, min(id) ref
           FROM item WHERE ${wh.join(' AND ')}
           GROUP BY 1
           ORDER BY min(ord), 1
           LIMIT ${MAX_NOTE_GROUPS}`
        ).all(...bind).map(c => {
          const name = clip(c.name, 1024)
          // 超长中文章节名经 URL 编码会超出宿主导航长度。仅借用本书笔记定位。
          const compact = validId(c.ref) && new URLSearchParams({ chapter:name }).toString().length > 1800
          return { name, n:c.n, ...(compact ? {ref:c.ref} : {}) }
        })
        const fromNote = chapterRef && validId(chapterRef)
          ? db.prepare(`SELECT ${sectionExpr} name FROM item WHERE id=? AND kind='note' AND title=?`).get(chapterRef, bookTitle)
          : null
        const chapter = chapterRef ? fromNote?.name : chapterName
        notes = { title: bookTitle, chapter: clip(chapter,1024), chapters }
        if (chapterRef) notes.chapterRef = chapterRef
        if (chapter) add(`${sectionExpr}=?`, chapter)
        else if (chapterRef) add('0')
      }
    }

    const whereClause = wh.join(' AND ')
    const count = all ? scopes.reduce((n,r)=>n+(!scope || scope===r.kind?r.n:0),0)
      : db.prepare(`SELECT count(*) n FROM item WHERE ${whereClause}`).get(...bind).n
    const pages = Math.max(1, Math.ceil(count / PAGE_SIZE))
    const page = clampPage(p.page, pages)

    let sort = 'day DESC, ord ASC'
    if (kind === 'topic' || kind === 'future') sort = 'ord ASC'
    if (kind === 'future' && tab === 'recent') {
      sort = `coalesce(${jsonField('$.growth.created')},'') DESC, ord ASC`
    }
    if (kind === 'trend') {
      sort = "CASE grp WHEN '本期变化' THEN 0 WHEN '大趋势' THEN 1 ELSE 2 END, ord ASC"
    }

    const orderParams = []
    if (all) {
      sort = "CASE kind WHEN 'story' THEN 0 WHEN 'topic' THEN 0 WHEN 'need' THEN 1 WHEN 'trend' THEN 2 WHEN 'voice' THEN 3 WHEN 'interview' THEN 4 WHEN 'report' THEN 5 ELSE 6 END, " + sort
      if (q) {
        sort = "CASE WHEN id=? THEN 0 WHEN kind IN ('story','topic') AND instr(lower(title),lower(?))>0 THEN 1 WHEN kind IN ('story','topic') THEN 2 WHEN instr(lower(title),lower(?))>0 THEN 3 ELSE 4 END, " + sort
        orderParams.push('topic-'+q.toUpperCase(),q,q)
      }
    }
    const rows = db.prepare(
      `SELECT id, kind, coalesce(grp,'') grp, coalesce(title,'') title,
              substr(coalesce(lead,''), 1, 220) lead, coalesce(day,'') day,
              ${jsonField('$.blocks')} blocks,
              ${jsonField('$.code')} code,
              ${jsonField('$.ask')} ask,
              ${jsonField('$.guest')} guest,
              ${jsonField('$.angles')} angles,
              ${jsonField('$.revision')} revision,
              ${jsonField('$.test')} test,
              ${jsonField('$.growth')} growth
       FROM item
       WHERE ${whereClause}
       ORDER BY ${sort}
       LIMIT ${PAGE_SIZE} OFFSET ?`
    ).all(...bind, ...orderParams, (page - 1) * PAGE_SIZE).map(shapeItem)
    addVersions(db,rows)
    if (kind === 'future') {
      const missions = db.prepare(`SELECT ${jsonField('$.research.missions')} missions FROM item WHERE id=?`)
      const claims = hasTable(db,'edge') && db.prepare(`WITH ids AS (
        SELECT b target,reason FROM edge WHERE a=? UNION ALL SELECT a,reason FROM edge WHERE b=?)
        SELECT count(DISTINCT id) n FROM item JOIN ids ON ids.target=item.id
        WHERE kind='judgment' AND (reason='登记假设' OR reason LIKE '合并自 %')`)
      for (const row of rows) {
        const raw = missions.get(row.id)?.missions
        const tasks = typeof raw === 'string' && raw.startsWith('[') ? JSON.parse(raw) : []
        row.missions = tasks.filter(m => /^[a-zA-Z0-9_-]{1,120}$/.test(m?.id) && m.question)
          .slice(0,24).map(m => ({id:m.id,title:clip(m.question,300),status:clip(m.status_zh,50)}))
        row.claimCount = claims ? claims.get(row.id,row.id).n : 0
      }
    }
    const enriched = ['need','trend','future','opportunity','voice','interview','quote','story','review','digest','new','fresh']
    if (enriched.includes(kind)) {
      for (const row of rows) {
        Object.assign(row,previewLinks(library,row))
        const change = atlas?.changes.get(row.id) || atlas?.groups.get(row.id)
        if (change) {
          row.change = {name:change.name,stage:change.stage,status:change.status}
          if (lens && change.angles?.[lens]) row.ask = change.angles[lens]
        }
      }
    }
    const dates = ['trend','opportunity'].includes(kind) ? db.prepare(
      `SELECT max(CASE WHEN date(day)=day THEN day END) latestDay,
         count(*)-count(CASE WHEN date(day)=day THEN day END) undated FROM item WHERE kind=?`).get(kind) : {}
    const through = kind === 'opportunity' && metadata(library).opportunity
    if (iso(through)) dates.through = through

    return {
      available: true,
      count,
      page,
      pages,
      rows,
      groups,
      q,
      group,
      day,
      facet,
      tab,
      ...(notes ? { notes } : {}),
      ...dates,
      ...(buckets ? { buckets,activeIds } : {}),
      ...(all ? {scopes,scope} : {}),
      ...(atlas ? {lens,tag,lenses:atlas.lenses,tags:atlas.tags} : {}),
      ...(suggestions ? { suggestions } : {}),
    }
  }

  return {
    'columnLibrary.browse': browse,
    ...editorialQueries(library),
  }
}
