import { Bookmark } from 'lucide-react'
import { href } from '../../shared/catalog.js'
import { deskName, useReaderHost } from '../../host'
import type { ReactNode } from 'react'
import { useReaderNavigation } from '../runtime/client-router'
export function Section({
  kind,
  children,
  compact,
}: {
  kind?: string
  children: ReactNode
  compact?: boolean
}) {
  return (
    <section className={compact ? 'reader-content compact' : 'reader-content'} data-reader-kind={kind}>
      {children}
    </section>
  )
}

export function Subnav({ kind, q = '' }: { kind: string; q?: string }) {
  const { pathname, search, goBack, returnLabel, hasOrigin } = useReaderNavigation()
  const back = kind === 'methods' ? returnLabel || '返回运行日历' : hasOrigin ? returnLabel : undefined
  const host = useReaderHost()
  const { sourceSelector } = host
  const day = new URLSearchParams(search).get('day')
  return (
    <nav className="localNav" aria-label="日报导航">
      {back && <button type="button" data-reader-back data-mm-label={back}
        onClick={() => goBack()}>← {back}</button>}
      <a data-mm-label="日报与周刊" aria-current={kind === 'report' ? 'page' : undefined} href={href('/library/report', { q })}>日报与周刊</a>
      <a data-mm-label="今日主线" aria-current={kind === 'thread' ? 'page' : undefined} href={href('/library/thread', { q })}>今日主线</a>
      <a href="/monthly">月度分析</a>
      <a data-mm-label="核对交付" className="r-nav-jump" aria-current={pathname === '/research' ? 'page' : undefined}
        href={'/research?view=methods' + (day ? '&day=' + encodeURIComponent(day) : '')}>核对交付 ↗</a>
      <a href="/desk?view=saved" data-mm-label="我的书桌"><Bookmark size={14}/>{deskName(host)}</a>
      {sourceSelector}
    </nav>
  )
}
