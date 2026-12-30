import { useEffect, useId, useRef } from 'react'
import { BookOpen, Bot, Brain, Check, ChevronDown, MessageSquare, Plus, SlidersHorizontal, UsersRound } from 'lucide-react'
import { isInternalHome, type BotRef } from '../../bot-profiles'
import type { ChatModelPick } from '../../claude-chat-types'
import { modelRowForPick, type ModelPickMenuRow } from '../../model-pick'
import { useI18n } from '../../i18n/i18n'
import type { ChatMessageItem } from '../types'
import { useBots } from './BotWorkspace'
import { BotAvatar } from './BotRail'

type Props = {
  active?: BotRef
  pick?: ChatModelPick
  locked: boolean
  changed: boolean
  models: ModelPickMenuRow[]
  privateChat: boolean
  reset: () => void
}
export function BotPicker({active, pick, locked, changed, models, privateChat, reset}: Props) {
  const bots = useBots()
  const { locale } = useI18n()
  const tr = (zh:string,en:string) => locale === 'en' ? en : zh
  const panel = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()
  useEffect(() => {
    if (locked) panel.current?.hidePopover?.()
  },[locked])
  if (!bots) return null
  const profile = bots.profiles.find(p=>p.id===active?.id)
  const agent = profile ?? active
  const label = agent?.name ?? tr('通用助手','General')
  const dismiss = () => panel.current?.hidePopover()
  const apply = (botId?: string) => {
    dismiss()
    if (!locked && (botId !== active?.id || changed)) {
      reset()
      bots.bind(botId, pick)
    }
  }
  const manage = tr('Bot 管理','Bot manager')
  const memory = tr('管理记忆','Manage memory')
  const update = tr('应用新模型','Apply new model')
  const start = tr('新聊天','New chat')
  const group = bots.hasGroupDraft ? tr('继续群聊草稿','Resume group draft') : tr('另开群聊','New group chat')
  return <>
    <button ref={button} type="button" data-testid="bot-picker" className="bot-picker-trigger"
      disabled={locked || bots.pending} aria-haspopup="dialog" aria-controls={id} popoverTarget={id}
      title={label} aria-label={label} data-mm-label={label}
      onClick={() => {
        const rect = button.current!.getBoundingClientRect()
        const style = panel.current!.style
        style.left = Math.max(8,Math.min(rect.left,window.innerWidth-296)) + 'px'
        const above = rect.top > window.innerHeight - rect.bottom
        style.top = above ? 'auto' : rect.bottom + 6 + 'px'
        style.bottom = above ? window.innerHeight - rect.top + 6 + 'px' : 'auto'
        style.maxHeight = Math.max(100, (above ? rect.top : window.innerHeight - rect.bottom) - 16) + 'px'
      }}>
      {agent ? <BotAvatar bot={agent}/> : <Bot size={15}/>}<span className="bot-picker-current">{label}</span><ChevronDown size={12}/>
    </button>
    <div id={id} ref={panel} popover="auto" className="bot-picker-menu no-drag" role="dialog"
      aria-label={tr('选择聊天助手','Choose an assistant')}>
      <p>{privateChat ? tr('独立私聊','Private chat') : tr('切换助手会保留当前对话和草稿。','Switch assistants and keep this chat and draft.')}</p>
      {!privateChat && <button type="button" data-testid="bot-select-default" data-mm-label={tr('通用助手','General')}
        onClick={() => apply()}><MessageSquare size={16}/><span>{tr('通用助手','General')}</span>{!active && <Check size={14}/>}</button>}
      {bots.profiles.filter(row=>!row.archived && (!privateChat || active?.id===row.id)).map(row => {
        const unavailable = !!row.modelPick && !modelRowForPick(models, row.modelPick)
        return <button type="button" key={row.id} data-testid={'bot-select-'+row.id} data-mm-label={row.name}
          disabled={unavailable}
          onClick={() => apply(row.id)}>
          <BotAvatar bot={row}/><span>{row.name}<small>{unavailable ?
            tr('模型不可用，请在 Bot 管理中更换','Model unavailable. Change it in Bot manager.') : row.role}</small></span>
          {row.id===active?.id && !unavailable && (changed ? <em>{update}</em> : <Check size={14}/>)}
        </button>
      })}
      <hr />
      {profile && !profile.archived && <>
        <button type="button" data-mm-label={memory} onClick={() => {dismiss(); bots.open({initialId:profile.id,initialTab:'memory'})}}>
          <BookOpen size={15}/><span>{memory} · {profile.name}</span></button>
        {bots.newGroup && <button type="button" data-mm-label={group} data-testid="bot-group-from-chat"
          onClick={() => {dismiss(); bots.newGroup?.(profile.id)}}><UsersRound size={15}/><span>{group}</span></button>}
        {privateChat && <button type="button" data-mm-label={start} onClick={() => {dismiss(); bots.chat(profile.id)}}>
          <Plus size={15}/><span>{start}</span></button>}
      </>}
      <button type="button" data-mm-label={manage} onClick={() => {dismiss(); bots.open({initialId:profile?.id})}}>
        <SlidersHorizontal size={15}/><span>{manage}</span></button>
    </div>
  </>
}

export function BotRemember({ item }: { item: ChatMessageItem }) {
  const bots = useBots()
  const { locale } = useI18n()
  const owner = item.bot
  if (!bots || !owner || !item.content.trim() || item.status !== 'done' || item.group ||
    !bots.profiles.some(p => p.id === owner.id && !p.archived)) return null
  const { activeThreadId, activeProjectId } = bots.workspace
  if (!activeThreadId) return null
  const label = locale === 'en' ? 'Save to ' + owner.name + '’s memory' : '让' + owner.name + '记住'
  // Model output is only a proposed note. The editor displays the text and scope before any write.
  const proposal = item.role === 'assistant' && item.content.match(/^(?:建议记住|记忆建议|Suggested memory)[：:]\s*(.+)$/im)?.[1]
  const text = (proposal || item.content).trim()
  return <button type="button" className={'chat-message-action' + (proposal?' bot-proposal':'')}
    title={label} aria-label={label} data-mm-label={label} data-testid={'bot-remember-'+item.id}
    onClick={() => bots.open({initialId:owner.id, initialTab:'memory',
      suggestion:{text,sourceThreadId:activeThreadId,projectId:isInternalHome(activeProjectId) ? undefined : activeProjectId}})}>
    <Brain size={14} />{proposal && <span>{label}</span>}
  </button>
}
