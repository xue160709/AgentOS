// Adapted from newAgentOS analyst/reader for the native reader.
import {createHash} from 'node:crypto'
// A reviewed local edition. Neither the URL nor the browser selects a directory.
export const edition = 'runs/closure-audit/2026-12-25-月度回放'
const pin = data => createHash('sha256').update(data).digest('hex')

const listPath = /^raw\/(?:legacy\/)?lists\/\d{4}-\d{2}-\d{2}\/[^/\\\x00-\x1f]+\.json$/
const bodyPath = /^raw\/(?:bodies\/\d{4}-\d{2}-\d{2}\/[a-f0-9]{16}-[a-f0-9]{16}|legacy\/news\/\d{4}\/\d{2}\/\d{2}\/[^/\\\x00-\x1f]+)\.md$/
const refId = /^(?:\d{2}\.\d{4}|\d{2}[AB]-\d{2})$/
const checksum = /^[a-f0-9]{64}$/

async function verifiedFile(root,path,sha256) {
  const bytes=root.bytes(path,16<<20)
  if(!bytes)throw Error('原件不可用')
  if(sha256!==undefined&&(!checksum.test(sha256)||pin(bytes)!==sha256))throw Error('版本不符')
  return bytes.toString('utf8')
}
export function parseEdition(months,review,registry,counts) {
  if(review.version!=='review/2.0'||!months.length||!review.reviews.length)throw Error('版本不符')
  const byMonth=new Map(),questions=new Map(),checks=new Map(),facts=new Map(),refs=new Map()
  for(const m of months){
    if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(m.month)||byMonth.has(m.month)||!m.through.startsWith(m.month+'-'))throw Error('月份不符')
    byMonth.set(m.month,m)
    for(const q of m.tests)questions.set(q.id,q)
    for(const f of m.evidence){
      const source=registry[f.ref]
      if(!source||source.path!==f.file||source.index!==f.index||source.url!==f.url||refs.has(f.ref))throw Error('原引不符')
      refs.set(f.ref,f)
    }
  }
  for(const c of review.reviews) {
    const m=byMonth.get(c.target),q=questions.get(c.id)
    const old=m?.prior_checks.find(x=>x.previous===c.id)
    if(!q||!old||q.original!==c.original||q.target!==c.target||m.through!==c.through||old.outcome!==c.before||
      c.through>review.as_of||checks.has(c.id)||JSON.stringify(old.evidence)!==JSON.stringify(c.prior_refs))throw Error('核验对象不符')
    checks.set(c.id,c)
    for(const f of c.facts){
      const source=registry[f.id]
      const timing=f.available_on>c.through?'supplement':f.available_on.slice(0,7)<c.target?'baseline':'in_window'
      if(!source||!f.id.startsWith(c.id+'-')||facts.has(f.id)||f.lines!==source.lines||
        f.available_on>review.as_of||timing!==f.timing||(f.reference&&!refs.has(f.reference)))throw Error('原件时点或位置不符')
      facts.set(f.id,f)
    }
  }
  for(const m of months)for(const c of m.prior_checks) {
    if(c.outcome==='未决'&&!checks.has(c.previous))throw Error('有遗漏的复核')
  }
  const {overview}=review
  if(!overview?.insights?.length||overview.insights.some(x=>!checks.has(x.check)))throw Error('缺少综合观察')
  if(counts.report.n!==refs.size||counts.open.n!==review.reviews.reduce((n,c)=>n+c.prior_refs.length,0))throw Error('覆盖范围不符')
  return {months,byMonth,questions,checks,facts,refs,registry,counts,overview,asOf:review.as_of}
}

export async function loadMonthly(root){
  try{
    const read=async(name,sha)=>JSON.parse(await verifiedFile(root,edition+'/'+name,sha))
    const review=await read('原文复核/核验.json')
    const parts=['reports_sha256','registry_sha256','coverage_sha256']
    if(!parts.every(k=>checksum.test(review[k])))return null
    const [months,registry,counts]=await Promise.all([
      read('逐月分析.json',review.reports_sha256),read('原文复核/引用登记.json',review.registry_sha256),
      read('原文复核/覆盖情况.json',review.coverage_sha256)
    ])
    return parseEdition(months,review,registry,counts)
  }catch{return null}
}

export function webAddress(value){
  try {
    const u=new URL(value)
    if(['https:','http:'].includes(u.protocol)&&!u.username&&!u.password)return u.href
  }catch{}
  return null
}
export function lineNumbers(spans,size){
  const marks=new Set()
  for(const part of spans.split(',')){
    if(!/^[1-9]\d*(-[1-9]\d*)?$/.test(part))return null
    const [from,to=from]=part.split('-').map(Number)
    if(to<from||to>size)return null
    for(let n=from;n<=to;n++)marks.add(n)
  }
  return marks
}

// Only entries from the reviewed index can be selected. Never serve an entire
// feed: show the single indexed item, or a separately pinned body in plain text.
export async function monthlySource(data,id,copy,root){
  if(!data||typeof id!=='string'||!refId.test(id)||(!data.refs.has(id)&&!data.facts.has(id)))return null
  if(copy!==undefined&&(typeof copy!=='string'||!/^[1-9]\d?$/.test(copy)))return null
  const row=data.registry[id],chosen=copy===undefined?row:row.copies[Number(copy)-1]
  if(!chosen||!checksum.test(chosen.sha256))return null
  const list=Number.isInteger(chosen.index)
  if(!(list?listPath:bodyPath).test(chosen.path))return null
  try{
    const raw=await verifiedFile(root,chosen.path,chosen.sha256)
    if(list){
      const item=JSON.parse(raw).items?.[chosen.index]
      if(!item||item.url!==row.url)return null
      return {row,chosen,item:{title:item.title,summary:item.summary||'',published:item.published}}
    }
    const lines=raw.split(/\r\n?|\n/),marks=copy?new Set():lineNumbers(row.lines,lines.length)
    if(!marks)return null
    return {row,chosen,lines,marks}
  }catch{return null}
}

