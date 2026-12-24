import type { Attributes, Article } from '../client/types'
import { ArrowUpRight, BookOpen, ChevronRight } from 'lucide-react'
import {
  automatic,
  bridge,
  labels,
  route,
  crossLabels,
  prominent,
  href,
  threadReports,
} from '../../shared/catalog.js'
import { Row } from './ListParts'
import { recent } from '../client/data'
import { language } from '../../shared/format.js'

export const isIndirect = (x: Attributes) => x.reason === '经痛点专题联读'
const groups: [string, string[]][] = [
  ['选题与采访', ['story', 'topic', 'new', 'interview', 'weekly', 'old', 'fresh', 'angle']],
  ['痛点与机会', ['need', 'opportunity', 'pulse']],
  ['观点与趋势', ['voice', 'trend', 'review', 'digest']],
  ['未来与判断', ['future', 'judgment']],
  ['相关报告', ['thread', 'report']],
  ['书摘与金句', ['quote', 'note']],
  ['原始线索', ['case', 'opinion', 'tech', 'product', 'check']],
]
export function suggestions(x: Attributes) {
  const { id, kind, links } = x
  if (kind === 'thread') return threadReports(x)
  const order = (
    {
      topic: ['need', 'trend', 'opportunity', 'future', 'story', 'interview', 'angle', 'case', 'voice'],
      story: ['case', 'need', 'trend', 'opportunity', 'future', 'interview', 'topic', 'judgment'],
      need: ['topic', 'story', 'opportunity', 'trend', 'future', 'voice', 'angle'],
      voice: ['digest', 'review', 'story', 'topic', 'judgment', 'trend'],
      future: ['story', 'topic', 'review', 'need', 'trend', 'voice'],
      report: ['thread', 'digest', 'need', 'topic'],
    } as Record<string, string[]>
  )[kind] || [
    'topic',
    'story',
    'need',
    'trend',
    'opportunity',
    'future',
    'voice',
    'review',
    'angle',
    'interview',
    'case',
  ]
  const direct = links.filter((r: Attributes) => prominent(id, r))
  return bridge(direct, order).slice(0, kind === 'topic' ? 5 : 4)
}
function Suggested({ x }: { x: Attributes }) {
  const rows = suggestions(x)
  const { kind } = x
  if (!rows.length) return null
  return (
    <section className="chosen">
      <h3>
        {kind === 'thread' ? '回到各份日报' : kind === 'topic' || kind === 'story' ? '沿题取材' : '关联阅读'}
      </h3>
      {rows.map((v) => (
        <a data-mm-label={v.title} key={v.id} href={route(v.id)}>
          <div className="kicker">
            <b>{crossLabels[v.kind] || labels[v.kind]}</b>
            {v.editorial || v.reason}
          </div>
          <strong>
            {v.title} <ArrowUpRight size={14} />
          </strong>
        </a>
      ))}
    </section>
  )
}
function Toc({ headings }: { headings: [number, string][] }) {
  if (headings.length < 2) return null
  return (
    <nav className="toc" aria-label="本篇目录">
      <h3>本篇目录</h3>
      {headings.map(([line, title]) => (
        <a data-mm-label={title} key={line} href={'#part-' + line}>
          {title}
        </a>
      ))}
    </nav>
  )
}

export function ReaderRail({
  x,
  headings,
  additional,
}: {
  x: Article
  headings: [number, string][]
  additional?: React.ReactNode
}) {
  const others = x.kind === 'report' ? x.links.filter((v) => v.kind === 'report' && v.day === x.day) : []
  const candidates = x.links.filter((v) => ['topic', 'story'].includes(v.kind) && automatic(v))
  const hasDirect = x.links.some((v) => ['topic', 'story'].includes(v.kind) && prominent(x.id, v))
  return (
    <aside className="readerRail">
      <div>
        <Toc headings={headings} />
        {x.kind === 'weekly' ? (
          <section className="otherPapers">
            <h3>其他周选题单</h3>
            {recent('weekly', 6)
              .filter((v) => v.id !== x.id)
              .slice(0, 5)
              .map((v) => (
                <a data-mm-label={v.title} key={v.id} href={route(v.id)}>
                  {v.title} ↗
                </a>
              ))}
          </section>
        ) : (
          <Suggested x={x} />
        )}
        {others.length > 0 && (
          <section className="otherPapers">
            <h3>同一期还可以读</h3>
            {others.slice(0, 5).map((r) => (
              <a data-mm-label={r.grp} href={route(r.id)} key={r.id}>
                {r.grp} {language(r)} <ArrowUpRight size={14} />
              </a>
            ))}
            <a data-mm-label="查看同期全部报告" href={href('/library/report', { day: x.day })}>
              查看同期全部报告 →
            </a>
          </section>
        )}
        {!hasDirect && candidates.length > 0 && x.kind !== 'report' && (
          <section className="candidates">
            <h3>可能相关的选题</h3>
            <small>仅为关键词匹配，待核对</small>
            {candidates.slice(0, 2).map((v) => (
              <Row x={v} key={v.id} />
            ))}
          </section>
        )}
        {x.links.length > 0 && (
          <a data-mm-label={'阅读库联读 ·' + x.links.length} className="railJump" href="#related">
            <BookOpen size={15} />
            阅读库联读 · {x.links.length} <ChevronRight size={14} />
          </a>
        )}
        {additional}
      </div>
    </aside>
  )
}
function RelatedList({ title, rows, sub }: { title: string; rows: Attributes[]; sub?: string }) {
  if (!rows.length) return null
  return (
    <details className="relatedGroup">
      <summary data-mm-label={title}>
        {title} <small>{rows.length}</small>
      </summary>
      {sub && <p className="tip">{sub}</p>}
      <div>
        {rows.map((r) => (
          <div key={r.id} className="refRow">
            <a data-mm-label={r.title || r.grp} href={route(r.id)}>
              <small>
                {labels[r.kind]}
                {r.day ? '　' + r.day : ''}
              </small>
              <strong>{r.title || r.grp} ↗</strong>
            </a>
            {r.via?.length ? (
              <span>
                经{' '}
                {r.via.map((v: Attributes) => (
                  <a data-mm-label={v.title} key={v.id} href={route(v.id)}>
                    「{v.title}」
                  </a>
                ))}
              </span>
            ) : (
              <span>{r.reason}</span>
            )}
          </div>
        ))}
      </div>
    </details>
  )
}
export function Related({ x }: { x: Article }) {
  const { links, materials } = x
  const primary: Attributes[] = [],
    matched = [],
    dated = [],
    indirect = [],
    shared = [],
    misc = [],
    editorial = []
  for (const r of links) {
    if (r.editorial && r.weight === 0) editorial.push(r)
    else if (automatic(r)) matched.push(r)
    else if (r.weight === 10 || r.reason === '同日主线 · 按日期浏览') dated.push(r)
    else if (isIndirect(r)) indirect.push(r)
    else if (r.reason === '同一原件') shared.push(r)
    else if (!groups.some(([, ks]) => ks.includes(r.kind))) misc.push(r)
    else primary.push(r)
  }
  return (
    <>
      {!!links.length && (
        <section className="references" id="related">
          <h2>
            关联材料 <sup>{links.length}</sup>
          </h2>
          {groups.map(([name, list]) => (
            <RelatedList key={name} title={name} rows={primary.filter((r) => list.includes(r.kind))} />
          ))}
          <RelatedList title="编辑对读" rows={editorial} sub="按采写问题选配的阅读顺序，不能相互证明。" />
          <RelatedList title="其他关联" rows={misc} />
          <RelatedList title="引用同一份原件" rows={shared} sub="这些记录共用来源，不能当成独立的多份证据。" />
          <RelatedList
            title="经痛点专题延伸"
            rows={indirect}
            sub="两份材料都在同一专题出现。请回到中间的专题判断关联是否成立。"
          />
          <RelatedList title="同期其他栏目" rows={dated} />
          <RelatedList title="关键词候选 · 待核" rows={matched} sub="相同用词仅供查找，仍需逐条核对语境。" />
        </section>
      )}
      {materials?.length > 0 && (
        <section className="references" id="history">
          <RelatedList
            title="历史资料索引"
            rows={materials.map((v) => ({ ...v, kind: 'archive', reason: v.grp }))}
          />
        </section>
      )}
    </>
  )
}
