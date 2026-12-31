import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, X } from 'lucide-react'
import type { BotProfile, BotLocation } from '../../bot-profiles'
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
  onLocation: (location:BotLocation) => void
  onCreated: (projectId:string, threadId:string) => Promise<void>
}

// A new group starts with an explicit, public first message. Never copy a private
// conversation, its host session, or its unsent draft into this project thread.
export function BotGroupDialog({ profiles, projects, initialProjectId, initialBot, suspended, onPause, onProfiles, onClose, onAdd, onLocation, onCreated }: Props) {
  const {locale, t} = useI18n()
  const tr = (zh:string, en:string) => locale === 'en' ? en : zh
  const label = useLabels()
  const dialog = useRef<HTMLDialogElement>(null)
  const inFlight = useRef(false)
  const created = useRef<{projectId:string; threadId:string; destination:string; moderator:string} | undefined>(undefined)
  // The user may see a lost response after the main process accepted the round.
  // Keep the round id for an unchanged retry. A changed question or roster is a new request.
  const attempt = useRef<{key:string; id:string} | undefined>(undefined)
  const [unconfirmed,setUnconfirmed] = useState<string>()
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [projectId,chooseProject] = useState(initialProjectId)
  const standalone = projectId===''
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
  const rosterChanged = selected.length !== choices.length
  const guestNames = active.filter(p => selected.includes(p.id)).map(p => p.name).join(locale === 'en' ? ', ' : '、')
  const key = JSON.stringify([projectId, text.trim(), host, members])
  const moderator = JSON.stringify(host)
  const needsNewThread = (!!unconfirmed && key !== unconfirmed) ||
    (standalone && !!created.current && created.current.moderator!==moderator)
  const keepLabel = tr('只邀请这两位','Keep these two guests')
  const available = active.filter(p => !p.modelPick || modelRowForPick(rows, p.modelPick))
  // The hint is also the submit gate so an inactive button always has a reason.
  const remaining = !standalone && !project ? tr('请重新选择群聊位置。','Choose another chat location.')
    : failed ? tr('请重试，核对主持和成员。','Retry the moderator and member check.')
    : checking ? label('loading')
    : !hostReady ? tr('请先选择可用的主持模型。','Choose an available moderator model.')
    : rosterChanged ? tr('请核对变动后的成员名单。','Review the changed guest list.')
    : members.length !== selected.length || members.some(p=>!modelRowForPick(rows,p))
      ? tr('请取消选择不可用的成员，或在 Bot 管理中更换模型。','Deselect unavailable guests or change their models in Bot manager.')
    : available.length < 2 ? tr('至少需要两位可用的 Bot。点「添加 Bot」创建，或在 Bot 管理中检查模型。','You need two available bots. Add a bot or check models in Bot manager.')
    : !selected.length ? tr('先选两位或三位成员。','Choose two or three guests to start.')
    : selected.length === 1 ? tr('请再选一位成员。','Choose at least one more guest.')
    : selected.length > 3 ? label('groupLimit')
    : !text.trim() ? tr('写下想让大家讨论的问题。','Enter a question for the group.')
    : ''
  const valid = !suspended && !remaining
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
    if (!standalone && !project) { setLoading(false); return }
    Promise.all([
      project ? window.desktop?.getAgentModeSettings?.(project.path) : undefined,
      window.claudeChat?.getSettings?.(),
      window.claudeChat?.getBackendSettings?.(),
      window.botProfiles?.invoke({kind:'list'}),
    ]).then(([local,settings,cli,bots]) => {
      if (ignore) return
      if ((project && !local?.ok) || !settings || !cli || !bots?.ok) { setFailed(true); return }
      onProfiles(bots.value.profiles)
      setPreferred((local?.ok ? local.settings.projectModelPick : undefined) ??
        resolveEffectiveModelPick(settings.settings, undefined, cli))
    }).catch(()=>{ if (!ignore) setFailed(true) }).finally(()=>{ if (!ignore) setLoading(false) })
    return () => { ignore=true }
  }, [project?.id,project?.path,standalone,suspended,onProfiles,version])
  const start = async (event: FormEvent) => {
    event.preventDefault()
    if (inFlight.current || !host || !valid || discard) return
    inFlight.current = true
    setBusy(true)
    setError('')
    let dispatching = false
    try {
      if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() }
      if (needsNewThread || !created.current || created.current.destination!==projectId) {
        if (standalone) {
          const result = await window.botProfiles?.invoke({kind:'new-group', requestId:attempt.current.id,
            title:t('thread.newThreadTitle'), modelPick:host})
          if (!result?.ok || !result.value.location) {
            setError(result && !result.ok ? result.message : t('chat.errorGeneric'))
            return
          }
          const location = result.value.location
          onLocation(location)
          created.current = {projectId:location.project.id,threadId:location.threadId,destination:projectId,moderator}
        } else {
          const result = await window.projectChat?.createThread({projectId, title:t('thread.newThreadTitle'),source:'user'})
          if (!result?.ok) { setError(result?.error.message ?? t('chat.errorGeneric')); return }
          created.current = {projectId,threadId:result.value.threadId,destination:projectId,moderator}
        }
        setUnconfirmed(undefined)
      }
      const {threadId} = created.current
      dispatching = true
      const result = await window.desktop?.collaborate?.({
        kind:'group', id:attempt.current.id, threadId, text:text.trim(), host, members, targets:members,
        budget:120000, revisions:1,
      })
      if (!result) { setUnconfirmed(key); return }
      if (!result.ok) { setError(label(result.error)); return }
      await onCreated(created.current.projectId,threadId)
      setUnconfirmed(undefined)
    } catch {
      if (dispatching) setUnconfirmed(key)
      else setError(tr('未能确认是否已创建对话，议题还在。请先查看项目中的对话。','Check the project for a new conversation. Your question is still here.'))
    }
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
  const destination = standalone ? tr('普通群聊','Group chats') : project?.name
  const showNext = remaining || (!error && !unconfirmed)
  const startLabel = needsNewThread ? tr('新建群聊并发送','Send to new group')
    : unconfirmed ? tr('核对并重试','Check and retry') : tr('发起讨论','Start discussion')
  return <dialog ref={dialog} className="bot-group-dialog no-drag" aria-labelledby="bot-group-title" data-testid="bot-group-dialog"
    onCancel={e=>{e.preventDefault(); if(!busy) close()}}>
    <form onSubmit={start}>
      <header><h2 id="bot-group-title">{title}</h2>
        <button type="button" className="btn btn-toolbar" disabled={busy} data-mm-label={pause} aria-label={pause} title={pause} onClick={close}><X size={16}/></button>
      </header>
      <p>{tr('第一条消息会请所有选中的成员回答，再由主持汇总。私聊记录和 Bot 记忆不会带入群聊。','Each selected guest answers the first question. The moderator reviews their replies. Private chats and bot memories stay out.')}</p>
      <fieldset><legend>{tr('选择 2–3 位 Bot','Choose 2–3 bots')}<span>{tr('已选 ','Selected ')}{selected.length}</span></legend>
        {!checking && !failed && rosterChanged && <div role="status">
          <p>{selected.length >= 2
            ? tr('一位成员已不可用。议题已保留，请补选或确认只邀请'+guestNames+'。','One guest is unavailable. Choose another guest or confirm inviting only '+guestNames+'.')
            : tr('有成员已不可用，议题已保留。请补选至至少两位。','A guest is unavailable. Your question is kept. Choose at least two guests.')}</p>
          {selected.length >= 2 && <button type="button" className="btn btn-ghost" disabled={busy}
            data-testid="bot-group-keep" data-mm-label={keepLabel} onClick={() => { choose(selected); setError('') }}>
            {keepLabel}</button>}
        </div>}
        {active.map(p=>{
          const checked = selected.includes(p.id)
          const unavailable = !!p.modelPick && !!catalog && !modelRowForPick(catalog.rows,p.modelPick)
          return <button type="button" className="bot-group-member" key={p.id} aria-pressed={checked}
            data-testid={'bot-group-member-'+p.id} data-mm-label={p.name}
            disabled={busy || (!checked && ((unavailable && !!rows.length) || selected.length >= 3))}
            onClick={()=>{ choose(checked ? selected.filter(id=>p.id!==id) : [...selected,p.id]); setError('') }}>
            <BotAvatar bot={p}/><span>{p.name}</span><small>{unavailable ? label('botUnavailable') : p.role}</small>
            {checked && <Check size={15}/>}
          </button>
        })}
        <button type="button" className="btn btn-ghost" data-testid="bot-group-add" disabled={busy} data-mm-label={add} onClick={onAdd}>
          {add}</button>
      </fieldset>
      <label>{question}<textarea data-mm-label={question} data-mm-sensitive="true" data-testid="bot-group-text"
        maxLength={6000} disabled={busy} rows={3} value={text} onChange={event=>setText(event.target.value)}
        placeholder={tr('例如，周五办读书会，怎么让每个人都有机会发言？','How can we give everyone a chance to speak at the book club?')} /></label>
      <label>{tr('群聊保存到','Save chat in')}
        <select data-testid="bot-group-project" data-mm-label={tr('群聊项目','Group project')} value={projectId} disabled={busy}
          onChange={e=>{chooseProject(e.target.value); chooseHost(undefined); setError('')}}>
          <option value="">{tr('普通群聊（不关联项目）','Group chat without a project')}</option>
          {!standalone && !project && <option value={projectId} disabled>{tr('项目不可用，请重新选择','Project unavailable. Choose another project.')}</option>}
          {projects.map(p=><option key={p.id} value={p.id} disabled={p.pathMissing}>{p.name}</option>)}
        </select>
      </label>
      {(standalone || project) && <details open={!checking && (!hostReady || failed)}>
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
      {unconfirmed && !error && <p role="alert">{needsNewThread
        ? tr('上次讨论可能已经开始。内容或成员有变动，这次将新建群聊，不带入上次记录。','The previous discussion may have started. Your changes will start a separate group without the earlier conversation.')
        : tr('暂时无法确认是否已发出。议题已保留。原样重试不会重复讨论，改动后将新建群聊。','Delivery is unconfirmed. Retry unchanged to avoid a duplicate, or edit to start a separate group.')}</p>}
      {error && <p role="alert">{error}</p>}
      {showNext && <p id="bot-group-next" role="status" className="bot-group-next">
        {busy ? tr('正在发起讨论…','Starting discussion…') : remaining ||
          tr(`将邀请${guestNames}，记录保存在「${destination}」。`,`Inviting ${guestNames}. Saved in ${destination}.`)}
      </p>}
      <footer>
        <button type="button" className="btn btn-ghost" data-mm-label={discardLabel} data-testid="bot-group-discard" disabled={busy} onClick={()=>setDiscard(true)}>{discardLabel}</button>
        <button type="button" className="btn btn-ghost" data-mm-label={pause} data-testid="bot-group-cancel" disabled={busy} onClick={close}>{pause}</button>
        <button type="submit" className="btn btn-primary" data-mm-label={startLabel} data-testid="bot-group-start" aria-describedby={showNext ? "bot-group-next" : undefined} disabled={!valid || busy}>{busy ? label('loading') : startLabel}</button>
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
