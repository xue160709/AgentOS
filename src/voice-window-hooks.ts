import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { VoiceWindowContext } from './desktop-types'

export function useVoiceContext() {
  const [context, setContext] = useState<VoiceWindowContext | null>(null)
  useEffect(() => {
    let initial = true
    const unsubscribe = window.desktop?.onVoiceContext?.(value => {
      initial = false
      setContext(value)
    })
    void window.desktop?.getVoiceContext?.().then(value => {
      if (initial) setContext(value)
    }).catch(() => { /* Keep the input available while the main window loads. */ })
    return () => { initial = false; unsubscribe?.() }
  }, [])
  return context
}

export function useVoiceLayout(live: boolean, text: string, locked: boolean) {
  const contentRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [text, live])

  useLayoutEffect(() => {
    const resize = (height: number | 'live') => {
      void window.desktop?.resizeVoiceWindow?.(height).catch(() => { /* CSS keeps the panel scrollable. */ })
    }
    if (live) { resize('live'); return }
    const el = contentRef.current
    if (!el) return
    // Measure the inner flow, never the Electron viewport we are resizing.
    let previous = 0
    const measure = () => {
      const height = Math.ceil(el.getBoundingClientRect().height) + 2
      if (height === previous) return
      previous = height
      resize(height)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [live])

  useEffect(() => {
    if (live || locked) return
    const focus = () => {
      if (!document.hidden) inputRef.current?.focus({ preventScroll: true })
    }
    focus()
    document.addEventListener('visibilitychange', focus)
    return () => document.removeEventListener('visibilitychange', focus)
  }, [live, locked])
  return { contentRef, inputRef }
}
