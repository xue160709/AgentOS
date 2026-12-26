import { RUNTIME_PREVIEW_MODAL_EVENT, RUNTIME_PREVIEW_RESIZE_EVENT } from '../runtime-preview-events'
import type { WebBounds } from './extensions'

// 原生子视图绘制在整个 DOM 上方，不能用 CSS z-index 把宿主的询问或菜单盖到它上面。
const overlays = [
  'dialog[open]', '[role="dialog"]', '[role="alertdialog"]', '[role="menu"]', '[aria-modal="true"]',
  '[data-project-app-overlay]', '.app-sidebar-context-menu', '.agentos-pairing-backdrop',
  '.runtime-details-backdrop', '.local-app-dialog-backdrop',
].join(',')

export function webSurfaceBounds(element: HTMLElement): WebBounds | null {
  if (!element.isConnected || document.querySelector('.app-shell.is-resizing-sidebar')) return null
  const rect = element.getBoundingClientRect()
  const x = Math.max(0, rect.left)
  const y = Math.max(0, rect.top)
  const right = Math.min(window.innerWidth, rect.right)
  const bottom = Math.min(window.innerHeight, rect.bottom)
  if (right <= x || bottom <= y) return null
  for (const overlay of document.querySelectorAll<HTMLElement>(overlays)) {
    if (overlay.contains(element) || overlay.closest('[hidden]')) continue
    const other = overlay.getBoundingClientRect()
    if (other.width > 0 && other.height > 0 && (overlay.matches('dialog[open], [aria-modal="true"]') ||
      (other.right > x && other.left < right && other.bottom > y && other.top < bottom))) return null
  }
  return { x, y, width: right - x, height: bottom - y }
}

/** Coalesce host reflows. Hiding is immediate, restoring waits for the new DOM to settle. */
export function watchWebLayout(element: HTMLElement, publish: (bounds: WebBounds | null) => void) {
  let modal = false
  let resizing = false
  let frame = 0
  let last: string | undefined
  function sync() {
    const bounds = modal || resizing ? null : webSurfaceBounds(element)
    const key = JSON.stringify(bounds)
    if (key === last) return
    last = key
    publish(bounds)
  }
  function schedule() {
    if (!frame) frame = window.requestAnimationFrame(() => { frame = 0; sync() })
  }
  function handle(event: Event) {
    const active = (event as CustomEvent<{ active: boolean }>).detail?.active === true
    if (event.type === RUNTIME_PREVIEW_MODAL_EVENT) modal = active
    else resizing = active
    if (active) sync()
    else schedule()
  }
  const size = new ResizeObserver(sync)
  size.observe(element)
  const layers = new MutationObserver(schedule)
  layers.observe(document.body, { childList: true, subtree: true, attributes: true,
    attributeFilter: ['open', 'hidden', 'role', 'aria-modal', 'data-project-app-overlay'] })
  const shell = element.closest('.app-shell')
  if (shell) layers.observe(shell, { attributes: true, attributeFilter: ['class'] })
  window.addEventListener('scroll', schedule, true)
  window.addEventListener('resize', schedule)
  window.addEventListener(RUNTIME_PREVIEW_MODAL_EVENT, handle)
  window.addEventListener(RUNTIME_PREVIEW_RESIZE_EVENT, handle)
  document.addEventListener('visibilitychange', sync)
  sync()
  return () => {
    size.disconnect()
    layers.disconnect()
    window.removeEventListener('scroll', schedule, true)
    window.removeEventListener('resize', schedule)
    window.removeEventListener(RUNTIME_PREVIEW_MODAL_EVENT, handle)
    window.removeEventListener(RUNTIME_PREVIEW_RESIZE_EVENT, handle)
    document.removeEventListener('visibilitychange', sync)
    if (frame) window.cancelAnimationFrame(frame)
    if (last !== 'null') publish(null)
  }
}
