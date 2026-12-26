import { isPageCurrent, onPageReset, pageSession, type HostCall } from '../../../bridge'
import { useSyncExternalStore } from 'react'
import {
  localDate,
  samePin,
  pinKey,
  type Shelf,
  type Pin,
  type DocumentInfo,
  type Use,
  type Publication,
} from './types'

// Only explicit local decisions are durable. The disposable worker index and
// upstream files are never used as a backup for personal notes or relations.
const empty: Shelf = { materials: [], relations: [], uses: [], posts: [] }
const unavailable = '未能保存本机关联，请检查本机存储空间后重试。'
let state = empty
let warning = ''
const listeners = new Set<() => void>()
// Queue read-modify-write operations in the session that requested them.
const key = 'reader.shelf.v1'
let queue: Promise<boolean> = Promise.resolve(true)
export type Change = (prior: Shelf) => Shelf
export function updateShelf(change?: Change, session: HostCall = pageSession()) {
  if (!isPageCurrent(session)) return Promise.resolve(false)
  queue = queue.then(async () => {
    if (!isPageCurrent(session)) return false
    try {
      const prior: Shelf = await session('get', key) ?? empty
      if (!isPageCurrent(session)) return false
      if (![prior.materials, prior.relations, prior.posts, prior.uses].every(Array.isArray)) throw Error()
      const next = change ? change(prior) : prior
      if (change && next !== prior) await session('set', key, next)
      if (!isPageCurrent(session)) return false
      state = next
      warning = ''
    } catch {
      if (!isPageCurrent(session)) return false
      warning = change ? unavailable : '本机关联暂时无法读取。'
    }
    listeners.forEach((fn) => fn())
    return !warning
  })
  return queue
}
function subscribe(fn: () => void) {
  if (!listeners.size) void updateShelf()
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
export function useShelf() {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => empty,
  )
}
export function useShelfWarning() {
  return useSyncExternalStore(
    subscribe,
    () => warning,
    () => '',
  )
}

export function setMaterial(pin: Pin, keep: boolean): Change {
  return (s) => {
    const rest = s.materials.filter((p) => !samePin(p, pin))
    return { ...s, materials: keep ? [pin, ...rest] : rest }
  }
}

export function linkPair(from: Pin, to: Pin, note?: string, keep = true): Change {
  return (s) => {
    if (samePin(from, to)) return s
    const rest = s.relations.filter(
      (r) => !(samePin(r.from, from) && samePin(r.to, to)) && !(samePin(r.to, from) && samePin(r.from, to)),
    )
    if (keep && note === undefined && rest.length !== s.relations.length) return s
    return { ...s, relations: keep ? [{ from, to, note: (note || '').trim().slice(0, 240) }, ...rest] : rest }
  }
}

export function bindDocument(doc: DocumentInfo, pin: Pin, keep: boolean): Change {
  return (s) => {
    const rest = s.uses.filter((r) => r.doc.id !== doc.id || !samePin(r.pin, pin) || r.marker)
    return { ...s, uses: keep ? [{ doc, pin, day: localDate() }, ...rest] : rest }
  }
}

export function sourcesFor(s: Shelf, id: string) {
  return [...new Map(s.uses.filter((u) => u.doc.id === id).map((u) => [pinKey(u.pin), u.pin])).values()]
}

// An editor transaction is not a saved citation. Only reconcile after a
// successful save, using the actual saved Markdown (including undo/redo).
const pending = new Map<string, Use[]>()
onPageReset(() => {
  queue = Promise.resolve(true)
  state = empty
  warning = ''
  pending.clear()
  listeners.clear()
})
export function snapshotInsertions(id: string) {
  return pending.get(id)?.slice()
}
export function restoreInsertions(id: string, rows?: Use[]) {
  if (Array.isArray(rows)) {
    const valid = rows.filter(row => row?.doc?.id === id && row.pin && typeof row.marker === 'string')
    if (valid.length) pending.set(id, valid)
  }
}
export function trackInsertion(doc: DocumentInfo, pin: Pin, marker: string, quote?: string) {
  const rows = pending.get(doc.id) || []
  if (!rows.some((r) => samePin(r.pin, pin) && r.marker === marker && r.quote === quote))
    pending.set(doc.id, [{ doc, pin, marker, ...(quote !== undefined ? { quote } : {}), day: localDate() }, ...rows])
}

const plain = (s: string) =>
  s.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, '$1').replace(/\s+/g, ' ')
export function reconcile(s: Shelf, id: string, text: string, inserted: Use[]) {
  const existing = s.uses.filter((u) => u.doc.id === id && u.marker)
  if (!inserted.length && !existing.length) return s
  const content = plain(text)
  const hits = [...existing]
  for (const item of inserted)
    if (!hits.some((u) => u.marker === item.marker && u.quote === item.quote && samePin(item.pin, u.pin))) hits.push(item)
  const keep = hits.filter((u) => u.marker && content.includes(plain(u.marker)) && (!u.quote || content.includes(plain(u.quote))))
  if (keep.length === existing.length && existing.every((u, i) => u === keep[i])) return s
  return { ...s, uses: [...keep, ...s.uses.filter((u) => u.doc.id !== id || !u.marker)] }
}

export function forgetInsertions(id: string) {
  pending.delete(id)
}
export function savedArticle(id: string, text: string) {
  // Keep removed citations available to redo within this editing session.
  const inserted = [...(pending.get(id) ?? [])]
  for (const use of state.uses) {
    if (
      use.doc.id === id &&
      use.marker &&
      !inserted.some((u) => u.marker === use.marker && u.quote === use.quote && samePin(u.pin, use.pin))
    )
      inserted.push(use)
  }
  if (inserted.length) pending.set(id, inserted)
  // Read inside the transaction even when the initial shelf is still opening.
  void updateShelf((s) => reconcile(s, id, text, inserted))
}

export function savePublication(record: Omit<Publication, 'sources'>, basis?: Publication): Change {
  return (s) => {
    const previous = s.posts.find((p) => p.id === record.id)
    // A draft or push receipt can be confirmed days later, after editing the
    // article. Carry its original source snapshot into the new publication.
    const receipt =
      basis &&
      basis.doc.id === record.doc.id &&
      basis.revision === record.revision &&
      basis.state !== 'published'
        ? basis
        : undefined
    const sources = previous?.sources ?? receipt?.sources ?? sourcesFor(s, record.doc.id)
    return { ...s, posts: [{ ...record, sources }, ...s.posts.filter((p) => p.id !== record.id)] }
  }
}

// Carry only references that remain in the copy. Publication history belongs to the original.
export function copyUses(id: string, doc: DocumentInfo, text: string) {
  const inserted = [...(pending.get(id) ?? [])]
  void updateShelf(s => {
    const rows = s.uses.filter(item => item.doc.id === id)
    const carried = rows.filter(item => !item.marker).map(item => ({ ...item, doc }))
    const markers = [...rows, ...inserted].filter(item => item.marker).map(item => ({ ...item, doc }))
    return reconcile({ ...s, uses: [...carried, ...s.uses] }, doc.id, text, markers)
  })
}
