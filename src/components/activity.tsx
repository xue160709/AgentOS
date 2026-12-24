import { useEffect, useRef, useState } from 'react'
import type { ActivityPeriod, ActivityState, Tokens } from '../cli-activity'
import { periods, tokenDimensions } from '../cli-activity'
import { useI18n } from '../i18n/i18n'
import { backendDisplayName } from '../model-pick'
import { IconInline } from '../icon-inline'

export function formatTokens(v?: number) {
  return v === undefined ? '—' : v.toLocaleString('en-US')
}

export function TokenNumber({ value }: { value: Tokens }) {
  const { t } = useI18n()
  const description = tokenDimensions
    .filter((key) => value[key] !== undefined)
    .map((key) => t(`activity.${key}`) + ' ' + formatTokens(value[key]))
    .join(' · ')
  return (
    <span className="token-number" title={description || undefined}>
      {formatTokens(value.total)} Token
    </span>
  )
}

export function PeriodSelect({ period, change }: { period: ActivityPeriod; change: (period: ActivityPeriod) => void }) {
  const { t } = useI18n()
  return (
    <select
      value={period}
      aria-label={t('activity.period')}
      data-mm-label={t('activity.period')}
      onChange={(e) => change(e.target.value as ActivityPeriod)}
    >
      {periods.map((p) => (
        <option key={p} value={p}>
          {t(`activity.${p}`)}
        </option>
      ))}
    </select>
  )
}
export function RefreshActivity({ refresh, busy }: { refresh: () => void; busy?: boolean }) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      className="app-sidebar-section-action"
      data-mm-label={t('activity.refresh')}
      title={t('activity.refresh')}
      aria-label={t('activity.refresh')}
      disabled={busy}
      onClick={refresh}
    >
      <IconInline name="refresh" />
    </button>
  )
}

export function SourceNote({ state }: { state?: ActivityState }) {
  const { t } = useI18n()
  if (!state) return null
  return (
    <>
      {state.loading && (
        <small role="status">
          {t('activity.scanning')}
          {state.progress &&
            state.progress.total > 0 &&
            ' ' + formatTokens(state.progress.complete) + ' / ' + formatTokens(state.progress.total)}
        </small>
      )}
      {!!state.unavailable.length && (
        <small>{t('activity.unavailable', { tools: state.unavailable.map(backendDisplayName).join(' · ') })}</small>
      )}
    </>
  )
}

// 轮次只在完成时通知一次。索引构建时短暂轮询，参数变化或卸载后废弃上一次结果。
export function useActivity<T extends ActivityState>(load: (force: boolean) => Promise<T>, enabled = true, interactiveQuery?: object) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState(false)
  const [revision, notify] = useState(0)
  const forceRefresh = useRef(false)
  const lastQuery = useRef<object | undefined>(undefined)
  useEffect(() => {
    const focus = () => notify((n) => n + 1)
    window.addEventListener('focus', focus)
    return () => window.removeEventListener('focus', focus)
  }, [])
  useEffect(() => window.desktop?.onActivityChanged?.(() => notify((n) => n + 1)), [])
  useEffect(() => {
    if (!enabled) {
      lastQuery.current = undefined
      return
    }
    // Only explicit navigation skips the normal debounce for background updates.
    const delay = interactiveQuery && interactiveQuery !== lastQuery.current ? 35 : 150
    let ignore = false
    let timer: number
    setError(false)
    async function read(force = false) {
      try {
        const result = await load(force)
        if (ignore) return
        setData(result)
        if (result.loading) timer = window.setTimeout(() => void read(), 1100)
      } catch {
        if (!ignore) setError(true)
      }
    }
    timer = window.setTimeout(() => {
      lastQuery.current = interactiveQuery
      const force = forceRefresh.current
      forceRefresh.current = false
      void read(force)
    }, delay)
    return () => {
      ignore = true
      window.clearTimeout(timer)
    }
  }, [load, revision, enabled, interactiveQuery])
  return {
    data,
    error,
    refresh: () => {
      forceRefresh.current = true
      notify((n) => n + 1)
    },
  }
}
