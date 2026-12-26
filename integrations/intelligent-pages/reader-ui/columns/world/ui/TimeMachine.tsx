import { useBatches } from '../../../ui/components/More'
import { availability, dayEnd } from '../chronology'
import { useState, useLayoutEffect, useMemo } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { Milestone, Research } from '../types'
import { type Context, EventRow } from './Map'
import { Empty, Evidence, conceptUrl, textMatch, usePage, worldUrl } from './shared'

const toIndex = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1
const asMonth = (i: number) => Math.floor(i / 12) + '-' + String((i % 12) + 1).padStart(2, '0')
function Timeline({
  events,
  min,
  max,
  position,
}: {
  events: Milestone[]
  min: number
  max: number
  position: number
}) {
  const counts = useMemo(() => {
    const result = Array.from({ length: max - min + 1 }, () => 0)
    for (const e of events) {
      if (!e.published || !e.ready || e.period) continue
      const first = Math.max(toIndex(e.ready), toIndex(e.published))
      if (first >= min && first <= max) result[first - min]++
    }
    return result
  }, [events, min, max])
  const high = Math.max(1, ...counts.slice(0, position - min + 1))
  return (
    <div className="ws-timeline" aria-hidden>
      {counts.map((n, i) => (
        <i
          key={i}
          className={i + min === position ? 'active' : undefined}
          style={{ height: i + min <= position && n ? Math.max(5, (n / high) * 100) + '%' : 0 }}
        />
      ))}
    </div>
  )
}

export function TimeMachine({ data, domain, q, research }: Context & { research?: Research }) {
  const { get, link, replace } = usePage()
  const batches = useBatches('TimeMachine:visible')
  const min = data.years.from * 12
  const max = toIndex((research?.asOf || data.updated || data.years.until + '-12').slice(0, 7))
  const initial = get('month') || (get('year') ? get('year') + '-12' : '')
  const selected = /^\d{4}-\d\d$/.test(initial) ? Math.max(min, Math.min(max, toIndex(initial))) : max
  const [position, setPosition] = useState(selected)
  useLayoutEffect(() => setPosition(selected), [selected])
  const month = asMonth(position)
  const choose = (i: number) => {
    const month = asMonth(i)
    if (month === get('month')) return
    setPosition(i)
    replace(link({ year: month.slice(0, 4), month }))
  }
  const all = useMemo(
    () =>
      data.events.filter(
        (e) => (!domain || e.domains.includes(domain.id)) && textMatch(q, e.name, e.kind, e.stage),
      ),
    [data, domain, q],
  )
  const known = all.filter((e) => !e.period && availability(e, month) === 'known')
  const periods = all.filter((e) => e.period && availability(e, month) === 'known')
  const later = all.filter((e) => !e.period && availability(e, month) === 'later')
  const announced = all.filter((e) => !e.period && availability(e, month) === 'announced').reverse()
  const mode = get('show')
  const added = known.filter((e) => e.ready === month || e.published === month)
  const visible =
    mode === 'announced'
      ? announced
      : mode === 'new'
        ? added
        : mode === 'later'
          ? later
          : mode === 'periods'
            ? periods
            : known
  const ranks = (research?.series || [])
    .filter((m) => (!domain || m.domains.includes(domain.id)) && textMatch(q, m.name, m.test, m.metric))
    .flatMap((m) => {
      const h = m.history.filter((h) => h.day.slice(0, 7) <= month).at(-1)
      return h ? [{ m, h }] : []
    })
    .sort((a, b) => b.h.day.localeCompare(a.h.day))
  return (
    <>
      <div className="ws-clock ks-tile ks-stack">
        <div className="ks-split">
          <div className="ks-line">
            <button
              data-mm-label="前一个月"
              type="button"
              className="ks-btn ks-icon"
              title="前一个月"
              aria-label="前一个月"
              disabled={position <= min}
              onClick={() => choose(position - 1)}
            >
              <ChevronLeft size={15} aria-hidden />
            </button>
            <label>
              截至{' '}
              <input
                data-mm-label="截止月份"
                aria-label="截止月份"
                type="month"
                value={month}
                min={asMonth(min)}
                max={asMonth(max)}
                onChange={(e) => {
                  const v = e.target.value
                  if (v && toIndex(v) >= min && toIndex(v) <= max) choose(toIndex(v))
                }}
              />
            </label>
            <button
              data-mm-label="后一个月"
              type="button"
              className="ks-btn ks-icon"
              title="后一个月"
              aria-label="后一个月"
              disabled={position >= max}
              onClick={() => choose(position + 1)}
            >
              <ChevronRight size={15} aria-hidden />
            </button>
          </div>
          <button
            data-mm-label="回到最新"
            className="ks-btn"
            type="button"
            disabled={position === max}
            onClick={() => choose(max)}
          >
            回到最新
          </button>
        </div>
        <Timeline events={all} min={min} max={max} position={position} />
        <input
          data-mm-label="回溯月份"
          type="range"
          min={min}
          max={max}
          value={position}
          aria-label="回溯月份"
          aria-valuetext={month}
          onChange={(e) => setPosition(Number(e.target.value))}
          onPointerUp={(e) => choose(Number(e.currentTarget.value))}
          onKeyUp={(e) => {
            if (/^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/.test(e.key))
              choose(Number(e.currentTarget.value))
          }}
          onPointerCancel={() => choose(position)}
        />
        <div className="ks-split ks-meta">
          <span>{asMonth(min)}</span>
          <span>
            {month} · 当月新增 {added.length} 条，累计 {known.length} 条
          </span>
          <span>{asMonth(max)}</span>
        </div>
      </div>
      <p className="ks-caption">
        按月末已发生且已有公开依据的记录还原。事件名称沿用今天的写法。
        {research?.asOf &&
          position === max &&
          research.asOf < dayEnd(month) &&
          '本月资料只更新至 ' + research.asOf + '。'}
        {later.length > 0 && '另有 ' + later.length + ' 条事件的依据当时尚不可见。'}
      </p>
      <div className="ws-columns">
        <section className="ks-section">
          <h2>当时的事件</h2>
          <nav className="ks-tabs" aria-label="回溯范围">
            {[
              ['', '全部已知'],
              ['new', '本月新增'],
              ['announced', '已公布待发生'],
              ['periods', '时期背景'],
              ['later', '事后补证'],
            ].map(([id, label]) => (
              <a
                data-mm-label={label}
                key={id}
                href={link({ show: id })}
                aria-current={mode === id ? 'page' : undefined}
              >
                {label}
              </a>
            ))}
          </nav>
          {mode === 'later' && (
            <p className="ks-caption">
              以下事件已经发生，所引依据在 {month} 之后才可用。这里只供事后回看，未计入当时已知。
            </p>
          )}
          <div className="ks-list">
            {visible.slice(0, batches.batch * 16).map((e) => (
              <EventRow key={e.id} event={e} month={mode === 'later' ? undefined : month} />
            ))}
          </div>
          {!visible.length && <Empty>所选月份没有符合条件的记录。</Empty>}
          {batches.footer(Math.ceil(visible.length / 16))}
        </section>
        <section className="ks-section">
          <h2>当时的能力 · {ranks.length} 组测试</h2>
          <p className="ks-caption">仅比较同一能力、协议和指标。显示截至当月已公开的最佳成绩。</p>
          <div className="ks-list">
            {ranks.map(({ m, h }) => (
              <div className="ks-row" key={m.id}>
                <div className="ks-split">
                  <h3>
                    <a data-mm-label={m.name} href={conceptUrl({ namespace: 'tech', id: m.cap })}>
                      {m.name}
                    </a>
                  </h3>
                  <strong>
                    {h.value} {m.unit}
                  </strong>
                </div>
                <p>{m.test}</p>
                <span className="ks-meta">
                  {h.label} · {h.first || h.day} 已公开{h.status !== 'checked' && ' · 待核对'}
                </span>
                <Evidence ids={h.refs} month={month} />
                <a
                  data-mm-label="查看完整演进"
                  className="ks-link"
                  href={worldUrl({
                    tab: 'trends',
                    domain: domain?.id,
                    series: m.id,
                    year: month.slice(0, 4),
                    month,
                  })}
                >
                  查看完整演进 →
                </a>
              </div>
            ))}
          </div>
          {!ranks.length && (
            <Empty>{research ? '当时还没有对应的公开测试记录。' : '未加载技术测量，可继续查看事件。'}</Empty>
          )}
        </section>
      </div>
    </>
  )
}
