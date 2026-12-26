import { useState } from 'react'
import { useReaderNavigation as useReading } from '../../ui/runtime/client-router'
import { readQuery } from '../../ui/runtime/client-query'
import { useReaderHost } from '../../host'
import type { Attributes } from '../../ui/client/types'
import { dateKey } from '../../ui/model/research/records-shared'
import { Fold, stateName } from '../../ui/components/ResearchParts'
import { DecisionControls, decisionKey, useDecisions } from './decision-controls'
import { query } from './api'
import { selectionStateMeta } from './selection-states'

export function DailyChoices({ onHistory = false }: {onHistory?: boolean}) {
  const suggestions = query<Attributes[]>('suggestions')
  const { sourceId } = useReaderHost()
  const { records } = useDecisions()
  const { selection } = useReading()
  const key = JSON.stringify([sourceId,dateKey(),'daily-skips'])
  const [skips,setSkips] = useState<string[]>(() => JSON.parse(selection?.get(key) || '[]'))
  const toggle = (id: string) => {
    const next = skips.includes(id) ? skips.filter(v => v !== id) : [...skips,id]
    selection?.set(key,JSON.stringify(next))
    setSkips(next)
  }
  const rows = suggestions.map(row => {
    const id = decisionKey({kind:'research',id:row.id,version:row.choiceVersion})
    const current = records.find(r => decisionKey(r) === id)
    return {row, id, answered:!!current && current.action !== 'reset'}
  })
  const answered = rows.filter(row => row.answered).length
  const cards = rows.map(({row,id,answered}, index) => {
    const skipped = !answered && skips.includes(id)
    return <article className="rp-card rp-ask" key={id}>
      <div className="rp-line">
        <small>{String(index + 1).padStart(2,'0')} · 研究问题 · 第 {row.round} 轮</small>
        {answered ? <small>已判断</small> : <button type="button" onClick={() => toggle(id)}>{skipped ? '恢复' : '跳过'}</button>}
      </div>
      <div><h3><a href={row.href}>{row.title} ↗</a></h3>
        <small>{skipped ? '本次跳过，不会记入判断历史。' : row.description || row.status}</small>
      </div>
      {!skipped && <DecisionControls kind="research" id={row.id} title={row.title}
        href={row.href} version={row.choiceVersion} prompt=""/>}
    </article>
  })
  const complete = !!answered && answered === rows.length
  return <section className="rp-today" aria-label="今天需要你判断">
    <div className="rp-line">
      <h2>{complete ? '今日判断已完成' : '今天需要你判断'}</h2>
      <span>{answered} / {rows.length}</span>
      {!onHistory && <a href="/decisions">我的判断 ↗</a>}
    </div>
    {rows.length ? <p className="rp-muted">待判断的研究问题来自近期仍在追查的公开档案。选择保存在本应用。</p> :
      <p className="rp-muted">暂时没有需要优先判断的研究问题。 <a href="/attention">调整关注</a>　<a href="/pitches">选一个题</a></p>}
    {complete ? <details><summary>已保存 · 展开查看或修改</summary>{cards}</details> : cards}
  </section>
}

export function EvidenceList({ items }: { items?: Attributes[] }) {
  if (!items?.length) return null
  return <div className="rp-evidence">{items.map((proof,index) => <div key={index} className="rp-card">
    <div className="rp-line">
      <b>{proof.title}</b>
      <small>{proof.group} · 第 {proof.line} 行 · 摘要 {proof.hash}</small>
      {proof.availableDate && <small>来源可得日 {proof.availableDate}</small>}
    </div>
    {proof.quote && <blockquote>{proof.quote}</blockquote>}
    <div className="rp-line">
      {proof.href && <a href={proof.href}>定位到已核原文 ↗</a>}
      {proof.url && <a href={proof.url}>打开来源网页 ↗</a>}
    </div>
  </div>)}</div>
}

export function SelectionPanel({ selection, compact = false, all = false }: {
  selection: Attributes | null; compact?: boolean; all?: boolean
}) {
  const [expanded,expand] = useState(false)
  const items: Attributes[] = selection?.items || []
  const lookups: Attributes[] = selection?.pendingLookup || []
  const active = items.filter(i => selectionStateMeta(i.state).group !== 'exited')
  const exited = items.filter(i => selectionStateMeta(i.state).group === 'exited')
  const limit = all || expanded ? Infinity : compact ? 4 : 12
  const row = (item: Attributes, index: number) => {
    const meta = selectionStateMeta(item.state)
    return <article className="rp-card" key={index}>
      <div className="rp-line"><b>{meta.label}</b><small>{item.subject}</small>
        {item.pending && <small>待查状态 · {stateName(item.pending.status)}</small>}
        {item.pendingRoundMismatch && <small>原轮次安排，待查已重开</small>}
        {item.libraryRefs?.length > 0 && <small>库内可查 {item.libraryRefs.length} 份旧原件</small>}
      </div>
      <h3>{item.title || item.pending?.title || item.id}</h3>
      {item.reason && <p>{item.reason}</p>}
      <small>{meta.note}</small>
      {item.sources?.length > 0 && !compact && <Fold title="看原文" count={item.sources.length + ' 处'}>
        <EvidenceList items={item.sources}/></Fold>}
      <div className="rp-line">
        {item.pending && <a href={'/research/' + item.pending.id}>查看待查档案 {item.pending.id} ↗</a>}
        {item.judgment && item.judgment_version && <a href={'/research/judgment-' + item.judgment + '?v=' + item.judgment_version}>核对当时判断 ↗</a>}
      </div>
    </article>
  }
  if (compact && !items.length && !lookups.length) return null
  return <section id="selection" className="rp-panel">
    <div className="rp-line">
      <h2>为什么这样选</h2><a href="/decisions">对照我的判断 ↗</a>
      {compact && <a href={'/research?view=board&day=' + selection?.date + '#selection'}>完整选读安排 ↗</a>}
    </div>
    {!items.length && !lookups.length ? <p className="rp-muted">当日暂无公开的选读安排记录。</p> :
      <p className="rp-muted">本轮安排 {active.length} 条 · 待回查 {lookups.length} 条。排期和候选材料仍待核实。</p>}
    {active.slice(0,limit).map(row)}
    {lookups.slice(0,limit).map(item => <article className="rp-card" key={item.pending_id}>
      <b>库内待回查候选 · {item.files.length} 份旧原件</b>
      <p><a href={'/research/' + item.pending_id}>{item.title} ↗</a></p>
      {item.files.map((file: Attributes,i: number) => <div key={i} className="rp-line"><small>{file.title} · {file.hash}</small>
        {file.url && <a href={file.url}>查阅来源 ↗</a>}</div>)}
    </article>)}
    {exited.length > 0 && <details><summary>已退出本轮的安排 · {exited.length}</summary>{exited.map(row)}</details>}
    {(active.length > limit || lookups.length > limit) && <button type="button" onClick={() => expand(true)}>展开全部选读安排</button>}
    {selection?.skipped > 0 && <small>另有 {selection?.skipped} 条记录未能核对，已隐藏。</small>}
  </section>
}

export function TodaySelection({ day }: { day:string }) {
  const selection = query<Attributes | null>('selection',[day])
  return <SelectionPanel key={day} compact selection={selection}/>
}

export function DayFindings({ day, except }: { day:string; except?:string }) {
  const items = query<Attributes[]>('highlights',[day])
  const checked = items.filter(item => item.date === day && item.topic_id !== except && item.evidenceSummary?.verified > 0)
  return <section id="today-findings" className="rp-panel">
    <div className="rp-line"><h2>当日新发现</h2><a href={'/novelty?day=' + day}>查看全部发现 ↗</a></div>
    {checked.length ? checked.slice(0,4).map(item => <article key={item.topic_id} className="rp-card">
      <h3><a href={'/novelty?day=' + day + '&topic=' + encodeURIComponent(item.topic_id)}>{item.title} ↗</a></h3>
      <p>{item.analysis?.whats_new || item.analysis?.what}</p>
      <div className="rp-line"><small>{item.evidenceSummary.hasWarning ? '待重核 · ' : ''}已核引文 {item.evidenceSummary.verified}/{item.evidenceSummary.total}</small>
        <a href={'/research?view=map&day=' + day + '&signal=' + encodeURIComponent(item.topic_id)}>查看关联地图 ↗</a></div>
    </article>) : <p className="rp-muted">{except ? '本期没有更多已核对引文的新发现。' : '当天暂无已核对引文的新发现。'}</p>}
  </section>
}

export function DiscoveryPanel() {
  const source = readQuery<Attributes>('columnSocial.problems', [null,null])
  const items = (source?.items || []).filter((row: Attributes) => row.valid && row.problem_id)
  return <section id="discoveries" className="rp-panel">
    <div className="rp-line"><h2>自主发现与专项研究</h2><a href="/discovery">查看全部交接 ↗</a></div>
    {items.length ? items.slice(0,12).map((row:Attributes) => <article key={row.problem_id} className="rp-card">
      <small>{row.status_label} · {row.decision_label}</small>
      <h3><a href={'/discovery/' + encodeURIComponent(row.problem_id)}>{row.current_question || row.original_question || row.problem_id} ↗</a></h3>
      {row.reason && <p>{row.reason}</p>}
    </article>) : <p className="rp-muted">当前没有可核查的主动发现交接。</p>}
  </section>
}

export function SignalMap({ day, signal, story, item }: { day:string; signal:string; story:string; item:string }) {
  const method = item ? 'mapItem' : story ? 'mapStory' : 'mapSignal'
  const data = query<Attributes | null>(method,item ? [item] : [day,story || signal])
  return <section className="rp-panel">
    <div className="rp-line"><h2>{item ? '文章' : story ? '选读' : '新发现'}与研究的关联</h2><a href="/research?view=map">查看完整研究地图 ↗</a></div>
    {!data ? <p>{item ? '未能找到这篇可公开关联的文章。' : story ? '指定日期没有可核对的这篇选读。' : '指定日期没有可核对的这条发现。'}</p> : <>
      <h3><a href={data.href}>{data.title} ↗</a></h3><p>{data.summary}</p>
      <p className="rp-muted">本条登记了 {data.count} 份原件。仅列出同一原件、同一版本且引文可核对的关联。</p>
      {data.rows.length ? data.rows.map((row:Attributes) => <a className="row" key={row.href} href={row.href}>
        <small>{row.day} · {row.status}</small><h3>{row.title} ↗</h3></a>) : <p>暂未找到以这些原件为依据的问题或判断。</p>}
    </>}
  </section>
}

