import { useState } from 'react'
import { useReaderHost } from '../../host'
import { SendToWriting } from './SendToWriting'
import { writingURL } from '../../../writing-ui/writing/routes'
import { queryLinks, resolvePins, useLookup, useResolved } from '../../../writing-ui/agentos/ui/links/client'
import { CheckedLink, RecordLabel, Retry, ShelfWarning } from './LibraryLinks'
import { bindDocument, linkPair, setMaterial, updateShelf, useShelf } from '../../../writing-ui/agentos/ui/links/store'
import { kindOf, missingLabels, pinKey, type Pin, type Resolution, type Shelf } from '../../../writing-ui/agentos/ui/links/types'

function Review({ pin, status }: { pin: Pin; status: Resolution['status'] }) {
  const [open, setOpen] = useState(false)
  const changed = status === 'changed'
  const action = changed ? '核对同编号条目' : '查找同标题条目'
  const { result, failed, retry } = useLookup(
    pinKey(pin) + status,
    async () => {
      if (!changed) {
        const records = await queryLinks<Pin[]>('search', pin.title.slice(0, 80), 'reader')
        return records.filter((p) => p.title === pin.title && p.kind === pin.kind)
      }
      const [r] = await resolvePins([
        { space: pin.space, id: pin.id, day: pin.space === 'finding' ? pin.day : undefined },
      ])
      return r.pin ? [r.pin] : []
    },
    open,
  )
  return (
    <div className="lk-label">
      <small className="lk-warning">{missingLabels[status as keyof typeof missingLabels]}</small>
      <span>原记录 · {pin.title}</span>
      <small>
        {kindOf(pin)} {pin.day} {pin.excerpt}
      </small>
      {(changed || (pin.space === 'read' && pin.title.length > 1)) && (
        <button type="button" data-mm-label={action} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? '收起核对' : action}
        </button>
      )}
      {open &&
        (failed ? (
          <Retry retry={retry} />
        ) : !result ? (
          <small>核对中…</small>
        ) : !result.length ? (
          <small>未找到可供对照的条目。</small>
        ) : (
          <>
            <small>仅供对照。可打开详情另存素材，原关联和已发表文章的来源保持不变。</small>
            {result.map((p) => (
              <div key={pinKey(p)} className="lk-label">
                <small>
                  当前库 · {kindOf(p)} {p.day}
                </small>
                <CheckedLink pin={p} />
                {p.excerpt && <small>{p.excerpt}</small>}
              </div>
            ))}
          </>
        ))}
    </div>
  )
}

export function shelfPins({ materials, uses, relations }: Shelf) {
  return [
    ...new Map(
      [...materials, ...uses.map((u) => u.pin), ...relations.flatMap((r) => [r.from, r.to])].map((p) => [
        pinKey(p),
        p,
      ]),
    ).values(),
  ]
}

export function ShelfView() {
  const shelf = useShelf()
  const pins = shelfPins(shelf)
  const { result, failed, retry } = useResolved(pins)
  return <>
    <ShelfWarning />
    {failed && <Retry retry={retry} />}
    <ShelfContents shelf={shelf} pins={pins} result={result}/>
  </>
}

export function ShelfContents({ shelf, pins, result }: { shelf: Shelf; pins: Pin[]; result?: Resolution[] }) {
  const { materials, uses, relations } = shelf
  const { call, writingAvailable, sharedDesk } = useReaderHost()
  const [filter, setFilter] = useState('')
  const matches = (p: Pin) => p.title.toLowerCase().includes(filter.trim().toLowerCase())
  const checked = new Map(pins.map((p, i) => [pinKey(p), result?.[i]]))
  const label = (pin: Pin) => <RecordLabel pin={pin} current={checked.get(pinKey(pin))} />
  const stale = pins.filter((p) => matches(p) && checked.get(pinKey(p)) && !checked.get(pinKey(p))?.pin)
  const entries = materials.filter(matches)
  const pairs = relations.filter((r) => matches(r.from) || matches(r.to))
  const articles = uses.filter(
    (r) => matches(r.pin) || r.doc.name.toLowerCase().includes(filter.trim().toLowerCase()),
  )
  return (
    <div className="lk">
      {!writingAvailable && <small>{sharedDesk ? '素材与关联在已关联的项目中可见。' : '素材和关联仅保存在本项目。'}点击“送到写作”并确认摘录，才能在写作项目中引用。</small>}
      {!pins.length ? (
        <p><a data-mm-label="浏览日报素材" href="/library/report">打开日报</a>，点「{sharedDesk ? '存到已关联书桌' : '存到本项目素材'}」，也可以在「查找关联」里连接两条资料。</p>
      ) : (
        <input
          type="search"
          placeholder="筛选资料与文章标题"
          data-mm-label="筛选个人关联"
          aria-label="筛选个人关联"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      {!!stale.length && (
        <div className="lk-group">
          <strong>需要复核 · {stale.length}</strong>
          {stale.map((p) => (
            <Review key={pinKey(p)} pin={p} status={checked.get(pinKey(p))!.status} />
          ))}
        </div>
      )}
      {!!entries.length && (
        <div className="lk-group">
          <strong>写作素材 · {entries.length}</strong>
          {entries.map((p) => (
            <div className="lk-row" key={pinKey(p)}>
              {label(p)}
              {checked.get(pinKey(p))?.pin && <SendToWriting pin={p} />}
              <button
                type="button"
                data-mm-label={'移除素材' + p.title}
                onClick={() => void updateShelf(setMaterial(p, false), call)}
              >
                移出素材
              </button>
            </div>
          ))}
          {writingAvailable && <a data-mm-label="去写作" href="/writing">去写作 →</a>}
        </div>
      )}
      {!!pairs.length && (
        <div className="lk-group">
          <strong>手动关联 · {pairs.length}</strong>
          {pairs.map(({ from, to, note }) => (
            <div className="lk-row" key={pinKey(from) + pinKey(to)}>
              <div>
                {label(from)}
                {note && <small>关联理由 · {note}</small>}
                {label(to)}
              </div>
              <button
                type="button"
                data-mm-label={'解除关联' + to.title}
                onClick={() => void updateShelf(linkPair(from, to, '', false), call)}
              >
                解除
              </button>
            </div>
          ))}
        </div>
      )}
      {!!articles.length && (
        <div className="lk-group">
          <strong>文章用过的资料 · {articles.length}</strong>
          {articles.map(({ doc, pin, marker, day }, i) => (
            <div className="lk-row" key={i}>
              <div>
                {writingAvailable
                  ? <a data-mm-label={'回看文章' + doc.name} href={writingURL(doc.id)}>{doc.name}</a>
                  : <span>{doc.name}</span>}
                <small>
                  {' '}
                  · {day} · {marker ? '正文引用' : '写作参考'}
                </small>
                {label(pin)}
              </div>
              {!marker && (
                <button
                  type="button"
                  data-mm-label={'取消参考' + pin.title}
                  onClick={() => void updateShelf(bindDocument(doc, pin, false), call)}
                >
                  取消参考
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {filter && !articles.length && !pairs.length && !entries.length && <p>没有匹配的记录。</p>}
    </div>
  )
}
