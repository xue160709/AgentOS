import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { checkedCall, message, useReaderHost } from '../../host'
import { decodeStructured } from '../../runtime/structured-wire.js'
import { localId, useLocalStore } from '../research/local-store'
import { useDecisions } from '../research/decision-controls'
import { activeSources, changeSource, lastSourceEvent, formats, isLinkFormat, sourceSchema, sourceText, type Format, type Source } from './source-store'
import './sources.css'

export type RegisteredSource = {configId:string; format:Format; enabled:boolean; pending?:string; expires?:string}
type Draft = {source:Source; expected:string; create:boolean; reset:boolean; suspended:boolean}
type Context = {
  rows:Map<string,Source>; ready:boolean; paused:Set<string>
  start:(row:Source,mode?:'new'|'edit'|'toggle'|'reset',suspended?:boolean)=>void
}
const Ledger = createContext<Context|null>(null)

export function SourceAction({item,text,label}:{item:RegisteredSource; text:string; label:string}) {
  const ledger = useContext(Ledger)
  if (!ledger || !text || !item.configId) return null
  const override = ledger.rows.get(item.configId)
  const row:Source = override || {id:item.configId,text,label,format:item.format,enabled:item.enabled,mode:'daily'}
  const paused = !!item.pending && ledger.paused.has(item.pending)
  return <div className="social-source-action">
    {item.expires && <small>有效至 {item.expires}</small>}
    {item.pending && <a href={'/research/'+item.pending}>{paused?'随研究暂停':'相关问题'}</a>}
    {override && <small>本机{row.enabled?'保留':'暂停'} · {row.text}</small>}
    <button type="button" disabled={!ledger.ready} onClick={()=>ledger.start(row,'edit',paused)}>调整</button>
    <button type="button" disabled={!ledger.ready || paused} onClick={()=>ledger.start(row,'toggle')}>{row.enabled?'暂停':'恢复'}</button>
    {override && <button type="button" disabled={!ledger.ready} onClick={()=>ledger.start(row,'reset')}>恢复原设置</button>}
  </div>
}

export function SourceManager({links,children}:{links:boolean; children:ReactNode}) {
  const {call,notify} = useReaderHost()
  const store = useLocalStore(sourceSchema)
  const {records} = useDecisions()
  const paused = new Set<string>()
  for (const r of records.slice().reverse()) if (r.kind==='research') {
    if (r.action==='no') paused.add(r.id)
    else paused.delete(r.id)
  }
  const [draft,setDraft] = useState<Draft|null>(null)
  const [search,setSearch] = useState('')
  const [reason,setReason] = useState('')
  const [error,setError] = useState('')
  const [saving,setSaving] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const savingRef = useRef(false)
  useEffect(()=>{
    if (draft && !dialog.current?.open) dialog.current?.showModal()
    else if (!draft) dialog.current?.close()
  },[draft])
  const rows = activeSources(store.data)
  const ready = store.ready && !store.busy && !saving
  const history = store.data.entries.filter(r=>isLinkFormat(r.format)===links)
  const filtered = [...rows.values()].reverse().filter(r=>isLinkFormat(r.format)===links &&
    [r.label,r.text,formats[r.format],r.enabled?'保留':'暂停'].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const start:Context['start'] = (source,mode='edit',suspended=false)=>{
    const expected = lastSourceEvent(store.data,source.id)?.event||''
    setDraft({source:{...source,enabled:mode==='toggle'?!source.enabled:source.enabled},expected,
      create:mode==='new',reset:mode==='reset',suspended})
    setReason('')
    setError('')
  }
  function edit(fields:Partial<Source>) {
    if (draft) setDraft({...draft,source:{...draft.source,...fields}})
  }
  async function save() {
    if (!draft || !ready || savingRef.current) return
    savingRef.current = true
    setError('')
    setSaving(true)
    try {
      const {source,reset,expected} = draft
      if (!reset) {
        const {format,id}=source
        const text = sourceText(format,source.text)
        const result = await checkedCall(call,'readerQuery',{method:'columnSocial.attention.sourceCheck',args:[{format,id,text}]})
        const check = decodeStructured(result.wire) as {stale:boolean;duplicate:boolean}
        if (!check || typeof check.stale!=='boolean' || typeof check.duplicate!=='boolean') throw Error('来源信息暂不可核对，请稍后重试。')
        if (check.stale) throw Error('登记来源已经变化，请先恢复原设置，再重新核对。')
        if (source.enabled && check.duplicate) throw Error('同一渠道已有此项，请搜索后调整原有记录。')
      }
      await store.update(data=>changeSource(data,source,expected,reason,reset))
      setDraft(null)
      notify(reset?'已撤销本机设置':'已保存到本机来源清单')
    } catch (e) {setError(message(e))}
    finally {setSaving(false);savingRef.current=false}
  }
  const source=draft?.source
  const isUrl = source && isLinkFormat(source.format)
  return <Ledger.Provider value={{rows,ready,paused,start}}>
    <section className="social-source-manager" aria-label="本机来源清单">
      <div className="social-source-heading">
        <h2>{links?'订阅源与网页':'检索词'} · 本机设置</h2>
        <button type="button" disabled={!ready} onClick={()=>start({id:localId(),format:links?'rss':'web',
          text:'',label:'',mode:links?'once':'daily',enabled:true},'new')}>{links?'添加来源':'添加关键词'}</button>
      </div>
      <p>这里保存跟踪意向。下方列出资料库原有配置，调整只在本机生效，不会发起采集或改动资料库。</p>
      {store.error && <div role="alert">{store.error} <button type="button" onClick={()=>void store.reload()}>重新读取</button></div>}
      {history.length>0 && <>
        <input type="search" aria-label="筛选本机设置" placeholder="搜索名称、渠道或状态" value={search} onChange={e=>setSearch(e.target.value)}/>
        {filtered.map(row=><div className="social-source-line" key={row.id}>
          <div><small>{formats[row.format]} · {row.enabled?'保留':'暂停'} {row.format==='url'&&(row.mode==='once'?'· 单次收录':'· 每天跟踪')}</small>
            <div><strong>{row.label}</strong> {row.text}</div></div>
          <div className="social-source-action">
            <button type="button" disabled={!ready} onClick={()=>start(row)}>调整</button>
            <button type="button" disabled={!ready} onClick={()=>start(row,'toggle')}>{row.enabled?'暂停':'恢复'}</button>
            <button type="button" disabled={!ready} onClick={()=>start(row,'reset')}>{row.id.startsWith('cfg-')?'恢复原设置':'移除'}</button>
          </div>
        </div>)}
        {!filtered.length && <p>没有匹配的本机设置。</p>}
        <details><summary>查看更改记录 · {history.length}</summary>
          {history.slice().reverse().map(row=><p key={row.event}>
            <time dateTime={row.at}>{new Date(row.at).toLocaleString('zh-CN')}</time>　{row.reset?'撤销':row.enabled?'保留':'暂停'} · {formats[row.format]} · {row.text} {row.reason&&' · '+row.reason}
          </p>)}
        </details>
      </>}
      <dialog ref={dialog} aria-labelledby="social-source-title" onCancel={e=>{e.preventDefault(); if (!saving) setDraft(null)}}>
        {draft && source && <form onSubmit={e=>{e.preventDefault();void save()}}>
          <h2 id="social-source-title">{draft.reset?'撤销本机设置':draft.create?'添加来源':'调整来源'}</h2>
          <fieldset disabled={saving}>
            {draft.reset ? <p>撤销对「{source.label||source.text}」的本机设置。历史记录会保留。</p> : <>
              <label>渠道<select value={source.format} disabled={!draft.create} onChange={e=>edit({format:e.target.value as Format})}>
                {(Object.keys(formats) as Format[]).filter(k=>isLinkFormat(k)===links && (k!=='section'||!draft.create)).map(k=>
                  <option key={k} value={k}>{formats[k]}</option>)}
              </select></label>
              <label>名称（可选）<input value={source.label} maxLength={100} onChange={e=>edit({label:e.target.value})}/></label>
              <label>{isUrl?'公开网址':'检索内容'}<input value={source.text} required maxLength={isUrl?2000:220}
                type={isUrl?'url':'text'} placeholder={isUrl?'https://…':source.format==='arxiv'?'cat:cs.AI':'输入关键词'}
                onChange={e=>edit({text:e.target.value})}/></label>
              {source.format==='url' && <label>跟踪方式<select value={source.mode} onChange={e=>edit({mode:e.target.value==='daily'?'daily':'once'})}>
                <option value="once">单次收录</option><option value="daily">每天跟踪</option>
              </select></label>}
              {draft.suspended && <p>相关研究已暂停。保存本机设置不会恢复该研究。</p>}
              <label><input type="checkbox" checked={source.enabled} onChange={e=>edit({enabled:e.target.checked})}/> 保留在本机清单</label>
            </>}
            <label>原因（可选）<input maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
            {error && <p role="alert">{error}</p>}
            <div className="social-source-action"><button type="button" onClick={()=>setDraft(null)}>取消</button>
              <button type="submit" disabled={!ready}>{saving?'正在核对…':draft.reset?'确认撤销':'保存到本机'}</button>
            </div>
          </fieldset>
        </form>}
      </dialog>
    </section>
    {children}
  </Ledger.Provider>
}
