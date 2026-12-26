// Adapted from IntelligentOS-APP agentos/ui/views/DeskView.tsx (MIT).
import { useState } from 'react'
import { ArrowUpRight, Search, X } from 'lucide-react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import { time } from './ResearchParts'
import { useBatches } from './More'
import { bulletin } from '../client/research'
import type { Attributes } from '../client/types'
import { ReaderUnavailableError, warmQueries } from '../runtime/client-query'
import { useReaderNavigation } from '../runtime/client-router'
import { localDay } from '../model/research/records-shared'
import { href, route } from '../../shared/catalog.js'
import './desk.css'

const claimUrl = (id: string, v: number) => href('/research/judgment-' + encodeURIComponent(id), { v })
const qUrl = (id: string) => '/research/' + encodeURIComponent(id)
function readable(value: string, n: number) {
  const text = value.trim().replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*{2}/g, '')
  return text.length > n ? text.slice(0, n) + '…' : text
}

// 搜索词与筛选仅随当前资料的阅读会话保留，返回详情来处时恢复。
export function useDeskFilter(name: string) {
  const { selection } = useReaderNavigation()
  const key = 'desk:' + name
  const [value, setValue] = useState(() => selection?.get(key) ?? '')
  return [value, (text: string) => {
    if (text) selection?.set(key, text)
    else selection?.delete(key)
    setValue(text)
  }] as const
}

export interface DeskActivity {
  id: string
  type: string
  status: string
  at: string
  occurred: string
  text: string
  detail: string
  claim?: { id: string; version: number; title: string }
  proposals?: string[]
  clues?: string[]
  questions?: string[]
  history?: { at: string; status: string }[]
}
export interface PersonalDesk {
  asOf: string
  agenda: number
  agendaItems?:
    | {
        why: 'interested' | 'challenge' | 'question' | 'proposition'
        since: string
        text: string
        claim?: DeskActivity['claim']
        question?: { id: string; title: string }
      }[]
    | null
  actionCount: number
  pending: number
  receiptCount: number
  actions?: { id: string; day: string; status: string; text: string }[]
  rows?: DeskActivity[]
  omitted?: number
}

const statuses = new Map([
  ['open', '待处理'],
  ['pending', '待处理'],
  ['queued', '排队中'],
  ['in_progress', '处理中'],
  ['resolved', '已处理'],
  ['applied', '已应用'],
  ['rejected', '未接受'],
  ['failed', '处理失败'],
  ['presented', '已呈现'],
  ['adopted', '已采纳'],
])
const types = new Map([
  ['question.ask', '提问'],
  ['viewpoint.add', '观点'],
  ['judgment.propose', '提出判断'],
  ['stance.set', '立场'],
  ['interest.set', '兴趣'],
  ['challenge', '质疑'],
  ['desk.set', '选题判断'],
  ['retract', '撤回'],
])

export function OpenActions({ local, empty }: { local: PersonalDesk; empty: boolean }) {
  const { batch, footer } = useBatches('desk-actions', local.asOf)
  const all = local.actions ?? []
  const actions = all.slice(0, batch * 24)
  const nav = useReaderNavigation()
  const dates = Array.from(new Set(actions.map((a) => a.day).filter(Boolean)))
  const reports = new Map<string, Attributes>()
  let failed = false
  try {
    warmQueries(dates.map((day) => ['research.bulletin', [day]]))
    for (const day of dates) {
      const report = bulletin(day).find(r => r.day === day && r.key === 'brief')
      if (report) reports.set(day, report)
    }
  } catch (error) {
    // 报告索引损坏时仍展示可读的行动。授权失效必须交还宿主处理。
    if (!(error instanceof Error) || error instanceof ReaderUnavailableError) throw error
    failed = true
  }
  return (
    <section id="actions" className="desk-actions" aria-label="我的未结行动">
      <div className="split">
        <p>来自情报日报个人区</p>
        <a data-mm-label="查看历期情报日报" href="/library/report?group=情报日报">
          历期情报日报 <ArrowUpRight size={14} />
        </a>
      </div>
      {failed && <p role="alert" className="r-warning">暂时无法核对日报原文。
        <button type="button" data-mm-label="重新核对日报" onClick={nav.refresh}>重新核对</button>
      </p>}
      {actions.map((action, index) => {
        const report = reports.get(action.day)
        const anchor = report?.actions?.includes(action.id) ? '#' + action.id : ''
        return (
          <article key={action.id + index}>
            <div className="desk-meta">
              <time>{action.day || '日期待核'}</time>
              <span>{statuses.get(action.status) || '状态待核'}</span>
            </div>
            <p>{action.text}</p>
            {report?.id ? (
              <a data-mm-label={'查看 ' + action.day + ' 情报日报'} href={route(report.id) + anchor}>
                {report.state === 'archive' ? '看存档 · 版本待核' : anchor ? '定位到原文' : '查当日原稿'}{' '}
                <ArrowUpRight size={14} />
              </a>
            ) : (
              <small>{!action.day ? '行动编号与日期无法对应' : failed ? '原稿待核对' : '暂未收录原稿'}</small>
            )}
          </article>
        )
      })}
      {footer(Math.ceil(all.length / 24))}
      {!actions.length && <p>当前没有未结行动。</p>}
      {empty && (
        <p className="desk-invite">
          在选题旁点书签就能收藏并记笔记。
          <a data-mm-label="查看推荐选题" href="/pitches">
            去选题 →
          </a>
        </p>
      )}
    </section>
  )
}

export function ResearchAgenda({ local }: { local: PersonalDesk }) {
  const names = {
    interested: '已关注的判断',
    challenge: '对判断的质疑',
    question: '待查问题',
    proposition: '待处理命题',
  }
  const { batch, footer } = useBatches('desk-agenda', local.asOf)
  const items = local.agendaItems ?? []
  return (
    <section className="desk-actions" aria-label="研究议程">
      {items.length < local.agenda && <p className="r-warning">部分议程明细与本机记录未能对应，暂不展示。</p>}
      {!local.agenda && <p>暂时没有研究议程。</p>}
      {items.slice(0, batch * 24).map(({ why, text, since, claim, question }, i) => (
        <article key={i}>
          <div className="desk-meta">
            <strong>{names[why]}</strong>
            {since && <time dateTime={since}>{localDay(since)} 起</time>}
          </div>
          <p>{text || claim?.title || question?.title || '这项议程还没有可核对的原文。'}</p>
          {claim && (
            <a data-mm-label={'查看判断第 ' + claim.version + ' 版'} href={claimUrl(claim.id, claim.version)}>
              {why === 'challenge' ? '查看质疑时的判断' : '查看当前判断'} · 第 {claim.version} 版{' '}
              <ArrowUpRight size={14} />
            </a>
          )}
          {!claim && !question && why !== 'proposition' && <small>关联记录缺失或版本无法核对。</small>}
          {question && (
            <a data-mm-label="打开问题记录" href={qUrl(question.id)}>
              打开问题记录 <ArrowUpRight size={14} />
            </a>
          )}
        </article>
      ))}
      {footer(Math.ceil(items.length / 24))}
    </section>
  )
}

function activityTitle(row: DeskActivity) {
  return (
    row.claim?.title || readable(row.text.split('\n')[0].replace(/^#+\s*/, ''), 120) || '这条记录没有正文。'
  )
}

function ActivityDetail({ row, related = false }: { row: DeskActivity; related?: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const showOriginal = !!row.text && row.text !== activityTitle(row)
  const label = related
    ? '关联提问 · ' + (statuses.get(row.status) || '状态待核')
    : row.proposals?.length
      ? '查看待确认命题 · ' + row.proposals.length
      : row.clues?.length
        ? '查看候选线索 · ' + row.clues.length
        : showOriginal
          ? '处理详情与原文'
          : '处理详情'
  return (
    <details
      className={related ? 'related-question' : undefined}
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary data-mm-label={label}>{label}</summary>
      {expanded && (
        <div className="activity-detail">
          {related && <strong>{activityTitle(row)}</strong>}
          {row.proposals?.length && (
            <div className="activity-proposals">
              <strong>待确认命题 · 仅供查看</strong>
              <ol>
                {row.proposals.map((text, i) => (
                  <li key={i}>{text}</li>
                ))}
              </ol>
            </div>
          )}
          {row.detail && <p>{row.detail}</p>}
          {!!row.history?.length && (
            <div>
              <strong>回执历史</strong>
              <ol>{row.history.map(({ at, status }, i) => (
                <li key={i}><time dateTime={at}>{localDay(at)} {time(at)}</time> · {statuses.get(status) || status}</li>
              ))}</ol>
            </div>
          )}
          {row.clues?.length && (
            <div className="activity-clues">
              <strong>检索线索 · 尚未核实</strong>
              <ol>
                {row.clues.map((text, i) => (
                  <li key={i}>{text}</li>
                ))}
              </ol>
            </div>
          )}
          <small>
            {row.occurred && '提交于 ' + localDay(row.occurred) + ' · '}
            {row.id}
          </small>
          {showOriginal && (
            <div className="activity-source">
              <Markdown
                remarkPlugins={[gfm]}
                skipHtml
                unwrapDisallowed
                disallowedElements={['a', 'img', 'input']}
                components={{
                  h1: 'strong',
                  h2: 'strong',
                  h3: 'strong',
                  h4: 'strong',
                  h5: 'strong',
                  h6: 'strong',
                }}
              >
                {row.text}
              </Markdown>
            </div>
          )}
        </div>
      )}
    </details>
  )
}

export function Activity({ local, receipts }: { local: PersonalDesk; receipts: boolean }) {
  const rows = local.rows || []
  const byId = new Map(rows.map((row) => [row.id, row]))
  const scope = receipts ? 'receipts' : 'participation'
  const [query, setQuery] = useDeskFilter(scope + ':query')
  const [status, setStatus] = useDeskFilter(scope + ':status')
  const { batch, footer } = useBatches('desk-' + scope, [query, status])
  const term = query.trim().toLowerCase()
  const counts = new Map<string, number>()
  for (const row of rows) if (row.status) counts.set(row.status, (counts.get(row.status) ?? 0) + 1)
  const choices = [...counts.keys()]
  const matching = rows.filter(
    (r) =>
      (!status || status === r.status) &&
      (!term ||
        [
          types.get(r.type),
          statuses.get(r.status),
          r.claim?.title, r.id, r.type, r.status, localDay(r.occurred),
          ...(r.history?.map(step => [localDay(step.at), statuses.get(step.status)].join(' ')) ?? []),
          r.text,
          r.detail,
          localDay(r.at),
          ...(r.proposals ?? []),
          ...(r.clues ?? []),
        ]
          .join(' ')
          .toLowerCase()
          .includes(term)),
  )
  return (
    <section className="desk-activity" aria-label={receipts ? '最近回执' : '参与进度'}>
      <p className="desk-origin">{receipts ? '来源中的最近回执' : '来源中待处理的参与记录'} · 只读</p>
      <div className="desk-filters">
        <label className="desk-search">
          <Search size={15} />
          <input
            type="search"
            aria-label="搜索参与记录"
            data-mm-label="搜索参与记录"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索内容、进度或日期"
          />
        </label>
        {choices.length > 1 && (
          <select
            aria-label="处理状态"
            data-mm-label="处理状态"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">全部状态</option>
            {choices.map((s) => (
              <option key={s} value={s}>
                {statuses.get(s) || s} · {counts.get(s)}
              </option>
            ))}
          </select>
        )}
        {(query || status) && (
          <button
            type="button"
            data-mm-label="清除筛选"
            onClick={() => {
              setQuery('')
              setStatus('')
            }}
          >
            <X size={14} />
            清除
          </button>
        )}
        <span role="status">{matching.length} 条 · 按最近处理时间排列</span>
      </div>
      {!!local.omitted && <p className="r-warning">{local.omitted} 条记录缺少有效编号或重复，已跳过。</p>}
      {!local.rows && <p>当前资料尚未提供明细，请重新读取个人记录。</p>}
      {!!local.rows && !matching.length && (
        <p>{rows.length ? '没有匹配的记录。' : receipts ? '暂无回执。' : '暂时没有待处理的参与记录。'}</p>
      )}
      {matching.slice(0, batch * 24).map((r) => (
        <article key={r.id}>
          <div className="desk-meta">
            <span>{types.get(r.type) || '参与记录'}</span>
            <strong>{statuses.get(r.status) || r.status || '状态待核'}</strong>
            {r.at && (
              <time dateTime={r.at}>
                {localDay(r.at)} {time(r.at)}
              </time>
            )}
          </div>
          <p>{activityTitle(r)}</p>
          {!r.claim && r.detail && (
            <div className="desk-note">{readable(r.detail.split(/(?<=。)/, 1)[0], 110)}</div>
          )}
          <div className="desk-result">
            <ActivityDetail row={r} />
            {r.questions?.map((id) => {
              const question = byId.get(id)
              return question && <ActivityDetail key={id} row={question} related />
            })}
            {r.claim && (
              <a
                data-mm-label={'查看判断第 ' + r.claim.version + ' 版'}
                href={claimUrl(r.claim.id, r.claim.version)}
              >
                查看判断第 {r.claim.version} 版 <ArrowUpRight size={14} />
              </a>
            )}
          </div>
        </article>
      ))}
      {footer(Math.ceil(matching.length / 24))}
    </section>
  )
}
