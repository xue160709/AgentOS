import { checkedCall, message, useReaderHost } from '../../host'
import { useState, type FocusEvent, type ReactNode } from 'react'
import { Check, Copy, AlertCircle } from 'lucide-react'
import type { Root } from 'hast'

// Wrap after citation linking so table rows and the original source offsets survive.
export function reportBlocks() {
  return (tree: Root) => {
    tree.children = tree.children.map(child => {
      if (child.type !== 'element' || !child.position) return child
      return {
        type: 'element', tagName: 'section', properties: { className: ['report-block'] },
        children: [child], position: child.position,
      }
    })
  }
}

export function ReportBlock({ source, children }: { source: string; children: ReactNode }) {
  const { call, notify } = useReaderHost()
  const [state, setState] = useState<'copy' | 'done' | 'failed'>('copy')
  const [busy, setBusy] = useState(false)
  async function copy() {
    if (busy || !source) return
    setBusy(true)
    try {
      await checkedCall(call, 'copy', { text: source })
      setState('done')
      notify('已复制此块 Markdown')
    } catch (error) {
      setState('failed')
      notify('复制失败：' + message(error))
    } finally {
      setBusy(false)
    }
  }
  function handleBlur(event: FocusEvent<HTMLElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setState('copy')
  }
  const label = state === 'copy' ? '复制此块 Markdown' : state === 'done' ? '已复制' : '复制失败，请手动选择'
  const Icon = state === 'copy' ? Copy : state === 'done' ? Check : AlertCircle
  return (
    <section className="report-block wr-html" onMouseLeave={() => setState('copy')} onBlur={handleBlur}>
      <button type="button" data-state={state} disabled={!source || busy}
        data-mm-label={label} aria-label={label} title={label} onClick={() => void copy()}><Icon size={14} /></button>
      {children}
    </section>
  )
}
