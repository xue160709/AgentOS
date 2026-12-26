export const CATEGORY_LABELS: Record<string, string> = { thing: '新事物', view: '新观点', signal: '新信号' }
export function formatDateZh(day: string) {
  const [y, m, d] = day.split('-').map(Number)
  return `${y}年${m}月${d}日`
}

export function buildNoveltyHref({
  day,
  category,
  domain,
  mode,
  topic,
  cal,
  hash,
}: {
  day?: string
  category?: string
  domain?: string
  mode?: string
  topic?: string
  cal?: boolean
  hash?: string
} = {}) {
  const sp = new URLSearchParams()
  if (day) sp.set('day', day)
  if (category) sp.set('category', category)
  if (domain) sp.set('domain', domain)
  if (mode === 'month') sp.set('mode', 'month')
  if (topic) sp.set('topic', topic)
  if (cal) sp.set('cal', '1')
  const qs = sp.toString()
  const base = qs ? `/novelty?${qs}` : '/novelty'
  return hash ? `${base}#${hash}` : base
}
