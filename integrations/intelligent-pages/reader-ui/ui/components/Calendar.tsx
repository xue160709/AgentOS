import { useRef } from 'react'
import { DayUses } from '../links/PublicationFeedback'
import type { Attributes } from '../client/types'
import { useReaderNavigation } from '../runtime/client-router'
import Flow, { label } from './runs/flow'
import { useReaderHost } from '../../host'
import { bulletin } from '../client/research'
import { href, route } from '../../shared/catalog.js'
import { ArrowUpRight } from 'lucide-react'

const mix = (token: string, pct: number, base = 'var(--color-token-main-surface-secondary)') =>
  `color-mix(in oklab, var(${token}) ${pct}%, ${base})`
const solid = (token: string) => mix(token, 86, 'var(--color-token-button-background)')
const deep = (token: string) => mix(token, 68, 'var(--color-token-button-background)')
const colors: Record<string, { bg: string; fg: string }> = {
  准时: { bg: solid('--color-token-success-foreground'), fg: 'var(--color-token-button-foreground)' },
  已补齐: { bg: mix('--color-token-warning-foreground', 28), fg: 'var(--color-token-text-primary)' },
  缺报: { bg: solid('--color-token-danger-foreground'), fg: 'var(--color-token-button-foreground)' },
  未核时: { bg: mix('--color-token-info-foreground', 24), fg: 'var(--color-token-text-primary)' },
  待出: { bg: mix('--color-token-warning-foreground', 14), fg: 'var(--color-token-text-primary)' },
  无记录: { bg: 'var(--color-token-main-surface-tertiary)', fg: 'var(--color-token-text-secondary)' },
}
const metrics: Record<string, string> = {
  state: '四报交付',
  failures: '正文失败',
  deferred: '正文暂缓',
  minutes: '运行耗时',
  materials: '采集量',
  calls: 'Jev 调用',
  tokens: 'Token',
  cost: '估算费用',
}
const palette = [
  { bg: 'var(--color-token-main-surface-tertiary)', fg: 'var(--color-token-text-secondary)' },
  { bg: mix('--color-token-success-foreground', 14), fg: 'var(--color-token-text-primary)' },
  { bg: mix('--color-token-success-foreground', 28), fg: 'var(--color-token-text-primary)' },
  { bg: mix('--color-token-success-foreground', 44), fg: 'var(--color-token-text-primary)' },
  { bg: solid('--color-token-success-foreground'), fg: 'var(--color-token-button-foreground)' },
  { bg: deep('--color-token-success-foreground'), fg: 'var(--color-token-button-foreground)' },
]
const alertScale = [
  { bg: 'var(--color-token-main-surface-tertiary)', fg: 'var(--color-token-text-secondary)' },
  { bg: mix('--color-token-success-foreground', 20), fg: 'var(--color-token-text-primary)' },
  { bg: mix('--color-token-warning-foreground', 22), fg: 'var(--color-token-text-primary)' },
  { bg: mix('--color-token-warning-foreground', 40), fg: 'var(--color-token-text-primary)' },
  { bg: solid('--color-token-danger-foreground'), fg: 'var(--color-token-button-foreground)' },
  { bg: deep('--color-token-danger-foreground'), fg: 'var(--color-token-button-foreground)' },
]
const num = (n: number) => (n == null ? '—' : n.toLocaleString('en-US'))
const fmt = (k: string, n: number) =>
  n == null
    ? '—'
    : k === 'minutes'
      ? Math.floor(n / 60) + '时' + (n % 60) + '分'
      : k === 'cost'
        ? '$' + num(n)
        : num(n)
const short = (a: string[] = []) => a.map((n) => n.replace('日报', '')).join('、')

function Calendar({
  days,
  index,
  select,
}: {
  days: Attributes[]
  index: number
  select: (index: number) => void
}) {
  const { settings, patch } = useReaderHost()
  const metric = Object.hasOwn(metrics, settings.metric) ? settings.metric : 'state'
  const choose = (metric: string) => patch({ metric })
  const month = days[index].date.slice(0, 7)
  const start = days.findIndex((x) => x.date.startsWith(month))
  const visible = days.filter((x) => x.date.startsWith(month))
  const end = start + visible.length
  const offset = (new Date(visible[0].date).getUTCDay() + 6) % 7
  const missing = days.filter((x) => x.state === '缺报').reverse()
  const checked = visible.filter((x) => x.checked)
  const alerts = metric === 'failures' || metric === 'deferred'
  const scale = alerts ? alertScale : palette
  const max = metric === 'state' ? 0 : Math.max(0, ...visible.map((x) => Number(x[metric]) || 0))
  return (
    <aside>
      <div className="run-row">
        <b>运行日历</b>
        <select
          data-mm-label="日历指标"
          aria-label="日历指标"
          value={metric}
          onChange={(e) => choose(e.target.value)}
        >
          {Object.entries(metrics).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      <div className="run-row run-month">
        <button
          type="button"
          data-mm-label="上个月"
          disabled={!start}
          aria-label="上个月"
          onClick={() => select(start - 1)}
        >
          ‹
        </button>
        <select aria-label="月份" data-mm-label="月份" value={month} onChange={e => {
          const first = days.findIndex(item => item.date.startsWith(e.target.value))
          if (first >= 0) select(first)
        }}>
          {Array.from(new Set<string>(days.map(day => day.date.slice(0, 7)))).map(key =>
            <option key={key} value={key}>{key.slice(0, 4)} 年 {+key.slice(-2)} 月</option>)}
        </select>
        <button
          type="button"
          data-mm-label="下个月"
          disabled={end === days.length}
          aria-label="下个月"
          onClick={() => select(end)}
        >
          ›
        </button>
      </div>
      <div className="run-grid">
        {Array.from('一二三四五六日').map((s) => (
          <small key={s}>{s}</small>
        ))}
        {visible.map((x, i) => {
          const n = x[metric],
            level =
              n == null
                ? 0
                : alerts && n > 0
                  ? Math.min(5, 2 + Math.floor((4 * n) / max))
                  : Math.min(5, 1 + Math.floor((5 * n) / (max || 1)))
          const swatch = metric === 'state' ? colors[x.state] || colors['无记录'] : scale[level]
          const tip =
            x.date +
            ' · ' +
            (metric === 'state' ? x.state : metrics[metric] + ' ' + fmt(metric, n)) +
            (x.state !== '无记录' && x.missing?.length ? ' · 缺 ' + short(x.missing) : '')
          return (
            <button
              type="button"
              data-mm-label={tip}
              key={x.date}
              style={{ gridColumn: i && +visible[i-1].date.slice(-2) + 1 === +x.date.slice(-2) ? undefined : (i ? (new Date(x.date).getUTCDay() + 6) % 7 : offset) + 1, background: swatch.bg, color: swatch.fg }}
              title={tip}
              aria-label={tip}
              aria-pressed={start + i === index}
              onClick={() => select(start + i)}
            >
              {+x.date.slice(-2)}
            </button>
          )
        })}
      </div>
      <div className="run-key">
        {metric === 'state' ? (
          Object.entries(colors).map(([s, c]) => (
            <span key={s}>
              <i style={{ background: c.bg }} />
              {s}
            </span>
          ))
        ) : (
          <>
            <span>
              <i style={{ background: scale[0].bg }} />
              无数据
            </span>
            0{' '}
            {scale.slice(1).map((c, idx) => (
              <i key={idx} style={{ background: c.bg }} />
            ))}
            {fmt(metric, max)}
          </>
        )}
      </div>
      <p>
        本月晨检 {checked.length} 天，四报准时 {checked.filter((x) => Array.isArray(x.late) && !x.late.length).length} 天
      </p>
      <details className="run-missing">
        <summary data-mm-label="历史缺报">
          历史缺报 · {missing.length} 天，{missing.reduce((n, x) => n + (x.missing?.length || 0), 0)} 份
        </summary>
        {missing.map((x) => (
          <button
            type="button"
            data-mm-label={'查看 ' + x.date + ' 缺报'}
            key={x.date}
            onClick={() => select(days.indexOf(x))}
          >
            {x.date}　{short(x.missing)}
          </button>
        ))}
      </details>
    </aside>
  )
}

export default function Dashboard({ days, selectedDay }: { days: Attributes[]; selectedDay: string }) {
  const nav = useReaderNavigation()
  const { sourceSelector } = useReaderHost()
  const detailRef = useRef<HTMLDivElement>(null)
  const selected = days.findIndex((x) => x.date === selectedDay)
  const mostRecent = days.reduce((latest, day, i) => (day.state !== '无记录' ? i : latest), -1)
  const fallback = mostRecent >= 0 ? mostRecent : days.length - 1
  const index = selected < 0 ? fallback : selected
  const d = days[index]
  // 统计库和报告索引可独立同步，缺少统计时仍应保留这一天的报告入口。
  const reports = bulletin(d.date)
  const canRead = reports.some(r => r.id || r.local)
  function select(i: number) {
    if (i < 0 || i >= days.length) return
    const detail = detailRef.current
    const pane = detail?.closest('.agentos-reader')
    if (detail && pane && detail.getBoundingClientRect().top < pane.getBoundingClientRect().top) {
      detail.scrollIntoView({ block: 'start', behavior: 'instant' })
    }
    nav.replace('/runs?day=' + days[i].date)
  }
  const stats = [
    ['运行耗时', fmt('minutes', d.minutes)],
    ['采集材料', num(d.materials)],
    ['正文失败', num(d.failures)],
    ['正文暂缓', num(d.deferred)],
    ['Token', num(d.tokens)],
    ['估算费用', fmt('cost', d.cost)],
  ]
  return (
    <div className="runbook">
      <Calendar days={days} index={index} select={select} />
      <div id="run-detail" ref={detailRef}>
        {selectedDay && selected < 0 && <p role="status">所选日期不在统计范围内，已显示最近一天。</p>}
        {!selectedDay && index !== days.length - 1 && (
          <p className="run-as-of" role="status">
            今天暂无运行记录，以下为最近一次运行。
          </p>
        )}
        <div className="run-row">
          <h1>
            {+d.date.slice(5, 7)} 月 {+d.date.slice(-2)} 日{' '}
            <small>星期{'日一二三四五六'[new Date(d.date).getUTCDay()]}</small>
          </h1>
          <div className="run-actions">
            {sourceSelector}
            <button
              type="button"
              data-mm-label="前一天"
              disabled={!index}
              aria-label="前一天"
              onClick={() => select(index - 1)}
            >
              前一天
            </button>
            <button type="button" data-mm-label="今天" onClick={() => select(days.length - 1)}>
              今天
            </button>
            <button
              type="button"
              data-mm-label="后一天"
              disabled={index === days.length - 1}
              aria-label="后一天"
              onClick={() => select(index + 1)}
            >
              后一天
            </button>
          </div>
        </div>
        <div className="run-meta">
          {d.start ? d.start + ' – ' + d.end + '　日任务' + label(d.run) : '无日任务调度回执'}
          {d.updated && '　·　同步于 ' + d.updated.slice(5, 16).replace('T', ' ')}
          {canRead && (
            <a data-mm-label={'查看 ' + d.date + ' 选读'} href={'/?day=' + d.date}>
              当日选读 <ArrowUpRight size={13} />
            </a>
          )}
        </div>
        <DayUses day={d.date} key={d.date}/>
        {d.invalid && <p className="notice" role="status">这一天的统计记录无法解析，其他日期仍可查看。</p>}
        {d.state === '无记录' ? (
          <p>
            {!d.invalid && '这一天还没有运行记录。'}
            {canRead && <a data-mm-label="查看当日报告" href={href('/library/report', {day:d.date})}>查看当日报告 →</a>}{' '}
            <a data-mm-label="查看当日回执" href={href('/research', {view:'methods', day:d.date})}>核对当日交付 →</a>{' '}
            {mostRecent >= 0 && (
              <button type="button" className="run-recent" data-mm-label="回到最近运行" onClick={() => select(mostRecent)}>
                回到 {days[mostRecent].date} 的运行记录
              </button>
            )}
          </p>
        ) : (
          <>
            <div className="run-stats">
              {stats.map(([k, v]) => (
                <div key={k}>
                  <small>{k}</small>
                  <b className={k === '正文失败' && d.failures ? 'run-warn' : ''}>{v}</b>
                </div>
              ))}
            </div>
            <section>
              <div className="run-row">
                <h2>日报交付 · {d.state}</h2>
                <a data-mm-label="查看当日回执" href={'/research?view=methods&day=' + d.date}>
                  查看当日回执 ↗
                </a>
              </div>
              <div className="run-files">
                {(d.files || []).map((f: Attributes) => {
                  const report = reports.find((r) => r.day === d.date && r.grp === f.name)
                  const state = report?.state
                  return (
                    <div key={f.name}>
                      <b>{f.name}</b>
                      <span className={!f.exists ? 'run-warn' : f.ok === false ? 'run-late' : ''}>
                        {!f.exists
                          ? '未见文件'
                          : f.ok
                            ? f.at || '通过'
                            : f.ok === false
                              ? '已补齐'
                              : '已有文件'}
                      </span>
                      <small>{f.ok == null ? '无晨检记录' : f.ok ? '晨检通过' : '晨检未通过'}</small>
                      {report?.id ? (
                        <a data-mm-label={'阅读 ' + d.date + ' ' + f.name} href={route(report.id)}>
                          {state === 'archive'
                            ? '存档 · 版本待核'
                            : state === 'partial'
                              ? '阅读 · 部分覆盖'
                              : state === 'confirmed_empty'
                                ? '查看空报'
                                : '阅读日报'}{' '}
                          <ArrowUpRight size={13} />
                        </a>
                      ) : (
                        state === 'ambiguous' ?
                          <a data-mm-label={'核对同日版本 ' + f.name} href={href('/library/report', { group:f.name, day:d.date })}>核对同日版本</a>
                          : report?.local ?
                            <a data-mm-label={'阅读原稿 ' + f.name} href={href('/library/report', { view:'local', issue:report.local })}>
                              原稿 · 待核版
                            </a>
                            : f.exists && <small>{state === 'awaiting_index' ? '正文待索引' : '暂无可读版本'}</small>
                      )}
                    </div>
                  )
                })}
              </div>
              {d.stuck && <p>09:00 晨检时卡在「{label(d.stuck)}」。</p>}
            </section>
            <Flow day={d} />
            <section>
              <h2>用量明细</h2>
              <div className="run-usage">
                {[
                  ['Jev 调用', d.calls],
                  ['正文尝试', d.attempts],
                  ['输入含写缓存', d.input],
                  ['输出 Token', d.output],
                  ['读缓存', d.hits],
                ].map(([k, v]) => (
                  <div key={k}>
                    <small>{k}</small>
                    <b>{num(v)}</b>
                  </div>
                ))}
              </div>
              <p>
                {d.agents
                  ? '共 ' + d.agents + ' 份代理摘要，' + d.count + ' 份有用量，' + d.priced + ' 份有估价。'
                  : '未见代理摘要。'}
                Token 合计不含读缓存，估价不代表实际扣款。
              </p>
            </section>
          </>
        )}
        <details>
          <summary data-mm-label="统计说明">统计说明</summary>
          <p>
            北京时间 09:00
            起五分钟内首次完整检查为晨检。文件按最近同步核对，未重新校验内容。耗时按当天最后启动且有回执的日任务计算，包含等待。横线表示无记录。日历最多展示
            365 天。
          </p>
        </details>
      </div>
    </div>
  )
}
