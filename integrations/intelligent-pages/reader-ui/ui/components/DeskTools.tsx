import { LocalForm } from '../../../writing-ui/writing/ui/Controls'
import { Bookmark, Copy, Download, Quote, NotebookPen } from 'lucide-react'
import { useRef, useState } from 'react'
import type { Attributes } from '../client/types'
import { checkedCall, message, useReaderHost, type Mark } from '../../host'
import { route } from '../../shared/catalog.js'
import { useShelf } from '../../../writing-ui/agentos/ui/links/store'
import { ShelfView } from '../links/ShelfView'
import { Section } from './Section'
import { useReaderNavigation } from '../runtime/client-router'

function itemURL(item: Attributes) {
  return typeof item.url === 'string' && /^\/(?:library\/report\?|research\/B-)/.test(item.url)
    ? item.url : route(item.id)
}

function bookmark(item: Attributes): Mark {
  return {
    id: item.id, title: item.title, group: item.grp || '', date: item.day || '',
    url: itemURL(item),
  }
}

export function Save({ item, full = false, removeLabel = false }: { item: Attributes; full?: boolean; removeLabel?: boolean }) {
  const { settings: { saved }, patch } = useReaderHost()
  const mark = saved.find(entry => entry.id === item.id)
  const [ask, setAsk] = useState(false)
  const label = mark ? (removeLabel ? '移除' : '已在书桌') : '加入书桌'
  const remove = () => {
    patch({ saved: saved.filter(entry => entry.id !== item.id) })
    setAsk(false)
  }
  return <>
    <button type="button" className={full ? 'save full' : 'save'}
      data-mm-label={label} title={label} aria-label={label} aria-pressed={!!mark}
      onClick={() => {
        if (!mark) patch({ saved: [bookmark(item), ...saved] })
        else if (mark.note) setAsk(!ask)
        else remove()
      }}>
      {removeLabel ? label : <><Bookmark size={17} fill={mark ? 'currentColor' : 'none'} />{full && label}</>}
    </button>
    {ask && mark && <span className="ref-confirm" role="group" aria-label="移除收藏确认">
      移除收藏和笔记？
      <button type="button" data-mm-label="确认移除" onClick={remove}>移除</button>
      <button type="button" data-mm-label="取消移除" onClick={() => setAsk(false)}>取消</button>
    </span>}
  </>
}

export function ReaderTools({ item, source, children }: { item: Attributes; source: string; children: React.ReactNode }) {
  const { call, settings, patch, notify } = useReaderHost()
  const mark = settings.saved.find(row => row.id === item.id)
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState(mark?.note || '')
  const [busy, setBusy] = useState(false)
  const content = useRef<HTMLDivElement>(null)
  const send = async (copy: boolean) => {
    if (busy) return
    setBusy(true)
    try {
      if (copy) {
        await checkedCall(call, 'copy', { text: source })
        notify('已复制 Markdown')
      } else {
        const root = content.current?.getRootNode() as (Node & { getSelection?(): Selection | null }) | undefined
        const selection = root?.getSelection?.() ?? content.current?.ownerDocument.getSelection()
        const excerpt = selection && content.current?.contains(selection.anchorNode)
          && content.current?.contains(selection.focusNode) ? selection.toString().trim() : ''
        const text = excerpt || source.trim().slice(0, 2000)
        if (!text) throw Error('请先选中需要引用的正文。')
        await checkedCall(call, 'cite', {
          id: item.id, title: item.title, text, url: itemURL(item),
          source: item.filename || [item.grp, item.day].filter(Boolean).join(' · '),
        })
        notify(excerpt ? '选段已加入写作待引用' : '开头摘录已加入写作待引用')
      }
    } catch (error) {
      notify(message(error))
    } finally { setBusy(false) }
  }
  return <>
    <div className="reference-tools">
      {(['阅读', '源码'] as const).map((label, index) => <button type="button" data-mm-label={label} key={label}
        aria-pressed={settings.raw === !!index} onClick={() => patch({ raw: !!index })}>{label}</button>)}
      <button type="button" data-mm-label="复制全文" disabled={!source || busy} onClick={() => void send(true)}><Copy size={14}/>复制全文</button>
      <button type="button" data-mm-label="加入待引用" disabled={busy || !source}
        title="选择段落再点击。未选中时摘录前 2000 字。" onMouseDown={event => event.preventDefault()}
        onClick={() => void send(false)}><Quote size={14}/>加入待引用</button>
      <button type="button" data-mm-label="笔记" aria-expanded={editing}
        onClick={() => { setNote(mark?.note || ''); setEditing(!editing) }}><NotebookPen size={14}/>{mark?.note ? '查看笔记' : '笔记'}</button>
    </div>
    {editing && <LocalForm className="reader-notes" onSubmit={event => {
      event.preventDefault()
      patch({ saved: [{ ...(mark ?? bookmark(item)), note: note.trim() }, ...settings.saved.filter(row => row.id !== item.id)] })
      setEditing(false)
    }}>
      <textarea data-mm-label="阅读笔记" aria-label="阅读笔记" placeholder="笔记保存在本项目的书桌中" rows={4} maxLength={8000}
        value={note} onChange={event => setNote(event.currentTarget.value)} />
      <button data-mm-label="保存笔记" type="submit">保存笔记</button>
      <button data-mm-label="取消编辑" type="button" onClick={() => setEditing(false)}>取消</button>
    </LocalForm>}
    <div ref={content} className="reader-copy">
      {settings.raw ? <pre className="original" data-testid="report-source">{source || '暂无源码'}</pre> : children}
    </div>
  </>
}

export function savedMarkdown(saved: Mark[]) {
  return saved.map(item => [
    '## ' + item.title, [item.group, item.date].filter(Boolean).join(' · '), item.note?.trim(),
    /^\/(?!\/)[^\\\r\n]+$/.test(item.url) && '[回到资料](' + item.url.replaceAll(')', '%29') + ')',
  ].filter(Boolean).join('\n\n')).join('\n\n')
}

function SavedNote({ item }: { item: Mark }) {
  const { settings: { saved }, patch } = useReaderHost()
  const [editing, edit] = useState(false)
  const [note, setNote] = useState(item.note || '')
  return <article className="memo">
    <div className="split">
      <span className="eyebrow">{[item.group, item.date].filter(Boolean).join(' · ')}</span>
      <Save removeLabel item={item}/>
    </div>
    <h2><a data-mm-label={item.title} href={item.url}>{item.title} ↗</a></h2>
    {editing ? <LocalForm className="reader-notes" onSubmit={() => {
      patch({ saved: saved.map(row => row.id === item.id ? { ...row, note: note.trim() } : row) })
      edit(false)
    }}>
      <textarea data-mm-label="书桌笔记" aria-label="书桌笔记" rows={4} maxLength={8000}
        value={note} onChange={event => setNote(event.target.value)} />
      <button data-mm-label="保存笔记" type="submit">保存笔记</button>
      <button data-mm-label="取消编辑" type="button" onClick={() => edit(false)}>取消</button>
    </LocalForm> : <>
      {item.note && <p>{item.note}</p>}
      <button type="button" data-mm-label="编辑笔记" onClick={() => { setNote(item.note || ''); edit(true) }}>
        <NotebookPen size={14} /> {item.note ? '编辑笔记' : '写笔记'}
      </button>
    </>}
  </article>
}

export async function exportSaved(call: Parameters<typeof checkedCall>[0], saved: Mark[]) {
  return (await checkedCall(call, 'exportMarkdown', { title: '我的书桌', text: savedMarkdown(saved) })) === true
}

function SavedNotes() {
  const { settings: { saved }, call, notify } = useReaderHost()
  const [query, setQuery] = useState('')
  const [busy, wait] = useState(false)
  const visible = saved.filter(item => [item.title, item.group, item.note, item.date].join(' ').toLowerCase().includes(query.toLowerCase().trim()))
  async function exportFile() {
    if (busy) return
    wait(true)
    try {
      if (await exportSaved(call, saved)) notify('已导出书桌 Markdown')
    } catch (error) { notify(message(error)) }
    finally { wait(false) }
  }
  if (!saved.length) return <div className="desk-invite">
    <h2>还没有收藏</h2><p>在报告或资料旁点击书签，就能在这里记笔记。</p>
    <a data-mm-label="浏览日报与周刊" href="/library/report">浏览日报与周刊 →</a>
  </div>
  return <>
    <div className="split">
      <p className="muted">导出包含全部收藏、笔记和本机链接。</p>
      <button type="button" className="solid" data-mm-label="导出 Markdown" disabled={busy} onClick={() => void exportFile()}>
        <Download size={16} />导出 Markdown
      </button>
    </div>
    <div className="ledger-tools library-tools">
      <input data-mm-label="筛选书桌" aria-label="筛选书桌" type="search" value={query} placeholder="搜索收藏和笔记" onChange={e => setQuery(e.target.value)} />
      <span className="ledger-count">{visible.length} 篇</span>
    </div>
    {visible.map(item => <SavedNote item={item} key={item.id} />)}
    {!visible.length && <p>没有匹配的收藏。</p>}
  </>
}

export function Bookmarks({ view }: { view?: string }) {
  const { settings: { saved }, sourceSelector } = useReaderHost()
  const nav = useReaderNavigation()
  const shelf = useShelf()
  const active = view === 'links' ? 'links' : 'saved'
  const tabs = [
    ['saved', '收藏与笔记', saved.length],
    ['links', '素材与关联', shelf.materials.length + shelf.uses.length + shelf.relations.length],
  ] as const
  return <Section kind="desk">
    <div className="saved-desk">
      <div className="crumb">
        <button type="button" data-reader-back data-mm-label={nav.returnLabel || '返回日报'} onClick={() => nav.goBack()}>← {nav.returnLabel || '返回日报'}</button>
      </div>
      <div className="split"><h1>我的书桌</h1>{sourceSelector}<small>仅本项目</small></div>
      <nav className="desk-tabs" aria-label="书桌内容">
        {tabs.map(([key, text, count]) => <a key={key} data-mm-label={text} href={'/desk?view=' + key}
          aria-current={key === active ? 'page' : undefined}>{text}<span>{count}</span></a>)}
      </nav>
      {active === 'saved' ? <SavedNotes /> : <ShelfView />}
    </div>
  </Section>
}
