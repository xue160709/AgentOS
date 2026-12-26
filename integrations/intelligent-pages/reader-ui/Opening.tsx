import { columnName, isColumnHome } from './column-names'

type Line = { title: string; lead: string }
const previews = new Map<string, { until: number; rows: Line[] }>()

export function previewKey(scope: string | undefined, linked: boolean, url: string) {
  if (!scope || !isColumnHome(url.split('?')[0]) || !url.startsWith('/library/')) return
  return JSON.stringify([scope, linked, url])
}

export function rememberPreview(key: string, rows: Line[]) {
  previews.delete(key)
  if (!rows.length) return
  if (previews.size >= 16) previews.delete(previews.keys().next().value!)
  previews.set(key, { rows, until: Date.now() + 300_000 })
}

export function Opening({ title, path, page, cacheKey }: {
  title?: string; path?: string; page?: string; cacheKey?: string
}) {
  const hit = cacheKey ? previews.get(cacheKey) : undefined
  const rows = hit && hit.until > Date.now() ? hit.rows : undefined
  return <section className="reader-opening">
    <header><strong>{title || columnName(path?.split('?')[0] || '') || (page === 'calendar' ? '运行日历' : '日报')}</strong>
      <span role="status">{rows ? '上次阅读 · 正在更新' : '正在加载…'}</span></header>
    {rows ? rows.map(({ title, lead }, i) => <div key={i}><b>{title}</b>{lead && lead !== title && <p>{lead}</p>}</div>)
      : [61, 74, 48, 67, 55, 72].map(width => <div key={width} aria-hidden="true">
        <i style={{ width: width + '%' }}/><i style={{ width: (width + 16) + '%' }}/></div>)}
  </section>
}
