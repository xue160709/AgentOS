import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  ArrowRight,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  PanelRight,
  Search,
  X,
} from 'lucide-react'
import { rememberPreview } from '../../Opening'
import { readQuery } from '../../ui/runtime/client-query'
import { useReaderNavigation } from '../../ui/runtime/client-router'
import { deskName, useReaderHost } from '../../host'
import { Section } from '../../ui/components/Section'
import { Save } from '../../ui/components/DeskTools'
import { labels, href, route, shortItem } from '../../shared/catalog.js'
import { LocalForm } from '../../../writing-ui/writing/ui/Controls'
import type { Attributes } from '../../ui/client/types'
import { LibraryLinks } from '../../ui/links/LibraryLinks'
import { useQueryTail } from '../../ui/components/More'
import { StudyLinks } from '../hci/Related'
import { NeedsView } from '../hci/NeedsView'
import { PitchActions } from '../pitches/PitchActions'
import { Atlas } from './TrendMap'
import { Exploration, ReadingPaths } from './Exploration'
import { InnovationStatus } from './Innovation'
import { TopicShelf } from './Topics'
import { Along, FocusMaterial, spotKinds } from './Signals'
import { Trail } from './Trail'
import type { Atlas as TrendAtlas, TopicPage } from './models'
import './library.css'
import './editorial.css'

interface ItemBlock {
  title?: string
  body?: string
  quote?: string
  meta?: string
}

interface PitchPacket {
  counter?: string
  gap?: string
  next?: string
  guest?: string
}

interface GrowthRecord {
  label?: string
  stage?: string
  status?: string
  created?: string
  archive?: { reason?: string; merge_into?: string }
  recommendation?: { recommend?: boolean; next?: string }
}

interface LibraryItem {
  id: string
  kind: string
  grp: string
  title: string
  lead: string
  day: string
  blocks?: ItemBlock[]
  code?: string
  ask?: string
  guest?: string
  growth?: GrowthRecord | string
  packet?: PitchPacket
  linkHash?: string
  linkTitle?: string
  revision?: string
  change?: { name?:string; stage?:string; status?:string }
  related?: Attributes[]
  topics?: Attributes[]
  missions?: { id:string; title:string; status:string }[]
  claimCount?: number
  angles?: { name:string; plan:string }[]
  test?: string
}

interface NoteBook {
  title: string
  author: string
  n: number
  latest: string
}

interface NoteChapter {
  ref?: string
  name: string
  n: number
}

interface NotesData {
  books?: NoteBook[]
  title?: string
  chapter?: string
  chapterRef?: string
  chapters?: NoteChapter[]
}

interface SuggestionItem {
  key: string
  label: string
  n: number
}

interface GroupCount {
  grp: string
  n: number
}

interface BrowseParams {
  scope?: string
  lens?: string
  tag?: string
  q?: string
  group?: string
  day?: string
  facet?: string
  tab?: string
  view?: string
  book?: string
  chapter?: string
  chapterRef?: string
  page?: string
  state?: string
}

interface BrowseResponse {
  available: boolean
  count: number
  page: number
  pages: number
  rows: LibraryItem[]
  groups: GroupCount[]
  q?: string
  group?: string
  day?: string
  facet?: string
  tab?: string
  notes?: NotesData
  activeIds?: string[]
  scope?: string
  scopes?: {kind:string;n:number}[]
  lens?: string
  tag?: string
  lenses?: Record<string,string>
  tags?: Record<string,string>
  latestDay?: string
  through?: string
  undated?: number
  buckets?: Record<string, number>
  suggestions?: SuggestionItem[]
  state?: string
  counts?: Record<string, number>
}

interface ColumnTab {
  kind: string
  label: string
  path: string
}

const CATALOG_LABELS = labels as Record<string, string>

const EXTRA_LABELS: Record<string, string> = {
  pitches: '选题',
  need: '痛点库',
  inspiration: '创意库',
}

const VALID_KINDS = new Set([
  'all','archive','inspiration',
  'quote',
  'note',
  'trend',
  'review',
  'digest',
  'future',
  'judgment',
  'need',
  'case',
  'pulse',
  'opportunity',
  'product',
  'tech',
  'topic',
  'innovation',
  'story',
  'weekly',
  'fresh',
  'new',
  'angle',
  'old',
  'pitches',
])

const FAMILIES: ColumnTab[][] = [
  [{ kind:'all',label:'全站搜索',path:'/library/all' },{ kind:'archive',label:'历史资料',path:'/library/archive' }],
  [{ kind:'inspiration',label:'创意库',path:'/library/inspiration' }],
  [{ kind: 'quote', label: '金句', path: '/library/quote' }],
  [{ kind: 'note', label: '读书笔记', path: '/library/note' }],
  [
    { kind: 'trend', label: '趋势', path: '/library/trend' },
    { kind: 'review', label: '趋势追踪', path: '/library/review' },
    { kind: 'digest', label: '每日联读', path: '/library/digest' },
  ],
  [
    { kind: 'future', label: '未来', path: '/library/future' },
    { kind: 'judgment', label: '项目判断', path: '/library/judgment' },
  ],
  [
    { kind: 'need', label: '痛点库', path: '/library/need' },
    { kind: 'case', label: '需求卡', path: '/library/case' },
    { kind: 'pulse', label: '痛点变化', path: '/library/pulse' },
  ],
  [
    { kind: 'opportunity', label: '机会', path: '/library/opportunity' },
    { kind: 'product', label: '产品', path: '/library/product' },
    { kind: 'tech', label: '技术', path: '/library/tech' },
  ],
  [
    { kind: 'pitches', label: '选题', path: '/pitches' },
    { kind: 'topic', label: '选题库', path: '/library/topic' },
    { kind: 'innovation', label: '创新侧写', path: '/library/innovation' },
    { kind: 'story', label: '编辑选题', path: '/library/story' },
    { kind: 'weekly', label: '本周选题', path: '/library/weekly' },
    { kind: 'fresh', label: '每日追题', path: '/library/fresh' },
    { kind: 'new', label: '新题草稿', path: '/library/new' },
    { kind: 'angle', label: '联读追问', path: '/library/angle' },
    { kind: 'old', label: '旧题再访', path: '/library/old' },
  ],
]

const FAMILY_BY_KIND = new Map<string, ColumnTab[]>()
for (const group of FAMILIES) {
  for (const tab of group) FAMILY_BY_KIND.set(tab.kind, group)
}

const DIRECTION_TABS: readonly [string, string, string][] = [
  ['all', '全部', '按问题阅读方向稿，打开记录查看假设、反例与验证办法。'],
  ['recent', '新建候选', '近 30 天新建的候选，按建档日期排列。'],
  ['attention', '值得关注', '近 30 天假设有重要变化，或本季度建议优先验证的方向。'],
  ['selected', '已选定', '已确认投入的方向，包括正在验证和已经实现的方向。'],
  ['archived', '已归档', '保留合并和停止跟踪的原因，原稿与历史记录仍可查看。'],
]

const PITCH_STATES: readonly [string, string][] = [
  ['inbox', '推荐给我'],
  ['pool', '全部待选'],
  ['selected', '已选中'],
  ['prep', '素材准备'],
  ['done', '已写完'],
  ['declined', '不写'],
]

const OPPORTUNITY_FACETS: readonly [string, string][] = [
  ['try', '建议先试'],
  ['observe', '建议观察'],
  ['hold', '建议暂缓'],
]

const NEED_FACETS: readonly [string, string][] = [['dilemma', '两难之间']]

const HINTS: Record<string, string> = {
  all:'可按题号、标题或正文查找。早期采集另见历史资料。',
  archive:'历史索引保留采集记录，可检索标题和摘要。',
  quote: '原话、编写和读书划线分开标注。书摘仅供个人阅读和写作参考。',
  note: '私人书摘只供对读，不能用作外部判断的证据。',
  trend: '按主题浏览长期趋势，结合追踪与每日联读对照变化。',
  review: '查看同一判断随时间有哪些变化，以及还有什么问题没有解答。',
  digest: '按日整理跨来源联读摘录，快速回查一手信号。',
  future: '按方向进展筛选，打开记录核对假设、反例与验证办法。',
  judgment: '对照具体项目的落地判断，检验方向假设是否成立。',
  need: '归纳反复出现的使用困境与痛点专题，可按「两难之间」筛选。',
  case: '具体场景中的真实需求与替代办法，适合与痛点专题对读。',
  pulse: '按收录日归纳待查的经历，原件数与人数分开看。',
  opportunity: '结合核读建议区分先试、观察与暂缓，打开查看试验与反例。',
  product: '追踪产品形态与功能演进，对照机会假设检验可行性。',
  tech: '关注关键技术进展与工程约束，评估落地节奏。',
  pitches: '从近七天的待选题中最多推荐六条。在「推荐给我」中搜索会查找全部待选题。',
  topic: '按已收录的选题浏览，打开记录查看切口与关联原件。',
  innovation: '聚焦创新侧写与对照原件，核查差异与可迁移性。',
  story: '按原件编写的采访提纲。先选写法，再核对当事人的说法。',
  weekly: '本周重点跟进的选题清单。',
  fresh: '当日材料命中了旧题的关键词。先回查语境，再决定是否重写。',
  new: '从亲历、替代办法或产品介绍中提问。草稿尚待采访核实。',
  angle: '跨材料联读产生的追问切口。',
  old: '旧题再访：结合最新材料回看是否值得重启。',
}

const ACTIONS: Record<string, string> = {
  need: '读完整专题',
  case: '查看需求卡',
  pulse: '查看痛点变化',
  trend: '看进展与依据',
  review: '查看变化与依据',
  digest: '读每日联读',
  future: '查看验证办法',
  judgment: '看项目判断',
  opportunity: '看试验与反例',
  product: '看产品档案',
  tech: '看技术档案',
  quote: '看出处与语境',
  note: '打开完整笔记',
  pitches: '打开选题详情',
  story: '查看采访提纲',
}

const STATUS_HEADINGS: Record<string, string> = {
  future: '进展',
  opportunity: '建议 / 分类',
  trend: '阶段 / 分类',
  pitches: '来源 / 分类',
}

const GROWTH_LABELS: Record<string, string> = {
  candidate: '候选',
  new: '新候选',
  recent: '新建候选',
  attention: '值得关注',
  watch: '观察中',
  watching: '观察中',
  selected: '已选定',
  active: '推进中',
  verifying: '验证中',
  testing: '验证中',
  under_test: '验证中',
  revised: '已修订',
  realized: '已实现',
  implemented: '已实现',
  done: '已实现',
  archived: '已归档',
  abandoned: '已归档',
  merged: '已合并',
  stopped: '已停止',
}

function kindPath(kind: string): string {
  return kind === 'pitches' ? '/pitches' : '/library/' + encodeURIComponent(kind)
}

function kindTitle(kind: string): string {
  return EXTRA_LABELS[kind] || CATALOG_LABELS[kind] || kind
}

function formatNum(value: number | undefined): string {
  return Number(value || 0).toLocaleString('en-US')
}

function resolveKind(url: URL): string | null {
  const path = url.pathname.replace(/\/+$/, '') || '/'
  if (path === '/pitches') return 'pitches'
  const match = path.match(/^\/library\/([^/]+)$/)
  if (!match) return null
  let decoded = ''
  try {
    decoded = decodeURIComponent(match[1])
  } catch {
    return null
  }
  return VALID_KINDS.has(decoded) ? decoded : null
}

function extractParams(url: URL): BrowseParams {
  const out: BrowseParams = {}
  const sp = url.searchParams
  const assign = (key: keyof BrowseParams, trim: boolean) => {
    const raw = sp.get(key)
    if (raw == null) return
    const val = trim ? raw.trim() : raw
    if (val) out[key] = val
  }
  assign('q', true)
  assign('scope',true)
  assign('lens',true)
  assign('tag',true)
  assign('group', false)
  assign('day', true)
  assign('facet', true)
  assign('tab', true)
  assign('view', true)
  assign('book', false)
  assign('chapter', false)
  assign('chapterRef', false)
  assign('page', true)
  assign('state', true)
  return out
}

function growthLabel(growth: GrowthRecord | string | undefined): string {
  if (!growth) return ''
  if (typeof growth === 'string') return GROWTH_LABELS[growth] || growth
  if (growth.archive?.merge_into) return '已合并'
  if (growth.label) return growth.label
  const raw = growth.stage || growth.status || (growth.archive ? 'archived' : '')
  return raw ? GROWTH_LABELS[raw] || raw : ''
}

function itemTitle(item: LibraryItem): string {
  if (item.kind === 'note') {
    const thought = item.blocks?.find((b) => b.title === '我的想法')?.body
    if (thought) return thought
    if (item.lead) return item.lead
  }
  return item.title || item.grp || item.id
}

function itemSubtitle(item: LibraryItem): string {
  if (item.kind === 'note') {
    const chapter = item.blocks?.[0]?.title
    return ['《' + item.title + '》', chapter && chapter !== '书摘' ? chapter : '']
      .filter(Boolean)
      .join(' · ')
  }
  return item.lead || item.ask || item.blocks?.[0]?.body || ''
}

function truncate(text: string, limit = 120): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > limit ? clean.slice(0, limit - 1) + '…' : clean
}

function statusBadge(kind: string, item: LibraryItem): string {
  if (kind === 'all') return kindTitle(item.kind)
  if (item.kind==='trend' && item.change?.status) return item.change.status
  if (item.kind === 'future') {
    return growthLabel(item.growth) || item.grp || kindTitle(item.kind)
  }
  if (item.kind === 'opportunity') {
    const advice = item.blocks?.[0]?.title?.match(/^建议\s*[·:]\s*(先试|观察|暂缓)$/)
    if (advice) return advice[1]
  }
  if (kind === 'pitches' && item.kind && item.kind !== 'pitches') {
    return item.grp || kindTitle(item.kind)
  }
  return item.grp || kindTitle(item.kind)
}

function formatDateCell(kind: string, item: LibraryItem): string {
  if (kind === 'future') return item.code || item.day || '—'
  if (kind === 'note') return item.day || '—'
  if (/^\d{4}-\d\d-\d\d$/.test(item.day || '')) return item.day.slice(5).replace('-', '.')
  return item.day || '—'
}

function toSaveItem(item: LibraryItem) {
  return shortItem({
    id: item.id,
    title: item.title,
    kind: item.kind,
    day: item.day,
    grp: item.grp,
    lead: item.lead,
    linkHash: item.linkHash,
    linkTitle: item.linkTitle,
  })
}

function buildPageList(current: number, total: number): (number | 'ellipsis')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const pages: (number | 'ellipsis')[] = [1]
  const start = Math.max(2, current - 1)
  const end = Math.min(total - 1, current + 1)
  if (start > 2) pages.push('ellipsis')
  for (let p = start; p <= end; p += 1) pages.push(p)
  if (end < total - 1) pages.push('ellipsis')
  pages.push(total)
  return pages
}

function CompactDialog({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = dialogRef.current
    if (!el) return
    if (!el.open) el.showModal()
    return () => {
      if (el.open) el.close()
    }
  }, [])
  return (
    <dialog
      ref={dialogRef}
      aria-label="资料摘要"
      className="record-dialog"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="record-dialog-inner">
        <button
          type="button"
          className="record-dialog-close"
          aria-label="关闭摘要"
          data-mm-label="关闭摘要"
          onClick={onClose}
        >
          <X size={15} />
        </button>
        {children}
      </div>
    </dialog>
  )
}

function InspectorPane({ item, routeKind, rows }: { item: LibraryItem; routeKind: string; rows: LibraryItem[] }) {
  const growthObj = typeof item.growth === 'object' && item.growth ? item.growth : null
  const stage = item.kind === 'future' ? growthLabel(item.growth) : ''
  const metaParts = [
    ...new Set(
      [
        item.kind !== routeKind ? kindTitle(item.kind) : '',
        item.code || '',
        item.change?.name, item.change?.status, item.change?.stage,
        stage,
        growthObj?.created || '',
        item.grp || '',
        item.day || '',
      ].filter(Boolean),
    ),
  ]

  const isNote = item.kind === 'note'
  const firstBlock = item.blocks?.[0]
  const thought = isNote ? item.blocks?.find((b) => b.title === '我的想法')?.body : undefined
  const heading = itemTitle(item)
  const sub = itemSubtitle(item)
  const actionText = ACTIONS[item.kind] || ACTIONS[routeKind] || '打开完整记录'
  const packet = item.packet
  const hasPacket = !!(packet && (packet.gap || packet.counter || packet.next || packet.guest))
  const guestText = item.guest && item.guest !== packet?.guest ? item.guest : ''
  const previewBlocks = !isNote
    ? (item.blocks || []).filter((b) => b.title || b.body || b.quote || b.meta)
    : []

  return (
    <aside className="ledger-inspector library-inspector" aria-label="资料摘要">
      <div className="ledger-inspector-title">{metaParts.join(' · ') || kindTitle(item.kind)}</div>

      {isNote ? (
        <div className="note-reading">
          <h2>《{item.title}》</h2>
          {(firstBlock?.body || (firstBlock?.title && firstBlock.title !== '书摘')) && (
            <small>
              {[firstBlock?.body, firstBlock?.title !== '书摘' ? firstBlock?.title : '']
                .filter(Boolean)
                .join(' · ')}
            </small>
          )}
          {thought && (
            <p className="note-thought">
              <b>{item.grp === '书评' ? '我的书评' : '我的想法'}</b>
              {thought}
            </p>
          )}
          {firstBlock?.quote && <blockquote>{firstBlock.quote}</blockquote>}
          {!thought && !firstBlock?.quote && item.lead && <p>{item.lead}</p>}
        </div>
      ) : (
        <>
          <h2>{heading}</h2>
          {sub && sub !== heading && <p className="inspector-lead">{sub}</p>}
        </>
      )}

      {item.blocks?.length && spotKinds.includes(item.kind) ? <FocusMaterial x={item}/> : null}
      {growthObj?.archive?.reason && (
        <p className="inspector-note">
          <strong>归档原因</strong>
          <span>{growthObj.archive.reason}</span>
        </p>
      )}
      {growthObj?.recommendation?.next && (
        <p className="inspector-note">
          <strong>本季度建议</strong>
          <span>{growthObj.recommendation.next}</span>
        </p>
      )}

      {item.ask && item.ask !== sub && (
        <div className="inspector-callout">
          <span>核心追问</span>
          <p>{item.ask}</p>
        </div>
      )}

      {guestText && (
        <p className="inspector-note">
          <strong>相关人物</strong>
          <span>{guestText}</span>
        </p>
      )}

      {hasPacket && packet && (
        <section className="pitch-packet" aria-label="选题简报">
          <h3>核查简报</h3>
          <dl>
            {packet.gap && (
              <div>
                <dt>缺口与问题</dt>
                <dd>{packet.gap}</dd>
              </div>
            )}
            {packet.counter && (
              <div>
                <dt>反方与异见</dt>
                <dd>{packet.counter}</dd>
              </div>
            )}
            {packet.next && (
              <div>
                <dt>下一步核查</dt>
                <dd>{packet.next}</dd>
              </div>
            )}
            {packet.guest && (
              <div>
                <dt>拟访对象</dt>
                <dd>{packet.guest}</dd>
              </div>
            )}
          </dl>
        </section>
      )}

      <div className="record-actions">
        <a href={route(item.id)} className="ledger-detail" data-mm-label={actionText}>
          {actionText}
          <ArrowRight size={14} aria-hidden="true" />
        </a>
        <Save item={toSaveItem(item)} full />
      </div>

      {item.kind !== 'archive' && item.linkHash && <LibraryLinks compact key={item.id} target={{
        space: 'read', id:item.id, title:item.linkTitle || item.title, kind:item.kind,day:item.day,hash:item.linkHash
      }} />}
      {!['archive','note'].includes(item.kind) && <StudyLinks id={item.id} kind={item.kind}/>}
      {['topic','story','fresh','new','old','angle','innovation'].includes(item.kind) && <PitchActions compact item={item}/>}
      {item.kind==='future' && (!!item.claimCount || !!item.missions?.length) && <section className="direction-links" aria-label="方向关联研究">
        {!!item.claimCount && <a data-mm-label="查看方向的关联判断" href={href('/research',{view:'changes',direction:item.id})}>{item.claimCount} 条关联判断 →</a>}
        {item.missions?.map(m=><a key={m.id} data-mm-label={m.title} href={'/research/mission-'+encodeURIComponent(m.id)}>
          <small>研究任务 · {m.status}</small>{m.title}</a>)}
      </section>}
      {!!item.angles?.length && <a className="library-topic" href={route(item.id)+'#angles'} data-mm-label="对照写法">
        {item.angles.map(a=>a.name).join(' · ')} →</a>}
      {item.test && <p className="inspector-note"><strong>动笔前再查</strong><span>{item.test}</span></p>}
      {item.topics?.[0] && !item.related?.slice(0,3).some(x=>x.id===item.topics?.[0]?.id) &&
        <a className="library-topic" data-mm-label={item.topics[0].title} href={route(item.topics[0].id)}>
          {item.topics[0].editorial ? '编辑对读' : '相关选题'} · {item.topics[0].title}</a>}
      <Along items={item.related || []}/>
      <Trail kind={routeKind} current={item} items={rows} />
      {previewBlocks.length > 0 && (
        <div className="inspector-blocks">
          {previewBlocks.map((block, idx) => (
            <section className="inspector-block" key={(block.title || 'block') + '-' + idx}>
              {(block.title || block.meta) && (
                <header>
                  {block.title && <h3>{block.title}</h3>}
                  {block.meta && <span>{block.meta}</span>}
                </header>
              )}
              {block.body && <p>{block.body}</p>}
              {block.quote && <blockquote>{block.quote}</blockquote>}
            </section>
          ))}
        </div>
      )}
    </aside>
  )
}

function PaginationBar({
  page,
  pages,
  count,
  buildUrl,
}: {
  page: number
  pages: number
  count: number
  buildUrl: (delta: Partial<BrowseParams>) => string
}) {
  if (pages <= 1) return null
  const current = Math.max(1, Math.min(page, pages))
  const sequence = buildPageList(current, pages)
  const pageHref = (target: number) => buildUrl({ page: target > 1 ? String(target) : '' })

  return (
    <nav className="library-pagination" aria-label="分页导航">
      <div className="pagination-controls">
        {current > 1 ? (
          <a className="page-nav" href={pageHref(current - 1)} data-mm-label="上一页">
            <ChevronLeft size={14} aria-hidden="true" />
            上一页
          </a>
        ) : (
          <span className="page-nav disabled" aria-disabled="true">
            <ChevronLeft size={14} aria-hidden="true" />
            上一页
          </span>
        )}

        <div className="page-numbers">
          {sequence.map((entry, idx) =>
            entry === 'ellipsis' ? (
              <span className="page-ellipsis" key={'e-' + idx} aria-hidden="true">
                …
              </span>
            ) : (
              <a
                key={entry}
                href={pageHref(entry)}
                className="page-num"
                aria-current={entry === current ? 'page' : undefined}
                data-mm-label={'第 ' + entry + ' 页'}
              >
                {entry}
              </a>
            ),
          )}
        </div>

        {current < pages ? (
          <a className="page-nav" href={pageHref(current + 1)} data-mm-label="下一页">
            下一页
            <ChevronRight size={14} aria-hidden="true" />
          </a>
        ) : (
          <span className="page-nav disabled" aria-disabled="true">
            下一页
            <ChevronRight size={14} aria-hidden="true" />
          </span>
        )}
      </div>

      <span className="pagination-meta">
        第 {formatNum(current)} / {formatNum(pages)} 页 · 共 {formatNum(count)} 条
      </span>
    </nav>
  )
}

export default function LibraryColumn({ url }: { url: URL }) {
  const kind = resolveKind(url)
  const nav = useReaderNavigation()
  const host = useReaderHost()
  const { sourceSelector } = host

  if (!kind) {
    return (
      <Section compact>
        <div className="library-column">
          <nav className="localNav library-local-nav" aria-label="资料库导航">
            {nav.hasOrigin && (
              <button
                type="button"
                data-reader-back
                data-mm-label={nav.returnLabel || '返回'}
                onClick={() => nav.goBack()}
              >
                ← {nav.returnLabel || '返回'}
              </button>
            )}
            <span className="library-nav-spacer" />
            <a href="/desk?view=saved" data-mm-label="我的书桌">
              <Bookmark size={14} aria-hidden="true" />
              {deskName(host)}
            </a>
            {sourceSelector}
          </nav>
          <div className="library-empty">
            <h2>未找到对应栏目</h2>
            <p>路径 {url.pathname} 不在当前资料库栏目范围内。</p>
            <div className="library-empty-links">
              {FAMILIES.map((group) => (
                <a key={group[0].kind} href={group[0].path} data-mm-label={group[0].label}>
                  {group[0].label}
                </a>
              ))}
            </div>
          </div>
        </div>
      </Section>
    )
  }

  return <LibraryContent kind={kind} url={url} />
}

function LibraryContent({ kind, url }: { kind: string; url: URL }) {
  const nav = useReaderNavigation()
  const host = useReaderHost()
  const { sourceSelector } = host
  const params = useMemo(() => extractParams(url), [url])
  const data = readQuery<BrowseResponse>('columnLibrary.browse', [kind, params])
  useLayoutEffect(() => {
    if (host.previewKey) rememberPreview(host.previewKey, data.rows.slice(0, 8).map(row => ({
      title: truncate(itemTitle(row), 160), lead: truncate(itemSubtitle(row), 180),
    })))
  }, [host.previewKey, data])
  const filters = Object.fromEntries(url.searchParams)
  const atlas = kind==='trend' && ['connections','fields'].includes(filters.view)
    ? readQuery<TrendAtlas|null>('columnLibrary.atlas') : null
  const topicPage = kind==='topic' ? readQuery<TopicPage|null>('columnLibrary.topics',[filters]) : null
  const exploring = kind==='future' && filters.tab==='explore'
  const pool = kind==='future' ? readQuery<{total:number}>('columnLibrary.exploration',[exploring ? filters : {}]) : null
  const needs = kind==='need' && filters.view==='atlas'
  const specialView = needs || !!atlas || !!topicPage && ['series','cover'].includes(filters.view)
  useLayoutEffect(()=>{
    if (needs) nav.selection?.set('hci:needs',url.pathname+url.search)
  },[needs,nav.selection,url])
  const [continuous, setContinuous] = useState(() => nav.selection?.get('library:continuous') === 'yes')
  const {extra, end} = useQueryTail<BrowseResponse>('Library',[kind,params],continuous ? data.pages-data.page+1 : 1,
    i=>['columnLibrary.browse',[kind,{...params,page:String(data.page+i)}]],
    raw=>(raw as BrowseResponse)?.available ? raw as BrowseResponse : undefined)

  const base = kindPath(kind)
  const family = FAMILY_BY_KIND.get(kind) || [{ kind, label: kindTitle(kind), path: base }]
  const effectiveQ = data.q ?? params.q ?? ''
  const effectiveGroup = data.group ?? params.group ?? ''
  const effectiveDay = data.day ?? params.day ?? ''
  const effectiveFacet = data.facet ?? params.facet ?? ''
  const effectiveTab = data.tab ?? params.tab ?? 'all'
  const effectiveState = kind === 'pitches' ? data.state || params.state || 'inbox' : ''

  const books = data.notes?.books
  const noteTitle = data.notes?.title || ''
  const noteChapter = data.notes?.chapter || ''
  const noteChapterRef = data.notes?.chapterRef || ''
  const noteChapters = data.notes?.chapters
  const isBooksDir = kind === 'note' && Array.isArray(books) && !noteTitle
  const noteMode = isBooksDir ? 'books' : ''

  const [term, setTerm] = useState(effectiveQ)
  useEffect(() => {
    setTerm(effectiveQ)
  }, [effectiveQ, kind])

  const selectionKey = url.pathname + url.search
  const rows = continuous ? [data,...extra].flatMap(page=>page.rows || []) : data.rows
  const [selectedId, setSelectedId] = useState<string | undefined>(() =>
    nav.selection?.get(selectionKey),
  )
  const [collapsed, setCollapsed] = useState(() => nav.selection?.get('library:collapsed') === 'yes')
  // 返回列表首帧就按上次宽度布局，避免宿主恢复滚动后摘要栏再挤压或拉伸行高。
  useLayoutEffect(()=>{
    nav.selection?.set('library:collapsed',collapsed?'yes':'no')
  },[collapsed,nav.selection])
  const [narrow, setNarrow] = useState(() => nav.selection?.get('library:narrow') === 'yes')
  const [dialogOpen, setDialogOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setSelectedId(nav.selection?.get(selectionKey))
    setDialogOpen(false)
  }, [selectionKey, nav.selection])

  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const check = () => {
      if (!el.clientWidth) return
      const isCompact = el.clientWidth < 836
      nav.selection?.set('library:narrow',isCompact?'yes':'no')
      setNarrow(isCompact)
      if (!isCompact) setDialogOpen(false)
    }
    const observer = new ResizeObserver(check)
    observer.observe(el)
    check()
    return () => observer.disconnect()
  }, [nav.selection])

  const current = !isBooksDir ? rows.find((row) => row.id === selectedId) ?? rows[0] : undefined
  const showPanel = !!current && !collapsed && !narrow

  function selectRow(row: LibraryItem) {
    setSelectedId(row.id)
    const map = nav.selection
    if (!map) return
    if (map.size >= 100 && !map.has(selectionKey)) {
      const selections = [...map.keys()].filter(key => key.startsWith('/library/'))
      if (selections.length >= 100) map.delete(selections[0])
    }
    map.set(selectionKey, row.id)
  }

  function handleRowKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === 'Enter') {
      event.preventDefault()
      selectRow(rows[index])
      nav.push(route(rows[index].id))
      return
    }
    const targets: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      Home: 0,
      End: rows.length - 1,
    }
    if (!Object.hasOwn(targets, event.key) || event.metaKey || event.altKey || event.ctrlKey) return
    event.preventDefault()
    const nextIndex = Math.max(0, Math.min(rows.length - 1, targets[event.key]))
    const buttons = event.currentTarget
      .closest('.ledger-list')
      ?.querySelectorAll<HTMLButtonElement>('.ledger-select')
    buttons?.[nextIndex]?.focus()
    selectRow(rows[nextIndex])
  }

  const buildUrl = (delta: Partial<BrowseParams>) => {
    const next: Record<string, string> = {}
    const merged: BrowseParams = {
      q: effectiveQ,
      group: effectiveGroup,
      day: effectiveDay,
      facet: effectiveFacet,
      scope: data.scope,
      lens: data.lens,
      tag: data.tag,
      tab: kind === 'future' && effectiveTab !== 'all' ? effectiveTab : '',
      view: noteMode,
      book: noteTitle,
      chapter: noteChapterRef ? '' : noteChapter,
      chapterRef: noteChapterRef,
      state: kind === 'pitches' && effectiveState !== 'inbox' ? effectiveState : '',
      page: '',
      ...delta,
    }
    for (const [k, v] of Object.entries(merged)) {
      if (v) next[k] = v
    }
    return href(base, next)
  }

  const updateFilters = (delta: Partial<BrowseParams>) => {
    nav.push(buildUrl({ q: term.trim(), page: '', ...delta }))
  }

  const groups = Array.isArray(data.groups) ? data.groups : []
  const facetChoices =
    kind === 'opportunity' ? OPPORTUNITY_FACETS : kind === 'need' ? NEED_FACETS : []
  const showGroupSelect = groups.length > 1 || facetChoices.length > 0 || !!effectiveGroup
  const hasFilters = Boolean(
    effectiveQ ||
      effectiveGroup ||
      effectiveDay ||
      effectiveFacet || data.scope || data.lens || data.tag ||
      noteChapter || noteChapterRef ||
      (kind === 'future' && effectiveTab && effectiveTab !== 'all'),
  )
  const resetHref =
    kind === 'note'
      ? href(base, { view: noteMode, book: noteTitle })
      : kind === 'pitches' && effectiveState !== 'inbox'
        ? href(base, { state: effectiveState })
        : base

  const placeholder = kind==='all' ? '搜索选题、原话和报告正文' : '搜索' + kindTitle(kind)
  const count = Number(data.count || 0)
  const page = Number(data.page || 1)
  const pages = Number(data.pages || 1)
  const buckets = kind === 'future' ? data.buckets : undefined
  const pitchCounts = kind === 'pitches' ? data.counts : undefined
  const activeDirection = DIRECTION_TABS.find(([key]) => key === effectiveTab)
  const activePitchLabel =
    PITCH_STATES.find(([key]) => key === effectiveState)?.[1] || effectiveState

  return (
    <Section kind={kind} compact>
      <div className="library-column" ref={containerRef}>
        <nav className="localNav library-local-nav" aria-label={kindTitle(family[0].kind) + '栏目导航'}>
          {nav.hasOrigin && (
            <button
              type="button"
              data-reader-back
              data-mm-label={nav.returnLabel || '返回'}
              onClick={() => nav.goBack()}
            >
              ← {nav.returnLabel || '返回'}
            </button>
          )}
          {family.map((tab) => (
            <a
              key={tab.kind}
              href={href(tab.path, { q: effectiveQ })}
              data-mm-label={tab.label}
              aria-current={!specialView && tab.kind === kind ? 'page' : undefined}
            >
              {tab.label}
            </a>
          ))}
          {['need','case','pulse'].includes(kind) && <a href={nav.selection?.get('hci:needs') || '/library/need?view=atlas'}
            aria-current={needs?'page':undefined} data-mm-label="需求全景">需求全景</a>}
          {['trend','review','digest'].includes(kind) && <>
            <a href="/library/trend?view=connections" aria-current={kind==='trend' && filters.view==='connections'?'page':undefined} data-mm-label="趋势关系">趋势关系</a>
            <a href="/library/trend?view=fields" aria-current={kind==='trend' && filters.view==='fields'?'page':undefined} data-mm-label="领域地图">领域地图</a>
            <a href="/research?view=changes" data-mm-label="判断版本">判断版本 ↗</a>
          </>}
          {['future','judgment'].includes(kind) && <a href="/research?view=missions" data-mm-label="研究任务">研究任务 ↗</a>}
          {kind==='trend' && <a href="/monthly">月度分析</a>}
          {['quote','note'].includes(kind) && <a href="/deep">深读原文库</a>}
          {kind==='opportunity' && <a href="/library/inspiration">创意库</a>}
          {kind==='inspiration' && <><a href="/library/opportunity">机会</a><a href="/library/innovation">创新侧写</a></>}
          {['opportunity','product','tech'].includes(kind) && <a href="/library/innovation" data-mm-label="创新侧写">创新侧写 ↗</a>}
          {family.some(t=>t.kind==='topic') && <>
            <a href={href('/library/topic',{view:'series',q:effectiveQ})} aria-current={kind==='topic' && filters.view==='series'?'page':undefined} data-mm-label="专题">专题</a>
            <a href="/library/topic?view=cover" aria-current={kind==='topic' && filters.view==='cover'?'page':undefined} data-mm-label="封面选题">封面选题</a>
          </>}
          <span className="library-nav-spacer" />
          {!['all','archive'].includes(kind) && <a href="/library/all" data-mm-label="全站搜索">全站搜索</a>}
          <a href="/desk?view=saved" data-mm-label="我的书桌" className="library-desk-link">
            <Bookmark size={14} aria-hidden="true" />
            {deskName(host)}
          </a>
          {sourceSelector}
        </nav>

        {needs ? <NeedsView embedded/> : atlas ? <Atlas atlas={atlas} params={filters}/> :
          topicPage ? <TopicShelf data={topicPage} params={filters} home={filters.view==='cover'}/> :
          !data.available && !(exploring && pool?.total) ? (
          <div className="library-empty" role="status">
            <h2>{kindTitle(kind)}暂未就绪</h2>
            <p>当前数据源尚未生成资料库索引或暂无本栏数据。切换数据源或完成索引构建后再来查看。</p>
            <div className="library-empty-actions">
              <button type="button" data-mm-label="重新读取" onClick={() => nav.refresh()}>
                重新读取
              </button>
            </div>
          </div>
        ) : (
          <>
            {kind==='topic' && <p className="notice" role="status">选题底稿与当前版本尚未对齐，暂时按已收录的选题浏览。</p>}
            {kind==='trend' && ['connections','fields'].includes(filters.view) && !atlas &&
              <p className="notice" role="status">趋势图谱缺失或与资料索引不一致，暂时显示趋势列表。<button type="button" onClick={nav.refresh} data-mm-label="重新读取图谱">重新读取</button></p>}
            {kind==='inspiration' && <p className="muted">灵感库收录虚构道具原型和需求假设，仅供创意启发，不作外部证据。</p>}
            {kind==='innovation' && <InnovationStatus full/>}
            {kind === 'note' && (
              <nav className="r-tabs note-nav" aria-label="浏览读书笔记">
                <a
                  href={href(base, { q: effectiveQ, group: effectiveGroup, day: effectiveDay })}
                  data-mm-label="按时间"
                  aria-current={!isBooksDir && !noteTitle ? 'page' : undefined}
                >
                  按时间
                </a>
                <a
                  href={href(base, { view:'books',q:effectiveQ,group:effectiveGroup,day:effectiveDay })}
                  data-mm-label={noteTitle ? '返回书籍目录' : '按书籍'}
                  aria-current={isBooksDir || !!noteTitle ? 'page' : undefined}
                >
                  {noteTitle ? '返回书籍目录' : '按书籍'}
                </a>
                {noteTitle && <strong className="note-book-crumb">《{noteTitle}》</strong>}
              </nav>
            )}

            {kind==='future' && (
              <nav className="library-directions" aria-label="按方向进展筛选">
                {DIRECTION_TABS.map(([key, label, desc]) => (
                  <a
                    key={key}
                    href={href(base, {
                      tab: key === 'all' ? '' : key,
                      q: exploring ? '' : effectiveQ,
                      group: effectiveGroup,
                      day: effectiveDay,
                    })}
                    title={desc}
                    data-mm-label={label}
                    aria-current={!exploring && effectiveTab === key ? 'page' : undefined}
                  >
                    {label}
                    <span>{formatNum(buckets?.[key])}</span>
                  </a>
                ))}
                <a href="/library/future?tab=explore" data-mm-label="探索池" aria-current={exploring?'page':undefined}>
                  探索池<span>{formatNum(pool?.total)}</span>
                </a>
              </nav>
            )}

            {kind === 'pitches' && (
              <nav className="library-directions pitch-states" aria-label="按选题阶段筛选">
                {PITCH_STATES.map(([key, label]) => (
                  <a
                    key={key}
                    href={href(base, {
                      state: key === 'inbox' ? '' : key,
                      q: effectiveQ,
                      group: effectiveGroup,
                      day: effectiveDay,
                    })}
                    data-mm-label={label}
                    aria-current={effectiveState === key ? 'page' : undefined}
                  >
                    {label}
                    <span>{formatNum(pitchCounts?.[key])}</span>
                  </a>
                ))}
              </nav>
            )}

            {exploring ? <Exploration params={filters}/> : <div className={'research-ledger library-records' + (showPanel ? ' has-inspector' : '')}>
              <div className="ledger-work">
                <div className="ledger-tools library-tools">
                  <LocalForm
                    role="search"
                    aria-label={placeholder}
                    onSubmit={() =>
                      updateFilters(
                        kind === 'pitches' && effectiveState === 'inbox' ? { state: 'pool' } : {},
                      )
                    }
                  >
                    <Search size={15} aria-hidden="true" />
                    <input
                      type="search"
                      aria-label="检索"
                      data-mm-label={placeholder}
                      placeholder={placeholder}
                      value={term}
                      onChange={(e) => setTerm(e.target.value)}
                      maxLength={100}
                    />
                    {(term || effectiveQ) && (
                      <button
                        type="button"
                        data-mm-label="清除关键词"
                        aria-label="清除关键词"
                        onClick={() => {
                          setTerm('')
                          if (effectiveQ) updateFilters({ q: '' })
                        }}
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    )}
                  </LocalForm>

                  {data.lenses && <select aria-label="观察角度" data-mm-label="观察角度" value={data.lens}
                    onChange={e=>updateFilters({lens:e.target.value,group:''})}>
                    <option value="">所有角度</option>
                    {Object.entries(data.lenses).map(([key,label])=><option key={key} value={key}>{label}</option>)}
                  </select>}
                  {data.tags && <select aria-label="关注主题" data-mm-label="关注主题" value={data.tag}
                    onChange={e=>updateFilters({tag:e.target.value})}>
                    <option value="">全部关注主题</option>
                    {Object.entries(data.tags).map(([key,label])=><option key={key} value={key}>{label}</option>)}
                  </select>}
                  {data.scopes && <select aria-label="按结果类型筛选" data-mm-label="按结果类型筛选" value={data.scope}
                    onChange={e=>updateFilters({scope:e.target.value})}>
                    <option value="">全部分类</option>
                    {data.scope && !data.scopes.some(s=>s.kind===data.scope) && <option value={data.scope}>{kindTitle(data.scope)} · 0</option>}
                    {data.scopes.map(s=><option key={s.kind} value={s.kind}>{kindTitle(s.kind)} · {formatNum(s.n)}</option>)}
                  </select>}
                  {noteChapters && (
                    <select
                      aria-label="按章节筛选"
                      data-mm-label="按章节筛选"
                      value={noteChapter || (noteChapterRef ? noteChapterRef : '')}
                      onChange={(e) => {
                        const name = e.target.value
                        const ref = noteChapters.find(c => c.name === name)?.ref
                        updateFilters({ chapter:ref ? '' : name, chapterRef:ref || '' })
                      }}
                    >
                      <option value="">全部章节</option>
                      {!noteChapter && noteChapterRef && <option value={noteChapterRef}>原章节已不可用 · 0</option>}
                      {noteChapter && !noteChapters.some((c) => c.name === noteChapter) && (
                        <option value={noteChapter}>{noteChapter} · 0</option>
                      )}
                      {noteChapters
                        .filter((c) => c.name)
                        .map((c) => (
                          <option key={c.name} value={c.name}>
                            {c.name} · {formatNum(c.n)}
                          </option>
                        ))}
                    </select>
                  )}

                  {kind === 'note' && showGroupSelect ? (
                    <nav className="note-types" aria-label="笔记类型">
                      {[{ grp: '', n: 0 }, ...groups].map((g) => (
                        <a
                          key={g.grp || '__all'}
                          href={buildUrl({ group: g.grp, page: '' })}
                          aria-current={effectiveGroup === g.grp ? 'true' : undefined}
                          data-mm-label={g.grp || '全部类型'}
                        >
                          {g.grp || '全部'}
                        </a>
                      ))}
                    </nav>
                  ) : (
                    showGroupSelect && (
                      <select
                        aria-label="分类与筛选"
                        data-mm-label="分类与筛选"
                        value={
                          effectiveFacet
                            ? 'facet:' + effectiveFacet
                            : effectiveGroup
                              ? 'group:' + effectiveGroup
                              : ''
                        }
                        onChange={(e) => {
                          const val = e.target.value
                          if (val.startsWith('facet:')) {
                            updateFilters({ facet: val.slice(6), group: '' })
                          } else {
                            updateFilters({ group: val.slice(6), facet: '' })
                          }
                        }}
                      >
                        <option value="">全部分类</option>
                        {facetChoices.map(([key, label]) => (
                          <option key={key} value={'facet:' + key}>
                            {label}
                          </option>
                        ))}
                        {groups
                          .filter((g) => g.grp && (!(data.tag || data.lens) || g.grp!=='大趋势'))
                          .map((g) => (
                            <option key={g.grp} value={'group:' + g.grp}>
                              {g.grp} · {formatNum(g.n)}
                            </option>
                          ))}
                        {effectiveGroup && !groups.some((g) => g.grp === effectiveGroup) && (
                          <option value={'group:' + effectiveGroup}>{effectiveGroup}</option>
                        )}
                      </select>
                    )
                  )}

                  {(
                    <input
                      type="date"
                      aria-label="按日期筛选"
                      data-mm-label="按日期筛选"
                      value={/^\d{4}-\d\d-\d\d$/.test(effectiveDay) ? effectiveDay : ''}
                      onChange={(e) => updateFilters({ day: e.target.value })}
                    />
                  )}

                  {hasFilters && (
                    <a className="library-reset" href={resetHref} data-mm-label="重置筛选">
                      重置
                    </a>
                  )}

                  {pages>1 && <button type="button" className="library-mode" aria-pressed={continuous}
                    data-mm-label={continuous?'按页浏览':'连续加载'} onClick={()=>{
                      nav.selection?.set('library:continuous',continuous?'no':'yes')
                      setContinuous(!continuous)
                    }}>{continuous?'按页浏览':'连续加载'}</button>}
                  <span className="ledger-count">
                    {isBooksDir && books ? formatNum(books.length) + ' 本 · ' : hasFilters ? '找到 ' : ''}
                    {formatNum(count)} 条
                  </span>

                  {current && (
                    <button
                      type="button"
                      className="ledger-toggle"
                      data-mm-label={showPanel ? '隐藏摘要' : '显示摘要'}
                      aria-label={showPanel ? '隐藏摘要' : '显示摘要'}
                      title={showPanel ? '隐藏摘要' : '显示摘要'}
                      aria-pressed={showPanel || dialogOpen}
                      onClick={() => (narrow ? setDialogOpen(true) : setCollapsed((v) => !v))}
                    >
                      <PanelRight size={16} aria-hidden="true" />
                    </button>
                  )}
                </div>

                {(HINTS[kind] || activeDirection?.[2]) && (
                  <p className="library-hint">
                    {kind === 'future' && activeDirection ? activeDirection[2] : HINTS[kind]}
                  </p>
                )}

                {(data.latestDay || data.undated || data.through) ? <div className="library-context">
                  {data.through && <span>资料覆盖至 <time>{data.through}</time></span>}
                  {data.latestDay && <span>{kind==='opportunity'?'最新档案':'本栏最新资料日期'} <time>{data.latestDay}</time></span>}
                  {!!data.undated && <span>全栏 {formatNum(data.undated)} 条未标日期</span>}
                  {data.latestDay && !hasFilters && <a href={buildUrl({day:data.latestDay})} data-mm-label="只看最新资料日期">只看这一天</a>}
                </div> : null}
                {data.activeIds && !hasFilters && page===1 && <details className="library-paths">
                  <summary data-mm-label="按问题浏览方向">按问题浏览方向</summary>
                  <ReadingPaths ids={data.activeIds}/>
                </details>}
                {effectiveQ && kind!=='note' && <div className="library-cross">
                  {kind==='all' ? <>
                    <a href={href('/library/archive',{q:effectiveQ})} data-mm-label="改查历史资料">历史资料</a>
                    <a href={href('/research',{q:effectiveQ})} data-mm-label="追踪问题">追踪问题</a>
                    <a href={href('/research',{view:'changes',q:effectiveQ})} data-mm-label="判断变化">判断变化</a>
                  </> : <a href={href('/library/all',{q:effectiveQ})} data-mm-label="跨栏目查找">跨栏目查找</a>}
                  {kind!=='topic' && <a href={href('/library/topic',{q:effectiveQ})} data-mm-label="找选题">找选题</a>}
                </div>}
                {effectiveGroup && effectiveDay && <div className="library-cross">
                  <a href={buildUrl({day:''})} data-mm-label="查看这个栏目的其他日期">查看这个栏目的其他日期</a>
                </div>}
                {!!data.suggestions?.length && (
                  <nav
                    className="library-advice"
                    aria-label={kind === 'opportunity' ? '按核读建议筛选' : '按专题特征筛选'}
                  >
                    <span>{kind === 'opportunity' ? '核读建议' : '快速筛选'}</span>
                    {data.suggestions.map((s) => (
                      <a
                        key={s.key}
                        href={buildUrl({ facet: effectiveFacet === s.key ? '' : s.key, page: '' })}
                        aria-current={effectiveFacet === s.key ? 'true' : undefined}
                        data-mm-label={s.label}
                      >
                        {s.label} <b>{formatNum(s.n)}</b>
                      </a>
                    ))}
                  </nav>
                )}

                {isBooksDir && books ? (
                  books.length > 0 ? (
                    <nav className="note-books" aria-label="书籍目录">
                      {books.map((book) => (
                        <a
                          key={book.title}
                          href={buildUrl({view:'', book: book.title, chapter:''})}
                          data-mm-label={book.title}
                        >
                          <strong title={book.title}>{book.title}</strong>
                          <span title={book.author}>{book.author || '未知作者'}</span>
                          <small>
                            {formatNum(book.n)} 条笔记 · {book.latest || '未标日期'}
                          </small>
                        </a>
                      ))}
                    </nav>
                  ) : (
                    <div className="library-empty subtle" role="status">
                      <p>{hasFilters ? '没有符合条件的书籍。' : '还没有可按书浏览的笔记。'}</p>
                      {hasFilters && (
                        <a href={href(base, { view: 'books' })} data-mm-label="清除筛选">
                          清除筛选
                        </a>
                      )}
                    </div>
                  )
                ) : rows.length === 0 ? (
                  <div className="library-empty subtle" role="status">
                    <p>
                      {kind === 'note'
                        ? hasFilters
                          ? '没有符合条件的读书笔记。'
                          : '还没有读书笔记。'
                        : kind === 'future' && !effectiveQ && !effectiveGroup && !effectiveDay
                          ? effectiveTab === 'selected'
                            ? '目前没有已选定的方向。候选仍会继续跟踪。'
                            : effectiveTab === 'archived'
                              ? '目前没有归档记录。'
                              : '当前范围内没有方向。'
                          : kind === 'pitches' && !hasFilters
                            ? '当前「' + activePitchLabel + '」阶段暂无选题。'
                            : hasFilters
                              ? '没有符合当前条件的' + kindTitle(kind) + '。'
                              : '当前栏目暂无收录内容。'}
                    </p>
                    {hasFilters && (
                      <a href={resetHref} data-mm-label="清除筛选">
                        清除筛选
                      </a>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="ledger-list">
                      <div className="ledger-head">
                        <h1>{kindTitle(kind)}</h1>
                        <span>{STATUS_HEADINGS[kind] || '分类'}</span>
                        <span>{kind === 'future' ? '编号' : '日期'}</span>
                      </div>

                      {rows.map((item, index) => {
                        const titleText = itemTitle(item)
                        const subText = itemSubtitle(item)
                        const badge = statusBadge(kind, item)
                        const dateText = formatDateCell(kind, item)
                        const active = showPanel && current?.id === item.id
                        const targetUrl = route(item.id)

                        return (
                          <div key={item.id} className="ledger-row" data-selected={active}>
                            <button
                              type="button"
                              className="ledger-select"
                              aria-pressed={showPanel ? active : undefined}
                              data-mm-label={titleText}
                              onKeyDown={(e) => handleRowKeyDown(e, index)}
                              onClick={() => {
                                selectRow(item)
                                if (!showPanel) nav.push(targetUrl)
                              }}
                              onDoubleClick={() => {
                                if (showPanel) nav.push(targetUrl)
                              }}
                            >
                              <span className="ledger-label">
                                <strong>{titleText}</strong>
                                {subText && subText !== titleText && (
                                  <span>{truncate(subText)}</span>
                                )}
                              </span>
                              <span
                                className="ledger-status"
                                data-advice={kind === 'opportunity' ? badge : undefined}
                                title={[badge, badge !== item.grp ? item.grp : '']
                                  .filter(Boolean)
                                  .join(' · ')}
                              >
                                {badge || '—'}
                              </span>
                              <time title={item.day || item.code}>{dateText}</time>
                            </button>
                            <Save item={toSaveItem(item)} />
                            <a
                              className="ledger-open"
                              href={targetUrl}
                              data-mm-label={'打开记录 ' + titleText}
                              aria-label={'打开记录 ' + titleText}
                              title="打开完整记录"
                              onClick={() => selectRow(item)}
                            >
                              <ChevronRight size={15} aria-hidden="true" />
                            </a>
                          </div>
                        )
                      })}
                    </div>

                    {continuous ? end : <PaginationBar page={page} pages={pages} count={count} buildUrl={buildUrl} />}
                  </>
                )}
              </div>

              {current && showPanel && (
                <div className="record-preview" key={current.id}>
                  <InspectorPane item={current} routeKind={kind} rows={rows} />
                </div>
              )}

              {current && !showPanel && dialogOpen && (
                <CompactDialog onClose={() => setDialogOpen(false)}>
                  <InspectorPane item={current} routeKind={kind} rows={rows} />
                </CompactDialog>
              )}
            </div>}
          </>
        )}
      </div>
    </Section>
  )
}
