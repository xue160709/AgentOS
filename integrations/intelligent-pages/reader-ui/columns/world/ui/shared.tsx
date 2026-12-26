import { LocalForm } from '../../../../writing-ui/writing/ui/Controls'
import { useQueryTail } from '../../../ui/components/More'
import { Suspense, useContext, useState, useRef, useLayoutEffect, createContext, type ReactNode, type MouseEvent } from 'react'
import { Search, RotateCw, ArrowUpRight } from 'lucide-react'
import { readQuery } from '../../../ui/runtime/client-query'
import { ReaderNavigationContext, useReaderNavigation } from '../../../ui/runtime/client-router'
import type { Ref, Claim } from '../types'
import './shared.css'

type Params = Record<string, string | number | undefined | null>
export function href(path: string, changes: Params = {}, base = '') {
  const params = new URLSearchParams(base)
  for (const [key, value] of Object.entries(changes)) {
    if (value == null || value === '') params.delete(key)
    else params.set(key, String(value))
  }
  const search = params.toString()
  return path + (search ? '?' + search : '')
}
export const worldUrl = (changes: Params = {}) => href('/worldState', changes)
export const ontologyUrl = (changes: Params = {}) => href('/Ontology', changes)
export const conceptUrl = (n: Pick<Ref, 'namespace' | 'id'>) => ontologyUrl({ ns: n.namespace, id: n.id })
export const doiUrl = (id: string) => (/^10\.\d{4,9}\/\S+$/i.test(id) ? 'https://doi.org/' + id : undefined)
export function usePage() {
  const nav = useReaderNavigation()
  const args = new URLSearchParams(nav.search)
  const get = (key: string) => args.get(key) || ''
  const link = (changes: Params) => href(nav.pathname, { p: null, ...changes }, nav.search)
  const go = (changes: Params) => nav.push(link(changes))
  // Siblings replace the current detail so Back still returns to the list.
  const selectSibling = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const target = e.currentTarget.getAttribute('href')
    if (!target) return
    e.preventDefault()
    nav.replace(target)
  }
  const start = Math.max(0, Math.min(1000000, Math.floor(Number(get('p')) || 0)))
  return { ...nav, get, link, go, start, selectSibling }
}
// Restore the last location of each local section, scoped to this reader
// instance. World views must always follow the currently selected domain.
export function useSectionLinks(scope: string, active: string, remember = true) {
  const { selection, url } = usePage()
  const key = 'knowledge:' + scope + ':'
  useLayoutEffect(() => {
    if (remember) selection?.set(key + active, url)
  }, [selection, remember, active, key, url])
  return (id: string, initial: string) => {
    if (id === active && remember) return url
    const saved = selection?.get(key + id)
    if (!saved) return initial
    if (scope !== 'world') return saved
    const before = new URLSearchParams(saved.split('?')[1])
    const current = new URLSearchParams(initial.split('?')[1])
    if (before.get('domain') !== current.get('domain')) return initial
    if (before.get('year') !== current.get('year') || before.get('month') !== current.get('month')) {
      if (before.has('event')) return initial
      return href(
        '/worldState',
        { year: current.get('year'), month: current.get('month'), p: null },
        before.toString(),
      )
    }
    return saved
  }
}
export const textMatch = (query: string, ...terms: unknown[]) =>
  !query || terms.join(' ').toLowerCase().includes(query.toLowerCase())
export const fmt = (n: number) => n.toLocaleString('zh-CN', { maximumSignificantDigits: 8 })
export const labelOf = (map: Record<string, string>, key: string) =>
  Object.hasOwn(map, key) ? map[key] : key

type Query<T> = { data: T; problem?: never } | { data?: never; problem: string }
type BlockProps<T> = {
  method: string
  args?: unknown[]
  children: (data: T) => ReactNode
  quiet?: boolean
  fallback?: ReactNode
}
function Loaded<T>({ method, args, children, quiet, fallback }: BlockProps<T>) {
  const { refresh } = useReaderNavigation()
  const result = readQuery<Query<T>>(method, args)
  if (!result || result.problem !== undefined)
    return quiet ? null : (
      <>
        <div role="alert" className="ks-warning">
          {result?.problem || '没有可读数据。'}{' '}
          <button data-mm-label="重新读取" type="button" onClick={refresh}>
            重新读取
          </button>
        </div>
        {fallback}
      </>
    )
  return children(result.data)
}
// The tab already has a transition boundary. Only newly opened, secondary
// content should display a local placeholder while it loads.
const pageQueries = new Set([
  'columnHci.needs',
  'columnHci.browse',
  'columnOntology.catalog',
  'columnOntology.concept',
  'columnOntology.graph',
  'columnOntology.structure',
  'columnOntology.hardware',
  'columnOntology.gaps',
  'columnWorld.dashboard',
  'columnWorld.research',
  'columnWorld.domain',
  'columnWorld.updates',
])
export function Block<T>(props: BlockProps<T>) {
  if (!props.quiet && pageQueries.has(props.method)) return <Loaded {...props} />
  return (
    <Suspense
      fallback={
        props.quiet ? null : (
          <div role="status" className="ks-empty ks-loading">
            正在读取本地资料…
          </div>
        )
      }
    >
      <Loaded {...props} />
    </Suspense>
  )
}
export function Warnings({ items }: { items: string[] }) {
  return items.map((s) => (
    <div key={s} className="ks-warning" role="status">
      {s}
    </div>
  ))
}
export function Refresh() {
  const { refresh } = useReaderNavigation()
  return (
    <button
      data-mm-label="重新读取本栏数据"
      type="button"
      className="ks-btn ks-icon"
      title="重新读取本栏数据"
      aria-label="重新读取本栏数据"
      onClick={refresh}
    >
      <RotateCw size={15} aria-hidden />
    </button>
  )
}
export function Empty({ children, reset }: { children: ReactNode; reset?: string }) {
  return (
    <div role="status" className="ks-empty">
      {children}{' '}
      {reset && (
        <a data-mm-label="清除筛选" className="ks-link" href={reset}>
          清除筛选
        </a>
      )}
    </div>
  )
}
export function External({ url, children }: { url?: string; children: ReactNode }) {
  return url && /^https?:\/\/[^\s]+$/i.test(url) ? (
    <a data-mm-label={typeof children === 'string' ? children : '查看原文'} href={url} className="ks-link">
      {children} <ArrowUpRight size={13} aria-hidden />
    </a>
  ) : (
    <span>{children}</span>
  )
}
export function Filter({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: [string, string][]
  onChange: (v: string) => void
}) {
  return (
    <label className="ks-filter">
      <span>{label}</span>
      <select
        data-mm-label={label}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
      >
        {options.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}
export function SearchBox({
  placeholder,
  value,
  onSearch,
  label = '搜索',
  live = false,
}: {
  placeholder: string
  value: string
  onSearch: (v: string) => void
  label?: string
  live?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const composing = useRef(false)
  const cancel = () => {
    window.clearTimeout(timer.current)
    timer.current = undefined
  }
  useLayoutEffect(() => {
    if (
      input.current &&
      !composing.current &&
      timer.current === undefined &&
      input.current.value.trim() !== value
    )
      input.current.value = value
  }, [value, placeholder])
  useLayoutEffect(() => () => cancel(), [placeholder])
  const submit = (term: string) => {
    cancel()
    if (term !== value) onSearch(term)
  }
  const schedule = (term: string) => {
    cancel()
    if (composing.current) return
    if (!term) submit('')
    else if (live) timer.current = window.setTimeout(() => submit(term.trim()), 220)
  }
  const clear = () => {
    if (input.current) input.current.value = ''
    input.current?.focus()
    submit('')
  }
  return (
    <LocalForm
      className="ks-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault()
        if (!composing.current) submit(String(new FormData(e.currentTarget).get('term') || '').trim())
      }}
    >
      <button data-mm-label={label} type="submit" aria-label={label} title={label}>
        <Search size={15} aria-hidden />
      </button>
      <input
        data-mm-label={label}
        ref={input}
        type="search"
        name="term"
        defaultValue={value}
        placeholder={placeholder}
        aria-label={label}
        maxLength={100}
        onChange={(e) => schedule(e.currentTarget.value)}
        onCompositionStart={() => {
          composing.current = true
          cancel()
        }}
        onCompositionEnd={(e) => {
          composing.current = false
          schedule(e.currentTarget.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            clear()
          }
        }}
      />
      {value && (
        <button data-mm-label="清除" type="button" onClick={clear}>
          清除
        </button>
      )}
    </LocalForm>
  )
}
export function Chips({ items, limit = 9 }: { items: Ref[]; limit?: number }) {
  const [more, setMore] = useState(false)
  if (!items.length) return null
  return (
    <div className="ks-chips">
      {items.slice(0, more ? undefined : limit).map((n) => (
        <a
          data-mm-label={n.name}
          className="ks-chip"
          href={conceptUrl(n)}
          key={n.namespace + ':' + n.id}
          title={n.id}
        >
          {n.name}
        </a>
      ))}
      {items.length > limit && (
        <button
          data-mm-label={more ? '收起' : '展开更多概念'}
          type="button"
          onClick={() => setMore(!more)}
          aria-expanded={more}
        >
          {more ? '收起' : '另有 ' + (items.length - limit) + ' 个'}
        </button>
      )}
    </div>
  )
}
const ListEnd = createContext<ReactNode>(null)
export function MoreResults() {
  return useContext(ListEnd)
}

type ListProps<T> = Pick<BlockProps<T>, 'method' | 'children'> & {
  size: number
  field: keyof T
  request: (start: number) => unknown[]
  identity?: unknown
}
export function ResultList<T extends { total: number; start?: number }>(props: ListProps<T>) {
  return (
    <Block<T> method={props.method} args={props.request(0)}>
      {(first) => <ListBody {...props} first={first} />}
    </Block>
  )
}

function ListBody<T extends { total: number; start?: number }>({
  method,
  request,
  first,
  field,
  size,
  identity,
  children,
}: ListProps<T> & { first: T }) {
  const base = first.start || 0
  const { extra, end } = useQueryTail<T>(
    method,
    [identity ?? request(0), base],
    Math.ceil((first.total - base) / size),
    (i) => [method, request(base + i * size)],
    (value) => (value as Query<T>)?.data,
  )
  const data = extra.length ? { ...first, [field]: [first, ...extra].flatMap((page) => page[field]) } : first
  return <ListEnd.Provider value={end}>{children(data)}</ListEnd.Provider>
}

export function Fold({
  title,
  children,
  open = false,
  remember,
}: {
  title: ReactNode
  children: ReactNode
  open?: boolean
  remember?: string
}) {
  const nav = useContext(ReaderNavigationContext)
  const selection = nav?.selection
  // Persist only an explicit record identity, never an excerpt or list offset.
  const key = remember && 'knowledge:fold:' + JSON.stringify([nav?.url, remember])
  const initial = key && selection?.has(key) ? selection.get(key) === '1' : open
  const [shown, setShown] = useState(initial)
  useLayoutEffect(() => setShown(initial), [key, initial])
  const toggle = (value: boolean) => {
    setShown(value)
    if (!key || !selection) return
    if (value === open) selection.delete(key)
    else {
      selection.set(key, value ? '1' : '0')
      const recent = [...selection.keys()].filter(k => k.startsWith('knowledge:fold:'))
      if (recent.length > 100) selection.delete(recent[0])
    }
  }
  return (
    <details open={shown} onToggle={(e) => toggle(e.currentTarget.open)} className="ks-fold">
      <summary data-mm-label={typeof title === 'string' ? title : '展开详情'}>{title}</summary>
      {shown && <div className="ks-stack">{children}</div>}
    </details>
  )
}
const checks: Record<string, string> = {
  checked: '已核对',
  extracted: '待核对',
  disputed: '有争议',
  retracted: '已撤回',
  rejected: '已否决',
  example_only: '仅作示例',
}
export function Evidence({
  ids,
  month,
  label = '查看依据',
}: {
  ids: string[]
  month?: string
  label?: string
}) {
  if (!ids.length) return null
  return (
    <Fold title={label + (month ? '' : ' · ' + ids.length)}>
      <EvidenceList ids={ids} month={month} />
    </Fold>
  )
}
function EvidenceList({ ids, month }: { ids: string[]; month?: string }) {
  const { extra, end } = useQueryTail<Claim[]>(
    'columnWorld.evidence',
    [month, ids],
    Math.ceil(ids.length / 30),
    (i) => ['columnWorld.evidence', [ids.slice(i * 30, (i + 1) * 30), month]],
    (value) => (value as Query<Claim[]>)?.data,
  )
  return (
    <Block<Claim[]> method="columnWorld.evidence" args={[ids.slice(0, 30), month]}>
      {(rows) => (
        <>
          {rows.concat(...extra).map((c) => (
            <div key={c.id} className="ks-evidence">
              <div className="ks-meta">
                {c.day || '公开时间未知'} · {labelOf(checks, c.status)} · {c.locator}
              </div>
              <p>{c.text}</p>
              {c.quote && <blockquote>{c.quote}</blockquote>}
              {c.sources.map((s, i) => (
                <div key={i}>
                  <External url={s.url}>{s.title}</External>
                </div>
              ))}
              <code>{c.id}</code>
            </div>
          ))}
          {!rows.length && <Empty>当前范围没有可展示的原文依据。</Empty>}
          {end}
        </>
      )}
    </Block>
  )
}
