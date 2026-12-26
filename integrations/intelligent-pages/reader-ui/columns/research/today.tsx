import { useMemo, type ReactNode } from 'react'
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
} from 'lucide-react'
import { readQuery, warmQueries } from '../../ui/runtime/client-query'
import { useReaderNavigation } from '../../ui/runtime/client-router'
import { useReaderHost } from '../../host'
import { Section } from '../../ui/components/Section'
import { bulletin, dailyEntries, libraryDays } from '../../ui/client/research'
import { recent } from '../../ui/client/data'
import type { Attributes } from '../../ui/client/types'
import { DailyChoices, DayFindings, TodaySelection } from './daily'
import { DecisionControls } from './decision-controls'
import { Save } from '../../ui/components/DeskTools'
import './today.css'

type VerifiedSource = {
  href?: string
  index: number
  title: string
  status: 'verified' | 'mismatch' | 'missing' | 'unverifiable' | 'rejected' | 'restricted'
  reason: string
  expectedHash: string
  actualHash: string
  verifiedPath: string
  root: string
  quote: string
  lineStart: number
  lineEnd: number
  quoteMatched: boolean | null
  excerpt: string
  url: string
}

type JudgmentCheck = {
  status: 'verified' | 'mismatch' | 'missing' | 'unverifiable' | 'invalid' | 'restricted' | 'unlinked'
  id: string
  version: number | null
  expectedSha: string
  actualSha: string
  reason: string
  headline: string
  lifecycle: string
  outcome: string
  savedDay: string
}

type StoryFigure =
  | { kind: 'bars'; label: string; mark?: string; note?: string; items: [string, number][] }
  | { kind: 'split'; label: string; mark?: string; note?: string; items: [string, string, string][] }
  | { kind: 'handoff'; label: string; mark?: string; note?: string; items: string[][] }

type TodayStory = {
  blocked?: boolean
  fingerprint: string
  question: {id:string; title:string; status:string} | null
  id: string
  title: string
  short: string
  type: string
  lens: string
  lead: string
  finding: string
  action: string
  why: string
  counter: string
  next: string
  method: string
  figure: StoryFigure | null
  tests: [string, string][]
  materials: { id: string; title: string; kind: string }[]
  sources: VerifiedSource[]
  sourceStats: {
    total: number
    verified: number
    mismatch: number
    missing: number
    unverifiable: number
    restricted: number
    uniqueMaterials: number
  }
  judgment: JudgmentCheck
  verificationState: 'verified' | 'partial' | 'mismatch' | 'unverified'
}

type TodayDaysResult = {
  ok: boolean
  days: string[]
  available: boolean
  missingNotice: string
}

type TodayEditionResult = {
  ok: boolean
  status: string
  day: string
  stories: TodayStory[]
  hiddenCount: number
  hasMismatch: boolean
  hasUnverified: boolean
  notice: string
}

type TodayOverviewResult = {
  ok: boolean
  day: string
  missing: string[]
  board: {
    available: boolean
    complete?: boolean
    isCarryOnly?: boolean
    insightsCount?: number
    questionsCount?: number
    questions?: { id:string; title:string; summary:string }[]
    insights?: { id: string; title: string; lens: string; summary: string }[]
    notice: string
  }
  judgments: {
    available: boolean
    total: number
    dayUpdates: { id: string; version: number | null; title: string; stage: string; outcome: string; day: string }[]
    notice: string
  }
  questions: {
    available: boolean
    activeCount: number
    scannedCount?: number
    dayActive: {
      id: string
      title: string
      status: string
      day: string
      since: string
      remaining: string
      facetTotal: number
      facetUnresolved: number
    }[]
    notice: string
  }
  pipeline: {
    available: boolean
    startedAt: string
    stages: { key: string; label: string; status: string; at: string }[]
    notice: string
  }
  delivery: {
    available: boolean
    updatedAt: string
    verifiedCount: number
    totalCount: number
    notice: string
  }
}

type BulletinRow = {
  key: string
  grp: string
  id?: string
  state: string
  day?: string
  summary?: string
  lead?: string
  time?: string
  snapshot?: string
}

type EntryRow = {
  id: string
  day?: string
  title?: string
  section?: string
  report?: string
  claims?: { id: string; version: number }[]
  questions?: unknown[]
}

type ThreadRow = {
  id: string
  title?: string
  grp?: string
  day?: string
  summary?: string
  lead?: string
  excerpt?: string
}

const DAILY_REPORT_KEYS = ['brief', 'tech', 'needs', 'product']

const DELIVERY_LABELS: Record<string, string> = {
  has_results: '已核对',
  partial: '部分覆盖',
  confirmed_empty: '确认空',
  awaiting_index: '待入阅读站',
  archive: '档案 · 待核版',
  unavailable: '尚无已核版',
}

const STATUS_LABELS: Record<string, string> = {
  open: '待核',
  partial: '部分回答',
  answered: '已回答',
  active: '进行中',
  completed: '已完成',
  done: '已完成',
  ok: '已完成',
  pending: '待执行',
  failed: '异常',
  skipped: '已跳过',
  published: '已发布',
  proposed: '草案',
  maintained: '维持',
  strengthened: '支持增强',
  weakened: '支持减弱',
  narrowed: '收窄',
  reversed: '反转',
  positive: '正向证实',
  negative: '负结果',
  mixed: '混合结果',
}

const SOURCE_STATUS_META: Record<VerifiedSource['status'], { label: string; tone: string }> = {
  verified: { label: '摘要已核验', tone: 'tdy-badge-verified' },
  mismatch: { label: '摘要不一致', tone: 'tdy-badge-mismatch' },
  missing: { label: '原件未收录', tone: 'tdy-badge-partial' },
  unverifiable: { label: '暂不能核验', tone: 'tdy-badge-partial' },
  rejected: { label: '路径已拒绝', tone: 'tdy-badge-mismatch' },
  restricted: { label: '私密已隐藏', tone: 'tdy-badge-muted' },
}

const JUDGMENT_STATUS_META: Record<JudgmentCheck['status'], { label: string; tone: string }> = {
  verified: { label: '版本已核验', tone: 'tdy-badge-verified' },
  mismatch: { label: '版本摘要变化', tone: 'tdy-badge-mismatch' },
  missing: { label: '版本未收录', tone: 'tdy-badge-partial' },
  unverifiable: { label: '缺少摘要比对', tone: 'tdy-badge-partial' },
  invalid: { label: '引用格式无效', tone: 'tdy-badge-mismatch' },
  restricted: { label: '私密已隐藏', tone: 'tdy-badge-muted' },
  unlinked: { label: '未附判断引用', tone: 'tdy-badge-muted' },
}

const STORY_VERIFY_META: Record<TodayStory['verificationState'], { label: string; tone: string }> = {
  verified: { label: '原件已核', tone: 'tdy-badge-verified' },
  partial: { label: '部分待核', tone: 'tdy-badge-partial' },
  mismatch: { label: '摘要有变', tone: 'tdy-badge-mismatch' },
  unverified: { label: '仅作提示', tone: 'tdy-badge-muted' },
}

function isIsoDay(value: string | null | undefined): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false
  const ms = Date.parse(value)
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value
}

function todayDateKey(): string {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
}

function formatClock(stamp?: string): string {
  if (!stamp) return ''
  const ms = Date.parse(stamp)
  if (!Number.isFinite(ms)) return ''
  return new Date(ms + 8 * 3600_000).toISOString().slice(11, 16)
}

function statusLabel(code?: string): string {
  if (!code) return '待确认'
  return Object.hasOwn(STATUS_LABELS, code) ? STATUS_LABELS[code] : code
}

function shortSha(digest?: string): string {
  return digest ? digest.slice(0, 12) : '—'
}

function readHref(id: string): string {
  return '/read/' + encodeURIComponent(id)
}

function todayHref(day?: string, story?: string, evidence?: boolean, hash?: string): string {
  const qs = new URLSearchParams()
  if (day) qs.set('day', day)
  if (story) qs.set('story', story)
  if (evidence) qs.set('evidence', '1')
  const query = qs.toString()
  return '/today' + (query ? '?' + query : '') + (hash ? '#' + hash : '')
}

function methodsHref(day: string): string {
  return '/research?view=methods&day=' + encodeURIComponent(day)
}

function boardHref(day: string): string {
  return '/research?view=board&day=' + encodeURIComponent(day)
}

function entryHref(id: string): string {
  return '/research/' + encodeURIComponent(id)
}

function SectionHeading({
  title,
  link,
  action,
  small = false,
}: {
  title: ReactNode
  link?: string
  action?: string
  small?: boolean
}) {
  const Heading = small ? 'h3' : 'h2'
  return (
    <div className="r-heading">
      <Heading>{title}</Heading>
      {link && (
        <a data-mm-label={action || '查看全部'} href={link}>
          {action || '查看全部'} <ArrowUpRight size={15} />
        </a>
      )}
    </div>
  )
}

function Fold({
  title,
  children,
  count,
  open = false,
}: {
  title: ReactNode
  children: ReactNode
  count?: string | number
  open?: boolean
}) {
  return (
    <details className="r-fold" open={open || undefined}>
      <summary data-mm-label={typeof title === 'string' ? title : '展开详情'}>
        {title}
        {count !== undefined && <small>{count}</small>}
        <ChevronDown size={16} />
      </summary>
      <div>{children}</div>
    </details>
  )
}

function StoryChart({ data, sourceHref }: { data: StoryFigure; sourceHref: string }) {
  const maxBar =
    data.kind === 'bars' ? Math.max(1, ...data.items.map(([, val]) => Number(val) || 0)) : 1
  return (
    <figure className={'r-chart r-' + data.kind}>
      <div className="r-chart-head">
        <b>{data.label}</b>
        {data.mark && (
          <strong>
            <ArrowDownRight size={18} />
            {data.mark}
          </strong>
        )}
      </div>
      {data.kind === 'bars' &&
        data.items.map(([name, value]) => (
          <div className="r-bar" key={name}>
            <span>{name}</span>
            <div aria-hidden="true">
              <i style={{ width: (100 * value) / maxBar + '%' }} />
            </div>
            <b>{Number(value).toFixed(1)}</b>
          </div>
        ))}
      {data.kind === 'split' && (
        <div className="r-pair">
          {data.items.map(([context, num, meaning]) => (
            <div key={context}>
              <span>{context}</span>
              <b>{num}</b>
              <span>{meaning}</span>
            </div>
          ))}
        </div>
      )}
      {data.kind === 'handoff' &&
        data.items.map(([name, ...steps]) => (
          <div className="r-flow" key={name}>
            <b>{name}</b>
            {steps.map((step, i) => (
              <span key={step + i}>
                {i > 0 && <ArrowRight size={14} />}
                {step}
              </span>
            ))}
          </div>
        ))}
      <figcaption>
        {data.note}{' '}
        <a data-mm-label="查看依据" href={sourceHref}>
          核对依据 ↗
        </a>
      </figcaption>
    </figure>
  )
}

function EvidenceDetail({
  story,
  day,
}: {
  story: TodayStory
  day: string
}) {
  const jMeta = JUDGMENT_STATUS_META[story.judgment.status]
  return (
    <div>
      <div className="tdy-judgment-card">
        <div className="tdy-judgment-head">
          <strong>判断版本校验</strong>
          <span className={'tdy-badge ' + jMeta.tone}>{jMeta.label}</span>
        </div>
        {story.judgment.id ? (
          <>
            <div className="tdy-judgment-title">
              {story.judgment.headline || story.judgment.id}
            </div>
            <div className="tdy-entry-meta">
              <span className="tdy-mono">
                {story.judgment.id} · v{story.judgment.version ?? '?'}
              </span>
              {story.judgment.lifecycle && <span>{statusLabel(story.judgment.lifecycle)}</span>}
              {story.judgment.outcome && <span>{statusLabel(story.judgment.outcome)}</span>}
              {story.judgment.savedDay && <span>记录于 {story.judgment.savedDay}</span>}
            </div>
            <div className="tdy-mono" style={{ marginTop: 4 }}>
              登记摘要：{shortSha(story.judgment.expectedSha)} · 实测摘要：{shortSha(story.judgment.actualSha)}
            </div>
          </>
        ) : null}
        <p className="r-quiet" style={{ margin: '6px 0 0' }}>
          {story.judgment.reason}
          {' · '}
          <a data-mm-label="查看判断" href={story.judgment.status === 'verified' ? entryHref('judgment-' + story.judgment.id) + '?v=' + story.judgment.version : boardHref(day)}>
            {story.judgment.status === 'verified' ? '查看引用版本' : '前往研究板'} ↗
          </a>
        </p>
      </div>

      <div className="tdy-evidence-list">
        {story.sources.map(src => {
          const meta = SOURCE_STATUS_META[src.status]
          return (
            <div className="tdy-evidence-item" key={`${src.index}-${src.expectedHash || src.verifiedPath}`}>
              <div className="tdy-evidence-head">
                <strong>
                  {src.title}
                  {src.lineStart > 0 && ` · 第 ${src.lineStart}${src.lineEnd > src.lineStart ? `–${src.lineEnd}` : ''} 行`}
                </strong>
                <span className={'tdy-badge ' + meta.tone}>{meta.label}</span>
              </div>
              <div className="tdy-entry-meta">
                {src.verifiedPath && <span className="tdy-mono">{src.verifiedPath}</span>}
                {src.expectedHash && <span className="tdy-mono">登记：{shortSha(src.expectedHash)}</span>}
                {src.actualHash && <span className="tdy-mono">实测：{shortSha(src.actualHash)}</span>}
                {src.quoteMatched === true && <span className="tdy-badge tdy-badge-verified">摘录已定位</span>}
                {src.quoteMatched === false && <span className="tdy-badge tdy-badge-partial">摘录未精确匹配</span>}
              </div>
              <p className="r-quiet" style={{ margin: '6px 0 0' }}>
                {src.reason}
              </p>
              {src.quote && <blockquote className="tdy-evidence-quote">{src.quote}</blockquote>}
              {src.status === 'verified' && src.excerpt && (
                <div className="tdy-evidence-excerpt">原件片段：{src.excerpt}</div>
              )}
              {src.href && <a href={src.href}>定位已核引文 ↗</a>}
              {src.url && (
                <a
                  data-mm-label="外部出处"
                  className="r-inline"
                  href={src.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  查外部出处 ↗
                </a>
              )}
            </div>
          )
        })}
        {!story.sources.length && (
          <p className="r-quiet">本篇选读未附来源条目，暂无可回查的原件摘要。</p>
        )}
      </div>
    </div>
  )
}

export default function TodayColumn({ url }: { url: URL }) {
  const nav = useReaderNavigation()
  const { sourceSelector } = useReaderHost()
  const currentToday = todayDateKey()

  // Warm available day lists together in one RPC batch.
  warmQueries([
    ['research.libraryDays', []],
    ['columnResearch.today.days', []],
  ])

  const hostDays = libraryDays()
  const editionDaysRes = readQuery<TodayDaysResult>('columnResearch.today.days', [])
  const editionDaySet = useMemo(() => new Set(editionDaysRes?.days || []), [editionDaysRes])

  const allDays = useMemo(() => {
    const merged = [...(hostDays || []), ...(editionDaysRes?.days || [])].filter(
      d => isIsoDay(d) && d <= currentToday,
    )
    return [...new Set(merged)].sort().reverse()
  }, [hostDays, editionDaysRes, currentToday])

  const paramDay = url.searchParams.get('day')
  const paramStory = url.searchParams.get('story') || ''
  const paramEvidence = url.searchParams.get('evidence') === '1'
  const requestedDayValid = isIsoDay(paramDay) && paramDay <= currentToday
  const day = requestedDayValid ? paramDay : allDays[0] || currentToday

  // Warm all queries for the active day in one parallel batch.
  warmQueries([
    ['research.bulletin', [day]],
    ['research.dailyEntries', [day]],
    ['data.recent', ['thread', 4, day]],
    ['columnResearch.today.edition', [day]],
    ['columnResearch.today.overview', [day]],
    ['columnResearch.selection', [day]],
    ['columnResearch.highlights', [day]],
    ...(!paramDay || day === currentToday ? [['columnResearch.suggestions', []] as [string, unknown[]]] : []),
  ])

  const issues = (bulletin(day) || []) as BulletinRow[]
  const entries = (dailyEntries(day) || []) as EntryRow[]
  const threads = (recent('thread', 4, day) || []) as ThreadRow[]
  const edition = readQuery<TodayEditionResult>('columnResearch.today.edition', [day])
  const overview = readQuery<TodayOverviewResult>('columnResearch.today.overview', [day])

  const evidenceStories = edition?.stories || []
  const stories = evidenceStories.filter(row => !row.blocked && row.verificationState !== 'mismatch' &&
    row.judgment.status !== 'restricted' && !row.sourceStats.restricted)
  const selectedStory = stories.find(s => s.id === paramStory) || stories[0] || null
  const activeEvidenceStory = evidenceStories.find(s => s.id === paramStory) || selectedStory || evidenceStories[0]
  const findings = readQuery<Attributes[]>('columnResearch.highlights', [day])
    .filter(row => row.date === day && row.evidenceSummary.total > 0 && !row.evidenceSummary.hasWarning &&
      row.evidenceSummary.total === row.evidenceSummary.verified).slice(0,4)
  const spotlight = selectedStory ? null : findings.find(row => row.topic_id === paramStory) || findings[0]

  const dailyReports = useMemo(
    () =>
      DAILY_REPORT_KEYS.map(key => {
        const found = issues.find(r => r.key === key)
        if (found) return found
        const fallbackTitle: Record<string, string> = {
          brief: '情报日报',
          tech: '技术日报',
          needs: '需求痛点日报',
          product: '产品日报',
        }
        return {
          key,
          grp: fallbackTitle[key],
          state: 'unavailable',
          day,
          summary: '',
          lead: '',
          time: '',
        } as BulletinRow
      }),
    [issues, day],
  )

  const verifiedIssues = issues.filter(r => r.id && ['has_results', 'partial'].includes(r.state))
  const fallbackFeature = verifiedIssues.find(r => r.key === 'brief') || verifiedIssues[0] || null
  const threadIssue = issues.find(r => r.key === 'threads') || null

  const prevDay = allDays.find(d => d < day) || ''
  const nextDay = [...allDays].reverse().find(d => d > day) || ''
  const prevEditionDay = (editionDaysRes?.days || []).find(d => d < day) || ''
  const dow = '日一二三四五六'[new Date(day + 'T00:00:00Z').getUTCDay()]

  const backFallback = '/runs?day=' + encodeURIComponent(day)
  const backText = nav.returnLabel || '返回'

  return (
    <Section kind="research" compact>
      <div className="researchDesk" data-testid="today-column">
        {/* Top navigation + host sourceSelector */}
        <div className="tdy-topbar localNav" aria-label="今日导航">
          <div className="tdy-topbar-left">
            {nav.hasOrigin && <button
              type="button"
              className="tdy-backbtn"
              data-reader-back
              data-mm-label={backText}
              onClick={() => nav.goBack(backFallback)}
            >
              ← {backText}
            </button>}
            <nav className="tdy-navlinks" aria-label="栏目切换">
              <a className="tdy-navlink" href={todayHref(day)} aria-current="page">
                今日总览
              </a>
              <a className="tdy-navlink" href={boardHref(day)}>
                研究板 <ArrowUpRight size={13} />
              </a>
              <a className="tdy-navlink" href={methodsHref(day)}>
                核对交付 <ArrowUpRight size={13} />
              </a>
              <a className="tdy-navlink" href={'/library/report?day=' + encodeURIComponent(day)}>
                全部报告
              </a>
              <a className="tdy-navlink" href={'/library/thread?day=' + encodeURIComponent(day)}>
                今日主线
              </a>
            </nav>
          </div>
          <div className="tdy-topbar-right">{sourceSelector}</div>
        </div>

        {/* Header + Date selection */}
        <header className="tdy-issue">
          <div className="tdy-issue-info">
            <div className="tdy-issue-line">
              <time dateTime={day}>
                {day.slice(0, 4)} 年 {+day.slice(5, 7)} 月 {+day.slice(8)} 日
              </time>
              <span>星期{dow}</span>
            </div>
            <div className="tdy-issue-note">
              {currentToday === day ? '今日研究台' : '往期回看'} · {editionDaySet.has(day) ? '已收录当日选读' : '以已核报告与底稿为主'}
            </div>
          </div>
          <nav className="tdy-date-controls" aria-label="阅读日期">
            {prevDay && (
              <a data-mm-label="上一期" aria-label="上一期" href={todayHref(prevDay)}>
                <ChevronLeft size={18} />
              </a>
            )}
            {allDays.length > 0 && (
              <label className="tdy-issue-switch">
                <CalendarDays size={15} aria-hidden="true" />
                <select
                  aria-label="快速切换日期"
                  data-mm-label="往期日期"
                  className="tdy-date-select"
                  value=""
                  onChange={e => {
                    if (e.target.value) nav.push(todayHref(e.target.value))
                  }}
                >
                  <option value="" disabled hidden>切换日期</option>
                  {allDays.map(d => (
                    <option key={d} value={d}>
                      {d}{d === day ? ' · 当前' : ''}{editionDaySet.has(d) ? ' · 选读' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {nextDay && (
              <a data-mm-label="下一期" aria-label="下一期" href={todayHref(nextDay)}>
                <ChevronRight size={18} />
              </a>
            )}
            {allDays[0] && day !== allDays[0] && (
              <a data-mm-label="回最新" href="/today">
                回最新
              </a>
            )}
          </nav>
        </header>

        {/* Warnings for fallback day / missing story / verification mismatch */}
        {paramDay && !requestedDayValid && (
          <p className="r-warning">请求日期不可用，已自动回到最近一期（{day}）。</p>
        )}
        {!paramDay && day < currentToday && (
          <p className="r-warning">今天（{currentToday}）尚无已收录资料，当前展示最近一期 {day}。</p>
        )}
        {paramStory && (selectedStory?.id || spotlight?.topic_id) !== paramStory && (
          <p className="r-warning">指定的选读条目不存在或未通过展示校验，已回到本期选读。</p>
        )}
        {edition?.hasMismatch && (
          <p className="r-warning">
            部分选读的原件或判断版本已变化，暂停展示正文。可在下方“证据回查”核实。
          </p>
        )}
        {!edition?.hasMismatch && evidenceStories.some(row => row.blocked) &&
          <p className="r-warning">部分选读缺少可核对的原件、引文或版本，暂停展示正文。<a href="#sources">查看核验情况 ↗</a></p>}
        {edition?.hiddenCount > 0 && (
          <p className="r-quiet">
            已按隐私保护策略隐藏 {edition.hiddenCount} 条包含个人或私密标记的选读条目。
          </p>
        )}

        {(!paramDay || day === currentToday) && <DailyChoices/>}

        {/* Section jump bar */}
        <nav className="edition-jumps" aria-label="本期导览">
          <a href="#edition-reading">
            当日选读 <span>{stories.length || findings.length}</span>
          </a>
          <a href="#today-threads">
            主线 <span>{threads.length}</span>
          </a>
          <a href="#today-findings">新发现</a>
          <a href="#today-reports">
            四份日报 <span>{dailyReports.filter(r => ['has_results', 'partial'].includes(r.state)).length}/4</span>
          </a>
          <a href="#today-entries">
            当日情报 <span>{entries.length}</span>
          </a>
          <a href={'/research?view=changes&updated=' + day + '&scope=material'}>当日判断更新 ↗</a>
          <a href={'/runs?day=' + day}>运行日历 ↗</a>
          <a href="#today-overview">研究概况</a>
          <a href="#sources">证据回查</a>
          <a href={boardHref(day)}>
            多学科研究板 <ArrowUpRight size={13} />
          </a>
          <a href={methodsHref(day)}>
            核对交付 <ArrowUpRight size={13} />
          </a>
        </nav>

        {/* Compact story switcher for small viewports */}
        {stories.length > 1 && selectedStory && (
          <details className="r-switch">
            <summary data-mm-label="切换选读">
              本期 {stories.length} 篇 · 第 {stories.indexOf(selectedStory) + 1} 篇
              <span>切换选读 ↓</span>
            </summary>
            {stories.map((s, idx) => (
              <a
                key={s.id}
                aria-current={s.id === selectedStory.id ? 'page' : undefined}
                href={todayHref(day, s.id)}
              >
                {idx + 1}　{s.short || s.title}
              </a>
            ))}
          </details>
        )}

        {/* 1. 当日选读 + 主线侧栏 */}
        <div
          id="edition-reading"
          className={'r-cover' + (!selectedStory && !spotlight && !fallbackFeature ? ' no-edition' : '')}
        >
          <article className="r-feature">
            {selectedStory ? (
              <>
                <div className="r-kicker">
                  {selectedStory.type}
                  {selectedStory.lens && <span>{selectedStory.lens}</span>}
                </div>
                <h1>{selectedStory.title}</h1>
                <div className="tdy-story-meta">
                  <span className={'tdy-badge ' + STORY_VERIFY_META[selectedStory.verificationState].tone}>
                    {STORY_VERIFY_META[selectedStory.verificationState].label}
                  </span>
                  <span className={'tdy-badge ' + JUDGMENT_STATUS_META[selectedStory.judgment.status].tone}>
                    {JUDGMENT_STATUS_META[selectedStory.judgment.status].label}
                  </span>
                  <span className="tdy-badge tdy-badge-muted">
                    原件核验 {selectedStory.sourceStats.verified}/{selectedStory.sourceStats.total}
                  </span>
                </div>

                {selectedStory.lead && <p className="r-lead">{selectedStory.lead}</p>}

                {selectedStory.figure && (
                  <StoryChart
                    data={selectedStory.figure}
                    sourceHref={todayHref(day, selectedStory.id, true, 'sources')}
                  />
                )}

                {selectedStory.finding && <p className="r-observation">{selectedStory.finding}</p>}

                {selectedStory.action && (
                  <div className="r-action">
                    <b>拿去试一试</b>
                    <p>{selectedStory.action}</p>
                  </div>
                )}

                {(selectedStory.why ||
                  selectedStory.counter ||
                  selectedStory.tests.length > 0 ||
                  selectedStory.next) && (
                  <Fold title="推导、分歧与检验">
                    <div className="r-arguments">
                      {selectedStory.why && (
                        <div>
                          <b>学科线索{selectedStory.lens ? ` · ${selectedStory.lens}` : ''}</b>
                          <p>{selectedStory.why}</p>
                        </div>
                      )}
                      {selectedStory.counter && (
                        <div>
                          <b>另一种解释</b>
                          <p>{selectedStory.counter}</p>
                        </div>
                      )}
                      {selectedStory.tests.length > 0 && (
                        <div>
                          <b>检验预期</b>
                          <div className="r-twosides">
                            {selectedStory.tests.map(([label, desc]) => (
                              <div key={label}>
                                <strong>{label}</strong>
                                <p>{desc}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {selectedStory.next && (
                        <div>
                          <b>什么会改变看法</b>
                          <p>{selectedStory.next}</p>
                        </div>
                      )}
                    </div>
                  </Fold>
                )}

                {selectedStory.method && (
                  <Fold title="这次容易读错什么">
                    <p>{selectedStory.method}</p>
                    <a className="r-inline" href={methodsHref(day)}>
                      查看方法与交付复盘 →
                    </a>
                  </Fold>
                )}

                {selectedStory.materials.length > 0 && (
                  <div className="tdy-materials" aria-label="关联材料">
                    {selectedStory.materials.map(m => (
                      <span className="tdy-material-tag" key={m.id || m.title}>
                        {m.kind ? `${m.kind} · ` : ''}
                        {m.title}
                      </span>
                    ))}
                  </div>
                )}

                <div className="handLinks">
                  <a href={todayHref(day, selectedStory.id, true, 'sources')}>回查本篇证据</a>
                  <a href={'/research?view=map&day=' + day + '&story=' + encodeURIComponent(selectedStory.id)}>按问题浏览关联地图 ↗</a>
                  {selectedStory.question && <a href={entryHref(selectedStory.question.id)}>追踪问题 · {selectedStory.question.title} ↗</a>}
                  <a href={boardHref(day)}>看多学科研究板</a>
                  <a href={methodsHref(day)}>核对当日交付</a>
                  <Save full item={{id:'story-' + day + '-' + selectedStory.id, grp:'研究选读', title:selectedStory.title, day, url:todayHref(day,selectedStory.id)}}/>
                </div>
                <DecisionControls kind="interest" id={day + ':' + selectedStory.id} title={selectedStory.title}
                  version={selectedStory.fingerprint} href={todayHref(day,selectedStory.id)}/>
              </>
            ) : spotlight ? (
              <>
                <div className="r-kicker">新发现 · {spotlight.relLabel || '本期选读'}<span>{spotlight.domain}</span></div>
                <h1>{spotlight.title}</h1>
                <p className="r-lead">{spotlight.analysis.what}</p>
                <p className="r-observation">{spotlight.analysis.whats_new}</p>
                {spotlight.analysis.why_now && <p>{spotlight.analysis.why_now}</p>}
                {spotlight.analysis.challenges && <Fold title="挑战与反例"><p>{spotlight.analysis.challenges}</p></Fold>}
                {spotlight.analysis.next && <p>{spotlight.analysis.next}</p>}
                <div className="handLinks">
                  <a href={'/novelty?day=' + day + '&topic=' + encodeURIComponent(spotlight.topic_id)}>查看 {spotlight.evidenceSummary.verified} 处已核引文 ↗</a>
                  <a href={'/research?view=map&day=' + day + '&signal=' + encodeURIComponent(spotlight.topic_id)}>按问题浏览关联地图 ↗</a>
                </div>
                <DecisionControls kind="interest" id={day + ':' + spotlight.topic_id} title={spotlight.title}
                  href={'/novelty?day=' + day + '&topic=' + encodeURIComponent(spotlight.topic_id)}/>
                {findings.length > 1 && <nav className="rp-line" aria-label="切换当日新发现">
                  {findings.map((item,i) => <a href={todayHref(day,item.topic_id)} key={item.topic_id}
                    aria-current={item === spotlight ? 'page' : undefined}>{i+1}. {item.title}</a>)}
                </nav>}
              </>
            ) : fallbackFeature ? (
              <>
                <div className="r-kicker">
                  专题先读
                  <span>当日研究选读未收录 · 已展示已核报告</span>
                </div>
                <h1>{fallbackFeature.summary || fallbackFeature.grp}</h1>
                {fallbackFeature.lead && <p className="r-lead">{fallbackFeature.lead}</p>}
                {edition?.notice && <p className="r-quiet">{edition.notice}</p>}
                {fallbackFeature.id && (
                  <a className="r-inline" href={readHref(fallbackFeature.id)}>
                    阅读已核报告原文 →
                  </a>
                )}
                <div className="handLinks">
                  <a href={methodsHref(day)}>核对交付</a>
                  <a href={boardHref(day)}>查看研究板</a>
                  <a href={'/library/report?day=' + encodeURIComponent(day)}>查看同期全部报告</a>
                </div>
              </>
            ) : (
              <>
                <div className="r-kicker">
                  当日选读缺项
                  <span>{day}</span>
                </div>
                <h1>这一天暂无已核选读</h1>
                <p className="r-lead">
                  {edition?.notice || '当日尚未收录研究选读，也未检测到已核日报；可切换日期或核对交付状态。'}
                </p>
                <div className="handLinks">
                  {prevEditionDay && (
                    <a href={todayHref(prevEditionDay)}>查看上期选读（{prevEditionDay}）</a>
                  )}
                  <a href={methodsHref(day)}>核对交付状态</a>
                  <a href={boardHref(day)}>查看多学科研究板</a>
                  <a href={'/library/report?day=' + encodeURIComponent(day)}>查看同期报告档案</a>
                </div>
              </>
            )}
          </article>

          <aside className="r-rail">
            {stories.length > 0 && (
              <>
                <div className="r-heading">
                  <h2>本期选读</h2>
                  <span>共 {stories.length} 篇</span>
                </div>
                <nav aria-label="切换当日选读">
                  {stories.map((s, idx) => (
                    <a
                      key={s.id}
                      aria-current={selectedStory?.id === s.id ? 'page' : undefined}
                      href={todayHref(day, s.id)}
                      className="r-storylink"
                    >
                      <i>{String(idx + 1).padStart(2, '0')}</i>
                      <span>
                        <small>
                          {s.lens || s.type} · 核验 {s.sourceStats.verified}/{s.sourceStats.total}
                        </small>
                        <strong>{s.short || s.title}</strong>
                        <em>{STORY_VERIFY_META[s.verificationState].label}</em>
                      </span>
                    </a>
                  ))}
                </nav>
              </>
            )}

            {/* 2. 主线 */}
            <section id="today-threads" className="r-missions">
              <SectionHeading
                title="今日主线"
                link={'/library/thread?day=' + encodeURIComponent(day)}
                action="按日期查看"
                small
              />
              {threadIssue?.id && (
                <a className="row" href={readHref(threadIssue.id)}>
                  <small>
                    主线汇总 · {DELIVERY_LABELS[threadIssue.state] || threadIssue.state}
                    {threadIssue.time ? ' · ' + formatClock(threadIssue.time) : ''}
                  </small>
                  <h3>{threadIssue.summary || threadIssue.grp}</h3>
                </a>
              )}
              {threads.map(row => (
                <a className="row" key={row.id} href={readHref(row.id)}>
                  <small>
                    {row.grp || '主线'}
                    {row.day ? ' · ' + row.day : ''}
                  </small>
                  <h3>{row.title || row.id}</h3>
                  {(row.summary || row.lead || row.excerpt) && (
                    <p className="r-quiet">{row.summary || row.lead || row.excerpt}</p>
                  )}
                </a>
              ))}
              {!threads.length && !threadIssue?.id && (
                <p className="r-quiet">当日暂无已收录的主线条目。</p>
              )}
            </section>

            {prevEditionDay && (
              <a className="r-inline" href={todayHref(prevEditionDay)}>
                上期研究选读 · {prevEditionDay} →
              </a>
            )}
            <a className="r-inline" href={boardHref(day)}>
              当日多学科研究板 · {day} →
            </a>
          </aside>
        </div>

        <DayFindings day={day} except={spotlight?.topic_id}/>
        <TodaySelection day={day}/>

        {/* 3. 四份日报与当日底稿 */}
        <section id="today-reports" className="tdy-section r-issues">
          <SectionHeading
            title="四份日报"
            link={'/library/report?day=' + encodeURIComponent(day)}
            action="按日期查阅全部报告"
          />
          <div className="tdy-reports-grid r-issues-grid">
            {dailyReports.map(r => {
              const verified = ['has_results', 'partial'].includes(r.state)
              const tone = verified
                ? 'tdy-badge-verified'
                : r.state === 'confirmed_empty'
                  ? 'tdy-badge-muted'
                  : 'tdy-badge-partial'
              const cardContent = (
                <>
                  <div className="tdy-report-head">
                    <span className="tdy-report-title">
                      <FileText size={16} />
                      {r.grp}
                    </span>
                    <span className={'tdy-badge ' + tone}>
                      {DELIVERY_LABELS[r.state] || r.state}
                    </span>
                  </div>
                  <div className="tdy-report-meta">
                    {r.time ? `核验时间 ${formatClock(r.time)}` : '暂无已核时间戳'}
                    {r.id ? ' · 点击阅读全文 ↗' : ' · 尚未入阅读站'}
                  </div>
                  {(r.summary || r.lead) ? (
                    <p className="tdy-report-summary">{r.summary || r.lead}</p>
                  ) : (
                    <p className="tdy-report-summary r-quiet">
                      {r.state === 'confirmed_empty'
                        ? '当日确认无新条目。'
                        : '该日报暂缺已核摘要，可前往核对交付查看缺口。'}
                    </p>
                  )}
                </>
              )
              return r.id ? (
                <a
                  key={r.key}
                  href={readHref(r.id)}
                  className={'tdy-report-card r-issue ' + r.state}
                >
                  {cardContent}
                </a>
              ) : (
                <div key={r.key} className={'tdy-report-card r-issue ' + r.state}>
                  {cardContent}
                </div>
              )
            })}
          </div>
          {issues.some(r => ['archive', 'unavailable', 'awaiting_index'].includes(r.state)) && (
            <p className="r-quiet">
              未核齐或未入站的版本仅保留档案状态。
              <a href={methodsHref(day)}> 核对交付时间与缺口 →</a>
            </p>
          )}
          {!issues.length && (
            <p className="r-quiet">
              本项目未提供 {day} 的日报交付回执。
              <a href={methodsHref(day)}> 前往核对交付 →</a>
            </p>
          )}
        </section>

        {/* 4. 当日情报 */}
        <section id="today-entries" className="tdy-section r-bottom">
          <SectionHeading
            title="当日情报"
            link={entries[0]?.report ? readHref(entries[0].report) : methodsHref(day)}
            action={entries[0]?.report ? '阅读情报日报原文' : '核对交付'}
          />
          {entries.length > 0 ? (
            <div>
              {entries.map(row => (
                <a className="row" key={row.id} href={entryHref(row.id)}>
                  <small>
                    {row.section || '情报条目'} · {row.id}
                    {row.claims && row.claims.length > 0 ? ` · 关联判断 ${row.claims.length}` : ''}
                    {row.questions && row.questions.length > 0 ? ` · 关联问题 ${row.questions.length}` : ''}
                  </small>
                  <h3>{row.title}</h3>
                </a>
              ))}
            </div>
          ) : (
            <p className="r-quiet">
              当日暂无已核对的情报条目（B-…）；若情报日报尚未完成核验，可先在
              <a href={methodsHref(day)}> 核对交付 </a>
              查看回执进度。
            </p>
          )}
        </section>

        {/* 5. 研究概况 */}
        <section id="today-overview" className="tdy-section">
          <SectionHeading title="研究概况" link={boardHref(day)} action="打开多学科研究板" />

          <div className="tdy-overview-stats">
            <div className="tdy-stat">
              <span className="tdy-stat-label">当日选读</span>
              <span className="tdy-stat-value">{stories.length} 篇</span>
            </div>
            <div className="tdy-stat">
              <span className="tdy-stat-label">公开判断库</span>
              <span className="tdy-stat-value">
                {overview?.judgments?.available ? `${overview.judgments.total} 条` : '未收录'}
              </span>
            </div>
            <div className="tdy-stat">
              <span className="tdy-stat-label">当日判断更新</span>
              <span className="tdy-stat-value">
                {overview?.judgments?.available ? `${overview.judgments.dayUpdates.length} 条` : '未收录'}
              </span>
            </div>
            <div className="tdy-stat">
              <span className="tdy-stat-label">在查问题（近期抽样）</span>
              <span className="tdy-stat-value">
                {overview?.questions?.available ? `${overview.questions.activeCount} 条` : '未收录'}
              </span>
            </div>
            <div className="tdy-stat">
              <span className="tdy-stat-label">交付核验</span>
              <span className="tdy-stat-value">
                {overview?.delivery?.available
                  ? `${overview.delivery.verifiedCount}/${overview.delivery.totalCount}`
                  : '未收录'}
              </span>
            </div>
          </div>

          <div className="tdy-grid-two r-missions">
            {/* 研究板 + 判断更新 */}
            <div className="tdy-card">
              <SectionHeading title="研究板与判断更新" link={boardHref(day)} action="看研究板" small />
              {overview?.board?.available ? (
                <>
                  <p className="r-quiet">
                    {overview.board.isCarryOnly ? '当日研究板为延续问题态' : '已收录当日多学科研究板'} ·
                    洞察 {overview.board.insightsCount || 0} 条 · 问题 {overview.board.questionsCount || 0} 条
                  </p>
                  {(overview.board.questions || []).map(q => (
                    <a className="row" key={q.id} href={entryHref(q.id)}>
                      <small>当日观察问题</small><h3>{q.title}</h3>
                      {q.summary && <p className="r-quiet">{q.summary}</p>}
                    </a>
                  ))}
                  {(overview.board.insights || []).map(ins => (
                    <a className="row" key={ins.id} href={entryHref(ins.id)}>
                      <small>{ins.lens || '多学科洞察'}</small>
                      <h3>{ins.title}</h3>
                      {ins.summary && <p className="r-quiet">{ins.summary}</p>}
                    </a>
                  ))}
                </>
              ) : (
                <p className="r-quiet">{overview?.board?.notice || '当日多学科研究板未收录。'}</p>
              )}

              {overview?.judgments?.dayUpdates?.length ? (
                <div style={{ marginTop: 12 }}>
                  <div className="r-kicker">当日判断更新</div>
                  {overview.judgments.dayUpdates.map(j => (
                    <a className="row" key={j.id} href={entryHref('judgment-' + j.id) + (j.version ? '?v=' + j.version : '')}>
                      <small>
                        {statusLabel(j.stage)} · {statusLabel(j.outcome)}
                        {j.version ? ` · v${j.version}` : ''}
                      </small>
                      <h3>{j.title || j.id}</h3>
                    </a>
                  ))}
                </div>
              ) : (
                <p className="r-quiet">{overview?.judgments?.notice}</p>
              )}
            </div>

            {/* 在查问题 + 流水线时间线 */}
            <div className="tdy-card">
              <SectionHeading title="在查问题与运行阶段" link={methodsHref(day)} action="核对交付" small />
              {overview?.questions?.dayActive?.length ? (
                <div>
                  {overview.questions.dayActive.map(q => (
                    <a className="row" key={q.id} href={entryHref(q.id)}>
                      <small>
                        {statusLabel(q.status)} · {q.day || q.since}
                        {q.facetTotal > 0 ? ` · 未解 ${q.facetUnresolved}/${q.facetTotal}` : ''}
                      </small>
                      <h3>{q.title}</h3>
                      {q.remaining && <p className="r-quiet">剩余：{q.remaining}</p>}
                    </a>
                  ))}
                </div>
              ) : (
                <p className="r-quiet">{overview?.questions?.notice || '暂无在查问题记录。'}</p>
              )}

              <div className="r-timeline" style={{ marginTop: 14 }}>
                <div className="r-kicker">
                  流水线阶段
                  {overview?.pipeline?.startedAt && <span>启动于 {formatClock(overview.pipeline.startedAt)}</span>}
                </div>
                {overview?.pipeline?.available ? (
                  <div className="tdy-stage-row">
                    {overview.pipeline.stages.map(st => (
                      <span className="tdy-stage-pill" key={st.key}>
                        <strong>{st.label}</strong>
                        <span>{statusLabel(st.status)}</span>
                        {st.at && <small>{formatClock(st.at)}</small>}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="r-quiet">{overview?.pipeline?.notice || '当日流水线阶段未收录。'}</p>
                )}
              </div>
            </div>
          </div>

          {overview?.missing?.length > 0 && (
            <div className="tdy-missing-box" role="status">
              <strong>当日研究资料缺项说明：</strong>
              <ul>
                {overview.missing.map(msg => (
                  <li key={msg}>{msg}</li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* 6. 证据回查 */}
        <section id="sources" className="tdy-section">
          <SectionHeading title="证据回查" link={methodsHref(day)} action="核对交付与底稿" />
          <p className="r-quiet">
            核对选读引用的原件和判断版本。资料有变化或暂时缺失时，会单独标明。
          </p>

          {evidenceStories.length > 0 && activeEvidenceStory ? (
            <>
              {evidenceStories.length > 1 && (
                <div className="r-options" role="group" aria-label="选择要回查证据的选读" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '10px 0 12px' }}>
                  {evidenceStories.map((s, idx) => {
                    const active = s.id === activeEvidenceStory.id
                    return (
                      <button
                        type="button"
                        key={s.id}
                        className="tdy-option-btn"
                        aria-pressed={active}
                        onClick={() => nav.push(todayHref(day, s.id, true, 'sources'))}
                      >
                        <span>
                          {idx + 1}. {s.short || s.title}
                        </span>
                        <span className={'tdy-badge ' + STORY_VERIFY_META[s.verificationState].tone}>
                          {s.sourceStats.verified}/{s.sourceStats.total}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}

              <Fold
                title={`核对原件与版本：${activeEvidenceStory.short || activeEvidenceStory.title}`}
                count={`${activeEvidenceStory.sourceStats.verified}/${activeEvidenceStory.sourceStats.total} 处已核 · ${activeEvidenceStory.sourceStats.uniqueMaterials} 份材料`}
                open={paramEvidence || activeEvidenceStory.verificationState !== 'verified'}
              >
                <EvidenceDetail story={activeEvidenceStory} day={day} />
              </Fold>
            </>
          ) : (
            <div className="tdy-card">
              <p className="r-quiet" style={{ margin: 0 }}>
                当日（{day}）未收录编辑选读，因此没有选读级别的原件摘要可回查。已核日报底稿与情报条目仍可从上方进入原文阅读，或前往
                <a href={methodsHref(day)}> 核对交付 </a>
                检查当日各份日报的交付回执。
              </p>
            </div>
          )}
        </section>
      </div>
    </Section>
  )
}
