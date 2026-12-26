import { useEffect, useRef, useState } from 'react'
import { checkedCall, useReaderHost, message } from '../../host'
import { LibraryLinks } from '../../ui/links/LibraryLinks'
import { Save } from '../../ui/components/DeskTools'
import { WRITING_PATH } from '../../../writing-ui/writing/routes'
import { hciDoi } from './routes'
import { citationUrl, citationText, type Citation } from '../../../writing-ui/hci/citations'

type State =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'done' }
  | { kind: 'error'; detail: string }

export function Cite({ item }: { item: Citation }) {
  const { call, writingAvailable } = useReaderHost()
  const [state, setState] = useState<State>({ kind: 'idle' })
  const seqRef = useRef(0)
  const busyRef = useRef(false)

  const doi = item.doi
  const valid = Boolean(citationUrl(doi))
  const doiKey = doi.toLowerCase()

  useEffect(() => {
    seqRef.current += 1
    busyRef.current = false
    setState({ kind: 'idle' })
    return () => {
      seqRef.current += 1
      busyRef.current = false
    }
  }, [doiKey, call])

  if (!valid) return null

  const busy = state.kind === 'busy'
  const done = state.kind === 'done'
  const address = hciDoi(doi)

  const handleClick = async () => {
    if (busyRef.current || done) return
    const token = ++seqRef.current
    busyRef.current = true
    setState({ kind: 'busy' })
    try {
      const accepted = await checkedCall(call, 'cite', {
        id: 'paper:' + doi.toLowerCase(),
        title: item.title,
        source: doi,
        url: address,
        text: citationText(item),
      })
      if (seqRef.current !== token) return
      busyRef.current = false
      setState({ kind: accepted === false ? 'idle' : 'done' })
    } catch (cause) {
      if (seqRef.current !== token) return
      busyRef.current = false
      setState({ kind: 'error', detail: message(cause) })
    }
  }

  return (
    <div className="ks-line hc-cite">
      <button
        type="button"
        data-mm-label="加入写作待引用"
        className="ks-btn"
        disabled={busy || done}
        aria-busy={busy}
        onClick={handleClick}
      >
        {busy ? '确认中…' : done ? '已加入写作待引用' : state.kind === 'error' ? '重试加入写作待引用' : '加入写作待引用'}
      </button>
      <Save full item={{
        id: 'paper:' + doiKey, title: item.title, day: String(item.year), grp: 'HCI 论文', url: address,
      }} />
      <LibraryLinks compact target={{
        space: 'paper', id: doiKey, title: item.title, day: String(item.year),
      }} />
      {done && (
        <>
          {writingAvailable && <a className="ks-link" data-mm-label="去写作" href={WRITING_PATH}>去写作 →</a>}
          <span className="ks-meta" role="status">已加入待引用，可在写作项目中核对来源或移出列表。</span>
        </>
      )}
      {state.kind === 'error' && (
        <span className="ks-meta" role="alert">
          加入待引用失败：{state.detail}，请重试。
        </span>
      )}
    </div>
  )
}
