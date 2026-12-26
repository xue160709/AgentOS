import { useReaderHost } from '../../host'
import { useState } from 'react'
import { writingURL } from '../../../writing-ui/writing/routes'
import { useResolved } from '../../../writing-ui/agentos/ui/links/client'
import { channelName } from '../../../writing-ui/agentos/ui/links/feedback'
import { useShelf } from '../../../writing-ui/agentos/ui/links/store'
import { RecordLabel, Retry } from './LibraryLinks'

export function DayUses({ day }: { day: string }) {
  const { writingAvailable } = useReaderHost()
  const shelf = useShelf()
  const used = shelf.uses.filter((u) => u.pin.day === day)
  const posts = shelf.posts.filter((p) => p.state === 'published' && p.day === day)
  const [open, show] = useState(false)
  const { result, failed, retry } = useResolved(open ? used.map((u) => u.pin) : [])
  if (!writingAvailable || (!used.length && !posts.length)) return null
  return (
    <div className="lk">
      <button
        type="button"
        data-mm-label="查看当日材料使用与发布"
        aria-expanded={open}
        onClick={() => show(!open)}
      >
        当日资料用于写作 {used.length} 次 · 当日发布 {posts.length} 篇
      </button>
      {open && (
        <div className="lk-group">
          {failed && <Retry retry={retry} />}
          {used.map((u, i) => (
            <div key={i}>
              <RecordLabel pin={u.pin} current={result?.[i]} />
              <a data-mm-label={'查看使用文章' + u.doc.name} href={writingURL(u.doc.id)}>
                {u.day} · {u.marker ? '引用' : '参考'} · {u.doc.name} →
              </a>
            </div>
          ))}
          {posts.map((p) => (
            <a
              key={p.id}
              data-mm-label={'查看当日发布文章' + p.doc.name}
              href={'/followers?post=' + encodeURIComponent(p.id)}
            >
              {channelName(p.platform)} · {p.doc.name} →
            </a>
          ))}
          <small>按资料日期列出已记录的文章引用和参考，不能据此认定某次运行产生了这条资料。</small>
        </div>
      )}
    </div>
  )
}
