import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { decodeStructured } from '../../runtime/structured-wire.js'
import { invoke, pageSession } from '../../../bridge'
import { type Resolution, type Target, type Pin } from './types'

export const Edition = createContext({ generation: 0, check: async () => {} })

// Poll only the small status probe. No files are fetched or rebuilt while idle.
export function useEditionWatch(active: boolean, tab: string) {
  const [session] = useState(() => pageSession())
  const last = useRef('')
  const running = useRef<Promise<void> | null>(null)
  const [generation, set] = useState(0)
  const check = useCallback(async () => {
    const probe = () => session('readerStatus')
    if (running.current) return running.current
    const next = Promise.resolve()
      .then(probe)
      .then((status) => {
        const version =
          status.libraryRevision || (status.ok && status.dbExists === false ? 'unavailable' : '')
        if (!version) return
        if (last.current && version !== last.current) startTransition(() => set((n) => n + 1))
        last.current = version
      })
      .catch(() => {})
      .finally(() => {
        running.current = null
      })
    running.current = next
    return next
  }, [session])
  useEffect(() => {
    if (!active) return
    void check()
    const visible = () => {
      if (!document.hidden) void check()
    }
    const id = window.setInterval(visible, 30000)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', visible)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [active, check, tab])
  return useMemo(() => ({ generation, check }), [generation, check])
}

export async function queryLinks<T>(name: 'resolve' | 'related' | 'search', ...args: unknown[]): Promise<T> {
  const response = await invoke<{ok:boolean;wire:Parameters<typeof decodeStructured>[0]}>('readerQuery', { method: 'links.' + name, args })
  if (!response?.ok || !response.wire) throw Error('关联服务暂时不可用，请刷新后重试。')
  return decodeStructured(response.wire) as T
}

export async function resolvePins(targets: Target[]): Promise<Resolution[]> {
  const out: Resolution[] = []
  for (let i = 0; i < targets.length; i += 48) {
    const chunk = targets.slice(i, i + 48)
    const resolved = await queryLinks<Resolution[]>('resolve', chunk)
    if (!Array.isArray(resolved) || resolved.length !== chunk.length) throw Error('关联核对不完整。')
    out.push(...resolved)
  }
  return out
}

// Optional detail panels never suspend the host tab. Discard late results from
// earlier navigation, search, edition, or a collapsed panel.
export function useLookup<T>(key: string, load: () => Promise<T>, enabled = true) {
  const { generation } = useContext(Edition)
  const [attempt, retry] = useState(0)
  const current = generation + ':' + attempt + ':' + key
  const [reply, set] = useState<{ key: string; result?: T; failed?: boolean }>()
  const request = useRef(load)
  useEffect(() => {
    request.current = load
  })
  useEffect(() => {
    if (!enabled) return
    let live = true
    void request.current().then(
      (result) => {
        if (live) set({ key: current, result })
      },
      () => {
        if (live) set({ key: current, failed: true })
      },
    )
    return () => {
      live = false
    }
  }, [current, enabled])
  return {
    ...(reply?.key === current && enabled ? reply : {}),
    retry: () => retry((n) => n + 1),
  }
}

export function useResolved(targets: Target[]) {
  return useLookup(JSON.stringify(targets), () => resolvePins(targets), !!targets.length)
}

export async function verifyPin(pin: Pin) {
  const [verified] = await resolvePins([pin])
  if (!verified?.pin) throw Error('原条目有变化，已保留旧记录。请刷新并核对来源。')
  return verified
}
