import type { Measurement, Milestone } from './types'

export function availability(event: Milestone, month: string) {
  if (event.ready && event.ready <= month)
    return event.published && event.published <= month ? 'known' : 'later'
  if (event.start && event.start.slice(0, 7) > month && event.announced && event.announced <= month)
    return 'announced'
  return 'unknown'
}

export function dayEnd(date: string) {
  if (/^\d{4}$/.test(date)) return date + '-12-31'
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(date))
    return new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(-2)), 0)).toISOString().slice(0, 10)
  return date?.slice(0, 10) || '9999-12-31'
}
export function validDay(date: string, last: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(date) &&
    date >= '2010-01-01' &&
    date <= last &&
    Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date
  )
}

// A recorded maximum is a lower bound for the attainable maximum. A
// recorded minimum is an upper bound. Failing to cross a bound is inconclusive.
export function threshold(value: number, op: string, goal: string, bound: Measurement['bound']) {
  if (!goal.trim() || !Number.isFinite(Number(goal)) || !Number.isFinite(value)) return null
  const n = Number(goal)
  if (bound === 'lower') return op === '>=' ? (value >= n ? true : null) : value > n ? false : null
  if (bound === 'upper') return op === '<=' ? (value <= n ? true : null) : value < n ? false : null
  return op === '>=' ? value >= n : value <= n
}
export function checkMeasurement(s: Measurement, at: string, op: string, goal: string) {
  const history = s.history.filter((h) => h.day <= at)
  const latest = history.at(-1)
  const result = latest && threshold(latest.value, op, goal, s.bound)
  const verdict = !latest
    ? '未知，所选日期前没有公开测量'
    : !goal
      ? '仅查看测量'
      : latest.status !== 'checked'
        ? '待核对，仅作数值参考'
        : result === null
          ? '现有记录不足以判断'
          : result
            ? '达到目标值'
            : '未达到目标值'
  const first =
    result && latest?.status === 'checked'
      ? history.find((h) =>
          h.scores.some((e) => e.status === 'checked' && threshold(e.value, op, goal, s.bound)),
        )?.day
      : undefined
  return { history, latest, verdict, first, notices: s.notices.filter((n) => dayEnd(n.public_at) <= at) }
}
