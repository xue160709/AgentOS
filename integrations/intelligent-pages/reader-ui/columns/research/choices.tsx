import { useEffect, useRef, useState } from 'react'
import type { Attributes } from '../../ui/client/types'
import { useReaderHost, message } from '../../host'
import { useReaderNavigation } from '../../ui/runtime/client-router'
import { LibraryLinks } from '../../ui/links/LibraryLinks'
import { LocalForm } from '../../../writing-ui/writing/ui/Controls'
import { DecisionControls, decisionKey, decisionLabel, useDecisions, type LocalDecision, type DecisionInput } from './decision-controls'
import { localId, useLocalExport } from './local-store'
import { DailyChoices } from './daily'
import { selectionStateMeta } from './selection-states'
import { query } from './api'

export interface Choice {
  event:string; id:string; title:string; kind:string; action:string; at:string; link:string; reason:string
  current:boolean; effects:string[]; version?:string | number
}
type Row = Choice & {origin:'source'|'local'}
const kinds: Record<string,string> = {
  research:'研究问题',interest:'阅读偏好',stance:'研究判断',future:'未来方向',follow:'关注',pitch:'选题',
  try:'机会',source:'采集来源',headline:'标题',opening:'开头',proof:'论证',
}
const names = (kind:string) => Object.hasOwn(kinds,kind) ? kinds[kind] : kind
const filters: Record<string,(row:Row) => boolean> = {
  all:() => true,
  active:r => r.current && r.action !== 'reset',
  executed:r => r.origin === 'source' && !!r.effects.length,
  pending:r => r.origin === 'source' && r.current && !r.effects.length && r.action !== 'reset',
  superseded:r => !r.current,
  local:r => r.origin === 'local',
  revoked:r => r.action === 'reset',
  completed:r => r.kind === 'pitch' && r.action === 'done',
}
const filterNames: Record<string,string> = {
  all:'全部操作', active:'当前选择', executed:'已有回执', pending:'等待下一轮', superseded:'已被替代',
  local:'本机记录', revoked:'已撤销', completed:'选题完成',
}
const alias:Record<string,string> = {waiting:'pending',seen:'executed',replaced:'superseded'}
const at = (value:string) => Number.isFinite(Date.parse(value)) ?
  new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}) : '时间待核'
const PAGE_SIZE = 12
function version(row:Pick<Choice,'version'>) {
  if (row.version == null) return ''
  const v = String(row.version)
  const round = /^r(\d+)-e(\d+)$/.exec(v)
  return round ? '第 ' + round[1] + ' 轮 · ' + round[2] + ' 次进展' :
    /^[0-9]+$/.test(v) ? '第 ' + v + ' 版' : '版本 ' + v.slice(0,12)
}

export function timeline(source: Choice[], local: LocalDecision[]): Row[] {
  const seen = new Set<string>()
  const desktop: Row[] = local.map(row => {
    const key = decisionKey(row)
    const current = !seen.has(key)
    seen.add(key)
    return {...row,origin:'local',current,effects:[]}
  })
  // Source receipts are attached only to source events, even for the same
  // target and version. A local override cannot change the source's verdict.
  const remote: Row[] = source.map(row => ({...row,origin:'source'}))
  return [...desktop,...remote].sort((a,b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
}

function stateName(row: Row) {
  if (!row.current) return '已被替代'
  if (row.action === 'reset') return '已撤销'
  if (row.origin === 'local') return '本机当前选择'
  return row.effects.length ? '已有执行回执' : '等待下一轮'
}

function NewDecision({ finish, close }: {finish:(event:string) => void; close:() => void}) {
  const { ready, busy, save } = useDecisions()
  const [kind,setKind] = useState('stance')
  const [action,setAction] = useState<DecisionInput['action']>('yes')
  const [title,setTitle] = useState('')
  const [reason,setReason] = useState('')
  const [failure,fail] = useState('')
  const request = useRef<{body:string; event:string; id:string} | null>(null)
  const writing = useRef(false)
  async function submit() {
    if (!ready || busy || writing.current) return
    if (!title.trim()) { fail('请填写判断标题。'); return }
    const input = {title:title.trim(), reason, kind, action, link:''}
    const body = JSON.stringify(input)
    if (request.current?.body !== body) request.current = { body,event:localId(),id:localId() }
    writing.current = true
    try {
      const result = await save({...input,id:request.current.id},request.current.event)
      finish(result.event)
    } catch (e) { fail('未保存。' + message(e) + ' 请重试。') }
    finally { writing.current = false }
  }
  return <LocalForm className="rp-panel rd-create" onSubmit={e => { e.preventDefault(); void submit() }}>
    <h2>新增判断</h2>
    <label>标题<input value={title} onChange={e => setTitle(e.target.value)} maxLength={400} required
      placeholder="输入判断的主题或结论"/></label>
    <div className="rp-line">
      <label>类别<select value={kind} onChange={e => setKind(e.target.value)}>
        {Object.entries(kinds).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>我的选择<select value={action} onChange={e => setAction(e.target.value as DecisionInput['action'])}>
        {['yes','no','done','known','miss'].map(key => <option key={key} value={key}>{decisionLabel(kind,key)}</option>)}
      </select></label>
    </div>
    <label>判断理由<textarea rows={3} maxLength={2000} placeholder="选填" value={reason} onChange={e => setReason(e.target.value)}/></label>
    {failure && <p role="alert">{failure}</p>}
    <div className="rp-line">
      <button type="submit" disabled={!ready || busy}>{busy ? '正在保存…' : failure ? '重试保存' : '保存到本机'}</button>
      <button type="button" onClick={close} disabled={busy}>取消</button>
    </div>
  </LocalForm>
}

function ResearchFeedback({ row }: {row:Row}) {
  const result = query<Attributes | null>('feedback',[row.event])
  const changes: Attributes[] = result ? [
    ...result.records.map((r:Attributes) => ({...r,section:'进展回执'})),
    ...result.schedule.map((r:Attributes) => ({...r,section:'选读 · ' + selectionStateMeta(r.state).label})),
    ...result.board.map((r:Attributes) => ({...r,section:'研究板'})),
  ] : []
  return <section className="rp-card">
    <h3>判断后的研究进展</h3>
    {result?.note && <p>{result.note}</p>}
    {changes.length ? <>
      <p className="rp-muted">按版本或轮次和记录时间核对。同期进展不一定由这次选择触发。</p>
      {changes.map((r,i) => <p key={i}><small>{r.day} · {r.section} </small>
        <a href={r.href}>{r.title} ↗</a> {r.count > 0 && <small>已核依据 {r.verified} / {r.count}</small>}</p>)}
    </> : <p className="rp-muted">还没有可核对的关联回执。</p>}
  </section>
}

function Metadata({row}: {row: Row}) {
  return <div className="rp-line"><small>{row.origin === 'source' ? '来源系统' : '本机'} · {names(row.kind)}</small>
    <small>{version(row)}</small><strong>{decisionLabel(row.kind,row.action)}</strong><small>{stateName(row)}</small></div>
}

function Record({ row, rows, select }: { row:Row; rows:Row[]; select:(r:Row) => void }) {
  const related = rows.filter(r => decisionKey(r) === decisionKey(row))
  const current = related.find(r => r.origin === 'local' && r.current) || row
  const claim = row.kind === 'stance' && typeof row.version === 'number' && row.link.startsWith('/research/judgment-' + row.id + '?')
  const question = row.kind === 'research' && /^q-\d{8}-\d+$/.test(row.id)
  return <article className="rd-detail" id="decision" aria-label="判断详情">
    <Metadata row={row}/>
    <h2>{row.link ? <a href={row.link}>{row.title} ↗</a> : row.title}</h2>
    <small>{at(row.at)} · 记录 {row.event}</small>
    <p>{row.reason || '未填写判断理由。'}</p>
    {claim && <LibraryLinks compact target={{space:'claim',id:row.id,version:Number(row.version)}}/>}
    {question && <LibraryLinks compact target={{space:'question',id:row.id}}/>}
    <div className="rp-card">
      {row.origin === 'local' ? <small>本机记录没有来源系统的执行回执。</small> :
        <><h3>来源执行反馈</h3>
          {row.effects.length ? row.effects.map((text,i) => <p key={i}>{text}</p>) :
            <p className="rp-muted">暂时没有执行记录。</p>}</>}
    </div>
    {row.origin === 'source' && ['research','stance'].includes(row.kind) && row.action !== 'reset' &&
      <ResearchFeedback row={row}/>}
    <section className="rp-card">
      <h3>调整本机选择</h3>
      {current !== row && <p className="rp-muted">正在查看历史记录。下方展示此版本的最新本机选择。</p>}
      <DecisionControls kind={current.kind} id={current.id} title={current.title} href={current.link}
        version={current.version}/>
    </section>
    <section className="rp-card">
      <h3>同一对象和版本的操作 · {related.length}</h3>
      {related.map(r => <button className="rd-version" type="button" key={r.origin + r.event}
        aria-pressed={r === row} onClick={() => select(r)}>
        {at(r.at)}　{r.origin === 'local' ? '本机' : '来源'} · {decisionLabel(r.kind,r.action)}
        {r.reason && <small>　{r.reason}</small>}
      </button>)}
    </section>
  </article>
}

export default function DecisionsPage({ url }: { url: URL }) {
  const nav = useReaderNavigation()
  const { sourceId, sourceSelector } = useReaderHost()
  const { records, ready, error, reload } = useDecisions()
  const exportFile = useLocalExport()
  const source = query<Choice[]>('history')
  const all = timeline(source,records)
  const params = url.searchParams
  const kind = params.get('kind') || params.get('group') || ''
  const requested = params.get('status') || params.get('state') || ''
  const status = Object.hasOwn(alias,requested) ? alias[requested] : Object.hasOwn(filters,requested) ? requested : 'all'
  const q = params.get('q') || ''
  const [input,setInput] = useState(q)
  useEffect(() => { setInput(q) },[q])
  const [creating,create] = useState(false)
  const event = params.get('event')
  const id = params.get('id')
  const landing = !event && !id && !q && !kind && status === 'all' && !params.has('page')
  const match = all.filter(r => (!kind || kind === 'all' || r.kind === kind) &&
    [r.title,r.reason,r.id,r.event,names(r.kind),decisionLabel(r.kind,r.action),...r.effects]
      .join(' ').toLowerCase().includes(q.trim().toLowerCase()))
  const list = match.filter(filters[status])
  const found = event ? list.find(r => r.event === event && (!params.has('origin') || r.origin === params.get('origin')))
    : id ? list.find(r => r.id === id) : undefined
  const pages = Math.max(1,Math.ceil(list.length/PAGE_SIZE))
  const page = found ? Math.floor(list.indexOf(found)/PAGE_SIZE) + 1 :
    Math.min(pages,Math.max(1,parseInt(params.get('page') || '1',10) || 1))
  const visible = list.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE)
  const selected = event || id ? found : visible[0]
  function go(options:Record<string,string>,anchor = 'history') {
    const next = new URLSearchParams({kind:kind === 'all' ? '' : kind,q,status:status === 'all' ? '' : status,...options})
    for (const [k,v] of [...next]) if (!v) next.delete(k)
    nav.push('/decisions' + (next.size ? '?' + next : '') + '#' + anchor)
  }
  const select = (r:Row) => go({event:r.event,origin:r.origin,kind:'',q:'',status:''},'decision')
  function download() {
    const md = records.map(r => ['## ' + r.title, names(r.kind) + ' · ' + decisionLabel(r.kind,r.action) + ' ' + version(r),
      r.at, r.reason, r.link, '记录 ' + r.event].filter(Boolean).join('\n\n')).join('\n\n')
    void exportFile('我的判断','# 我的判断\n\n本机 AgentOS 记录，未发送到来源系统。\n\n' + md)
  }
  return <div className="rd-shell">
    <header className="rp-line"><h1>我的判断</h1>{sourceSelector}
      <button className="solid" type="button" onClick={() => create(!creating)} aria-expanded={creating}>
        {creating ? '收起表单' : '新增判断'}</button>
      <button type="button" disabled={!records.length} onClick={download}>导出本机判断</button>
    </header>
    <p className="rp-muted">判断保存在本机 AgentOS。开启共享书桌时，关联栏目可查看记录。这里的改选和撤销不会改变来源系统。</p>
    <nav className="rp-line" aria-label="研究与写作">
      <a href="/research?view=board">多学科研究 ↗</a><a href="/research?view=board#selection">选读安排 ↗</a>
      <a href="/attention">调整关注 ↗</a><a href="/pitches?state=prep">查看备料 ↗</a>
      <a href="/desk?view=participation">参与进度 ↗</a>
    </nav>
    {error ? <p role="alert">{error} <button type="button" onClick={() => void reload()}>重新读取本机判断</button></p> :
      !ready && <small role="status">正在读取本机判断…</small>}
    {creating && <NewDecision key={sourceId} close={() => create(false)} finish={event => {
      create(false); nav.push('/decisions?event=' + encodeURIComponent(event) + '&origin=local#decision')
    }}/>}
    {landing && <DailyChoices onHistory/>}
    <section className="rp-panel rd-history" id="history">
      <h2>判断记录</h2>
      <LocalForm className="rp-line" role="search" onSubmit={e => {e.preventDefault();go({q:input.trim()})}}>
        <input type="search" aria-label="关键词搜索判断" value={input} maxLength={200}
          placeholder="按对象、标题、理由或回执查找" onChange={e => setInput(e.target.value)}/>
        <button type="submit">搜索</button>
        <select aria-label="判断类别" value={kind} onChange={e => go({kind:e.target.value})}>
          <option value="">全部类别</option>
          {[...new Set([...Object.keys(kinds),...all.map(row => row.kind)])].map(k => <option key={k} value={k}>{names(k)}</option>)}
        </select>
        {!landing && <a href="/decisions#history">重置筛选</a>}
      </LocalForm>
      <div className="rp-line rd-filters" aria-label="判断状态统计">
        {Object.entries(filterNames).map(([id,label]) => <button type="button" aria-pressed={id === status} key={id}
          onClick={() => go({status:id === 'all' ? '' : id})}>{label}　{match.filter(filters[id]).length}</button>)}
      </div>
      <div className="rd-columns">
        <div aria-label="判断记录列表">
          {!visible.length && <p>{all.length ? '没有符合筛选条件的记录。' : '暂无判断记录。可以先选择一个感兴趣的问题，或新增判断。'}</p>}
          {visible.map(r => <button type="button" className="rd-row" key={r.origin + r.event} aria-pressed={r === selected}
            onClick={() => go({event:r.event,origin:r.origin},'decision')}>
            <Metadata row={r}/><b>{r.title}</b>
            <small>{at(r.at)}　{r.reason}</small>
          </button>)}
          {pages > 1 && <nav className="rp-line" aria-label="判断列表分页">
            <button type="button" disabled={page <= 1} onClick={() => go({page:String(page-1)})}>上一页</button>
            <span>{page} / {pages} 页 · {list.length} 条</span>
            <button type="button" disabled={page >= pages} onClick={() => go({page:String(page+1)})}>下一页</button>
          </nav>}
        </div>
        {selected ? <Record key={selected.origin + selected.event} row={selected} rows={all} select={select}/> :
          (event || id) && ready && <p role="status">当前来源或筛选范围内未找到这条判断。<a href="/decisions">返回全部判断</a></p>}
      </div>
    </section>
  </div>
}

