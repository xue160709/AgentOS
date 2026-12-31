import { useVoiceState, useWorkspaceVoice, voiceEdit, voiceNumber } from '../../multimodal/workspace-voice'
import { useCallback, useRef, useState } from 'react'
import { dayStart, periodStart, tokenDimensions, type ActivityPeriod, type UsageGroup } from '../../cli-activity'
import { CLI_AGENT_BACKEND_IDS } from '../../claude-chat-types'
import { useI18n } from '../../i18n/i18n'
import { backendDisplayName } from '../../model-pick'
import { formatTokens, PeriodSelect, RefreshActivity, SourceNote, useActivity } from '../activity'

function UsageRank({ title, groups }: { title: string; groups: UsageGroup[] }) {
  if (!groups.length) return null
  return (
    <div>
      <h4>{title}</h4>
      <ol>
        {groups.map((g) => (
          <li key={g.name}>
            <span title={g.name}>{g.name}</span>
            <span>{formatTokens(g.counts.total)}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

export function TokenUsageSection() {
  return window.desktop?.getTokenOverview ? <TokenUsage /> : null
}

function TokenUsage() {
  const { t, locale } = useI18n()
  const [period, setPeriod] = useState<ActivityPeriod>('week')
  const load = useCallback(
    async (force: boolean) => ({ ...(await window.desktop!.getTokenOverview!(period, force)), period }),
    [period],
  )
  const { data: result, error, refresh } = useActivity(load, true, load)
  const data = result?.period === period ? result : undefined
  const tools = data?.tools ?? {}
  const total = data?.total?.total
  const progress = data?.progress
  const now = Date.now()
  const start = periodStart(period, now) || data?.days[0]?.date || dayStart(now)
  const barCount = Math.max(1, Math.min(36, Math.round((dayStart(now) - start) / 86400000) + 1))
  const bars = Array.from({ length: barCount }, () => 0)
  const date = (n: number) => new Date(n).toLocaleDateString(locale, { month: 'short', day: 'numeric' })
  const span = Math.max(1, dayStart(now) - start)
  for (const d of data?.days ?? []) {
    const index = Math.max(0, Math.min(barCount - 1, Math.round(((d.date - start) * (barCount - 1)) / span)))
    bars[index] += d.total
  }
  const detail = useRef<HTMLDetailsElement>(null)
  const usage = useVoiceState({ period, data, error })
  useWorkspaceVoice(period, {
    usagePeriod: ([amount]) => {
      const days = voiceNumber(amount)
      const value = days === 30 ? 'month' : days === 7 ? 'week' : undefined
      return value && voiceEdit(value, () => setPeriod(value), () => usage.current.period === value &&
        usage.current.data?.period === value && !usage.current.error)
    },
    usageModels: () => {
      const node = detail.current
      return node && voiceEdit(period, () => {
        node.open = true
        node.scrollIntoView({ block: 'nearest' })
      }, () => node.open && !!node.querySelector('.usage-rank'))
    },
  }, '.usage-section')
  const peak = Math.max(1, ...bars)
  const empty = data && !data.loading && !error && !total && !data.unknown && !data.partial && !data.undated && !data.days.length
  return (
    <section className="settings-section usage-section" aria-labelledby="usage-heading" data-testid="token-overview">
      <div className="settings-section-header">
        <h2 className="settings-section-heading" id="usage-heading">
          {t('activity.usage')}
        </h2>
        <div className="usage-options">
          <PeriodSelect period={period} change={setPeriod} />
          <RefreshActivity refresh={refresh} busy={data?.loading} />
        </div>
      </div>
      {empty ? (
        <p className="settings-section-caption usage-empty" role="status">{t('settings.models.noUsage')}</p>
      ) : (
      <div className="usage-surface">
        <div className="usage-top">
          <div>
            <small>
              {t(
                data?.preview === 'partial'
                  ? 'activity.subtotal'
                  : data?.preview === 'previous'
                    ? 'activity.previousTotal'
                    : 'activity.recorded',
              )}
            </small>
            <strong data-testid="token-total">{formatTokens(total)}</strong>
          </div>
          {total && barCount > 1 ? (
            <div className="usage-trend" aria-label={t('activity.trend')}>
              <div>
                {bars.map((n, i) => (
                  <span
                    key={i}
                    style={{ height: Math.max(2, Math.round((n / peak) * 36)) }}
                    title={barCount < 36 ? date(start + i * 86400000) + ' · ' + formatTokens(n) : formatTokens(n)}
                  />
                ))}
              </div>
              <small>
                {date(start)}
                <span>{date(now)}</span>
              </small>
            </div>
          ) : null}
        </div>

        {!error && data?.loading && (
          <div className="usage-status" role="status">
            <small>{t(data.preview === 'previous' ? 'activity.updatingUsage' : 'activity.scanning')}</small>
            {progress && progress.total > 0 && (
              <>
                <progress aria-label={t('activity.scanning')} value={progress.complete} max={progress.total} />
                <small>
                  {formatTokens(progress.complete)} / {formatTokens(progress.total)}
                </small>
              </>
            )}
          </div>
        )}
        {data && (
          <details ref={detail} className="usage-detail">
            <summary data-mm-aliases="Token|Token 用量|Token usage" data-mm-label={t('activity.detail')}>{t('activity.detail')}</summary>
            <div className="usage-tools">
              {CLI_AGENT_BACKEND_IDS.map((id) => {
                const value = tools[id]?.total
                const pct = total && value !== undefined ? (value * 100) / total : undefined
                return (
                  <div key={id} data-testid={'token-' + id}>
                    <small>{backendDisplayName(id)}</small>
                    <span title={value === undefined ? t('activity.noCount') : undefined}>{formatTokens(value)}</span>
                    <div className="usage-share">
                      <i>
                        <b style={{ width: (pct ?? 0) + '%' }} />
                      </i>
                      {pct !== undefined && <small>{pct < 0.1 && pct > 0 ? '<0.1' : Number(pct.toFixed(1))}%</small>}
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="usage-table">
              <table>
                <thead>
                  <tr>
                    <th>{t('activity.tool')}</th>
                    {tokenDimensions.map((k) => (
                      <th key={k}>{t(`activity.${k}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {CLI_AGENT_BACKEND_IDS.map((id) => (
                    <tr key={id}>
                      <th>{backendDisplayName(id)}</th>
                      {tokenDimensions.map((k) => {
                        const exact = tools[id]?.[k]
                        const part = data.known[id]?.[k]
                        return (
                          <td key={k}>
                            {exact === undefined && part !== undefined
                              ? '≥ ' + formatTokens(part)
                              : formatTokens(exact)}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="usage-rank">
              <UsageRank title={t('activity.models')} groups={data.models} />
              <UsageRank title={t('activity.projects')} groups={data.projects} />
            </div>
            <p>{t('activity.explain')}</p>
            {!!data.undated && <p>{t('activity.undated', { n: formatTokens(data.undated) })}</p>}
          </details>
        )}
      </div>
      )}
      <div className="usage-foot">
        {error ? (
          <small role="alert">{t('activity.error')}</small>
        ) : (
          <SourceNote state={data && { ...data, loading: false }} />
        )}
        {!error &&
          data &&
          !data.loading &&
          (data.unknown || data.partial ? (
            <small>{t('activity.gaps', { missing: data.unknown, partial: data.partial })}</small>
          ) : !total && !empty ? (
            <small>{t('activity.noCount')}</small>
          ) : null)}
      </div>
    </section>
  )
}
