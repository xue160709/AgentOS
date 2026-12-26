import { useLayoutEffect, useRef } from 'react'

// Scroll only the local list, never the page or the adjacent detail pane.
// The same list becomes horizontal in a narrow window.
export function useCurrentRow(active: string | number, rows: unknown) {
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const panel = list.current
    const selected = panel?.querySelector('a[aria-current="true"]')
    if (!panel || !selected) return
    const box = panel.getBoundingClientRect()
    const r = selected.getBoundingClientRect()
    if (r.top < box.top || r.bottom > box.bottom)
      panel.scrollTop += r.top - box.top - (box.height - r.height) / 2
    if (r.left < box.left || r.right > box.right)
      panel.scrollLeft += r.left - box.left - (box.width - r.width) / 2
  }, [active, rows])
  return list
}
