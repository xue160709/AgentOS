export const iso = (day: unknown): day is string => {
  if (typeof day !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(day)) return false
  const date = new Date(day)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day
}
export const localDay = (d: unknown) => {
  const ms = typeof d === 'string' ? Date.parse(d) : NaN
  return Number.isFinite(ms) ? new Date(ms + 28800000).toISOString().slice(0, 10) : ''
}

export const dateKey = () => localDay(new Date().toISOString())
