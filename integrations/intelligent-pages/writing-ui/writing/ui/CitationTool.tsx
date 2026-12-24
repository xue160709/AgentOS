import { useEffect, useLayoutEffect, useState, useRef, type RefObject } from 'react'
import { BookMarked } from 'lucide-react'
import { isPageCurrent, pageSession } from '../../bridge'
import { internalRoute } from '../routes'
import { message } from '../contract'
import { copyText } from './client'
import type { EditorView } from 'prosemirror-view'
import { TextSelection } from 'prosemirror-state'
import { citationText, citationUrl, toggleCitation, useCitations, type Citation } from '../../hci/citations'
import { resolvePins } from '../../agentos/ui/links/client'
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
  const [session] = useState(() => pageSession())
  const [unverified, markUnverified] = useState<{ id: string; end: boolean }>()
  const [queued, setQueued] = useState<QueuedCitation[]>([])
  const count = shelf.materials.length + items.length + queued.length
  const label = '写作素材与引用'
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [checking, wait] = useState(false)
  const request = useRef(0)
  useEffect(() => {
    let live = true
    void session('citations').then(list => {
      if (live) setQueued(Array.isArray(list) ? list : [])
    }, error => { if (live && open) setError(message(error)) })
    return () => { live = false }
  }, [open, doc.id, session])
  async function remove(item: QueuedCitation) {
    try {
      await session('removeCitation', item.id)
      setQueued(list => list.filter(row => row.id !== item.id))
    } catch (error) { setError(message(error)) }
  }
  const excerpt = (item: QueuedCitation) => item.text.trim().replace(/\s+/g, ' ') + '（' + item.title + '）'
  async function insertQueued(item: QueuedCitation, end: boolean) {
    const token = ++request.current
    wait(true)
    setError('')
    markUnverified(undefined)
    try {
      if (!internalRoute(item.url)) throw Error('资料链接无效，请回到阅读页重新选择。')
      const verified = await verifyCitation(item, session)
      if (request.current !== token || !isPageCurrent(session)) return
      insertText(verified, excerpt(item), item.url, end)
    } catch (error) {
      if (request.current === token && isPageCurrent(session)) {
        setError(message(error))
        if (internalRoute(item.url)) markUnverified({ id: item.id, end })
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
    try {
      const [result] = await resolvePins([target])
      if (request.current !== token) return
      if (!result.pin) throw Error()
      insertText(result.pin, citationText(c), href)
    } catch {
      if (request.current === token) setError('论文暂不可用、信息已变或 DOI 不唯一，请回到论文页核对。')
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

          {!!queued.length && <p>待引用内容保存在本机。移除待引用条目不会更改正文。</p>}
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
                <Button label={'查看原文 ' + item.title} onClick={() => {
                  if (!internalRoute(item.url)) return setError('资料链接不可用，请回到阅读页重新选择。')
                  setOpen(false)
                  navigate(item.url)
                }}>查看原文</Button>
                <Button label={'移除 ' + item.title} disabled={checking} onClick={() => void remove(item)}>移除</Button>
                <Button label={'复制待引用文字 ' + item.title} onClick={() => {
                  void copyText(item.text).catch(e => setError(message(e)))
                }}>复制文字</Button>
                <Button label={'在文末插入 ' + item.title} disabled={disabled || checking}
                  onClick={() => void insertQueued(item, true)}>在文末插入</Button>
                <Button label={'插入引用 ' + item.title} disabled={disabled || checking}
                  className="wr-primary" onClick={() => void insertQueued(item, false)}>在光标处插入</Button>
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
