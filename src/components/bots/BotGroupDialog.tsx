import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, X } from 'lucide-react'
import type { BotProfile } from '../../bot-profiles'
import type { WorkspaceProject } from '../types'
import type { ChatModelPick } from '../../claude-chat-types'
import { groupBotPicks } from '../../group-members'
import { backendDisplayName, modelRowForPick, resolveEffectiveModelPick, toolSetupTarget } from '../../model-pick'
import { useI18n } from '../../i18n/i18n'
import { useLabels } from '../collaboration/labels'
import { ModelSelect, useCatalog } from '../collaboration/models'
import { GroupReview } from '../collaboration/GroupReview'
import { BotAvatar } from './BotRail'

type Props = {
  profiles: BotProfile[]
  projects: WorkspaceProject[]
  initialProjectId: string
  initialBot?: string
  suspended: boolean
  onPause: () => void
  onProfiles: (profiles: BotProfile[]) => void
  onClose: () => void
  onAdd: () => void
  onCreated: (projectId:string, threadId:string) => Promise<void>
}

// A new group starts with an explicit, public first message. Never copy a private
// conversation, its host session, or its unsent draft into this project thread.
export function BotGroupDialog({ profiles, projects, initialProjectId, initialBot, suspended, onPause, onProfiles, onClose, onAdd, onCreated }: Props) {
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
  const [choices,choose] = useState(initialBot ? [initialBot] : [])
  const [text,setText] = useState('')
  const [preferred, setPreferred] = useState<ChatModelPick>()
  const [manual, chooseHost] = useState<ChatModelPick>()
  const [discard, setDiscard] = useState(false)
  const [loading,setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [version, retry] = useState(0)
  const catalog = useCatalog(!suspended)
  const active = profiles.filter(p=>!p.archived)
  const selected = choices.filter(id => active.some(p => p.id === id))
  const rows = catalog?.rows ?? []
  // Selection and availability are separate. Losing access to a model must
  // never authorize a different backend or provider for the same draft.
  const host = manual ?? preferred
  const hostReady = !!modelRowForPick(rows, host)
  const checking = loading || !catalog
  const members = groupBotPicks(active, host).filter(p=>p.bot && selected.includes(p.bot.id))
  const valid = !suspended && !failed && !checking && !!project && hostReady &&
    selected.length >= 2 && selected.length <= 3 && members.length === selected.length &&
    members.every(p=>modelRowForPick(catalog?.rows ?? [],p)) && !!text.trim()
  useEffect(() => {
    if (suspended) return
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [suspended])
  useEffect(() => {
    let ignore = false
    setPreferred(undefined)
    setLoading(true)
    setFailed(false)
    if (suspended) return
    if (!project) { setLoading(false); return }
    Promise.all([
      window.desktop?.getAgentModeSettings?.(project.path),
      window.claudeChat?.getSettings?.(),
      window.claudeChat?.getBackendSettings?.(),
      window.botProfiles?.invoke({kind:'list'}),
    ]).then(([local,settings,cli,bots]) => {
      if (ignore) return
      if (!local?.ok || !settings || !cli || !bots?.ok) { setFailed(true); return }
      onProfiles(bots.value.profiles)
      setPreferred(local.settings.projectModelPick ??
        resolveEffectiveModelPick(settings.settings, undefined, cli))
    }).catch(()=>{ if (!ignore) setFailed(true) }).finally(()=>{ if (!ignore) setLoading(false) })
    return () => { ignore=true }
  }, [project?.id,project?.path,suspended,onProfiles,version])
  const start = async (event: FormEvent) => {
    event.preventDefault()
    if (inFlight.current || !host || !valid || discard) return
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
  if (suspended) return null
  const title = tr('新建群聊','New group chat')
  const pause = tr('暂存并关闭','Keep draft and close')
  const discardLabel = tr('放弃草稿','Discard draft')
  const configure = tr('配置主持模型','Set up moderator model')
  const add = tr('添加 Bot','Add bot')
  const close = () => text || choices.length || manual || projectId !== initialProjectId ? onPause() : onClose()
  const question = tr('讨论什么？','What should the group discuss?')
  const startLabel = tr('发起讨论','Start discussion')
  return <dialog ref={dialog} className="bot-group-dialog no-drag" aria-labelledby="bot-group-title" data-testid="bot-group-dialog"
    onCancel={e=>{e.preventDefault(); if(!busy) close()}}>
    <form onSubmit={start}>
      <header><h2 id="bot-group-title">{title}</h2>
        <button type="button" className="btn btn-toolbar" disabled={busy} data-mm-label={pause} aria-label={pause} title={pause} onClick={close}><X size={16}/></button>
      </header>
      <p>{tr('通用助手主持讨论。只分享这次群聊的消息，不带入私聊和 Bot 记忆。','General moderates. Only messages in this group are shared. Private chats and bot memories stay out.')}</p>
      <label>{tr('保存到项目','Save in project')}
        <select data-testid="bot-group-project" data-mm-label={tr('群聊项目','Group project')} value={projectId} disabled={busy}
          onChange={e=>{chooseProject(e.target.value); chooseHost(undefined); setError('')}}>
          {!project && <option value={projectId} disabled>{tr('项目不可用，请重新选择','Project unavailable. Choose another project.')}</option>}
          {projects.map(p=><option key={p.id} value={p.id} disabled={p.pathMissing}>{p.name}</option>)}
        </select>
      </label>
      {project && <details open={!checking && (!hostReady || failed)}>
        <summary data-mm-label={tr('主持模型','Moderator model')}>
          {tr('主持模型','Moderator model')} · {checking ? label('loading') : host
            ? [backendDisplayName(host.backendId), host.anthropicModel].join(' · ') : t('chat.chooseModel')}
        </summary>
        {failed ? <p role="alert">{tr('无法核对主持和成员，请重试。','Could not verify the moderator and guests. Try again.')}
          <button type="button" className="btn btn-ghost" data-mm-label={label('retry')} onClick={() => retry(v=>v+1)}>{label('retry')}</button>
        </p> : <>
          {!!rows.length && <ModelSelect value={host} change={chooseHost} catalog={catalog} disabled={busy || checking}/>}
          {!checking && !hostReady && <div className="bot-group-setup">
            <p role="status">{host ? tr('所选主持模型或账号不可用。请恢复配置或手动改选，成员和议题会保留。','The selected moderator or account is unavailable. Restore it or choose another. Your guests and question are kept.') :
              rows.length ? tr('请选择主持模型。','Choose a moderator model.') :
              tr('暂无可用主持模型。配置后返回，成员和议题会保留。','No moderator is available. Your guests and question will be kept while you set one up.')}</p>
            <button type="button" className="btn btn-ghost" data-testid="bot-group-configure" disabled={busy}
              data-mm-label={configure} onClick={() => {
                window.location.hash = 'settings/general/' + toolSetupTarget(catalog?.settings, host?.backendId)
              }}>{configure}</button>
          </div>}
        </>}
      </details>}
      <fieldset><legend>{tr('选择 2–3 位 Bot','Choose 2–3 bots')}</legend>
        {!checking && !failed && selected.length !== choices.length && <p role="status">
          {tr('有成员已删除或停用，请补选。议题和其他成员已保留。','A guest is no longer available. Choose another guest. Your other selections and question are kept.')}
        </p>}
        {active.map(p=>{
          const checked = selected.includes(p.id)
          const unavailable = !!p.modelPick && !!catalog && !modelRowForPick(catalog.rows,p.modelPick)
          return <button type="button" className="bot-group-member" key={p.id} aria-pressed={checked}
            data-testid={'bot-group-member-'+p.id} data-mm-label={p.name}
            disabled={busy || (!checked && ((unavailable && !!rows.length) || selected.length >= 3))}
            onClick={()=>choose(checked ? selected.filter(id=>p.id!==id) : [...selected,p.id])}>
            <BotAvatar bot={p}/><span>{p.name}</span><small>{unavailable ? label('botUnavailable') : p.role}</small>
            {checked && <Check size={15}/>}
          </button>
        })}
        <button type="button" className="btn btn-ghost" data-testid="bot-group-add" disabled={busy} data-mm-label={add} onClick={onAdd}>
          {add}</button>
      </fieldset>
      <label>{question}<textarea data-mm-label={question} data-mm-sensitive="true" data-testid="bot-group-text"
        maxLength={6000} disabled={busy} rows={3} value={text} onChange={event=>setText(event.target.value)}
        placeholder={tr('请从各自的角度评估…','Consider this question from your respective perspectives…')} /></label>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" className="btn btn-ghost" data-mm-label={discardLabel} data-testid="bot-group-discard" disabled={busy} onClick={()=>setDiscard(true)}>{discardLabel}</button>
        <button type="button" className="btn btn-ghost" data-mm-label={pause} data-testid="bot-group-cancel" disabled={busy} onClick={close}>{pause}</button>
        <button type="submit" className="btn btn-primary" data-mm-label={startLabel} data-testid="bot-group-start" disabled={!valid || busy}>{busy ? label('loading') : startLabel}</button>
      </footer>
    </form>
    {discard && <GroupReview title={tr('放弃群聊草稿？','Discard this group draft?')} cancel={()=>setDiscard(false)}>
      <p>{tr('将清空项目选择、成员和议题，未发送的内容无法恢复。','This clears the project selection, guests and question. The draft cannot be restored.')}</p>
      <footer>
        <button type="button" className="btn btn-ghost" data-mm-label={label('cancel')} onClick={()=>setDiscard(false)}>{label('cancel')}</button>
        <button type="button" className="btn btn-danger" data-mm-label={discardLabel} data-mm-sensitive="true" data-testid="bot-group-discard-confirm" onClick={onClose}>{discardLabel}</button>
      </footer>
    </GroupReview>}
  </dialog>
}
