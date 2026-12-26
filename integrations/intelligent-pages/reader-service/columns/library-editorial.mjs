// Adapted from IntelligentOS-APP (MIT). See LICENSE in integrations/intelligent-pages.
import { hasTable, iso } from '../library.mjs'
import { validId } from '../link-records.mjs'
import { pairIndex, together } from './library-crosswalk.mjs'
import { arrange, makeAtlas, materials, poolStates, readEdition, selectTopics, filterPool } from './library-projection.mjs'

// 缓存只活在同一批只读请求内。切换目录、撤权或换版后再次从新 Library 核对。
const editions = new WeakMap()
function cached(library, key, load) {
  if (!editions.has(library)) editions.set(library, new Map())
  const values = editions.get(library)
  if (!values.has(key)) values.set(key, load())
  return values.get(key)
}
export function metadata(library) {
  return cached(library, 'meta', () => {
    const db = library.book()
    const row = hasTable(db, 'meta') && db.prepare("SELECT v FROM meta WHERE k='stats'").get()
    if (!row?.v) return {}
    try { return JSON.parse(row.v) || {} } catch { return {} }
  })
}
const allowedPath = path => typeof path === 'string' && path.split('/').every(s => s && !s.startsWith('.') && !/[\\:\x00-\x1f]/.test(s))
const records = (db, kind) => db.prepare('SELECT id,title FROM item WHERE kind=?').all(kind)
export function trendAtlas(library) {
  return cached(library, 'atlas', () => {
    const through = metadata(library).dialogue
    if (!through || !hasTable(library.book(), 'item')) return null
    const bytes = library.bytes?.('projections/观澜.html', 16 << 20)
    if (!bytes) return null
    // 只提取 edition 数据块，任何 HTML 与脚本都不进入渲染器。
    try {
      const atlas = makeAtlas(readEdition(bytes.toString('utf8')), records(library.book(), 'trend'), through)
      if (!atlas?.lenses || !atlas.tags) return null
      for (const card of atlas.changes.values()) {
        if (!Array.isArray(card.lens) || !Array.isArray(card.tags)) return null
        for (const ref of card.refs) if (!allowedPath(ref.path)) delete ref.path
      }
      return atlas
    } catch { return null } // 投影重建时仍可浏览索引。
  })
}

export function topicBook(library) {
  return cached(library, 'book', () => {
    const edition = metadata(library).edition
    if (!edition || !hasTable(library.book(), 'item')) return null
    const data = library.json?.('learningOS/personal/weread/选题库/选题.json', 16 << 20)
    if (data?.edition !== edition || !Array.isArray(data.topics)) return null
    // 编号可能在下一版复用。旧版对读稿不能绑定到同编号的新题。
    const titles = new Map(records(library.book(), 'topic').map(r => [r.id, r.title]))
    try {
      const topics = data.topics.map(t => arrange(t, edition))
      const index = new Map(topics.map(t => [t.id, t]))
      if (!topics.length || index.size !== topics.length || titles.size !== index.size || topics.some(t => !validId(t.id) || titles.get(t.id) !== t.title)) return null
      const series = data.series.map(s => ({ ...s, items: s.items.filter(i => index.has('topic-' + i.k)) }))
      return { topics, index, series, edition, groups: data.groups.map(g => g.name) }
    } catch { return null }
  })
}

// 只将当前页展示所用字段交给 React。原始索引、整本全文检索串和其他题的访谈留在只读工作进程。
const compactTopic = ({id, code, title, grp, day, section, lead, guest, kind, angles, same, opening, original, clip, raw}) =>
  ({id, code, title, grp, day, section, lead, guest, kind, angles, same,
    opening: { kind: opening.kind, hint: opening.hint, who: opening.who, note: opening.note,
      source: opening.source, label: opening.label, url: opening.url },
    original: original && { title:original.title, guide:original.guide, label:original.label, text:original.text,
      host:original.host, line:original.line, src:allowedPath(original.src) ? original.src : undefined },
    clip, originalsCount:raw.originals.length})
function topicPage(library, params) {
  const data = topicBook(library)
  if (!data) return null
  const p = params && typeof params === 'object' ? params : {}
  const page = selectTopics(data, p)
  const index = new Map(page.series.flatMap(s => s.items.map(i => {
    const row = data.index.get('topic-' + i.k)
    return [row.id, { title: row.title }]
  })))
  const rows = page.filters.view === 'series' ? [] : page.rows.map(compactTopic)
  return { ...page, rows, index, groups:data.groups, total:data.topics.length, materials,
    anglesCount:data.topics.reduce((n,t) => n + t.angles.length,0), seriesCount:data.series.length }
}

function topicArticle(library, id) {
  if (!validId(id) || !id.startsWith('topic-')) return null
  const data = topicBook(library)
  const t = data?.index.get(id)
  if (!t) return null
  const { originals, talk, replay, web, archiveReadings, reportQuotes, own } = t.raw
  const siblings = data.topics.filter(v => v.section === t.section).map(({id,code,title}) => ({id,code,title}))
  const projectTalk = v => ({ep:v.ep, speaker:v.speaker, excerpt:v.excerpt, relation:v.relation, mark:v.mark,
    note:v.note,url:v.url, episode:{title:v.episode?.title, d:v.episode?.d,url:v.episode?.url}})
  // 每份原件仍由 data.originalDocument 通过来源登记与摘要核验，本查询不接受任意文件路径。
  return { ...compactTopic(t), siblings, raw: {
    originals:originals.map(({title,guide,d,label,line,src,text,url}) =>
      ({title,guide,d,label,line,text,url,src:allowedPath(src)?src:undefined})),
    talk:projectTalk(talk), replay:replay.map(projectTalk),
    own:own && {who:own.who,d:own.d,line:own.line,quote:own.quote,title:own.title},
    reportQuotes:reportQuotes.map(({speaker,note,text,url,role,d,ks})=>({speaker,note,text,url,role,d,relation:ks?.[t.code]})),
    archiveReadings:archiveReadings.map(({id,section,headline,name,note,url,title,ks})=>({id,section,headline,name,note,url,title,relation:ks?.[t.code]})),
    web:web.map(({title,url,note,type,person})=>({title,url,note,type,person})),
  }}
}

const fields = "id,kind,coalesce(grp,'') grp,coalesce(title,'') title,substr(coalesce(lead,''),1,220) lead,day"
export function readingLinks(library, id) {
  const db = library.book()
  if (!validId(id) || !hasTable(db, 'item')) return []
  const links = hasTable(db, 'edge') ? db.prepare(`WITH ids AS (
    SELECT b target,reason,weight FROM edge WHERE a=? UNION ALL SELECT a,reason,weight FROM edge WHERE b=?
  ) SELECT ${fields},reason,weight,ord FROM ids JOIN item ON item.id=ids.target
  WHERE kind<>'report' OR (CASE WHEN json_valid(payload) THEN instr('/'||upper(coalesce(json_extract(payload,'$.filename'),'')),'/EN/')=0 ELSE 0 END)
  ORDER BY weight DESC,ord`).all(id,id) : []
  if (!/^(topic-|trend-)/.test(id)) return links
  const choices = cached(library, 'pairs', () => pairIndex(db.prepare(
    `SELECT ${fields} FROM item WHERE kind IN ('trend','topic')`).all()))
  return together(links, choices.get(id))
}

// 编辑对读是建议，不写入或伪造证据图。关键词候选不会上调为已核对的关联。
function prominent(id, row) {
  const matchedPair = (id === 'topic-F3' && row.id === 'future-02') || (id === 'future-02' && row.id === 'topic-F3')
  return row.editorial || (!row.reason?.startsWith('关键词候选') &&
    ((row.reason === '经痛点专题联读' && matchedPair) ||
      (row.weight >= 80 && !['同一原件','领域内的讨论','相关领域','沿用主题，待核范围'].includes(row.reason))))
}
export function previewLinks(library, row) {
  const direct = readingLinks(library, row.id).filter(v => prominent(row.id,v))
  const order = row.kind === 'need' ? ['topic','opportunity','trend','future'] :
    ['story','topic','need','trend','opportunity','voice','future','interview','case','angle']
  const related = order.flatMap(kind => {
    const matches = direct.filter(v => v.kind === kind)
    if (!matches.length) return []
    const pick = kind === 'opportunity' ? matches.find(v => v.grp === '核读档案') :
      kind === 'need' ? matches.find(v => v.grp !== '比较研究') : null
    return [pick || matches[0]]
  })
  return {related, topics:direct.filter(v => ['topic','story'].includes(v.kind)).slice(0,8)}
}
function pitchesFor(library, ids) {
  if (!Array.isArray(ids)) return []
  const links = new Map()
  for (const id of new Set(ids.filter(validId).slice(0,50))) {
    for (const v of readingLinks(library,id)) if (['topic','story'].includes(v.kind) && prominent(id,v)) links.set(v.id,v)
  }
  return [...links.values()].sort((a,b)=>Number(!!b.editorial)-Number(!!a.editorial)).slice(0,6)
}

function exploration(library, params) {
  const pool = library.json?.('runs/pipeline/futures/exploration/pool.json', 12 << 20)
  const items = Array.isArray(pool?.items) ? pool.items.filter(r => r && typeof r.id==='string' &&
    typeof r.question==='string' && typeof r.date==='string' && Object.hasOwn(poolStates,r.decision?.status) &&
    Array.isArray(r.refs) && r.refs.every(ref=>typeof ref?.id==='string')) : []
  const filtered = filterPool(items, params && typeof params==='object' ? params : {})
  const rows = filtered.rows.map(({id,question,date,test,counter,decision,refs,into}) =>
    ({id,question,date,test,counter,into,decision:{status:decision.status,reason:decision.reason,
      next:decision.next,due:decision.due,target:decision.target},
    refs:refs.map(({id,kind,title,category})=>({id,kind,title,category}))}))
  const ids = new Set(rows.flatMap(row => row.refs.map(r=>r.id)))
  for (const row of rows) if (/^F-\d+$/.test(row.decision.target)) ids.add('future-'+row.decision.target.slice(2))
  const db = library.book()
  const visible = ids.size && hasTable(db,'item') ? db.prepare(`SELECT id,kind,substr(lead,1,500) lead FROM item
    WHERE id IN (SELECT value FROM json_each(?)) AND
      (kind<>'report' OR (CASE WHEN json_valid(payload) THEN instr('/'||upper(coalesce(json_extract(payload,'$.filename'),'')),'/EN/')=0 ELSE 0 END))`).all(JSON.stringify([...ids].filter(validId))) : []
  const coverage = pool?.coverage || {}
  return {...filtered,rows,available:Array.isArray(pool?.items),total:items.length, poolStates,
    coverage:{date:coverage.date,batches:coverage.batches,sources:coverage.sources},
    availableSources:new Map(visible.map(v=>[v.id,v.kind==='opinion'?v.lead:'']))}
}
function innovation(library) {
  const dir = 'runs/schedule/innovation'
  const last = library.entries?.(dir)?.filter(e => e.isFile() && /^\d{4}-\d\d-\d\d\.json$/.test(e.name))
    .map(e=>e.name).sort().at(-1)
  const row = last && library.json(dir + '/' + last)
  const run = row && iso(row.day) && row.day+'.json'===last
    ? {day:row.day,state:row.state,count:row.count,version:row.version,inputs:row.inputs,calls:row.calls} : null
  const index = metadata(library).innovation
  return {index:index && {latest:index.latest,versions:index.versions,skipped:index.skipped},run}
}
function covers(library) {
  const data = topicBook(library)
  if (!data) return []
  const db = library.book()
  const pick = id => db.prepare(`SELECT ${fields} FROM item WHERE id=? AND kind='topic'`).get(id)
  const stories = db.prepare(`SELECT ${fields} FROM item WHERE kind='story' ORDER BY day DESC,ord LIMIT 3`).all()
  const items = [pick('topic-F3'),...stories,pick('topic-AC2')].filter(Boolean)
  for (const row of db.prepare(`SELECT ${fields} FROM item WHERE kind='topic' ORDER BY ord LIMIT 5`).all()) {
    if (items.length < 5 && !items.some(x=>x.id===row.id)) items.push(row)
  }
  return items.map(row => {
    const guide = data.index.get(row.id)
    const lead = row.id === 'topic-F3' && guide?.original?.guide && guide.opening?.note
      ? guide.original.guide + guide.opening.note.split('。').at(-1) : guide?.opening?.note || row.lead
    const { related } = previewLinks(library,row)
    return {...row,lead,section:guide?.section,related:related.slice(0,3)}
  })
}
export function editorialQueries(library) {
  return {
    'columnLibrary.covers': () => covers(library),
    'columnLibrary.atlas': () => trendAtlas(library),
    'columnLibrary.pitchesFor': ids => pitchesFor(library, ids),
    'columnLibrary.topics': params => topicPage(library, params),
    'columnLibrary.topic': id => topicArticle(library, id),
    'columnLibrary.exploration': params => exploration(library, params),
    'columnLibrary.innovation': () => innovation(library),
  }
}
