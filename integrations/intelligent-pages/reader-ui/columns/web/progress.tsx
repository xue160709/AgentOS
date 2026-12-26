import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { checkedCall, useReaderHost } from '../../host'
import { useReaderNavigation } from '../../ui/runtime/client-router'
import { route } from '../../shared/catalog.js'

type Row = { id: string; title: string }
type Progress = { done: string[]; last?: Row & { y: number; open: boolean } }
const Context = createContext<{ data?: Progress; save: (update: (data: Progress) => Progress) => void }>({save:()=>{}})

export function ProgressProvider({children}: {children: ReactNode}) {
  const {call, sourceId, notify}=useReaderHost()
  const key='deep.'+sourceId?.slice(-100)
  const [data,set]=useState<Progress>()
  const current=useRef<Progress | undefined>(undefined)
  const failed=()=>notify('未能保存深读进度，请重新打开后再试。')
  useEffect(()=>{
    let active=true
    void checkedCall(call,'get',key).then(value=>{
      if(!active)return
      current.current={done:Array.isArray(value?.done)?value.done:[],last:value?.last}
      set(current.current)
    }).catch(()=>{if(active)notify('无法读取深读进度，已暂停保存。')})
    return ()=>{active=false}
  },[call,key])
  function save(update:(data:Progress)=>Progress){
    if(!current.current)return
    const next=update(current.current)
    current.current=next
    set(next)
    void checkedCall(call,'set',key,next).catch(failed)
  }
  return <Context.Provider value={{data,save}}>{children}</Context.Provider>
}
export function Resume(){
  const {data}=useContext(Context)
  const last=data?.last
  return last && /^deep-[a-f0-9]{64}$/.test(last.id) && !data.done.includes(last.id)
    ? <a className="deepResume" href={route(last.id)+'#resume'}>继续阅读　{last.title} →</a>:null
}
export function ReadMark({row,track=false}:{row:Row;track?:boolean}){
  const {data,save}=useContext(Context)
  const {hash}=useReaderNavigation()
  const ref=useRef<HTMLButtonElement>(null)
  const done=data?.done.includes(row.id)
  useEffect(()=>{
    const pane=ref.current?.closest<HTMLElement>('.agentos-reader')
    if(!track || !pane || !data)return
    const lead=pane.querySelector<HTMLDetailsElement>('details.deepLead')
    if(hash==='#resume' && data.last?.id===row.id){
      if(lead)lead.open=!!data.last.open
      pane.scrollTop=data.last.y
    }
    const record=()=>save(prev=>({...prev,last:{id:row.id,title:row.title,y:pane.scrollTop,open:!!lead?.open}}))
    let timer:ReturnType<typeof setTimeout>
    const later=()=>{clearTimeout(timer);timer=setTimeout(record,250)}
    record()
    pane.addEventListener('scroll',later)
    lead?.addEventListener('toggle',later)
    return ()=>{clearTimeout(timer);pane.removeEventListener('scroll',later);lead?.removeEventListener('toggle',later)}
  },[track,row.id,!!data,hash])
  return <button ref={ref} disabled={!data} aria-pressed={!!done} onClick={()=>save(prev=>({...prev,
    done:done?prev.done.filter(id=>id!==row.id):[...prev.done,row.id]}))}>{done?'✓ 已读':'标为已读'}</button>
}
