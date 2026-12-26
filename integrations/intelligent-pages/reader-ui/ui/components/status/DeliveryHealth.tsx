import type { Attributes } from '../../client/types'
// Lightweight delivery-health normalization and panel for /status (D1).
// Server-only presentation of public operational counts/states; never reads
// private notes, context files, local absolute paths, or external APIs.

export const STATE_ORDER = ['has_results', 'confirmed_empty', 'partial', 'failed_or_unknown']

export const STATE_META: Record<
  string,
  { label: string; short: string; color: string; bg: string; desc: string }
> = {
  has_results: {
    label: '有结果',
    short: '有结果',
    color: 'var(--color-token-success-foreground)',
    bg: 'var(--color-token-success-background)',
    desc: '已通过校验且包含非空条目',
  },
  confirmed_empty: {
    label: '确认无结果',
    short: '无结果',
    color: 'var(--color-token-text-secondary)',
    bg: 'var(--color-token-main-surface-tertiary)',
    desc: '已核对当天确无该类材料，不属于失败',
  },
  partial: {
    label: '部分',
    short: '部分',
    color: 'var(--color-token-warning-foreground)',
    bg: 'var(--color-token-warning-background)',
    desc: '已通过校验但存在未覆盖、降级或部分源未齐',
  },
  failed_or_unknown: {
    label: '失败 / 未知',
    short: '失败/未知',
    color: 'var(--color-token-danger-foreground)',
    bg: 'var(--color-token-danger-background)',
    desc: '校验未通过、运行失败或尚无交付记录',
  },
}

const ABS_PATH = /(?:\/(?:Users|home|private|var|tmp)\/[^\s，；。]+|[A-Za-z]:\\[^\s，；。]+)/g
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const VER_RE = /^[a-f0-9]{6,64}$/i

const safeText = (value: unknown, max = 96) => {
  if (typeof value !== 'string') return ''
  const cleaned = value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(ABS_PATH, '')
    .trim()
  return cleaned.length <= max ? cleaned : cleaned.slice(0, max - 1) + '…'
}

const safeInt = (n: unknown) => (Number.isFinite(Number(n)) && Number(n) >= 0 ? Math.floor(Number(n)) : 0)
const safeState = (s: unknown) => (typeof s === 'string' && Object.hasOwn(STATE_META, s) ? s : 'failed_or_unknown')
const safeDate = (d: unknown) => (typeof d === 'string' && DATE_RE.test(d) ? d : null)
const safeVer = (v: unknown) => (typeof v === 'string' && VER_RE.test(v) ? v.slice(0, 12) : null)

export function normalizeDeliveryHealth(raw: Attributes | null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const counts = Object.fromEntries(STATE_ORDER.map((k) => [k, safeInt(raw.counts?.[k])]))
  const sources = Array.isArray(raw.sources)
    ? raw.sources.slice(0, 10).map((row) => {
        const state = safeState(row?.state)
        return {
          key: safeText(row?.key, 24) || 'source',
          label: safeText(row?.label, 24) || safeText(row?.key, 24) || '未知栏目',
          date: safeDate(row?.date),
          state,
          unknown: row?.unknown === true,
          checked: row?.checked === true,
          itemsCount: safeInt(row?.items_count),
          version: safeVer(row?.version),
          retainedLastGood: row?.retained_last_good === true,
          lastGoodDate: safeDate(row?.last_good_date),
          lastGoodVersion: safeVer(row?.last_good_version),
          limitationsCount: safeInt(row?.limitations_count),
          uncoveredCount: safeInt(row?.uncovered_count),
          staleCache: row?.stale_cache === true,
          summary: safeText(row?.summary, 96),
        }
      })
    : []
  const recentDays = Array.isArray(raw.recent_days)
    ? raw.recent_days
        .slice(0, 7)
        .map((day) => ({
          date: safeDate(day?.date),
          state: safeState(day?.state),
          counts: Object.fromEntries(STATE_ORDER.map((k) => [k, safeInt(day?.counts?.[k])])),
          sources:
            day?.sources && typeof day.sources === 'object'
              ? Object.fromEntries(
                  Object.entries(day.sources)
                    .slice(0, 10)
                    .map(([k, v]) => [safeText(k, 24), safeState(v)]),
                )
              : {},
        }))
        .filter((d) => d.date)
    : []
  const syncError =
    typeof raw.sync_error === 'string' && /^[A-Za-z0-9_.-]{1,48}$/.test(raw.sync_error) ? raw.sync_error : null
  return {
    latestDate: safeDate(raw.latest_date),
    overallState: safeState(raw.overall_state),
    unknown: Boolean(raw.unknown),
    syncError,
    counts,
    sources,
    recentDays,
  }
}

function Badge({ state, unknown = false, short = false }: { state: string; unknown?: boolean; short?: boolean }) {
  const meta = STATE_META[state] || STATE_META.failed_or_unknown
  const text = state === 'failed_or_unknown' && unknown ? '未知' : short ? meta.short : meta.label
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '1px 8px',
        borderRadius: 4,
        fontSize: 12,
        fontWeight: 600,
        color: meta.color,
        background: meta.bg,
        border: '1px solid color-mix(in oklab, currentColor 22%, transparent)',
        whiteSpace: 'nowrap',
      }}
    >
      {text}
    </span>
  )
}

export function DeliveryHealthPanel({ health }: { health: Attributes | null }) {
  const data = normalizeDeliveryHealth(health)
  if (!data) {
    return (
      <div className="notice">
        <b>交付健康快照暂缺</b>
        <p>
          当前资料中没有可用的交付健康记录。可在运行日历查看已有回执。
        </p>
      </div>
    )
  }
  const topLabel = data.latestDate ? `${data.latestDate} 交付快照` : '交付健康快照'
  return (
    <section aria-label="交付健康快照" style={{ margin: '24px 0' }}>
      <h2>交付健康</h2>
      <div className="notice">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', marginBottom: 8 }}>
          <b>{topLabel}</b>
          <Badge state={data.overallState} unknown={data.unknown} />
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 18px', fontSize: 13 }}>
          {STATE_ORDER.map((k) => (
            <span key={k}>
              <b style={{ color: STATE_META[k].color }}>{STATE_META[k].label}</b> {data.counts[k]}
            </span>
          ))}
        </div>
        <p style={{ marginTop: 8, fontSize: 13 }}>
          “确认无结果”表示已完成核对。失败或未知的栏目可能保留了上版内容。
        </p>
        {data.syncError && (
          <p style={{ marginTop: 6, fontSize: 12, color: 'var(--color-token-danger-foreground)' }}>
            来源记录的同步异常（{data.syncError}），当前显示可读取的交付快照。
          </p>
        )}
      </div>
      {data.sources.length > 0 && (
        <div style={{ overflowX: 'auto', maxWidth: '100%' }}>
          <table style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>栏目</th>
                <th>状态</th>
                <th>条目</th>
                <th>限制 / 未覆盖</th>
                <th>版本与上版保留</th>
              </tr>
            </thead>
            <tbody>
              {data.sources.map((row) => (
                <tr key={row.key}>
                  <td>
                    {row.date ? <a href={'/research?view=methods&day=' + row.date} data-mm-label={'核对' + row.label + '交付'}>{row.label} ↗</a> : <b>{row.label}</b>}
                    {row.staleCache && <div className="muted">沿用旧快照</div>}
                    {row.summary && (
                      <div className="muted" style={{ margin: '3px 0 0', fontSize: 12 }}>
                        {row.summary}
                      </div>
                    )}
                  </td>
                  <td>
                    <Badge state={row.state} unknown={row.unknown} />
                  </td>
                  <td>{row.state === 'confirmed_empty' ? '0（确认空）' : row.unknown && !row.itemsCount ? '—' : row.itemsCount}</td>
                  <td>
                    {row.limitationsCount} / {row.uncoveredCount}
                  </td>
                  <td>
                    {row.version ? <code>{row.version}</code> : '—'}
                    {row.retainedLastGood && (
                      <div style={{ fontSize: 12, color: 'var(--color-token-warning-foreground)', marginTop: 3 }}>
                        保留上版{row.lastGoodDate ? ` · ${row.lastGoodDate}` : ''}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.recentDays.length > 1 && (
        <details className="laterIssues" style={{ marginTop: 14 }}>
          <summary data-mm-label={'近' + data.recentDays.length + '日四态回看'}>
            近 {data.recentDays.length} 日四态回看
          </summary>
          <div style={{ display: 'block', overflowX: 'auto', marginTop: 8 }}>
            <table style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>日期</th>
                  <th>总态</th>
                  {data.sources.map((s) => (
                    <th key={s.key}>{s.label.replace('日报', '')}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.recentDays.map((day) => (
                  <tr key={day.date}>
                    <td><a href={'/runs?day=' + day.date} data-mm-label={'查看' + day.date + '运行'}>{day.date}</a></td>
                    <td>
                      <Badge state={day.state} short />
                    </td>
                    {data.sources.map((s) => (
                      <td key={s.key}>
                        <Badge state={day.sources[s.key] || 'failed_or_unknown'} short />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  )
}
