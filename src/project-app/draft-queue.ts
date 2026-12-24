// Only host-owned snapshots may finish after leaving a page. The original
// document, guest SDK and other side effects must keep their normal lifetime.
export function privateSaveKey(method: string, args: unknown[]): string | undefined {
  if (method !== 'reading.call' && method !== 'writing.call') return
  const [action, params] = args
  if (!Array.isArray(params) || typeof params[0] !== 'string') return
  if (action === 'set' && params.length === 2) return 'preference:' + params[0]
  if (method === 'writing.call' && action === 'saveDraft') return 'draft:' + params[0]
}

// Keep one in-flight write and the newest pending snapshot per independent
// key. Work still goes through the original session and its revocation check.
type Batch = {
  work: () => Promise<unknown>
  result: Promise<unknown>
  complete: (value: unknown) => void
  reject: (reason: unknown) => void
}
function batch(work: Batch['work']): Batch {
  let complete!: Batch['complete']
  let reject!: Batch['reject']
  const result = new Promise<unknown>((resolve, fail) => { complete = resolve; reject = fail })
  return { work, result, complete, reject }
}

type Slot = { next?: Batch; done: Promise<void> }
const closing = new Map<string, Promise<void>>()

export function pendingRecovery(projectId: string) {
  return closing.get(projectId)
}

export function draftQueue(projectId: string) {
  const byDocument = new Map<string, Slot>()
  let closed = false
  async function run(id: string, slot: Slot) {
    while (slot.next) {
      const current = slot.next
      slot.next = undefined
      try { current.complete(await current.work()) }
      catch (error) { current.reject(error) }
    }
    byDocument.delete(id)
  }
  return {
    save(id: string, work: Batch['work']) {
      if (closed) return Promise.reject(new Error('页面已关闭'))
      const slot = byDocument.get(id)
      if (slot) {
        if (slot.next) slot.next.work = work
        else slot.next = batch(work)
        return slot.next.result
      }
      const first = batch(work)
      const entry: Slot = { next: first, done: Promise.resolve() }
      byDocument.set(id, entry)
      entry.done = run(id, entry)
      return first.result
    },
    close(dispose: () => Promise<unknown>) {
      closed = true
      if (!byDocument.size) { void dispose(); return }
      const drained = Promise.all(Array.from(byDocument.values(), slot => slot.done))
        .then(dispose).then(() => undefined)
        .finally(() => { if (closing.get(projectId) === drained) closing.delete(projectId) })
      closing.set(projectId, drained)
    },
  }
}
