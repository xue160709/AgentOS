// People are resolved from the approved directory, never from a client-supplied path.
import {dossier, original, parse, signature, sourceDetail} from './social-dossier.mjs'
import {hasTable} from '../library.mjs'
import {sanitizeExternalUrl} from '../matches.mjs'

const root='wiki/entities/persons'
const feeds=['raw/db/tech/twitter.db','raw/db/painpoints/twitter.db']
const status=/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/\w+\/status\/(\d+)$/i
const text=(lib,path)=>lib.bytes(path,2_000_000)?.toString('utf8').replace(/\r\n/g,'\n') || ''

function identities(lib) {
  const rows=[],names=new Map(),accounts=new Map()
  for (const entry of lib.entries(root)) {
    const folder=entry.name
    if (!entry.isDirectory() || folder.startsWith('.')) continue
    const home=root+'/'+folder
    const index=text(lib,home+'/index.md'), ledger=text(lib,home+'/sources.md')
    if (!index && !ledger) continue
    const {aliases}=parse(index), profile=text(lib,home+'/profile.md')
    const title=parse(profile).title
    const full=aliases.filter(a=>folder.endsWith(' '+a) && /^[A-Z][a-zA-Z.-]+(?: [A-Z][a-zA-Z.-]+)+$/.test(a))
    const name=title && folder.endsWith(title)?title:full.length===1?full[0]:folder
    const handles=new Set(aliases.filter(a=>/^@\w{1,15}$/.test(a)).map(a=>a.toLowerCase()))
    for (const [,label,user] of profile.matchAll(/^[-* ]*\*\*(?:Twitter(?:\/X)?|X)\*\*[:：][ \t]*(?:\[(@\w{1,15})\]\()?https:\/\/(?:x|twitter)\.com\/(\w{1,15})\/?\)?[ \t]*$/gim)) {
      const handle='@'+user.toLowerCase()
      if (!label || label.toLowerCase()===handle) handles.add(handle)
    }
    const handle=handles.size===1?[...handles][0]:''
    const dates=[...ledger.matchAll(/^[-*]\s+(?:(\d{4}-\d\d-\d\d)\s*[｜|]\s*)?\[.*?\]\(.+?\.md\)/gm)].map(m=>m[1]||'')
    rows.push({id:'entity-'+signature('persons/'+folder),folder,name,aliases,handle,sources:dates.length,day:dates.sort().at(-1)||''})
    names.set(name.toLowerCase(),(names.get(name.toLowerCase())||0)+1)
    accounts.set(handle,(accounts.get(handle)||0)+1)
  }
  for (const p of rows) {
    if (accounts.get(p.handle)!==1) p.handle=''
    p.match=names.get(p.name.toLowerCase())===1 && /\S+\s+\S+|[一-龥]{3,}/.test(p.name)
  }
  return rows
}

export function directory(lib) {
  const people=identities(lib)
  const names=new Set(),handles=new Set()
  const book=lib.book()
  if (hasTable(book,'item')) for (const row of book.prepare("SELECT DISTINCT lead FROM item WHERE kind='opinion'").all()) names.add(row.lead)
  for (const file of feeds) {
    const db=lib.database(file)
    if (hasTable(db,'twitter_painpoint_item')) for (const r of db.prepare("SELECT DISTINCT lower(author) author FROM twitter_painpoint_item WHERE text<>''").all()) handles.add('@'+r.author)
  }
  return people.filter(p=>p.sources || (p.handle && handles.has(p.handle)) || (p.match && names.has(p.name)))
    .sort((a,b)=>b.sources-a.sources||a.name.localeCompare(b.name))
}

export function materials(lib,id) {
  if (typeof id!=='string'||!/^entity-[a-f0-9]{24}$/.test(id)) return []
  const person=identities(lib).find(p=>p.id===id)
  if (!person) return []
  const posts=new Map(),groups=new Map(),links=new Map(),seen=new Set()
  const add=(k,row)=>{if(!groups.has(k)) groups.set(k,[]); groups.get(k).push(row)}
  if (person.handle) for (const file of feeds) {
    const db=lib.database(file)
    if (!hasTable(db,'twitter_painpoint_item')) continue
    for (const row of db.prepare('SELECT tweet_url url,text title,substr(ingested_at,1,10) day FROM twitter_painpoint_item WHERE lower(author)=?').all(person.handle.slice(1))) {
      const key=status.exec(row.url)?.[1]
      if (key && row.title?.trim() && (!posts.has(key)||row.title.length>posts.get(key).title.length)) posts.set(key,{...row,kind:'post'})
    }
  }
  for (const [key,row] of posts) add(key,row)
  function related(raw,url) {
    const key=status.exec(url)?.[1]
    if (posts.has(key)) return key
    const found=new Set([...raw.matchAll(/https?:\/\/(?:www\.)?(?:x|twitter)\.com\/\w+\/status\/(\d+)\b/gi)].map(m=>m[1]).filter(k=>posts.has(k)))
    return found.size===1?[...found][0]:url
  }
  const info=dossier(lib,{category:'persons',name:person.folder},{},'people')
  for (const entry of info?.byDate||[]) {
    const src=sourceDetail(lib,entry,true)||sourceDetail(lib,entry,false)
    if (!src?.title) continue
    const raw=src.original?src.body:'', key=related(raw,src.url)||entry.key
    const row={kind:'source',title:src.title,day:src.date,url:src.url,source:entry.key}
    links.set(entry.key,{raw,key,row})
    if (!src.url || !groups.get(key)?.some(r=>r.url===src.url)) add(key,row)
  }
  function quote(title,token,item,translation) {
    if (!title || seen.has(title)) return
    const direct=[...posts].find(([,post])=>post.title.includes(title))
    const src=links.get(token)
    if (!direct && !src?.raw.includes(title)) return
    const [key,row]=direct||[src.key,src.row]
    seen.add(title)
    add(key,{kind:'quote',title,day:row.day,url:row.url,source:row.source,direct:!!direct,item,translation:translation!==title?translation:''})
  }
  for (const part of (info?.quotes||'').split(/^### /m).slice(1)) {
    if (!/- \*\*类型\*\*[:：][ \t]*原话/.test(part)) continue
    const field=name=>part.split('\n').find(s=>s.startsWith('- **'+name+'**'))?.replace(/^.*?\*\*[:：]\s*/,'').trim()
    quote(field('原文')?.replace(/^["“]|["”]$/g,''),/#source-([a-f0-9]{24})/.exec(field('来源'))?.[1],null,field('翻译'))
  }
  const db=lib.book()
  if (posts.size && hasTable(db,'item')) for (const r of db.prepare("SELECT id,title FROM item WHERE kind='quote' AND (id LIKE 'echo-%' OR id LIKE 'excerpt-%')").all()) quote(r.title,'',r.id)
  if (person.match && hasTable(db,'item') && hasTable(db,'source')) {
    const rows=db.prepare("SELECT i.id,i.day,i.title,i.payload,s.path FROM item i JOIN source s ON i.id=s.id WHERE i.kind='opinion' AND i.lead=?").all(person.name)
    const others=db.prepare("SELECT i.id item,i.lead name,i.title FROM source s JOIN item i ON s.id=i.id WHERE s.path=? AND i.kind='opinion' AND i.lead<>?")
    const paired=new Set()
    for (const r of rows) {
      const raw=original(lib,r.path)
      if (!raw||!r.title) continue
      let block
      try {block=JSON.parse(r.payload).blocks?.find(b=>b.url)} catch { /* optional metadata */ }
      const url=sanitizeExternalUrl(block?.url),label=typeof block?.title==='string'?block.title:''
      const key=related(raw,'')||related('',url)||r.path
      if (url && label && !['来源','untitled'].includes(label) && !status.test(url) && !groups.get(key)?.some(v=>v.kind==='source'&&v.url===url))
        add(key,{kind:'source',title:label,day:r.day,url,item:r.id})
      add(key,{kind:'opinion',day:r.day,title:r.title,item:r.id,url,label,others:paired.has(r.path)?[]:others.all(r.path,person.name)})
      paired.add(r.path)
    }
  }
  return [...groups.values()]
}
