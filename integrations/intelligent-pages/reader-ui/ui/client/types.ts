/** Per-edition metadata can be extended by newAgentOS without a desktop release. */
export type Attributes = Record<string, any>
export type Params = Record<string, string | string[]>
export type ViewProps = { params: Record<string, string>; searchParams: Params }
export type Fields = Record<string, unknown>
export interface Item extends Attributes {
  id: string
  kind: string
  title: string
  day: string
  grp: string
  lead: string
  reason?: string
}
export interface LinkItem extends Item {
  reason: string
  weight: number
  ord: number
}
export interface Material extends Attributes {
  path: string
  ref?: string
  sha256: string
}
export interface Evidence extends Attributes {
  material: Material
  line: number
}
export interface Article extends Item {
  links: LinkItem[]
  materials: Material[]
  md: string
  blocks: { title: string; body: string; quote: string; url: string; meta: string }[]
  angles: { name: string; plan: string }[]
}
export interface BrowsePage extends Attributes {
  notes?: {
    books?: { title: string; author: string; n: number; latest: string }[]
    title?: string
    chapter?: string
    chapters?: { name: string; n: number }[]
  }
  rows: Item[]
  tab: string
  buckets: Record<string, string[]> | null
  scope: string
  facet: string
  lens: string
  tag: string
  atlas: Attributes | null
  page: number
  pages: number
  q: string
  group: string
  day: string
  count: number
  latestDay?: string | null
  undated?: number
  suggestions?: { key: string; label: string; n: number }[]
  groups: { grp: string; n: number }[]
  scopes: { kind: string; n: number }[]
  periods: { day: string; n: number }[]
}
export interface DailyEntry extends Attributes {
  id: string
  text: string
  claims: { id: string; version: number; now: Attributes }[]
  questions: Attributes[]
}
