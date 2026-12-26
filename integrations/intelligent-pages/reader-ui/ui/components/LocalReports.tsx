import { href, route } from '../../shared/catalog.js'
import { reportBody, reportPending } from '../../shared/format.js'
import type { Params } from '../client/types'
import { useState } from 'react'
import { ReaderTools, Save } from './DeskTools'
import { readQuery } from '../runtime/client-query'
import { useReaderNavigation } from '../runtime/client-router'
import { Prose } from './Article'
import { Section, Subnav } from './Section'
import { iso } from '../model/research/records-shared'
import { useBatches } from './More'

type LocalData = {
  groups: string[]
  days?: string[]
  current?: string
  selected?: string
  issues: string[]
  count: number
  incomplete: boolean
  md?: string
  links?: Record<string, string>
  error?: string
  indexed?: { id: string; day: string; matches: boolean }
  ambiguous?: boolean
  indexUnavailable?: boolean
}

export function ReportNav({ active, localOnly = false }: { active: 'latest' | 'archive' | 'local'; localOnly?: boolean }) {
  return (
    <nav className="library-directions" aria-label="报告浏览方式">
      {([['latest', '各栏最新'], ['archive', '按期翻阅'], ['local', '本地原稿']] as const).map(([key, label]) => (
        <a key={key} data-mm-label={label}
          href={href('/library/report', { view: key === 'latest' ? (localOnly ? 'latest' : '') : key })}
          aria-current={active === key ? 'page' : undefined}>{label}</a>
      ))}
    </nav>
  )
}

export function LocalReports({ params, localOnly = false }: { params: Params; localOnly?: boolean }) {
  const nav = useReaderNavigation()
  const date = typeof params.day === 'string' && iso(params.day) ? params.day : ''
  const data = readQuery<LocalData>('data.localReports', [
    String(params.series || params.group || ''), String(params.issue || ''), date,
  ])
  const { groups, issues, selected, current, md = '' } = data
  const draftKey = 'draft:' + (current || '') + ':' + date
  const [filterState, setFilterState] = useState(() => ({
    key: draftKey,
    query: nav.selection?.get(draftKey) || '',
  }))
  const query = filterState.key === draftKey ? filterState.query : nav.selection?.get(draftKey) || ''
  if (filterState.key !== draftKey) setFilterState({ key: draftKey, query })
  const filter = (text: string) => {
    setFilterState({ key: draftKey, query: text })
    if (text) nav.selection?.set(draftKey, text)
    else nav.selection?.delete(draftKey)
  }
  const filtered = issues.filter(path => path.toLowerCase().includes(query.trim().toLowerCase()))
  const results = useBatches('draft-results', [current, query])
  const day = selected?.split('/').at(-1)?.replace(/\.md$/i, '') || ''
  const indexed = data.indexed

  const go = (change: { series?: string; issue?: string; day?: string }) => nav.push(href('/library/report', { view: 'local', day: date, ...change }))
  const issueLabel = (key: string) => key.split('/').pop()?.replace(/\.md$/i, '') || key
  const index = selected ? filtered.indexOf(selected) : -1
  const prev = index >= 0 ? filtered[index + 1] : undefined
  const next = index > 0 ? filtered[index - 1] : undefined
  const title = md.match(/^# (.+)$/m)?.[1] || selected?.replace(/\.md$/i, '')
  const record = { id: 'local:' + selected, title: title || selected || current, grp: current, day: iso(day) ? day : '',
    filename: selected, url: href('/library/report', { view: 'local', issue: selected }) }
  return (
    <Section kind="report" compact>
      <Subnav kind="report" />
      <ReportNav active="local" localOnly={localOnly} />
      {(!!data.days?.length || !!date) && <div className="ledger-tools library-tools">
        <select data-mm-label="原稿日期" aria-label="原稿日期" value={date} onChange={e => go({day:e.target.value})}>
          <option value="">全部原稿日期</option>
          {date && !data.days?.includes(date) && <option value={date}>{date} · 无原稿</option>}
          {data.days?.map(key => <option key={key} value={key}>{key}</option>)}
        </select>
        {date && <a data-mm-label="查看全部原稿日期" href="/library/report?view=local">查看全部日期</a>}
      </div>}
      {!!groups.length && (
        <div className="ledger-tools library-tools">
          <select data-mm-label="原稿栏目" aria-label="原稿栏目" value={current} onChange={e => go({ series: e.target.value })}>
            {!issues.length && <option value={current}>选择栏目</option>}
            {groups.map(group => <option key={group} value={group}>{group.replaceAll('/', ' · ')}</option>)}
          </select>
          <input data-mm-label="筛选原稿" aria-label="筛选原稿" type="search" placeholder="搜索原稿文件名或日期"
            value={query} onChange={event => filter(event.target.value)} />
          <select data-mm-label="原稿期次" aria-label="原稿期次" value={filtered.includes(selected || '') ? selected : ''} onChange={e => go({ issue: e.target.value })}>
            {!filtered.includes(selected || '') && <option value="" disabled>选择期次</option>}
            {filtered.map(key => <option key={key} value={key}>{issueLabel(key)}</option>)}
          </select>
          <span className="ledger-count">{query ? `找到 ${filtered.length} 篇 · ` : null}本栏 {issues.length} 篇 · 共 {data.count} 篇</span>
        </div>
      )}
      {query && <div className="issue-results">
        {filtered.slice(0, 40 * results.batch).map(key => <button key={key} type="button" data-mm-label={'阅读原稿 ' + key}
          aria-pressed={selected === key} onClick={() => go({ issue: key })}>{issueLabel(key)}</button>)}
        {results.footer(Math.ceil(filtered.length / 40))}
        {!filtered.length && <span>没有匹配的原稿。</span>}
        <button type="button" data-mm-label="清空筛选" onClick={() => filter('')}>清空筛选</button>
      </div>}
      {data.incomplete && <p className="notice">部分目录无法读取，列表可能不完整。</p>}
      {data.error ? <p className="notice">{data.error}</p> : !selected ? <p className="notice">暂无可读的本地原稿。</p> : (
        <article key={selected} className="local-report">
          <div className="split"><h1>{title}</h1><Save full item={record} /></div>
          <p className="tip">本地原稿 · {selected} · {md.replace(/\s/g, '').length.toLocaleString()} 字符 · 未核对发布状态</p>
          {data.indexUnavailable && <p className="notice">收录索引暂不可用，仍可阅读本地原稿。</p>}
          {data.ambiguous && <p className="notice">同一文件有多个收录版本，请按期次核对。</p>}
          {indexed && <p className="tip">{indexed.matches ? '原稿与收录时的版本一致。' : '原稿与收录版未能对齐，请分别核对。'}</p>}
          {(indexed || iso(day)) && <nav className="edition-jumps" aria-label="核对原稿与存档">
            {indexed && <a data-mm-label="查看对应收录版" href={route(indexed.id)}>查看对应收录版 →</a>}
            {iso(day) && !date && <a data-mm-label="同日本地原稿" href={href('/library/report', {view:'local', day})}>同日本地原稿</a>}
            {iso(day) && !localOnly && <>
              <a data-mm-label="查阅当日全部报告" href={href('/library/report', { day })}>当日全部报告</a>
              <a data-mm-label="核对当日交付" href={href('/research', { view:'methods', day })}>核对当日交付</a>
            </>}
          </nav>}
          {(prev || next) && (
            <nav className="issues" aria-label="翻阅同栏原稿">
              {prev && <a data-mm-label={'上一期' + issueLabel(prev)} href={href('/library/report', { view: 'local', issue: prev })}>← 上一期　{issueLabel(prev)}</a>}
              {next && <a data-mm-label={'下一期' + issueLabel(next)} href={href('/library/report', { view: 'local', issue: next })}>下一期　{issueLabel(next)} →</a>}
            </nav>
          )}
          <ReaderTools item={record} source={md}>
            {reportPending(md) || !reportBody(md).trim() ? <p className="notice">本期尚无正文。</p> :
              <Prose report md={reportBody(md)} localLinks={data.links} />}
          </ReaderTools>
        </article>
      )}
      <p className="tip">
        <button type="button" data-mm-label="重新读取本地原稿" onClick={nav.refresh}>重新读取本地原稿</button>
      </p>
    </Section>
  )
}
