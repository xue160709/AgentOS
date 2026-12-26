import { useBatches } from '../../../ui/components/More'
import { Matrix } from './Matrix'
import { Related } from './Related'
import type { CSSProperties } from 'react'
import type { Basis, Dashboard, Domain, Milestone, Yearbook } from '../types'
import {
  Block,
  Chips,
  Empty,
  Evidence,
  Filter,
  fmt,
  Fold,
  textMatch,
  usePage,
  worldUrl,
} from './shared'
import { SeriesLink } from './Trends'

export type Context = { data: Dashboard; domain?: Domain; q: string }
const groups = { tech: '技术', application: '应用', social: '社会', period: '时代背景' }
export function when(e: Milestone, month?: string) {
  if (e.period)
    return e.start + ' — ' + (e.until && (!month || e.until.slice(0, 7) <= month) ? e.until : '进行中')
  if (!e.start) return '不晚于 ' + e.end
  return e.start === e.end ? e.end : e.start + ' — ' + e.end
}
export function EventRow({
  event: e,
  month,
  latest = false,
}: {
  event: Milestone
  month?: string
  latest?: boolean
}) {
  return (
    <div className="ks-row" id={'event-' + e.id}>
      <div className="ks-meta">
        {when(e, month)} · {e.kind}
        {e.stage && ' · ' + e.stage}
      </div>
      <h3>{e.name}</h3>
      <Chips items={e.refs} />
      {!!e.participants.length && (
        <div className="ks-line">
          <span className="ks-meta">参与组织</span>
          <Chips items={e.participants} />
        </div>
      )}
      <Evidence ids={e.claims} month={month} />
      {latest && !!e.refs.length && <Related key={e.id} event={e.id} />}
    </div>
  )
}
function YearFilter({ data }: { data: Dashboard }) {
  const { get, go } = usePage()
  return (
    <Filter
      label="年份"
      value={get('year')}
      options={[
        ['', '全部年份'],
        ...Array.from({ length: data.years.until - data.years.from + 1 }, (_, i) => {
          const year = String(data.years.until - i)
          return [year, year] as [string, string]
        }),
      ]}
      onChange={(year) => go({ year, month: null, event: null })}
    />
  )
}
export function WorldMap({ data, domain, q }: Context) {
  const { get, link, go } = usePage()
  const mode = get('mode'),
    group = get('group'),
    year = Number(get('year'))
  const metric = mode === 'metrics'
  const selectedEvent = data.events.find((e) => e.id === get('event'))
  const years = Array.from({ length: data.years.until - data.years.from + 1 }, (_, i) => data.years.from + i)
  const rows = data.domains
    .filter((d) => (domain ? d === domain : !group || group === d.group))
    .map((d) => {
      const entire = textMatch(q, d.label, d.id, d.scope, d.english)
      const sentences = d.years.filter((y) => entire || textMatch(q, y.sentence))
      const events = data.events.filter(
        (e) => e.domains.includes(d.id) && (entire || textMatch(q, e.name, e.kind, e.stage)),
      )
      const series = data.series.filter(
        (t) => t.domains.includes(d.id) && (entire || textMatch(q, t.name, t.label, t.conditions)),
      )
      const points = series.flatMap((t) => t.points)
      const cells = years.map((y) => ({
        year: y,
        count: (metric ? points : events).filter((e) => e.year === y).length,
        summary: sentences.find((s) => s.year === y)?.sentence,
      }))
      return { d, entire, cells, events, series, sentences }
    })
    .filter((r) => r.entire || r.events.length || r.series.length || r.sentences.length)
  if (get('event')) {
    return (
      <div className="ks-section">
        <a data-mm-label={domain?.label || '世界地图'} className="ks-link" href={link({ event: null })}>
          ← {domain?.label || '世界地图'}
        </a>
        {selectedEvent ? (
          <>
            <EventRow event={selectedEvent} latest />
            <div className="ks-line">
              {data.domains
                .filter((d) => selectedEvent.domains.includes(d.id))
                .map((d) => (
                  <a
                    data-mm-label={d.label + ' ' + selectedEvent.year}
                    key={d.id}
                    className="ks-chip"
                    href={worldUrl({ domain: d.id, year: selectedEvent.year })}
                  >
                    {d.label} · {selectedEvent.year}
                  </a>
                ))}
            </div>
          </>
        ) : (
          <Empty>未找到这条事件。</Empty>
        )}
      </div>
    )
  }
  return (
    <>
      <div className="ks-split">
        <div className="ks-line">
          {!domain && (
            <Filter
              label="分类"
              value={group}
              options={[['', '全部分类'], ...Object.entries(groups)]}
              onChange={(v) => go({ group: v })}
            />
          )}
          <YearFilter data={data} />
          {domain ? (
            <a
              data-mm-label="全部领域"
              className="ks-link"
              href={link({ domain: null, year: null, group: null })}
            >
              ← 全部领域
            </a>
          ) : (
            <span className="ks-meta">{rows.length} 个领域</span>
          )}
        </div>
        <nav className="ks-tabs" aria-label="地图内容">
          {[
            ['', '事件数'],
            ['metrics', '指标观测'],
            ['book', '年鉴'],
          ].map(([id, name]) => (
            <a
              data-mm-label={name}
              key={id}
              aria-current={mode === id ? 'page' : undefined}
              href={link({ mode: id })}
            >
              {name}
            </a>
          ))}
        </nav>
      </div>
      {!rows.length ? (
        <Empty reset={worldUrl()}>未找到相符的领域或记录。</Empty>
      ) : (
        <>
          {mode !== 'book' && (
            <>
              <div className="ks-split ws-legend">
                <span className="ks-caption">
                  选领域读年鉴，选格子看当年{metric ? '观测' : '事件'}。空格表示未收录。
                </span>
                <span className="ks-meta">
                  {metric ? '观测点' : '事件'}少 <i />
                  <i />
                  <i />
                  <i /> 多
                </span>
              </div>
              <Matrix year={year} first={data.years.from}>
                <thead>
                  <tr>
                    <th scope="col">领域 / 年份</th>
                    {years.map((y) => (
                      <th key={y} scope="col">
                        <a
                          data-mm-label={y + ' 年'}
                          tabIndex={-1}
                          href={link({ year: y === year ? null : y, month: null })}
                          aria-current={year === y ? 'true' : undefined}
                        >
                          {y}
                        </a>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ d, cells }) => (
                    <tr key={d.id}>
                      <th scope="row">
                        <a
                          data-mm-label={d.label}
                          tabIndex={-1}
                          href={link({ domain: d.id, year: null, month: null })}
                          title={d.scope}
                        >
                          {d.label}
                        </a>
                      </th>
                      {cells.map(({ year: y, count, summary }) => {
                        const caption =
                          d.label + ' ' + y + ' 年，' + count + (metric ? ' 个观测点' : ' 条事件')
                        return (
                          <td key={y}>
                            <a
                              data-mm-label={caption}
                              tabIndex={d === rows[0].d && y === (year || data.years.until) ? 0 : -1}
                              style={
                                {
                                  '--intensity': count
                                    ? Math.min(48, 8 + Math.round(Math.log2(count) * 10)) + '%'
                                    : '0%',
                                } as CSSProperties
                              }
                              aria-label={caption}
                              title={caption + (summary ? '\n' + summary : '')}
                              aria-current={year === y ? 'true' : undefined}
                              href={link({ domain: d.id, year: y, month: null })}
                            >
                              {count || ''}
                            </a>
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </Matrix>
            </>
          )}
          {domain ? (
            <DomainPanel key={domain.id} data={data} domain={domain} q={q} />
          ) : (
            (mode === 'book' || year || q) && (
              <div className="ks-section">
                <h2>
                  {year ? year + ' 年 · ' : ''}
                  {q ? '查找结果' : '领域年鉴'}
                </h2>
                {rows.map(({ d, events, series, sentences }) => (
                  <div className="ks-row" key={d.id}>
                    <h3>
                      <a data-mm-label={d.label} href={link({ domain: d.id })}>
                        {d.label} →
                      </a>
                    </h3>
                    {sentences
                      .filter((s) => !year || s.year === year)
                      .slice(-1)
                      .map((s) => (
                        <p key={s.year}>
                          {!year && s.year + ' 年 · '}
                          {s.sentence}
                        </p>
                      ))}
                    {q &&
                      events
                        .filter((e) => !year || year === e.year)
                        .slice(0, 3)
                        .map((e) => (
                          <a
                            data-mm-label={e.name}
                            key={e.id}
                            className="ks-link"
                            href={link({ domain: d.id, event: e.id })}
                          >
                            {when(e)}　{e.name}
                          </a>
                        ))}
                    {q && series.slice(0, 3).map((s) => <SeriesLink key={s.id} series={s} domain={d.id} />)}
                  </div>
                ))}
              </div>
            )
          )}
        </>
      )}
    </>
  )
}

function linkedEvent(data: Dashboard, d: Domain, part: string | null) {
  if (!part) return
  return data.events.find((e) => e.id === 'ws.event.' + d.id + '.' + part || e.id === part)
}
function BasisLinks({ basis: b, data, domain: d }: { basis: Basis; data: Dashboard; domain: Domain }) {
  const { link } = usePage()
  const events = b.events || [],
    series = b.series || []
  if (!b.basis_note && !events.length && !b.claims?.length && !series.length && !b.limitations?.length)
    return null
  return (
    <Fold title="判断依据与限制">
      {b.basis_note && <p>{b.basis_note}</p>}
      {b.limitations?.map((l, k) => (
        <p className="ks-caption" key={k}>
          {l}
        </p>
      ))}
      {events.map((part, k) => {
        const e = linkedEvent(data, d, part)
        return e ? (
          <a data-mm-label={e.name} key={k} className="ks-link" href={link({ event: e.id })}>
            {when(e)}　{e.name} →
          </a>
        ) : (
          <code key={k}>{part}</code>
        )
      })}
      {series.map((s, i) => {
        // Older judgments cite a dated state instead of its containing series.
        const line = data.series.find(
          (t) => t.id === s.id || t.id === s.id.replace(/\.\d{4}_\d{2}_\d{2}$/, ''),
        )
        return line ? (
          <SeriesLink
            key={i}
            series={line}
            domain={line.domains.includes(d.id) ? d.id : undefined}
            year={s.years?.length === 1 ? s.years[0] : undefined}
          />
        ) : (
          <code key={i}>{s.id}</code>
        )
      })}
      {b.claims?.length && <Evidence ids={b.claims} />}
    </Fold>
  )
}

function DomainPanel({ data, domain: d, q }: { data: Dashboard; domain: Domain; q: string }) {
  const { get, link } = usePage()
  const batches = useBatches('Map:events')
  const year = Number(get('year')),
    entire = textMatch(q, d.label, d.id, d.english, d.scope)
  const events = data.events.filter(
    (e) =>
      e.domains.includes(d.id) &&
      (!year || e.year === year) &&
      (entire || textMatch(q, e.name, e.stage, e.kind)),
  )
  const series = data.series.filter(
    (s) =>
      s.domains.includes(d.id) &&
      (!year || s.points.some((p) => p.year === year)) &&
      (entire || textMatch(q, s.name, s.label, s.conditions)),
  )
  const book = get('mode') === 'book'
  const observation = get('mode') === 'metrics'
  const metrics = (
    <div className="ks-section">
      <div className="ks-split">
        <h2>指标序列 · {series.length}</h2>
        <a
          data-mm-label="查看技术演进"
          className="ks-link"
          href={worldUrl({ tab: 'trends', domain: d.id, year: year || null })}
        >
          查看技术演进 →
        </a>
      </div>
      {series.slice(0, 12).map((s) => (
        <SeriesLink key={s.id} series={s} domain={d.id} year={year} />
      ))}
      {!series.length && <span className="ks-meta">没有对应的观测记录。</span>}
    </div>
  )
  return (
    <>
      <div className="ks-section">
        <h1>
          {d.label}
          {year ? ' · ' + year + ' 年' : ''}
        </h1>
        <p>{d.scope}</p>
        <Chips items={d.refs} />
        {!!d.technologies.length && (
          <Fold title={'相关技术路线 · ' + d.technologies.length}>
            <Chips items={d.technologies} />
          </Fold>
        )}
        <Related domain={d.id} />
        <Block<Yearbook | null> method="columnWorld.domain" args={[d.id]}>
          {(j) =>
            j && (
              <>
                {year ? (
                  <p>{j.years.find((y) => y.year === year)?.sentence}</p>
                ) : (
                  !q && j.status.slice(0, 1).map((s) => <p key={s.dimension}>{s.sentence}</p>)
                )}
                <Fold
                  title={'领域年鉴 · ' + (j.review || '研判') + (j.date ? ' · ' + j.date : '')}
                  open={book}
                >
                  <p className="ks-caption">{j.note}</p>
                  {j.status.map((s, i) => (
                    <div key={i}>
                      <h3>{s.dimension}</h3>
                      <p>{s.sentence}</p>
                      <BasisLinks basis={s} data={data} domain={d} />
                    </div>
                  ))}
                  {j.periods.map((p, i) => (
                    <div key={i}>
                      <h3>
                        {p.from}–{p.until}　{p.headline}
                      </h3>
                      <p>{p.summary}</p>
                      <p className="ks-caption">{p.boundary}</p>
                      <BasisLinks basis={p} data={data} domain={d} />
                    </div>
                  ))}
                  {j.years
                    .filter((y) => !year || y.year === year)
                    .map((y) => (
                      <div key={y.year}>
                        <a
                          data-mm-label={y.year + ' 年'}
                          href={link({ year: y.year, mode: null, month: null })}
                          className="ks-link"
                        >
                          {y.year} 年 →
                        </a>
                        <p>{y.sentence}</p>
                        <BasisLinks basis={y} data={data} domain={d} />
                      </div>
                    ))}
                  {j.pairs.length > 0 && <h3>从公布到落地</h3>}
                  {j.pairs.map((p, i) => (
                    <div key={i}>
                      {p.what}　
                      {[p.announce, p.deliver].map((part, k) => {
                        const e = linkedEvent(data, d, part)
                        return e ? (
                          <a data-mm-label={e.name} className="ks-link" key={k} href={link({ event: e.id })}>
                            {k ? ' → ' : ''}
                            {when(e)}
                          </a>
                        ) : (
                          <span className="ks-meta" key={k}>
                            {' '}
                            {part || (k ? '→ 尚无落地记录' : '尚无公布记录')}{' '}
                          </span>
                        )
                      })}
                    </div>
                  ))}
                  {j.observations?.map((o, i) => (
                    <div key={i}>
                      <p>{o.sentence}</p>
                      <p className="ks-caption">
                        {o.configuration} · {o.conditions}
                      </p>
                      <p>{o.comparison_limits}</p>
                      <BasisLinks basis={o} data={data} domain={d} />
                    </div>
                  ))}
                  {!!j.limitations.length && <h3>判断边界</h3>}
                  {j.limitations.map((l, k) => (
                    <p key={k}>{l}</p>
                  ))}
                </Fold>
              </>
            )
          }
        </Block>
      </div>
      {observation && metrics}
      <div className="ks-section">
        <div className="ks-split">
          <h2>事件记录 · {events.length}</h2>
          <a
            data-mm-label="回到当时"
            className="ks-link"
            href={worldUrl({ domain: d.id, tab: 'time', year: year || null })}
          >
            回到当时 →
          </a>
        </div>
        <div className="ks-list">
          {events.slice(0, batches.batch * 16).map((e) => (
            <EventRow key={e.id} event={e} latest />
          ))}
        </div>
        {!events.length && <Empty reset={worldUrl({ domain: d.id })}>这个范围尚未收录事件。</Empty>}
        {batches.footer(Math.ceil(events.length / 16))}
      </div>
      {!observation && metrics}
    </>
  )
}

export function Updates({ data }: { data: Dashboard }) {
  const batches = useBatches('Map:rows')
  return (
    <div className="ks-section">
      <h1>本地数据与更新</h1>
      <p>
        {data.domains.length} 个领域 · {fmt(data.events.length)} 条事件与时期 · {data.series.length} 组指标 ·{' '}
        {fmt(data.claimCount)} 条证据主张
      </p>
      <div className="ks-line">
        <a data-mm-label="查证据缺口" className="ks-link" href={worldUrl({ tab: 'research', part: 'gaps' })}>
          查证据缺口 →
        </a>
        <a
          data-mm-label="查看变化提醒"
          className="ks-link"
          href={worldUrl({ tab: 'research', part: 'changes' })}
        >
          查看变化提醒 →
        </a>
      </div>
      <Block<{ date: string; title: string; summary: string }[]> method="columnWorld.updates">
        {(rows) => (
          <>
            <div className="ks-list">
              {rows.slice(0, batches.batch * 16).map((r, i) => (
                <div className="ks-row" key={i}>
                  <div className="ks-meta">{r.date}</div>
                  <h3>{r.title}</h3>
                  <p>{r.summary}</p>
                </div>
              ))}
            </div>
            {batches.footer(Math.ceil(rows.length / 16))}
          </>
        )}
      </Block>
    </div>
  )
}
