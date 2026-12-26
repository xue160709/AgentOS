import { useState, type ReactNode } from 'react'
import { Search } from 'lucide-react'
import { href, labels, route } from '../../shared/catalog.js'
import type { Attributes, BrowsePage } from '../../ui/client/types'
import { Section } from '../../ui/components/Section'
import { Save } from '../../ui/components/DeskTools'
import { readQuery } from '../../ui/runtime/client-query'
import { useReaderNavigation } from '../../ui/runtime/client-router'
import { useReaderHost } from '../../host'
import { LocalForm } from '../../../writing-ui/writing/ui/Controls'
import './discovery-library.css'

const sections = ['interview','voice','opinion','check']
export const discoveryKind = (path: string) => sections.find(k => path === '/library/' + k || path === '/library/' + k + '/')
const hints: Record<string,string> = {
  interview:'时间标记指向转写段落的开头。引用前请核对发言人并回听原声。',
  voice:'仅统计明确表态的发言人。未收录反对意见的议题仍可能存在分歧。',
  opinion:'按人物和收录日期查找观点，打开条目核对原话与来源。',
  check:'回看当时查新的范围、依据和判断。',
}
export function DiscoveryNav({active,children}: {active:string;children:ReactNode}) {
  const nav = useReaderNavigation()
  const {sourceSelector} = useReaderHost()
  const q = new URLSearchParams(nav.search).get('q') || ''
  return <>
    <nav className="localNav social-discovery-nav" aria-label="发现相关栏目">
      {nav.hasOrigin && <button type="button" data-reader-back onClick={()=>nav.goBack()}>← {nav.returnLabel || '返回'}</button>}
      <a href="/novelty" aria-current={active==='novelty' ? 'page':undefined}>新发现</a>
      {sections.map(k=><a key={k} href={href('/library/'+k,{q})} aria-current={active===k?'page':undefined}>{labels[k]}</a>)}
      <a href="/discovery" aria-current={active==='discovery'?'page':undefined}>问题回查</a>
      <a href="/research?view=map" className="r-nav-jump">跨栏目联读 ↗</a>
      {sourceSelector}
    </nav>
    {children}
  </>
}

export default function DiscoveryLibrary({kind,url}: {kind:string;url:URL}) {
  const nav = useReaderNavigation()
  const data = readQuery<BrowsePage>('columnSocial.library',[kind,Object.fromEntries(url.searchParams)])
  const [term, change] = useState(data.q)
  const base = '/library/' + kind
  const link = (opts: Attributes) => href(base, {q:data.q,day:data.day,group:data.group,facet:data.opposed?'opposed':'',...opts})
  const search = (opts: Attributes) => nav.push(link({q:term.trim(),...opts}))
  return <Section kind={kind} compact>
    <div className="social-discovery-list">
      <header><h1>{labels[kind]} <sup>{data.count.toLocaleString('zh-CN')}</sup></h1>
        <p>{hints[kind]}</p></header>
      <LocalForm role="search" aria-label={'筛选'+labels[kind]} onSubmit={()=>search({})}>
        <label><Search size={15}/><input type="search" placeholder={'搜索'+labels[kind]} aria-label="搜索关键词"
          value={term} maxLength={100} onChange={e=>change(e.target.value)} /></label>
        {data.groups.length > 0 && <select value={data.group} aria-label="分组" onChange={e=>search({group:e.target.value})}>
          <option value="">全部分组</option>
          {data.groups.filter(g=>g.grp).map(g=><option key={g.grp} value={g.grp}>{g.grp} · {g.n}</option>)}
          {data.group && !data.groups.some(g=>g.grp===data.group) && <option>{data.group}</option>}
        </select>}
        <input type="date" value={data.day} aria-label="收录日期" onChange={e=>search({day:e.target.value})}/>
        {kind==='voice' && <button type="button" aria-pressed={data.opposed}
          onClick={()=>search({facet:data.opposed?'':'opposed'})}>有明确反对</button>}
        <button type="submit">查找</button>
        {(data.q || data.day || data.group || data.opposed) && <a href={base}>清除筛选</a>}
      </LocalForm>
      {!data.available ? <p role="status">未找到可读取的阅读站索引，请核对所选资料目录。</p>
        : data.invalidDate ? <p role="alert">收录日期无效，请重新选择。</p>
        : !data.count ? <p role="status">当前筛选没有匹配的{labels[kind]}。</p> : null}
      {data.rows.map(row=><article key={row.id} id={'record-'+row.id}>
        <a href={route(row.id)} data-mm-label={row.title}>
          <small>{[row.grp,row.day].filter(Boolean).join(' · ')}</small>
          <h2>{row.title || row.grp}</h2>
          {row.lead && row.lead!==row.title && <p>{row.lead}</p>}
          {kind==='voice' && Number.isSafeInteger(row.agree) && Number.isSafeInteger(row.oppose) &&
            <small>支持 {row.agree} · 反对 {row.oppose}{Number.isSafeInteger(row.neutral) ? ' · 其他 '+row.neutral : ''}</small>}
        </a>
        <Save item={row}/>
      </article>)}
      {data.pages>1 && <nav aria-label="翻页">
        {data.page>1 && <a href={link({page:data.page-1})}>上一页</a>}
        <span>第 {data.page} / {data.pages} 页</span>
        {data.page<data.pages && <a href={link({page:data.page+1})}>下一页</a>}
      </nav>}
    </div>
  </Section>
}
