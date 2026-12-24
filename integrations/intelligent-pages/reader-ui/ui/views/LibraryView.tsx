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
    </select> : <input type="date" data-mm-label="日期" aria-label="日期" value={day} onChange={e => update({ day: e.target.value })} />}
    {(q || group || day) && <a data-mm-label="重置筛选" href={base}>重置筛选</a>}
    <span className="ledger-count">{q || group || day ? '找到 ' : ''}{number(count)} {report ? '篇 · ' + groups.length + ' 个栏目' : '条'}</span>
  </div>
}

function Indexed({ kind, params, day }: { kind: string; params: Record<string, string>; day: string }) {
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
  return <Section kind={kind} compact>
    <Subnav kind={kind} />
    {report && <ReportNav active={latest ? 'latest' : 'archive'} />}
    <div className="research-ledger library-records">
      <div className="ledger-work">
        <Filters key={JSON.stringify(criteria)} base={base} data={first} latest={latest} />
        {first.latestDay && <div className="library-context">
          <span>本栏最新资料日期 <time>{first.latestDay}</time></span>
          {first.latestDay !== first.day && <a data-mm-label="只看最新资料日期" href={href(base, { ...criteria, day: first.latestDay })}>只看这一天</a>}
        </div>}
        {!rows.length ? <div className="empty">
          <h2>{first.q || first.day || first.group ? '没有匹配的内容' : '暂无已收录的' + (labels[kind] || '报告')}</h2>
          {(first.q || first.day || first.group) && <a data-mm-label="查看全部" href={base}>查看全部</a>}
          <a data-mm-label="查看本地原稿" href="/library/report?view=local">查看本地原稿</a>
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
  if (kind === 'report' && (params.view === 'local' || (info.localOnly && !Object.keys(params).length))) {
    return <LocalReports params={params} />
  }
  return <Indexed kind={kind} params={params} day={info.reports || ''} />
}
