import { useEffect, useRef, useState } from 'react'
import { message, useReaderHost } from '../../../host'
import { readQuery } from '../../runtime/client-query'
import { useReaderNavigation } from '../../runtime/client-router'
import {
  auditId, readReviews, saveReview, twoWeekRate, verdicts,
  type Fact, type FactDetail, type LocalReview, type Overview, type Packet, type Saved, type Verdict,
} from './audit'

type DetailProps = { packet: Packet; fact: Fact; saved?: LocalReview; canEdit: boolean; update: (saved: Saved) => void }

function FactEditor({ packet, fact, saved, canEdit, update }: DetailProps) {
  const { call, sourceId = '', notify } = useReaderHost()
  const nav = useReaderNavigation()
  const detail = readQuery<FactDetail | null>('columnStatus.fact',[packet.week,packet.id,fact.id])
  const [verdict, choose] = useState<Verdict | ''>(saved?.verdict || '')
  const [reason, write] = useState(saved?.reason || '')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const mounted = useRef(true)
  const submitting = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  },[])
  if (!detail) return <p className="notice">当前抽查包与所选事实不符。请重新读取后再核对。</p>
  async function save(remove = false) {
    if (!detail || !canEdit || submitting.current || (!remove && !verdict)) return
    submitting.current = true
    setBusy(true)
    fail('')
    try {
      const next = await saveReview(call,sourceId,packet,fact.id,detail,saved,
        remove || !verdict ? null : { reason, verdict }, () => mounted.current)
      if (!mounted.current) return
      update(next)
      notify(remove ? '已撤销本机核对。' : '已保存到本机。')
    } catch (e) {
      if (mounted.current) fail(message(e))
    } finally {
      submitting.current = false
      if (mounted.current) setBusy(false)
    }
  }
  const choiceAllowed = !!verdict && detail.allowed.includes(verdict)
  return <div className="statusDetail">
    {fact.subject && <p>主体　{fact.subject}</p>}
    {fact.time && <p>时间　{fact.time}</p>}
    {fact.conditions.length > 0 && <p>适用条件　{fact.conditions.join('、')}</p>}
    {fact.limitations.length > 0 && <p>限制　{fact.limitations.join('、')}</p>}
    {fact.issues.map((issue,i) => <p key={i} className="statusWarning">提醒　{issue}</p>)}
    {detail.ambiguous ? <p className="notice">本周出现同一编号的不同事实，已隐藏证据并停用记录。</p>
      : <>
        <b>原件定位 · {detail.verified} / {detail.total} 处通过核对</b>
        {detail.total > detail.sources.length && <p className="statusWarning">本页最多核对 64 处原件。</p>}
        {detail.sources.map((source,i) => <div key={i} className="statusExcerpt">
          {source.path && <p className="filePath">{source.path}</p>}
          {source.error ? <p className="statusWarning">{source.error}</p> : <>
            <small>第 {source.line}{source.endLine > source.line ? '–' + source.endLine : ''} 行 · SHA-256 {source.sha256?.slice(0,12)}</small>
            <p>{source.before}<mark>{source.excerpt}</mark>{source.after}</p>
            {source.truncated && <small>长片段仅显示前 1,000 字。</small>}
          </>}
        </div>)}
        {!detail.verified ? <p className="notice">没有可核对的原文片段，只能标记为证据不足。</p>
          : detail.verified < detail.total && <p className="notice">部分原件未通过核对，不能标记为通过。</p>}
        {fact.review && <p>来源记录　{verdicts[fact.review.verdict]} · {fact.review.time.slice(0,10)}　{fact.review.reason}</p>}
        {saved && <p>本机记录　{verdicts[saved.verdict]} · {saved.time.slice(0,10)}　{saved.reason}</p>}
        {(detail.drifted || (saved && saved.fingerprint !== detail.fingerprint)) &&
          <p role="status" className="statusWarning">当前证据与上次核对时不同，请重新判断。</p>}
        {canEdit && detail.allowed.length > 0 && <form onSubmit={event => { event.preventDefault(); void save() }}>
          <fieldset disabled={busy}>
            <legend>本机核对结果</legend>
            <div className="statusControls">{(Object.keys(verdicts) as Verdict[]).map(value =>
              <label key={value}><input type="radio" name="verdict" disabled={!detail.allowed.includes(value)}
                checked={verdict === value} onChange={() => choose(value)} /> {verdicts[value]}</label>)}</div>
            <textarea aria-label="核对原因" placeholder="标为有误或证据不足时，请写明原因" maxLength={500}
              value={reason} onChange={event => write(event.target.value)} />
            <div className="statusControls">
              <button type="submit" disabled={!choiceAllowed || (verdict !== 'pass' && !reason.trim())} data-mm-label="保存本机核对">
                {busy ? '正在保存…' : saved ? '修改本机核对' : '保存本机核对'}</button>
              {saved && <button type="button" data-mm-label="撤销本机核对" onClick={() => void save(true)}>撤销本机核对</button>}
              <small>仅保存在 AgentOS，不会更改来源记录。</small>
            </div>
          </fieldset>
          {error && <p role="alert" className="statusWarning">{error} <button type="button" onClick={() => nav.refresh()}>重新读取</button></p>}
        </form>}
      </>}
  </div>
}

export function FactReview({ week }: { week: string }) {
  const nav = useReaderNavigation()
  const { call, sourceId = '' } = useReaderHost()
  const board = readQuery<Overview>('columnStatus.audit',[week])
  const { packet } = board
  const params = new URLSearchParams(nav.search)
  const selected = params.get('fact') || ''
  const group = params.get('sample') === 'high_risk' ? 'high_risk' : 'random'
  const choices = packet?.preview ? ['all','issues'] : ['all','unreviewed','reviewed','issues']
  const filters: Record<string,string> = { all:'全部', unreviewed:'未核', reviewed:'已核', issues:'有提醒' }
  const filter = choices.find(x => x === params.get('filter')) || 'all'
  const expanded = nav.hash.startsWith('#fact-') || !!selected
  const [saved, update] = useState<Saved>({})
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [retry, reload] = useState(0)
  useEffect(() => {
    let current = true
    update({})
    if (!sourceId) return
    setState('loading')
    readReviews(call,sourceId).then(records => {
      if (current) { update(records); setState('ready') }
    }, () => { if (current) setState('error') })
    return () => { current = false }
  },[call,sourceId,retry])
  function set({ target = 'fact-review', ...values }: Record<string,string>) {
    const query = new URLSearchParams(nav.search)
    for (const [k,v] of Object.entries(values)) {
      if (v) query.set(k,v)
      else query.delete(k)
    }
    nav.replace('/status' + (query.size ? '?' + query : '') + (target ? '#' + target : ''))
  }
  const rows = packet?.rows || []
  const subset = rows.filter(f => f.groups.includes(group))
  const review = (row: Fact) => packet && (saved[auditId(packet,row.id)] || row.review)
  const filtered = subset.filter(f => {
    if (filter === 'issues') return f.ambiguous || f.status !== 'unchecked' || f.issues.length > 0
    if (filter === 'reviewed') return !!review(f)
    if (filter === 'unreviewed') return !review(f)
    return true
  })
  const page = Math.min(Math.max(1,parseInt(params.get('page') || '1',10) || 1),Math.max(Math.ceil(filtered.length / 10),1))
  const shown = filtered.slice((page-1)*10,page*10)
  const random = rows.filter(f => f.groups.includes('random')).length
  const risk = rows.filter(f => f.groups.includes('high_risk')).length
  return <section id="fact-review" className="statusReview" aria-label="每周事实抽查">
    <div className="statusControls">
      <h2>每周事实抽查</h2>
      {expanded && board.weeks.length > 0 && <select aria-label="选择周号" value={packet?.week || week}
        onChange={e => set({week:e.target.value,fact:'',filter:'',page:''})}>
        {board.weeks.map(w => <option key={w.week} value={w.week}>{w.week}{w.preview ? ' · 试取样' : ''}</option>)}
      </select>}
      <button type="button" aria-expanded={expanded} data-mm-label={expanded?'收起抽查':'展开查看抽查'}
        onClick={() => set({fact:'',target:expanded?'':'fact-review'})}>{expanded?'收起':'展开查看'}</button>
    </div>
    {!packet && <p className="muted">{board.error || '当前还没有可用的周度抽查结果。'}</p>}
    {packet && <>
      <p>{packet.week}　{packet.start && packet.end && packet.start + ' 至 ' + packet.end}
        {packet.population !== null && ' · 本周新增 ' + packet.population + ' 条'} · 随机抽查 {random} 条 · 高风险 {risk} 条</p>
      {packet.preview && <p>试取样，仅供查看。</p>}
      {packet.status === 'partial' && <p className="statusWarning">部分数据，未覆盖整周。{packet.missing.join('、')}</p>}
      {!packet.preview && <p className="muted">{twoWeekRate(board.comparison,saved)}</p>}
      {expanded && <>
        {packet.notes.length > 0 && <details className="laterIssues">
          <summary>抽样说明与限制</summary>{packet.notes.map((note,i)=><p key={i}>{note}</p>)}
        </details>}
        {state === 'error' && <p role="alert" className="statusWarning">未能读取本机核对记录，当前只显示来源记录。
          <button type="button" onClick={() => reload(n=>n+1)}>重试</button></p>}
        <div className="statusControls" aria-label="抽查分组">
          {['random','high_risk'].map(k => <button key={k} type="button" aria-pressed={group===k}
            onClick={() => set({sample:k,fact:'',page:''})}>{k==='random'?'随机抽查':'高风险'} {k==='random'?random:risk}</button>)}
          <select aria-label="核对状态" value={filter} onChange={e => set({filter:e.target.value,fact:'',page:''})}>
            {choices.map(k => <option key={k} value={k}>{filters[k]}</option>)}
          </select>
          <span>已核 {subset.filter(review).length} / {subset.length}</span>
        </div>
        {!filtered.length && <p className="muted">这个分组下没有符合条件的事实。</p>}
        {shown.map(row => {
          const checked = review(row)
          const open = selected === row.id
          const id = 'fact-' + row.id
          const local = saved[auditId(packet,row.id)]
          return <article id={id} className="statusFact" key={row.id}>
            <button type="button" aria-expanded={open} className="statusFactToggle"
              onClick={() => set({fact:open?'':row.id,target:id})}>
              <small>{row.lane==='wiki'?'知识库':'采集'} · {checked ? (local?'本机已核 · ':'来源已核 · ') + verdicts[checked.verdict] : '未核'}
                {row.ambiguous ? ' · 同号冲突' : row.issues.length || row.status!=='unchecked' ? ' · 有提醒' : ''} · {row.count} 处原件 {open?'−':'＋'}</small>
              <strong>{row.statement || '未登记事实表述'}</strong>
            </button>
            {open && <FactEditor key={packet.id + row.id + (local?.time || '')} packet={packet} fact={row} saved={local}
              canEdit={state==='ready' && !packet.preview && !!sourceId} update={update}/>}
          </article>
        })}
        {filtered.length>10 && <div className="statusControls">
          <button type="button" disabled={page<=1} onClick={() => set({page:String(page-1),fact:''})}>上一页</button>
          <span>{page} / {Math.ceil(filtered.length/10)}</span>
          <button type="button" disabled={page*10>=filtered.length} onClick={() => set({page:String(page+1),fact:''})}>下一页</button>
        </div>}
      </>}
    </>}
  </section>
}
