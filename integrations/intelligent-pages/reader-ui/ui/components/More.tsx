import { startTransition, useContext, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { ReaderNavigationContext } from '../runtime/client-router'
import { nextBatch, ReaderQueryContext, type QueryRequest } from '../runtime/client-query'

type Props = { more: boolean; load: () => void; busy?: boolean; failed?: boolean; batch: number }

export function More({ more, load, busy, failed, batch }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const action = useRef(load)
  useLayoutEffect(() => {
    action.current = load
  })
  useEffect(() => {
    const node = ref.current
    if (!node || !more || busy || failed || typeof IntersectionObserver === 'undefined') return
    let active = true
    const observer = new IntersectionObserver(
      (entries) => {
        if (!active || !entries.some((entry) => entry.isIntersecting)) return
        active = false
        observer.disconnect()
        action.current()
      },
      { rootMargin: '0px 0px 240px', scrollMargin: '0px 0px 160px' } as IntersectionObserverInit,
    )
    observer.observe(node)
    return () => {
      active = false
      observer.disconnect()
    }
  }, [more, busy, failed, batch])
  if (!more && batch <= 1) return null
  return (
    <div ref={ref} className="reader-more" role="status">
      {failed ? '加载失败，' : null}
      {busy ? (
        '正在加载…'
      ) : more ? (
        <button type="button" data-mm-label={failed ? '重试加载' : '加载更多'} onClick={load}>
          {failed ? '重试' : '加载更多'}
        </button>
      ) : (
        '已全部加载'
      )}
    </div>
  )
}

// Store progress alongside the reader's per-tab selection and scroll history.
export function useBatches(name: string, identity?: unknown) {
  const nav = useContext(ReaderNavigationContext)
  const key = 'batches:' + name + ':' + JSON.stringify(identity ?? [nav?.pathname, nav?.search])
  const saved = nav?.selection
  const [state, setState] = useState({ key, batch: Number(saved?.get(key)) || 1 })
  const batch = state.key === key ? state.batch : Number(saved?.get(key)) || 1
  if (state.key !== key) setState({ key, batch })
  useLayoutEffect(() => {
    if (!saved || batch < 2) return
    saved.set(key, String(batch))
    const keys = [...saved.keys()].filter((k) => k.startsWith('batches:'))
    if (keys.length > 100) saved.delete(keys[0])
  }, [saved, key, batch])
  const load = () => startTransition(() => setState({ key, batch: batch + 1 }))
  return {
    batch,
    footer: (pages: number) => <More key={key} more={batch < pages} load={load} batch={batch} />,
  }
}

export function useQueryTail<T>(
  name: string,
  identity: unknown,
  pages: number,
  query: (index: number) => QueryRequest,
  decode: (value: unknown) => T | undefined = (value) => value as T,
) {
  const cache = useContext(ReaderQueryContext)
  const { batch, footer } = useBatches(name, identity)
  const [, update] = useReducer((v) => v + 1, 0)
  const extra: T[] = []
  let waiting: Promise<void> | undefined
  let retry: (() => void) | undefined
  for (let i = 1; i < Math.min(batch, pages); i++) {
    const { entry, discard } = nextBatch(cache, query(i))
    if (entry.status === 'pending') {
      waiting = entry.promise
      break
    }
    const data = entry.status === 'resolved' ? decode(entry.value) : undefined
    if (data == null) {
      retry = () => {
        discard()
        update()
      }
      break
    }
    extra.push(data)
  }
  useEffect(() => {
    let active = true
    waiting?.then(() => {
      if (active) startTransition(update)
    })
    return () => {
      active = false
    }
  }, [waiting])
  const end =
    waiting || retry ? (
      <More batch={batch} more busy={!!waiting} failed={!!retry} load={retry ?? update} />
    ) : (
      footer(pages)
    )
  return { extra, end }
}
