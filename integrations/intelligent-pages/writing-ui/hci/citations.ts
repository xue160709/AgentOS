import { useSyncExternalStore } from 'react'
import { onPageReset } from '../bridge'

// Kept for the current window only. Never append to a user's document on navigation.
export type Citation = { doi: string; title: string; authors: string[]; venue: string; year: number }
let entries: readonly Citation[] = []
const listeners = new Set<() => void>()
onPageReset(() => {
  entries = []
  listeners.clear()
})
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const current = () => entries
export const useCitations = () => useSyncExternalStore(subscribe, current, current)
export function citationUrl(doi: string) {
  if (!/^10\.\d{4,9}\/[^\s?#\\]+$/iu.test(doi)) return ''
  return 'https://doi.org/' + doi
}
export function citationText(c: Citation) {
  const authors = c.authors.length > 3 ? c.authors[0] + ' et al.' : c.authors.join(', ')
  return [authors, c.title, [c.venue, c.year].filter(Boolean).join(' ')].filter(Boolean).join(' · ')
}
export function toggleCitation(c: Citation) {
  if (!citationUrl(c.doi) || !c.title) return
  const key = c.doi.toLowerCase()
  const rest = entries.filter((t) => t.doi.toLowerCase() !== key)
  entries = rest.length !== entries.length ? rest : [c, ...entries]
  listeners.forEach((fn) => fn())
}
