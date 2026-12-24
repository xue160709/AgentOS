import type { ViewProps } from '../client/types'
import { originalDocument } from '../client/data'
import { notFound } from '../runtime/navigation'
import { route } from '../../shared/catalog.js'
import { Section } from '../components/Section'

export const metadata = { title: '本地原件' }
export default function OriginalView({ params, searchParams }: ViewProps) {
  const { id } = params
  const query = searchParams || {}
  const doc = originalDocument(id, query)
  if (!doc) notFound()
  const { entry, body, hasTopic, parentKind, citedCount, ref, sameFile, ranges, pinned } = doc
  const file = entry.path
  const marked = new Set()
  const pieces = []
  let cursor = 0
  for (const { start, end, line } of ranges) {
    pieces.push(body.slice(cursor, start))
    pieces.push(
      <mark id={marked.has(line) ? undefined : 'line-' + line} key={start}>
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
          <a
            data-reader-back
            data-mm-label={'回到' + (hasTopic ? '这题的原文与出处' : '关联材料')}
            href={route(id) + '#sources'}
          >
            ← 回到{hasTopic ? '这题的原文与出处' : '关联材料'}
          </a>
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
            {ranges.map((r) => (
              <a data-mm-label={'第' + r.line + '行'} key={r.line} href={'#line-' + r.line}>
                第 {r.line} 行 ↓
              </a>
            ))}
          </div>
        )}
        {!pinned && ranges.length < citedCount && (
          <div className="notice">本地正文和摘录未能逐字对齐。请按原件核对。</div>
        )}
        <p className="filePath">{file}</p>
        <pre className="original">{pieces}</pre>
      </article>
    </Section>
  )
}
