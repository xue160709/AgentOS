import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { href, route } from '../../shared/catalog.js'
import { recent } from '../client/data'
import { bulletin, dailyEntries, libraryDays } from '../client/research'
import type { ViewProps } from '../client/types'
import { Row } from '../components/ListParts'
import { Issues, Title } from '../components/ResearchParts'
import { Section } from '../components/Section'
import { dateKey, iso } from '../model/research/records-shared'
import { warmQueries } from '../runtime/client-query'
import { useReaderNavigation } from '../runtime/client-router'

const chosen = (day: string) => href('/', { day })
function ReaderDay({ day, days }: { day: string; days: string[] }) {
  const i = days.indexOf(day)
  const prev = days.filter((d) => d < day)[0],
    next = days.filter((d) => d > day).at(-1)
  const dow = '日一二三四五六'[new Date(day + 'T00:00:00Z').getUTCDay()]
  return (
    <div className="r-datebar">
      <div>
        <b>
          {day.slice(0, 4)} 年 {+day.slice(5, 7)} 月 {+day.slice(8)} 日
        </b>
        <span>
          星期{dow} · {dateKey() === day ? '今日' : '往期'}选读
        </span>
      </div>
      <nav aria-label="阅读日期">
        {prev && (
          <a data-mm-label="上一期" aria-label="上一期" href={chosen(prev)}>
            <ChevronLeft size={18} />
          </a>
        )}
        <details>
          <summary data-mm-label="往期">
            <CalendarDays size={16} />
            往期
          </summary>
          <div>
            {days.slice(0, 60).map((d) => (
              <a data-mm-label={d} href={chosen(d)} key={d} aria-current={d === day ? 'date' : undefined}>
                {d}
              </a>
            ))}
          </div>
        </details>
        {next && (
          <a data-mm-label="下一期" aria-label="下一期" href={chosen(next)}>
            <ChevronRight size={18} />
          </a>
        )}
        {i !== 0 && (
          <a data-mm-label="回最新" href="/">
            回最新
          </a>
        )}
      </nav>
    </div>
  )
}

// Only the data verified by this project's reading service can appear as a selection.
export default function SelectedDayView({ searchParams }: ViewProps) {
  const nav = useReaderNavigation()
  const days = libraryDays()
  const date = searchParams.day
  const day = iso(date) ? date : days[0] || dateKey()
  warmQueries([['research.bulletin', [day]], ['research.dailyEntries', [day]], ['data.recent', ['thread', 4, day]]])
  const issues = bulletin(day)
  const entries = dailyEntries(day)
  const threads = recent('thread', 4, day)
  const verified = issues.filter(row => row.id && ['has_results', 'partial'].includes(row.state))
  const feature = verified.find(row => row.key === 'brief') || verified[0]
  const goBack = (fallback: string) => <button data-reader-back data-mm-label={nav.returnLabel || "返回运行日历"} type="button" onClick={() => nav.goBack(fallback)}>← {nav.returnLabel || "返回运行日历"}</button>
  const links = <div className="handLinks">
    <a data-mm-label="当日运行" href={href('/runs', { day })}>当日运行</a>
    <a data-mm-label="核对交付" href={href('/research', { view: 'methods', day })}>核对交付</a>
    <a data-mm-label="查看同期全部报告" href={href('/library/report', { day })}>查看同期全部报告</a>
  </div>
  return <Section kind="research" compact>
    <div className="research" data-testid="day-selection">
      <div className="crumb">{goBack(href('/runs', { day }))}<strong>当日选读</strong></div>
      <ReaderDay day={day} key={day} days={days} />
      <div id="edition-reading" className={'r-cover' + (!feature ? ' no-edition' : '')}>
        <article className="r-feature">
          {feature ? <>
            <div className="r-kicker">专题先读<span>{feature.grp}</span></div>
            <h1>{feature.summary || feature.grp}</h1>
            {feature.lead && <p className="r-lead">{feature.lead}</p>}
            <a data-mm-label="进入专题" className="r-inline" href={route(feature.id)}>进入专题 →</a>
          </> : <>
            <h1>这一天暂无已核选读</h1>
            <p className="r-lead">可按日期查阅已收录的档案，或核对当日交付状态。</p>
          </>}
          {links}
        </article>
        <aside className="r-rail">
          <Title title="今日主线" link={href('/library/thread', { day })} action="按日期查看" small />
          {threads.map(row => <Row x={row} key={row.id} />)}
          {!threads.length && <p className="r-quiet">暂无已收录的主线。</p>}
        </aside>
      </div>
      {entries.length > 0 && <section className="r-bottom">
        <Title title="当日情报" link={route(entries[0].report)} action="阅读原文" />
        {entries.map(row => <a className="row" key={row.id} data-mm-label={'查看情报 ' + row.id} href={'/research/' + row.id}>
          <small>{row.section} · {row.id}</small><h3>{row.title}</h3>
        </a>)}
      </section>}
      <Issues day={day} full />
    </div>
  </Section>
}
