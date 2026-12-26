// Adapted from IntelligentOS-APP (MIT). See LICENSE in integrations/intelligent-pages.
import { useState } from 'react'
import { useQueryTail } from '../../ui/components/More'
import { readQuery } from '../../ui/runtime/client-query'
import { ChevronLeft,ChevronRight } from 'lucide-react'
import Print from './CoverArt'
import type { FilterParams as Params, TopicPage as Book } from './models'
import type { Attributes, Item } from '../../ui/client/types'
import { InnovationPreview } from './Innovation'
import {
  Mic2,
  Search,
  BookOpen,
  LayoutGrid,
  List,
  ArrowUpRight,
  ArrowRight,
  Files,
  Headphones,
} from 'lucide-react'
import { Save } from '../../ui/components/DeskTools'

import { Empty, ThinRow, Heading, FilterSelect, Filters, summary } from './Parts'
import { Source } from '../../ui/components/ListParts'
import { route, shortItem, href, number, labels, crossLabels } from '../../shared/catalog.js'
import { latestReports, recent } from '../../ui/client/data'

import { priorityReports } from '../../shared/format.js'

export function TopicCard({ t }: { t: Attributes }) {
  return (
    <article className="topicCard">
      <div className="split">
        <div className="kicker">
          <b>{t.code}</b>
          {t.section}
        </div>
        <Save item={shortItem(t)} />
      </div>
      <h3>
        <a data-mm-label={t.title} href={route(t.id)}>
          {t.title}
        </a>
      </h3>
      <p className="ways">
        {t.angles.map((a: Attributes) => (
          <span key={a.name}>{a.name}</span>
        ))}
      </p>
      <div className="byline">
        <a data-mm-label={t.same ? '同题访谈' : '本地仅参照'} href={route(t.id) + '#interview'}>
          <Mic2 size={15} />
          {t.same ? '同题访谈' : '本地仅参照'}
        </a>
        <span className="who" title={t.opening.kind + ' · ' + t.opening.who}>
          {t.opening.kind.startsWith('站外') ? '站外 · ' : ''}
          {t.opening.who}
        </span>
        <a data-mm-label={t.originalsCount + '条原文'} href={route(t.id) + '#topic-originals'}>
          {t.originalsCount} 条原文 <ArrowUpRight size={14} />
        </a>
      </div>
    </article>
  )
}

export function Pair({ t, full = false, local }: { t: Attributes; full?: boolean; local?: React.ReactNode }) {
  const { opening: o, original: first } = t
  const base = full ? '' : route(t.id)
  const showRef = Boolean(o.url) && !t.clip
  return (
    <section className="pair">
      <div className="pairCaption">{o.note}</div>
      <div className="pairGrid">
        <div>
          <div className="meta">
            <Headphones size={15} />
            {o.kind} · {o.hint}
          </div>
          <h4>{o.who}</h4>
          <p>{summary(t.clip || o.source)}</p>
          {showRef ? (
            <Source href={o.url}>打开{o.label}</Source>
          ) : (
            <a data-mm-label="查访谈出处" href={base + '#interview'}>
              查访谈出处 →
            </a>
          )}
        </div>
        {first && (
          <div>
            <div className="meta">
              <Files size={15} />
              {first.label} · {first.host} {first.line ? ' · 第 ' + first.line + ' 行' : ''}
            </div>
            <h4>{first.guide || first.title}</h4>
            <p>{first.text}</p>
            {local || (
              <a data-mm-label="核对原话与出处" href={base + '#topic-originals'}>
                核对原话与出处 →
              </a>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
function Comparing({ t }: { t: Attributes }) {
  return (
    <article className="compare">
      <div className="split">
        <div className="kicker">
          <b>{t.code}</b>
          {t.section}
        </div>
        <Save item={shortItem(t)} />
      </div>
      <h3>
        <a data-mm-label={t.title} href={route(t.id)}>
          {t.title}
        </a>
      </h3>
      <Pair t={t} />
      <div className="compareFoot">
        <span>拟访 · {t.guest}</span>
        <a data-mm-label="看三种写法" href={route(t.id) + '#angles'}>
          看三种写法 <ArrowRight size={15} />
        </a>
      </div>
    </article>
  )
}
function TopicIndex({ rows }: { rows: Attributes[] }) {
  return (
    <div className="index">
      {[...new Set(rows.map((t) => t.section))].map((s) => (
        <section key={s}>
          <h3>{s}</h3>
          {rows
            .filter((t) => t.section === s)
            .map((t) => (
              <div key={t.id}>
                <b>{t.code}</b>
                <a data-mm-label={t.title} href={route(t.id)}>
                  {t.title}
                </a>
                <Save item={shortItem(t)} />
              </div>
            ))}
        </section>
      ))}
    </div>
  )
}
function Series({ series, data }: { series: Attributes; data: Book }) {
  return (
    <div className="series">
      {series.map((s: Attributes) => (
        <article key={s.id}>
          <div className="eyebrow">
            专题 {String(s.id).padStart(2, '0')} <span>/</span> {s.tag}
          </div>
          <h2>{s.title}</h2>
          <p>{s.body}</p>
          <details>
            <summary data-mm-label={'采访任务与' + s.items.length + '个选题'}>
              采访任务与 {s.items.length} 个选题
            </summary>
            <p className="assignment">{s.task}</p>
            {s.items.map((i: Attributes) => (
              <a
                data-mm-label={data.index.get('topic-' + i.k)?.title || i.k}
                className="seriesEntry"
                href={route('topic-' + i.k)}
                key={i.k}
              >
                <b>{data.index.get('topic-' + i.k)?.title || i.k} ↗</b>
                <span>{i.note}</span>
              </a>
            ))}
          </details>
        </article>
      ))}
    </div>
  )
}
export function TopicShelf({ data, params, home = false }: { data: Book; params: Params; home?: boolean }) {
  const { series, sections, filters, count, page, pages, materials } = data
  const { extra,end } = useQueryTail<Book>('Topics',params,pages-page+1,
    i=>['columnLibrary.topics',[{...params,page:String(page+i)}]])
  const rows = [data,...extra].flatMap(p=>p.rows)
  const { q, group, section, material, view } = filters
  const isSeries = view === 'series'
  const Title = home ? 'h2' : 'h1'
  const base = '/library/topic'
  const url = (delta: Attributes) => href(base, { ...filters, ...delta })
  const filtered = !!(q || group || section || material)
  return (
    <>
      {home && <Feature items={readQuery<Item[]>('columnLibrary.covers')} />}
      {!filtered && !isSeries && page === 1 && <InnovationPreview />}
      <section className={'topicShelf' + (home ? ' front' : '')} id="choose">
        <div className="shelfTitle">
          <div>
            <Title>{isSeries ? '专题' : home ? '翻选题' : '选题库'}</Title>
            <span>
              {isSeries
                ? number(count) + ' 组采访路线'
                : filtered
                  ? '找到 ' + count + ' 题'
                  : data.total +
                    ' 题　·　' +
                    sections.length +
                    ' 个方向　·　' +
                    number(data.anglesCount) +
                    ' 种写法'}
            </span>
          </div>
          {!isSeries && (
            <nav className="viewMode" aria-label="浏览方式">
              {(
                [
                  ['', LayoutGrid, '卡片'],
                  ['read', BookOpen, '对读'],
                  ['index', List, '全目录'],
                ] as const
              ).map(([v, Icon, label]) => (
                <a
                  data-mm-label={label}
                  key={v}
                  href={url({ view: v })}
                  aria-current={view === v ? 'page' : undefined}
                >
                  <Icon size={15} />
                  {label}
                </a>
              ))}
            </nav>
          )}
        </div>
        {!isSeries && (
          <nav className="pills" aria-label="选题分类">
            {['', ...data.groups].map((g) => (
              <a
                data-mm-label={g || '全部'}
                key={g}
                href={url({ group: g, section: '' })}
                aria-current={g === group ? 'page' : undefined}
              >
                {g || '全部'}
              </a>
            ))}
          </nav>
        )}
        <Filters base={base}>
          <div className="query">
            <Search size={17} />
            <input
              data-mm-label="检索选题"
              name="q"
              type="search"
              aria-label="检索选题"
              maxLength={100}
              defaultValue={q}
              placeholder={isSeries ? '搜专题、采访任务或选题' : '搜题目、写法、受访者或原话'}
            />
            <button data-mm-label="查找">查找</button>
          </div>
          {view && <input type="hidden" name="view" value={view} />}
          {group && !isSeries && <input type="hidden" name="group" value={group} />}
          {!isSeries && (
            <>
              <FilterSelect label="选题方向" name="section" value={section}>
                <option value="">全部 {sections.length} 个方向</option>
                {sections.map((s: string) => (
                  <option key={s}>{s}</option>
                ))}
              </FilterSelect>
              <FilterSelect label="访谈与原文" name="material" value={material}>
                <option value="">不限材料</option>
                {Object.entries(materials).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </FilterSelect>
            </>
          )}
        </Filters>
        {(home || filtered || material || view === 'read') && (
          <div className="shortcuts">
            {filtered && (
              <a data-mm-label="清除筛选" href={href(base, { view })}>
                清除筛选
              </a>
            )}
            {q && (
              <a data-mm-label={'全站查「' + q + '」'} href={href('/library/all', { q })}>
                全站查「{q}」 ↗
              </a>
            )}
            {view === 'read' && <span>节目按转写段首定位，引用前请回听。站外采访可从出处另行打开。</span>}
            {home && (
              <>
                <a data-mm-label={'专题' + data.seriesCount} href={base + '?view=series'}>
                  专题 <small>{data.seriesCount}</small>
                </a>
                <a data-mm-label="编辑选题" href="/library/story">
                  编辑选题
                </a>
                <a data-mm-label="本周选题" href="/library/weekly">
                  本周选题
                </a>
                <a data-mm-label="每日追题" href="/library/fresh">
                  每日追题
                </a>
                <a data-mm-label="新题草稿" href="/library/new">
                  新题草稿
                </a>
                <a data-mm-label="旧题再访" href="/library/old">
                  旧题再访
                </a>
                <a data-mm-label="联读追问" href="/library/angle">
                  联读追问
                </a>
              </>
            )}
            {material === 'adjacent' && <span>本地访谈只作参照，题内另列公开采访或节目。</span>}
          </div>
        )}
        {!count ? (
          <Empty reset={base} q={q} kind="topic" />
        ) : isSeries ? (
          <Series data={data} series={series} />
        ) : view === 'index' ? (
          <TopicIndex rows={rows} />
        ) : view === 'read' ? (
          <div className="comparisons">
            {rows.map((t) => (
              <Comparing key={t.id} t={t} />
            ))}
          </div>
        ) : (
          <div className="topicGrid">
            {rows.slice(0, home ? 6 : rows.length).map((t) => (
              <TopicCard key={t.id} t={t} />
            ))}
          </div>
        )}
        {home ? (
          <a data-mm-label={'浏览全部' + data.total + '个选题'} className="allTopics" href={base}>
            浏览全部 {data.total} 个选题 <ArrowRight size={15} />
          </a>
        ) : (
          end
        )}
      </section>
      {home && <Updates />}
    </>
  )
}

function Updates() {
  const edited = recent('story', 3)
  const fresh = recent('fresh', 3)
  const reports = latestReports()
  const latest = recent('new', 1)[0],
    week = recent('weekly', 1)[0]
  return (
    <>
      {latest && (
        <section className="deskUpdate">
          <div>
            <div className="meta">新题草稿　·　{latest.day}　·　待核实</div>
            <h3>
              <a data-mm-label={latest.title} href={route(latest.id)}>
                {latest.title} <ArrowUpRight size={15} />
              </a>
            </h3>
          </div>
          {week && (
            <a data-mm-label={week.title.split(' · ')[0]} href={route(week.id)}>
              {week.title.split(' · ')[0]} 选题单 <ArrowRight size={15} />
            </a>
          )}
        </section>
      )}
      <div className="columns">
        <section>
          <Heading href="/library/story">编辑选题</Heading>
          {edited.map((x, i) => (
            <ThinRow key={x.id} x={x} index={i} />
          ))}
        </section>
        <section>
          <Heading href="/library/fresh">
            每日追题 <sup>自动匹配，待核</sup>
          </Heading>
          {fresh.map((x, i) => (
            <ThinRow key={x.id} x={x} index={i} />
          ))}
        </section>
      </div>
      <Heading href="/library/report" text="所有栏目">
        最近的日报
      </Heading>
      <div className="paperGrid">
        {priorityReports
          .map((g) => reports.find((x) => x.grp === g))
          .filter((x) => x != null)
          .map((x) => (
            <a data-mm-label={x.grp + (x.lead ? ' · ' + x.lead : '')} key={x.id} href={route(x.id)}>
              <div className="meta">{x.day}</div>
              <h3>
                {x.grp} <ArrowUpRight size={16} />
              </h3>
              <p>{x.lead}</p>
            </a>
          ))}
      </div>
    </>
  )
}

function Feature({ items }: { items: Item[] }) {
  const [pos, set] = useState(0)
  const row = items[pos]
  if (!row) return null
  const n = items.length
  return (
    <section className="cover" aria-label="封面选题">
      <div className="hero">
        <div className="heroContent" aria-live="polite">
          <div className="eyebrow">
            <i /> 封面选题 <span>/</span> {row.section || row.grp}
          </div>
          <h1>
            <a data-mm-label={row.title} href={route(row.id)}>
              {row.title.split(/(?<=，)/).map((part, i) => (
                <span key={i}>{part}</span>
              ))}
            </a>
          </h1>
          <p>{row.lead}</p>
          <div className="actions">
            <a data-mm-label="展开选题" className="solid" href={route(row.id)}>
              展开选题 <ArrowRight size={17} />
            </a>
            <Save full item={row} />
          </div>
        </div>
        <div className="heroart">
          <Print id={row.id} />
        </div>
        {n > 1 && (
          <div className="steps">
            <span>
              {String(pos + 1).padStart(2, '0')}
              <i />
              {String(n).padStart(2, '0')}
            </span>
            <button
              data-mm-label="上一题"
              type="button"
              aria-label="上一题"
              onClick={() => set((pos + n - 1) % n)}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              data-mm-label="下一题"
              type="button"
              aria-label="下一题"
              onClick={() => set((pos + 1) % n)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>
      {row.related.length > 0 && (
        <div className="together">
          <strong>关联阅读</strong>
          {row.related.map((x: Attributes) => (
            <a
              data-mm-label={x.reason + ' · ' + x.title}
              key={x.id}
              href={route(x.id)}
              title={x.reason + ' · ' + x.title}
            >
              <b>{crossLabels[x.kind] || labels[x.kind]}</b>
              <span>{x.title}</span>
              <ArrowUpRight size={14} />
            </a>
          ))}
        </div>
      )}
    </section>
  )
}
