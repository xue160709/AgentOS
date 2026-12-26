import { Suspense, useState } from 'react'
import { route } from '../../shared/catalog.js'
import type { ViewProps } from '../client/types'
import { Section } from '../components/Section'
import { readQuery } from '../runtime/client-query'
import { useReaderNavigation } from '../runtime/client-router'

type Entry = { key: string; title: string; date: string; binding: 'judgment' | 'reader'; judgment: string; version: number | null }
type Source = Entry & {
  status: 'verified' | 'drifted' | 'missing'
  path: string
  expected: string
  sha256: string
  reason?: string
  content?: string
  quote?: string
  quoteOutside?: boolean
  truncated?: boolean
}

const validId = (id: string) => /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(id) && !id.includes('..')

type SourcesState = { open: boolean; page: number; query: string; group: string }
function SourceRows({ id, rows, open, start }: { id: string; rows: Entry[]; open: boolean; start: number }) {
  const previews = open && rows.length
    ? readQuery<Pick<Source,'key' | 'title' | 'status'>[]>('columnStatus.previews',[id,rows.map(x => x.key)]) : []
  return <>{rows.map((entry,i) => {
    const preview = previews.find(p => p.key === entry.key)
    const status = !preview ? '' : preview.status === 'verified' ? '已核对' : preview.status === 'drifted' ? '版本已变化' : '暂不可读'
    const title = preview?.title || entry.title
    return <a key={entry.key} className="row" data-mm-label={'核对原件 ' + (start + i + 1) + ' · ' + title}
      href={route(id) + '/source?k=' + entry.key}>
      <div className="meta">{[entry.date, entry.binding === 'judgment'
        ? '关联判断 · ' + entry.judgment + ' · 第 ' + entry.version + ' 版' : '阅读记录登记', status].filter(Boolean).join(' · ')}</div>
      <span className="filePath">{title} ↗</span>
    </a>
  })}</>
}

export function BoundSourceLinks({ id }: { id: string }) {
  const nav = useReaderNavigation()
  const rows = readQuery<Entry[]>('columnStatus.sources', [id])
  const key = 'review.sources.' + id
  const [view, update] = useState<SourcesState>(() => {
    const previous = nav.selection?.get(key)
    return previous ? JSON.parse(previous) : {open:nav.hash === '#review',page:1,query:'',group:''}
  })
  function change(patch: Partial<SourcesState>) {
    const next = { ...view, ...patch }
    nav.selection?.set(key,JSON.stringify(next))
    update(next)
  }
  if (!rows.length) return null
  const q = view.query.trim().toLowerCase()
  const filtered = rows.filter(x => (!view.group || x.binding === view.group) &&
    (!q || [x.date,x.title,x.judgment].join(' ').toLowerCase().includes(q)))
  const pages = Math.max(1,Math.ceil(filtered.length / 10))
  const page = Math.min(pages,view.page)
  const start = (page-1)*10
  return <details className="relatedGroup" open={view.open} onToggle={event => {
    if (event.currentTarget.open !== view.open) change({open:event.currentTarget.open})
  }}>
    <summary data-mm-label="核对本地原件">核对本地原件 · {rows.length}</summary>
    <p className="tip">逐份核对完整文件摘要。判断引用还会核对原文中的引文。</p>
    {rows.length > 10 && <div className="reference-tools">
      <input type="search" aria-label="筛选原件文件名、日期或判断编号" placeholder="文件名、日期或判断编号"
        value={view.query} onChange={event => change({query:event.target.value,page:1})}/>
      <select aria-label="原件关联类型" value={view.group} onChange={event => change({group:event.target.value,page:1})}>
        <option value="">所有原件</option>
        <option value="reader">阅读记录登记</option>
        <option value="judgment">关联判断</option>
      </select>
      <span>{filtered.length} 份</span>
    </div>}
    {!filtered.length && <p className="muted">没有符合条件的原件。</p>}
    <Suspense fallback={<p role="status" className="tip">正在核对本页原件…</p>}>
      <SourceRows id={id} rows={filtered.slice(start,start+10)} open={view.open} start={start}/>
    </Suspense>
    {pages>1 && <div className="reference-tools">
      <button type="button" disabled={page<=1} onClick={() => change({page:page-1})}>上一页</button>
      <span>{page} / {pages}</span>
      <button type="button" disabled={page>=pages} onClick={() => change({page:page+1})}>下一页</button>
    </div>}
  </details>
}

export function MissingOriginal({ id, review = false }: { id: string; review?: boolean }) {
  const nav = useReaderNavigation()
  const fallback = validId(id) ? route(id) + (review ? '#review' : '#sources') : '/library/report'
  const label = review ? '回到原题' : '回到关联材料'
  return <Section kind="archive">
    <article className="narrow">
      <div className="crumb returnBar">
        <button type="button" data-reader-back data-mm-label={label} onClick={() => nav.goBack(fallback)}>← {label}</button>
      </div>
      <h1>无法核对这份原件</h1>
      <p role="status" className="notice">文件可能缺失、版本已变动，或当前材料没有登记这份原件。为避免错引，已隐藏正文。</p>
      <div className="reference-tools">
        <button type="button" data-mm-label="重新核对" onClick={() => nav.refresh()}>重新核对</button>
      </div>
    </article>
  </Section>
}

export default function SourceView({ params: { id }, searchParams }: ViewProps) {
  const nav = useReaderNavigation()
  const k = searchParams?.k
  if (!validId(id) || typeof k !== 'string' || !/^[a-f0-9]{16}$/.test(k) ||
      Object.keys(searchParams).length !== 1 || new URLSearchParams(nav.search).getAll('k').length > 1) {
    return <MissingOriginal id={id} review />
  }
  const doc = readQuery<Source | null>('columnStatus.boundSource',[id,k])
  if (!doc) return <MissingOriginal id={id} review />
  const verified = doc.status === 'verified'
  const content = verified && doc.content || ''
  const quote = doc.quote || ''
  const hit = quote ? content.indexOf(quote) : -1
  const back = route(id) + '#review'
  return <Section kind="archive">
    <article className="narrow">
      <div className="crumb returnBar">
        <button data-reader-back data-mm-label="回到原题" type="button" onClick={() => nav.goBack(back)}>← 回到原题</button>
        <span>{verified ? '原件已核对' : '未通过核对'}</span>
        {hit >= 0 && <a data-mm-label="跳到引用处" href="#cited-quote">跳到引用处 ↓</a>}
      </div>
      <h1>{doc.title}</h1>
      {doc.judgment && <p className="muted">关联判断 · {doc.judgment} · 第 {doc.version} 版</p>}
      {!verified && <div className="notice" role="status">{doc.reason} 已隐藏正文。
        <button type="button" data-mm-label="重新核对" onClick={() => nav.refresh()}>重新核对</button>
      </div>}
      {doc.truncated && <div className="notice">已核对完整文件，本页仅展示前 512 KB。{doc.quoteOutside && '引用位于展示范围之外。'}</div>}
      <details className="laterIssues">
        <summary data-mm-label="查看文件位置与指纹">查看文件位置与指纹</summary>
        <p className="filePath">{doc.path}</p>
        {doc.date && <p className="filePath">记录日期 {doc.date}</p>}
        {doc.sha256 && <p className="filePath">当前 SHA-256　{doc.sha256}</p>}
        {doc.sha256 !== doc.expected && <p className="filePath">引用时 SHA-256　{doc.expected}</p>}
      </details>
      {verified && <pre className="original">{hit < 0 ? content : <>
        {content.slice(0,hit)}<mark id="cited-quote">{quote}</mark>{content.slice(hit+quote.length)}
      </>}</pre>}
    </article>
  </Section>
}
