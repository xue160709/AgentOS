import { createContext, use } from 'react'
import { decodeStructured } from '../../runtime/structured-wire.js'
import type { HostCall } from '../../host'
type ReaderQueryResponse = { error?: string; title?: string; rootPath?: string; rootExists?: boolean; dbExists?: boolean; nodeMissing?: boolean }

export class ReaderUnavailableError extends Error {
  readonly digest = 'READER_UNAVAILABLE'
  readonly title: string
  readonly rootPath?: string
  readonly rootExists?: boolean
  readonly dbExists?: boolean
  readonly nodeMissing: boolean
  constructor(payload: ReaderQueryResponse) {
    super(payload.error || '数据尚未就绪')
    this.title = payload.title || '数据尚未就绪'
    this.rootPath = payload.rootPath
    this.rootExists = payload.rootExists
    this.dbExists = payload.dbExists
    this.nodeMissing = Boolean(payload.nodeMissing)
  }
}

type Entry =
  | { status: 'resolved'; value: unknown }
  | { status: 'rejected'; error: Error }
  | { status: 'pending'; promise: Promise<void> }
type Call = { key: string; method: string; args: unknown[] }
export type QueryRequest = [string, unknown[]?]

// A page's current snapshot remains readable until its replacement is ready.
// No mutable global active-tab pointer, even during concurrent React renders.
export class ReaderQueries extends Map<string, Entry> {
  constructor(readonly call: HostCall) { super() }
  private readonly used = new Set<string>()

  override get(key: string) {
    this.used.add(key)
    return super.get(key)
  }

  override clear() {
    this.used.clear()
    super.clear()
  }

  // Trim only after a navigation commits. A single research record can need
  // more than a full cache of linked data across several Suspense retries.
  commit() {
    for (const [key, entry] of this) {
      if (this.size <= 160) break
      if (entry.status !== 'pending' && !this.used.has(key)) this.delete(key)
    }
    this.used.clear()
  }
}
export const ReaderQueryContext = createContext(new ReaderQueries(async () => { throw new Error('未连接到项目') }))
const batchSize = 32

// Query arguments are scalar values, arrays and plain objects. Sort keys so a
// prefetch and the actual component share the same read even across Suspense retries.
function keyOf(method: string, args: unknown[]) {
  return (
    method +
    JSON.stringify(args, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
    )
  )
}

function issue(cache: ReaderQueries, calls: Call[]) {
  const run = async () => {
    const batch = calls.map(({ method, args }) => ({ method, args }))
    const result = await cache.call('readerQuery', batch.length === 1 ? batch[0] : { batch })
    if (result.unavailable) throw new ReaderUnavailableError(result)
    if (!result.ok) throw new Error(result.error || '读取资料失败。')
    const values = batch.length === 1 ? [result.wire] : result.wires
    if (!values || values.length !== calls.length) throw new Error('读取资料不完整。')
    calls.forEach(({ key }, i) => cache.set(key, { status: 'resolved', value: decodeStructured(values[i]) }))
  }
  const promise = run().catch((cause: unknown) => {
    const error = cause instanceof Error ? cause : new Error('无法读取资料。')
    calls.forEach(({ key }) => cache.set(key, { status: 'rejected', error }))
  })
  for (const { key } of calls) cache.set(key, { status: 'pending', promise })
  return promise
}

export function readQuery<T>(method: string, args: unknown[] = []): T {
  const cache = use(ReaderQueryContext)
  const key = keyOf(method, args)
  const entry = cache.get(key)
  if (!entry) throw issue(cache, [{ key, method, args }])
  if (entry.status === 'rejected') throw entry.error
  if (entry.status === 'pending') throw entry.promise
  return entry.value as T
}

export function warmQueries(calls: QueryRequest[]) {
  const waits = prefetchQueries(use(ReaderQueryContext), calls)
  if (waits.size) throw Promise.all(waits)
}

export function prefetchQueries(cache: ReaderQueries, calls: QueryRequest[]) {
  const missing = new Map<string, Call>()
  const waits = new Set<Promise<void>>()
  for (const [method, args = []] of calls) {
    const key = keyOf(method, args)
    const entry = cache.get(key)
    if (!entry) missing.set(key, { key, method, args })
    else if (entry.status === 'pending') waits.add(entry.promise)
    else if (entry.status === 'rejected') throw entry.error
  }
  const items = [...missing.values()]
  for (let i = 0; i < items.length; i += batchSize) waits.add(issue(cache, items.slice(i, i + batchSize)))
  return waits
}

// Adjacent batches share the tab cache, but a pending or failed append must
// never suspend or unmount the rows the reader is already using.
export function nextBatch(cache: ReaderQueries, [method, args = []]: QueryRequest) {
  const key = keyOf(method, args)
  const entry = cache.get(key) ?? { status: 'pending' as const, promise: issue(cache, [{ key, method, args }]) }
  return { entry, discard: () => cache.delete(key) }
}
