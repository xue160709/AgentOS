import { useMemo, useSyncExternalStore } from 'react'
import { checkedCall, message, useReaderHost, type HostCall } from '../../host'

type Snapshot<T> = { data: T; ready: boolean; busy: boolean; error: string }
type Schema<T> = { prefix: string; parse: (raw: unknown) => T }

// Cache values only within the host's capability. Other open projects receive
// invalidation, never record data. They must re-read through their own host.
const hosts = new WeakMap<HostCall, Map<string, LocalStore<unknown>>>()
const pending = new Map<string, Promise<void>>()
const readers = new Map<string, Set<() => void>>()
function queue<T>(key: string, run: () => Promise<T>) {
  const result = (pending.get(key) ?? Promise.resolve()).then(run)
  const tail = result.then(() => {}, () => {})
  pending.set(key, tail)
  void tail.then(() => { if (pending.get(key) === tail) pending.delete(key) })
  return result
}

export function localId() {
  return 'local-' + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2))
}

export function internalLink(href: unknown) {
  if (typeof href !== 'string' || !/^\/(?!\/)[^\s\\\u0000-\u001f]{1,3000}$/.test(href)) return ''
  try {
    const url = new URL(href, 'https://reader.invalid')
    return url.origin === 'https://reader.invalid' && !/(?:^|\/)\.{1,2}(?:\/|$)/.test(decodeURIComponent(href.split(/[?#]/)[0]))
      ? href : ''
  } catch { return '' }
}

export class LocalStore<T> {
  private state: Snapshot<T>
  private listeners = new Set<() => void>()
  private revision = 0
  private writes = 0
  private readonly key: string

  constructor(private call: HostCall, sourceId: string, private schema: Schema<T>) {
    this.key = sourceId ? schema.prefix + sourceId : ''
    this.state = { data: schema.parse(null), ready: false, busy: false, error: '' }
  }

  snapshot = () => this.state
  subscribe = (listen: () => void) => {
    this.listeners.add(listen)
    if (this.listeners.size === 1) {
      const group = readers.get(this.key) ?? new Set<() => void>()
      group.add(this.reload)
      readers.set(this.key, group)
      void this.reload()
      if (typeof window !== 'undefined') window.addEventListener('focus', this.reload)
    }
    return () => {
      this.listeners.delete(listen)
      if (this.listeners.size) return
      const group = readers.get(this.key)
      group?.delete(this.reload)
      if (!group?.size) readers.delete(this.key)
      if (typeof window !== 'undefined') window.removeEventListener('focus', this.reload)
    }
  }
  private publish(change: Partial<Snapshot<T>>) {
    this.state = { ...this.state, ...change }
    this.listeners.forEach(fn => fn())
  }
  private async read() {
    if (!this.key || this.key.length > 128) throw new Error('未识别资料来源，暂不能保存。')
    return this.schema.parse(await checkedCall(this.call, 'get', this.key))
  }
  reload = async () => {
    const revision = ++this.revision
    try {
      const data = await this.read()
      if (revision === this.revision) this.publish({ data, ready: true, error: '' })
    } catch (e) {
      if (revision === this.revision) this.publish({ data: this.schema.parse(null), ready: false, error: message(e) })
    }
  }
  update = async (edit: (data: T) => T) => {
    if (!this.state.ready) throw new Error(this.state.error || '请等本地记录读取完成。')
    this.writes++
    this.publish({ busy: true })
    try {
      return await queue(this.key, async () => {
        // Re-read immediately before every edit so a stale tab cannot replace
        // another page's history. Malformed data aborts before any write.
        const current = await this.read()
        const next = edit(current)
        if (current !== next) await checkedCall(this.call, 'set', this.key, next)
        this.revision++
        this.publish({ data: next, ready: true, error: '' })
        for (const reload of readers.get(this.key) ?? []) if (reload !== this.reload) reload()
        return next
      })
    } finally {
      this.writes--
      this.publish({ busy: this.writes > 0 })
    }
  }
}

export function useLocalStore<T>(schema: Schema<T>) {
  const { call, sourceId } = useReaderHost()
  const store = useMemo(() => {
    const bucket = hosts.get(call) ?? new Map<string, LocalStore<unknown>>()
    hosts.set(call, bucket)
    const key = schema.prefix + (sourceId ?? '')
    if (!bucket.has(key)) bucket.set(key, new LocalStore(call, sourceId ?? '', schema) as LocalStore<unknown>)
    return bucket.get(key) as LocalStore<T>
  }, [call, schema, sourceId])
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  return { ...snapshot, reload: store.reload, update: store.update }
}

export function useLocalExport() {
  const { call, notify } = useReaderHost()
  return async (title: string, text: string) => {
    try {
      if (await checkedCall(call, 'exportMarkdown', { title, text }) === true) notify('已导出' + title)
    } catch (e) { notify('导出失败。' + message(e)) }
  }
}

