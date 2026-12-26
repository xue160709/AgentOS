import type { Criterion, Gap, Ref } from '../world/types'
export type Group = { id: string; name: string; scope: string; layer: string; count: number }
export type Catalog = {
  groups: Group[]
  warnings: string[]
  updated: string
  total: number
  all: number
  used: number | null
  hci: number | null
  unresolved: number
  bridges: number
  kinds: [string, number][]
  items: (Ref & { kind: string; en: string; definition: string; usage: number; hci?: number; links: number })[]
}
export type Forms = {
  items: { slug: string; id: string; category: string; form: string; count: number }[]
  total: number
}
export type Device = {
  slug: string
  id: string
  form: string
  category: string
  flow?: { title: string; steps: { part: string; action: string; explain: string; watch?: string }[] }
  parts: {
    id: string
    name: string
    group: string
    optional: boolean
    role: string
    question: string
    tradeoff: string
    note: string
    variant?: string
    components: { id: string; name: string }[]
    sources: { title: string; url: string; locator?: string }[]
    issues: { prompt: string; action: string; file_stem: string; doi?: string; hci?: boolean }[]
    papers: { file_stem: string; relation: string; note: string; doi?: string; hci?: boolean }[]
  }[]
}
export type Concept = Ref & {
  en: string
  definition: string
  aliases: string[]
  status: string
  kind: string
  source: string
  attributes: [string, unknown][]
  related: (Ref & { relation: string; reason?: string })[]
  historical: string[]
  domains: { id: string; label: string }[]
  events: { id: string; name: string; day: string; domain: string; participant: boolean }[]
  series: { id: string; name: string; label: string; test: string; domain: string }[]
  gap?: Gap
  criterion?: Criterion
  definitions: { id: string; name: string }[]
  forms?: Forms
  warnings: string[]
}
export type Activity = {
  total: number
  histogram: { month: string; n: number }[]
  warnings: string[]
  items: {
    id: string
    text: string
    current: number
    status: string
    date: string
    title: string
    url?: string
    extracted: string
    version: string
    refs: Ref[]
    quotes: string[]
    links: { id: string; title: string; kind: string }[]
  }[]
}
export type Missing = {
  id: string
  name: string
  namespace: string
  definition: string
  status: string
  date: string
  refs: Ref[]
}
type Endpoint = Ref & { missing?: boolean }
export type Graph = {
  pairs: [string, number][]
  edges: { from: Endpoint; to: Endpoint; relation: string; reason: string }[]
  total: number
}
