export type Entry = { url: string; top?: number }

const documentOf = (url: string) => url.split('#')[0]

/** Returning to a parent document via a source anchor must not create a two-page loop. */
export function openEntry(stack: readonly Entry[], url: string, top: number, replace = false): Entry[] {
  const current = stack.at(-1)
  if (!current) return [{ url }]
  const path = documentOf(url)
  const deskTab = path.split('?')[0] === '/desk' && documentOf(current.url).split('?')[0] === '/desk'
  if (replace || deskTab || path === documentOf(current.url)) return [...stack.slice(0, -1), { url }]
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
  if (url.startsWith('/runs')) return '返回运行日历'
  if (url.startsWith('/desk')) return '返回书桌'
  if (url.startsWith('/read/')) return '返回上一篇'
  if (url.startsWith('/research?')) return '返回交付核对'
  if (url.startsWith('/research/judgment-')) return '返回判断详情'
  if (url.startsWith('/research/q-')) return '返回问题进度'
  if (url.startsWith('/research/')) return '返回情报详情'
  if (url.startsWith('/library/thread')) return '返回今日主线'
  if (url.startsWith('/library/report')) return '返回日报'
  if (url.startsWith('/original/')) return '返回原件'
  return '返回当日选读'
}
