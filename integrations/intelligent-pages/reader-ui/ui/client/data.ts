import type { Attributes, Item, Article, BrowsePage } from './types'
import { readQuery } from '../runtime/client-query'

export function stats(): Attributes {
  return readQuery<Attributes>('data.stats', [])
}

export function issueCards(x: Attributes): Map<string, Attributes> | null {
  if (!x || x.kind !== 'report') return null
  return readQuery<Map<string, Attributes> | null>('data.issueCards', [{ id: x.id, kind: x.kind }])
}

export function citedBy(x: Attributes): Attributes[] {
  if (!x || !['case', 'product', 'tech'].includes(x.kind)) return []
  return readQuery<Attributes[]>('data.citedBy', [{ id: x.id, kind: x.kind, day: x.day }])
}

export function mentionedLater(x: Attributes): Attributes[] {
  if (!x || x.kind !== 'product') return []
  return readQuery<Attributes[]>('data.mentionedLater', [{ id: x.id, kind: x.kind, day: x.day }])
}

export function sameWebpage(x: Attributes): Attributes[] {
  if (!x || !['report', 'fresh', 'story', 'new'].includes(x.kind)) return []
  return readQuery<Attributes[]>('data.sameWebpage', [{ id: x.id, kind: x.kind, day: x.day }])
}

export function latestReports(): Item[] {
  return readQuery<Item[]>('data.latestReports', [])
}

export function recent(kind: string, n: number, day = ''): Item[] {
  return readQuery<Item[]>('data.recent', [kind, n, day])
}

export function browse(kind: string, params = {}): BrowsePage {
  return readQuery<BrowsePage>('data.browse', [kind, params])
}

export function detail(id: string): Article | null {
  return readQuery<Article | null>('data.detail', [id])
}

export function neighbours(x: Attributes): Item[] {
  if (!x || !['report', 'digest', 'weekly'].includes(x.kind)) return []
  return readQuery<Item[]>('data.neighbours', [
    { id: x.id, kind: x.kind, grp: x.grp, day: x.day, filename: x.filename },
  ])
}

export function sourceFiles(id: string): string[] {
  return readQuery<string[]>('data.sourceFiles', [id])
}

export function originalDocument(
  id: string,
  query = {},
): (Attributes & { body: string; ranges: { start: number; end: number; line: number }[] }) | null {
  return readQuery<(Attributes & { body: string; ranges: { start: number; end: number; line: number }[] }) | null>(
    'data.originalDocument',
    [id, query],
  )
}
