// Adapted from newAgentOS analyst/reader for the native reader.
import {Section as Frame} from '../../ui/components/Section'
import {readQuery} from '../../ui/runtime/client-query'
import {useReaderNavigation} from '../../ui/runtime/client-router'
import {href,number} from '../../shared/catalog.js'
function notFound(){throw Error('当前资料已不可用，请返回栏目首页。')}
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import {Save} from '../../ui/components/DeskTools'
import {ReadMark,Resume,ProgressProvider} from './progress'
import './style.css'

function Calendar({days,filters}){
  const dates=Object.keys(days).sort()
  const selected=filters.day
  const month=(selected==='all'?dates.at(-1):selected)?.slice(0,7)
  const url=day=>href('/deep',{...filters,day})
  if(!month)return <aside className="deepCalendar">没有匹配的深读日期。<a href="/deep">重置筛选</a></aside>
  const [year,m]=month.split('-').map(Number)
  const offset=(new Date(Date.UTC(year,m-1,1)).getUTCDay()+6)%7
  const length=new Date(Date.UTC(year,m,0)).getUTCDate()
  const before=dates.filter(d=>d.slice(0,7)<month).at(-1)
  const after=dates.find(d=>d.slice(0,7)>month)
  const visible=dates.filter(d=>d.startsWith(month))
  const total=visible.reduce((n,d)=>n+days[d],0)
  const max=Math.max(1,...visible.map(d=>days[d]))
  const colors=['#d2e8d6','#96c7a9','#59a282','#297961','#0b493e']
  return <aside className="deepCalendar" aria-label="深读日历">
    <div className="split"><b>深读日历</b><a href={url('all')} aria-current={selected==='all'?'true':undefined}>全部日期</a></div>
    <div className="split deepMonth">
      {before?<a aria-label="上个月" href={url(before)}>‹</a>:<span>‹</span>}
      <b>{year} 年 {m} 月</b>
      {after?<a aria-label="下个月" href={url(after)}>›</a>:<span>›</span>}
    </div>
    <div className="deepGrid">
      {Array.from('一二三四五六日',s=><small key={s}>{s}</small>)}
      {Array.from({length},(_,i)=>{
        const day=month+'-'+String(i+1).padStart(2,'0')
        const n=days[day]||0
        const label=day+' · '+number(n)+' 篇'
        const level=Math.min(4,Math.floor(5*n/max))
        const gridColumn=i?undefined:offset+1
        return n?<a key={day} title={label} aria-label={label} aria-current={day===selected?'date':undefined}
          href={url(day)} style={{gridColumn,background:colors[level],color:level>=3?'white':'#20372c'}}>{i+1}</a>
          :<span key={day} style={{gridColumn}} title={label} aria-current={day===selected?'date':undefined}>{i+1}</span>
      })}
    </div>
    <p>本月 {number(total)} 篇 · 颜色越深，篇数越多</p>
  </aside>
}
const types={article:'文章',paper:'论文',social:'社交动态',repo:'代码项目'}
const link=params=>href('/deep',params)
const clean=value=>typeof value==='string'?value.trim().slice(0,120):''
const item=r=>({id:'deep-'+r.id,title:r.title||r.family,day:r.day,kind:'deep'})
function Meta({r}){
  return <div className="deepMeta">{types[r.category]||'代码项目'} · {r.family} · {r.day} 深读
    {r.published&&r.published!==r.day&&' · '+r.published+' 发布'}</div>
}
const external=url=>/^https?:\/\//i.test(url||'')
const content=raw=>raw?.replace(/^# [^\n]*\r?\n\s*\*\*来源\*\*[^\n]*\r?\n\s*---\s*/,'')
function Preview({r}){
  const body=content(r.raw)
  if(!body)return <p>本地原件暂不可用</p>
  const text=body.slice(0,3000).replace(/<!--[\s\S]*?-->/g,'').replace(/!?\[([^\]]*)\]\([^)]+\)/g,'$1')
    .replace(/^#+\s*/gm,'').replace(/\s+/g,' ').trim()
  return <p>{text.slice(0,310)}{text.length>310?'…':''}</p>
}
function Article({r,back}){
  const raw=r.raw
  const body=content(raw)
  return <article className="deepArticle">
    <div className="split"><a href={back}>← 深读原文库</a><Save item={item(r)} full/></div>
    <h1>{item(r).title}</h1><Meta r={r}/>
    <div className="deepLinks"><span>本地原文</span>
      {external(r.url)&&<a href={r.url} target="_blank" rel="noreferrer">访问原站 ↗</a>}
      <ReadMark row={item(r)} track/></div>
    <details className="deepLead"><summary>查看系统导读与抽取要点</summary><p>{r.summary}</p>
      {!!r.points.length&&<details><summary>展开 {r.points.length} 条抽取要点</summary>
        <ol>{r.points.map((p,i)=><li key={i}>{p}</li>)}</ol></details>}
    </details>
    {body?<div className="deepText"><Markdown remarkPlugins={[gfm]} skipHtml components={{
      img:({alt})=>alt?'［图 · '+alt+'］':null,
      a:({href,children})=>external(href)?<a href={href} target="_blank" rel="noreferrer">{children}</a>:children
    }}>{body}</Markdown></div>:<p>本地原件缺失或校验未通过，暂时无法显示。</p>}
    {raw&&<details><summary>查看原始 Markdown</summary><pre className="original">{raw}</pre></details>}
    <div className="deepLinks"><ReadMark row={item(r)}/><a href={back}>返回阅读库 →</a></div>
  </article>
}
export default function Page({url}){return <ProgressProvider><PageBody url={url}/></ProgressProvider>}
function PageBody({url}){
  const nav=useReaderNavigation()
  const p=Object.fromEntries(url.searchParams)
  const filters={q:clean(p.q),day:p.day==='all'?'all':/^\d{4}-\d\d-\d\d$/.test(clean(p.day))?clean(p.day):'',
    category:Object.hasOwn(types,clean(p.category))?clean(p.category):''}
  const page=Math.min(99999,Math.max(1,parseInt(clean(p.page),10)||1))
  const params={...filters,page}
  if(p.id!==undefined&&(typeof p.id!=='string'||!/^[a-f0-9]{64}$/.test(p.id)))notFound()
  const data=readQuery('columnWeb.deep',[{...params,id:p.id}])
  if(!data)return <Frame kind="deep"><h1>深读原文库</h1><p>未找到对应的完整深读记录，请检查本机总库。</p><a href="/deep">返回深读原文库</a></Frame>
  if(p.id)return <Frame kind="deep"><Article r={data} back={link(params)}/></Frame>
  filters.day=params.day=data.day
  const date=data.day==='all'?'全部日期':data.day.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, '$1 年 $2 月 $3 日')
  return <Frame kind="deep"><div className="deepLayout">
    <Calendar days={data.days} filters={filters}/>
    <div className="deepShelf">
    <h1>深读原文库</h1>
    <p className="muted">按系统深读日期排列，仅收录完整抽取的材料。原文可能是节选，阅读进度保存在当前项目。</p>
    <Resume/>
    <form className="deepForm" key={url.search} onSubmit={e=>{e.preventDefault();nav.push(link(Object.fromEntries(new FormData(e.currentTarget))))}}>
      <input type="search" name="q" aria-label="搜索阅读库" placeholder="搜标题、导读或来源" maxLength={120} defaultValue={filters.q}/>
      <select name="category" aria-label="材料类型" defaultValue={filters.category}><option value="">全部类型</option>
        {Object.entries(types).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select>
      <input type="hidden" name="day" value={filters.day}/>
      <button className="solid">筛选</button><a href="/deep">重置</a>
    </form>
    <h2 className="deepDate" id="reading-list">{date} <small>共 {number(data.count)} 篇</small></h2>
    {!data.count&&<p className="empty">没有匹配的材料，试试换个关键词或日期。</p>}
    {data.rows.map(r=><article className="deepRow" key={r.id}>
      <Meta r={r}/><h2><a href={link({...params,id:r.id})}>{item(r).title}</a></h2>
      <Preview r={r}/><div className="deepLinks">
        <a href={link({...params,id:r.id})}>读原文 →</a><ReadMark row={item(r)}/><Save item={item(r)} full/>
      </div></article>)}
    <nav className="pager" aria-label="阅读库分页">
      {data.page>1&&<a href={link({...filters,page:data.page-1})}>← 上一页</a>}
      {data.page} / {data.pages}
      {data.page<data.pages&&<a href={link({...filters,page:data.page+1})}>下一页 →</a>}
    </nav>
  </div></div></Frame>
}
