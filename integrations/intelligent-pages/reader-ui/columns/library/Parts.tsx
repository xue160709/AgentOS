// Adapted from IntelligentOS-APP (MIT). See LICENSE in integrations/intelligent-pages.
import type { Attributes } from '../../ui/client/types'
import { ArrowUpRight, Search } from 'lucide-react'
import { Save } from '../../ui/components/DeskTools'
import { LocalForm } from '../../../writing-ui/writing/ui/Controls'
import { useReaderNavigation } from '../../ui/runtime/client-router'
import { route, labels, shortItem, href } from '../../shared/catalog.js'

export const summary = (s?: string) => (s || '').replace(/<!--[\s\S]*?(?:-->|$)/g,'').replace(/\s+/g,' ').trim()

// Electron 的本地表单不允许原生页面导航。回车、按钮和选择框均更新当前阅读栈。
export function Filters({base, children}: {base: string;children: React.ReactNode}) {
  const nav = useReaderNavigation()
  function apply(form: HTMLFormElement) {
    nav.push(href(base, Object.fromEntries(new FormData(form))))
  }
  return <LocalForm key={nav.search} role="search" className="filters"
    onSubmit={e=>apply(e.currentTarget)}
    onChange={e=>{ if (e.target instanceof HTMLSelectElement) apply(e.currentTarget) }}>
    {children}
  </LocalForm>
}
export function FilterSelect({ label,name,value,children }: {
  label:string;name:string;value?:string;children:React.ReactNode
}) {
  return <select data-mm-label={label} aria-label={label} name={name} defaultValue={value}>{children}</select>
}
export function Heading({
  children,
  href,
  text = '查看全部',
}: {
  children?: React.ReactNode
  href?: string
  text?: string
}) {
  return (
    <div className="heading">
      <h2>{children}</h2>
      <a data-mm-label={text} href={href}>
        {text} <ArrowUpRight size={16} />
      </a>
    </div>
  )
}
export function Empty({ reset, q, kind }: { reset?: string; q?: string; kind: string }) {
  return (
    <div className="empty">
      <Search size={25} />
      <h2>没有匹配的{labels[kind] || '材料'}</h2>
      <a data-mm-label="清除条件，重新翻阅" href={reset}>
        清除条件，重新翻阅
      </a>
      {q && kind !== 'all' && (
        <a data-mm-label={'在全站找「' + q + '」'} href={href('/library/all', { q })}>
          在全站找「{q}」 →
        </a>
      )}
      {q && kind === 'all' && (
        <a data-mm-label="改查历史资料" href={href('/library/archive', { q })}>
          改查历史资料 →
        </a>
      )}
    </div>
  )
}
export function ThinRow({
  x,
  index,
  showLead = true,
  category = false,
}: {
  x: Attributes
  index?: number
  showLead?: boolean
  category?: boolean
}) {
  return (
    <article className="thin">
      {index !== undefined && <i>{String(index + 1).padStart(2, '0')}</i>}
      <div>
        <div className="meta">
          {[x.day, category ? labels[x.kind] : '', x.grp !== labels[x.kind] ? x.grp : '']
            .filter(Boolean)
            .join(' · ')}
        </div>
        <h3>
          <a data-mm-label={x.title} href={route(x.id)}>
            {x.title}
          </a>
        </h3>
        {showLead && <p>{summary(x.lead)}</p>}
      </div>
      <Save item={shortItem(x)} />
    </article>
  )
}
