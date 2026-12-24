import { href } from '../../shared/catalog.js'
import { reportBody, reportPending } from '../../shared/format.js'
import type { Params } from '../client/types'
import { useState } from 'react'
import { ReaderTools, Save } from './DeskTools'
import { readQuery } from '../runtime/client-query'
import { useReaderNavigation } from '../runtime/client-router'
import { Prose } from './Article'
import { Section, Subnav } from './Section'

type LocalData = {
  groups: string[]
  current?: string
  selected?: string
  issues: string[]
  count: number
  incomplete: boolean
  md?: string
  links?: Record<string, string>
  error?: string
}

export function ReportNav({ active }: { active: 'latest' | 'archive' | 'local' }) {
  return (
    <nav className="library-directions" aria-label="报告浏览方式">
      {([['latest', '各栏最新'], ['archive', '按期翻阅'], ['local', '本地原稿']] as const).map(([key, label]) => (
        <a key={key} data-mm-label={label} href={href('/library/report', { view: key })}
          aria-current={active === key ? 'page' : undefined}>{label}</a>
      ))}
    </nav>
  )
}

export function LocalReports({ params }: { params: Params }) {
  const nav = useReaderNavigation()
  const data = readQuery<LocalData>('data.localReports', [
    String(params.series || ''), String(params.issue || ''),
  ])
  const { groups, issues, selected, current, md = '' } = data
  const [query, setQuery] = useState(() => nav.selection?.get('draft:' + current) || '')
  const filter = (text: string) => {
    setQuery(text)
    if (text) nav.selection?.set('draft:' + current, text)
    else nav.selection?.delete('draft:' + current)
  }
  const filtered = issues.filter(path => path.toLowerCase().includes(query.trim().toLowerCase()))

  const go = (change: { series?: string; issue?: string }) => nav.push(href('/library/report', { view: 'local', ...change }))
  const title = md.match(/^# (.+)$/m)?.[1] || selected?.replace(/\.md$/i, '')
  const record = { id: 'local:' + selected, title: title || selected || current, grp: current,
    filename: selected, url: href('/library/report', { view: 'local', issue: selected }) }
  return (
    <Section kind="report" compact>
      <Subnav kind="report" />
      <ReportNav active="local" />
      {!!groups.length && (
        <div className="ledger-tools library-tools">
          <select data-mm-label="原稿栏目" aria-label="原稿栏目" value={current} onChange={e => { setQuery(nav.selection?.get('draft:' + e.target.value) || ''); go({ series: e.target.value }) }}>
            {!issues.length && <option value={current}>选择栏目</option>}
            {groups.map(group => <option key={group} value={group}>{group.replaceAll('/', ' · ')}</option>)}
          </select>
          <input data-mm-label="筛选原稿" aria-label="筛选原稿" type="search" placeholder="搜索标题或日期"
            value={query} onChange={event => filter(event.target.value)} />
          <select data-mm-label="原稿期次"  aria-label="原稿期次" value={filtered.includes(selected || '') ? selected : ''} onChange={e => go({ issue: e.target.value })}>
            {!filtered.includes(selected || '') && <option value="" disabled>选择期次</option>}
            {filtered.map(key => <option key={key} value={key}>{key.split('/').pop()?.slice(0, -3)}</option>)}
          </select>
          <span className="ledger-count">{query ? `找到 ${filtered.length} 篇 · ` : null}本栏 {issues.length} 篇 · 共 {data.count} 篇</span>
        </div>
      )}
      {query && <div className="issue-results">
        {filtered.slice(0, 40).map(key => <button key={key} type="button" data-mm-label={'阅读原稿 ' + key}
          aria-pressed={selected === key} onClick={() => go({ issue: key })}>{key.split('/').pop()?.replace(/\.md$/i, '')}</button>)}
        {!filtered.length && <span>没有匹配的原稿。</span>}
        <button type="button" data-mm-label="清空筛选" onClick={() => filter('')}>清空筛选</button>
      </div>}
      {data.incomplete && <p className="notice">部分目录无法读取，列表可能不完整。</p>}
      {data.error ? <p className="notice">{data.error}</p> : !selected ? <p className="notice">暂无可读的本地原稿。</p> : (
        <article key={selected} className="local-report">
          <div className="split"><h1>{title}</h1><Save full item={record} /></div>
          <p className="tip">本地原稿 · {selected} · {md.replace(/\s/g, '').length.toLocaleString()} 字符 · 未核对发布状态</p>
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
