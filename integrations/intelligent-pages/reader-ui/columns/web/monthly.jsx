// Adapted from newAgentOS analyst/reader for the native reader.
import {Section as Frame} from '../../ui/components/Section'
import {readQuery} from '../../ui/runtime/client-query'
import {useReaderNavigation} from '../../ui/runtime/client-router'
import {href,number} from '../../shared/catalog.js'
function notFound(){throw Error('当前资料已不可用，请返回栏目首页。')}
import {ArrowRight, ArrowUpRight, ChevronRight} from 'lucide-react'
import './monthly.css'
function Subnav(){return <nav className="localNav"><a href="/library/trend">趋势</a><a aria-current="page" href="/monthly">月度分析</a><a href="/library/review">趋势追踪</a><a href="/library/digest">每日联读</a></nav>}
const monthURL=key=>'/monthly?month='+key
const checkURL=id=>'/monthly?check='+id
const checkIndex='/monthly?view=checks'
const sourceURL=id=>'/monthly/source/'+id
const monthName=key=>Number(key.slice(-2))+' 月'
const date=key=>key.replace(/^(\d{4})-(\d\d)-(\d\d)$/,(_,y,m,d)=>y+' 年 '+Number(m)+' 月 '+Number(d)+' 日')
const count=(rows,field)=>rows.reduce((n,m)=>n+m.coverage[field],0)
const current=ok=>ok?'page':undefined

function Reading({text,data}) {
  return text.split(/\n+/).filter(Boolean).map((p,i)=><p key={i}>{p.split(/\[(\d{2}\.\d{4}|\d{2}[AB]-\d{2})\]/g).map((v,k)=>{
    if(k%2===0)return v
    const row=data.registry[v]
    return row?<a className="monthly-cite" href={sourceURL(v)} key={k} title={row.title}
      aria-label={'查看原件 '+v+' '+row.title}>{v}</a>:'['+v+']'
  })}</p>)
}

function Periods({data,month,checking}){
  const first=data.months[0]
  return <div className="monthly-mast">
    <div className="monthly-sectionName"><a href="/monthly">月度分析</a><span>{first.month.slice(0,4)}</span></div>
    <nav className="monthly-periods" aria-label="按月阅读">
      <a aria-current={current(!checking&&!month)} href="/monthly">总览</a>
      {data.months.map(m=><a key={m.month} href={monthURL(m.month)} aria-current={current(month===m.month)}>
        {monthName(m.month)}{m.month_kind==='partial'&&<span title="月内观察"> *</span>}</a>)}
      <a aria-current={current(checking)} href={checkIndex}>未决复核 <b>{data.checks.size}</b></a>
    </nav>
  </div>
}

function Metrics({items}){
  return <dl className="monthly-metrics">{items.map(([key,n])=>
    <div key={key}><dt>{key}</dt><dd>{number(n)}</dd></div>)}</dl>
}

function Coverage({data}){
  const {sample,report,open}=data.counts
  return <section className="monthly-method">
    <h3>原文覆盖到哪一步？</h3>
    <p>初稿从 {number(sample.n)} 条标题和摘要选材。终稿引用 {report.n} 条，其中 {report.body} 条按网址匹配到本机正文文件。</p>
    <p>未决问题原引 {open.n} 条。总库可查 {open.lib} 条，其中 {open.lib_list_only} 条只指向清单，{open.body} 条有正文文件。另有 {open.wiki} 条能在来源页回查，与正文有重叠。</p>
    <p>正文文件也可能只含付费提示或短摘。复核另外查找同一事件的原文，按实际可见段落判断。</p>
  </section>
}

function Overview({data}){
  const {months,overview,asOf,checks}=data
  const max=Math.max(...months.map(m=>m.coverage.fixed))
  const total=months.reduce((n,m)=>n+m.prior_checks.length,0)
  return <>
    <div className="monthly-cols">
      <article className="monthly-story">
        <div className="monthly-kicker">跨月观察　/　截至 {date(asOf)}</div>
        <h1>{overview.title}</h1>
        <p className="monthly-lead">{overview.lead}</p>
        <div className="monthly-jump"><a href="#months">逐月阅读 ↓</a><a href={checkIndex}>查看 {checks.size} 项原文复核 <ArrowRight size={15}/></a></div>
        {overview.insights.map((x,i)=><section key={x.check} className="monthly-essay">
          <h2><span>0{i+1}</span>{x.title}</h2>
          <Reading text={x.body} data={data}/>
          <a className="monthly-inline" href={checkURL(x.check)}>{x.link} <ArrowUpRight size={15}/></a>
        </section>)}
      </article>
      <aside className="monthly-aside">
        <section><h3>信息增量</h3>
          <Metrics items={[['有效清单行',count(months,'rows')],['历史首见链接',count(months,'new')],['同月发布的首见链接',count(months,'same_month')],['其中来自固定频道',count(months,'fixed')]]}/>
          <p>{overview.method}</p>
        </section>
        <section><h3>哪些判断变了？</h3>
          <p>原来做了 {total} 次跨月核验，{checks.size} 项当时未能判定。复核时保留原截止日，另列后来拿到的证据。</p>
          <a className="monthly-feature" href={checkURL('03B')}>算力与裁员，迟到两天的解释 <ArrowRight size={16}/></a>
          <a className="monthly-feature" href={checkURL('10B')}>微软月报里的旧功能 <ArrowRight size={16}/></a>
        </section>
        <Coverage data={data}/>
      </aside>
    </div>
    <section id="months" className="monthly-index">
      <h2>逐月阅读</h2><p>{overview.warning}</p>
      <div className="monthly-headRow"><span>月份</span><span>本月问题</span><span>有清单的天数</span><span>固定频道同期首见</span><span/></div>
      {months.map(m=><a key={m.month} href={monthURL(m.month)} className="monthly-monthRow">
        <strong>{monthName(m.month)}</strong><span>{m.title}</span>
        <span className="monthly-days">{m.coverage.days} 天{m.month_kind==='gap'?' · 缺日较多':m.month_kind==='partial'?' · 月内观察':''}</span>
        <span className="monthly-bar"><i style={{width:100*m.coverage.fixed/max+'%'}}/><b>{number(m.coverage.fixed)}</b></span>
        <ChevronRight size={16}/></a>)}
    </section>
  </>
}

function Report({data,m}){
  const {months,checks,registry}=data,i=months.indexOf(m),c=m.coverage
  return <div className="monthly-cols">
    <article className="monthly-story">
      <div className="monthly-kicker">{m.month.replace('-',' 年 ')} 月　/　{m.status}{m.month_kind!=='partial'&&<>　·　清单至 {Number(m.through.slice(-2))} 日</>}</div>
      <h1>{m.title}</h1>
      <div className="monthly-lead"><Reading text={m.lead} data={data}/></div>
      <section className="monthly-mobileNote"><p>{m.coverage_note}</p></section>
      {m.findings.map(f=><section key={f.title} className="monthly-essay">
        <h2>{f.title}</h2><Reading text={f.body} data={data}/>
      </section>)}
      {m.prior_checks.length>0&&<section className="monthly-essay" id="prior"><h2>上月的问题有答案了吗？</h2>
        {m.prior_checks.map(r=>{
          const x=checks.get(r.previous),q=data.questions.get(r.previous)
          return <div key={r.previous} className="monthly-question" id={'review-'+r.previous}>
            <div className="monthly-tagline">{r.previous}　当期 · {r.status}</div>
            {x?<><h3><a href={checkURL(x.id)}>{x.title}</a></h3>
              <div className="monthly-note"><b>截至 {date(data.asOf)}的复核 · {x.revision}</b><p>{x.known}</p>
                <a className="monthly-inline" href={checkURL(x.id)}>看原文、判断依据与缺口 <ArrowRight size={15}/></a></div>
              <details className="monthly-fold"><summary>查看当时的判断</summary><Reading text={r.review} data={data}/></details></>
              :<><Reading text={q.condition} data={data}/><Reading text={r.review} data={data}/></>}
          </div>
        })}</section>}
      <section className="monthly-essay" id="next"><h2>下月怎么验证</h2>
        {m.tests.map(q=>{
          const next=data.byMonth.get(q.target),x=checks.get(q.id)
          return <div key={q.id} className="monthly-question"><div className="monthly-tagline">{q.id}　核验期 · {q.target}</div>
            <Reading text={q.condition} data={data}/>
            {next&&<a className="monthly-inline" href={x?checkURL(x.id):monthURL(next.month)+'#review-'+q.id}>
              查看{monthName(next.month)}核验{x?'与原文复核':''} <ArrowRight size={15}/></a>}
          </div>
        })}</section>
      <nav aria-label="相邻月报" className="monthly-turn">
        <a href={i?monthURL(months[i-1].month):'/monthly'}>← {i?monthName(months[i-1].month):'总览'}</a>
        <a href="#sources">本月出处 ↓</a>
        <a href={months[i+1]?monthURL(months[i+1].month):checkIndex}>{months[i+1]?monthName(months[i+1].month):'未决复核'} →</a>
      </nav>
      <section id="sources" className="monthly-sources"><h2>本月出处 <sup>{m.evidence.length}</sup></h2>
        <p>月报初稿依据当时清单的标题与摘要。可回查本机存档，有正文的条目另标。</p>
        {m.evidence.map(f=><a className="monthly-entry" key={f.ref} id={'ref-'+f.ref} href={sourceURL(f.ref)}>
          <span>{f.ref}　{f.channel}　·　{registry[f.ref].copies.length?'清单及正文文件':'清单'}</span>{f.title}</a>)}
      </section>
    </article>
    <aside className="monthly-aside">
      <section><h3>{monthName(m.month)}的材料</h3>
        <Metrics items={[['有清单的天数',c.days],['有效清单行',c.rows],['历史首见链接',c.new],['同月发布的首见链接',c.same_month],['其中来自固定频道',c.fixed]]}/>
        <p className="monthly-desktopNote">{m.coverage_note}</p>
        {!!c.missing.length&&<p>本月缺少清单的日期为 {c.missing.join('、')} 日。</p>}
      </section>
      <section><h3>阅读索引</h3>
        {!!m.prior_checks.length&&<a className="monthly-feature" href="#prior">上月问题回看 <span>↓</span></a>}
        <a className="monthly-feature" href="#next">下月怎么验证 <span>↓</span></a>
        <a className="monthly-feature" href="#sources">{m.evidence.length} 条原始引用 <span>↓</span></a>
        <p>以上统计采用清单口径。原文复核另查库存正文和来源页，后续材料另标时间。</p>
      </section>
    </aside>
  </div>
}


function CheckList({data,filter}){
  const checks=[...data.checks.values()],groups=[...new Set(checks.map(x=>x.revision))]
  const shown=filter?checks.filter(x=>x.revision===filter):checks
  if(!shown.length)notFound()
  return <div className="monthly-cols">
    <article className="monthly-story">
      <div className="monthly-kicker">跨月核验　/　截至 {date(data.asOf)}</div>
      <h1>当时没能判断的 {checks.length} 个问题</h1>
      <p className="monthly-lead">当期记录保持不变。展开每个问题，可以看见新找到的原文、没有达到的条件，以及什么证据会改变判断。</p>
      <nav className="monthly-filters" aria-label="按复核结果筛选">
        <a href={checkIndex} aria-current={current(!filter)}>全部 {checks.length}</a>
        {groups.map(g=><a key={g} href={checkIndex+'&result='+encodeURIComponent(g)} aria-current={current(filter===g)}>
          {g} {checks.filter(x=>x.revision===g).length}</a>)}
      </nav>
      {shown.map(c=><a key={c.id} id={'item-'+c.id} href={checkURL(c.id)} className="monthly-reviewRow">
        <div><div className="monthly-tagline">{c.id}　{monthName(c.target)}核验　·　{c.revision}</div>
          <h3>{c.title}</h3><p>{c.stage}。{c.reason}。</p></div>
        <ChevronRight size={19}/></a>)}
    </article>
    <aside className="monthly-aside"><Coverage data={data}/>
      <section><h3>怎么读这些结果</h3>
        <p>“局部支持”只涉及其中一个条件。“基线纠正”指回查发现相同能力早已出现。“证据不足”不等于事情没有发生。</p>
        <p>复核用当前总库定位，再回到本机原件。来源页的回填时间可能晚于事件。同一报道和它的来源页只计一组材料。</p>
      </section></aside>
  </div>
}
const times=[['baseline','此前基线'],['in_window','窗口内可查'],['supplement','截止后补证']]
function Check({data,c}){
  const all=[...data.checks.values()],i=all.indexOf(c),m=data.byMonth.get(c.target)
  const before=m.prior_checks.find(x=>x.previous===c.id)
  return <div className="monthly-cols">
    <article className="monthly-story">
      <a className="monthly-back" href={checkIndex+'#item-'+c.id}>← 全部复核</a>
      <div className="monthly-kicker">{c.id}　/　{monthName(c.target)}核验　·　{c.revision}</div>
      <h1>{c.title}</h1>
      <p className="monthly-lead">{c.known}</p>
      <div className="monthly-note"><b>当时为什么没判定</b><p>{c.gap}</p></div>
      <details className="monthly-fold"><summary>原始问题和当期判断</summary>
        <p>{c.original}</p><b>{c.through}　·　{c.at_cutoff}</b><Reading text={before.review} data={data}/>
      </details>
      <section className="monthly-essay">
        <h2>原文支持到哪一步？</h2>
        {times.map(([key,label])=>{
          const rows=c.facts.filter(x=>x.timing===key)
          return rows.length?<div className="monthly-evidence" key={key}>
            <h3>{label}</h3>
            {rows.map(x=><div className="monthly-fact" key={x.id} id={'fact-'+x.id}>
              <div className="monthly-tagline">{x.available_on} 收录　·　{x.actor}　·　{x.role}</div>
              <p>{x.observation}</p>
              <a className="monthly-inline" href={sourceURL(x.id)}>{x.source_type==='清单'?'查看清单原项':'核对'+x.source_type+'第 '+x.lines+' 行'} <ArrowUpRight size={15}/></a>
            </div>)}</div>:null
        })}
      </section>
      <section className="monthly-essay"><h2>下一次怎么判断</h2>
        <p>{c.check}</p><p>{c.against}</p>
        <div className="monthly-note"><b>记录方式的改动</b><p>{c.schema_change}</p></div>
      </section>
      <nav className="monthly-turn" aria-label="相邻核验">
        <a href={i?checkURL(all[i-1].id):checkIndex}>← {i?'上一项':'全部复核'}</a>
        <a href={all[i+1]?checkURL(all[i+1].id):checkIndex}>{all[i+1]?'下一项':'全部复核'} →</a>
      </nav>
    </article>
    <aside className="monthly-aside">
      <section><h3>核验条件</h3>
        <dl className="monthly-details">
          <dt>原截止日</dt><dd>{date(c.through)}</dd>
          <dt>当期结果</dt><dd>{c.at_cutoff} · {c.reason}</dd>
          <dt>主要条件</dt><dd>{c.unit} ≥ {c.threshold}</dd>
          <dt>按该条件可计入</dt><dd>{c.qualified.join('、')||'当期未核到合格对象'}</dd>
        </dl>
        <p>这里只统计当期核到的对象。并列条件和后续补证另看原文。</p>
      </section>
      <section><h3>回到月报</h3>
        <a className="monthly-feature" href={monthURL(data.months.find(x=>x.tests.some(q=>q.id===c.id)).month)+'#next'}>{Number(c.id.slice(0,2))} 月提出的问题 <ArrowRight size={15}/></a>
        <a className="monthly-feature" href={monthURL(c.target)+'#review-'+c.id}>{monthName(c.target)}的核验 <ArrowRight size={15}/></a>
      </section>
    </aside>
  </div>
}

export default function Monthly({url}){
  const searchParams=Object.fromEntries(url.searchParams)
  const id=url.pathname.split('/')[3]
  if(id)return <Source id={id} copy={searchParams.copy}/>
  const {month,view,check,result}=searchParams
  const data=readQuery('columnWeb.monthly')
  if(!data)return <Frame kind="monthly" compact><Subnav kind="monthly"/>
    <div className="empty"><h1>月度分析</h1><p>本机尚无完整的审阅稿，或月报与引用版本不一致。</p>
      <a href="/library/report">查看日报与周刊</a></div></Frame>
  if([month,view,check,result].some(v=>v!==undefined&&(typeof v!=='string'||!v))||
    [month,view,check].filter(Boolean).length>1||view&&view!=='checks'||result&&!view||
    month&&!data.byMonth.has(month)||check&&!data.checks.has(check))notFound()
  return <Frame kind="monthly" compact>
    <Subnav kind="monthly"/>
    <Periods data={data} month={month} checking={!!(view||check)}/>
    {month?<Report data={data} m={data.byMonth.get(month)}/>:
      check?<Check data={data} c={data.checks.get(check)}/>:
      view?<CheckList data={data} filter={result}/>:<Overview data={data}/>}
  </Frame>
}


function Source({id,copy}){
  const result=readQuery('columnWeb.monthlySource',[id,copy??null])
  if(!result)notFound()
  const {src,fact,ref,parent,address}=result
  const {row,chosen,item,marks,lines}=src
  const date=fact?.available_on||chosen.day
  const base='/monthly/source/'+id
  const kind=fact?.source_type||(item?'采集清单':'正文文件')
  return <Frame kind="monthly" compact>
    <Subnav kind="monthly"/>
    <article className="monthly-origin">
      <nav className="monthly-return"><a href={parent}>← 回到{fact?'这项复核':'月报出处'}</a>
        <a href="/monthly">月度分析</a></nav>
      <div className="monthly-kicker">{id}　/　{kind}　·　已核对存档版本</div>
      <h1>{row.title}</h1>
      {fact&&<div className="monthly-note"><b>{fact.actor} · {fact.action}</b><p>{fact.observation}</p>
        <p className="monthly-muted">同源分组　{fact.family}</p></div>}
      <dl className="monthly-sourceMeta">
        {fact?.event_on&&<><dt>事件日期</dt><dd>{fact.event_on}（按事件当地记录）</dd></>}
        {fact&&<><dt>报道日期</dt><dd>{fact.published_on||'未核定'}</dd></>}
        {date&&<><dt>本机可得</dt><dd>{date} · {fact?.date_basis||chosen.method}</dd></>}
        {item&&ref&&<><dt>发布记录</dt><dd>{ref.published||'未标日期'}</dd>
          <dt>采集记录</dt><dd>{ref.fetched_at}</dd></>}
        {address&&<><dt>外部网址</dt><dd><a className="monthly-inline" target="_blank" rel="noreferrer noopener" href={address}>
          {new URL(address).hostname} <ArrowUpRight size={15}/></a></dd></>}
      </dl>
      {row.copies.length>0&&<nav aria-label="原件版本" className="monthly-filters">
        <a href={base} aria-current={!copy?'page':undefined}>原始清单</a>
        {row.copies.map((v,i)=><a key={v.path} href={base+'?copy='+(i+1)}
          aria-current={Number(copy)===i+1?'page':undefined}>正文文件 · {v.day}{row.copies.length>1?' #'+(i+1):''}</a>)}
      </nav>}
      {item?<section className="monthly-originalList">
        <h2>原清单的标题和摘要</h2>
        <p className="monthly-muted">仅展示被引用的这一条，正文文件可能晚于月报截止日。</p>
        <div className="monthly-rawText">{item.title}{'\n\n'}{item.summary||'未留存摘要。'}</div>
      </section>:marks.size?<section>
        <h2>核对段落</h2>
        <p className="monthly-muted">左侧为存档行号。下方可展开前后文。</p>
        <div className="monthly-quoted">{[...marks].map(n=>lines[n-1].trim()&&<div key={n} id={'line-'+n}>
          <span>{n}</span><p>{lines[n-1]}</p></div>)}</div>
        <details className="monthly-fold"><summary>展开本机原件 · {lines.length} 行</summary>
          <pre className="monthly-rawText">{lines.join('\n')}</pre>
        </details>
      </section>:<section><h2>本机正文文件</h2>
        <p className="monthly-muted">按存档原样显示，可能包含网页导航、付费提示或不完整段落。</p>
        <pre className="monthly-rawText">{lines.join('\n')}</pre></section>}
      <div className="monthly-pin">本机原件　{chosen.path}{item?' · items['+chosen.index+']':''}
        {!copy&&<div>原件行号　{row.lines}</div>}<div>SHA-256　{chosen.sha256}</div></div>
      <a className="monthly-inline" href={parent}>← 回到{fact?'这项复核':'月报出处'}</a>
    </article>
  </Frame>
}

