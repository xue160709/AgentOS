import { useReaderHost } from '../../host'
import { useState, type ReactNode } from 'react'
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
  const { call } = useReaderHost()
  const [state, setState] = useState<'copy' | 'done' | 'failed'>('copy')
  async function copy() {
    try {
      const result = await call('copy', { text: source })
      if (result?.ok === false) throw Error(result.error)
      setState('done')
    } catch {
      setState('failed')
    }
  }
  const label = state === 'copy' ? '复制此块 Markdown' : state === 'done' ? '已复制' : '复制失败，请手动选择'
  const Icon = state === 'copy' ? Copy : state === 'done' ? Check : AlertCircle
  return (
    <section className="report-block wr-html" onMouseLeave={() => setState('copy')} onBlur={() => setState('copy')}>
      <button type="button" data-mm-label={label} aria-label={label} title={label} onClick={copy}><Icon size={14} /></button>
      {children}
    </section>
  )
}
