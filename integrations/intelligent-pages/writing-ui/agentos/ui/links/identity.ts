import { useMemo } from 'react'
import { useResolved } from './client'
import { useShelf } from './store'
import { pinKey, refKey, samePin, type Pin, type Target } from './types'

// A hash alone cannot identify a record: two different rows may have identical
// contents. Ask the worker about old ids, and allow a reverse link only if it
// resolved the old record unambiguously to the row currently being displayed.
export function useLocalPins(target: Target) {
  const shelf = useShelf()
  const pins = useMemo(() => {
    const all = [
      ...shelf.materials,
      ...shelf.uses.map((u) => u.pin),
      ...shelf.relations.flatMap((r) => [r.from, r.to]),
      ...shelf.posts.flatMap((p) => p.sources),
    ]
    return [...new Map(all.map((p) => [pinKey(p), p])).values()]
  }, [shelf])
  const related = pins.filter(
    (p) =>
      p.space === target.space &&
      (target.hash
        ? p.hash === target.hash && (target.space === 'read' || refKey(p) === refKey(target))
        : p.id === target.id ||
          (target.space === 'read' &&
            p.kind === target.kind &&
            p.title === target.title &&
            p.day === target.day)),
  )
  const otherIds = related.filter((p) => p.space === 'read' && p.id !== target.id)
  const lookup = !target.hash && related.length ? [target, ...otherIds] : otherIds
  const { result, failed, retry } = useResolved(lookup)
  const current = target.hash ? (target as Pin) : result?.[0]?.pin
  const keys = new Set<string>()
  if (current) {
    keys.add(pinKey(current))
    for (const [i, p] of lookup.entries()) {
      const r = result?.[i]
      if (p.hash && r?.status === 'moved' && r.pin && samePin(current, r.pin)) keys.add(pinKey(p as Pin))
    }
  }
  const matches = (p: Pin) => keys.has(pinKey(p))
  return {
    matches,
    found: shelf.materials.find(matches),
    pending: !!lookup.length && !result && !failed,
    failed,
    retry,
  }
}
