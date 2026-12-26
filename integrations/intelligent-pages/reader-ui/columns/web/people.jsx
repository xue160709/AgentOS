// Adapted from newAgentOS analyst/reader for the native reader.
import {Section as Frame} from '../../ui/components/Section'
import {readQuery} from '../../ui/runtime/client-query'
import {useReaderNavigation} from '../../ui/runtime/client-router'
import {href,number} from '../../shared/catalog.js'
function notFound(){throw Error('当前资料已不可用，请返回栏目首页。')}
import {useEffect,useMemo,useRef,useState} from 'react'
import './people.css'
const clean=s=>typeof s==='string'?s.trim().slice(0,100):''
const page=n=>Math.max(1,parseInt(n,10)||1)
const filterPeople=(people,who)=>{
  const needle=clean(who).toLowerCase()
  if(!needle)return people
  return people.filter(x=>[x.folder,x.name,x.handle,...x.aliases].some(s=>s.toLowerCase().includes(needle)))
}
function select(people,params){
  if(params.id)return people.find(x=>x.id===params.id)
  const rows=filterPeople(people,params.who)
  return rows[(Math.min(page(params.n),Math.ceil(rows.length/15)||1)-1)*15]
}
function matches(g,tab,q){
  const needle=clean(q).toLowerCase()
  return !needle||g.some(r=>[r.title,r.translation,r.label,r.url,...(tab==='pair'?r.others.flatMap(x=>[x.name,x.title]):[])].join(' ').toLowerCase().includes(needle))
}

const link=params=>href('/people',params)
const labels={all:'时间线',post:'本人推文',quote:'金句',opinion:'观点',source:'新闻与资料',pair:'同文对读'}
const day=g=>g.reduce((d,r)=>r.day>d?r.day:d,'')
const byDate=(a,b)=>day(b).localeCompare(day(a))
const dossier=id=>'/attention/entity/'+id
const counts=g=>Object.keys(labels).map(k=>{
  const n=g.filter(r=>r.kind===k).length
  return n?labels[k]+' '+n:''
}).filter(Boolean).join('　·　')
function Pages({total,value,size,path}){
  const last=Math.ceil(total/size)
  return last>1?<nav className="pp-pages">
    {value>1&&<a href={path(value-1)}>← 上页</a>}<span>{value} / {last}</span>
    {value<last&&<a href={path(value+1)}>下页 →</a>}
  </nav>:null
}
function Index({people,p,params,go,pending}){
  const [who,setWho]=useState(params.who||'')
  const rows=useMemo(()=>filterPeople(people,who),[people,who])
  const [n,setN]=useState(()=>p?1+Math.floor(Math.max(0,rows.indexOf(p))/15):1)
  useEffect(()=>{
    setWho(params.who||'')
    const filtered=filterPeople(people,params.who)
    setN(p?1+Math.floor(Math.max(0,filtered.indexOf(p))/15):1)
  },[params.who,p,people])
  const list=useRef(null)
  useEffect(()=>{
    const node=list.current
    if(node)node.scrollTo(0,0)
  },[n,who])
  useEffect(()=>{
    const active=list.current?.querySelector('[aria-current]')
    if(!active)return
    const parent=list.current,box=parent.getBoundingClientRect(),item=active.getBoundingClientRect()
    if(item.bottom>box.bottom||item.top<box.top)parent.scrollTop+=item.top-box.top-12
    if(item.right>box.right||item.left<box.left)parent.scrollLeft+=item.left-box.left-12
  },[n,p])
  const first=rows[(n-1)*15]
  const path=x=>({id:x.id,who:clean(who),n,tab:params.tab})
  return <aside><div className="pp-flex"><h2><a href="/people">人物库</a></h2><small>{rows.length} 人</small></div>
    <form onSubmit={e=>{e.preventDefault();if(first)go(path(first))}}>
      <input type="search" value={who} onChange={e=>{setWho(e.target.value);setN(1)}} maxLength={100}
        aria-label="查找人物" placeholder="姓名、别名或账号"/><button disabled={!first}>查找</button>
    </form>
    <div className="pp-names" ref={list}>{rows.slice((n-1)*15,n*15).map(x=>
      <a key={x.id} href={link(path(x))} aria-current={x===p?'page':undefined} aria-busy={pending===x.id}>
        <i aria-hidden="true">{x.name.split(/\s+/).slice(0,2).map(s=>Array.from(s)[0]).join('')}</i>
        <span>{x.name}{x.folder!==x.name&&<small>{x.folder.slice(0,-x.name.length)}</small>}</span>
      </a>)}
      {!rows.length&&<small>没有匹配的人物</small>}</div>
    {rows.length>15&&<nav className="pp-pages" aria-label="人物目录翻页">
      <button disabled={n===1} onClick={()=>setN(n-1)}>← 上页</button>
      <span>{n} / {Math.ceil(rows.length/15)}</span>
      <button disabled={n*15>=rows.length} onClick={()=>setN(n+1)}>下页 →</button>
    </nav>}
  </aside>
}
function Actions({r,id}){
  return <div className="pp-actions">
      {r.source&&<a href={href(dossier(id),{section:'sources',source:r.source})}>档案来源 →</a>}
      {r.item&&<a href={'/read/'+r.item}>{r.kind==='quote'?'金句出处':'查看观点卡'} →</a>}
      {r.url&&<a href={r.url} target="_blank" rel="noreferrer">{new URL(r.url).hostname} ↗</a>}
    </div>
}
function Entry({r,id}){
  return <div className="pp-entry">
    <small>{r.kind==='quote'?(r.direct?'金句 · 本人帖文匹配':'金句 · 来源逐字命中，归属待核'):
      r.kind==='opinion'?'观点卡 · 归属待核':labels[r.kind]}　{r.day&&r.day+' 收录'}</small>
    <p>{r.title}</p>
    {r.translation&&<p>档案译文　{r.translation}</p>}
    <Actions r={r} id={id}/>
  </div>
}
function Bundle({g,id,featured=false}){
  const first=g[0],quote=g.find(r=>r.direct)
  if(g.length===1&&first.kind==='quote')return <article className="pp-quote">
    <small>{first.day} 收录　·　{first.direct?'本人帖文匹配':'来源逐字命中，归属待核'}</small>
    <blockquote>{first.translation?.replace(/^"(.+)"$/,'$1')||first.title}</blockquote>
    {first.translation&&<p>{first.title}</p>}
    <Actions r={first} id={id}/>
  </article>
  if(g.length===1&&first.title.length<320)return <article className="pp-single"><Entry r={first} id={id}/></article>
  const title=featured?(quote?.translation||quote?.title||first.title):first.title
  return <details className={featured?'pp-feature':'pp-row'}>
    <summary><small>{featured?'原帖联读　·　':''}{day(g)} 收录　 /　{counts(g)}</small>
      <div className="pp-title">{title}</div>
      {featured&&quote?.translation&&<blockquote>{quote.title}</blockquote>}
      <span className="pp-more"/></summary>
    {g.map((r,j)=><Entry key={j} id={id} r={r}/>)}
  </details>
}
function Profile({p,groups,params,base,go}){
  const rows=useMemo(()=>groups.flat(),[groups])
  const pairs=rows.filter(r=>r.others?.length)
  const sets={all:groups,pair:pairs.map(r=>[r])}
  for(const k of ['post','quote','opinion','source'])sets[k]=rows.filter(r=>r.kind===k).map(r=>[r])
  const tab=Object.hasOwn(sets,params.tab)&&sets[params.tab].length?params.tab:'all'
  const q=clean(params.q)
  const items=sets[tab].filter(g=>matches(g,tab,q)).sort(byDate)
  const at=Math.min(page(params.page),Math.ceil(items.length/15)||1)
  const feature=tab==='all'&&!q&&at===1&&items.slice(0,15).find(g=>g[0].kind==='post'&&g.length>1)
  return <section>
    <div className="pp-flex"><h1>{p.name}</h1><a href={dossier(p.id)}>查看人物档案 ↗</a></div>
    <div className="pp-info">{[p.handle,p.name!==p.folder?p.folder.slice(0,-p.name.length):'',p.day&&'档案最近收录 '+p.day].filter(Boolean).map(value=><span key={value}>{value}</span>)}</div>
    {rows.length>0&&<>
      <nav className="pp-tabs" aria-label="人物材料">{Object.keys(labels).filter(k=>sets[k].length).map(k=>
        <a key={k} href={link({...base,tab:k,q})} aria-current={tab===k?'page':undefined}>{labels[k]} <small>{sets[k].length}</small></a>)}</nav>
      <div className="pp-flex pp-filter"><form key={q} onSubmit={e=>{e.preventDefault();go({...base,tab,q:clean(e.currentTarget.elements.q.value)})}}>
        {Object.entries({...base,tab}).map(([k,v])=><input type="hidden" name={k} value={v??''} key={k}/>)}
        <input type="search" aria-label="搜索当前栏目" name="q" defaultValue={q} placeholder="搜索当前栏目"/><button>搜索</button>
      </form><small>{tab==='pair'?'同一原件中的观点卡，归属待核':tab==='all'?'同网址或明确引用同一原帖的材料归组':tab==='opinion'?'按姓名匹配，归属待核':'按收录日排序'}</small></div>
      {q&&<a className="pp-reset" href={link({...base,tab})}>{items.length} 条匹配　清除搜索 ×</a>}
      {feature&&<Bundle featured g={feature} id={p.id}/>}
      <div key={[tab,q,at].join(':')} className="pp-list">
      {!items.length&&<p>没有匹配的材料。</p>}
      {items.slice((at-1)*15,at*15).map((g,j)=>g===feature?null:tab==='pair'?
        <details className="pp-row" key={j}><summary><small>{g[0].day}　{p.name} 与 {[...new Set(g[0].others.map(x=>x.name))].join('、')}</small>
          <div className="pp-title">{g[0].label||g[0].title}</div><span className="pp-more"/></summary>
          <h3>{p.name}</h3><Entry r={g[0]} id={p.id}/>
          {g[0].others.map(x=><div key={x.item}><h3>{x.name}</h3><Entry r={{...x,kind:'opinion',day:g[0].day}} id={p.id}/></div>)}
        </details>:<Bundle key={j} g={g} id={p.id}/>)}
      </div>
      <Pages total={items.length} size={15} value={at} path={v=>link({...base,tab,q,page:v})}/>
    </>}
  </section>
}


export default function People({url}){
  const nav=useReaderNavigation()
  const params=Object.fromEntries(url.searchParams)
  const people=readQuery('columnWeb.people')
  const p=select(people,params)
  const groups=p?readQuery('columnWeb.materials',[p.id]):[]
  const go=next=>nav.push(link(next))
  return <Frame kind="people"><div className="pp-shell">
    <Index people={people} p={p} params={params} go={go}/>
    {p?<Profile key={p.id} p={p} groups={groups} params={params} go={go} base={{id:p.id,who:clean(params.who),n:params.n}}/>:
      <p>没有匹配的人物。<a href="/people">返回人物库</a></p>}
  </div></Frame>
}
