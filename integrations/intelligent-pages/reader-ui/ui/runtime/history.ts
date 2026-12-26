import { columnName } from '../../column-names'
export type Entry = { url: string; top?: number }

const documentOf = (url: string) => url.split('#')[0]

/** Returning to a parent document via a source anchor must not create a two-page loop. */
export function openEntry(stack: readonly Entry[], url: string, top: number, replace = false): Entry[] {
  const current = stack.at(-1)
  if (!current) return [{ url }]
  const path = documentOf(url)
  if (replace && current.url.split('?')[0] === '/runs' && path.startsWith('/runs?')) {
    return [...stack.slice(0, -1), { url, top }]
  }
  const deskTab = path.split('?')[0] === '/desk' && documentOf(current.url).split('?')[0] === '/desk'
  // Filtering and switching report tabs should keep the original day or article one step away.
  const from = documentOf(current.url).split('?')[0]
  const to = path.split('?')[0]
  const isReport = (page: string) => page === '/library/report' || page === '/library/thread'
  const libraryTab = (isReport(from) && isReport(to)) || (from === to && from.startsWith('/library/'))
  if (replace || deskTab || libraryTab || path === documentOf(current.url)) return [...stack.slice(0, -1), { url }]
  // A judgment or question can be several steps away from the issue that opened it.
  const followOrigin = current.url.startsWith('/research/') || current.url.startsWith('/original/')
  for (let i = stack.length - 2; i >= 0; i--) {
    if (path === documentOf(stack[i].url)) {
      const destination = url.includes('#') ? { url } : stack[i]
      return [...stack.slice(0, i), destination]
    }
    if (!followOrigin) break
  }
  return [...stack.slice(-63, -1), { url: current.url, top }, { url }]
}

export function returnLabel(url: string) {
  if (url.startsWith('/status')) return '返回收录与更新'
  if (url.startsWith('/runs')) return '返回运行日历'
  if (url.startsWith('/desk')) return '返回书桌'
  if (url.startsWith('/read/')) return '返回上一篇'
  if (url.startsWith('/research?') && new URLSearchParams(url.split('?')[1]).get('view') === 'methods') return '返回交付核对'
  if (url.startsWith('/research/judgment-')) return '返回判断详情'
  if (url.startsWith('/research/q-')) return '返回问题进度'
  if (url.startsWith('/research/')) return '返回情报详情'
  if (url.startsWith('/library/thread')) return '返回今日主线'
  if (url.startsWith('/library/report')) return '返回日报'
  if (url.startsWith('/original/')) return '返回原件'
  const label = columnName(url.split(/[?#]/)[0])
  return label ? '返回' + label : '返回当日选读'
}
