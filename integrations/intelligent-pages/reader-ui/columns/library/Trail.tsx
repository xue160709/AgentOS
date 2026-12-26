// Adapted from IntelligentOS-APP (MIT). See LICENSE in integrations/intelligent-pages.
import { ArrowUpRight } from 'lucide-react'
import { labels, route } from '../../shared/catalog.js'
import { recent } from '../../ui/client/data'
import type { Attributes } from '../../ui/client/types'
import { Row } from '../../ui/components/ListParts'
const kindUrl = (kind: string) => '/library/' + kind
const follow: Record<string, string[]> = {
  need: ['case', 'pulse', 'opportunity'],
  voice: ['opinion', 'digest', 'trend'],
  trend: ['review', 'digest', 'future'],
  future: ['judgment', 'trend', 'review'],
  opportunity: ['need', 'product', 'tech'],
  interview: ['topic', 'angle', 'old'],
  quote: ['note', 'digest', 'voice'],
  fresh: ['new', 'story', 'weekly'],
  new: ['fresh', 'story', 'weekly'],
}
const calls: Record<string, string> = {
  need: '从痛点找题',
  voice: '从分歧找题',
  future: '从未来找题',
  opportunity: '从机会找题',
  interview: '从访谈找题',
  trend: '从趋势找题',
  fresh: '回看原选题',
}
export function Trail({ kind, items, current }: { kind: string; items: Attributes[]; current: Attributes }) {
  if (!follow[kind]) return null
  const unique = new Map()
  const shown = new Set((current.related || []).slice(0, 3).map((r: Attributes) => r.id))
  if (current.topics?.[0]) shown.add(current.topics[0].id)
  for (const row of items) {
    const t = row.topics?.find((x: Attributes) => !shown.has(x.id) && !unique.has(x.id))
    if (t) unique.set(t.id, { ...t, from: row.title })
    if (unique.size >= 4) break
  }
  const source = {
    trend: 'review',
    voice: 'digest',
    opportunity: 'product',
    need: 'new',
    quote: 'note',
    future: 'judgment',
  }[kind]
  return (
    <aside className="trail">
      {unique.size > 0 && (
        <section>
          <h3>{calls[kind] || '相关选题'}</h3>
          {[...unique.values()].map((x) => (
            <a data-mm-label={x.title} href={route(x.id)} key={x.id}>
              <small>{x.editorial || x.reason}</small>
              <strong>
                {x.title} <ArrowUpRight size={14} />
              </strong>
              <span>来自「{x.from}」</span>
            </a>
          ))}
        </section>
      )}
      {source && (
        <section>
          <h3>
            <a data-mm-label={labels[source]} href={kindUrl(source)}>
              最新{labels[source]} ↗
            </a>
          </h3>
          {recent(source, 3).map((x) => (
            <Row x={x} key={x.id} />
          ))}
        </section>
      )}
      <section className="nearby">
        <h3>继续翻阅</h3>
        {follow[kind]
          .filter((k) => k !== source)
          .map((k) => (
            <a data-mm-label={labels[k]} href={kindUrl(k)} key={k}>
              {labels[k]} <ArrowUpRight size={15} />
            </a>
          ))}
      </section>
    </aside>
  )
}
