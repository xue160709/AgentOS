// Adapted from IntelligentOS reader_dossier. Every file is resolved against a registered entity.
import { posix } from 'node:path'
import { iso, sha } from '../library.mjs'
import { sanitizeExternalUrl } from '../matches.mjs'

export const signature = value => sha(JSON.stringify(value)).slice(0,24)
const labels = {
  index:'目录', profile:'简介', biography:'传记', timeline:'时间线', quotes:'言论', changelog:'版本记录',
  research:'研究', references:'参考材料', sources:'来源',
}
const wiki = /^wiki\/sources\/(\d{4})\/(\d\d)\/(\d\d)\/([^/\\\x00-\x1f]+)\.md$/
const raw = /^raw\/bodies\/(\d{4}-\d\d-\d\d)\/([a-f0-9]{16})-([a-f0-9]{16})\.md$/
const quoted = value => {
  const text = value?.trim() || ''
  if (text.startsWith('"')) {
    try {const decoded = JSON.parse(text); if (typeof decoded === 'string') return decoded} catch { /* 普通文本 */ }
  }
  return text.replace(/^['"]|['"]$/g,'')
}
const decode = bytes => {
  if (!bytes || bytes.includes(0)) return ''
  try {return new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/\r\n/g,'\n')} catch {return ''}
}
const read = (library,path) => decode(library.bytes(path,2_000_000))

// 只解析引用清单中的白名单字段，不运行 YAML 构造器或把整份元数据交给页面。
export function parse(text) {
  const front = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text)
  const body = text.slice(front?.[0].length || 0).replace(/<!--[\s\S]*?-->/g,'').trim()
  const fields = {title:'',aliases:[],sources:[],record_id:'',url:''}
  let section = '', item
  for (const line of (front?.[1] || '').split('\n')) {
    const top = /^([\w-]+):\s*(.*)$/.exec(line)
    if (top) {
      section = top[1]
      if (section==='title') fields.title = quoted(top[2])
      if (section==='aliases' && top[2].startsWith('[')) {
        try {
          const list = JSON.parse(top[2])
          if (Array.isArray(list)) fields.aliases = list.filter(x=>typeof x==='string').slice(0,50)
        } catch { /* 无法解析的别名不作为身份依据。 */ }
      }
      continue
    }
    const field = /^\s*(- )?(id|resource|title|record_id|url):\s*(.+)$/.exec(line)
    if (section==='aliases' && /^\s*- /.test(line) && fields.aliases.length < 50) fields.aliases.push(quoted(line.replace(/^\s*- /,'')))
    if (!field) continue
    if (section==='sources' && ['id','resource','title'].includes(field[2])) {
      if (field[1]) { item = {}; fields.sources.push(item) }
      if (item) item[field[2]] = quoted(field[3])
    }
    if (section==='x_agentos' && ['record_id','url'].includes(field[2])) fields[field[2]]=quoted(field[3])
  }
  return {...fields,body}
}

function resource(folder, target) {
  if (!target || /[\\\x00-\x1f]/.test(target)) return ''
  if (target.startsWith('/sources/')) return 'wiki'+target
  if (/^(?:wiki|raw)\//.test(target)) return target
  return posix.normalize(posix.join(folder,target))
}

export function original(library,path,record) {
  const match = raw.exec(path)
  if (!match || !iso(match[1]) || (record != null && (!/^[a-f0-9]{64}$/.test(record) || !record.startsWith(match[2])))) return ''
  const bytes = library.bytes(path,2_000_000)
  return bytes && sha(bytes).startsWith(match[3]) ? decode(bytes) : ''
}

export function sourceDetail(library, entry, wantRaw) {
  if (!entry?.path) return null
  const {key,date,role,path} = entry
  if (entry.raw) {
    const body = original(library,path)
    if (!body) return null
    const url = sanitizeExternalUrl(/\*\*链接\*\*[:：]\s*<?(https?:\/\/[^>\s]+)/.exec(body.slice(0,4000))?.[1])
    return {key,date,role,title:entry.title,url,body,original:true,hasOriginal:false}
  }
  const doc = parse(read(library,path))
  if (!doc.body || (entry.record && doc.record_id!==entry.record)) return null
  const ref = doc.sources.find(s=>s.id==='raw')
  const body = ref && original(library,resource(posix.dirname(path),ref.resource),doc.record_id)
  if (wantRaw && !body) return null
  return {key,date,role,title:doc.title || entry.title,url:sanitizeExternalUrl(doc.url),
    original:wantRaw,hasOriginal:!!body,body:wantRaw ? body : doc.body.replace(/^> 原文：\[raw\/[^\n]+/gm,'')}
}

function pages(text) {
  const result=[]
  let page=''
  for (const line of text.split('\n')) {
    if (page.length >= 18_000 && /^(?:#{1,3} |[-*] |$)/.test(line)) {result.push(page);page=''}
    page += line+'\n'
  }
  if (page.trim()) result.push(page.trim())
  return result
}

// Legacy dossiers without a ledger can still name public references. Never treat
// profiles or search logs as sources and never make requests to those addresses.
function addLegacyLinks(sources, text) {
  let heading=''
  const add = (address,title)=>{
    const external = sanitizeExternalUrl(address)
    if (!external) return
    const key=signature(external)
    if (!sources.has(key)) sources.set(key,{key,external,title:title||external,role:'',date:''})
  }
  for (const line of text.split('\n')) {
    if (line.startsWith('#')) heading=line.replace(/^#+\s*/,'').trim().slice(0,220)
    if (!line.includes('http')) continue
    const explicit=/(?:来源|链接|原文链接)(?:\*\*)?\s*[:：]\s*(.+)/.exec(line)?.[1]
    if (!explicit && !/^\s*[-*]\s+\[[^\]]+\][（(]https?:\/\//.test(line)) continue
    let linked=false
    for (const m of (explicit||line).matchAll(/\[([^\]\n]+)\][（(](https?:\/\/[^\s>）\]]+?)[）)](?=$|[\s，,。；;、—（)])/g)) {
      linked=true
      add(m[2],m[1])
    }
    if (explicit && !linked) {
      const url=/https?:\/\/[^\s>（）\])]+/.exec(explicit)?.[0]
      if (url) add(url.replace(/[。,，.]+$/,''),heading)
    }
  }
}

export function dossier(library, ref, request, summaryOnly=false) {
  const home = 'wiki/entities/'+ref.category+'/'+ref.name
  const docs = new Map(), sources = new Map(), extras = new Map()
  const register = (target,title,role='',record='',date='') => {
    const path = resource(home,target)
    const match = wiki.exec(path), rawMatch = raw.exec(path)
    if (!match && !rawMatch) return ''
    const issue = match ? match.slice(1,4).join('-') : rawMatch[1]
    if (!iso(issue) || (date && date !== issue)) return ''
    const key = signature(path)
    if (!sources.has(key)) sources.set(key,{key,date:issue,title:title || match?.[4] || '采集原文',role,path,record,raw:!!rawMatch})
    return key
  }
  const ledger = read(library,home+'/sources.md')
  for (const line of ledger.split('\n')) {
    const m = /^[-*]\s+(?:(\d{4}-\d\d-\d\d)\s*[｜|]\s*)?\[(.*?)\]\((.+?\.md)\)\s*(?:[｜|](.*))?$/.exec(line.split('<!--')[0].trim())
    if (m) register(m[3],m[2],m[4]?.trim(),/<!--\s*k:([a-f0-9]{64})\s*-->/.exec(line)?.[1],m[1])
  }
  for (const [key,label] of Object.entries(labels)) {
    const doc = parse(key==='sources' ? ledger : read(library,home+'/'+key+'.md'))
    if (!doc.body && key!=='sources') continue
    const notes = new Map()
    for (const entry of doc.sources) {
      const record = register(entry.resource,entry.title)
      if (record && entry.id) notes.set(entry.id,record)
    }
    const body = doc.body.replace(/^\[\^([^\]\n]+)\]:[^\n]*$/gm,(all,id)=>notes.has(id)?'':all)
      .replace(/\[\^([^\]\n]+)\](?!:)/g,(all,id)=>notes.has(id)?'[查来源](#source-'+notes.get(id)+')':all)
    if (body || sources.size) docs.set(key,{label,body,aliases:doc.aliases})
  }
  if (!docs.size) return null
  for (const e of library.entries(home+'/references')) {
    if (e.isFile() && e.name.endsWith('.md') && e.name!=='index.md') extras.set('ref-'+signature(e.name),e.name)
  }
  if (!sources.size) {
    for (const key of ['timeline','quotes','references','research','sources']) {
      if (docs.has(key)) addLegacyLinks(sources,docs.get(key).body)
    }
    for (const name of extras.values()) {
      if (!/^(?:reader-|search-|\.)/.test(name)) addLegacyLinks(sources,parse(read(library,home+'/references/'+name)).body)
    }
    if (sources.size) docs.set('sources',{label:'档案外链',body:''})
  }
  const byDate = [...sources.values()].sort((a,b)=>b.date.localeCompare(a.date))
  const externalOnly = !!byDate[0]?.external
  if (summaryOnly === 'people') return {byDate, quotes:docs.get('quotes')?.body || ''}
  if (summaryOnly) {
    const latest=byDate[0]
    const latestSource = latest?.path && library.inspect(latest.path)
      ? {title:latest.title,key:latest.key,date:latest.date} : null
    return {sourceCount:sources.size,externalOnly,latestSource}
  }
  const section = request?.section || 'all'
  const page = Number(request?.part || 1)
  if (!Number.isSafeInteger(page) || page<1 || page>99999 || (section!=='all' && !docs.has(section) && !extras.has(section))) return null
  if (request?.original && (!request?.source || request.original!=='1')) return null
  const selectedSource = request?.source ? sourceDetail(library,sources.get(request.source),request.original==='1') : null
  if (request?.source && !selectedSource) return null
  if (extras.has(section)) docs.set(section,{label:extras.get(section).slice(0,-3),body:parse(read(library,home+'/references/'+extras.get(section))).body})
  const sections = [...docs].filter(([key])=>!key.startsWith('ref-')).map(([key,d])=>({key,label:d.label}))
  const documents = Object.fromEntries(sections.map(({key})=>[key+'.md',key]))
  const references = [...extras].map(([key,name])=>({key,label:name.slice(0,-3)}))
  const images = {}, links = {}
  let imageBudget = 2_000_000
  function approveLinks(body,allowImages) {
    for (const m of body.matchAll(/\((https?:\/\/[^\s)]+)\)/g)) {
      const link = sanitizeExternalUrl(m[1])
      if (link) links[m[1]] = link
    }
    if (allowImages) for (const m of body.matchAll(/!\[[^\]\n]*\]\((attachments\/[A-Za-z0-9_-]+\.png)\)/g)) {
      if (images[m[1]] || imageBudget <= 0) continue
      const file = library.bytes(home+'/'+m[1],imageBudget)
      if (file && file.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) {
        imageBudget -= file.length
        images[m[1]] = 'data:image/png;base64,'+file.toString('base64')
      }
    }
  }
  if (selectedSource && !selectedSource.original) approveLinks(selectedSource.body,false)
  const panels=[]
  for (const [key,doc] of docs) {
    if (selectedSource || (section!=='all' && section!==key)) continue
    const list = key==='sources' && sources.size
    const parts = list ? [] : pages(doc.body)
    const count = list ? Math.ceil(sources.size/20) : parts.length
    if (page>count && section!=='all') return null
    const body = parts[page-1] || ''
    approveLinks(body,!key.startsWith('ref-'))
    const entries = list ? byDate.slice((page-1)*20,page*20)
      .map(({path,key,title,date,role,external})=>({key,title,date,role,external:external||'',available:!!external||!!library.inspect(path)})) : []
    panels.push({key,label:doc.label,body,count,page,entries})
  }
  if (section==='all' && page!==1) return null
  return {sections,documents,references,panels,source:selectedSource,sourceCount:sources.size,externalOnly,
    aliases:docs.get('index')?.aliases || [],images,links}
}
