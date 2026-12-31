import { one, sameName, useVoiceState, useWorkspaceVoice, voiceEdit } from '../../multimodal/workspace-voice'
import { useEffect, useState } from 'react'
import { Archive, BookOpen, Bot, Check, ChevronDown, ChevronRight, CornerDownRight, MessageSquare, Pin, PinOff, Plus, UsersRound } from 'lucide-react'
import { botHomeId, isBotHome, isGroupHome, type BotRef } from '../../bot-profiles'
import { useI18n } from '../../i18n/i18n'
import type { ThreadMetadata } from '../types'
import { useThreadChatSelector } from '../chat/thread-chat-state-store'
import { lastGroup } from '../../group-chat'
import { useBots } from './BotWorkspace'
import { privateChats, relatedChats } from './navigation'

export function BotAvatar({ bot }: { bot: BotRef }) {
  const hue = Array.from(bot.id).reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 220)
  return <span aria-hidden="true" title={bot.name} className="bot-avatar"
    style={{backgroundColor:'color-mix(in oklab, hsl(' + hue + ' 60% 56%) 17%, transparent)'}}>
    {Array.from(bot.name)[0]}
  </span>
}

export function ThreadIdentity({thread}: {thread:ThreadMetadata}) {
  const group = useThreadChatSelector(thread.id, state => !!lastGroup(state.items))
  const { locale } = useI18n()
  if (group) return <UsersRound size={15} strokeWidth={1.6} aria-label={locale==='en'?'Group chat':'群聊'} />
  return thread.bot?.active ? <BotAvatar bot={thread.bot.active} /> : null
}

export function NewGroupChatButton() {
  const bots = useBots()
  const { locale } = useI18n()
  const create = bots?.hasGroupDraft
    ? (locale === 'en' ? 'Resume draft' : '继续群聊草稿')
    : (locale === 'en' ? 'New group chat' : '新建群聊')
  return bots?.newGroup ? <button type="button" data-testid="bot-create-group" className="app-nav-item"
    disabled={bots.pending} title={create} data-mm-label={create} onClick={() => bots.newGroup?.()}>
    <UsersRound size={16} strokeWidth={1.65}/><span>{create}</span></button> : null
}

export function BotManageButton() {
  const bots = useBots()
  const { locale } = useI18n()
  const label = locale === 'en' ? 'Bot manager' : 'Bot 管理'
  return bots ? <button type="button" data-testid="bot-manage" className="app-nav-item" data-mm-label={label}
    title={label} aria-label={label} onClick={() => bots.open()}><Bot size={16} strokeWidth={1.65} /><span>{locale === 'en' ? 'Bots' : label}</span></button> : null
}

type Props = {
  active?: string
  onArchive: (thread: ThreadMetadata) => void
  confirming: string | null
  onPin: (id: string) => void
}
export function BotRail({active, onArchive, confirming, onPin}: Props) {
  const bots = useBots()
  const { locale } = useI18n()
  const name = (zh:string, en:string) => locale === 'en' ? en : zh
  const [expanded, expand] = useState<Record<string, boolean>>({})
  const [related, setRelated] = useState<string>()
  const current = bots?.workspace.threads.find(row => row.id === active)
  const owner = isBotHome(current?.projectId) ? current?.bot?.active?.id : undefined
  useEffect(() => {
    if (owner) expand(prev => ({...prev, [owner]:true}))
  }, [owner, active])
  const list = useVoiceState({ expanded, related })
  useWorkspaceVoice(bots && bots.profiles.map(p => [p.id, p.name]), {
    botThreads: ([name]) => {
      if (!bots) return
      const profile = one(bots.profiles, row => sameName(row.name, name) && !row.archived)
      if (!profile) return
      const links = relatedChats(bots.workspace.threads, profile.id)
      return links.length > 0 && voiceEdit([profile.id, links.map(row => row.id)], () => {
        expand(prev => ({ ...prev, [profile.id]: true }))
        setRelated(profile.id)
      }, () => list.current.expanded[profile.id] && list.current.related === profile.id)
    },
  }, '.bot-rail .bot-rail-name')
  if (!bots) return null
  const {threads, projects} = bots.workspace
  const rows = bots.profiles.filter(profile => !profile.archived || threads.some(row => !row.archivedAt && row.projectId === botHomeId(profile.id)))
  // Even if a local profile was moved or damaged, keep its existing chats reachable.
  for (const row of threads) {
    const identity = row.bot?.active
    if (!row.archivedAt && isBotHome(row.projectId) && identity && !rows.some(bot => bot.id === identity.id)) {
      rows.push({...identity, role:name('不可用','Unavailable'), instructions:'', revision:0, archived:true})
    }
  }
  const add = name('添加 Bot','Add bot')
  const groups = threads.filter(row=>isGroupHome(row.projectId) && !row.archivedAt)
    .sort((a,b)=>(b.pinnedAt ?? 0)-(a.pinnedAt ?? 0) || b.updatedAt-a.updatedAt)
  const chatRow = (row:ThreadMetadata) => {
    const yes = row.id === confirming
    const archive = yes ? name('确认归档','Confirm archive') : name('归档','Archive')
    const pin = row.pinnedAt ? name('取消置顶','Unpin') : name('置顶','Pin')
    return <div key={row.id} className={'bot-rail-line bot-private' + (row.id === active ? ' is-active' : '')}>
      <button data-testid={'bot-thread-'+row.id} type="button" className="bot-rail-name" title={row.title}
        aria-current={row.id===active?'page':undefined} data-mm-label={row.title} onClick={() => bots.select(row.id)}>
        {row.pinnedAt ? <Pin size={13}/> : isGroupHome(row.projectId) ? <UsersRound size={14}/> : <MessageSquare size={13}/>}<span>{row.title}</span>
      </button>
      <button type="button" className="bot-rail-icon" data-mm-label={pin} title={pin} aria-label={pin}
        onClick={() => onPin(row.id)}>{row.pinnedAt ? <PinOff size={13}/> : <Pin size={13}/>}</button>
      <button type="button" className={'bot-rail-icon' + (yes?' confirm':'')} title={archive} aria-label={archive}
        data-mm-label={archive} data-testid={'bot-archive-thread-'+row.id} onClick={() => onArchive(row)}>
        {yes ? <Check size={14}/> : <Archive size={13}/>}
      </button>
    </div>
  }
  return <>{groups.length>0 && <section className="bot-rail" aria-label={name('普通群聊','Group chats')}>
    <h2 className="app-sidebar-section-label">{name('普通群聊','Group chats')}</h2>
    {groups.map(chatRow)}
  </section>}
  <section className="bot-rail"  aria-label={name('我的 Bot','My bots')}>
    <div className="app-sidebar-section-heading">
      <h2 className="app-sidebar-section-label">{name('我的 Bot','My bots')}</h2>
      <button className="app-sidebar-section-action" type="button" data-testid="bot-rail-add" data-mm-label={add}
        aria-label={add} title={add} onClick={() => bots.open({initialTab:'new'})}><Plus size={16} /></button>
    </div>
    {bots.loaded && rows.length === 0 && <button type="button" className="bot-rail-link" data-mm-label={add}
      onClick={() => bots.open({initialTab:'new'})}>{name('创建第一个 Bot','Create your first bot')}</button>}
    {rows.map(bot => {
      const { id } = bot
      const open = expanded[id] ?? false
      const history = privateChats(threads,id)
      const links = relatedChats(threads,id)
      const memory = name('管理记忆','Manage memory') + ' · ' + bot.name
      const start = name('新建私聊','New private chat') + ' · ' + bot.name
      return <div key={id} className="bot-rail-group">
        <div className="bot-rail-line">
          <button type="button" className="bot-rail-name" data-testid={'bot-expand-'+id} data-mm-label={bot.name}
            title={bot.name + ' · ' + bot.role} aria-expanded={open} onClick={() => expand(prev=>({...prev,[id]:!open}))}>
            <BotAvatar bot={bot} /><span>{bot.name}</span>
            <small>{bot.archived ? name('已停用','Inactive') : bot.role}</small>
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
          {bot.revision > 0 && <button type="button" data-testid={'bot-memory-'+id} className="bot-rail-icon" data-mm-label={memory}
            aria-label={memory} title={memory} onClick={() => bots.open({initialId:id, initialTab:'memory'})}><BookOpen size={14}/></button>}
          {!bot.archived && <button type="button" data-testid={'bot-new-'+id} className="bot-rail-icon" data-mm-label={start}
            aria-label={start} title={start} disabled={bots.pending} onClick={() => bots.chat(id)}><Plus size={16}/></button>}
        </div>
        {open && <div className="bot-rail-history">
          {!history.length && !bot.archived && <button type="button" className="bot-rail-link bot-start-private"
            data-testid={'bot-start-private-'+id} data-mm-label={start} disabled={bots.pending} onClick={() => bots.chat(id)}>
            <MessageSquare size={14}/>{name('开始私聊','Start private chat')}
          </button>}
          {history.map(chatRow)}
          {links.length > 0 && <>
            <button type="button" className="bot-rail-link" data-testid={'bot-related-'+id} aria-expanded={related === id}
              data-mm-label={name('参与的项目对话','Project chats')} onClick={() => setRelated(related===id ? undefined : id)}>
              <CornerDownRight size={13} />{name('参与的项目对话','Project chats')} · {links.length}
            </button>
            {related===id && links.map(row => <button type="button" className="bot-rail-link bot-related-link" key={row.id}
              data-testid={'bot-open-related-'+row.id} data-mm-label={row.title} onClick={() => bots.select(row.id)}>
              <small>{projects.find(p=>p.id===row.projectId)?.name}</small><span>{row.title}</span>
            </button>)}
          </>}
          {!links.length && !history.length && bot.archived && <small className="bot-rail-none">{name('暂无聊天','No chats yet')}</small>}
        </div>}
      </div>
    })}
  </section></>
}
