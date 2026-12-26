import { LocalForm } from '../../../writing-ui/writing/ui/Controls'
import { ArrowUpRight, Bookmark, Check, Copy, Download, Plus, Quote, NotebookPen, X } from 'lucide-react'
import { useContext, useRef, useState, type ReactNode } from 'react'
import type { Attributes } from '../client/types'
import { checkedCall, deskName, message, useReaderHost, type HostCall } from '../../host'
import { labels, route } from '../../shared/catalog.js'
import { useShelf } from '../../../writing-ui/agentos/ui/links/store'
import { readTarget, type Resolution } from '../../../writing-ui/agentos/ui/links/types'
import { resolvePins, useResolved } from '../../../writing-ui/agentos/ui/links/client'
import { CheckedLink, LibraryLinks, Retry } from '../links/LibraryLinks'
import { ShelfView } from '../links/ShelfView'
import { Section } from './Section'
import { time } from './ResearchParts'
import { localDay } from '../model/research/records-shared'
import { useReaderNavigation } from '../runtime/client-router'
import { nextBatch, ReaderQueryContext, ReaderUnavailableError } from '../runtime/client-query'
import { Activity, OpenActions, ResearchAgenda, useDeskFilter, type PersonalDesk } from './DeskActivity'
import { directURL, itemURL, markKey, savedMarkdown, useBookmark, useDeskWrite, verifiedPin, type DeskAngle, type DeskMark } from './DeskMarks'
import { useBatches } from './More'

export { savedMarkdown }

function Remove({ mark, full, removeLabel, mutation }: {
  mark: DeskMark; full?: boolean; removeLabel?: boolean; mutation: ReturnType<typeof useDeskWrite>
}) {
  const { write, saving, writing } = mutation
  const [ask, setAsk] = useState(false)
  const host = useReaderHost()
  const label = removeLabel ? '移除' : '已在' + deskName(host)
  const remove = async () => {
    if (await write(mark, null)) setAsk(false)
  }
  return <>
    <button type="button" className={full ? 'save full' : 'save'}
      data-mm-label={label} title={label} aria-label={label} aria-pressed disabled={saving}
      onClick={() => {
        if (writing()) return
        if (mark.note || mark.angle) setAsk(!ask)
        else void remove()
      }}>
      {removeLabel ? label : <><Bookmark size={17} fill="currentColor" />{full && label}</>}
    </button>
    {ask && <span className="ref-confirm" role="group" aria-label="移除收藏确认">
      移除这条收藏和已保存的写法、笔记？
      <button type="button" data-mm-label="确认移除" disabled={saving} onClick={() => void remove()}>移除</button>
      <button type="button" data-mm-label="取消移除" disabled={saving} onClick={() => { if (!writing()) setAsk(false) }}>取消</button>
    </span>}
  </>
}

export function Save({ item, full = false, removeLabel = false }: { item: Attributes; full?: boolean; removeLabel?: boolean }) {
  const host = useReaderHost()
  const mutation = useBookmark(item)
  const { mark, put, failed, retry, checking } = mutation
  if (mark) return <Remove key={markKey(mark)} mark={mark} full={full} removeLabel={removeLabel} mutation={mutation} />
  const label = failed ? '重新核对收藏' : checking ? '核对收藏中' : '加入' + deskName(host)
  return <button type="button" className={full ? 'save full' : 'save'} disabled={checking}
    data-mm-label={label} title={label} aria-label={label} aria-pressed={false}
    onClick={() => failed ? retry() : void put()}>
    <Bookmark size={17} />{full && label}
  </button>
}

export function Choose({ item, angle }: { item: Attributes; angle: DeskAngle }) {
  const { mark, put, failed, retry, checking } = useBookmark(item)
  const selected = mark?.angle?.name === angle.name
  const action = failed ? '重新核对收藏' : checking ? '核对收藏中' :
    selected ? '已选到书桌' : mark?.angle ? '改选这条写法' : '选这条写法'
  return <button type="button" className="choose" data-mm-label={action} aria-pressed={selected} disabled={checking}
    title={selected ? '取消这条写法，保留收藏和笔记' : action}
    onClick={() => failed ? retry() : void put({ angle: selected ? null : { name: angle.name, plan: angle.plan || '' } })}>
    {selected ? <Check size={15} /> : <Plus size={15} />}{action}
  </button>
}

type ReaderToolsProps = { item: Attributes; source: string; children: ReactNode }
export function ReaderTools(props: ReaderToolsProps) {
  // 同一路由切换判断版本或日期时，不能把上一个条目的编辑内容保存到新条目。
  const { item } = props
  const { sourceId } = useReaderHost()
  return <ArticleTools key={JSON.stringify([sourceId, item.id, itemURL(item), item.linkHash])} {...props} />
}

function ArticleTools({ item, source, children }: ReaderToolsProps) {
  const host = useReaderHost()
  const { call, settings, patch, notify } = host
  const { mark, put, failed, retry, checking, saving, writing } = useBookmark(item)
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
        // 读书笔记的正文还可能包含个人想法，未选段时只提取书中原文。
        const fallback = item.kind === 'note'
          ? item.blocks?.find((block: Attributes) => typeof block?.quote === 'string' && block.quote.trim())?.quote || ''
          : source
        const text = excerpt || fallback.trim().slice(0, 2000)
        if (!text) throw Error('请先选中需要引用的正文。')
        await checkedCall(call, 'cite', {
          id: item.id, title: item.title, text, url: itemURL(item),
          source: item.filename || [item.grp, item.day].filter(Boolean).join(' · '),
          ...(item.linkHash ? { sourceHash: item.linkHash } : {}),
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
        title={item.kind === 'note' ? '选中段落后点击，未选中时仅摘录书中原文。' : '选择段落再点击。未选中时摘录前 2000 字。'} onMouseDown={event => event.preventDefault()}
        onClick={() => void send(false)}><Quote size={14}/>加入待引用</button>
      <button type="button" data-mm-label="笔记" aria-expanded={editing} disabled={checking}
        onClick={() => { if (!writing()) { setNote(mark?.note || ''); setEditing(!editing) } }}><NotebookPen size={14}/>{mark?.note ? '查看笔记' : '笔记'}</button>
    </div>
    {editing && <LocalForm className="reader-notes" onSubmit={event => {
      event.preventDefault()
      void put({ note: note.trim() }).then(ok => { if (ok) setEditing(false) })
    }}>
      <textarea data-mm-label="阅读笔记" aria-label="阅读笔记" placeholder={'笔记保存到' + deskName(host)} rows={4} maxLength={8000}
        value={note} disabled={checking} onChange={event => { if (!writing()) setNote(event.currentTarget.value) }} />
      <button data-mm-label="保存笔记" type="submit" disabled={checking || !!failed}>{saving ? '正在保存…' : checking ? '核对收藏中…' : '保存笔记'}</button>
      {failed && <Retry retry={retry} />}
      <button data-mm-label="取消编辑" type="button" disabled={checking} onClick={() => { if (!writing()) setEditing(false) }}>取消</button>
    </LocalForm>}
    <div ref={content} className="reader-copy">
      {settings.raw ? <pre className="original" data-testid="report-source">{source || '暂无源码'}</pre> : children}
    </div>
  </>
}

function SavedNote({ item, current }: { item: DeskMark; current?: Resolution }) {
  const mutation = useDeskWrite(markKey(item))
  const { saving, writing, write } = mutation
  const [editing, edit] = useState(false)
  const [note, setNote] = useState(item.note || '')
  const pin = verifiedPin(item, current)
  const direct = directURL(item)
  const change = (updated: DeskMark) => write(item, updated)
  const category = item.kind && Object.hasOwn(labels, item.kind) ? labels[item.kind] : ''
  const clearAngle = () => {
    const next = { ...item }
    delete next.angle
    void change(next)
  }
  return <article className="memo">
    <div className="split">
      <span className="eyebrow">{[category, item.group !== category && item.group, item.date].filter(Boolean).join(' · ')}</span>
      <Remove mark={item} removeLabel mutation={mutation} />
    </div>
    <h2>
      {pin ? <CheckedLink pin={pin}>{item.title} <ArrowUpRight size={17} /></CheckedLink> :
        direct ? <a data-mm-label={item.title} href={direct}>{item.title} ↗</a> : item.title}
    </h2>
    {!direct && !pin && <small>{!current ? '来源尚未核对' : '原条目缺失、已变化或无法唯一定位。已保留收藏和笔记。'}</small>}
    {pin && <>
      {current?.status === 'moved' && <small>已按相同内容定位新编号</small>}
      {!item.pin && <div className="lk-tools">
        <small>旧收藏 · 仅核对了标题与日期</small>
        <button type="button" data-mm-label="确认收藏版本" disabled={saving} onClick={() => void change({ ...item, pin })}>确认当前版本</button>
      </div>}
      <LibraryLinks target={pin} />
    </>}
    {item.angle && <div className="desk-angle">
      <strong>{item.angle.name}</strong>
      <p>{item.angle.plan}</p>
      {pin && <a data-mm-label="换个写法" href={route(pin.id) + '#angles'}>换个写法 →</a>}
      <button type="button" data-mm-label="取消所选写法" disabled={saving} onClick={clearAngle}>取消所选写法</button>
    </div>}
    {editing ? <LocalForm className="reader-notes" onSubmit={event => {
      event.preventDefault()
      void change({ ...item, note: note.trim() }).then(ok => { if (ok) edit(false) })
    }}>
      <textarea autoFocus data-mm-label="书桌笔记" aria-label="书桌笔记" rows={4} maxLength={8000}
        placeholder="记下打算采访的人、还要核实的细节……"
        value={note} disabled={saving} onChange={event => { if (!writing()) setNote(event.currentTarget.value) }} />
      <button data-mm-label="保存笔记" type="submit" disabled={saving}>{saving ? '正在保存…' : '保存笔记'}</button>
      <button data-mm-label="取消编辑" type="button" disabled={saving} onClick={() => { if (!writing()) edit(false) }}>取消</button>
    </LocalForm> : <>
      {item.note && <p>{item.note}</p>}
      <button type="button" data-mm-label="编辑笔记" disabled={saving} onClick={() => { setNote(item.note || ''); edit(true) }}>
        <NotebookPen size={14} /> {item.note ? '编辑笔记' : '写笔记'}
      </button>
    </>}
  </article>
}

export async function exportSaved(call: HostCall, saved: DeskMark[]) {
  // 导出前重新核对原件。缺失或有歧义时仍保留笔记，但不把旧编号当成原始资料。
  const indexed = saved.filter(item => !directURL(item))
  const resolutions = await resolvePins(indexed.map(item => item.pin ?? readTarget(item.id)))
  const checked = new Map(indexed.map((item, i) => [item, resolutions[i]]))
  const text = savedMarkdown(saved, saved.map(item => checked.get(item)))
  return (await checkedCall(call, 'exportMarkdown', { title: '我的书桌', text })) === true
}

function SavedNotes() {
  const host = useReaderHost()
  const { settings: { saved }, call, notify, sourceId } = host
  const rows: DeskMark[] = saved
  const [query, setQuery] = useDeskFilter('saved:query')
  const [busy, wait] = useState(false)
  const { batch, footer } = useBatches('desk-saved', query)
  const term = query.trim().toLowerCase()
  const visible = rows.filter(item => [item.title, item.kind && labels[item.kind], item.group, item.note,
    item.date, item.angle?.name, item.angle?.plan].join(' ').toLowerCase().includes(term))
  const page = visible.slice(0, batch * 24)
  const indexed = page.filter(item => !directURL(item))
  const { result, failed, retry } = useResolved(indexed.map(item => item.pin ?? readTarget(item.id)))
  const checked = new Map(indexed.map((item, i) => [item, result?.[i]]))
  async function exportFile() {
    if (busy) return
    wait(true)
    try {
      if (await exportSaved(call, rows)) notify('已导出书桌 Markdown')
    } catch (error) { notify(message(error)) }
    finally { wait(false) }
  }
  if (!rows.length) return <div className="desk-invite">
    <h2>{deskName(host)}还没有收藏</h2>
    {!host.sharedDesk && <p>其他项目的收藏仍在各自的书桌里。打开来源项目即可找回。</p>}
    <p>在选题或资料旁点书签，就能在这里记笔记。收藏不会改变选题状态。</p>
    <a data-mm-label="查看推荐选题" href="/pitches">查看推荐选题 →</a>
    <a data-mm-label="去选题库看看" href="/library/topic">浏览选题库 →</a>
    <a data-mm-label="浏览日报与周刊" href="/library/report">浏览日报与周刊 →</a>
  </div>
  return <>
    <div className="split">
      <p className="muted">导出全部收藏、笔记、写法和可定位的本机链接。</p>
      <button type="button" className="solid" data-mm-label="导出 Markdown" disabled={busy} onClick={() => void exportFile()}>
        <Download size={16} />{busy ? '正在核对…' : '导出 Markdown'}
      </button>
    </div>
    <div className="ledger-tools library-tools">
      <input data-mm-label="筛选书桌" aria-label="筛选书桌" type="search" value={query} placeholder="搜索收藏、写法和笔记" onChange={e => setQuery(e.target.value)} />
      {query && <button type="button" data-mm-label="清除筛选" onClick={() => setQuery('')}><X size={14} />清除</button>}
      <span className="ledger-count" role="status">{visible.length} 篇</span>
    </div>
    {failed && <Retry retry={retry} />}
    {page.map(item => <SavedNote item={item} current={checked.get(item)} key={JSON.stringify([sourceId, markKey(item)])} />)}
    {footer(Math.ceil(visible.length / 24))}
    {!visible.length && <p>没有匹配的收藏。</p>}
  </>
}

function DeskActions() {
  const { call, notify, sharedDesk, deskOrigins = [], toggleCollection, collectionBusy } = useReaderHost()
  const [origin, select] = useState('')
  const [opening, setOpening] = useState(false)
  const chosen = deskOrigins.length === 1 ? deskOrigins[0] : deskOrigins.find(row => row.slug === origin)
  async function openOrigin() {
    if (!chosen || opening || collectionBusy) return
    setOpening(true)
    try { await checkedCall(call, 'openSourceDesk', chosen.slug) }
    catch (error) { notify(message(error)) }
    finally { setOpening(false) }
  }
  if (!toggleCollection && !deskOrigins.length) return null
  return <div className="reference-tools desk-actions">
    {!sharedDesk && deskOrigins.length > 0 && <>
      {deskOrigins.length > 1 && <select className="reader-source" aria-label="来源项目" data-mm-label="来源项目"
        value={chosen?.slug || ''} disabled={opening || collectionBusy} onChange={event => select(event.target.value)}>
        <option value="" disabled>选择来源项目</option>
        {deskOrigins.map(row => <option key={row.slug} value={row.slug}>{row.name}</option>)}
      </select>}
      <button type="button" data-mm-label="返回来源项目" disabled={!chosen || opening || collectionBusy} onClick={() => void openOrigin()}>
        {opening ? '正在返回…' : '返回来源项目'}{deskOrigins.length === 1 && ' · ' + chosen?.name}
      </button>
    </>}
    {toggleCollection && <button type="button" disabled={opening || collectionBusy} onClick={() => void toggleCollection()}
      data-mm-label={sharedDesk ? '解除合集关联' : '关联资料与书桌'}>{sharedDesk ? '解除合集关联' : '关联资料与书桌'}</button>}
  </div>
}

export function Bookmarks({ view, localParticipation }: { view?: string; localParticipation?: ReactNode }) {
  const host = useReaderHost()
  const { settings: { saved }, sourceSelector } = host
  const nav = useReaderNavigation()
  const shelf = useShelf()
  const cache = useContext(ReaderQueryContext)
  const selected = nav.hash === '#actions' ? 'actions' : view
  const section = selected === 'receipts' || selected === 'participation' || selected === 'agenda' ||
    selected === 'actions' ? selected : !selected && !saved.length ? 'actions' : ''
  const { entry } = nextBatch(cache, ['columnDesk.summary', section ? [section] : []])
  if (entry.status === 'pending') throw entry.promise
  if (entry.status === 'rejected' && entry.error instanceof ReaderUnavailableError) throw entry.error
  const local = entry.status === 'resolved' ? entry.value as PersonalDesk | null : null
  const active = selected === 'links' ? 'links' : section && (selected || local?.actionCount) ? section : 'saved'
  const tabs: [string, string, number | undefined][] = [
    ['saved', '收藏与笔记', saved.length],
    ['links', '素材与关联', shelf.materials.length + shelf.uses.length + shelf.relations.length],
    ['actions', '未结行动', local?.actionCount],
    ['participation', '参与进度', local?.pending],
    ['receipts', '最近回执', local?.receiptCount],
    ['agenda', '研究议程', local?.agenda],
  ]
  return <Section kind="desk">
    <div className="saved-desk">
      {nav.hasOrigin && <div className="crumb">
        <button type="button" data-reader-back data-mm-label={nav.returnLabel || '返回日报'} onClick={() => nav.goBack()}>← {nav.returnLabel || '返回日报'}</button>
      </div>}
      <div className="split">
        <h1>{deskName(host)}</h1>{sourceSelector}
        <small>{host.sharedDesk ? '收藏与笔记在同一资料库的阅读项目间共享，仅限已关联项目' : '收藏、笔记和素材仅本项目可见'}
          {local?.asOf && ' · 个人记录更新于 ' + localDay(local.asOf) + ' ' + time(local.asOf)}
        </small>
      </div>
      <DeskActions />
      <nav className="desk-tabs" aria-label="书桌内容">
        {tabs.map(([key, text, count]) => <a key={key} data-mm-label={text} href={'/desk?view=' + key}
          aria-current={key === active ? 'page' : undefined}>{text}{count != null && <span title={key === 'participation' ? '来源中待处理的记录数' : undefined}>{count}</span>}</a>)}
      </nav>
      {!local && <p className="desk-origin" role="status">
        {entry.status === 'rejected' ? '暂时无法读取来源中的个人记录。' : '此资料库暂无可读取的行动与参与记录。'}
        收藏仍可使用。<button type="button" data-mm-label="重新读取个人记录" onClick={nav.refresh}>重新读取</button>
      </p>}
      {active === 'saved' && <SavedNotes />}
      {active === 'links' && <ShelfView />}
      {active === 'participation' && localParticipation}
      {local && active === 'actions' && <OpenActions local={local} empty={!saved.length} />}
      {local && active === 'agenda' && <ResearchAgenda local={local} />}
      {local && (active === 'participation' || active === 'receipts') &&
        <Activity key={active} local={local} receipts={active === 'receipts'} />}
    </div>
  </Section>
}
