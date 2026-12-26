import { useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react'
import { usePage } from './shared'

// A matrix is one tab stop. Inside it, arrows reach the year and domain
// headers as well as every cell, including a year with no recorded events.
function move(e: KeyboardEvent<HTMLTableElement>) {
  const table = e.currentTarget
  const cell = (e.target as HTMLElement).closest('th,td') as HTMLTableCellElement | null
  const row = cell?.parentElement as HTMLTableRowElement | null
  if (!cell || !row || e.altKey || e.metaKey || e.ctrlKey) return
  let x = cell.cellIndex,
    y = row.rowIndex
  switch (e.key) {
    case 'ArrowUp':
      y--
      break
    case 'ArrowDown':
      y++
      break
    case 'ArrowLeft':
      x--
      break
    case 'ArrowRight':
      x++
      break
    case 'Home':
      x = y === 0 ? 1 : 0
      break
    case 'End':
      x = row.cells.length - 1
      break
    default:
      return
  }
  e.preventDefault()
  table.rows[y]?.cells[x]?.querySelector('a')?.focus()
}
function remember(e: FocusEvent<HTMLTableElement>) {
  if (!(e.target instanceof HTMLAnchorElement)) return
  const previous = e.currentTarget.querySelector<HTMLAnchorElement>('a[tabindex="0"]')
  if (previous) previous.tabIndex = -1
  e.target.tabIndex = 0
}
export function Matrix({ children, year, first }: { children: ReactNode; year: number; first: number }) {
  const { selection, url } = usePage()
  const area = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    const key = 'worldState:matrix:' + url
    const saved = selection?.get(key)
    if (saved) {
      const [left, top] = saved.split(',').map(Number)
      el.scrollLeft = left
      el.scrollTop = top
    } else {
      const table = el.querySelector('table')
      const header = table?.rows[0]
      const cell = header?.cells[year ? year - first + 1 : header.cells.length - 1]
      if (cell && header)
        el.scrollLeft =
          cell.offsetLeft - (el.clientWidth + header.cells[0].offsetWidth - cell.offsetWidth) / 2
    }
    return () => {
      if (!selection) return
      selection.set(key, el.scrollLeft + ',' + el.scrollTop)
      const oldest = [...selection.keys()].filter((k) => k.startsWith('worldState:matrix:'))
      if (oldest.length > 30) selection.delete(oldest[0])
    }
  }, [selection, url, year, first])
  return (
    <div className="ws-scroll" ref={area} role="region" aria-label="领域与年份矩阵">
      <table
        className="ws-matrix"
        aria-label="用方向键切换领域与年份，按回车查看详情"
        onKeyDown={move}
        onFocus={remember}
      >
        {children}
      </table>
    </div>
  )
}
