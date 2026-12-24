import { dayStart, periodStart, type RecentChat, type RecentGroup, type RecentQuery } from './cli-activity'

// Sort before paging. Each group has its own quota so one busy CLI cannot hide the others.
export function recentPage(rows: RecentChat[], query: RecentQuery, limit: number, now: number) {
  const byCli = query.sort === 'cliAsc' || query.sort === 'cliDesc'
  const cliDirection = query.sort === 'cliDesc' ? -1 : 1
  const timeDirection = query.sort === 'oldest' ? 1 : -1
  const cli = (row: RecentChat) => row.tool ?? 'AgentOS'
  const compareCli = (a: string, b: string) => cliDirection * a.localeCompare(b, 'en')
  const compare = (a: RecentChat, b: RecentChat) =>
    (byCli && compareCli(cli(a), cli(b))) || timeDirection * (a.updatedAt - b.updatedAt) || a.key.localeCompare(b.key)
  if (!query.group || query.group === 'none') {
    return { rows: rows.sort(compare).slice(0, limit), more: rows.length > limit }
  }
  const today = dayStart(now)
  const date = new Date(today)
  const yesterday = date.setDate(date.getDate() - 1)
  const week = periodStart('week', now)
  const dates = ['today', 'yesterday', 'lastWeek', 'older']
  const groups = new Map<RecentGroup, RecentChat[]>()
  for (const row of rows) {
    const key = query.group === 'cli' ? cli(row) : row.updatedAt >= today ? 'today' :
      row.updatedAt >= yesterday ? 'yesterday' : row.updatedAt >= week ? 'lastWeek' : 'older'
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  const keys = [...groups.keys()].sort((a, b) => query.group === 'cli'
    ? compareCli(a, b) : timeDirection * (dates.indexOf(b) - dates.indexOf(a)))
  return {
    rows: keys.flatMap(group => groups.get(group)!.sort(compare).slice(0, limit).map(row => ({ ...row, group }))),
    more: [...groups.values()].some(group => group.length > limit),
  }
}
