import { useWorkspaceVoice, voiceEdit, voiceShown } from '../../multimodal/workspace-voice'
import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { isInternalHome, type BotProfile, type BotCommand, type BotLocation } from '../../bot-profiles'
import type { ChatModelPick } from '../../claude-chat-types'
import type { ProjectChatSnapshot } from '../../project-chat-contract'
import { useI18n } from '../../i18n/i18n'
import type { WorkspaceMetadataState } from '../types'
import type { ChatPageHandle } from '../chat/ChatPage'
import { threadChatStore } from '../chat/thread-chat-state-store'
import { reusableBlank } from './navigation'
import type { BotManagerProps } from './BotManager'
import './bot-workspace.css'

const NewGroup = lazy(() => import('./BotGroupDialog').then(module => ({ default: module.BotGroupDialog })))
const Manager = lazy(() => import('./BotManager').then(module => ({ default: module.BotManager })))
type Panel = Pick<BotManagerProps, 'initialDraft' | 'initialId' | 'initialTab' | 'suggestion' | 'memoryQuery'>
type BotActions = {
  profiles: BotProfile[]
  workspace: WorkspaceMetadataState
  pending: boolean
  loaded: boolean
  open: (panel?: Panel) => void
  newGroup?: (id?: string) => void
  hasGroupDraft: boolean
  chat: (id: string) => void
  select: (threadId: string) => void
  bind: (id?: string, pick?: ChatModelPick) => void
}
const Context = createContext<BotActions | undefined>(undefined)
export function useBots() { return useContext(Context) }

type Props = {
  enabled: boolean
  settingsOpen: boolean
  workspace: WorkspaceMetadataState
  chatRef: RefObject<ChatPageHandle | null>
  intent: { current: number }
  refresh: (projectId: string) => Promise<ProjectChatSnapshot | null>
  create: (projectId: string) => Promise<string | undefined>
  onLocation: (location: BotLocation) => void
  onSelect: (threadId: string) => void
  isBusy: (threadId: string) => boolean
  children: ReactNode
}

export function BotWorkspace({ enabled, settingsOpen, workspace, chatRef, intent, refresh, create, onLocation, onSelect, isBusy, children }: Props) {
  const { t, locale } = useI18n()
  const [profiles, setProfiles] = useState<BotProfile[]>([])
  const [panel, setPanel] = useState<Panel>()
  const [group, setGroup] = useState<{bot?:string; projectId:string; paused?:boolean}>()
  const pauseGroup = () => setGroup(draft => draft ? {...draft, paused:true} : undefined)
  const [loaded, setLoaded] = useState(false)
  const [pending, setPending] = useState(false)
  const [issue, setIssue] = useState('')
  const lock = useRef(false)
  const bridge = enabled ? window.botProfiles : undefined
  const [queuedDraft, queueDraft] = useState<Panel['initialDraft']>()
  useEffect(() => bridge?.onDraft?.(queueDraft), [bridge])
  useEffect(() => {
    if (!queuedDraft || panel || settingsOpen || !loaded) return
    setPanel({initialTab:'new', initialDraft:queuedDraft})
    queueDraft(undefined)
  }, [queuedDraft, panel, settingsOpen, loaded])
  const failed = t('chat.errorGeneric')
  const [reload, retry] = useState(0)
  useEffect(() => {
    if (!bridge) return
    let ignore = false
    bridge.invoke({kind:'list'}).then(result => {
      if (ignore) return
      if (result.ok) { setProfiles(result.value.profiles); setLoaded(true) }
      else setIssue(result.message)
    }, () => { if (!ignore) setIssue(failed) })
    return () => { ignore = true }
  }, [bridge, failed, reload])
  // The desktop can switch to legacy chat after its initial capability check.
  // Keep the hook mounted across that transition and withdraw the action.
  const projects = workspace.projects.filter(p => !isInternalHome(p.id))
  const groupProject = projects.find(p=>p.id===workspace.activeProjectId && !p.pathMissing) ?? projects.find(p=>!p.pathMissing)
  const newGroup = window.desktop?.collaborate ? (bot?:string) =>
    setGroup(draft => draft ? {...draft, paused:false} : {bot, projectId:groupProject?.id ?? ''}) : undefined
  useWorkspaceVoice(!!bridge && !!newGroup && group?.paused && !settingsOpen && !panel && [group.bot, group.projectId], {
    resumeGroup: () => !!newGroup && voiceEdit(group?.projectId, () => newGroup(),
      () => voiceShown('.bot-group-dialog[open] textarea')),
  })
  if (!bridge) return <>{children}</>

  const run = async (job: (current: () => boolean) => Promise<void>) => {
    if (lock.current) return
    lock.current = true
    const mine = ++intent.current
    setPending(true)
    setIssue('')
    try {
      await job(() => mine === intent.current)
    } catch (error) {
      setIssue(error instanceof Error ? error.message : failed)
    } finally {
      lock.current = false
      setPending(false)
    }
  }
  const call = async (command: BotCommand) => {
    const result = await bridge.invoke(command).catch(() => { throw new Error(failed) })
    if (!result.ok) throw new Error(result.message)
    setProfiles(result.value.profiles)
    return result.value
  }
  const select = (id: string) => {
    setPanel(undefined)
    pauseGroup()
    onSelect(id)
    requestAnimationFrame(() => void chatRef.current?.focusComposer())
  }
  const chat = (id: string) => void run(async current => {
    setPanel(undefined)
    const blank = reusableBlank(workspace.threads, id, threadId =>
      !threadChatStore.has(threadId) || threadChatStore.read(threadId).items.length > 0 || isBusy(threadId) ||
      Boolean(chatRef.current?.hasDraftForThread?.(threadId)))
    if (blank) { select(blank.id); return }
    const { location } = await call({kind:'new', botId:id, title:t('thread.newThreadTitle')})
    if (!location) throw new Error(failed)
    // Only the broker creates private workspaces. An event for an unknown scope can arrive before this reply.
    onLocation(location)
    const snapshot = await refresh(location.project.id)
    if (!snapshot?.threads.some(row => row.id === location.threadId)) throw new Error(failed)
    if (current()) select(location.threadId)
  })
  const bind = (botId?: string, pick?: ChatModelPick) => void run(async current => {
    const {activeProjectId: projectId, activeThreadId} = workspace
    if (!projectId || (!activeThreadId && !botId)) return
    const threadId = activeThreadId || await create(projectId)
    if (!threadId) throw new Error(failed)
    const snapshot = await refresh(projectId)
    if (!snapshot?.threads.some(row => row.id === threadId && !row.archivedAt)) throw new Error(failed)
    if (!current()) return
    await call({kind:'bind', projectId, threadId, botId, modelPick:botId ? pick : undefined, routeGeneration:snapshot.routeGeneration})
    if (!await refresh(projectId)) throw new Error(failed)
    if (!current()) return
    if (!activeThreadId) {
      chatRef.current?.preserveDraftForThread(threadId)
      select(threadId)
    } else requestAnimationFrame(() => void chatRef.current?.focusComposer())
  })
  return <Context.Provider value={{profiles, workspace, pending, loaded, chat, bind, select, newGroup, hasGroupDraft: !!group?.paused, open: (value = {}) => setPanel(value)}}>
    {children}
    {group && <Suspense fallback={null}>
      <NewGroup profiles={profiles} projects={projects} initialProjectId={group.projectId} initialBot={group.bot}
        suspended={!!group.paused || settingsOpen || !!panel} onPause={pauseGroup} onProfiles={setProfiles}
        onClose={()=>setGroup(undefined)}
        onAdd={()=>setPanel({initialTab:'new'})}
        onLocation={onLocation}
        onCreated={async (projectId,threadId)=>{
          const snapshot = await refresh(projectId)
          setGroup(undefined)
          if (snapshot?.threads.some(row=>row.id===threadId)) select(threadId)
          else setIssue(failed)
        }} />
    </Suspense>}
    {panel && <Suspense fallback={null}>
      <Manager {...panel} profiles={profiles} projects={projects}
        threads={workspace.threads} onClose={() => setPanel(undefined)} onProfiles={setProfiles}
        onChat={chat} onOpenThread={select} />
    </Suspense>}
    {issue && <div role="alert" className="bot-workspace-error no-drag">
      <span>{issue}</span>
      {!loaded && <button type="button" data-mm-label={t('chat.retryLoad')} onClick={() => {setIssue(''); retry(i=>i+1)}}>{t('chat.retryLoad')}</button>}
      <button type="button" data-mm-label={t('runtime.done')} onClick={() => setIssue('')}>{locale === 'en' ? 'Dismiss' : '知道了'}</button>
    </div>}
  </Context.Provider>
}
