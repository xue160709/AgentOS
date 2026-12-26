import { LocalForm } from '../../../../writing-ui/writing/ui/Controls'
import { checkMeasurement, validDay } from '../chronology'
import type { Measurement, Research, Gap } from '../types'
import { Empty, Evidence, Filter, Fold, fmt, usePage, worldUrl } from './shared'

function Result({
  series: s,
  at,
  op,
  goal,
  gap,
}: {
  series: Measurement
  at: string
  op: string
  goal: string
  gap?: Gap
}) {
  const { link } = usePage()
  const { latest, history, verdict, first, notices } = checkMeasurement(s, at, op, goal)
  const records = history.filter((h) => h.day === h.first)
  const max = Math.max(1, ...records.map((h) => Math.abs(h.value)))
  return (
    <div className="ks-stack">
      <div className="ws-columns">
        <div className="ks-stack" aria-live="polite">
          <h3>
            {s.metricName} · {verdict}
          </h3>
          {latest && (
            <>
              <p className="ks-line">
                <strong>
                  {fmt(latest.value)} {s.unit}
                </strong>
                {latest.label && <span>{latest.label}</span>}
              </p>
              <span className="ks-meta">
                截至 {at} · 该成绩最早可查于 {latest.first}
                {latest.status !== 'checked' && ' · 待核对'}
              </span>
              <p className="ks-caption">
                {s.bound === 'lower'
                  ? '这里显示已收录的最高成绩，更高的成绩可能尚未收录。'
                  : s.bound === 'upper'
                    ? '这里显示已收录的最低数值，更低的数值可能尚未收录。'
                    : ''}
                {goal && '目标为 ' + (op === '>=' ? '≥' : '≤') + ' ' + goal + ' ' + s.unit + '。'}
                仅用于本协议，原任务的其他条件仍需核对。
              </p>
              {first && <p>已核对的记录中，首次达标日期为 {first}。</p>}
              {notices.map((n, i) => (
                <p key={i} className="ks-caption">
                  {n.statement}
                </p>
              ))}
              <Evidence ids={[latest.claim]} label="查看本次测量依据" />
            </>
          )}
          {!latest && <p className="ks-caption">缺少记录时，无法判断当时能否做到。</p>}
          <div className="ks-line">
            {gap && (
              <a
                data-mm-label="关联论文"
                className="ks-link"
                href={worldUrl({ tab: 'research', part: 'papers', cap: gap.id })}
              >
                关联论文 · {gap.papers} 篇 →
              </a>
            )}
            <a data-mm-label="完整演进" className="ks-link" href={worldUrl({ tab: 'trends', series: s.id })}>
              完整演进 →
            </a>
          </div>
        </div>
        {!!records.length && (
          <div className="ks-stack">
            <h3>已公开的最佳成绩</h3>
            {records.map((h) => (
              <a
                data-mm-label={'回到 ' + h.day}
                key={h.day}
                href={link({ at: h.day })}
                className="ws-record"
                title={'回到 ' + h.day}
              >
                <span>{h.day}</span>
                <span>
                  <i style={{ width: (Math.abs(h.value) / max) * 100 + '%' }} />
                </span>
                <strong>
                  {fmt(h.value)} {s.unit}
                </strong>
              </a>
            ))}
            <span className="ks-meta">选日期可回到当日，条长按数值大小绘制。</span>
          </div>
        )}
      </div>
      {!!history.length && (
        <Fold title={'同协议全部测量 · ' + history.reduce((n, h) => n + h.scores.length, 0) + ' 条'}>
          {history
            .slice()
            .reverse()
            .map((h) => (
              <div className="ks-row" key={h.day}>
                <p>
                  {h.day}　{h.scores.map((e) => e.value + ' ' + s.unit).join(' / ')}
                </p>
                <Evidence ids={h.scores.map((e) => e.id)} />
              </div>
            ))}
        </Fold>
      )}
    </div>
  )
}

export function Lookup({ research: r, domain, gaps }: { research: Research; domain?: string; gaps: Gap[] }) {
  const { get, go, link } = usePage()
  const series = r.series.filter((s) => !domain || s.domains.includes(domain))
  const caps = new Map([
    ...series.map((s) => [s.cap, s.name] as const),
    ...gaps.map((g) => [g.id, g.name] as const),
  ])
  if (!caps.size) return <Empty>这个领域暂时没有可查询的能力。</Empty>
  const cap = get('measure') || series[0]?.cap || gaps[0].id
  const choices = series.filter((m) => m.cap === cap)
  const s = get('test') ? choices.find((m) => m.id === get('test')) : choices[0]
  const gap = gaps.find((g) => g.id === cap)
  const op = get('op') === '<=' ? '<=' : get('op') === '>=' ? '>=' : s?.bound === 'upper' ? '<=' : '>='
  const goal = get('goal'),
    at = get('at') || r.asOf
  return (
    <section className="ks-section ks-tile ws-lookup">
      <div className="ks-split">
        <h2>按日期核对目标值</h2>
        <a
          data-mm-label="重置"
          className="ks-link"
          href={worldUrl({ tab: 'research', part: 'conditions', domain })}
        >
          重置
        </a>
      </div>
      <div className="ks-line">
        <Filter
          label="技术能力"
          value={cap}
          options={[...caps]}
          onChange={(measure) => go({ measure, test: null, goal: null, op: null })}
        />
        {!!choices.length && (
          <Filter
            label="评测协议"
            value={s?.id || ''}
            options={choices.map((m) => [m.id, m.test + ' · ' + m.metricName])}
            onChange={(test) => go({ test, goal: null, op: null })}
          />
        )}
      </div>
      {s ? (
        <>
          <LocalForm
            key={JSON.stringify([s.id, at, op, goal])}
            className="ks-line"
            onSubmit={(e) => {
              e.preventDefault()
              const form = new FormData(e.currentTarget)
              go({
                measure: cap,
                test: s.id,
                at: String(form.get('at')),
                op: String(form.get('op')),
                goal: String(form.get('goal')),
              })
            }}
          >
            <label className="ks-filter">
              <span>截至</span>
              <input
                data-mm-label="截至日期"
                name="at"
                type="date"
                aria-label="截至日期"
                defaultValue={at}
                min="2010-01-01"
                max={r.asOf}
                required
              />
            </label>
            <label className="ks-filter">
              <span>目标</span>
              <select data-mm-label="比较方式" name="op" defaultValue={op} aria-label="比较方式">
                <option value=">=">至少 ≥</option>
                <option value="<=">至多 ≤</option>
              </select>
              <input
                data-mm-label="目标值"
                type="number"
                aria-label="目标值"
                step="any"
                name="goal"
                placeholder="仅看测量"
                defaultValue={goal}
              />
              <span>{s.unit}</span>
            </label>
            <button data-mm-label="核对条件" type="submit" className="ks-btn">
              核对条件
            </button>
          </LocalForm>
          {validDay(at, r.asOf) && (!goal || Number.isFinite(Number(goal))) ? (
            <Result series={s} gap={gap} at={at} op={op} goal={goal} />
          ) : (
            <Empty>请选择资料范围内的有效日期和数值。</Empty>
          )}
        </>
      ) : (
        <>
          <p>该能力尚无对应的直接测量。子任务的结果仅供参考。</p>
          {gap?.subtasks
            .filter((t) => caps.has(t.id))
            .map((t) => (
              <a
                data-mm-label={t.name}
                className="ks-link"
                key={t.id}
                href={link({ measure: t.id, test: null, goal: null, op: null })}
              >
                {t.name} →
              </a>
            ))}
        </>
      )}
    </section>
  )
}
