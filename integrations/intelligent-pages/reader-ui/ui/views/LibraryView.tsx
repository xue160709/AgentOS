import { LocalForm } from '../../../writing-ui/writing/ui/Controls'
import { Search, X } from 'lucide-react'
import { useState } from 'react'
import { href, labels, number } from '../../shared/catalog.js'
import { groupsForReports, periodGroups } from '../../shared/format.js'
import { browse, stats } from '../client/data'
import type { BrowsePage, ViewProps } from '../client/types'
import { LocalReports, ReportNav } from '../components/LocalReports'
import { Section, Subnav } from '../components/Section'
import { Newsstand, Periods } from '../components/Papers'
import { useQueryTail } from '../components/More'
import { Row } from '../components/ListParts'
import { useReaderNavigation } from '../runtime/client-router'
import { warmQueries } from '../runtime/client-query'
import { iso } from '../model/research/records-shared'

const hints: Record<string, string> = {
  thread: '从同一条主线读情报、技术、需求痛点和产品四份日报。',
}

function Filters({ data, base, latest }: { data: BrowsePage; base: string; latest: boolean }) {
  const { q = '', day = '', group = '', groups = [], periods = [], count } = data
  const report = base === '/library/report'
  const nav = useReaderNavigation()
  const [term, setTerm] = useState(q)
  const title = report ? '搜索日报与周刊' : '搜索今日主线'
  const update = (change: Record<string, string>) => nav.push(href(base, {
    q: term.trim(), day, group, view: report && !latest ? 'archive' : '', ...change,
  }))
  return <div className="ledger-tools library-tools">
    <LocalForm role="search" aria-label={title} onSubmit={event => { event.preventDefault(); update({}) }}>
      <button type="submit" data-mm-label="搜索" aria-label="搜索"><Search size={15} aria-hidden="true" /></button>
      <input type="search" data-mm-label={title} aria-label="检索" placeholder={title} value={term} maxLength={100}
        onChange={event => setTerm(event.target.value)} />
      {(term || q) && <button type="button" data-mm-label="清除关键词" aria-label="清除关键词"
        onClick={() => { setTerm(''); if (q) update({ q: '' }) }}><X size={14} /></button>}
    </LocalForm>
    {report && <select data-mm-label="报告栏目" aria-label="报告栏目" value={group ? 'group:' + group : ''}
      onChange={e => update({ group: e.target.value.slice(6) })}>
      <option value="">全部 {groups.length} 个栏目</option>
      {groupsForReports(groups).map(([name, items]) => <optgroup label={name} key={name}>
        {items.map(g => <option key={g.grp} value={'group:' + g.grp}>{g.grp} · {g.n}</option>)}
      </optgroup>)}
      {group && !groups.some(g => g.grp === group) && <option value={'group:' + group}>{group}</option>}
    </select>}
    {report ? <select data-mm-label="报告期次" aria-label="报告期次" value={day}
      onChange={e => update({ day: e.target.value })}>
      <option value="">全部期次</option>
      {day && !periods.some(period => period.day === day) && <option value={day}>{day} · 未出刊</option>}
      {periodGroups(periods).map(([name, dates]) => <optgroup key={name} label={name}>
        {dates.map(period => <option value={period.day} key={period.day}>{period.day} · {period.n} 篇</option>)}
      </optgroup>)}
    </select> : <input type="date" data-mm-label="日期" aria-label="日期" value={/^\d{4}-\d\d-\d\d$/.test(day) ? day : ''}
      onChange={e => update({ day: e.target.value })} />}
    {(q || group || day) && <a className="library-reset" data-mm-label="重置筛选" href={base}>重置筛选</a>}
    <span className="ledger-count">{q || group || day ? '找到 ' : ''}{number(count)} {report ? '篇 · ' + groups.length + ' 个栏目' : '条'}</span>
  </div>
}

function Indexed({ kind, params, day, localOnly }: { kind: string; params: Record<string, string>; day: string; localOnly: boolean }) {
  const report = kind === 'report'
  const latest = report && !params.group && !params.q && !params.day && !params.page && params.view !== 'archive'
  const criteria = { ...params }
  delete criteria.view
  warmQueries(latest ? [['data.browse', [kind, criteria]], ['data.latestReports'], ['data.recent', ['thread', 4, '']]] : [['data.browse', [kind, criteria]]])
  const first = browse(kind, criteria)
  const { extra, end } = useQueryTail<BrowsePage>('library', [kind, criteria], first.pages - first.page + 1,
    i => ['data.browse', [kind, { ...criteria, page: String(first.page + i) }]])
  const rows = [first, ...extra].flatMap(result => result.rows)
  const base = '/library/' + kind
  const latestDay = first.latestDay || (report
    ? (first.group ? first.periods[0]?.day : day || first.periods[0]?.day)
    : (!first.q && !first.day ? first.rows[0]?.day : '')) || ''
  const otherDatesHref = href(base, { ...criteria, day: '' })
  return <Section kind={kind} compact>
    <Subnav kind={kind} q={first.q} />
    {report && <ReportNav active={latest ? 'latest' : 'archive'} localOnly={localOnly} />}
    <div className="research-ledger library-records">
      <div className="ledger-work">
        <Filters key={JSON.stringify(criteria)} base={base} data={first} latest={latest} />
        {hints[kind] && <p className="library-hint">{hints[kind]}</p>}
        {latestDay && !latest && <div className="library-context">
          <span>本栏最新资料日期 <time>{latestDay}</time></span>
          {latestDay !== first.day && <a data-mm-label="只看最新资料日期" href={href(base, { ...criteria, day: latestDay })}>只看这一天</a>}
        </div>}
        {iso(first.day) && <nav className="edition-jumps" aria-label="同日阅读">
          <a data-mm-label="当日选读" href={href('/', { day:first.day })}>当日选读</a>
          <a data-mm-label="当日运行" href={href('/runs', { day:first.day })}>当日运行</a>
          <a data-mm-label={report ? '同日主线' : '同日报告'}
            href={href(report ? '/library/thread' : '/library/report', { day:first.day })}>
            {report ? '同日主线' : '同日报告'}
          </a>
          {first.group && rows.length > 0 && <a data-mm-label="查看这个栏目的其他日期" href={otherDatesHref}>查看这个栏目的其他日期</a>}
        </nav>}
        {first.q && <nav className="edition-jumps" aria-label="继续检索">
          {report
            ? <a data-mm-label="在今日主线中查找" href={href('/library/thread', { q: first.q })}>在今日主线中查找</a>
            : <a data-mm-label="在日报与周刊中查找" href={href('/library/report', { q: first.q })}>在日报与周刊中查找</a>}
          <a data-mm-label="跨栏目查找" href={href('/library/all', { q:first.q })}>跨栏目查找</a>
          <a data-mm-label="找选题" href={href('/library/topic', { q:first.q })}>找选题</a>
        </nav>}
        {!rows.length ? <div className="empty">
          <h2>{first.q || first.day || first.group ? '没有匹配的内容' : '暂无已收录的' + (labels[kind] || '报告')}</h2>
          {first.group && first.day && <a data-mm-label="查看这个栏目的其他日期" href={otherDatesHref}>查看这个栏目的其他日期</a>}
          {(first.q || first.day || first.group) && <a data-mm-label="查看全部" href={base}>查看全部</a>}
          <a data-mm-label="查看本地原稿" href={href('/library/report', {view:'local',day:iso(first.day) ? first.day : ''})}>查看本地原稿</a>
        </div> : latest ? <Newsstand groups={first.groups} day={day} />
          : report ? <Periods rows={rows} /> : rows.map(x => <Row x={x} key={x.id}/>)}
        {!latest && end}
      </div>
    </div>
  </Section>
}

export default function LibraryView({ params: { kind }, searchParams }: ViewProps) {
  const params = Object.fromEntries(Object.entries(searchParams).filter(([, value]) => typeof value === 'string' && value)) as Record<string,string>
  const info = stats()
  const localOnly = Boolean(info.localOnly)
  if (kind === 'report' && (params.view === 'local' || (localOnly && (!Object.keys(params).length || (!params.view && !params.q && iso(params.day)))))) {
    return <LocalReports params={params} localOnly={localOnly} />
  }
  return <Indexed kind={kind} params={params} day={info.reports || ''} localOnly={localOnly} />
}
