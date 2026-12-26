export function parseJson(raw, fallback) {
  if (typeof raw !== 'string' || !raw.trim()) return fallback
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

const strings = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string' && s.trim()) : [])
const text = (value) => (typeof value === 'string' ? value.trim() : '')
const records = (v) => (Array.isArray(v) ? v.filter((row) => row && typeof row === 'object') : [])
const locations = (row) => strings(row?.locations).join(' · ')

export function studyDetails(raw) {
  const study = parseJson(raw, {})
  const claims = records(study?.claims)
    .map((c) => ({
      statement: text(c.statement),
      note: text(c.reality_note),
      verdict: text(c.verdict),
      locations: locations(c),
    }))
    .filter((c) => c.statement && c.note)
  const designs = records(study?.studies)
    .map((s) => ({
      n: Number.isSafeInteger(s.n) && s.n > 0 ? s.n : undefined,
      design: text(s.design),
      task: text(s.duration_and_task),
      limits: text(s.baseline_fairness_note),
      locations: locations(s),
    }))
    .filter((s) => s.design || s.task)
  const missing = records(study?.missing)
    .map((m) => ({
      title: text(m.item),
      detail: text(m.detail),
      locations: locations(m),
    }))
    .filter((m) => m.title && m.detail)
  return { claims, designs, missing, built: strings(study?.built) }
}

// Locations are section labels, not passage-level citations. Only match
// literal tokens, never prefixes (e.g. §8.4 must not match §8.41).
export function findingAt(raw, painLocator) {
  const study = parseJson(raw, {})
  const points = new Set(
    text(painLocator)
      .split(' · ')
      .map((s) => s.trim())
      .filter(Boolean),
  )
  const same = (values) => strings(values).some((v) => points.has(v.trim()))
  const findings = Array.isArray(study?.findings) ? study.findings : []
  const matching = findings.findIndex((f, i) => text(f) && same(study?.findingLocations?.[i]))
  const index = matching >= 0 ? matching : findings.findIndex((f) => text(f))
  const missing = records(study?.missing).find((m) => text(m.detail) && same(m.locations))
  return {
    painLocator: text(painLocator),
    sameSection: matching >= 0,
    finding: text(findings[index]),
    locator: strings(study?.findingLocations?.[index]).join(' · '),
    limitation: text(missing?.detail),
    limitationLocator: locations(missing),
  }
}
