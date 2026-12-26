// Adapted from IntelligentOS-APP (MIT). See LICENSE in integrations/intelligent-pages.
import type { Attributes } from '../../ui/client/types'
export interface Trend extends Attributes {
  id: string
  title: string
  name: string
  tags: string[]
  refs: Attributes[]
  lens: string[]
  angles: Record<string, string>
}
export interface Atlas extends Attributes {
  changes: Map<string, Trend>
  groups: Map<string, Attributes>
  fields: Trend[]
  links: (Attributes & { a: Trend; b: Trend })[]
  trails: (Attributes & { id: string; steps: { card: Trend; after: Attributes }[] })[]
  tags: Record<string, string>
  lenses: Record<string, string>
}


export interface TopicPage extends Attributes {
  filters: Record<string, string>
  rows: Attributes[]
  sections: string[]
  materials: Record<string,string>
  series: Attributes[]
  groups: string[]
  index: Map<string, Attributes>
  page: number
  pages: number
  count: number
  total: number
  anglesCount: number
  seriesCount: number
}
export type FilterParams = Record<string,string>
