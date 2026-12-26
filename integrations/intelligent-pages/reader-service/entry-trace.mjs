// Adapted from IntelligentOS-APP (MIT), see LICENSE and README.md.
import { iso, ReaderLimit } from './library.mjs'
import { entryId, existsVersion, list, qid, slug, words } from './publication.mjs'

const localDay = d => {
  const ms = typeof d === 'string' && d.length <= 64 && iso(d.slice(0,10)) ? Date.parse(d) : NaN
  return Number.isFinite(ms) ? new Date(ms+28800000).toISOString().slice(0,10) : ''
}
const FACET_STATUS = new Set(['open','partial','answered'])
const FACT_DATE_RE = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/
const PRIVATE_FLAG_KEYS = ['private','personal','is_private','is_personal']
const PRIVATE_LABEL_KEYS = ['privacy','visibility','scope','classification','access']
const PRIVATE_LABEL_VALUES = new Set(['personal','private','secret','restricted','local','local_only'])
const PRIVATE_PATH_MARKERS = ['learningos/personal/','context/','/personal/','/private/','personal/watch.json','weread','见机']
const PRIVATE_TEXT_PATTERNS = [
  /(?:^|[\s`"'(\[（])learningos\/(?:personal|knowledge|views)\//i,
  /(?:^|[\s`"'(\[（])context\/(?:关注|目标|不关注|日报偏好|strategy|trends)(?:\.md)?/i,
  /(?:^|[\s`"'(\[（])memory\/lessons\//i,
  /阅读站\.sqlite/i,
  /\bwatch:\S+/i,
  /\b(?:ANTHROPIC_AUTH_TOKEN|OPENAI_API_KEY|GEMINI_API_KEY)\b/i,
  /(?:^|[\s`"'(\[（])(?:\.\/)?\.env(?:\.[A-Za-z0-9_-]+)?(?=\s*[:=]|\/|中的|里|文件|$)/i,
  /(?:^|\/)(?:personal|private|weread|见机)(?:\/|$)/i,
]
const isPrivatePathLike = s => {
  if(typeof s!=='string')return true
  const p=s.replace(/\\/g,'/').trim().toLowerCase()
  if(!p)return false
  return p.startsWith('personal/')||p.startsWith('private/')||/(?:^|\/)\.\.(?:\/|$)/.test(p)||PRIVATE_PATH_MARKERS.some(m=>p.includes(m))
}
function containsPrivateLeak(value,depth=0){
  if(depth>5||value==null)return false
  if(typeof value==='string'){
    return PRIVATE_TEXT_PATTERNS.some(re=>re.test(value))
  }
  if(Array.isArray(value)){
    for(const item of value.slice(0,60))if(containsPrivateLeak(item,depth+1))return true
    return false
  }
  if(typeof value==='object'){
    for(const [k,v] of Object.entries(value)){
      if(k==='sources'||k==='paths'||k==='library_refs')continue
      if(containsPrivateLeak(v,depth+1))return true
    }
  }
  return false
}
function isPrivateRecord(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return false
  for(const scope of [raw,raw.metadata,raw.meta]){
    if(!scope||typeof scope!=='object'||Array.isArray(scope))continue
    for(const k of PRIVATE_FLAG_KEYS){
      const v=scope[k]
      if(v===true||v===1)return true
      if(typeof v==='string'&&['1','true','yes','personal','private'].includes(v.trim().toLowerCase()))return true
    }
    for(const k of PRIVATE_LABEL_KEYS){
      const v=typeof scope[k]==='string'?scope[k].trim().toLowerCase():''
      if(v&&(PRIVATE_LABEL_VALUES.has(v)||v.startsWith('personal')||v.startsWith('private')))return true
    }
    if(typeof scope.actor==='string'&&scope.actor.trim().toLowerCase()==='user')return true
    if(typeof scope.origin_kind==='string'&&scope.origin_kind.trim().toLowerCase()==='user_private')return true
    const orig=scope.origin
    const op=typeof orig==='string'?orig:orig&&typeof orig==='object'&&typeof orig.path==='string'?orig.path:''
    if(op&&(op.includes('#')||isPrivatePathLike(op)))return true
  }
  return containsPrivateLeak(raw)
}

function normalizeFacets(raw,defaultSr='',itemRound=1,proofs){
  if(!Array.isArray(raw)||!raw.length)return []
  const out=[],seen=new Set()
  for(let i=0;i<raw.length&&out.length<40;i++){
    const f=raw[i]
    if(!f||typeof f!=='object'||Array.isArray(f)||isPrivateRecord(f))continue
    const id=words(f.id||'F'+(i+1),40)
    if(!id||seen.has(id))continue
    seen.add(id)
    const status=FACET_STATUS.has(f.status)?f.status:'open'
    const round=Number.isSafeInteger(f.round)&&f.round>0?f.round:itemRound
    const answeredAt=localDay(f.answered_at)?f.answered_at:''
    const hasCitations=list(f.claims).some(k=>typeof k==='string'&&k)
    const evidenceCount=list(f.evidence).length
    const hasPriorRoundMaterial=status!=='answered'&&itemRound>1&&(!!answeredAt||hasCitations||evidenceCount>0)
    out.push({
      id,
      text:words(f.text,600),
      status,
      required:f.required!==false,
      round,
      scope:words(f.scope,300),
      source_requirement:words(f.source_requirement||defaultSr,500),
      completion_criteria:words(f.completion_criteria,500),
      remaining:words(f.remaining,600),
      outcome:words(f.outcome,40),
      note:words(f.note,1000),
      answered_at:answeredAt,
      answered_day:localDay(f.answered_at),
      hasPriorRoundMaterial,
      evidenceCount,
      ...(proofs ? {sources:list(f.claims).length, proofs:proofs(f.evidence,f.claims)} : {})
    })
  }
  return out
}
function extractPendingRound(q){
  for(const k of ['round','current_round']){
    if(Number.isSafeInteger(q?.[k])&&q[k]>=1)return q[k]
  }
  if(Array.isArray(q?.rounds)&&q.rounds.length){
    const last=q.rounds[q.rounds.length-1]
    if(last&&typeof last==='object'&&Number.isSafeInteger(last.round)&&last.round>=1)return last.round
    return q.rounds.length
  }
  return 1
}
function projectQuestion(q,id,proofs){
  if(q?.id!==id||!words(q.question)||!iso(q.since)||!Array.isArray(q.events)||isPrivateRecord(q)||
     isPrivateRecord(q.condition)||isPrivateRecord(q.origin))return null
  if(q.events.length>4096||list(q.rounds).length>4096)throw new ReaderLimit()
  // Surface progress only. Do not forward raw evidence, paths, queries or internal references.
  const eventVersion=q.events.length
  let inferredRound=1
  const events=q.events.filter(e=>e&&typeof e==='object'&&localDay(e.at)&&!isPrivateRecord(e))
    .sort((a,b)=>(Date.parse(a.at)-Date.parse(b.at))||a.at.localeCompare(b.at))
    .map(e=>{
      const kind=words(e.kind,40)
      const explicitRound=Number.isSafeInteger(e.round)&&e.round>0?e.round:null
      if(explicitRound!=null){
        if(explicitRound>inferredRound)inferredRound=explicitRound
      }else if(kind==='reopen'){
        inferredRound++
      }
      const rawEvidence=list(e.evidence)
      const factDate=typeof e.fact_date==='string'&&FACT_DATE_RE.test(e.fact_date.trim())?e.fact_date.trim():''
      return {
        at:e.at,day:localDay(e.at),status:words(e.status,40),note:words(e.note,1400),
        sources:list(e.claims).length,
        kind,
        round:explicitRound??inferredRound,
        explicitRound,
        version:Number.isSafeInteger(e.version)&&e.version>0?e.version:null,
        remaining:words(e.remaining,1000),
        facetIds:list(e.facet_ids).slice(0,24).map(x=>words(x,40)).filter(Boolean),
        factDate,
        availableDate:iso(e.available_date)?e.available_date:'',
        applicableScope:words(e.applicable_scope,300),
        responsible:words(e.responsible,120),
        outcome:words(e.outcome,40),
        evidenceCount:rawEvidence.length,
        ...(proofs ? {proofs:proofs(rawEvidence,e.claims)} : {})
      }
    })
  const day=events.at(-1)?.day||q.since
  const report=words(q.origin?.path).match(/^daily-reports\/(情报日报|技术日报|产品日报|需求痛点日报)\/(\d{4}-\d\d-\d\d)\.md$/)
  const condition=words(q.condition?.source_requirement)
  const round=extractPendingRound(q)
  const rounds=[]
  const roundByNum=new Map()
  for(const r of list(q.rounds)){
    if(!r||typeof r!=='object'||Array.isArray(r))continue
    const rn=Number.isSafeInteger(r.round)&&r.round>=1?r.round:rounds.length+1
    const startedAt=localDay(r.started_at)?r.started_at:''
    const endedAt=localDay(r.ended_at)?r.ended_at:''
    const rSince=iso(r.round_since)?r.round_since:localDay(r.started_at)||(rn===1?q.since:'')
    const rec={round:rn,startedAt,endedAt,roundSince:rSince}
    roundByNum.set(rn,rec)
    rounds.push(rec)
  }
  for(const e of events){
    if(e.kind==='reopen'&&e.round>=2){
      const existing=roundByNum.get(e.round)
      if(!existing){
        const rec={round:e.round,startedAt:e.at,endedAt:'',roundSince:e.day}
        roundByNum.set(e.round,rec)
        rounds.push(rec)
      }else{
        if(!existing.startedAt)existing.startedAt=e.at
        if(!existing.roundSince)existing.roundSince=e.day
      }
    }
  }
  if(!roundByNum.has(1)){
    const r1Start=localDay(q.created_at)?q.created_at:(events.find(e=>e.round===1)?.at||'')
    const r1={round:1,startedAt:r1Start,endedAt:'',roundSince:q.since}
    roundByNum.set(1,r1)
    rounds.push(r1)
  }
  rounds.sort((a,b)=>a.round-b.round)
  const curRoundInfo=roundByNum.get(round)
  const roundSince=curRoundInfo?.roundSince||(round===1?q.since:'')
  const roundStartedAt=curRoundInfo?.startedAt||''
  const facets=normalizeFacets(q.facets,condition,round,proofs)
  const unresolved=facets.filter(f=>f.status!=='answered')
  const facetStats={
    total:facets.length,
    open:facets.filter(f=>f.status==='open').length,
    partial:facets.filter(f=>f.status==='partial').length,
    answered:facets.filter(f=>f.status==='answered').length,
    unresolved:unresolved.length,
    requiredUnresolved:unresolved.filter(f=>f.required).length
  }
  const partialSummary=facets.filter(f=>f.status==='partial'&&f.remaining).map(f=>f.id+': '+f.remaining).join('；')
  const remaining=words(q.remaining,1000)||words(partialSummary,1000)
  const backfills=events.filter(e=>e.kind==='backfill')
  const lastBackfill=backfills.at(-1)
  return {id,title:words(q.question,1000),originalQuestion:words(q.original_question,1000),day,events,
    eventVersion,
    status:words(q.status,40),outcome:words(q.outcome,40),
    round,roundSince,roundStartedAt,rounds,
    isPrivate:false,
    since:q.since,expires:iso(q.expires)?q.expires:'',
    query:!!q.query,condition,subject:words(q.condition?.subject),remaining,facets,facetStats,
    hasBackfill:backfills.length>0,
    lastBackfillDay:lastBackfill?.day||'',
    lastBackfillAvailable:lastBackfill?.availableDate||'',
    judgment:typeof q.judgment?.id==='string'&&slug.test(q.judgment.id)?q.judgment.id:'',
    version:existsVersion(q.judgment?.version)?q.judgment.version:null,
    report:report&&{grp:report[1],day:report[2]}}
}

// A link is a capability for this entry only. No arbitrary version enumeration,
// path reads, evidence expansion or unfiltered access to the research catalog.
function projectJudgment(row, id, version, index) {
  const r = row?.record
  if (row?.id !== id || row.version !== version || !localDay(row.saved_at) ||
      !words(r?.statement) || isPrivateRecord(row) || isPrivateRecord(r) ||
      isPrivateRecord(r.revision) || isPrivateRecord(r.scope)) return null
  if (index && (index.lifecycle !== r.lifecycle || (index.headline ?? null) !== (r.headline ?? null) ||
      (index.statement !== undefined && index.statement !== r.statement))) return null

  const conditions = arr => list(arr).filter(x => !isPrivateRecord(x)).slice(0,40)
    .map(x => ({ text:words(x?.text) })).filter(x => x.text)
  return {
    id, version, saved_at:row.saved_at, base_version:existsVersion(row.base_version) ? row.base_version : 0,
    record:{
      headline:words(r.headline), statement:words(r.statement,12000), lifecycle:words(r.lifecycle,40),
      revision:{ outcome:words(r.revision?.outcome,80), after:words(r.revision?.after,2400),
        reason:words(r.revision?.reason,12000) },
      scope:{ conditions:words(r.scope?.conditions) },
      alternatives:list(r.alternatives).filter(x => !isPrivateRecord(x)).slice(0,40)
        .map(x => words(x?.statement || x)).filter(Boolean),
      limits:list(r.limits).slice(0,40).map(x => words(x)).filter(Boolean),
      support_conditions:conditions(r.support_conditions), counter_conditions:conditions(r.counter_conditions),
    },
  }
}

export function entryQueries(library, bulletin, proofs) {
  // Request-scoped caches, discarded when the batch finishes. Only linked records
  // are opened, never a directory traversal of all judgments or pending questions.
  let registry
  const current = new Map(), issues = new Map()
  function verified(day) {
    if (!iso(day)) return null
    if (!issues.has(day)) {
      const issue = bulletin(day).find(v => v.key === 'brief')
      issues.set(day, issue?.entries?.length ? issue : null)
    }
    return issues.get(day)
  }
  function entry(source) {
    const day = typeof source === 'string' && entryId.exec(source)?.[1]
    return day && verified(day)?.entries.find(e => e.id === source)
  }
  function judgmentFile(id, version, index) {
    if (typeof id !== 'string' || !slug.test(id) || !existsVersion(version)) return null
    const file = 'cortexOS/judgments/'+id+'/versions/'+String(version).padStart(8,'0')+'.json'
    return projectJudgment(library.json(file), id, version, index)
  }
  function latest(id) {
    if (current.has(id)) return current.get(id)
    if (!registry) {
      registry = new Map()
      for (const item of list(library.json('cortexOS/index.json')?.judgments)) {
        if (typeof item?.id !== 'string' || !slug.test(item.id)) continue
        // An ambiguous registry cannot choose a trusted current version.
        registry.set(item.id, registry.has(item.id) ? null : item)
      }
    }
    const index = registry.get(id)
    const row = index && !isPrivateRecord(index) ? judgmentFile(id, index.version, index) : null
    current.set(id, row)
    return row
  }
  function claim({id,version}) {
    const live = latest(id)
    if (!live || live.version < version) return null
    const { record:r, saved_at:at } = live
    return { id,version,now:{ id,version:live.version,day:localDay(at),at,title:r.headline || r.statement,
      statement:r.statement,stage:r.lifecycle,outcome:r.revision.outcome,reason:words(r.revision.after || r.revision.reason,300) } }
  }
  function judgment(id, version, source) {
    if (typeof id !== 'string' || !slug.test(id) || !(version === null || existsVersion(version))) return null
    const pins = entry(source)?.claims?.filter(c => c.id === id)
    if (!pins?.length) return null
    const live = latest(id)
    if (!live || !pins.some(p => p.version <= live.version)) return null
    if (version === null || version === live.version) return live
    if (version > live.version || !pins.some(p => p.version === version)) return null
    return judgmentFile(id, version)
  }
  function question(id, source, detail = false) {
    if (typeof id !== 'string' || !qid.test(id) || !entry(source)?.questions?.includes(id)) return null
    const raw = library.json('cortexOS/pending/'+id+'.json',1024*1024)
    if (raw?.origin?.entry && raw.origin.entry !== source) return null
    // 旧档案有时同时标注来源文件和情报编号，两者不得指向不同日期或栏目。
    const path = raw?.origin?.path
    if (typeof path === 'string' && path.startsWith('daily-reports/') &&
        path !== 'daily-reports/情报日报/' + entryId.exec(source)[1] + '.md') return null
    return projectQuestion(raw,id,detail ? proofs : undefined)
  }
  function dailyEntries(day) {
    const brief = verified(day)
    if (!brief) return []
    return brief.entries.map(e => ({
      ...e, report:brief.id,
      claims:e.claims.map(claim).filter(Boolean),
      questions:e.questions.map(id => question(id,e.id)).filter(Boolean)
        .map(({id,title,status,day}) => ({id,title,status,day})),
    }))
  }
  return {
    'research.dailyEntries':dailyEntries, 'research.judgment':judgment, 'research.question':(id,source) => question(id,source,true),
  }
}

// Reuse the same privacy checks for the read-only research column.
export { projectQuestion, projectJudgment, isPrivateRecord }
