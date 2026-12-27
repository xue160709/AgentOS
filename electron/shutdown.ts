export async function waitAtMost(work: Promise<unknown>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work.then(() => true),
      new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), ms) }),
    ])
  } finally { clearTimeout(timer) }
}

type Stop = () => unknown
type ChatShutdown = {
  stores: Array<{ flushPending(): Promise<void> } | null | undefined>
  brokers: Array<{ idle(): Promise<void> } | null | undefined>
  stopChat: Stop[]
  stopOther: Stop[]
}

// Invoke each callback independently. A synchronous exception in one disposer
// must not prevent cancellation of the other tools.
function stopAll(callbacks: Stop[]) {
  return Promise.allSettled(callbacks.map(async stop => stop()))
}

/**
 * A cancellation can publish a final event. Save each store before stopping
 * the tools, then again after the broker processes any last updates. Neither
 * a stalled store nor unrelated preview cleanup may delay another store's save.
 */
export function drainOnQuit({ stores, brokers, stopChat, stopOther }: ChatShutdown, graceMs = 5000) {
  const initial = stores.map(async store => {
    try { await store?.flushPending() } catch { /* retry on the final pass */ }
  })
  const chat = (async () => {
    await stopAll(stopChat)
    await Promise.allSettled(brokers.map(async broker => broker?.idle()))
    await Promise.allSettled(stores.map(async (store, i) => {
      await initial[i]
      await store?.flushPending()
    }))
  })()
  return waitAtMost(Promise.all([chat, stopAll(stopOther)]), graceMs)
}
