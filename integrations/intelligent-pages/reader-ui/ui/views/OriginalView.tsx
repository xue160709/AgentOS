import type { Item, ViewProps } from '../client/types'
import { originalDocument } from '../client/data'
import { MissingOriginal } from './SourceView'
import { useReaderNavigation } from '../runtime/client-router'
import { labels, route } from '../../shared/catalog.js'
import { Section } from '../components/Section'

export const metadata = { title: '本地原件' }
export default function OriginalView({ params, searchParams }: ViewProps) {
  const nav = useReaderNavigation()
  const { id } = params
  const query = searchParams || {}
  const raw = new URLSearchParams(nav.search)
  if (Object.keys(query).some(k => raw.getAll(k).length > 1 || Array.isArray(query[k]))) {
    return <MissingOriginal id={id} />
  }
  const doc = originalDocument(id, query)
  if (!doc) return <MissingOriginal id={id} />
  const { entry, body, hasTopic, parentKind, citedCount, ref, sameFile, ranges, pinned } = doc
  const file = entry.path
  const siblings: Item[] = doc.siblings || []
  const marked = new Set<number>()
  const uniqueLines: number[] = []
  const pieces = []
  let cursor = 0
  for (const { start, end, line } of ranges) {
    pieces.push(body.slice(cursor, start))
    const first = !marked.has(line)
    if (first) uniqueLines.push(line)
    pieces.push(
      <mark id={first ? 'line-' + line : undefined} key={start}>
        {body.slice(start, end)}
      </mark>,
    )
    marked.add(line)
    cursor = end
  }
  pieces.push(body.slice(cursor))
  return (
    <Section kind={parentKind}>
      <article className="narrow">
        <div className="crumb returnBar">
          <button
            type="button"
            data-reader-back
            data-mm-label={'回到' + (hasTopic ? '这题的原文与出处' : '关联材料')}
            onClick={() => nav.goBack(route(id) + '#sources')}
          >
            ← 回到{hasTopic ? '这题的原文与出处' : '关联材料'}
          </button>
          <span>本地正文 · 原样阅读</span>
          {(pinned || citedCount > 0) && ranges[0] && (
            <a
              data-mm-label={(pinned ? '定位到' : '引用在') + '第' + ranges[0].line + '行'}
              href={'#line-' + ranges[0].line}
            >
              {pinned ? '定位到' : '引用在'}第 {ranges[0].line} 行 ↓
            </a>
          )}
        </div>
        {entry.proof === 'body' && (
          <div className="notice">已按登记路径和完整文件摘要核对，与入库原文一致。</div>
        )}
        {entry.proof === 'library' && (
          <div className="notice">历史原件已按入库批次、记录号和完整文件摘要核对。</div>
        )}
        {entry.proof === 'product' && (
          <div className="notice">Product Hunt 产品页 · {file.split('/')[2]} 采集。产品介绍来自发布方。</div>
        )}
        {ref && !sameFile && <div className="notice">原件与观澜标注时的版本不同，本页已隐藏行标记。</div>}
        {sameFile && (
          <div className="sourceActions">
            <b>{ref.title} · 原文所在行</b>
            {uniqueLines.map((line) => (
              <a data-mm-label={'第' + line + '行'} key={line} href={'#line-' + line}>
                第 {line} 行 ↓
              </a>
            ))}
          </div>
        )}
        {!sameFile && uniqueLines.length > 1 && (
          <div className="sourceActions">
            <b>原文引用所在行 · {uniqueLines.length} 处</b>
            {uniqueLines.map((line) => (
              <a data-mm-label={'第' + line + '行'} key={line} href={'#line-' + line}>
                第 {line} 行 ↓
              </a>
            ))}
          </div>
        )}
        {!pinned && ranges.length < citedCount && (
          <div className="notice">本地正文和摘录未能逐字对齐。请按原件核对。</div>
        )}
        <p className="filePath">{file}</p>
        <details className="laterIssues">
          <summary data-mm-label="查看完整文件摘要">查看完整文件摘要</summary>
          <p className="filePath">SHA-256　{entry.sha256}</p>
        </details>
        {siblings.length > 0 && <details className="relatedGroup">
          <summary data-mm-label="谁还用过这份原件">谁还用过这份原件 · {siblings.length}</summary>
          <p className="tip">这些材料引用同一份已核对的原件，不能算作独立佐证。</p>
          {siblings.map(x => <a className="row" key={x.id} data-mm-label={x.title} href={route(x.id)}>
            <div className="meta">{[labels[x.kind] || x.grp, x.day].filter(Boolean).join(' · ')}</div>
            <h3>{x.title}</h3>
          </a>)}
        </details>}
        <pre className="original">{pieces}</pre>
      </article>
    </Section>
  )
}
