// Adapted from IntelligentOS-APP (MIT). See LICENSE in integrations/intelligent-pages.
const cut = x => typeof x === 'string' ? x.trim().slice(0, 100) : ''
// Only use the data block of the local editorial export. The rendered HTML,
// script tags, private file URLs and the export's own UI are never served.
export function readEdition(html) {
  const head=/<script\b[^>]*\bid="edition"[^>]*>/i.exec(html)
  if(!head)return null
  const start=head.index+head[0].length
  const end=html.indexOf('</script>',start)
  return end<0?null:JSON.parse(html.slice(start,end))
}

export function makeAtlas(data,records,through) {
  if(!data||data.dialogue?.through!==through)return null
  const titles=new Map(records.map(r=>[r.id,r.title]))
  const changes=new Map(), groups=new Map(), fields=[]
  const names=new Map(data.groups.map(g=>[g.id,g.name]))
  for(const g of data.groups){
    const id='group-'+g.id
    if(titles.get(id)!==g.title) return null
    groups.set(id,{id,name:g.name,title:g.title,watch:g.watch})
  }
  function collect(x,domain) {
    const id='trend-'+x.id
    if(titles.get(id)!==x.title)return false
    const refs=(x.refs||[]).map(r=>{
      const src=data.sources[r.src]
      return {title:r.who,body:r.text,path:src?.path,sha:src?.sha,
        lines:[...new Set((r.marks||[]).map(m=>m.line).filter(n=>Number.isInteger(n)&&n>0))].sort((a,b)=>a-b)}
    })
    const card={
      id,title:x.title,name:domain?.label||names.get(x.group),status:x.status,stage:x.stage,
      angles:x.angles||{},question:x.question,tags:x.tags||[],refs,lens:x.lens||[],
      field:domain?.group,scope:domain?.scope,anchors:x.anchors?.map(({year,title})=>({year,title}))
    }
    changes.set(id,card)
    if(domain)fields.push(card)
    return true
  }
  for(const c of data.cards)if(!collect(c))return null
  for(const d of data.domains)if(!collect(d.trend,d))return null
  if(titles.size!==groups.size+changes.size)return null
  const links=data.links.map(({a,b,kind,title,why,test})=>({
    a:changes.get('trend-'+a),b:changes.get('trend-'+b),kind,title,why,test
  }))
  if(links.some(x=>!x.a||!x.b))return null
  const trails=data.trails.map(t=>{
    const steps=t.steps.map(k=>changes.get('trend-'+k))
    return {id:t.id,title:t.title,why:t.why,steps:steps.map((card,i)=>
      ({card,after:links.find(x=>x.a===card&&x.b===steps[i+1])}))}
  })
  if(trails.some(t=>t.steps.some(({card})=>!card)))return null
  return {changes,groups,fields,links,trails,lenses:data.lenses,tags:data.topics,through:data.end}
}

export function linkedChanges(atlas,params) {
  const lens=Object.hasOwn(atlas?.lenses||{},cut(params.lens))?cut(params.lens):''
  const tag=Object.hasOwn(atlas?.tags||{},cut(params.tag))?cut(params.tag):''
  const ids=lens||tag?[...atlas.changes].filter(([,x])=>
    (!lens||x.lens.includes(lens))&&(!tag||x.tags.includes(tag))).map(([id])=>id):null
  return {lens,tag,ids}
}

export function localWitness(t) {
  return Boolean(t.own || [t.talk,...t.replay].some(x=>x.relation==='同题讨论') ||
    t.archiveReadings.some(x=>x.ks[t.id]==='同题讨论' && x.right) ||
    t.reportQuotes.some(x=>x.ks[t.id]==='同题讨论' && x.interview))
}
export function arrange(t,day) {
  const opening=t.opening
  const original=t.originals.find(x=>x.r===opening.r) || t.originals[0]
  const fieldId=Number(opening.voice.match(/^r\/(\d+)/)?.[1])
  const field=t.archiveReadings.find(x=>x.id===fieldId)
  const sound=[t.talk,...t.replay].find(u=>opening.voice.startsWith('p/'+u.ep+'/'+u.s+'?') ||
    opening.voice==='p/'+u.ep+'/'+u.s)
  const press=t.reportQuotes.find(x=>x.id===fieldId)
  const words=[
    t.id,t.title,t.sectionTitle,t.group,t.comment,t.ask,t.guest,...t.keys,t.test,
    opening.note,opening.who,opening.source,t.own?.quote,
    ...t.directions.flatMap(x=>[x.name,x.plan]),
    ...[t.talk,...t.replay].flatMap(x=>[x.speaker,x.excerpt,x.note]),
    t.talk.episode.title,t.talk.episode.show,
    ...t.reportQuotes.flatMap(x=>[x.speaker,x.role,x.title,x.note,x.text]),
    ...t.archiveReadings.flatMap(x=>[x.name,x.note,x.left?.text,x.right?.text]),
    ...t.web.flatMap(x=>[x.person,x.title,x.type,x.note]),
    ...t.originals.flatMap(x=>[x.title,x.label,x.guide,x.text])
  ]
  const clip=sound?.excerpt || press?.text || field?.right?.text ||
    (opening.kind==='自有采访' && t.own?.quote) || ''
  return {
    id:'topic-'+t.id, kind:'topic', code:t.id, title:t.title, grp:t.group, day,
    section:t.sectionTitle, lead:t.comment, guest:t.guest, angles:t.directions,
    same:localWitness(t), opening, original, clip,
    haystack:words.filter(Boolean).join(' ').toLowerCase(), raw:t
  }
}
export const materials = {
  same:'本地有同题访谈', adjacent:'本地访谈仅供参照', program:'有同题节目',
  owned:'自有采访', news:'报道里的声音', replay:'有补听选段', old:'有历史选题'
}
function match(t,material) {
  switch(material) {
    case 'same':return t.same
    case 'adjacent':return !t.same
    case 'program':return [t.raw.talk,...t.raw.replay].some(s=>s.relation==='同题讨论')
    case 'owned':return !!t.raw.own
    case 'news':return t.raw.reportQuotes.length>0
    case 'replay':return t.raw.replay.length>0
    case 'old':return t.raw.mat?.old>0
    default:return true
  }
}
const displayOrder = ['AD2','AC7','AA3','I1','A1','V3','P4','J1','F3','G7','AC2','Q1']
export function selectTopics(data,params,batches=1) {
  const field=cut(params.section), group=cut(params.group), q=cut(params.q)
  const material=Object.hasOwn(materials,cut(params.material))?cut(params.material):''
  const view=['read','index','series'].includes(params.view)?params.view:''
  const sections=[...new Set(data.topics.filter(t=>!group||t.grp===group).map(t=>t.section))]
  const words=q.toLowerCase().split(/\s+/).filter(Boolean)
  let found=data.topics.filter(t=>(!group||t.grp===group) && (!field||t.section===field)
    && match(t,material) && words.every(s=>t.haystack.includes(s)))
  const exact=found.find(t=>t.code.toLowerCase()===q.toLowerCase())
  if(exact) found=[exact]
  else if(q) {
    const rank=t=>words.filter(w=>t.title.toLowerCase().includes(w)).length
    found.sort((a,b)=>rank(b)-rank(a))
  } else if(!field && view!=='index') {
    const rank=t=>displayOrder.includes(t.code)?displayOrder.indexOf(t.code):displayOrder.length
    found.sort((a,b)=>rank(a)-rank(b))
  }
  const series=view==='series'?data.series.filter(s=>words.every(w=>
    [s.title,s.body,s.task,s.tag,...s.items.flatMap(i=>[i.note,data.index.get('topic-'+i.k)?.haystack])]
    .join(' ').toLowerCase().includes(w))):[]
  const count=view==='series'?series.length:found.length
  const size=view==='read'?10:view==='index'||view==='series'?Math.max(1,count):18
  const pages=Math.max(1,Math.ceil(count/size))
  const page=Math.max(1,Math.min(pages,parseInt(params.page)||1))
  return {rows:found.slice((page-1)*size,(page+batches-1)*size),count,series,sections,page,pages,
    filters:{section:field,group,q,material,view}}
}

export const poolStates={open:'待比较',watch:'继续观察',filed:'已建档',merge:'已并入',drop:'已淘汰'}
export function filterPool(items,params,batches=1){
  const state=Object.hasOwn(poolStates,params.state)?params.state:''
  const q=String(params.q||'').trim().slice(0,100)
  const byId=new Map(items.map(r=>[r.id,r]))
  const priority={filed:0,open:1,watch:2,merge:3,drop:4}
  const matches=byId.has(q)?[byId.get(q)]:items.filter(r=>!q||[r.id,r.question,r.test,r.counter,r.decision.reason,r.decision.target,
      r.decision.next,...r.refs.map(s=>s.title)].join(' ').toLowerCase().includes(q.toLowerCase()))
  const opinions=matches.filter(r=>r.refs.some(s=>s.category))
  const source=params.source==='opinions'?'opinions':''
  const found=source?opinions:matches
  const counts=Object.fromEntries(Object.keys(poolStates).map(k=>[k,found.filter(r=>r.decision.status===k).length]))
  const rows=found.filter(r=>!state||r.decision.status===state)
    .sort((a,b)=>priority[a.decision.status]-priority[b.decision.status]||b.date.localeCompare(a.date))
  const pages=Math.max(1,Math.ceil(rows.length/12))
  const page=Math.min(pages,Math.max(1,parseInt(params.page,10)||1))
  return {q,state,source,opinionCount:opinions.length,counts,all:found.length,count:rows.length,page,pages,
    rows:rows.slice((page-1)*12,(page+batches-1)*12).map(r=>({...r,into:byId.get(r.decision.target)?.question}))}
}
