import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, X } from 'lucide-react'
import type { BotProfile } from '../../bot-profiles'
import type { WorkspaceProject } from '../types'
import type { ChatModelPick } from '../../claude-chat-types'
import { groupBotPicks } from '../../group-members'
import { modelRowForPick, resolveEffectiveModelPick } from '../../model-pick'
import { useI18n } from '../../i18n/i18n'
import { useLabels } from '../collaboration/labels'
import { ModelSelect, useCatalog } from '../collaboration/models'
import { BotAvatar } from './BotRail'

type Props = {
  profiles: BotProfile[]
  projects: WorkspaceProject[]
  initialProjectId: string
  initialBot?: string
  onClose: () => void
  onAdd: () => void
  onCreated: (projectId:string, threadId:string) => Promise<void>
}

// A new group starts with an explicit, public first message. Never copy a private
// conversation, its host session, or its unsent draft into this project thread.
export function BotGroupDialog({ profiles, projects, initialProjectId, initialBot, onClose, onAdd, onCreated }: Props) {
  const {locale, t} = useI18n()
  const tr = (zh:string, en:string) => locale === 'en' ? en : zh
  const label = useLabels()
  const dialog = useRef<HTMLDialogElement>(null)
  const inFlight = useRef(false)
  const created = useRef<{projectId:string; threadId:string} | undefined>(undefined)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [projectId,chooseProject] = useState(initialProjectId)
  const project = projects.find(p => p.id===projectId && !p.pathMissing)
  const [selected,choose] = useState(initialBot ? [initialBot] : [])
  const [text,setText] = useState('')
  const [host,chooseHost] = useState<ChatModelPick>()
  const [loading,setLoading] = useState(true)
  const catalog = useCatalog(true)
  const active = profiles.filter(p=>!p.archived)
  const members = groupBotPicks(active, host).filter(p=>p.bot && selected.includes(p.bot.id))
  const valid = !!project && host && modelRowForPick(catalog?.rows ?? [], host) &&
    selected.length >= 2 && selected.length <= 3 && members.length === selected.length &&
    members.every(p=>modelRowForPick(catalog?.rows ?? [],p)) && !!text.trim()
  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])
  useEffect(() => {
    let ignore = false
    chooseHost(undefined)
    setLoading(true)
    if (!project) { setLoading(false); return }
    Promise.all([
      window.desktop?.getAgentModeSettings?.(project.path),
      window.claudeChat?.getSettings?.(),
      window.claudeChat?.getBackendSettings?.(),
    ]).then(([local,settings,cli]) => {
      if (!ignore && settings && cli) chooseHost(resolveEffectiveModelPick(settings.settings, local?.ok ? local.settings.projectModelPick : undefined,cli))
    }).catch(()=>undefined).finally(()=>{ if (!ignore) setLoading(false) })
    return () => {ignore=true}
  }, [project?.id,project?.path])
  const start = async (event: FormEvent) => {
    event.preventDefault()
    if (inFlight.current || !host || !valid) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      if (!created.current || created.current.projectId!==projectId) {
        const result = await window.projectChat?.createThread({projectId, title:t('thread.newThreadTitle'),source:'user'})
        if (!result?.ok) { setError(result?.error.message ?? t('chat.errorGeneric')); return }
        created.current = {projectId,threadId:result.value.threadId}
      }
      const {threadId} = created.current
      const result = await window.desktop?.collaborate?.({
        kind:'group', id:crypto.randomUUID(), threadId, text:text.trim(), host, members, targets:members,
        budget:120000, revisions:1,
      })
      if (!result?.ok) { setError(label(result?.error ?? 'error')); return }
      await onCreated(projectId,threadId)
    } catch { setError(t('chat.errorGeneric')) }
    finally { inFlight.current = false; setBusy(false) }
  }
  const title = tr('新建群聊','New group chat')
  const cancel = tr('取消','Cancel')
  const question = tr('讨论什么？','What should the group discuss?')
  const startLabel = tr('发起讨论','Start discussion')
  return <dialog ref={dialog} className="bot-group-dialog no-drag" aria-labelledby="bot-group-title" data-testid="bot-group-dialog"
    onCancel={e=>{e.preventDefault(); if(!busy) onClose()}}>
    <form onSubmit={start}>
      <header><h2 id="bot-group-title">{title}</h2>
        <button type="button" className="btn btn-toolbar" disabled={busy} data-mm-label={cancel} aria-label={cancel} onClick={onClose}><X size={16}/></button>
      </header>
      <p>{tr('通用助手主持讨论。只分享这次群聊的消息，不带入私聊和 Bot 记忆。','General moderates. Only messages in this group are shared. Private chats and bot memories stay out.')}</p>
      <label>{tr('保存到项目','Save in project')}
        <select data-testid="bot-group-project" data-mm-label={tr('群聊项目','Group project')} value={projectId} disabled={busy}
          onChange={e=>{chooseProject(e.target.value);setError('')}}>
          {projects.map(p=><option key={p.id} value={p.id} disabled={p.pathMissing}>{p.name}</option>)}
        </select>
      </label>
      <fieldset><legend>{tr('选择 2–3 位 Bot','Choose 2–3 bots')}</legend>
        {active.map(p=>{
          const checked = selected.includes(p.id)
          const unavailable = !!p.modelPick && !!catalog && !modelRowForPick(catalog.rows,p.modelPick)
          return <button type="button" className="bot-group-member" key={p.id} aria-pressed={checked}
            data-testid={'bot-group-member-'+p.id} data-mm-label={p.name}
            disabled={busy || (!checked && (unavailable || selected.length >= 3))}
            onClick={()=>choose(checked ? selected.filter(id=>p.id!==id) : [...selected,p.id])}>
            <BotAvatar bot={p}/><span>{p.name}</span><small>{unavailable ? label('botUnavailable') : p.role}</small>
            {checked && <Check size={15}/>}
          </button>
        })}
        {active.filter(p=>!p.modelPick || !catalog || modelRowForPick(catalog.rows,p.modelPick)).length < 2 &&
          <button type="button" className="btn btn-ghost" data-testid="bot-group-add" data-mm-label={tr('添加 Bot','Add bot')} onClick={onAdd}>
          {tr('添加 Bot','Add bot')}</button>}
      </fieldset>
      <label>{question}<textarea data-mm-label={question} data-mm-sensitive="true" data-testid="bot-group-text"
        maxLength={6000} disabled={busy} rows={3} value={text} onChange={event=>setText(event.target.value)}
        placeholder={tr('请从各自的角度评估…','Consider this question from your respective perspectives…')} /></label>
      <details open={!loading && !!catalog && !modelRowForPick(catalog.rows,host)}>
        <summary data-mm-label={tr('主持模型','Moderator model')}>{tr('主持模型','Moderator model')} · {host?.anthropicModel ?? t('chat.chooseModel')}</summary>
        <ModelSelect value={host} change={chooseHost} catalog={catalog} disabled={busy || loading}/>
      </details>
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" className="btn btn-ghost" data-mm-label={cancel} data-testid="bot-group-cancel" disabled={busy} onClick={onClose}>{cancel}</button>
        <button type="submit" className="btn btn-primary" data-mm-label={startLabel} data-testid="bot-group-start" disabled={!valid || busy}>{startLabel}</button>
      </footer>
    </form>
  </dialog>
}
