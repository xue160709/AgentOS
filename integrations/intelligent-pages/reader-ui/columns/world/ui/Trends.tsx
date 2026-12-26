import { useBatches } from '../../../ui/components/More'
import type { Context } from './Map'
import type { Series, Point, Research } from '../types'
import {
  Block,
  Chips,
  Empty,
  Evidence,
  Filter,
  Fold,
  fmt,
  labelOf,
  textMatch,
  usePage,
  worldUrl,
} from './shared'

const types = {
  capability: '技术能力',
  adoption: '采用与普及',
  social: '社会与制度',
  api_price: '接口价格',
  device_price: '设备价格',
  resource_price: '资源价格',
  resource_measurement: '资源测量',
  specification: '规格',
  subscription_price: '订阅价格',
}
export function SeriesLink({ series: s, domain, year }: { series: Series; domain?: string; year?: number }) {
  return (
    <a
      data-mm-label={s.name + ' ' + s.label}
      className="ks-link"
      href={worldUrl({ tab: 'trends', series: s.id, domain, year: year || null })}
    >
      {s.name}
      {s.name !== s.label ? ' · ' + s.label : ''}　{s.conditions[0] !== s.name ? s.conditions[0] : ''} →
    </a>
  )
}
function Chart({ series: s, year }: { series: Series; year: number }) {
  const pts = s.points
  if (pts.length < 2) return null
  const values = pts.map((p) => p.value)
  const low = Math.min(...values),
    high = Math.max(...values)
  const first = pts[0].year,
    last = pts[pts.length - 1].year
  const x = (p: { year: number }) => 14 + (372 * (p.year - first)) / Math.max(1, last - first)
  const y = (p: { value: number }) => (low === high ? 53 : 94 - ((p.value - low) * 82) / (high - low))
  const segments = s.reading.kind === 'trend' ? [pts] : s.segments?.map((g) => g.points) || []
  return (
    <figure className="ws-chart" aria-label={s.label + ' · ' + s.unit}>
      <div className="ws-scale" style={high === low ? { justifyContent: 'center' } : undefined}>
        <span>{fmt(high)}</span>
        {high !== low && <span>{fmt(low)}</span>}
      </div>
      <svg
        viewBox="0 0 400 108"
        role="img"
        aria-label={pts.map((p) => p.year + ' 年 ' + p.value + s.unit).join('，')}
      >
        {[12, 53, 94].map((v) => (
          <path className="ws-guide" key={v} d={'M 0 ' + v + ' H 400'} />
        ))}
        {segments.map((points, i) => (
          <polyline
            key={i}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            points={points.map((p) => x(p) + ',' + y(p)).join(' ')}
          />
        ))}
        {pts.map((p, i) => (
          <circle key={i} cx={x(p)} cy={y(p)} r={p.year === year ? 5 : 3} fill="currentColor">
            <title>{`${p.year} 年 · ${p.value} ${s.unit || ''}`}</title>
          </circle>
        ))}
      </svg>
      <figcaption>
        <span>{first}</span>
        <span>{s.unit}</span>
        <span>{last}</span>
      </figcaption>
    </figure>
  )
}
function Reading({ p, s }: { p: Point; s: Series }) {
  return (
    <div className="ks-row">
      <div className="ks-split">
        <strong>
          {p.year} 年　{p.value} {s.unit}
        </strong>
        <span className="ks-meta">公开于 {p.day || '未知'}</span>
      </div>
      <Evidence ids={[p.claim]} />
    </div>
  )
}
function SeriesCard({
  series: s,
  domain,
  full = false,
}: {
  series: Series
  domain?: string
  full?: boolean
}) {
  const { get, link } = usePage()
  const year = Number(get('year'))
  const chosen = s.points.find((p) => p.year === year)
  const latest = s.points.at(-1)
  return (
    <section className="ks-tile ks-stack ws-series">
      <div className="ks-split">
        <span className="ks-meta">
          {labelOf(types, s.kind)} · {s.reading.label}
        </span>
        {latest && (
          <span className="ks-meta">
            {latest.year} 年　
            <strong>
              {latest.value} {s.unit}
            </strong>
          </span>
        )}
      </div>
      <h3>
        <a data-mm-label={s.name + ' ' + s.label} href={link({ series: s.id, compare: null })}>
          {s.name}
          {s.name !== s.label ? ' · ' + s.label : ''}
        </a>
      </h3>
      {s.conditions
        .filter((c) => c !== s.name)
        .map((c, i) => (
          <p key={i} className="ks-caption">
            {c}
          </p>
        ))}
      <Chart series={s} year={year} />
      <p>{s.statement || s.reading.action}</p>
      {s.caveat && <p className="ks-caption">{s.caveat}</p>}
      {s.reasons.length > 0 && <div className="ks-caption">{s.reasons.join('。')}</div>}
      {!!year && !chosen && <span className="ks-meta">{year} 年没有独立观测。</span>}
      {chosen && !full && <Reading p={chosen} s={s} />}
      {!full ? (
        <div className="ks-split">
          <a data-mm-label="核对观测与来源" className="ks-link" href={link({ series: s.id, compare: null })}>
            核对 {s.points.length} 个观测与来源 →
          </a>
          <a
            data-mm-label="对照其他指标"
            className="ks-link"
            href={link({ series: s.id, compare: 'choose' })}
          >
            对照其他指标
          </a>
        </div>
      ) : (
        <>
          <Chips items={s.refs} />
          {s.subject.startsWith('ws.ind.') && (
            <a
              data-mm-label="查看指标定义"
              className="ks-link"
              href={worldUrl({ tab: 'trends', indicator: s.subject })}
            >
              查看指标定义与测量口径 →
            </a>
          )}
          {s.kind === 'capability' && (
            <Block<Research> method="columnWorld.research" quiet>
              {(r) => (
                <div className="ks-line">
                  {r.gaps.some((g) => g.id === s.subject) && (
                    <a
                      data-mm-label="查看关联论文与未实现条件"
                      className="ks-link"
                      href={worldUrl({ tab: 'research', part: 'papers', cap: s.subject, domain })}
                    >
                      查看关联论文与未实现条件 →
                    </a>
                  )}
                  {r.series.some((m) => m.id === s.id) && (
                    <a
                      data-mm-label="按日期核对目标值"
                      className="ks-link"
                      href={worldUrl({
                        tab: 'research',
                        part: 'conditions',
                        measure: s.subject,
                        test: s.id,
                        domain,
                      })}
                    >
                      按日期核对目标值 →
                    </a>
                  )}
                </div>
              )}
            </Block>
          )}
          <div className="ks-list">
            {s.points
              .slice()
              .reverse()
              .map((p, i) => (
                <Reading key={i} p={p} s={s} />
              ))}
          </div>
          {s.kind === 'capability' && (
            <Block<Research> method="columnWorld.research">
              {(r) => {
                const m = r.series.find((m) => m.id === s.id)
                return (
                  m && (
                    <Fold title="按公开日查看测试记录">
                      {m.notices.map((n) => (
                        <p key={n.claim_id}>{n.statement}</p>
                      ))}
                      {m.history
                        .slice()
                        .reverse()
                        .map((h) => (
                          <div className="ks-row" key={h.day}>
                            <p>
                              {h.day}　当时最佳 {h.value} {s.unit}　{h.label}
                            </p>
                            <Evidence ids={h.refs} />
                          </div>
                        ))}
                    </Fold>
                  )
                )
              }}
            </Block>
          )}
        </>
      )}
    </section>
  )
}
export function Trends({ data, domain, q }: Context) {
  const { get, link, go } = usePage()
  const batches = useBatches('Trends:filtered')
  const indicator = data.definitions.find((o) => o.id === get('indicator'))
  if (get('indicator')) {
    if (!indicator) return <Empty reset={worldUrl({ tab: 'trends' })}>当前资料中查不到这个指标定义。</Empty>
    const observations = data.series.filter((s) => s.subject === indicator.id)
    return (
      <div className="ks-section">
        <a className="ks-link" data-mm-label="技术演进" href={worldUrl({ tab: 'trends' })}>
          ← 技术演进
        </a>
        <h1>{indicator.name}</h1>
        <p>{indicator.definition}</p>
        <span className="ks-meta">
          {[indicator.territory, indicator.population, indicator.unit].filter(Boolean).join(' · ')}
        </span>
        <p>{indicator.measurement}</p>
        {indicator.source && <p className="ks-caption">数据系列 · {indicator.source}</p>}
        <Chips items={indicator.refs} />
        <h2>年度观测 · {observations.length} 组</h2>
        {observations.map((s) => (
          <SeriesLink key={s.id} series={s} />
        ))}
        {!observations.length && <p className="ks-caption">已登记测量口径，暂未收录可展示的年度序列。</p>}
      </div>
    )
  }
  const definitions =
    q && !domain ? data.definitions.filter((o) => textMatch(q, o.name, o.id, o.definition)) : []
  const subset = data.series.filter((s) => !domain || s.domains.includes(domain.id))
  const selected = subset.find((s) => s.id === get('series')),
    compare = subset.find((s) => s.id === get('compare') && s !== selected)
  const filtered = subset.filter(
    (s) =>
      (!get('kind') || get('kind') === s.kind) &&
      (!get('state') || get('state') === s.reading.kind) &&
      textMatch(q, s.id, s.subject, s.name, s.label, s.conditions, s.statement, s.protocol, s.metric),
  )
  if (get('series'))
    return (
      <div className="ks-section">
        <div className="ks-split">
          <a data-mm-label="技术演进" className="ks-link" href={link({ series: null, compare: null })}>
            ← 技术演进
          </a>
          {selected && (
            <Filter
              label="并排对照"
              value={compare?.id || ''}
              options={[
                ['', '选择另一个指标'],
                ...subset
                  .filter((s) => s !== selected)
                  .map(
                    (s) =>
                      [s.id, s.name + ' · ' + s.label + ' · ' + s.conditions.join(' ')] as [string, string],
                  ),
              ]}
              onChange={(v) => go({ compare: v })}
            />
          )}
        </div>
        {get('compare') && (
          <p className="ks-caption">两组指标各自保留时间、单位和测量口径。不同条件的数值不能直接相减。</p>
        )}
        {selected ? (
          <div className={compare ? 'ws-columns' : 'ws-detail'}>
            <SeriesCard key={selected.id} series={selected} full domain={domain?.id} />
            {compare && <SeriesCard key={compare.id} series={compare} full domain={domain?.id} />}
          </div>
        ) : (
          <Empty reset={worldUrl({ tab: 'trends' })}>未找到对应指标。</Empty>
        )}
      </div>
    )
  return (
    <>
      <div className="ks-tools">
        <Filter
          label="指标"
          value={get('kind')}
          options={[['', '全部类型'], ...Object.entries(types)]}
          onChange={(v) => go({ kind: v })}
        />
        <Filter
          label="可比性"
          value={get('state')}
          options={[
            ['', '全部状态'],
            ...new Map(data.series.map((s) => [s.reading.kind, s.reading.label])).entries(),
          ]}
          onChange={(v) => go({ state: v })}
        />
        <span className="ks-meta">
          {filtered.length} 组序列{get('year') ? ' · 定位至 ' + get('year') + ' 年' : ''}
        </span>
        <a
          data-mm-label="按研究条件查询"
          className="ks-link ks-spacer"
          href={worldUrl({ tab: 'research', part: 'conditions', domain: domain?.id })}
        >
          按研究条件查询 →
        </a>
      </div>
      <p className="ks-caption">
        折线只连接同一可比区间内的观测。独立的点表示尚不足以判断趋势。数据源为世界状态年度观测。
      </p>
      {!!definitions.length && (
        <Fold title={'相符的指标定义 · ' + definitions.length} open={!filtered.length}>
          {definitions.map((d) => (
            <a
              key={d.id}
              data-mm-label={d.name}
              className="ks-link"
              href={worldUrl({ tab: 'trends', indicator: d.id })}
            >
              {d.name} →
            </a>
          ))}
        </Fold>
      )}
      <div className="ks-grid ks-section">
        {filtered.slice(0, batches.batch * 12).map((s) => (
          <SeriesCard key={s.id} series={s} domain={domain?.id} />
        ))}
      </div>
      {!filtered.length && !definitions.length && (
        <Empty reset={worldUrl({ tab: 'trends' })}>当前范围没有对应的指标。</Empty>
      )}
      {batches.footer(Math.ceil(filtered.length / 12))}
    </>
  )
}
