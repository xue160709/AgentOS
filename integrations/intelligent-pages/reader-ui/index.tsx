import { Opening, previewKey } from './Opening'
import { peerLink, sourceDesk } from '../peer-link'
import { ReaderMenu, type GroupInfo } from './ReaderMenu'
import { updateShelf } from '../writing-ui/agentos/ui/links/store'
import SourceView from './ui/views/SourceView'
import StatusView from './ui/views/StatusView'
import { LocalParticipationHistory } from './columns/research/participation'
import { columnRoute } from './columns'
import { columnName, isColumnHome } from './column-names'
import {
  Component, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition,
  type MouseEvent, type ReactNode,
} from 'react'
import { createPageSession, type PageSession } from '../writing-ui/bridge'
import { Edition } from '../writing-ui/agentos/ui/links/client'
import { checkedCall, defaults, message, ReaderHost, type HostCall, type Preferences } from './host'
import { ReaderQueries, ReaderQueryContext } from './ui/runtime/client-query'
import { openEntry, returnLabel, type Entry } from './ui/runtime/history'
import { ReaderNavigationContext } from './ui/runtime/client-router'
import { Bookmarks } from './ui/components/DeskTools'
import { Methods } from './ui/components/Methods'
import { Section, Subnav } from './ui/components/Section'
import { ShelfWarning } from './ui/links/LibraryLinks'
import LibraryView from './ui/views/LibraryView'
import OriginalView from './ui/views/OriginalView'
import ReadingView from './ui/views/ReadingView'
import RunCalendarView from './ui/views/RunCalendarView'
import ResearchRecordView from './ui/views/ResearchRecordView'
import SelectedDayView from './ui/views/SelectedDayView'
import './ui/reader.css'
import './ui/workspace.css'
import './ui/sections.css'
import './ui/reading-flow.css'
import './ui/links/links.css'
import './integration.css'

type Props = { page: 'calendar' | 'reports'; call: HostCall; initialUrl?: string; entryUrl?: string; writingAvailable?: boolean }
type Source = { id: string; name: string; available: boolean; primary: boolean; reports: boolean; reader: boolean; calendar: boolean }
type Sources = { previewScope?: string; selectedId: string; folders: Source[]; collection?: GroupInfo; projectName?: string }
const base = 'https://reader.invalid'
const normalize = (source: string) => {
  if (source.length > 4096 || /[\\\x00-\x1f]/.test(source) || source.startsWith('//')) throw Error('本地页面地址无效')
  const url = new URL(source, base)
  if (url.origin !== base || url.pathname.startsWith('//')) throw Error('本地页面地址无效')
  return url.pathname + url.search + url.hash
}
const scopeKey = (folder: string, page: string) => 'reader.' + page + '.' + folder.replace(/[^\w.-]/g, '_').slice(-70)
const decode = (value: string) => { try { return decodeURIComponent(value) } catch { return value } }

class Boundary extends Component<{ children: ReactNode; retry(): void; home(): void }, { error?: string }> {
  state = { error: '' }
  static getDerivedStateFromError(cause: unknown) { return { error: message(cause) } }
  render() {
    return this.state.error ? <section className="reader-content">
      <div className="notice" role="alert">{this.state.error}</div>
      <div className="reference-tools">
        <button data-mm-label="重新读取" onClick={this.props.retry}>重新读取</button>
        <button data-mm-label="回到起始页" onClick={this.props.home}>回到起始页</button>
      </div>
    </section> : this.props.children
  }
}

export function ReaderRoute({ url, board = false }: { url: URL; board?: boolean }) {
  const column = columnRoute(url, board)
  if (column) return column
  const searchParams = Object.fromEntries(url.searchParams.entries())
  const { pathname } = url
  if (pathname === '/runs') return <RunCalendarView params={{}} searchParams={searchParams} />
  if (pathname === '/desk') return <Bookmarks view={searchParams.view} localParticipation={<LocalParticipationHistory />} />
  if (pathname === '/status') return <StatusView />
  const source = /^\/read\/([^/]+)\/source$/.exec(pathname)
  if (source) return <SourceView params={{ id: decode(source[1]) }} searchParams={searchParams} />
  if (pathname === '/research' && searchParams.view === 'methods') {
    return <Section kind="research" compact><Subnav kind="methods" /><Methods opts={searchParams}/></Section>
  }
  if (pathname === '/') return <SelectedDayView params={{}} searchParams={searchParams} />
  const research = /^\/research\/(B-\d{4}-\d\d-\d\d-\d{1,5}|judgment-[a-z0-9][a-z0-9_-]{0,119}|q-\d{8}-\d{1,6})$/.exec(pathname)
  if (research) return <ResearchRecordView id={research[1]} query={searchParams} />
  if (pathname === '/library/report' || pathname === '/library/thread') {
    return <LibraryView params={{ kind: pathname === '/library/thread' ? 'thread' : 'report' }} searchParams={searchParams} />
  }
  const match = /^\/(read|original)\/([^/]+)$/.exec(pathname)
  if (match) {
    const Detail = match[1] === 'read' ? ReadingView : OriginalView
    return <Detail key={match[2]} params={{ id: decode(match[2]) }} searchParams={searchParams} />
  }
  return <Section><div className="notice">此资料不在当前项目的阅读范围内。</div>
    <a href="/library/report" data-mm-label="返回日报">浏览日报与周刊 →</a></Section>
}

function RestoreScroll({ container, entry, cache }: {
  container: { current: HTMLElement | null }; entry: Entry; cache: ReaderQueries
}) {
  useLayoutEffect(() => {
    cache.commit()
    const el = container.current
    if (!el) return
    const target = new URL(entry.url, base).hash.slice(1)
    if (entry.top !== undefined) el.scrollTop = entry.top
    else if (target) {
      const anchor = el.querySelector<HTMLElement>('#' + CSS.escape(decode(target)))
      if (anchor && el.contains(anchor)) {
        for (let element: Element | null = anchor; element && element !== el; element = element.parentElement) {
          if (element instanceof HTMLDetailsElement) element.open = true
        }
        el.scrollTop += anchor.getBoundingClientRect().top - el.getBoundingClientRect().top
      } else el.scrollTop = 0
    } else el.scrollTop = 0
  }, [entry, cache, container])
  return null
}

function Reader({ page, call, initialUrl, entryUrl, writingAvailable = false, sources, selectSource, busy }: Props & {
  sources: Sources; selectSource: (id?: string) => Promise<void>; busy: boolean
}) {
  const dedicated = page === 'reports' && !writingAvailable && initialUrl && isColumnHome(initialUrl)
  const home = page === 'calendar' ? '/runs' : dedicated ? initialUrl : '/library/report'
  const sharedDesk = !!sources.collection?.linked
  const projectName = sources.projectName || (writingAvailable ? '写作' : page === 'calendar' ? '运行日历' : columnName(home) || '日报')
  const canWrite = writingAvailable || !!sources.collection?.writing
  const privateSaved = useRef<Preferences['saved']>([])
  const [preferenceError, setPreferenceError] = useState('')
  const [attempt, retryPreferences] = useState(0)
  const [linking, setLinking] = useState(false)
  const stored = scopeKey(sources.selectedId, page)
  const pane = useRef<HTMLElement>(null)
  const selection = useRef(new Map<string, string>())
  const [settings, setSettings] = useState(defaults)
  const preferences = useRef(defaults)
  const [notice, notify] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [pending, transition] = useTransition()
  const [revision, revise] = useState(0)
  const [history, setHistory] = useState<Entry[]>([{ url: home }])
  const current = history[history.length - 1]
  const url = new URL(current.url, base)
  // 核对原件时不能复用上次进入详情的读取结果。
  const sourceUrl = /^\/(monthly\/source\/|deep$|original\/|read\/[^/]+\/source$)/.test(url.pathname) ? current.url : ''
  const cache = useMemo(() => new ReaderQueries(call), [revision, call, sourceUrl])
  const position = useRef('')
  const save = useCallback((key: string, value: unknown) => {
    // Register the latest snapshot with the host immediately. A component-local
    // promise chain would try to send pending changes after its port was closed.
    void checkedCall(call, 'set', key, value).catch(error => notify('未保存到本地。' + message(error)))
  }, [call])
  const savingPreferences = useRef(false)
  const patch = useCallback(async (update: Partial<Preferences>) => {
    if (savingPreferences.current) {
      notify('上一项更改正在保存，请稍后再试。')
      return false
    }
    savingPreferences.current = true
    const next = { ...preferences.current, ...update }
    try {
      if (sharedDesk && update.saved) await checkedCall(call, 'set', 'reader.saved.v1', next.saved)
      if (!sharedDesk || update.metric !== undefined || update.raw !== undefined) {
        await checkedCall(call, 'set', stored + '.settings', sharedDesk ? { ...next, saved: privateSaved.current } : next)
      }
      preferences.current = next
      setSettings(next)
      return true
    } catch (error) {
      notify('更改未保存，请重试。' + message(error))
      return false
    } finally { savingPreferences.current = false }
  }, [call, stored, sharedDesk])
  useEffect(() => {
    let active = true
    setPreferenceError('')
    void Promise.allSettled([
      checkedCall(call, 'get', stored + '.settings'), checkedCall(call, 'get', stored + '.last'),
      sharedDesk ? checkedCall(call, 'get', 'reader.saved.v1') : Promise.resolve(null),
      checkedCall(call, 'get', stored + '.trail'),
    ]).then(([prefs, last, desk, trail]) => {
      if (!active) return
      if (prefs.status === 'rejected' || desk.status === 'rejected') {
        setPreferenceError('无法读取本机书桌。为保护已有笔记，请重新读取。')
        return
      }
      const data = prefs.value
      const marks = (value: any) => Array.isArray(value) ? value.filter((item: any) => item && typeof item.id === 'string' &&
        typeof item.url === 'string' && /^\/(?![\\/])/.test(item.url)) : []
      privateSaved.current = marks(data?.saved)
      const saved = sharedDesk ? marks(desk.value) : privateSaved.current
      preferences.current = { metric: data?.metric || 'state', raw: data?.raw === true, saved }
      setSettings(preferences.current)
      const previous = last.status === 'fulfilled' && typeof last.value === 'string' ? last.value : ''
      if (last.status === 'rejected' && !initialUrl) notify('未能读取上次阅读位置。')
      let next = home
      try {
        const entry = sourceDesk(entryUrl) ? '/desk?view=saved' : entryUrl
        next = normalize(entry || (dedicated ? previous || home : initialUrl || previous || home))
      } catch { notify('无法恢复上次阅读位置。') }
      // A temporary read failure must never write the fallback over the saved location.
      position.current = next
      const entries: Entry[] = []
      if (next === previous && trail.status === 'fulfilled' && Array.isArray(trail.value) && trail.value.at(-1)?.url === next) {
        try {
          for (const item of trail.value.slice(-12)) {
            if (typeof item?.url !== 'string' || !item.url.startsWith('/')) throw Error()
            const url = normalize(item.url)
            entries.push(Number.isFinite(item.top) && item.top >= 0 ? { url, top: item.top } : { url })
          }
        } catch { entries.length = 0 }
      }
      setHistory(entryUrl && entryUrl !== home ? [{url:home},{url:next}] : entries.length ? entries : [{ url: next }])
      setLoading(false)
    })
    return () => { active = false }
  }, [call, home, initialUrl, entryUrl, stored, sharedDesk, attempt, dedicated])
  useLayoutEffect(() => {
    if (loading || position.current === current.url) return
    position.current = current.url
    save(stored + '.last', current.url)
    save(stored + '.trail', history.slice(-12))
  }, [loading, current.url, stored, save, history])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => notify(''), 4500)
    return () => clearTimeout(timer)
  }, [notice])

  function go(target: string, mode: 'push' | 'replace' = 'push') {
    if (!target || target.length > 4096) return
    if (/^https?:\/\//i.test(target)) {
      void checkedCall(call, 'openExternal', target).catch(error => notify(message(error)))
      return
    }
    if (!/^([/#?])/.test(target) || target.startsWith('//') || /[\\\x00-\x1f]/.test(target)) return
    const next = new URL(target, url)
    if (next.origin !== base || next.pathname.startsWith('//') || next.href.length > 4096) return
    const value = normalize(next.href)
    if (peerLink(value)?.slug === 'followers' && sources.collection?.followers) {
      void checkedCall(call, 'navigate', value).catch(error => notify(message(error)))
      return
    }
    if (next.pathname === '/writing') {
      if (!canWrite) return notify('请从写作项目查看已保存的文章。')
      void checkedCall(call, 'navigate', value).catch(error => notify(message(error)))
      return
    }
    const top = pane.current?.scrollTop ?? 0
    transition(() => setHistory(previous => openEntry(previous, value, top, mode === 'replace')))
  }
  function goBack(fallback = home) {
    if (history.length === 1) return go(fallback, 'replace')
    transition(() => setHistory(stack => stack.length > 1 ? stack.slice(0, -1) : stack))
  }
  function handleLink(event: MouseEvent) {
    if (event.defaultPrevented) return
    const anchor = (event.target as Element).closest('a[href]')
    if (!anchor) return
    event.preventDefault()
    if (event.type !== 'auxclick' || event.button === 1) go(anchor.getAttribute('href') || '')
  }
  async function refresh() {
    if (refreshing || busy) return
    setRefreshing(true)
    try {
      await checkedCall(call, 'syncDailyReports')
      transition(() => revise(r => r + 1))
    } catch (error) {
      if (/授权|目录已变|重新打开项目|服务已停止/.test(message(error))) await selectSource()
      else notify(message(error))
    } finally { setRefreshing(false) }
  }
  async function toggleCollection() {
    if (linking || busy || !sources.collection) return
    if (savingPreferences.current) return notify('正在保存书桌，请稍后再关联。')
    setLinking(true)
    try {
      if (await checkedCall(call, 'linkCollection', !sharedDesk)) {
        await updateShelf(undefined, call)
        await selectSource()
      }
    } catch (error) {
      notify(message(error))
      if (/授权|目录已变|重新打开项目/.test(message(error))) await selectSource()
    } finally { setLinking(false) }
  }
  const nav = {
    url: current.url, pathname: url.pathname, search: url.search, hash: url.hash,
    push: go, replace: (target: string) => go(target, 'replace'), refresh, goBack,
    hasOrigin: history.length > 1 || (home === '/library/report' ? !['/library/report', '/library/thread'].includes(url.pathname) : url.pathname !== home),
    returnLabel: returnLabel(history.at(-2)?.url ||
      (dedicated ? home : url.pathname.startsWith('/research/') ? (url.searchParams.has('entry') ? '/research/B-' : '/') :
        url.pathname === '/' ? '/runs' : home)),
    selection: selection.current,
  }
  const edition = useMemo(() => ({ generation: revision, check: async () => { await checkedCall(call, 'readerStatus') } }), [call,revision])
  const label = url.pathname === '/runs' ? '统计库所在文件夹' : dedicated ? '资料所在文件夹' : '日报所在文件夹'
  const sourceSelector = !sharedDesk && sources.folders.filter(f => f.available).length > 1 && <select className="reader-source" data-mm-label={label} aria-label={label}
    value={sources.selectedId} disabled={busy || refreshing} onChange={e => selectSource(e.target.value)}>
    {!sources.selectedId && <option disabled value="">选择资料文件夹</option>}
    {sources.folders.map(f => <option key={f.id} value={f.id} disabled={!f.available}>
      {f.name}{f.available ? '' : '（无可用资料）'}
    </option>)}
  </select>
  const key = !writingAvailable && !busy && !loading && previewKey(sources.previewScope, sharedDesk, current.url)
  const opening = <Opening title={projectName} cacheKey={key || undefined}/>
  return <ReaderHost.Provider value={{
    previewKey: key || undefined,
    sourceId: sources.selectedId, settings, call, patch, notify, writingAvailable: canWrite, sharedDesk, sourceSelector, projectName,
    deskOrigins: !writingAvailable && !sharedDesk ? sources.collection?.origins : undefined,
    toggleCollection: !writingAvailable && sources.collection ? toggleCollection : undefined,
    collectionBusy: busy || linking || refreshing,
  }}>
    <ReaderQueryContext.Provider value={cache}><ReaderNavigationContext.Provider value={nav}><Edition.Provider value={edition}>
      <div className="reader-application" onClick={handleLink} onAuxClick={handleLink}>
        {!writingAvailable && !loading && <ReaderMenu collection={sources.collection} home={home}
          names={sources.folders.filter(f => sharedDesk ? f.available : f.id === sources.selectedId).map(f => f.name)}
          busy={busy || linking || refreshing} toggle={toggleCollection}/>}
        {notice && <button type="button" role="status" className="reader-toast" data-mm-label="关闭提示" onClick={() => notify('')}>{notice}</button>}
        <main ref={pane} className="agentos-reader" aria-busy={loading || pending || busy || refreshing}>
          <div className="agentos-reader-page">
            <ShelfWarning />
            {preferenceError ? <div className="reader-wait" role="alert">{preferenceError}
              <button type="button" onClick={() => { void selectSource().then(() => retryPreferences(n => n + 1)) }}>重新读取书桌</button></div> :
              loading || busy ? opening :
              <Boundary key={revision + ':' + url.pathname} home={() => { revise(n => n+1); go(home,'replace') }} retry={refresh}>
                <Suspense fallback={opening}>
                  <ReaderRoute url={url} board={!!dedicated || writingAvailable || sharedDesk} />
                  <RestoreScroll container={pane} cache={cache} entry={current} />
                </Suspense>
              </Boundary>}
          </div>
        </main>
      </div>
    </Edition.Provider></ReaderNavigationContext.Provider></ReaderQueryContext.Provider>
  </ReaderHost.Provider>
}

// Native kit mounts already own a session. Standalone readers must release only their own port.
export default function ReaderUI(props: Props) {
  const [owned, setOwned] = useState<{ source: HostCall; session: PageSession }>()
  const supplied = 'dispose' in props.call
  useEffect(() => {
    if (supplied) return
    const session = createPageSession(props.call)
    setOwned({ source: props.call, session })
    return () => session.dispose()
  }, [props.call, supplied])
  const call = supplied ? props.call : owned?.source === props.call ? owned.session : undefined
  return call ? <ConnectedReader {...props} call={call} /> : <Opening path={props.initialUrl} page={props.page}/>
}

function ConnectedReader({ call, page, initialUrl, entryUrl, writingAvailable }: Props) {
  const epoch = useRef(0)
  const [sources, setSources] = useState<Sources>()
  const [failure, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const selectSource = useCallback(async (id?: string) => {
    const request = ++epoch.current
    setBusy(true)
    fail('')
    try {
      const result = id ? await checkedCall(call, 'readerSelectFolder', id) : await checkedCall(call, 'readerFolders')
      if (request !== epoch.current) return
      if (!Array.isArray(result?.folders)) throw Error('无法获取关联文件夹')
      setSources(result)
    } catch (error) { if (request === epoch.current) fail(message(error)) }
    finally { if (request === epoch.current) setBusy(false) }
  }, [call])
  useEffect(() => {
    setSources(undefined)
    void selectSource()
    return () => { ++epoch.current }
  }, [selectSource])
  if (!sources && !failure) return <Opening path={initialUrl} page={page}/>
  if (!sources || failure) return <div className="reader-wait" role="status">{failure || '正在连接本地资料…'}
    {failure && <button data-mm-label="重新读取" onClick={() => void selectSource()}>重新读取</button>}</div>
  if (!sources.selectedId) return <div className="reader-wait" role="status">
    <p>未找到可用的阅读资料。请检查已关联的项目文件夹。</p>
    {sources.folders.some(folder => folder.available) && <select className="reader-source" aria-label="选择资料文件夹" value=""
      disabled={busy} onChange={e => void selectSource(e.target.value)}>
      <option disabled value="">选择资料文件夹</option>
      {sources.folders.filter(folder => folder.available).map(folder => <option value={folder.id} key={folder.id}>{folder.name}</option>)}
    </select>}
    <button type="button" data-mm-label="重新读取" onClick={() => void selectSource()}>重新读取</button>
  </div>
  return <Reader key={sources.selectedId + ':' + page + ':' + !!sources.collection?.linked} page={page} writingAvailable={writingAvailable} call={call} initialUrl={initialUrl}
    sources={sources} entryUrl={entryUrl} selectSource={selectSource} busy={busy} />
}
