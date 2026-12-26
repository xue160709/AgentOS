import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { GripVertical, Plus } from 'lucide-react'
import type { EditorView } from 'prosemirror-view'
import { blockAt, commit, move, type Block } from './commands'
import type { Anchor } from './Menus'
import { n } from './schema'

type Hit = { block: Block; x: number; y: number; width: number; height: number; line: number }
type Target = { pos: number; x: number; y: number; width: number }

function measure(view: EditorView, block: Block): Hit | undefined {
  const el = view.nodeDOM(block.from)
  if (!(el instanceof HTMLElement)) return
  const box = el.getBoundingClientRect()
  const root = view.dom.parentElement!.getBoundingClientRect()
  const list = block.node.type === n.list_item
  const inset = list ? parseFloat(getComputedStyle(el.parentElement!).paddingLeft) : 0
  const lineEl = el.querySelector('p') ?? el
  const line =
    lineEl.getBoundingClientRect().top -
    root.top +
    Math.min(26, (parseFloat(getComputedStyle(lineEl).lineHeight) || 26) / 2)
  return {
    block,
    x: box.left - root.left - inset,
    y: box.top - root.top,
    width: box.width + inset,
    height: box.height,
    line,
  }
}

function hitAt(view: EditorView, event: globalThis.PointerEvent) {
  const rect = view.dom.getBoundingClientRect()
  const left = rect.left + parseFloat(getComputedStyle(view.dom).paddingLeft)
  if (event.clientX < rect.left || event.clientX > rect.right) return
  const element = (event.target as HTMLElement).closest('.wr-prose li,.wr-prose > *')
  let pos: number | undefined
  if (element && view.dom.contains(element)) pos = view.posAtDOM(element, 0)
  else pos = view.posAtCoords({ left: Math.max(left + 5, event.clientX), top: event.clientY })?.pos
  if (pos == null || pos < 0) return
  const hit = measure(view, blockAt(view.state.doc, pos))
  if (!hit) return
  const y = event.clientY - view.dom.parentElement!.getBoundingClientRect().top
  if (y < hit.y - 12 || y > hit.y + hit.height + 12) return
  return hit
}

function dropPoint(view: EditorView, source: Block, y: number): Target | undefined {
  const root = view.dom.parentElement!.getBoundingClientRect()
  // Binary search keeps dragging responsive even in a long manuscript.
  let start = source.start
  if (source.node.type === n.list_item) {
    const list = view.nodeDOM(start - 1)
    const bounds = list instanceof HTMLElement ? list.getBoundingClientRect() : null
    if (bounds && (y < bounds.top - 6 || y > bounds.bottom + 6)) {
      const column = (view.nodeDOM(source.from) as HTMLElement).getBoundingClientRect().left + 8
      const pos = view.posAtCoords({ left: column, top: y })?.pos
      const at = pos == null ? undefined : blockAt(view.state.doc, pos)
      start = at?.node.type === n.list_item ? at.start : 0
    }
  }
  const parent = view.state.doc.resolve(start)
  let lo = 0,
    hi = parent.parent.childCount
  while (lo < hi) {
    const i = (lo + hi) >> 1
    const element = view.nodeDOM(parent.posAtIndex(i))
    if (!(element instanceof Element)) return
    const rect = element.getBoundingClientRect()
    if (y < rect.top + rect.height / 2) hi = i
    else lo = i + 1
  }
  const pos = parent.posAtIndex(lo)
  if (pos >= source.from && pos <= source.to) return
  const above = lo < parent.parent.childCount
  const el = view.nodeDOM(parent.posAtIndex(above ? lo : lo - 1))
  if (!(el instanceof Element)) return
  const rect = el.getBoundingClientRect()
  return {
    pos,
    x: rect.left - root.left,
    y: (above ? rect.top - 5 : rect.bottom + 5) - root.top,
    width: rect.width,
  }
}

export function Gutter({
  view,
  open,
  blocked,
  selected,
}: {
  view: EditorView
  open: (kind: 'plus' | 'block', block: Block, anchor: Anchor) => void
  blocked: boolean
  selected?: Block
}) {
  const [hit, setHit] = useState<Hit>()
  const [dragging, setDragging] = useState(false)
  const [drop, setDrop] = useState<Target>()
  const cleanup = useRef<() => void>(undefined)
  const moved = useRef(false)
  const tools = useRef<HTMLDivElement>(null)
  const doc = view.state.doc
  useLayoutEffect(() => {
    if (view.isDestroyed || !view.dom.parentElement) return
    const root = view.dom.parentElement
    const scroll = root.closest('.wr-scroll')!
    if (selected) {
      setHit(measure(view, selected))
      return
    }
    if (blocked) {
      setHit(undefined)
      return
    }
    const hover = (e: globalThis.PointerEvent) => {
      if (cleanup.current || e.buttons || tools.current?.contains(e.target as Node)) return
      const next = hitAt(view, e)
      setHit((old) =>
        old && next && old.block.from === next.block.from && old.line === next.line && old.x === next.x
          ? old
          : next,
      )
    }
    const clear = () => {
      if (!cleanup.current) setHit(undefined)
    }
    root.addEventListener('pointermove', hover)
    root.addEventListener('pointerleave', clear)
    scroll.addEventListener('scroll', clear)
    window.addEventListener('resize', clear)
    clear()
    return () => {
      root.removeEventListener('pointermove', hover)
      root.removeEventListener('pointerleave', clear)
      scroll.removeEventListener('scroll', clear)
      window.removeEventListener('resize', clear)
    }
  }, [view, doc, blocked, selected])
  useEffect(() => () => cleanup.current?.(), [view, doc])
  function start(e: PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 || !hit) return
    e.preventDefault()
    if (!view.hasFocus()) e.currentTarget.focus({ preventScroll: true })
    moved.current = false
    const source = hit.block
    const x = e.clientX,
      y = e.clientY
    const scroll = view.dom.closest('.wr-scroll')!
    let target: Target | undefined
    let pointer = y
    let frame = 0
    function update() {
      const rect = scroll.getBoundingClientRect()
      const delta =
        pointer < rect.top + 36
          ? Math.max(-22, (pointer - rect.top - 36) / 3)
          : pointer > rect.bottom - 36
            ? Math.min(22, (pointer - rect.bottom + 36) / 3)
            : 0
      if (delta) scroll.scrollTop += delta
      target = dropPoint(view, source, pointer)
      setDrop(target)
      frame = delta ? requestAnimationFrame(update) : 0
    }
    function drag(e: globalThis.PointerEvent) {
      if (!moved.current && Math.hypot(e.clientX - x, e.clientY - y) < 5) return
      e.preventDefault()
      if (!moved.current) {
        moved.current = true
        setDragging(true)
      }
      pointer = e.clientY
      if (!frame) update()
    }
    function done() {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', drag)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', done)
      window.removeEventListener('blur', done)
      window.removeEventListener('keydown', cancel, true)
      cleanup.current = undefined
      setDragging(false)
      setDrop(undefined)
    }
    function finish() {
      done()
      if (!target || view.isDestroyed || view.state.doc !== doc) return
      const tr = move(view.state, source, target.pos)
      if (tr) {
        view.dispatch(commit(tr))
        view.focus()
      }
    }
    function cancel(event: KeyboardEvent) {
      if (event.key === 'Escape' && event.target instanceof Node && view.dom.closest('.wr-page')?.contains(event.target)) {
        event.preventDefault()
        done()
      }
    }
    cleanup.current = done
    window.addEventListener('pointermove', drag)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', done)
    window.addEventListener('blur', done)
    window.addEventListener('keydown', cancel, true)
  }
  if (!hit) return null
  return (
    <>
      {(selected || dragging) && (
        <div
          className="wr-block-focus"
          style={{ left: hit.x - 5, top: hit.y - 2, width: hit.width + 10, height: hit.height + 4 }}
        />
      )}
      <div
        ref={tools}
        className={'wr-handles' + (dragging ? ' is-dragging' : '')}
        style={{ left: Math.max(1, hit.x - 53), top: hit.line - 13 }}
        onMouseDown={(e) => e.preventDefault()}
      >
        <button
          type="button"
          title="在下方插入块"
          aria-label="在下方插入块"
          data-mm-label="在下方插入块"
          onClick={(e) => {
            if (!view.hasFocus()) e.currentTarget.focus({ preventScroll: true })
            open('plus', hit.block, e.currentTarget.getBoundingClientRect())
          }}
        >
          <Plus size={17} />
        </button>
        <button
          type="button"
          title="拖动排序，点击打开块菜单"
          aria-label="块菜单"
          data-mm-label="块菜单"
          onPointerDown={start}
          onClick={(e) => {
            if (!moved.current || e.detail === 0) {
              if (!view.hasFocus()) e.currentTarget.focus({ preventScroll: true })
              open('block', hit.block, e.currentTarget.getBoundingClientRect())
            }
          }}
        >
          <GripVertical size={17} />
        </button>
      </div>
      {drop && <div className="wr-insertion-line" style={{ left: drop.x, top: drop.y, width: drop.width }} />}
    </>
  )
}
