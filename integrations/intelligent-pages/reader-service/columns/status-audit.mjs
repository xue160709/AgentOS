// Adapted from IntelligentOS-APP agentos/data/fact-review-store.js (MIT).
// 不调用源端 API。周包、复核记录和证据都由当前授权的 Library 读取。
import { iso, safeName, sha } from '../library.mjs'

const official = 'runs/pipeline/periodic', preview = 'runs/fact-quality/preview'
const list = x => Array.isArray(x) ? x : []
const digest = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)
const clean = (value,limit=420) => typeof value === 'string' ? value
  .replace(/\0/g,'').replace(/\b(?:https?|ftp|file):\/\/[^\s"'<>，；。]+/gi,'[外链已隐藏]')
  .replace(/(?:\/(?:Users|home|private|var|tmp|etc|opt)\/[^\s，；。"'`<>]+|[A-Za-z]:\\[^\s，；。"'<>]+)/g,'[本机路径已隐藏]')
  .replace(/\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|secret|password|passwd|cookie|authorization|bearer)\s*(?:[:=]|\s+)\s*[A-Za-z0-9._~+/=-]{6,}/gi,'[已隐藏]')
  .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{16,}|AIza[A-Za-z0-9_-]{16,})\b/g,'[已隐藏]').trim().slice(0,limit) : ''
const texts = x => (typeof x === 'string' ? [x] : list(x)).slice(0,16)
  .map(s => clean(typeof s === 'string' ? s : s?.message || s?.text || s?.summary || s?.code,240)).filter(Boolean)
const validWeek = s => {
  if (typeof s !== 'string' || !/^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/.test(s)) return false
  return new Date(monday(s)+3*86400000).getUTCFullYear() === Number(s.slice(0,4))
}
function monday(week) {
  const first = Date.UTC(Number(week.slice(0,4)),0,4)
  return first + ((Number(week.slice(-2))-1)*7 - (new Date(first).getUTCDay()+6)%7)*86400000
}
const fileFor = (week,trial) => trial ? preview+'/'+week+'/facts.json' : official+'/'+week+'/quality/facts.json'
const statusRank = ['unchecked','warn','blocked']

function weeks(library) {
  const available = new Map()
  for (const [dir,trial] of [[official,false],[preview,true]]) {
    const names = library.entries(dir).filter(e => e.isDirectory() && validWeek(e.name)).map(e => e.name).sort().reverse()
    for (const week of names.slice(0,104)) {
      if (!available.has(week) && library.inspect(fileFor(week,trial))) available.set(week,{week,preview:trial})
    }
  }
  return [...available.values()].sort((a,b)=>b.week.localeCompare(a.week)).slice(0,104)
}

function loadPacket(library,week,trial) {
  const data=library.json(fileFor(week,trial),8*1024*1024)
  if (data?.schema_version!==1 || data.week!==week || !digest(data.packet_id) ||
      !['complete','partial','empty'].includes(data.status) || !Array.isArray(data.random) || !Array.isArray(data.high_risk)) return null
  const id=trial ? sha('preview:'+week+':'+data.packet_id) : data.packet_id
  const store=trial ? null : library.json('runs/fact-quality/reviews/'+week+'/reviews.json',2*1024*1024)
  const reviews=store?.schema_version===1 && store.week===week && store.packets?.[id]?.reviews
  const rows=new Map()
  for (const group of ['random','high_risk']) {
    for (const raw of data[group]) {
      if (!digest(raw?.fact_id) || !['ingest','wiki'].includes(raw.lane)) continue
      const sources=list(raw.sources)
      const sig=sha(JSON.stringify([raw.lane,raw.statement,raw.record_id,raw.claim_id,raw.target,raw.subject,raw.time_quote,
        raw.conditions,raw.limitations,sources.map(s=>JSON.stringify([s?.path,s?.file_sha256,s?.start,s?.end,s?.unit_id])).sort()]))
      const existing=rows.get(raw.fact_id)
      const issues=texts(raw.issues)
      const status=statusRank.includes(raw.status) ? raw.status : 'unchecked'
      if (existing) {
        if (existing.sig!==sig) existing.ambiguous=true
        if (!existing.groups.includes(group)) existing.groups.push(group)
        existing.issues=[...new Set([...existing.issues,...issues])].slice(0,16)
        if (statusRank.indexOf(status)>statusRank.indexOf(existing.status)) existing.status=status
        continue
      }
      const audit=reviews?.[raw.fact_id]
      const review=['pass','error','insufficient'].includes(audit?.verdict)
        ? {verdict:audit.verdict,reason:clean(audit.reason,500),time:clean(audit.reviewed_at,40)} : null
      rows.set(raw.fact_id,{id:raw.fact_id,groups:[group],status,issues,statement:clean(raw.statement,1000),
        lane:raw.lane,subject:clean(raw.subject,160),time:clean(raw.time_quote,160),
        conditions:texts(raw.conditions),limitations:texts(raw.limitations),ambiguous:false,
        review,refs:list(audit?.evidence_refs),sources,sig})
    }
  }
  return {week,id,preview:trial,status:data.status,start:iso(data.start)?data.start:'',end:iso(data.end)?data.end:'',
    population:Number.isSafeInteger(data.population)&&data.population>=0 ? data.population : null,
    notes:[...texts(data.notes),...texts(data.conditions),...texts(data.limitations)],
    missing:list(data.missing_dates||data.missing_days).filter(iso).slice(0,7),rows:[...rows.values()]}
}

function overview(library, requested) {
  const choices=weeks(library)
  const chosen=requested===undefined || requested==='' ? choices[0] : choices.find(x=>x.week===requested)
  if (!chosen) return {weeks:choices,packet:null,comparison:[],error:requested?'未找到所选周次。':''}
  const packet=loadPacket(library,chosen.week,chosen.preview)
  if (!packet) return {weeks:choices,packet:null,comparison:[],error:'抽查包的周次、版本或格式不符，暂时无法读取。'}
  const officialWeeks=choices.filter(x=>!x.preview).slice(0,2)
  const comparison=[]
  if (officialWeeks.length === 2 && monday(officialWeeks[0].week)-monday(officialWeeks[1].week)===7*86400000) {
    for (const {week} of officialWeeks) {
      const data=week===packet.week ? packet : loadPacket(library,week,false)
      if (data) comparison.push({ week,id:data.id,rows:data.rows.filter(r=>r.groups.includes('random') && !r.ambiguous && r.status!=='blocked')
        .map(r=>({id:r.id,review:r.review?.verdict||null})) })
    }
  }
  return {weeks:choices,packet:{...packet,rows:packet.rows.map(({sources,refs,sig,...row})=>({...row,count:sources.length}))},
    comparison,error:''}
}

// 原站按 Python 字符位置登记。哈希针对字节，行号与字符偏移针对换行归一化后的 Unicode 码点。
function excerpt(text,start,end) {
  let pos=0,line=1,first=1,last=1,before='',selected='',after=''
  const limit=Math.min(start+1000,end)
  for (const char of text) {
    if (pos===start) first=line
    if (pos===limit-1) last=line
    if (pos>=start-80 && pos<start) before+=char
    else if (pos>=start && pos<limit) selected+=char
    else if (pos>=limit && pos<limit+80) after+=char
    if (char==='\n') line++
    if (++pos>=Math.max(end,limit+80)) break
  }
  if (pos<end) return null
  return {excerpt:clean(selected,2100),before:clean(before),after:clean(after),truncated:limit<end,line:first,endLine:last}
}

function verify(library,source,cache) {
  const {path,file_sha256:expected,start,end}=source||{}
  if (typeof path!=='string' || path.length>1024 || !path.split('/').every(safeName) ||
      !/^(?:raw\/(?:bodies|legacy\/(?:news|readmes)|producthunt|readmes)|wiki\/sources|researchOS\/sources)\/.+\.(?:md|txt|json|html?)$/.test(path) ||
      /\/(?:private|personal|context|weread)\//i.test(path)) return {error:'非公开原件路径已隐藏。'}
  if (!digest(expected)) return {path,error:'缺少有效的完整文件摘要。'}
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<0 || end<=start) return {path,error:'缺少有效的原文起止位置。'}
  if (!cache.has(path)) {
    const bytes=library.bytes(path,2*1024*1024)
    cache.set(path,bytes ? {sha256:sha(bytes),text:bytes.toString('utf8').replace(/\r\n?/g,'\n')} : null)
  }
  const file=cache.get(path)
  if (!file) return {path,error:'原件缺失、超出读取上限或路径受限。'}
  const base={path,start,end,sha256:file.sha256}
  if (expected!==file.sha256) return {...base,error:'原件内容已变化，已隐藏摘录。'}
  const slice=excerpt(file.text,start,end)
  return slice && slice.excerpt ? {...base,...slice} : {...base,error:'原文位置超出当前文件或片段为空。'}
}

function fact(library,week,id,factId) {
  if (!validWeek(week) || !digest(id) || !digest(factId)) return null
  const trial=!library.inspect(fileFor(week,false))
  const packet=loadPacket(library,week,trial)
  if (packet?.id!==id) return null
  const row=packet.rows.find(r=>r.id===factId)
  if (!row) return null
  const cache=new Map()
  const sources=row.ambiguous?[]:row.sources.slice(0,64).map(s=>verify(library,s,cache))
  const n=sources.filter(s=>!s.error).length
  const allowed=trial || row.ambiguous ? [] : !n ? ['insufficient'] : n<row.sources.length ? ['error','insufficient'] : ['pass','error','insufficient']
  const fingerprint=sha(JSON.stringify([week,id,factId,row.sig,sources.map(s=>[s.sha256,s.error])]))
  const drifted=!!row.review && !!row.refs.length && (sources.length!==row.refs.length || sources.some((s,i)=>{
    const prev=row.refs[i]||{}
    return s.path!==prev.path || s.sha256!==prev.actual_sha256 || s.start!==prev.start || s.end!==prev.end || Boolean(prev.verified)!==!s.error
  }))
  return {sources,allowed,fingerprint,drifted,ambiguous:row.ambiguous,verified:n,total:row.sources.length}
}

export function auditQueries(library) {
  return {
    'columnStatus.audit': week => overview(library,week),
    'columnStatus.fact': (week,id,factId) => fact(library,week,id,factId),
  }
}
