import type { Attributes } from '../client/types'
/* The break-even threshold is calculated over the individual observed
   supplements. A partial reread or a future batch need not follow this cost. */
export function compareHandoff(rows: Attributes[], checked: string[]) {
  const sum = (key: string) => rows.reduce((a, r) => a + r[key], 0)
  const base = sum('base'),
    initial = sum('events')
  const extra = rows.reduce((a, r) => a + (checked.includes(r.key) ? r.extra : 0), 0)
  const total = initial + extra,
    delta = base - total
  const fit = (costs: number[]) => {
    let remaining = base - initial,
      n = 0
    for (const cost of costs) {
      if (remaining <= cost) break
      remaining -= cost
      n++
    }
    return n
  }
  const costs = rows.map((r) => r.extra).sort((a, b) => a - b)
  return {
    base,
    total,
    extra,
    delta,
    rate: base ? ((100 * Math.abs(delta)) / base).toFixed(1) : null,
    ceiling: fit(costs),
    guaranteed: fit(costs.slice().reverse()),
  }
}
