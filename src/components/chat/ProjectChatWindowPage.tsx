import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ProjectChatSnapshot,
  ProjectChatThreadSnapshot,
  ProjectChatTranscriptItem,
  ProjectChatWindowViewState,
} from '../../project-chat-contract'
import type { ChatModelPick } from '../../claude-chat-types'
import type { WorkspaceAgentModeState } from '../useWorkspaceAgentMode'
import type { ThreadRunState, TranscriptItem, WorkspaceProject, WorkspaceThread } from '../types'
import { ProjectChatSnapshotController } from '../workspace-session'
import { ChatPage } from './ChatPage'
import { useAppWindowFollowup } from './use-app-window-followup'
import { useBrokerSnapshotSource } from './broker-snapshot-source'
import { usePublishedThreadChatStates } from './thread-chat-state-store'
import { chatWindowProject } from './thread-directory'
import { runtimeEditStatus } from '../runtime-event-state'
import { useI18n } from '../../i18n/i18n'
import { IconInline } from '../../icon-inline'
import './chat-window.css'

type WindowPageState =
  | { kind: 'loading' }
  | { kind: 'ready'; snapshot: ProjectChatSnapshot }
  | { kind: 'removed' }
  | { kind: 'error' }

const EMPTY_VIEW_STATE: Omit<ProjectChatWindowViewState, 'projectId'> = {
  schemaVersion: 1,
  draft: '',
  externalTaskSeenAt: 0,
  updatedAt: 0,
}

const inactiveAgentMode: WorkspaceAgentModeState = {
  enabled: false,
  todoEnabled: false,
  loading: false,
  message: '',
}

/** The window owns only view state; all Chat facts are broker snapshots. */
export function ProjectChatWindowPage({ projectId }: { projectId: string }) {
  const { t, locale } = useI18n()
  const [state, setState] = useState<WindowPageState>({ kind: 'loading' })
  const [selectedThreadId, setSelectedThreadId] = useState<string | undefined>()
  const [creatingNewThread, setCreatingNewThread] = useState(false)
  const [newThreadModelPick, setNewThreadModelPick] = useState<ChatModelPick | undefined>()
  const [status, setStatus] = useState('')
  const controllerRef = useRef(new ProjectChatSnapshotController())
  const viewStateRef = useRef<ProjectChatWindowViewState>({ ...EMPTY_VIEW_STATE, projectId })
  const saveTimerRef = useRef<number | undefined>(undefined)
  const pendingPatchRef = useRef<Partial<Pick<ProjectChatWindowViewState, 'selectedThreadId' | 'externalTaskSeenAt' | 'bounds'>>>({})

  const flushViewState = useCallback(() => {
    const patch = pendingPatchRef.current
    if (saveTimerRef.current !== undefined) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = undefined
    }
    pendingPatchRef.current = {}
    if (Object.keys(patch).length) void window.projectChat?.saveWindowViewState({ projectId, patch }).catch(() => undefined)
  }, [projectId])

  const queueViewState = useCallback((patch: Partial<Pick<ProjectChatWindowViewState, 'selectedThreadId' | 'externalTaskSeenAt' | 'bounds'>>) => {
    const current = viewStateRef.current
    const changed = Object.entries(patch).some(([key, value]) => current[key as keyof typeof patch] !== value)
    if (!changed) return
    viewStateRef.current = { ...current, ...patch }
    pendingPatchRef.current = { ...pendingPatchRef.current, ...patch }
    if (saveTimerRef.current !== undefined) window.clearTimeout(saveTimerRef.current)
    if ('selectedThreadId' in patch) flushViewState()
    else saveTimerRef.current = window.setTimeout(flushViewState, 300)
  }, [flushViewState])

  const refreshSnapshot = useCallback(async () => {
    const controller = controllerRef.current
    const result = await window.projectChat?.getSnapshot(projectId)
    if (controller !== controllerRef.current) return
    if (!result) return setState({ kind: 'error' })
    if (result.ok) {
      const current = controller.snapshot(projectId)
      if (current && current.routeGeneration === result.value.routeGeneration && current.sequence > result.value.sequence) return
      controller.adopt(result.value)
      setState({ kind: 'ready', snapshot: result.value })
    } else if (result.error.code === 'project-not-found') setState({ kind: 'removed' })
    else setState({ kind: 'error' })
  }, [projectId])

  const recheckDirectories = useCallback(() => {
    void refreshSnapshot().catch(() => undefined)
  }, [refreshSnapshot])

  useEffect(() => {
    controllerRef.current = new ProjectChatSnapshotController()
    const api = window.projectChat
    if (!api) {
      setState({ kind: 'error' })
      return
    }
    let active = true
    let selectedByHost = false
    const unsubscribe = api.onEvent((event) => {
      if (event.type === 'select-thread') {
        if (!active || event.projectId !== projectId) return
        selectedByHost = true
        setCreatingNewThread(false)
        setNewThreadModelPick(undefined)
        setSelectedThreadId(event.threadId)
        queueViewState({ selectedThreadId: event.threadId })
        recheckDirectories()
        return
      }
      if (event.type !== 'snapshot') return
      if (!active || event.projectId !== projectId) return
      const outcome = controllerRef.current.accept(event)
      if (outcome === 'accepted') setState({ kind: 'ready', snapshot: event.snapshot })
      if (outcome === 'gap') void refreshSnapshot()
    })
    void Promise.all([api.getWindowViewState(projectId), api.getSnapshot(projectId)]).then(([saved, snapshot]) => {
      if (!active) return
      if (saved.ok && !selectedByHost) {
        viewStateRef.current = saved.value
        setSelectedThreadId(saved.value.selectedThreadId)
        setCreatingNewThread(!!saved.value.newThreadSelected ||
          (!saved.value.selectedThreadId && snapshot.ok && !snapshot.value.threads.some(row => !row.archivedAt)))
      }
      if (snapshot.ok) {
        const current = controllerRef.current.snapshot(projectId)
        if (current && current.routeGeneration === snapshot.value.routeGeneration && current.sequence > snapshot.value.sequence) return
        controllerRef.current.adopt(snapshot.value)
        setState({ kind: 'ready', snapshot: snapshot.value })
      } else if (snapshot.error.code === 'project-not-found') setState({ kind: 'removed' })
      else setState({ kind: 'error' })
    }).catch(() => { if (active) setState({ kind: 'error' }) })
    const flush = () => flushViewState()
    window.addEventListener('focus', recheckDirectories)
    window.addEventListener('blur', flush)
    window.addEventListener('beforeunload', flush)
    return () => {
      active = false
      unsubscribe()
      window.removeEventListener('focus', recheckDirectories)
      window.removeEventListener('blur', flush)
      window.removeEventListener('beforeunload', flush)
      flushViewState()
    }
  }, [flushViewState, projectId, queueViewState, recheckDirectories, refreshSnapshot])

  const snapshot = state.kind === 'ready' ? state.snapshot : undefined
  // 与主窗口共用一条读取路径：ChatPage 只从 store 与 broker seam 取数据。
  const brokerSnapshots = useBrokerSnapshotSource(projectId, snapshot)
  const windowThreads = useMemo(() => (snapshot ? snapshot.threads.map(threadFromSnapshot) : []), [snapshot])
  usePublishedThreadChatStates(projectId, windowThreads)
  useEffect(() => {
    if (!snapshot) return
    if (creatingNewThread) return
    const selected = snapshot.threads.find((thread) => thread.id === selectedThreadId && !thread.archivedAt)
    if (selected) return
    const nextId = [...snapshot.threads].filter((thread) => !thread.archivedAt).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id
    if (nextId === selectedThreadId) return
    setSelectedThreadId(nextId)
    queueViewState({ selectedThreadId: nextId })
  }, [creatingNewThread, queueViewState, selectedThreadId, snapshot])

  useEffect(() => {
    if (!snapshot) return
    void window.projectChat?.reportPresenceSelection({ projectId, selectedThreadId }).catch(() => undefined)
  }, [projectId, selectedThreadId, snapshot])

  const selectThread = useCallback((threadId: string) => {
    const nextId = threadId || undefined
    setCreatingNewThread(false)
    setNewThreadModelPick(undefined)
    setSelectedThreadId(nextId)
    queueViewState({ selectedThreadId: nextId })
    recheckDirectories()
  }, [queueViewState, recheckDirectories])

  const beginNewThread = useCallback(() => {
    setCreatingNewThread(true)
    setSelectedThreadId(undefined)
    queueViewState({ selectedThreadId: undefined })
    recheckDirectories()
  }, [queueViewState, recheckDirectories])

  const openUnreadExternal = useCallback(() => {
    const latest = snapshot?.latestUnreadExternalThreadId
    if (!latest) return
    const seenAt = Date.now(); selectThread(latest); queueViewState({ externalTaskSeenAt: seenAt })
    void window.projectChat?.markExternalTasksSeen(projectId, seenAt)
  }, [projectId, queueViewState, selectThread, snapshot])

  const activeThread = windowThreads.find(thread => thread.id === selectedThreadId && !thread.archivedAt)
  const appFollowup = useAppWindowFollowup(projectId, snapshot?.routeGeneration, activeThread, locale === 'en')
  if (state.kind === 'loading') return <main className="chat-window" aria-label={t('projectChatWindow.aria')}><p>{t('projectChatWindow.loading')}</p></main>
  if (state.kind === 'removed') return <main className="chat-window" aria-label={t('projectChatWindow.aria')}><p role="alert">{t('projectChatWindow.removed')}</p></main>
  if (state.kind === 'error' || !snapshot) return <main className="chat-window" aria-label={t('projectChatWindow.aria')}><p role="alert">{t('projectChatWindow.unavailable')}</p></main>

  const project = projectFromSnapshot(snapshot)
  const threads = windowThreads
  const isNewThread = creatingNewThread || !activeThread
  const chatProject = chatWindowProject(project, isNewThread ? undefined : snapshot.threads.find(thread => thread.id === selectedThreadId))
  const runtimeStatus = runtimeEditStatus(t, snapshot.runtimeEdit)
  const botHint = activeThread?.bot?.active && !appFollowup?.send && !appFollowup?.issue
    ? (locale === 'en' ? 'Continue this Bot chat in the main window.' : '请在主窗口继续与 Bot 聊天。')
    : undefined

  return (
    <main className="chat-window chat-window--ready" aria-label={t('projectChatWindow.projectAria', { project: project.name })}>
      <header className="chat-window__header">
        <div className="chat-window__identity">
          <span className="chat-window__identity-icon" aria-hidden="true"><IconInline name="message" /></span>
          <span className="chat-window__identity-copy">
            <h1 title={project.name}>{project.name}</h1>
            <span>{t('projectChatWindow.chatSuffix')}</span>
          </span>
          {chatProject.pathMissing ? <p role="alert">{t(isNewThread ? 'projectChatWindow.pathMissing' : 'projectChatWindow.threadFolderMissing')}<button data-mm-label={t('projectChatWindow.recoverPath')} type="button" onClick={() => void window.projectChat?.openProjectPathRecovery(projectId)}>{t('projectChatWindow.recoverPath')}</button></p> : null}
        </div>
        <div className="chat-window__actions">
          <label className="chat-window__thread-picker">
            <span className="sr-only">{t('projectChatWindow.thread')}</span>
            <IconInline name="message" className="chat-window__thread-icon" />
            <select data-mm-label={t('projectChatWindow.thread')} aria-label={t('projectChatWindow.thread')} value={isNewThread ? '' : selectedThreadId ?? ''} onChange={(event) => selectThread(event.target.value)}><option value="" disabled>{threads.length ? t('projectChatWindow.chooseThread') : t('projectChatWindow.noThreads')}</option>{threads.filter((thread) => !thread.archivedAt).map((thread) => <option key={thread.id} value={thread.id}>{thread.title}</option>)}</select>
            <IconInline name="chevron" className="chat-window__thread-chevron" />
          </label>
          <span className="chat-window__action-divider" aria-hidden="true" />
          <button data-mm-label={t('projectChatWindow.newThread')} type="button" className="btn chat-window__new-thread" aria-pressed={isNewThread} onClick={beginNewThread}><IconInline name="plus" />{t('projectChatWindow.newThread')}</button>
        </div>
      </header>
      <div className="chat-window__notices" aria-live="polite">
        {botHint && <p className="chat-window__status" role="status">{botHint}</p>}
        {runtimeStatus ? <p className="chat-window__status" role={runtimeStatus.alert ? 'alert' : 'status'} aria-busy={runtimeStatus.busy}>{runtimeStatus.message}</p> : null}
        {snapshot.unreadExternalTaskCount ? <button data-mm-label={`新任务，${snapshot.unreadExternalTaskCount} 条`} type="button" className="chat-window__unread" aria-label={`新任务，${snapshot.unreadExternalTaskCount} 条`} onClick={openUnreadExternal}>新任务（{snapshot.unreadExternalTaskCount}）</button> : null}
        {status ? <p className="chat-window__status" role="status">{status}</p> : null}
      </div>
      <ChatPage
        appFollowup={appFollowup} submitBlockedReason={botHint} hidden={false} activeProject={chatProject} activeThread={activeThread} projectChatSnapshots={brokerSnapshots} projectChatEnabled agentStatusSnapshot={null}
        threads={threads} projects={[project]} projectOrderIds={[projectId]} threadRunStates={runStatesFromSnapshot(snapshot)} onStatusChange={setStatus}
        onNewThread={beginNewThread} onForkThread={() => undefined} onCreateProject={() => undefined} onSelectProject={() => undefined} onSelectThread={selectThread}
        onThreadChatStateChange={() => undefined} onThreadPromptSubmit={() => undefined} onThreadRunStateChange={() => undefined} onThreadCompletionStateChange={() => undefined}
        projectHomeModelPick={isNewThread ? newThreadModelPick : undefined} onProjectHomeModelPickChange={(_projectId, pick) => setNewThreadModelPick(pick)}
        onRefreshAgentStatus={() => undefined} agentMode={inactiveAgentMode} agentModeEnabled={false} todoEnabled={false} agentModeLoading={false}
        agentSettingsOpen={false} agentSettingsPanel="project" onOpenAgentSettings={() => undefined} onAgentSettingsPanelChange={() => undefined} onCloseAgentSettings={() => undefined}
        homeModeResetKey={0} hiddenSkillPaths={[]} onCreateHomePluginCardThread={() => undefined} onEditHomePluginCard={() => undefined} onOpenProjectFile={() => undefined}
        onRunProjectSkill={() => undefined} onStopProjectSkillRun={() => undefined} projectWindow
      />
    </main>
  )
}

function projectFromSnapshot(snapshot: ProjectChatSnapshot): WorkspaceProject {
  return { id: snapshot.project.id, name: snapshot.project.name, path: '', pathMissing: snapshot.project.pathMissing, createdAt: 0, updatedAt: snapshot.workspaceRevision }
}

function threadFromSnapshot(thread: ProjectChatThreadSnapshot): WorkspaceThread {
  return {
    bot: thread.bot, id: thread.id, projectId: thread.projectId, title: thread.title, purpose: thread.purpose, homePluginSlug: thread.homePluginSlug,
    skillCommand: thread.skillCommand, skillTitle: thread.skillTitle, createdAt: thread.createdAt, updatedAt: thread.updatedAt,
    pinnedAt: thread.pinnedAt, archivedAt: thread.archivedAt, creationSource: { kind: 'user' },
    chatState: { model: thread.chatState.model, modelPick: thread.chatState.modelPick, tasks: thread.chatState.tasks, items: thread.chatState.items.map(transcriptItemFromSnapshot) },
  }
}

function transcriptItemFromSnapshot(item: ProjectChatTranscriptItem): TranscriptItem {
  if (item.type === 'message') return { ...item, attachments: item.attachments?.map((attachment) => ({ ...attachment, path: '' })) }
  if (item.type === 'file_diff') return { ...item, requestId: '', files: item.files.map((file) => ({ ...file, path: file.relativePath })) }
  return item
}

function runStatesFromSnapshot(snapshot: ProjectChatSnapshot): Record<string, ThreadRunState> {
  const states: Record<string, ThreadRunState> = {}
  for (const run of snapshot.runs) {
    if (run.phase === 'succeeded' || run.phase === 'failed' || run.phase === 'cancelled') continue
    states[run.threadId] = { requestId: run.requestId, status: run.phase === 'waiting_permission' ? 'waiting' : run.phase === 'waiting_answer' ? 'asking' : 'running', startedAt: run.startedAt, updatedAt: run.finishedAt ?? run.startedAt }
  }
  return states
}
