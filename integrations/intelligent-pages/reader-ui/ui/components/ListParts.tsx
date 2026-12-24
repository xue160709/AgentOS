import type { Attributes } from '../client/types'
import { route, labels, href } from '../../shared/catalog.js'
import { ArrowUpRight } from 'lucide-react'
import { sourceFiles } from '../client/data'
import { readingMaterials } from '../client/research'

export function Row({ x, reason = true }: { x: Attributes; reason?: boolean }) {
  return (
    <a data-mm-label={x.title || x.grp} href={route(x.id)} className="row">
      <div className="meta">
        {[x.kind === 'note' ? '《' + x.title + '》' : x.grp || labels[x.kind], x.day].filter(Boolean).join(' · ')}
      </div>
      <h3>
        {x.kind === 'note' && x.lead
          ? x.lead.length > 48
            ? x.lead.slice(0, 48) + '…'
            : x.lead
          : x.title || x.grp}
      </h3>
      {reason && x.reason && <small>{x.reason}</small>}
    </a>
  )
}
export function LocalLink({
  id,
  n,
  line,
  children,
}: {
  id: string
  n: number
  line?: number
  children?: React.ReactNode
}) {
  if (n < 0) return null
  // The RPC accepts only the item's registered, versioned source. Never pass a path.
  const path = sourceFiles(id)[n]
  const source = readingMaterials(id).find(m => m.path === path)
  if (!source?.ref || !source.sha256) return <span>{children || '原件未登记'}</span>
  const location = line && id.startsWith('report-')
    ? { ref: source.ref, sha: source.sha256, at: line }
    : { ref: source.ref, digest: source.sha256 }
  return (
    <a
      data-mm-label={typeof children === 'string' ? children : '读本地原件'}
      className="sourceLink"
      href={href('/original/' + encodeURIComponent(id), location) + (line ? '#line-' + line : '')}
    >
      {children || '读本地原件'} <ArrowUpRight size={14} />
    </a>
  )
}
export function Source({ href, children, id }: { href?: string; children: React.ReactNode; id?: string }) {
  if (!href || !/^https?:\/\//.test(href)) return <>{children}</>
  return (
    <a
      data-mm-label={typeof children === 'string' ? children : '打开来源链接'}
      id={id}
      rel="noreferrer"
      href={href}
    >
      {children} ↗
    </a>
  )
}
