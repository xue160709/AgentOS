import { issueCards, citedBy, mentionedLater } from '../client/data'
import { dailyEntries } from '../client/research'
import type { Attributes, Article } from '../client/types'
import { ArrowUpRight } from 'lucide-react'
import { Source, LocalLink } from './ListParts'
import { labels, route, threadReports } from '../../shared/catalog.js'
import Markdown, { type Options } from 'react-markdown'
import { articleHtml } from '../../../writing-ui/writing/ui/blocks/html'
import { ReportBlock, reportBlocks } from './ReportBlock'
import { href as readerHref } from '../../shared/catalog.js'
import gfm from 'remark-gfm'
import { linkCards, keepOverflowCells } from '../model/ReportCards'
import { deskActionLines } from '../../shared/desk-actions.js'
import { useReaderNavigation } from '../runtime/client-router'

export function Prose({
  md,
  report = false,
  localLinks,
  reportLinks,
  shared = [],
  cards,
  entries = [],
  briefDay,
  researchLinks,
}: {
  report?: boolean
  localLinks?: Record<string, string>
  reportLinks?: Record<string, string>
  md: string
  shared?: Attributes[]
  cards?: Map<string, Attributes> | null
  entries?: Attributes[]
  briefDay?: string
  researchLinks?: Map<string, string>
}) {
  const { hash } = useReaderNavigation()
  const plugins: Options['rehypePlugins'] = []
  if (cards?.size) plugins.push([linkCards, { cards }])
  if (report) plugins.push(reportBlocks)
  const actionLines = deskActionLines(md, briefDay)
  const anchors = new Map(shared.filter((v) => v.end).map((v) => [v.end, v.anchor]))
  const headings = entries.length ? md.split('\n') : []
  return (
    <div className={report ? 'md wr-article report-prose' : 'md'}>
      <Markdown
        remarkPlugins={report ? [articleHtml, gfm, keepOverflowCells] : [gfm, keepOverflowCells]}
        rehypePlugins={plugins}
        skipHtml
        components={{
          section: ({ node, children, className, ...props }) => {
            const pos = node?.position
            if (className === 'report-block' && pos)
              return <ReportBlock source={md.slice(pos.start.offset, pos.end.offset)}>{children}</ReportBlock>
            return <section {...props}>{children}</section>
          },
          a: ({ href, children, node, title, id, className }) => {
            const researchURL = href && researchLinks?.get(href.split(/[?#]/)[0])
            if (researchURL) return <a data-mm-label="查看关联研究" href={researchURL}>{children}</a>
            const reportId = href && reportLinks?.[href.split('#')[0]]
            if (typeof reportId === 'string' && reportId)
              return <a data-mm-label="阅读关联报告" href={route(reportId)}>{children}</a>
            const issue = href && localLinks?.[href.split('#')[0]]
            if (typeof issue === 'string' && issue)
              return <a data-mm-label="阅读同期原稿" href={readerHref('/library/report', { view: 'local', issue })}>{children}</a>
            if (/^\/original\/report-[a-f0-9]{20}\?ref=[a-f0-9]{20}(?:&(?:digest=[a-f0-9]{64}|sha=[a-f0-9]{64}&at=[1-9]\d{0,7}))?(?:#line-[1-9]\d{0,7})?$/.test(href || ''))
              return (
                <a data-mm-label="查看登记的本地原件" href={href} title="查看登记的本地原件">
                  {children}
                </a>
              )
            if (href?.startsWith('/read/')) {
              const tip = href.startsWith('/read/judgment-')
                ? '查看当前判断，历史表述以本期为准'
                : href.startsWith('/read/record-')
                  ? '查看历史索引'
                  : title
              return (
                <a data-mm-label={tip} href={href} title={tip} className={className} id={id}>
                  {children}
                </a>
              )
            }
            return (
              <Source href={href} id={anchors.get(node?.position?.end.offset)}>
                {children}
              </Source>
            )
          },
          img: ({ alt }) => (alt ? <em>〔{alt}〕</em> : null),
          li: ({ node, children, ...props }) => {
            const id = actionLines.get(node?.position?.start.line ?? 0)
            const selected = id && hash === '#' + id
            return (
              <li {...props} id={id} aria-current={selected ? 'location' : undefined}>
                {children}
              </li>
            )
          },
          h2: ({ node, children }) => (
            <h2 id={node?.position ? 'part-' + node.position.start.line : undefined}>{children}</h2>
          ),
          h3: ({ node, children }) => {
            const line = headings[(node?.position?.start.line || 0) - 1]
            const id = entries.find((v) => line?.includes('〔' + v.id + '〕'))?.id
            return (
              <h3 id={id}>
                {children}
                {id && (
                  <a data-mm-label="追踪这条情报" className="r-from-paper" href={'/research/' + id}>
                    追踪这条情报 ↗
                  </a>
                )}
              </h3>
            )
          },
          table: ({ children }) => (
            <div className="table">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {md}
      </Markdown>
    </div>
  )
}
export function SharedWebpage({ rows, report }: { rows: Attributes[]; report: boolean }) {
  if (!rows.length) return null
  const entries = rows.map(({ pitch, card, issue, anchor, original }) => (
    <div className="sharedEntry" key={pitch.id + issue.id}>
      <a
        data-mm-label={report ? pitch.title : issue.title}
        className="samePage"
        href={report ? route(pitch.id) : route(issue.id) + '#' + anchor}
      >
        {report ? (
          <>
            <b>
              {labels[pitch.kind]}
              {pitch.kind === 'fresh' ? ' · 待核' : ''}
            </b>
            {pitch.title}
          </>
        ) : (
          issue.title
        )}{' '}
        <ArrowUpRight size={14} />
      </a>
      <div>
        {report && (
          <a data-mm-label="定位本期引用" href={'#' + anchor}>
            定位本期引用 ↓
          </a>
        )}
        <a data-mm-label={card.title} href={route(card.id)}>
          {original ? '同一卡片' : '同一原网页'} · {labels[card.kind]} · {card.title} ↗
        </a>
      </div>
    </div>
  ))
  return (
    <section className="sharedWeb">
      <h2>
        {report ? '从这期找题' : '在日报里读上下文'} <small>同源材料 · 仅作对读</small>
      </h2>
      {entries[0]}
      {entries.length > 1 && (
        <details>
          <summary data-mm-label={'另有' + (entries.length - 1) + (report ? '个选题' : '份报告')}>
            另有 {entries.length - 1} {report ? '个选题' : '份报告'}
          </summary>
          {entries.slice(1)}
        </details>
      )}
    </section>
  )
}
export function Passage({ b, children, id }: { b: Attributes; children?: React.ReactNode; id?: string }) {
  return (
    <section className="passage" id={id}>
      {b.meta && <div className="meta">{b.meta}</div>}
      {b.title && <h3>{b.title}</h3>}
      {b.quote && <blockquote>{b.quote}</blockquote>}
      {b.body && <p>{b.body}</p>}
      {(b.url || (Array.isArray(children) ? children.some(Boolean) : children)) && (
        <div className="sourceActions">
          {children}
          {b.url && <Source href={b.url}>打开原网页</Source>}
        </div>
      )}
    </section>
  )
}
export function Body({
  x,
  md,
  sources,
  change,
  shared,
}: {
  x: Article
  md: string
  sources: string[]
  change?: Attributes | null
  shared?: Attributes[]
}) {
  const mentions = citedBy(x)
  const later = mentionedLater(x)
  const cards = issueCards(x)
  const previous = cards ? [...cards.values()].filter((v) => v.prior).length : 0
  return (
    <>
      {x.snapshot && (
        <div className="notice">
          <b>出报版 · {x.day} 轻读</b>　{x.snapshot}这里保留当日引用的表述，可打开原件核对。
        </div>
      )}
      {x.lead && x.title !== x.lead && !['report', 'note'].includes(x.kind) && (
        <p className="intro">
          {x.kind === 'voice' ? '讨论的主张　' : ''}
          {x.lead}
        </p>
      )}
      {sources.length > 0 && x.kind !== 'report' && (
        <div className="originals">
          {sources.length === 1 ? (
            <LocalLink id={x.id} n={0}>
              查看{sources[0].startsWith('raw/producthunt/') ? '产品页原件' : '原件'} ·{' '}
              {sources[0].split('/')[2]}
            </LocalLink>
          ) : (
            <details>
              <summary data-mm-label={'本地原件 ·' + sources.length + '份'}>
                本地原件 · {sources.length} 份
              </summary>
              {sources.map((path, n) => {
                const ref = change?.refs?.find((v: Attributes) => v.path === path)
                return (
                  <LocalLink key={path} id={x.id} n={n} line={ref?.lines[0]}>
                    {ref?.title || '原件 ' + (n + 1)} · {path.split('/')[2]}
                  </LocalLink>
                )
              })}
            </details>
          )}
        </div>
      )}
      {mentions.length > 0 && (
        <div className="mentionedBy">
          <b>{mentions[0].original}</b>
          {mentions.map((v) => (
            <a data-mm-label={v.title} key={v.id} href={route(v.id) + '#' + v.anchor}>
              回到{v.title}的引用处 →
            </a>
          ))}
        </div>
      )}
      {later.length > 0 && (
        <details className="laterIssues">
          <summary data-mm-label="后续引用报告">
            后来还有 {later.length} 份报告提到它 <span>最近一次 {later[0].day}</span>
          </summary>
          <p className="tip">按同一产品编号回查。再上榜时的名称和功能可能已有变化。</p>
          <div>
            {later.map((v) => (
              <a data-mm-label={v.title} key={v.id} href={route(v.id) + '#' + v.anchor}>
                {v.title} ↗
              </a>
            ))}
          </div>
        </details>
      )}
      {x.blocks.map((b, i) => {
          const ref = change?.refs?.find((v: Attributes) => v.title === b.title && v.body === b.body)
          const citation = x.citations?.find((v: Attributes) => v.fact === b.quote)
          const n = ref ? sources.indexOf(ref.path) : citation ? sources.indexOf(citation.ref) : -1
          const matches = x.kind === 'thread' ? threadReports(x).filter((v) => v.grp === b.title) : []
          const report = matches.length === 1 && matches[0]
          return (
            <Passage b={b} key={i} id={'passage-' + i}>
              {report && (
                <a data-mm-label={'读这期' + report.grp} href={route(report.id)}>
                  读这期{report.grp} →
                </a>
              )}
              {x.kind === 'thread' && !report && <small>待补核对，未找到唯一对应的当期日报。</small>}
              {n >= 0 && (
                <LocalLink id={x.id} n={n} line={citation?.line || ref?.lines[0]}>
                  核对本地原件{ref?.lines.length ? ' · ' + ref.lines.length + ' 处标注' : ''}
                </LocalLink>
              )}
            </Passage>
          )
        })}
      {previous > 0 && (
        <p className="cardGuide">
          本期提到 {previous} 款往期产品。<b>带日期的产品卡</b>可以回看当时的记录，名称和版本可能已变化。
        </p>
      )}
      {md &&
        (
          <Prose
            md={md}
            report={x.kind === 'report'}
            briefDay={x.kind === 'report' && x.grp === '情报日报' ? x.day : undefined}
            shared={shared}
            reportLinks={x.reportLinks}
            cards={cards}
            entries={
              x.kind === 'report' && x.grp === '情报日报'
                ? dailyEntries(x.day).filter((e) => e.report === x.id)
                : []
            }
          />
        )}
      {x.filename && <p className="tip">本地存档 · {x.filename}</p>}
    </>
  )
}
