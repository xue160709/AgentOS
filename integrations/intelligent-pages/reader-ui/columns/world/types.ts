export type Ref = { namespace: string; id: string; name: string }
export type Domain = {
  id: string
  label: string
  english: string
  group: string
  scope: string
  refs: Ref[]
  technologies: Ref[]
  years: { year: number; sentence: string }[]
}
export type Milestone = {
  id: string
  name: string
  start: string
  end: string
  year: number
  until?: string
  period: boolean
  ready: string
  announced?: string
  published?: string
  kind: string
  stage?: string
  domains: string[]
  claims: string[]
  refs: Ref[]
  participants: Ref[]
}
export type Point = { year: number; value: number; claim: string; day?: string }
export type Series = {
  id: string
  name: string
  subject: string
  label: string
  metric: string
  kind: string
  protocol?: string
  unit: string
  domains: string[]
  conditions: string[]
  direction: string
  reading: { kind: string; label: string; action: string }
  statement?: string
  caveat?: string
  reasons: string[]
  points: Point[]
  refs: Ref[]
  segments?: { points: { year: number; value: number }[]; statement?: string }[]
}
export type Indicator = {
  id: string
  name: string
  unit: string
  definition: string
  measurement: string
  source?: string
  population: string
  territory: string
  refs: Ref[]
}
export type Dashboard = {
  definitions: Indicator[]
  warnings: string[]
  years: { from: number; until: number }
  updated?: string
  claimCount: number
  domains: Domain[]
  events: Milestone[]
  series: Series[]
}
export type Basis = {
  events?: string[]
  claims?: string[]
  series?: { id: string; years: number[] }[]
  limitations?: string[]
  basis_note?: string
}
type Judgment = Basis & { year: number; sentence: string }
export type Yearbook = {
  note: string
  review?: string
  date?: string
  years: Judgment[]
  periods: (Basis & { from: number; until: number; headline: string; summary: string; boundary: string })[]
  status: (Basis & { dimension: string; sentence: string })[]
  pairs: { what: string; announce: string | null; deliver: string | null }[]
  observations?: (Basis & {
    sentence: string
    conditions: string
    configuration: string
    comparison_limits: string
  })[]
  limitations: string[]
}
export type Claim = {
  id: string
  day: string
  status: string
  sources: { title: string; url?: string; date?: string }[]
  locator: string
  quote: string
  text: string
}
export type Observation = {
  day: string
  first: string
  claim: string
  value: number
  label?: string
  status: string
  refs: string[]
  observed?: string
  scores: { id: string; value: number; status: string }[]
}
export type Measurement = {
  id: string
  cap: string
  protocol: string
  metric: string
  metricName: string
  bound: 'upper' | 'lower' | 'exact'
  name: string
  test: string
  unit: string
  domains: string[]
  history: Observation[]
  notices: { claim_id: string; statement: string; public_at: string }[]
}
export type Quote = { id: string; locator: string; quote: string }
export type Pilot = {
  id: string
  title: string
  scope: string
  cap: string
  protocol: string
  facets: { name: string; note: string; claims: string[] }[]
  cases: {
    name: string
    action: string
    why: string
    test: string
    stop: string
    title: string
    year: number
    doi: string
    hci?: boolean
    text: string
    refs: Quote[]
    cap: string
    protocol: string
  }[]
}
export type Gap = {
  id: string
  name: string
  coverage: string
  items: number
  papers: number
  blockers: number
  subtasks: { id: string; name: string; scope: string }[]
}
export type Criterion = {
  threshold?: string
  queries?: Record<string, string>[]
  id: string
  title: string
  scope: string
  missing: string
  status: string
  papers: number
  plan: {
    match: string
    hardware: { slug: string; part: string; form: string; name: string }[]
    any_of: {
      path: string
      all_of: { need: string; unit: string; label: string; op?: string; threshold?: number }[]
    }[]
  }
  readings: { scope: string; value: string; claims: string[] }[]
}
export type Candidate = {
  key: string
  title: string
  year: number
  doi: string
  hci?: boolean
  condition: string
  text: string
  caveat: string
  caps: string[]
  quotes: { page: number; quote: string }[]
  protocols?: Record<string, string[]>
  thresholds: {
    cap: string
    metric_id: string
    operator: string
    value: number
    unit: string
    rationale: string
    reference?: boolean
    measured_under: string
    matches_protocol?: string
  }[]
}
export type Research = {
  warnings: string[]
  asOf: string
  scope: string
  pilots: Pilot[]
  series: Measurement[]
  speech: Candidate[]
  gaps: Gap[]
  requirements: Criterion[]
  changes: {
    day: string
    type: string
    cap: string
    protocol: string
    metric: string
    before?: string
    after?: string
    refs: string[]
    limits: string[]
    impact: { papers: number; items: number }
  }[]
  context: {
    kind: string
    title: string
    day: string
    event?: string
    series?: string
    before?: number
    after?: number
    unit?: string
    claims: string[]
  }[]
  month?: { since: string; through: string; public_batches: number; historical_additions: string[] }
  summary?: { mapped: number; unmapped: number; unverified: number; blocker_unmapped: number }
}
