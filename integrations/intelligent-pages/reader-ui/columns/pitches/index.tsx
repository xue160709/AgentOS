import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { Bookmark, Search } from 'lucide-react'
import { LocalForm } from '../../../writing-ui/writing/ui/Controls'
import { useReaderHost } from '../../host'
import { labels, href, route, shortItem } from '../../shared/catalog.js'
import { Save } from '../../ui/components/DeskTools'
import { Section } from '../../ui/components/Section'
import { LibraryLinks } from '../../ui/links/LibraryLinks'
import { readQuery } from '../../ui/runtime/client-query'
import { useReaderNavigation } from '../../ui/runtime/client-router'
import { StudyLinks } from '../hci/Related'
import { useDecisions } from '../research/decision-controls'
import { useLocalStore } from '../research/local-store'
import { PitchPanel, PitchReceipt } from './PitchActions'
import { lanes, pitchOverlay, prepSchema, type Action, type Pitch, type PitchList } from './model'

function Filters({ page }: { page: PitchList }) {
  const nav = useReaderNavigation()
  const [q, change] = useState(page.q)
  const search = (delta: { day?: string; group?: string; q?: string }) => nav.replace(href('/pitches', {
    state: page.state === 'inbox' ? 'pool' : page.state,
    day: page.day, group: page.group, q: q.trim(), ...delta,
  }))
  const placeholder = page.state === 'inbox' ? '搜索全部待选的标题、栏目或开场' : '搜索标题、栏目或开场'
  return <div className="ledger-tools pitch-filter">
    <LocalForm role="search" aria-label="搜索选题" onSubmit={() => search({})}>
      <input type="search" data-mm-label={placeholder} aria-label={placeholder} placeholder={placeholder}
        value={q} maxLength={120} onChange={event => change(event.currentTarget.value)} />
      <button data-mm-label="搜索选题" aria-label="搜索选题" type="submit"><Search size={15} aria-hidden /></button>
    </LocalForm>
    <select aria-label="选择栏目" data-mm-label="选择栏目" value={page.group}
      onChange={event => search({group:event.currentTarget.value})}>
      <option value="">全部栏目</option>
      {page.group && !page.groups.some(g => g.grp === page.group) && <option value={page.group}>{page.group}</option>}
      {page.groups.map(({grp,n}) => <option key={grp} value={grp}>{grp} · {n}</option>)}
    </select>
    <input type="date" aria-label="选题日期" data-mm-label="选题日期" value={page.day}
      onChange={event => search({ day: event.currentTarget.value, group: '' })} />
    {(page.q || page.group || page.day) && <a data-mm-label="清除筛选" href={href('/pitches',{state:page.state})}>清除筛选</a>}
    <span className="ledger-count">共 {page.count} 题</span>
  </div>
}

export default function Pitches({ url }: { url: URL }) {
  const { sourceId } = useReaderHost()
  return <Section kind="pitch" compact>
    <PitchesPage key={sourceId} url={url} />
  </Section>
}

function PitchesPage({ url }: { url: URL }) {
  const nav = useReaderNavigation()
  const { sourceSelector } = useReaderHost()
  const decisions = useDecisions()
  const prep = useLocalStore(prepSchema)
  const local = useMemo(() => pitchOverlay(decisions.records, prep.data.notes), [decisions.records, prep.data.notes])
  const overlay = useDeferredValue(local)
  const [saved, show] = useState<{action: Action; row: Pitch; event: string}>()
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => show(undefined), 9000)
    return () => clearTimeout(timer)
  }, [saved])
  const params = url.searchParams
  const page = readQuery<PitchList>('columnPitches.browse', [{
    state: params.get('state') || 'inbox', day: params.get('day') || '', group: params.get('group') || '',
    page: params.get('page') || '1', q: params.get('q')?.slice(0,120) || '', ...overlay,
  }])
  const { state, counts, page: current, pages } = page
  const pagePath = (number: number) => href('/pitches', {
    state, q: page.q, group: page.group, day: page.day, page: number > 1 ? number : '',
  })
  return <div className="pitch-page" aria-busy={local !== overlay}>
    <nav className="localNav" aria-label="选题栏目">
      {nav.hasOrigin && <button type="button" data-reader-back data-mm-label={nav.returnLabel || '返回'}
        onClick={() => nav.goBack('/pitches')}>← {nav.returnLabel || '返回'}</button>}
      {lanes.map(([key,name]) => {
        const to = href('/pitches',{state:key,q:page.q})
        return <a key={key} href={to} data-mm-label={name} aria-current={state === key ? 'page' : undefined}
          onClick={event => { event.preventDefault(); show(undefined); nav.replace(to) }}>
          {name}<small>{counts[key]}</small>
        </a>
      })}
      {sourceSelector}
    </nav>
    <div className="pitch-intro">
      <h1>选题</h1>
      <a data-mm-label="书桌收藏" href="/desk?view=saved"><Bookmark size={14} aria-hidden />书桌收藏</a>
      <a data-mm-label="选题库" href="/library/topic">选题库</a>
      <a data-mm-label="创新侧写" href="/library/innovation">创新侧写</a>
      <a data-mm-label="每周选题" href="/library/weekly">每周选题</a>
      <a data-mm-label="我的判断" href="/decisions?kind=pitch">我的判断</a>
    </div>
    <p className="pitch-note">判断与手记保存在 AgentOS。选中题目后，可自行整理原件、反例和待核实的问题。</p>
    {saved && decisions.records.find(r => r.kind === 'pitch' && r.id === saved.row.id)?.event === saved.event && <PitchReceipt saved={saved} close={() => show(undefined)} />}
    {(decisions.error || prep.error) && <p role="alert">
      {decisions.error || prep.error} 当前只显示能读取的记录。
      <button type="button" data-mm-label="重新读取本地记录" onClick={() => {
        void decisions.reload()
        void prep.reload()
      }}>重新读取</button>
    </p>}
    {!page.available ? <div className="notice">当前资料中没有可用的阅读站索引，请检查关联目录后重新读取。
      <button data-mm-label="重新读取选题" type="button" onClick={nav.refresh}>重新读取</button>
    </div> : <>
      {state === 'inbox' && <p className="pitch-note">近七天最多选六个题，同题跟进只占一席。　
        <a data-mm-label="浏览全部待选" href="/pitches?state=pool">浏览全部待选 ↗</a></p>}
      <Filters key={url.search} page={page} />
      {page.rows.map(row => <article className="pitch-row" key={row.fingerprint}>
        <div className="pitch-head">
          <div>
            <div className="pitch-meta">
              {[labels[row.kind],row.grp,row.code,row.day].filter(Boolean).filter((v,i,a) => a.indexOf(v) === i).join(' · ')}
              {row.packet && <span>来源已有备料</span>}
              {prep.data.notes.some(n => n.id === row.id) && <span>已整理</span>}
            </div>
            <h2><a data-mm-label={row.title || row.id} href={route(row.id)}>{row.title || row.id} ↗</a></h2>
          </div>
          <Save item={shortItem(row)} />
        </div>
        {row.lead && <p>{row.lead}</p>}
        {row.ask && row.ask !== row.lead && <p className="pitch-note">核心追问　{row.ask}</p>}
        <PitchPanel row={row} lane={state} mode="list" receipt={(action, item, event) => {
          show({ action, row: item, event })
        }} />
        <div className="pitch-connections">
          <StudyLinks id={row.id} kind={row.kind} />
          <LibraryLinks compact target={{space:'read',id:row.id,title:row.title}} />
        </div>
      </article>)}
      {!page.rows.length && <div className="pitch-empty">
        {page.q || page.day || page.group ? '没有符合当前筛选条件的选题。' :
          state === 'prep' ? '还没有备料。展开选题下的「整理备料」即可添加原文摘录或核实计划。' :
          state === 'inbox' ? '近七天没有待选的推荐题。' : '这一栏暂时没有选题。'}
        {state === 'pool' ? <a data-mm-label="回到推荐" href="/pitches">回到推荐 →</a>
          : <a data-mm-label="看看全部待选" href="/pitches?state=pool">看看全部待选 →</a>}
      </div>}
      {pages > 1 && <nav className="pitch-pager" aria-label="选题分页">
        {current > 1 && <a data-mm-label="选题上一页" href={pagePath(current - 1)}>← 上一页</a>}
        <span>第 {current} / {pages} 页</span>
        {current < pages && <a data-mm-label="选题下一页" href={pagePath(current + 1)}>下一页 →</a>}
      </nav>}
    </>}
  </div>
}
