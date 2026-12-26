import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import { keepOverflowCells } from '../../ui/model/ReportCards'
import { readQuery } from '../../ui/runtime/client-query'
import { LibraryLinks } from '../../ui/links/LibraryLinks'
import { DecisionControls } from '../research/decision-controls'
import type { Attributes } from '../../ui/client/types'

const contextKeys = ['view','tab','page','q','group','state','sort','week','bucket','side','origin','kind','entityType']
export function Dossier({entityId,url}:{entityId:string;url:URL}) {
  const context = new URLSearchParams()
  for (const k of contextKeys) if (url.searchParams.get(k)) context.set(k,url.searchParams.get(k)!)
  if (!context.has('tab') && !context.has('view')) context.set('tab','entities')
  const back = '/attention?'+context.toString()+'#'+entityId
  const request:Record<string,string> = {id:entityId}
  for (const k of ['section','part','source','original']) if (url.searchParams.has(k)) request[k]=url.searchParams.get(k)!
  const {entity:e} = readQuery<Attributes>('columnSocial.attention.entity',[request])
  const base = '/attention/entity/'+encodeURIComponent(entityId)
  const link = (section?:string,part?:number,source?:string,original?:boolean) => {
    const params = new URLSearchParams(context)
    if (section && section!=='all') params.set('section',section)
    if (part && part>1) params.set('part',String(part))
    if (source) params.set('source',source)
    if (original) params.set('original','1')
    return base+'?'+params.toString()
  }
  if (!e) return <section className="ag-social-attention"><div className="ag-social-attention__empty" role="alert">
    <h1>档案或所选材料不可用</h1>
    <p>所选内容不存在、已变化，或未通过当前档案的来源核对。</p>
    {Object.keys(request).length>1 && <a href={link()}>返回档案</a>} <a href={back}>返回关注列表</a>
  </div></section>
  const section = request.section || 'all'
  const part = Number(request.part || 1)
  const source = e.source
  function prose(body:string, key:string) {
    return <div className="ag-social-attention__markdown">
      <Markdown remarkPlugins={[gfm,keepOverflowCells]} skipHtml components={{
        a:({href='',children})=>{
          if (!source && /^#source-[a-f0-9]{24}$/.test(href))
            return <a href={link(section,part,href.slice(8))}>{children} ↗</a>
          if (!source && Object.prototype.hasOwnProperty.call(e.documents,href)) return <a href={link(e.documents[href])}>{children}</a>
          if (!source && href.startsWith('references/')) {
            const ref = e.references.find((r:Attributes)=>'references/'+r.label+'.md'===href)
            if (ref) return <a href={link(ref.key)}>{children}</a>
          }
          if (Object.prototype.hasOwnProperty.call(e.links,href)) return <a href={e.links[href]} rel="noreferrer">{children} ↗</a>
          if (/^#user-content-fn(?:ref)?-[\w-]+$/.test(href)) return <a href={href}>{children}</a>
          return <>{children}</>
        },
        img:({src,alt})=>typeof src==='string' && Object.prototype.hasOwnProperty.call(e.images,src)
          ? <img src={e.images[src]} alt={alt||e.title}/> : <em>{alt}</em>,
        h1:({children})=><h3>{children}</h3>,
        table:({children})=><div className="ag-social-attention__table-wrap"><table>{children}</table></div>,
      }} key={key}>{body}</Markdown>
    </div>
  }
  return <article className="ag-social-attention">
    <nav className="ag-social-attention__breadcrumb" aria-label="档案返回">
      <a href={back}>← 返回{context.get('tab')==='entities' || context.get('view')==='directory' ? '实体库':'关注列表'}</a>
      {source && <a href={link(section,part)+'#record-'+source.key}>返回{e.title}的档案</a>}
    </nav>
    <header className="ag-social-attention__entity-header">
      <div className="ag-social-attention__entity-header-top">
        <div>
          <small>{e.categoryLabel}档案 · {e.sourceCount} {e.externalOnly?"条档案外链":"份登记来源"} · {e.tracked?'来源已在跟踪':'来源未跟踪'}</small>
          <h1 className="ag-social-attention__title">{e.title}</h1>
          {e.judgment && <p><a href={e.judgment}>查看关联判断</a> {e.reason}</p>}
          {!!e.aliases.length && <p>别名　{e.aliases.join(' · ')}</p>}
        </div>
        <DecisionControls kind="follow" id={e.decisionId} title={e.title} href={base}/>
      </div>
      <LibraryLinks target={{space:'entity',id:e.decisionId,title:e.title}}/>
    </header>
    <nav className="ag-social-attention__section-tabs" aria-label="档案分区">
      {[{key:'all',label:'全部内容'},...e.sections,...e.references].map(item=>
        <a key={item.key} href={link(item.key)} className={'ag-social-attention__tab'+(section===item.key?' ag-social-attention__tab--active':'')}
          aria-current={section===item.key?'page':undefined}>{item.label}</a>)}
    </nav>
    {source ? <section className="ag-social-attention__doc-panel">
      <div className="ag-social-attention__doc-panel-body">
        <small>{source.date} · {source.original?'采集原文':'来源页'}</small>
        <h2>{source.title}</h2>
        {source.role && <p>{source.role}</p>}
        <nav className="ag-social-attention__breadcrumb">
          {source.hasOriginal && <a href={link(section,part,source.key,!source.original)}>{source.original?'查看来源页':'查看采集原文'}</a>}
          {source.url && <a href={source.url} rel="noreferrer">外部来源 ↗</a>}
        </nav>
        {source.original ? <pre className="original">{source.body}</pre> : prose(source.body,source.key)}
      </div>
    </section> : <div className="ag-social-attention__doc-stack">
      {e.panels.map((panel:Attributes)=><section key={panel.key} className="ag-social-attention__doc-panel" aria-label={panel.label}>
        <div className="ag-social-attention__doc-panel-head"><h2 className="ag-social-attention__doc-panel-title">{panel.label}</h2></div>
        <div className="ag-social-attention__doc-panel-body">
          {panel.body && prose(panel.body,panel.key)}
          {panel.entries.map((row:Attributes)=><article key={row.key} id={'record-'+row.key} className="social-entity-source">
            <time>{row.date}</time>
            {row.external ? <a href={row.external} rel="noreferrer">{row.title} ↗</a> : row.available ? <a href={link(section,part,row.key)}>{row.title} ↗</a> : <span>{row.title} · 暂缺本地来源</span>}
            {row.role && <p>{row.role}</p>}
          </article>)}
          {panel.count>1 && <nav className="ag-social-attention__breadcrumb" aria-label={panel.label+'分页'}>
            {panel.page>1 && <a href={link(panel.key,panel.page-1)}>上一页</a>}
            第 {panel.page} / {panel.count} 页
            {panel.page<panel.count && <a href={link(panel.key,panel.page+1)}>下一页</a>}
          </nav>}
        </div>
      </section>)}
    </div>}
  </article>
}
