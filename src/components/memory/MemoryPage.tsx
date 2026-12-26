import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Contact,
  FileDown,
  BookOpen,
  Check,
  ChevronRight,
  Clock3,
  Copy,
  Ellipsis,
  Folder,
  History,
  Inbox,
  Layers,
  Lock,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  Archive,
} from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { MemorySeed, MemoryUsage, MemoryNote as Note, MemorySnapshot, MemoryTarget } from '../../memory-contract'
import { useBots } from '../bots/BotWorkspace'
import { active, call, dateOf, Dialog, keyOf, message, refOf, sources, types, useCopy } from './common'
import { Connections, Editor, Organize } from './Manage'
import { Legacy } from './Legacy'
import { ProfileImport, profileTag } from './ProfileImport'
import './memory.css'

type Panel = 'import' | 'connect' | 'legacy' | 'organize' | 'history' | 'clear' | 'edit' | 'delete'
const empty: Note[] = []
type SourceBatch = { cards: Note[]; warnings: string[] }

// A short, readable preview without front matter, Markdown syntax or a
// repeated document title. Keep the original text intact for reading/copying.
function listPreview(text: string) {
  const start = text
    .slice(0, 3000)
    .replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
  const lines = start
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^(?:#{1,6}\s|[-*_]{3,}$|[|: -]+$)/.test(line))
    .map((line) =>
      line
        .replace(/^(?:>\s*|[-*+]\s+|\d+\.\s+)/, '')
        .replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/(?:\*\*|__|~~|\x60+)/g, ''),
    )
  return (lines.join(' ').trim() || start.trim().replace(/^#+\s*/, '')).slice(0, 140)
}

function matchStatus(note: Note, status: string) {
  if (!status) return true
  if (status === 'pinned') return note.pinned
  if (status === 'complete') return ['done', 'completed'].includes(note.status)
  if (status === 'open') return !['done', 'completed', 'cancelled'].includes(note.status)
  return note.status === status
}
function within(note: Note, view: string) {
  if (view === 'archived') return ['rejected', 'archived'].includes(note.status)
  if (['pending', 'shared', 'private'].includes(view)) return note.status === view
  if (!active(note)) return false
  if (view === 'all') return true
  if (view === 'bank') return note.source === 'bank' && !note.scopeId
  if (view === 'profile')
    return (
      note.source === 'bank' &&
      !note.scopeId &&
      (note.project === profileTag || ['identity', 'preference', 'method', 'goal'].includes(note.kind))
    )
  if (view === 'long') return note.source === 'bank'
  if (view.startsWith('project:')) return note.scopeId === view.slice(8)
  return note.source === view
}

export function MemoryPage({ onPrivateThread, initialTarget }: {
  onPrivateThread?: () => Promise<void>
  initialTarget?: MemoryTarget
}) {
  const { tr, label } = useCopy()
  const bots = useBots()
  const [data, setData] = useState<MemorySnapshot>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState<string[]>([])
  const [panel, setPanel] = useState<Panel>()
  const [view, setView] = useState(() => !initialTarget ? 'all' : initialTarget.archived ? 'archived'
    : initialTarget.scopeId ? 'project:' + initialTarget.scopeId : 'bank')
  const picker = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState('')
  const [project, setProject] = useState('')
  const [selected, select] = useState(() => initialTarget ? [initialTarget.scopeId ?? '', 'bank', initialTarget.id].join('/') : '')
  const [reader, showReader] = useState(!!initialTarget)
  const [savedKey, setSavedKey] = useState('')
  const [locating, setLocating] = useState(!!initialTarget)
  const [limit, setLimit] = useState(60)
  const [editing, edit] = useState<Note>()
  const [seed, setSeed] = useState<MemorySeed>()
  const body = useRef<HTMLDivElement>(null)
  const [usage, setUsage] = useState<MemoryUsage[]>([])
  const [history, setHistory] = useState<Note[]>([])
  const [copyOk, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLElement>(null)
  const tick = useRef(0)
  const sourceReads = useRef(new Map<string, Promise<SourceBatch>>())
  const refresh = useCallback(async () => {
    const id = ++tick.current
    try {
      const next = await call<MemorySnapshot>('memory_snapshot')
      if (id !== tick.current) return
      setData(next)
      setError('')
      const keys = sources.filter((key) => next.sources[key])
      setPending(keys)
      for (const key of keys) {
        const requestKey = key + ':' + next.source_revision
        let read = sourceReads.current.get(requestKey)
        if (!read) {
          read = call<SourceBatch>('memory_source', { key, revision: next.source_revision }).finally(() =>
            sourceReads.current.delete(requestKey),
          )
          sourceReads.current.set(requestKey, read)
        }
        void read
          .then((batch) => {
            if (id === tick.current)
              setData(
                (prev) =>
                  prev && {
                    ...prev,
                    cards: [...prev.cards, ...batch.cards],
                    warnings: [...prev.warnings, ...batch.warnings],
                  },
              )
          })
          .catch((e) => {
            if (id === tick.current)
              setData((prev) => prev && { ...prev, warnings: [...prev.warnings, key + ' · ' + message(e)] })
          })
          .finally(() => {
            if (id === tick.current) setPending((prev) => prev.filter((k) => k !== key))
          })
      }
    } catch (e) {
      if (id === tick.current) {
        setData(undefined)
        setError(message(e))
      }
    }
  }, [])
  useEffect(() => {
    void refresh()
    return () => {
      tick.current++
    }
  }, [refresh])
  useEffect(() => {
    if (panel || !data) return
    const onFocus = () => void refresh()
    const timer = setInterval(() => {
      if (!document.hasFocus()) return
      const id = tick.current
      void call<string>('memory_feed')
        .then((stamp) => {
          if (id === tick.current && stamp !== data.stamp) void refresh()
        })
        .catch(() => {})
    }, 6000)
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [data, panel, refresh])
  const cards = data?.cards ?? empty
  const scope = useMemo(() => cards.filter((c) => within(c, view)), [cards, view])
  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/)
    return scope
      .filter(
        (c) =>
          (!kind || kind === c.kind) &&
          matchStatus(c, status) &&
          (!project || project === c.project) &&
          terms.every((w) =>
            [c.title, c.body, c.project, c.author, c.scopeName, c.reason, c.path, c.kind, c.status, ...c.details.flat()]
              .join(' ')
              .toLowerCase()
              .includes(w),
          ),
      )
      .sort(
        (a, b) =>
          (view === 'profile' ? Number(b.kind === 'identity') - Number(a.kind === 'identity') : 0) ||
          Number(b.pinned) - Number(a.pinned) ||
          b.changed.localeCompare(a.changed) ||
          keyOf(a).localeCompare(keyOf(b)),
      )
  }, [scope, kind, status, project, query, view])
  const chosen = filtered.find((c) => keyOf(c) === selected)
  // 仅在原范围内按稳定 ID 重新定位。被移除、已断开或归档状态改变时不跳到同名记录。
  const missingTarget = locating && !!data && !chosen
  const note = chosen ?? (locating ? undefined : filtered[0])
  useEffect(() => {
    if (!locating || !chosen) return
    const index = filtered.indexOf(chosen)
    if (index >= limit) {
      setLimit(index + 1)
      return
    }
    list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' })
    setLocating(false)
  }, [chosen, filtered, limit, locating])
  const newItem = useCallback(
    (source?: Note, draft?: MemorySeed) => {
      edit(source)
      setSeed(!source && !draft && view === 'profile' ? { kind: 'identity', project: profileTag } : draft)
      setPanel('edit')
    },
    [view],
  )
  function selectedText() {
    const selection = window.getSelection()
    const inside =
      selection && selection.rangeCount === 1 && body.current?.contains(selection.getRangeAt(0).commonAncestorContainer)
    return inside ? selection.toString().trim() : ''
  }
  function excerpt(c: Note) {
    const text = selectedText()
    newItem(undefined, {
      title: c.title.slice(0, 120),
      kind: 'note',
      body: text || c.body,
      project: '',
      scopeId: c.scopeId,
      links: c.evidence ? [c.evidence + ':' + c.revision] : [],
    })
  }
  async function versions(c: Note) {
    try {
      const [items, events] = await Promise.all([
        call<Note[]>('memory_history', refOf(c)),
        data?.access.usage_days ? call<MemoryUsage[]>('memory_usage', refOf(c)) : [],
      ])
      setHistory(items)
      setUsage(events)
      edit(c)
      setPanel('history')
    } catch (e) {
      setError(message(e))
    }
  }
  function clear() {
    setLocating(false)
    setSavedKey('')
    setKind('')
    setProject('')
    setStatus('')
    setQuery('')
  }
  function switchTo(key: string) {
    setView(key)
    clear()
    select('')
    showReader(false)
  }
  function focus(c: Note) {
    setLocating(false)
    setSavedKey('')
    select(keyOf(c))
    showReader(true)
    setCopied(false)
  }
  function viewOriginal(c: Note) {
    switchTo(active(c) ? (c.scopeId ? 'project:' + c.scopeId : 'bank') : 'archived')
    focus(c)
    setLocating(true)
  }
  function focusOutside(c: Note) {
    if (view === 'profile' && within(c, view)) {
      clear()
      focus(c)
      return
    }
    switchTo(active(c) ? 'all' : c.status === 'pending' ? 'pending' : 'archived')
    focus(c)
  }
  useEffect(() => {
    setLimit(60)
    list.current?.scrollTo(0, 0)
  }, [view, kind, status, project, query])
  useEffect(() => {
    if (panel) return
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (reader) showReader(false)
        else clear()
        return
      }
      if (!e.metaKey && !e.ctrlKey) return
      const k = e.key.toLowerCase()
      if (!['k', 'n'].includes(k)) return
      e.preventDefault()
      e.stopPropagation()
      if (k === 'k') {
        showReader(false)
        requestAnimationFrame(() => search.current?.focus())
      } else newItem()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [reader, panel, newItem])
  async function apply(action: string, c: Note, extras: Record<string, unknown> = {}) {
    if (busy) return
    setBusy(true)
    try {
      const changed = await call<Note>('memory_change', {
        scopeId: c.scopeId,
        change: { op: action, id: c.id, revision: c.revision, ...extras },
      })
      await refresh()
      setPanel(undefined)
      if (action === 'delete') {
        select('')
        showReader(false)
      } else focusOutside({ ...changed, scopeId: c.scopeId })
    } catch (e) {
      setError(message(e))
      setPanel(undefined)
    } finally {
      setBusy(false)
    }
  }
  const nav = (key: string, Icon: typeof BookOpen, text = label(key)) => (
    <button
      data-mm-sensitive="true"
      data-mm-label={key.startsWith('project:') ? tr('项目范围', 'Project scope') : text}
      key={key}
      title={text}
      className={key === 'profile' ? 'mem-nav mem-subnav' : 'mem-nav'}
      aria-pressed={view === key}
      onClick={() => switchTo(key)}
    >
      <Icon size={15} />
      <span>{text}</span>
      <small>{pending.includes(key) ? '…' : cards.filter((c) => within(c, key)).length}</small>
    </button>
  )
  const navItems = (
    <>
      {nav('all', Layers)}
      {nav('work', Clock3)}
      {nav('long', BookOpen)}
      <h4>{tr('范围', 'Scope')}</h4>
      {nav('bank', Lock)}
      {nav('profile', Contact, tr('我的画像', 'My profile'))}
      {data?.access.projects.map((p) => nav('project:' + p.id, Folder, p.name))}
      <h4>{tr('状态', 'Status')}</h4>
      {nav('shared', Share2)}
      {nav('pending', Inbox)}
      {nav('archived', Archive)}
      {sources.some((key) => !!data?.sources[key]) && (
        <>
          <h4>{tr('本机来源', 'On this device')}</h4>
          {sources.filter((key) => data?.sources[key]).map((key) => nav(key, Folder))}
        </>
      )}
    </>
  )
  const external = note?.source !== 'bank'
  return (
    <div className="mem-root no-drag" data-testid="memory-page">
      <div className={'mem-layout' + (reader ? ' mem-reading' : '')}>
        <nav aria-label={tr('记忆分类', 'Memory categories')}>{navItems}</nav>
        <section className="mem-index">
          <header className="mem-actions">
            <details
              data-mm-sensitive="true"
              data-mm-label={tr('展开分类', 'Show categories')}
              className="mem-fold"
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('button')) e.currentTarget.open = false
              }}
            >
              <summary
                data-mm-sensitive="true"
                data-mm-label={tr('分类', 'Categories')}
                aria-label={tr('分类', 'Categories')}
              >
                <Layers size={16} />
              </summary>
              <div>{navItems}</div>
            </details>
            <label className="mem-search">
              <Search size={15} />
              <input
                data-mm-sensitive="true"
                data-mm-label={tr('搜索记忆', 'Search memory')}
                type="search"
                ref={search}
                placeholder={tr('搜索记忆', 'Search memory')}
                value={query}
                onChange={(e) => { setLocating(false); setQuery(e.target.value) }}
              />
            </label>
            <button
              data-mm-sensitive="true"
              data-mm-label={tr('新建', 'New')}
              type="button"
              title={tr('新建', 'New')}
              aria-label={tr('新建', 'New')}
              onClick={() => newItem()}
              disabled={!data}
            >
              <Plus size={17} />
            </button>
            <button
              data-mm-sensitive="true"
              data-mm-label={tr('更多', 'More')}
              title={tr('更多 · 来源和接入', 'More · Sources and connections')}
              aria-label={tr('更多', 'More')}
              onClick={() => setPanel('connect')}
              disabled={!data}
            >
              <Ellipsis size={18} />
            </button>
          </header>
          <div className="mem-filters" onChange={() => setLocating(false)}>
            <select
              data-mm-sensitive="true"
              data-mm-label={tr('类型', 'Type')}
              aria-label={tr('类型', 'Type')}
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              <option value="">{tr('类型', 'Type')}</option>
              {[...new Set([...types, ...scope.map((c) => c.kind)])].map((k) => (
                <option key={k} value={k}>
                  {label(k)}
                </option>
              ))}
            </select>
            <select
              data-mm-sensitive="true"
              data-mm-label={tr('状态', 'Status')}
              aria-label={tr('状态', 'Status')}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">{tr('状态', 'Status')}</option>
              <option value="pinned">{tr('已置顶', 'Pinned')}</option>
              {view === 'dream' && (
                <>
                  <option value="open">{tr('未完成', 'Open')}</option>
                  <option value="complete">{tr('已完成', 'Completed')}</option>
                </>
              )}
              {[...new Set(scope.map((c) => c.status))]
                .filter((k) => view !== 'dream' || !['done', 'completed'].includes(k))
                .map((k) => (
                  <option key={k} value={k}>
                    {label(k)}
                  </option>
                ))}
            </select>
            {scope.some((c) => c.project) && (
              <select
                data-mm-sensitive="true"
                data-mm-label={tr('标签', 'Label')}
                aria-label={tr('标签', 'Label')}
                value={project}
                onChange={(e) => setProject(e.target.value)}
              >
                <option value="">{tr('标签', 'Label')}</option>
                {[...new Set(scope.map((c) => c.project).filter(Boolean))].map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            )}
            {(kind || query || project || status) && (
              <button data-mm-sensitive="true" data-mm-label={tr('清空', 'Clear')} onClick={clear}>
                {tr('清空', 'Clear')}
              </button>
            )}
            <button
              data-mm-sensitive="true"
              data-mm-label={tr('刷新', 'Refresh')}
              title={tr('刷新', 'Refresh')}
              aria-label={tr('刷新', 'Refresh')}
              onClick={() => void refresh()}
            >
              <RefreshCw size={13} />
            </button>
          </div>
          {view === 'all' && <div className="mem-scope-hint">
            <span>{tr('含个人、已接入项目和本机来源。未搜索 Bot 私有记忆。', 'Personal, connected projects and local sources. Bot memories are excluded.')}</span>
            {bots && <button type="button" data-mm-sensitive="true"
              data-mm-label={tr('查找 Bot 记忆', 'Find bot memories')} data-testid="memory-open-bot"
              onClick={() => bots.open({ initialTab: 'memory', memoryQuery: query.trim() })}>
              {tr('查找 Bot 记忆', 'Find bot memories')}
            </button>}
          </div>}
          {missingTarget && <div role="alert" className="mem-scope-hint">
            {tr('原记录已变更或不可用。请检查记忆范围或归档。', 'The original entry changed or is unavailable. Check its scope or the archive.')}
            <button type="button" data-mm-label={tr('返回列表', 'Back to list')}
              onClick={() => switchTo('all')}>{tr('返回列表', 'Back to list')}</button>
          </div>}
          {error && <div role="alert">{error}</div>}
          {data?.warnings.length ? (
            <details className="mem-warning">
              <summary data-mm-sensitive="true" data-mm-label={tr('部分资料未载入', 'Some items unavailable')}>
                {tr('部分资料未载入', 'Some items unavailable')}
              </summary>
              {data.warnings.join(' · ')}{' '}
              <button data-mm-sensitive="true" data-mm-label={tr('重试', 'Retry')} onClick={() => void refresh()}>
                {tr('重试', 'Retry')}
              </button>
            </details>
          ) : null}
          <section ref={list} className="mem-list">
            {filtered.slice(0, limit).map((c) => (
              <button
                data-mm-sensitive="true"
                data-mm-label={tr('打开记忆', 'Open memory')}
                className="mem-row"
                key={keyOf(c)}
                aria-pressed={note === c}
                onClick={() => focus(c)}
              >
                <strong>
                  {c.pinned && <Pin size={12} />}{' '}
                  {c.source === 'work' ? label(c.author) + ' · ' + label('handoff') : c.title}
                </strong>
                <span>{listPreview(c.body || c.reason)}</span>
                <small>
                  {c.scopeName || label(c.source)} · {label(c.kind)} <time>{dateOf(c.changed)}</time>
                </small>
              </button>
            ))}
            {limit < filtered.length && (
              <button
                data-mm-sensitive="true"
                data-mm-label={tr('加载更多', 'Load more')}
                onClick={() => setLimit(limit + 60)}
              >
                {tr('加载更多', 'Load more')} <ChevronRight size={14} />
              </button>
            )}
            {!filtered.length && (
              <p className="mem-caption">
                {error
                  ? tr('请重试', 'Retry')
                  : !data || pending.includes(view)
                    ? tr('正在加载…', 'Loading…')
                    : query || kind || project || status
                      ? tr('没有匹配结果', 'No results')
                      : tr('这里还没有记忆', 'No entries yet')}
              </p>
            )}
          </section>
          <footer>
            <span>
              {filtered.length} {tr('条', 'items')}
            </span>
            {view === 'profile' ? (
              <button
                data-mm-sensitive="true"
                data-mm-label={tr('导入 Markdown', 'Import Markdown')}
                disabled={!data}
                onClick={() => picker.current?.click()}
              >
                <FileDown size={14} />
                {tr('导入 Markdown', 'Import Markdown')}
              </button>
            ) : (
              <button
                data-mm-sensitive="true"
                data-mm-label={tr('整理记忆', 'Organize')}
                onClick={() => setPanel('organize')}
                disabled={!data}
              >
                <Sparkles size={14} />
                {tr('整理记忆', 'Organize')}
              </button>
            )}
          </footer>
        </section>
        {note ? (
          <article className="mem-reader" key={keyOf(note)}>
            <div className="mem-actions">
              <button
                data-mm-sensitive="true"
                data-mm-label={tr('列表', 'List')}
                className="mem-back"
                onClick={() => showReader(false)}
              >
                <ArrowLeft size={16} />
                {tr('列表', 'List')}
              </button>
              <small>
                {note.scopeName || label(note.source)} · {label(note.status)}
              </small>
              <span className="mem-grow" />
              <button
                data-mm-sensitive="true"
                data-mm-label={tr('复制', 'Copy')}
                aria-label={tr('复制', 'Copy')}
                title={tr('复制', 'Copy')}
                onClick={() =>
                  void navigator.clipboard
                    .writeText(selectedText() || note.body)
                    .then(() => setCopied(true))
                    .catch((e) => setError(message(e)))
                }
              >
                {copyOk ? <Check size={15} /> : <Copy size={15} />}
              </button>
              {!external && (
                <button
                  data-mm-sensitive="true"
                  data-mm-label={tr('历史版本', 'History')}
                  title={tr('历史版本', 'History')}
                  aria-label={tr('历史版本', 'History')}
                  onClick={() => void versions(note)}
                >
                  <History size={15} />
                </button>
              )}
              {!external && active(note) && (
                <button data-mm-sensitive="true" data-mm-label={tr('编辑', 'Edit')} onClick={() => newItem(note)}>
                  {tr('编辑', 'Edit')}
                </button>
              )}
            </div>
            {savedKey === keyOf(note) && <div role="status" className="mem-scope-hint" data-testid="memory-saved">
              <span>{tr('已保存到', 'Saved to')} {note.scopeName || label('bank')} · {label(note.kind)}</span>
              <button type="button" data-mm-sensitive="true" data-mm-label={tr('查看原记录', 'View original')}
                onClick={() => viewOriginal(note)}>{tr('查看原记录', 'View original')}</button>
            </div>}
            <div className="mem-body">
              <h2>
                {note.source === 'work' ? label(note.author) + ' · ' + tr('工作交接', 'Work handoff') : note.title}
              </h2>
              <small>
                {[
                  note.source === 'work' ? null : label(note.author),
                  note.source === 'work' ? null : label(note.kind),
                  note.project,
                  dateOf(note.changed),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
              {note.source === 'work' && (
                <p className="mem-caption">
                  {tr(
                    '由上一端的回复提取，尚未核实。24 小时内可接续，不会自动写入长期记忆。',
                    'Unverified summary from the previous response · available for 24 hours. Never promoted automatically.',
                  )}
                </p>
              )}
              {note.reason && <blockquote>{note.reason}</blockquote>}
              <div ref={body}>
                <Markdown
                  skipHtml
                  remarkPlugins={[remarkGfm]}
                  components={{ img: ({ alt }) => <span>{alt}</span>, a: ({ children }) => <span>{children}</span> }}
                >
                  {note.body}
                </Markdown>
              </div>
              {note.details.map(([k, v]) => (
                <p key={k}>
                  {k} · {v}
                </p>
              ))}
              {note.links.map((k) => {
                const source = k.startsWith('source:') ? k.split(':') : null
                const dest = cards.find((c) =>
                  source
                    ? c.evidence === source.slice(0, 2).join(':') ||
                      c.referenceAliases?.includes(source.slice(0, 2).join(':'))
                    : c.referenceKey === k ||
                      c.referenceAliases?.includes(k) ||
                      (!c.referenceKey && c.id === k && c.scopeId === note.scopeId) ||
                      (note.source === 'dream' && c.id === k),
                )
                return dest ? (
                  <button
                    data-mm-sensitive="true"
                    data-mm-label={tr('相关资料', 'Linked material')}
                    key={k}
                    onClick={() => focusOutside(dest)}
                  >
                    ↗ {dest.title}{' '}
                    {source && source[2] !== dest.revision ? tr('· 原文已更新', '· Source updated') : null}
                  </button>
                ) : (
                  <small key={k}>{tr('原文不可用', 'Source unavailable')}</small>
                )
              })}
              <div className="mem-buttons">
                {note.source === 'work' ? (
                  <button
                    data-mm-sensitive="true"
                    data-mm-label={tr('清除临时进度', 'Clear handoffs')}
                    onClick={() => {
                      edit(note)
                      setPanel('clear')
                    }}
                  >
                    {tr('清除此项目的临时进度', 'Clear project handoffs')}
                  </button>
                ) : (
                  <button
                    data-mm-sensitive="true"
                    data-mm-label={tr('定位原文', 'Reveal file')}
                    onClick={() => void call('memory_reveal', refOf(note)).catch((e) => setError(message(e)))}
                  >
                    {tr('定位原文', 'Reveal file')}
                  </button>
                )}
                {external && (
                  <button
                    data-mm-sensitive="true"
                    data-mm-label={tr('摘入长期记忆', 'Save excerpt')}
                    onClick={() => excerpt(note)}
                  >
                    {tr('摘入长期记忆', 'Save excerpt')}
                  </button>
                )}
                {!external && active(note) && (
                  <>
                    <button
                      data-mm-sensitive="true"
                      data-mm-label={note.status === 'shared' ? tr('撤回共享', 'Unshare') : tr('确认共享', 'Share')}
                      disabled={busy}
                      onClick={() =>
                        void apply('edit', note, {
                          content: content(note),
                          links: note.links,
                          shared: note.status !== 'shared',
                          pinned: note.pinned,
                        })
                      }
                    >
                      {note.status === 'shared' ? tr('撤回共享', 'Unshare') : tr('确认共享', 'Share')}
                    </button>
                    <button
                      data-mm-sensitive="true"
                      data-mm-label={label('archived')}
                      disabled={busy}
                      onClick={() => void apply('archive', note)}
                    >
                      {label('archived')}
                    </button>
                  </>
                )}
                {note.status === 'pending' && (
                  <>
                    <button data-mm-sensitive="true" data-mm-label={tr('审阅', 'Review')} onClick={() => newItem(note)}>
                      {tr('审阅', 'Review')} · {label(note.action)}
                    </button>
                    <button
                      data-mm-sensitive="true"
                      data-mm-label={tr('拒绝', 'Reject')}
                      disabled={busy}
                      onClick={() => void apply('reject', note)}
                    >
                      {tr('拒绝', 'Reject')}
                    </button>
                  </>
                )}
                {['archived', 'rejected'].includes(note.status) && (
                  <button
                    data-mm-sensitive="true"
                    data-mm-label={tr('永久删除', 'Delete permanently')}
                    disabled={busy}
                    onClick={() => {
                      edit(note)
                      setPanel('delete')
                    }}
                  >
                    {tr('永久删除', 'Delete permanently')}
                  </button>
                )}
                {['archived', 'rejected'].includes(note.status) && (
                  <button
                    data-mm-sensitive="true"
                    data-mm-label={tr('恢复', 'Restore')}
                    disabled={busy}
                    onClick={() => void apply('restore', note)}
                  >
                    {tr('恢复', 'Restore')}
                  </button>
                )}
              </div>
            </div>
          </article>
        ) : view === 'profile' ? (
          <div className="mem-blank">
            <Contact size={28} strokeWidth={1.4} />
            <strong>{tr('我的画像', 'My profile')}</strong>
            <span>
              {tr(
                '在这里记录个人信息、偏好、目标和方法。新内容默认仅自己可见。',
                'Keep your identity, preferences, goals and methods here. New entries are private by default.',
              )}
            </span>
            <button
              data-mm-sensitive="true"
              data-mm-label={tr('新建画像条目', 'Add profile entry')}
              disabled={!data}
              onClick={() => newItem()}
            >
              {tr('新建画像条目', 'Add profile entry')}
            </button>
          </div>
        ) : (
          <div className="mem-blank">
            <BookOpen size={28} strokeWidth={1.4} />
            <strong>{tr('在这里查看记忆', 'View your memory here')}</strong>
            <span>
              {tr(
                '新建长期记忆，或接入项目以接续不同 CLI 的进度。',
                'Create a lasting note or connect a project to pick up work across CLIs.',
              )}
            </span>
            <button
              data-mm-sensitive="true"
              data-mm-label={tr('管理接入', 'Manage access')}
              disabled={!data}
              onClick={() => setPanel('connect')}
            >
              {tr('管理接入', 'Manage access')}
              <ChevronRight size={14} />
            </button>
          </div>
        )}
      </div>
      <input
        hidden
        ref={picker}
        type="file"
        multiple
        accept=".md,.markdown"
        data-mm-sensitive="true"
        onChange={(e) => {
          const chosen = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (!chosen.length) return
          setFiles(chosen)
          setPanel('import')
        }}
      />
      {data && panel === 'import' && (
        <ProfileImport
          files={files}
          cards={cards}
          close={() => {
            setFiles([])
            setPanel(undefined)
            void refresh()
          }}
          saved={async (first) => {
            await refresh()
            setFiles([])
            switchTo('profile')
            if (first) focus(first)
            setPanel(undefined)
          }}
        />
      )}
      {data && panel === 'edit' && (
        <Editor
          note={editing}
          seed={seed}
          data={data}
          scope={view.startsWith('project:') ? view.slice(8) : ''}
          close={() => setPanel(undefined)}
          saved={async (c) => {
            await refresh()
            focusOutside(c)
            setSavedKey(keyOf(c))
            setPanel(undefined)
          }}
        />
      )}
      {data && panel === 'connect' && (
        <Connections
          onPrivateThread={onPrivateThread}
          data={data}
          reload={refresh}
          close={() => setPanel(undefined)}
          legacy={() => setPanel('legacy')}
        />
      )}
      {panel === 'legacy' && (
        <Legacy close={() => setPanel(undefined)} extract={(body) => newItem(undefined, { body, kind: 'note' })} />
      )}
      {panel === 'organize' && (
        <Organize
          cards={filtered}
          subject={note}
          draft={(value) => newItem(undefined, value)}
          close={() => setPanel(undefined)}
          reload={refresh}
        />
      )}
      {panel === 'history' && editing && (
        <Dialog title={tr('历史版本', 'Version history')} close={() => setPanel(undefined)}>
          {data?.access.usage_days ? (
            <details>
              <summary data-mm-sensitive="true" data-mm-label={tr('使用记录', 'Usage history')}>
                {tr('使用记录', 'Usage history')} · {usage.length}
              </summary>
              <p>
                {tr(
                  '仅代表命令返回或变更过记录，无法证明模型实际采用。',
                  'An event shows data returned or changed by the CLI. Model use cannot be inferred.',
                )}
              </p>
              {usage.map((u, i) => (
                <p key={i}>
                  {dateOf(new Date(u.at * 1000).toISOString())} · {label(u.client)} · {u.operation} ·{' '}
                  {u.current ? tr('当前版本', 'Current version') : tr('旧版本', 'Earlier version')}
                </p>
              ))}
            </details>
          ) : null}
          {!history.length && <p>{tr('暂无历史版本', 'No earlier versions')}</p>}
          {history.map((n) => (
            <section key={n.revision}>
              <small>{dateOf(n.changed)}</small>
              <h3>{n.title}</h3>
              <p>{n.body}</p>
              {active(editing) && (
                <button
                  data-mm-sensitive="true"
                  data-mm-label={tr('恢复为私有版本', 'Restore privately')}
                  onClick={() => void apply('revert', editing, { version: n.revision })}
                >
                  {tr('恢复为私有版本', 'Restore privately')}
                </button>
              )}
            </section>
          ))}
        </Dialog>
      )}
      {panel === 'delete' && editing && (
        <Dialog title={tr('永久删除这条记忆？', 'Delete this note permanently?')} close={() => setPanel(undefined)}>
          <p>{editing.title}</p>
          <p>
            {tr(
              '正文和本机历史版本将一起删除，无法撤销。外部副本和原始资料不受影响。',
              'The note and its local versions will be permanently removed. Original sources and external copies stay intact.',
            )}
          </p>
          <footer>
            <button data-mm-sensitive="true" data-mm-label={tr('取消', 'Cancel')} onClick={() => setPanel(undefined)}>
              {tr('取消', 'Cancel')}
            </button>
            <button
              data-mm-sensitive="true"
              data-mm-label={tr('确认删除', 'Delete')}
              disabled={busy}
              onClick={() => void apply('delete', editing)}
            >
              {tr('确认删除', 'Delete')}
            </button>
          </footer>
        </Dialog>
      )}
      {panel === 'clear' && editing && (
        <Dialog title={tr('清除工作记忆', 'Clear handoffs')} close={() => setPanel(undefined)}>
          <p>
            {tr(
              '清除该项目的全部临时进度。长期记忆和会话记录会保留。',
              'All temporary progress in this project will be cleared. Conversations and long-term notes stay intact.',
            )}
          </p>
          <button
            data-mm-sensitive="true"
            data-mm-label={tr('确认清除', 'Clear')}
            onClick={() =>
              void call('memory_clear_work', { scopeId: editing.scopeId })
                .then(() => {
                  setPanel(undefined)
                  showReader(false)
                  return refresh()
                })
                .catch((e) => setError(message(e)))
            }
          >
            {tr('确认清除', 'Clear')}
          </button>
        </Dialog>
      )}
    </div>
  )
}

function content(c: Note) {
  return { title: c.title, kind: c.kind, project: c.project, body: c.body }
}
