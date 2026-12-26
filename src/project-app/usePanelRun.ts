import { useEffect, useRef, useState } from 'react'
import type { AppAgentSDK, AppRun, AppRunInput } from './extensions'

export type PanelAgent = Pick<AppAgentSDK, 'list' | 'get' | 'run' | 'open' | 'retry' | 'cancel' | 'followup'>

export const liveRun = (run: AppRun) =>
  ['queued', 'approving', 'running', 'waiting'].includes(run.status)

export function supportsChat(kind: AppRunInput['kind']) {
  return kind !== 'server' && kind !== 'service'
}

export function canOpenChat(run: AppRun) {
  return supportsChat(run.kind) && (!!run.threadId ||
    ((run.kind === 'model' || run.kind === 'skill') && run.status === 'completed' && !!run.text.trim()))
}

function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500)
}

async function latest(agent: PanelAgent, rootKey: string) {
  return (await agent.list())
    .filter(item => (item.rootKey ?? item.key) === rootKey)
    .sort((a, b) => b.createdAt - a.createdAt)[0]
}

async function refreshTurn(agent: PanelAgent, current: AppRun) {
  const summary = await latest(agent, current.rootKey ?? current.key)
  if (!summary || summary.createdAt < current.createdAt ||
    (summary.id === current.id && summary.sequence <= current.sequence)) return current
  return agent.get(summary.id)
}

// One identity per explicit request. Reattaching or changing display never submits.
export function usePanelRun(agent: PanelAgent, input: AppRunInput, runId?: string) {
  const [run, setRun] = useState<AppRun>()
  const [loading, setLoading] = useState(true)
  const [checkingLatest, setCheckingLatest] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [readError, setReadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)
  const [toOpen, setToOpen] = useState<string>()
  const pendingWindow = useRef(false)
  const resume = useRef<(() => void) | undefined>(undefined)
  const alive = useRef(false)
  const lock = useRef(false)
  const api = useRef(agent)
  api.current = agent
  const observed = useRef(run)
  observed.current = run

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  const id = run?.id ?? runId
  // Keys are local to the current parent turn. Neither the draft nor its key
  // is persisted here. Discard both when moving on to a different turn.
  const pending = useRef(new Map<string, string>())
  useEffect(() => { pending.current.clear(); setActionError('') }, [id])
  const active = !run || liveRun(run)
  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    // Each panel reads from its own app session. A paused observer can reattach
    // by rootKey even after a follow-up or a retry got a new run id.
    async function read() {
      try {
        const first = id ? undefined : await latest(api.current, input.key)
        const match = id ?? first?.id
        if (disposed) return
        // list() holds truncated summaries. Always re-read completed answers
        // before displaying or adopting them, including after an app restart.
        let next = match ? await api.current.get(match) : undefined
        if (disposed) return
        // A new turn may have started in the chat window as the previous one
        // finished. Do not expose its predecessor as adoptable while checking.
        if (next && !liveRun(next) && (id || (first && liveRun(first)))) {
          next = await refreshTurn(api.current, next)
        }
        if (disposed) return
        setReadError('')
        setRun(previous => {
          // A focus refresh, stop or retry may already have advanced the turn.
          if (previous && (!next || previous.id !== match || !liveRun(previous) ||
            (next.id === previous.id && next.sequence < previous.sequence))) return previous
          return next
        })
        if (next && liveRun(next) && id) timer = setTimeout(read, 600)
      } catch (error) {
        if (!disposed) setReadError(message(error))
      } finally {
        if (!disposed) setLoading(false)
      }
    }
    if (active) void read()
    return () => { disposed = true; clearTimeout(timer) }
  }, [id, active, input.key, refresh])

  // An independent window may have started a newer turn for this same task.
  // Observe the app's public ledger on return, never the chat history. No
  // idle polling, automatic submissions or focus changes after completion.
  useEffect(() => {
    if (!run || typeof window === 'undefined') return
    const parentId = run.id
    let disposed = false
    let checking = false
    async function check() {
      const previous = observed.current
      if (!previous || previous.id !== parentId || checking || document.hidden || lock.current) return
      checking = true
      setCheckingLatest(true)
      try {
        const next = await refreshTurn(api.current, previous)
        if (disposed || lock.current) return
        setRun(current => current?.id === parentId &&
          (next.id !== parentId || next.sequence > current.sequence) ? next : current)
        setReadError('')
      } catch (error) {
        if (!disposed) setReadError(message(error))
      } finally {
        checking = false
        if (alive.current) setCheckingLatest(false)
      }
    }
    resume.current = check
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      disposed = true
      resume.current = undefined
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [run?.id])

  // Cover the gap between a click and the next render. Never auto-retry a
  // command with side effects when a connection or approval fails.
  async function action(fn: () => Promise<void>) {
    if (lock.current || !alive.current) return false
    lock.current = true
    setBusy(true)
    setActionError('')
    try {
      await fn()
      return alive.current
    } catch (error) {
      if (alive.current) setActionError(message(error))
      return false
    } finally {
      lock.current = false
      if (alive.current) setBusy(false)
    }
  }

  function open(current: AppRun) {
    return action(async () => {
      if (!canOpenChat(current)) return
      const { threadId } = await api.current.open(current.id)
      if (alive.current) setRun(old => old?.id === current.id ? { ...old, threadId } : old)
    })
  }
  useEffect(() => {
    if (busy || !run || !toOpen) return
    if (run.id !== toOpen) { setToOpen(undefined); return }
    // Only the explicit "run and open" command arms this. A thread can be
    // allocated after the original request while the host awaits approval.
    if (!run.threadId && liveRun(run)) return
    setToOpen(undefined)
    if (canOpenChat(run)) void open(run)
  }, [toOpen, run, busy])

  // A dropped response doesn't establish whether the host accepted a paid
  // request. Look up the original key before repeating any explicit command.
  async function submit(identity: string, send: (key: string) => Promise<AppRun>) {
    const previous = pending.current.get(identity)
    const key = previous ?? crypto.randomUUID()
    const recover = async () => {
      const match = (await api.current.list()).find(item => item.key === key)
      return match ? api.current.get(match.id) : undefined
    }
    if (previous) {
      const accepted = await recover()
      if (accepted) return accepted
      if (!alive.current) return
    }
    pending.current.set(identity, key)
    try {
      return await send(key)
    } catch (error) {
      if (!alive.current) throw error
      const accepted = await recover().catch(() => undefined)
      if (accepted) return accepted
      throw error
    }
  }

  return {
    run, loading: loading || checkingLatest, busy, readError, actionError, toOpen,
    reconnect: () => {
      if (!active && resume.current) return resume.current()
      setLoading(true)
      setRefresh(n => n + 1)
    },
    start: (inWindow: boolean) => action(async () => {
      pendingWindow.current = inWindow && supportsChat(input.kind)
      const next = await api.current.run(input)
      if (alive.current) {
        setRun(next)
        if (pendingWindow.current) setToOpen(next.id)
      }
    }),
    stop: () => action(async () => {
      setToOpen(undefined)
      if (!run) return
      const next = await api.current.cancel(run.id)
      if (alive.current) {
        setReadError('')
        setRun(old => old && !liveRun(old) && next.sequence <= old.sequence ? old : next)
      }
    }),
    retry: () => action(async () => {
      if (!run || (run.followup && run.needsInput)) return
      const next = await submit(JSON.stringify(['retry', run.id]), key => run.followup
        ? api.current.retry(run.id, key)
        : api.current.retry(run.id, key, input))
      if (alive.current && next) setRun(next)
    }),
    followup: (text: string, targetId: string | undefined, posted: (id: string) => void) => action(async () => {
      if (!run) return
      const next = await submit(JSON.stringify(['followup', run.id, text, targetId]),
        key => api.current.followup(run.id, text, key, targetId))
      if (alive.current && next) { posted(next.id); setRun(next) }
    }),
    open: () => { if (run) void open(run) },
    // Collapsing while the initial request is still in flight also disarms
    // the window. It never cancels the underlying task.
    dismiss: () => { pendingWindow.current = false; setToOpen(undefined) },
    apply: (fn: () => void) => action(async () => { await fn() }),
  }
}
