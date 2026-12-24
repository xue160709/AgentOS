import { Bookmark } from 'lucide-react'
import { useReaderHost } from '../../host'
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

export function Subnav({ kind }: { kind: string }) {
  const { pathname, search, goBack, returnLabel } = useReaderNavigation()
  const { sourceSelector } = useReaderHost()
  const day = new URLSearchParams(search).get('day')
  return (
    <nav className="localNav" aria-label="日报导航">
      {kind === 'methods' && <button type="button" data-reader-back data-mm-label={returnLabel || '返回运行日历'}
        onClick={() => goBack()}>← {returnLabel || '返回运行日历'}</button>}
      <a data-mm-label="日报与周刊" aria-current={kind === 'report' ? 'page' : undefined} href="/library/report">日报与周刊</a>
      <a data-mm-label="今日主线" aria-current={kind === 'thread' ? 'page' : undefined} href="/library/thread">今日主线</a>
      <a data-mm-label="核对交付" className="r-nav-jump" aria-current={pathname === '/research' ? 'page' : undefined}
        href={'/research?view=methods' + (day ? '&day=' + encodeURIComponent(day) : '')}>核对交付 ↗</a>
      <a href="/desk?view=saved" data-mm-label="我的书桌"><Bookmark size={14}/>书桌</a>
      {sourceSelector}
    </nav>
  )
}
