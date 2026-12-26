import { useContext, useEffect, useLayoutEffect, useState, useRef, type RefObject } from 'react'
import { BookMarked } from 'lucide-react'
import { isPageCurrent, pageSession } from '../../bridge'
import { internalRoute } from '../routes'
import { message } from '../contract'
import { copyText } from './client'
import type { EditorView } from 'prosemirror-view'
import { TextSelection } from 'prosemirror-state'
import { citationText, citationUrl, toggleCitation, useCitations, type Citation } from '../../hci/citations'
import { Edition, resolvePins } from '../../agentos/ui/links/client'
import { MaterialList } from './MaterialList'
import { trackInsertion, useShelf, sourcesFor } from '../../agentos/ui/links/store'
import { type DocumentInfo, type Pin } from '../../agentos/ui/links/types'
import { Button, Modal } from './Controls'
import { commit } from './blocks/commands'
import { m, n } from './blocks/schema'

import { verifyCitation, type QueuedCitation } from './verifyCitation'
export function CitationTool({
  editor,
  disabled,
  doc,
  navigate,
}: {
  editor: RefObject<EditorView | null>
  disabled: boolean
  doc: DocumentInfo
  navigate: (path: string) => void
}) {
  const items = useCitations()
  const shelf = useShelf()
  const { generation } = useContext(Edition)
  const [session] = useState(() => pageSession())
  const [unverified, markUnverified] = useState<{ id: string; end: boolean }>()
  const [copied, setCopied] = useState<string>()
  const [queued, setQueued] = useState<QueuedCitation[]>([])
  const [queueState, setQueueState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [reload, retry] = useState(0)
  const count = shelf.materials.length + items.length + queued.length
  const label = '写作素材与引用'
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [checking, wait] = useState(false)
  const request = useRef(0)
  const queueRevision = useRef(0)
  useEffect(() => {
    let live = true
    const load = (reportError: boolean) => {
      if (!isPageCurrent(session)) return
      const revision = ++queueRevision.current
      void session('citations').then(list => {
        if (!live || revision !== queueRevision.current || !isPageCurrent(session)) return
        if (!Array.isArray(list)) throw Error('待引用清单无法读取。')
        setQueued(list)
        setQueueState('ready')
      }).catch(error => {
        if (!live || revision !== queueRevision.current || !isPageCurrent(session)) return
        setQueueState('failed')
        if (reportError) setError(message(error))
      })
    }
    load(open)
    const refresh = () => {
      if (!document.hidden) load(false)
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      live = false
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [open, doc.id, session, generation, reload])
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(undefined), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])
  async function remove(item: QueuedCitation) {
    try {
      await session('removeCitation', item.id)
      if (!isPageCurrent(session)) return
      ++queueRevision.current
      setQueued(list => list.filter(row => row.id !== item.id))
      if (unverified?.id === item.id) {
        markUnverified(undefined)
        setError('')
      }
    } catch (error) { if (isPageCurrent(session)) setError(message(error)) }
  }
  const excerpt = (item: QueuedCitation) => item.text.trim().replace(/\s+/g, ' ') + '（' + item.title + '）'
  async function handleExcerpt(item: QueuedCitation, action: 'view' | 'end' | 'cursor') {
    const token = ++request.current
    wait(true)
    setError('')
    markUnverified(undefined)
    try {
      if (!internalRoute(item.url)) throw Error('资料链接无效，请回到阅读页重新选择。')
      const verified = await verifyCitation(item, session)
      if (request.current !== token || !isPageCurrent(session)) return
      if (action === 'view') {
        setOpen(false)
        navigate(item.url)
      } else if (verified?.space === 'paper') insertText(verified, item.text, citationUrl(verified.id), action === 'end')
      else insertText(verified, excerpt(item), item.url, action === 'end')
    } catch (error) {
      if (request.current === token && isPageCurrent(session)) {
        setError(message(error))
        if (action !== 'view' && internalRoute(item.url) && !item.recordId?.startsWith('paper:')) markUnverified({ id: item.id, end: action === 'end' })
      }
    } finally {
      if (request.current === token) wait(false)
    }
  }
  useLayoutEffect(
    () => () => {
      request.current++
    },
    [doc.id, open],
  )
  async function insert(c: Citation) {
    const href = citationUrl(c.doi)
    if (!href) return
    const doi = c.doi.toLowerCase()
    const token = ++request.current
    const target = {
      space: 'paper' as const,
      id: doi,
      title: c.title,
      day: String(c.year),
      authors: c.authors,
      venue: c.venue,
    }
    wait(true)
    setError('')
    markUnverified(undefined)
    try {
      const [result] = await resolvePins([target])
      if (request.current !== token || !isPageCurrent(session)) return
      if (!result.pin) throw Error()
      insertText(result.pin, citationText(c), href)
    } catch {
      if (request.current === token && isPageCurrent(session))
        setError('论文暂不可用、信息已变或 DOI 不唯一，请回到论文页核对。')
    } finally {
      if (request.current === token) wait(false)
    }
  }
  function insertText(pin: Pin | undefined, value: string, href?: string, end = false) {
    const view = editor.current
    if (
      !view ||
      view.isDestroyed ||
      !view.dom.isConnected ||
      view.dom.closest('[hidden]') ||
      view.composing ||
      disabled
    )
      return
    const state = view.state
    const { $from, empty } = state.selection
    if (
      !end && (!empty ||
      !(state.selection instanceof TextSelection) ||
      $from.parent.type !== n.paragraph ||
      $from.marks().some((mark) => mark.type === m.link))
    ) {
      setError('请关闭此窗口，把光标放到正文段落中，避开选区和链接，再插入。')
      return
    }
    const text = state.schema.text(value, href ? [m.link.create({ href })] : [])
    const tr = end ? state.tr.insert(state.doc.content.size, n.paragraph.create(null, text))
      : state.tr.insert($from.pos, text)
    if (end) tr.setSelection(TextSelection.atEnd(tr.doc))
    view.dispatch(commit(tr.setStoredMarks([])))
    if (pin) trackInsertion(doc, pin, href || value, href ? value : undefined)
    setOpen(false)
    requestAnimationFrame(() => {
      if (!view.isDestroyed && view.dom.isConnected && !view.dom.closest('[hidden]')) view.focus()
    })
  }
  return (
    <>
      <Button
        label={label}
        caption={count ? '引用 ' + count : sourcesFor(shelf, doc.id).length ? '本文参考' : '引用'}
        icon={BookMarked}
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          wait(false)
          setQueueState('loading')
          setOpen(true)
          markUnverified(undefined)
          setError('')
        }}
      />
      {open && (
        <Modal title={label} onClose={() => setOpen(false)}>
          {!!items.length && (
            <p>在正文光标处插入带 DOI 链接的文献。论文待选列表只保留在此窗口，移除不会更改已插入的引用。</p>
          )}
          {error && <p role="alert">{error}</p>}

          {queueState === 'loading' && <p role="status">正在读取待引用清单…</p>}
          {queueState === 'failed' && <p role="alert">暂时无法更新待引用清单。
            <Button label="重新读取待引用" onClick={() => {
              setError('')
              setQueueState('loading')
              retry(n => n + 1)
            }}>重新读取</Button></p>}
          {!!queued.length && <p>待引用 · {queued.length} 份已确认的摘录保存在本机。查看原文及移除摘录均不会更改正文。</p>}
          {queued.some(item => item.recordId?.startsWith('paper:')) &&
            <p>插入论文前会核对 DOI 和题录。正文保留 DOI 链接，来源记录可回到论文页。</p>}
          {queued.map(item => (
            <section key={item.id} className="wr-citation wr-material">
              <strong>{item.title}</strong>
              {item.source && <small>{item.source}</small>}
              <blockquote>{item.text}</blockquote>
              {unverified?.id === item.id && <div className="wr-citation-review">
                <p>插入时会加上「待核对」标记，并保留来源链接。核对前不计入已确认的引用。</p>
                <Button label={'以待核对摘录插入 ' + item.title} caption="以待核对摘录插入"
                  disabled={checking || disabled} onClick={() => {
                    if (isPageCurrent(session) && internalRoute(item.url))
                      insertText(undefined, '【待核对】' + excerpt(item), item.url, unverified.end)
                  }} />
              </div>}
              <footer>
                <Button label={'查看原文 ' + item.title} disabled={checking}
                  onClick={() => void handleExcerpt(item, 'view')}>查看原文</Button>
                <Button label={'移除 ' + item.title} disabled={checking} onClick={() => void remove(item)}>移除</Button>
                <Button label={'复制待引用文字 ' + item.title} onClick={() => {
                  void copyText(item.text).then(
                    () => { if (isPageCurrent(session)) setCopied(item.id) },
                    e => { if (isPageCurrent(session)) setError(message(e)) },
                  )
                }}>{copied === item.id ? '已复制' : '复制文字'}</Button>
                <Button label={'在文末插入 ' + item.title} disabled={disabled || checking}
                  onClick={() => void handleExcerpt(item, 'end')}>在文末插入</Button>
                <Button label={'插入引用 ' + item.title} disabled={disabled || checking}
                  className="wr-primary" onClick={() => void handleExcerpt(item, 'cursor')}>在光标处插入</Button>
              </footer>
            </section>
          ))}
          {items.map((c) => (
            <section key={c.doi} className="wr-citation">
              <strong>{citationText(c)}</strong>
              <p>{c.doi}</p>
              <footer>
                <Button label={'移除 ' + c.title} onClick={() => toggleCitation(c)}>
                  移除
                </Button>
                <Button
                  className="wr-primary"
                  label={'插入 ' + c.title}
                  disabled={disabled || checking}
                  onClick={() => void insert(c)}
                >
                  插入
                </Button>
              </footer>
            </section>
          ))}
          <MaterialList
            doc={doc}
            showGuide={queueState === 'ready' && !queued.length && !items.length}
            insert={insertText}
            disabled={disabled || checking}
            navigate={(path) => {
              setOpen(false)
              navigate(path)
            }}
          />
        </Modal>
      )}
    </>
  )
}
