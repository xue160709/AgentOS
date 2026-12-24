// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
import { createHash } from 'node:crypto'
import { iso, ReaderLimit } from './library.mjs'
const hash = data => createHash('sha256').update(data).digest('hex')
export const existsVersion=v=>Number.isSafeInteger(v)&&v>0&&v<100000000
export const qid = /^q-\d{8}-\d{1,6}$/
export const entryId = /^B-(\d{4}-\d\d-\d\d)-\d{1,5}$/
export const slug = /^[a-z0-9][a-z0-9_-]{0,119}$/
export const list = x => Array.isArray(x) ? x : []
export const words = (x, n=1000) => typeof x==='string' ? x.trim().slice(0,n) : ''
function canonical(x){
  if(Array.isArray(x))return '['+x.map(canonical).join(',')+']'
  if(x&&typeof x==='object')return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}'
  return JSON.stringify(x)
}
function contentVersion(p){
  if(!p)return ''
  if(p.content_version!=null)return /^[a-f0-9]{12}$/.test(p.content_version)?p.content_version:''
  if(!Array.isArray(p.items))return ''
  const {updated_from_version,updated_from_content_version,...corrections}=p.corrections||{}
  return hash(canonical({state:p.state,items:p.items,limitations:p.limitations||[],
    uncovered:p.uncovered||{},corrections})).slice(0,12)
}
const inputGroups={brief:'情报日报',tech:'技术日报',needs:'需求痛点日报',product:'产品日报'}
export function publication(day,key,manifest,info,rows,threadDoc){
  const saved=manifest?.sources?.[key],p=info?.published
  const content=contentVersion(p)
  if(!iso(day)||manifest?.schema_version!==2||manifest.date!==day||info?.schema_version!==2||
    saved?.key!==key||saved.date!==day||saved.checked!==true||saved.stale_cache||saved.retained_last_good||
    info.date!==day||info.source!==key||info.retained_last_good||p?.date!==day||p.source!==key||
    p.checked!==true||!['has_results','partial','confirmed_empty'].includes(saved.state)||
    p.state!==saved.state||info.current_state!==saved.state||!/^([a-f0-9]{16})$/.test(p.version)||
    p.version.slice(0,12)!==saved.version||!content||saved.content_version!==content||
    p.inputs?.date!==day||p.inputs.source!==key)return null
  if(key==='threads'){
    const deps=p.inputs.dep_reports
    if(!deps||typeof deps!=='object'||Object.values(deps).filter(d=>d?.verified&&d.nonempty).length<2||
      threadDoc?.date!==day||threadDoc?.schema_version!==1||!threadDoc.inputs)return null
    for(const [from,dep] of Object.entries(deps)){
      if(!dep?.verified||!dep.nonempty)continue
      const base=rows[from]
      // Daily threads pins only lead + body. The delivery receipt separately
      // pins the full report, including material outside those two sections.
      if(!Object.hasOwn(inputGroups,from)||!base||dep.version!==base.version||
        dep.content_version!==base.content_version||dep.state!==base.state||
        !/^[a-f0-9]{64}$/.test(dep.md_sha)||dep.md_sha!==threadDoc.inputs[inputGroups[from]])return null
    }
  }
  return p.content_version?p:{...p,content_version:content}
}
export function issueProjection(root,day,stamp,key='brief'){
  if(!iso(day)||typeof stamp!=='string'||!/^[a-f0-9]{64}$/.test(stamp))return null
  const group=key==='brief'?'情报日报':key==='threads'?'今日主线':null
  if(!group)return null
  const bytes=root.bytes('daily-reports/'+group+'/'+day+'.json',4*1024*1024)
  if(!bytes||hash(bytes)!==stamp)return null
  try{return JSON.parse(bytes.toString('utf8'))}catch{return null}
}
export function matchesReport(row,p,filename){
  if(!p||!row?.md||row.filename!==filename||!p.inputs?.report_md_sha)return false
  const rendered=hash(row.md)
  if(!row.source_md_sha&&!row.reader_md_sha)return rendered===p.inputs.report_md_sha
  return row.reader_md_sha===rendered&&row.source_md_sha===p.inputs.report_md_sha
}
export function issueEntries(day,projection,readerText,sha){
  if(!iso(day)||projection?.schema_version!==1||projection.date!==day||!sha||
    projection.md_sha256!==sha||projection.report!=='daily-reports/情报日报/'+day+'.md'||
    typeof readerText!=='string')return []
  // No section from the personal area, even on an incomplete or ambiguous edition.
  const split=readerText.split('<!-- body:start -->')
  const parts=split[1]?.split('<!-- body:end -->')
  if(split.length!==2||parts.length!==2||/<!-- personal:|^## 与你有关/m.test(parts[0]))return []
  const indexed=new Map(),out=[],seen=new Set()
  let links=0
  for(const piece of parts[0].split(/^### /m).slice(1)){
    const cut=piece.indexOf('\n')
    const title=piece.slice(0,cut)
    const ids=[...title.matchAll(/〔(B-\d{4}-\d\d-\d\d-\d+)〕/g)]
    if(cut<0||ids.length!==1||indexed.has(ids[0][1]))return []
    indexed.set(ids[0][1],{heading:title.slice(0,ids[0].index).replace(/^\d+[.、]\s*/, '').trim(),
      text:piece.slice(cut+1).split(/^## /m)[0].trim()})
  }
  for(const item of list(projection.items)){
    const page=indexed.get(item?.id)
    if(!page?.text||typeof item.id!=='string'||entryId.exec(item.id)?.[1]!==day||page.heading!==item.title||seen.has(item.id))return []
    seen.add(item.id)
    const link=item.links
    links+=list(link?.judgments).length+list(link?.pending).length
    if(links>512)throw new ReaderLimit()
    out.push({id:item.id,day,title:page.heading,section:words(item.section),text:page.text,
      claims:list(link?.judgments).filter(v=>typeof v?.id==='string'&&slug.test(v.id)&&existsVersion(v.version))
        .map(({id,version})=>({id,version})),
      questions:list(link?.pending).filter(v=>typeof v==='string'&&qid.test(v))})
  }
  return out.length===indexed.size?out:[]
}
