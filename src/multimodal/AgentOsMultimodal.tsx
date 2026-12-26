import { useAiBridge } from '@xue160709/omni-ui-react/ai-bridge'
import type { ActionContext } from '@xue160709/omni-ui-core'
import {
  useActionExecutor,
  useInteractionApi,
  type ActionExecutionResult,
  type ResolvedInteraction,
} from '@xue160709/omni-ui-react'
import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react'

import { OPEN_AGENT_STATUS_EVENT } from '../app-events'
import type { AppSearchScope, AppViewId, ProjectSkillRunRequest, SettingsCategoryId, WorkspaceProject, ThreadMetadata } from '../components/types'
import type { ChatPageHandle } from '../components/chat/ChatPage'
import { threadChatStore } from '../components/chat/thread-chat-state-store'
import { liveExchange } from '../live/workspace'
import type { LiveRequest } from '../live/contract'
import type { ThreadRunStatus } from '../components/types'
import { backendDisplayName, providerHasCredential, resolveEffectiveModelPick } from '../model-pick'
import { useI18n } from '../i18n/i18n'
import {
  agentStatusOpenAction,
  appNavigateAction,
  composerSendAction,
  composerSetTextAction,
  currentProjectPinAction,
  currentThreadPinAction,
  currentThreadArchiveAction,
  taskCardCreateAction,
  taskCardRefreshAllAction,
  mcpToggleAction,
  modelSwitchAction,
  projectPinAction,
  projectSwitchAction,
  settingsDescribeAction,
  searchOpenAction,
  settingsOpenAction,
  sidebarSetAction,
  sidePanelOpenAction,
  skillRunAction,
  systemOpenAppAction,
  systemOpenUrlAction,
  taskCardOpenAction,
  taskCardRefreshAction,
  threadArchiveAction,
  threadNewAction,
  threadPinAction,
  threadSwitchAction,
  type AppNavigateParams,
  type ProjectPinParams,
  type ThreadPinParams,
  type ThreadArchiveParams,
} from './actions'
import { describeSettingsSnapshot, type TranslateFn } from './settings-describe'
import { normalizeExternalUrl } from './voice-targets'
import { bridgeOptions } from './ai-bridge'
import { VoiceCommandSession, type VoiceContext } from './voice-session'
import { previewCommand, type BoundTarget } from './voice-preview'
import { requestTaskCard } from './task-card-bridge'

type AgentOsMultimodalRuntimeProps = {
  liveRuns: Record<string, { status: ThreadRunStatus }>
  activeViewId: AppViewId
  settingsCategory: SettingsCategoryId
  sidebarCollapsed: boolean
  activeProject: WorkspaceProject
  activeThread: ThreadMetadata | undefined
  projects: WorkspaceProject[]
  threads: ThreadMetadata[]
  projectSkills: ProjectSkillRunRequest[]
  chatRef: RefObject<ChatPageHandle | null>
  onNavigateView: (view: Exclude<AppViewId, 'settings'>) => void
  onSelectProject: (projectId: string) => void
  onSelectThread: (threadId: string) => void
  onToggleProjectPinned: (projectId: string, pinned: boolean) => Promise<boolean>
  onToggleThreadPinned: (threadId: string, pinned: boolean) => Promise<boolean>
  onRunProjectSkill: (projectId: string, skill: ProjectSkillRunRequest, preserveComposerDraft?: boolean) => Promise<boolean>
  onNewThread: (projectId: string) => Promise<string | void>
  onOpenSettingsCategory: (category: SettingsCategoryId) => void
  onSetSidebarCollapsed: (collapsed: boolean) => void
  onArchiveThread: (threadId: string) => Promise<boolean>
}

export function AgentOsMultimodalRuntime({
  liveRuns,
  activeViewId,
  settingsCategory,
  sidebarCollapsed,
  activeProject,
  activeThread,
  projects,
  threads,
  projectSkills,
  chatRef,
  onNavigateView,
  onSelectProject,
  onSelectThread,
  onToggleProjectPinned,
  onToggleThreadPinned,
  onRunProjectSkill,
  onNewThread,
  onOpenSettingsCategory,
  onSetSidebarCollapsed,
  onArchiveThread,
}: AgentOsMultimodalRuntimeProps) {
  const { t } = useI18n()
  // Bind typed requests to the target the user actually saw, including a
  // switch away and back. Renaming that same target only updates its label.
  const contextToken = useMemo(() => crypto.randomUUID(), [activeProject.id, activeProject.path, activeThread?.id])
  useLayoutEffect(() => {
    void window.desktop?.publishVoiceContext?.({
      token: contextToken, project: activeProject.name, thread: activeThread?.title ?? null, root: activeProject.path,
    }).catch(() => { /* The panel keeps its unavailable state until the next update. */ })
  }, [contextToken, activeProject.name, activeProject.path, activeThread?.title])
  useLayoutEffect(() => () => {
    void window.desktop?.publishVoiceContext?.(null).catch(() => {})
  }, [])
  const api = useInteractionApi()
  const bridge = useAiBridge(bridgeOptions)
  const binding = useRef<{ commandId: string; target: BoundTarget } | null>(null)
  const bound = (id?: string) => binding.current?.commandId === id ? binding.current?.target : undefined
  const stale = () => ({ status: 'rejected' as const, reason: t('multimodal.candidateExpired'), code: 'target_changed' })
  const submitChat = async (text: string) => {
    const chat = chatRef.current
    if (!chat) return false
    const options = { preserveComposerDraft: true }
    return activeThread?.id
      ? chat.submitPromptInThread(activeProject.id, activeThread.id, text, options)
      : chat.submitPromptInNewThread(activeProject.id, text, options)
  }

  const projectIds = useMemo(() => new Set(projects.map((project) => project.id)), [projects])
  const threadIds = useMemo(() => new Set(threads.filter((thread) => !thread.archivedAt).map((thread) => thread.id)), [threads])

  useActionExecutor(appNavigateAction, ({ view }) => {
    const nextView = normalizeAppView(view)
    const message = t('multimodal.openedView', { view: appViewLabel(t, nextView) })
    const leaveThread = nextView === 'home' && Boolean(activeThread)
    if (leaveThread) onSelectProject(activeProject.id)
    onNavigateView(nextView)
    return { status: activeViewId === nextView && !leaveThread ? 'unchanged' : 'changed', reason: message, message }
  })

  useActionExecutor(projectSwitchAction, ({ projectId }, context) => {
    const targetProjectId = context.target.entity?.id ?? projectId
    if (!targetProjectId || !projectIds.has(targetProjectId)) {
      return { status: 'rejected', reason: t('multimodal.projectNotFound'), code: 'project_not_found' }
    }
    onSelectProject(targetProjectId)
    const project = projects.find((item) => item.id === targetProjectId)
    return { status: 'changed', message: t('multimodal.projectOpened', { name: project?.name ?? t('multimodal.targetProject') }) }
  })

  const pinProject = async (params: ProjectPinParams): Promise<ActionExecutionResult> => {
    const project = projects.find((item) => item.id === params.projectId)
    if (!project) return { status: 'rejected', reason: t('multimodal.projectNotFound'), code: 'project_not_found' }
    const alreadyPinned = Boolean(project.pinnedAt)
    const message = t(params.pinned ? 'multimodal.projectPinned' : 'multimodal.projectUnpinned', { name: project.name })
    if (alreadyPinned === params.pinned) return { status: 'unchanged', reason: message }
    if (!await onToggleProjectPinned(project.id, params.pinned)) return stale()
    return { status: 'changed', message }
  }
  useActionExecutor(projectPinAction, pinProject)
  useActionExecutor(currentProjectPinAction, pinProject)

  useActionExecutor(threadSwitchAction, ({ threadId }, context) => {
    const targetThreadId = context.target.entity?.id ?? threadId
    if (!targetThreadId || !threadIds.has(targetThreadId)) {
      return { status: 'rejected', reason: t('multimodal.threadNotFound'), code: 'thread_not_found' }
    }
    onSelectThread(targetThreadId)
    const thread = threads.find((item) => item.id === targetThreadId)
    const message = t('multimodal.threadOpened', { title: thread?.title ?? t('multimodal.targetThread') })
    return { status: activeThread?.id === targetThreadId ? 'unchanged' : 'changed', reason: message, message }
  })

  const pinThread = async (params: ThreadPinParams): Promise<ActionExecutionResult> => {
    const thread = threads.find((item) => item.id === params.threadId && !item.archivedAt)
    if (!thread) return { status: 'rejected', reason: t('multimodal.threadNotFound'), code: 'thread_not_found' }
    const alreadyPinned = Boolean(thread.pinnedAt)
    const message = t(params.pinned ? 'multimodal.threadPinned' : 'multimodal.threadUnpinned', { title: thread.title })
    if (alreadyPinned === params.pinned) return { status: 'unchanged', reason: message }
    if (!await onToggleThreadPinned(thread.id, params.pinned)) return stale()
    return { status: 'changed', message }
  }
  useActionExecutor(threadPinAction, pinThread)
  useActionExecutor(currentThreadPinAction, pinThread)

  useActionExecutor(threadNewAction, async () => {
    const threadId = await onNewThread(activeProject.id)
    return threadId
      ? { status: 'changed', message: t('multimodal.threadCreated'), data: { threadId } }
      : { status: 'failed', reason: t('multimodal.threadCreateFailed'), error: new Error('thread.new failed') }
  })

  useActionExecutor(settingsOpenAction, ({ category }) => {
    const nextCategory = normalizeSettingsCategory(category)
    onOpenSettingsCategory(nextCategory)
    return { status: 'changed', message: t('multimodal.settingsOpened', { category: settingsCategoryLabel(t, nextCategory) }) }
  })

  useActionExecutor(settingsDescribeAction, async (params) => {
    if (params.topic !== 'models' || !window.claudeChat?.getSettings) {
      return describeSettingsSnapshot(api.getSnapshot(), activeViewId, settingsCategory, params, t)
    }
    // This question is also valid outside the settings page. Read the effective
    // thread pick instead of assuming the global default is the current model.
    const [{ settings }, cliSettings] = await Promise.all([
      window.claudeChat.getSettings(),
      window.claudeChat.getBackendSettings?.().catch(() => undefined),
    ])
    const pick = chatRef.current?.currentModelPick() ?? resolveEffectiveModelPick(settings, undefined, cliSettings)
    const providers = settings.providers
    const provider = providers.find((item) => item.id === pick?.providerId)
    const snapshot = api.getSnapshot()
    const summary = {
      id: 'agentos.settings.models.summary', type: 'container' as const, role: 'group',
      state: {
        providerNames: providers.map((item) => item.name || item.id),
        providerCount: providers.length,
        configuredProviderCount: providers.filter(providerHasCredential).length,
        activeProviderName: provider?.name, activeModel: pick?.anthropicModel,
      },
    }
    return describeSettingsSnapshot({ ...snapshot, visibleObjects: [summary, ...snapshot.visibleObjects] }, activeViewId, settingsCategory, params, t)
  })

  useActionExecutor(searchOpenAction, ({ scope, query }) => {
    const nextScope = normalizeSearchScope(scope)
    window.dispatchEvent(new CustomEvent('agentos:open-search', { detail: { scope: nextScope, query } }))
    return { status: 'changed', message: t('multimodal.searchOpened', { scope: searchScopeLabel(t, nextScope) }) }
  })

  useActionExecutor(sidebarSetAction, ({ collapsed }) => {
    if (sidebarCollapsed !== collapsed) onSetSidebarCollapsed(collapsed)
    const message = t(collapsed ? 'multimodal.sidebarCollapsed' : 'multimodal.sidebarExpanded')
    return sidebarCollapsed === collapsed
      ? { status: 'unchanged', reason: message }
      : { status: 'changed', message }
  })

  useActionExecutor(sidePanelOpenAction, ({ panel, open }) => {
    const nextPanel = panel === 'files' ? 'files' : 'files'
    window.dispatchEvent(new CustomEvent('agentos:open-side-panel', { detail: { panel: nextPanel, open: open !== false } }))
    return { status: 'changed', message: t(open === false ? 'multimodal.filePanelClosed' : 'multimodal.filePanelOpened') }
  })

  useActionExecutor(agentStatusOpenAction, ({ refresh }) => {
    window.dispatchEvent(new CustomEvent(OPEN_AGENT_STATUS_EVENT, { detail: { refresh: refresh === true } }))
    return { status: 'changed', message: t(refresh ? 'multimodal.agentStatusRefreshed' : 'multimodal.agentStatusOpened') }
  })

  useActionExecutor(composerSetTextAction, ({ text }) => {
    if (!chatRef.current) return { status: 'rejected', reason: t('multimodal.chatBridgeUnavailable'), code: 'chat_unavailable' }
    chatRef.current.setComposerText(text)
    return { status: 'changed', message: t('multimodal.composerTextSet') }
  })

  useActionExecutor(composerSendAction, async ({ text }) => {
    const submitted = text ? await submitChat(text) : await chatRef.current?.submitComposerDraft()
    return submitted
      ? { status: 'changed', message: t('multimodal.composerSent') }
      : { status: 'rejected', reason: t('multimodal.chatSubmitFailed'), code: 'submit_rejected' }
  })

  const cardAction = async (action: 'open' | 'refresh', taskCardId?: string): Promise<ActionExecutionResult> => {
    if (activeViewId !== 'home' || !await requestTaskCard(activeProject.id, action, taskCardId)) {
      return { status: 'rejected', reason: t('multimodal.taskCardUnavailable'), code: 'card_unavailable' }
    }
    return { status: 'changed', message: t(action === 'open' ? 'multimodal.taskCardOpened' : 'multimodal.taskCardsRefreshed') }
  }
  useActionExecutor(taskCardCreateAction, () => cardAction('open'))
  useActionExecutor(taskCardRefreshAllAction, () => cardAction('refresh'))
  useActionExecutor(taskCardOpenAction, ({ taskCardId }) => taskCardId ? cardAction('open', taskCardId) : stale())
  useActionExecutor(taskCardRefreshAction, ({ taskCardId }) => taskCardId ? cardAction('refresh', taskCardId) : stale())

  useActionExecutor(skillRunAction, async (_, context) => {
    const target = bound(context.command?.commandId)
    if (target?.type !== 'skill') return stale()
    const submitted = await onRunProjectSkill(activeProject.id, target.skill, true)
    return submitted
      ? { status: 'changed', message: t('multimodal.skillRun', { title: target.skill.title }) }
      : { status: 'rejected', reason: t('multimodal.chatSubmitFailed'), code: 'submit_rejected' }
  })

  useActionExecutor(systemOpenAppAction, async ({ appName }) => {
    const result = await window.desktop?.openApp?.(appName)
    if (!result) return { status: 'unsupported', reason: t('multimodal.openAppUnsupported') }
    return result.ok
      ? { status: 'changed', message: result.message }
      : { status: 'rejected', reason: result.message, code: 'app_not_found' }
  })

  useActionExecutor(systemOpenUrlAction, async ({ url }) => {
    const target = normalizeExternalUrl(url)
    if (!target) return { status: 'rejected', reason: t('multimodal.invalidUrl', { url }), code: 'invalid_url' }
    if (!window.desktop?.openExternal) return { status: 'unsupported', reason: t('multimodal.openUrlUnsupported') }
    try {
      await window.desktop.openExternal(target.href)
      return { status: 'changed', message: t('multimodal.urlOpened', { label: target.label }) }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { status: 'failed', reason: t('multimodal.urlOpenFailed', { message }), error: new Error(message) }
    }
  })

  useActionExecutor(modelSwitchAction, async (_, context) => {
    const target = bound(context.command?.commandId)
    if (target?.type !== 'model') return stale()
    const changed = await chatRef.current?.selectModel(target.pick, activeProject.id, activeThread?.id)
    return changed
      ? { status: 'changed', message: t('multimodal.modelSwitched', { name: target.pick.anthropicModel }) }
      : { status: 'rejected', reason: t('multimodal.modelBusy'), code: 'model_unavailable' }
  })

  useActionExecutor(mcpToggleAction, async (_, context) => {
    const target = bound(context.command?.commandId)
    if (target?.type !== 'mcp') return stale()
    const { name, enabled, version } = target
    const saved = await window.desktop?.saveAgentModeSettings?.(activeProject.path, {
      mcpServerOverrides: { [name]: { enabled } },
      expectedMcpVersion: version,
    })
    if (saved?.ok === false && saved.code === 'mcp_changed') return stale()
    if (!saved?.ok || saved.settings.mcpServerOverrides[name]?.enabled !== enabled) {
      return { status: 'rejected', reason: t('multimodal.mcpBridgeUnavailable'), code: 'mcp_unavailable' }
    }
    window.dispatchEvent(new CustomEvent('agentos:project-agent-settings-changed', { detail: { projectPath: activeProject.path } }))
    return { status: 'changed', message: t(enabled ? 'multimodal.mcpEnabled' : 'multimodal.mcpDisabled', { name }) }
  })

  const archiveThread = async ({ threadId }: ThreadArchiveParams, context: ActionContext): Promise<ActionExecutionResult> => {
    const target = bound(context.command?.commandId)
    if (!threadId || target?.type !== 'archive' || target.threadId !== threadId || !threadIds.has(threadId)) return stale()
    if (!await onArchiveThread(threadId)) return stale()
    return { status: 'changed', message: t('multimodal.threadArchived') }
  }
  useActionExecutor(threadArchiveAction, archiveThread)
  useActionExecutor(currentThreadArchiveAction, archiveThread)

  const onResolved = useRef<((last?: ResolvedInteraction) => void) | null>(null)
  useLayoutEffect(() => {
    onResolved.current?.(api.lastResolution)
    onResolved.current = null
  }, [api.lastResolution])
  const liveBackend = () => {
    const pick = chatRef.current?.currentModelPick()
    return pick ? backendDisplayName(pick.backendId) : ''
  }
  const inspectLive = useRef<(request: LiveRequest, session: VoiceCommandSession) => void>(() => {})
  inspectLive.current = (request, session) => {
    if (request.type === 'settings') return
    if (request.tool === 'dispatch_agent_task' || request.tool === 'execute_ui_command') session.captureLive(request.id)
    const state = threadChatStore.read(activeThread?.id)
    const watch = request.watch
    const watchedId = watch?.threadId || activeThread?.id
    let tracked
    if (watch?.projectId === activeProject.id && watchedId &&
        threads.some(thread => thread.id === watchedId && thread.projectId === activeProject.id && !thread.archivedAt)) {
      const { phase, matches, questionId } = liveExchange(
        threadChatStore.read(watchedId).items, liveRuns[watchedId]?.status, undefined, watch,
      )
      if (matches && questionId) tracked = { phase, questionId, threadId: watchedId }
    }
    void window.desktop?.sendGeminiLiveWorkspace?.(request.id, {
      projectId: activeProject.id, threadId: activeThread?.id ?? '',
      project: activeProject.name.slice(0, 120), thread: activeThread?.title.slice(0, 120) ?? '',
      backend: liveBackend(), page: activeViewId === 'settings' ? 'settings/' + settingsCategory : activeViewId,
      ...liveExchange(state.items, activeThread ? liveRuns[activeThread.id]?.status : undefined, request.tool),
      tracked,
    }).catch(() => { /* 主进程对无响应的工具有超时保护 */ })
  }
  const contextRef = useRef<VoiceContext | null>(null)
  contextRef.current = {
    api, bridge, t, projects, threads, submitChat, liveBackend, contextToken,
    afterResolution: (resolution) => api.lastResolution === resolution
      ? Promise.resolve(true)
      : new Promise((resolve) => { onResolved.current = (last) => resolve(last === resolution) }),
    preview: async (command) => {
      const preview = await previewCommand(command, activeProject, threads, projects, projectSkills, api.getSnapshot(), t, chatRef.current?.currentModelPick()?.backendId)
      if ('target' in preview) binding.current = { commandId: command.commandId, target: preview.target }
      return preview
    },
  }
  useEffect(() => {
    const session = new VoiceCommandSession(() => contextRef.current!)
    const unsubscribeLive = window.desktop?.onGeminiLiveRequest?.(request => inspectLive.current(request, session))
    const unsubscribeCapture = window.desktop?.onVoiceCapture?.((id) => {
      const ready = session.capture(id)
      void window.desktop?.acknowledgeVoiceCapture?.(id, ready).catch(() => { /* 未收到确认时主进程不启动录音。 */ })
    })
    const unsubscribe = window.desktop?.onVoiceCommandRequest?.((event) => void session.submit(event))
    const unsubscribeResponse = window.desktop?.onVoiceCommandResponse?.((event) => void session.respond(event))
    return () => {
      unsubscribe?.()
      unsubscribeCapture?.()
      unsubscribeLive?.()
      unsubscribeResponse?.()
      onResolved.current?.()
      onResolved.current = null
      session.dispose()
    }
  }, [])

  return null
}

function normalizeSettingsCategory(value: string | undefined): SettingsCategoryId {
  if (
    value === 'general' ||
    value === 'search' ||
    value === 'weixin' ||
    value === 'mcp' ||
    value === 'skills' ||
    value === 'updates' ||
    value === 'agent' ||
    value === 'developer'
  ) {
    return value
  }
  return 'general'
}

function normalizeAppView(value: AppNavigateParams['view'] | undefined): Exclude<AppViewId, 'settings'> {
  return value === 'docs' ? 'docs' : 'home'
}

function normalizeSearchScope(value: string | undefined): AppSearchScope {
  if (
    value === 'chats' ||
    value === 'files' ||
    value === 'memory' ||
    value === 'messages' ||
    value === 'skills' ||
    value === 'tasks'
  ) {
    return value
  }
  return 'all'
}

function appViewLabel(t: TranslateFn, view: Exclude<AppViewId, 'settings'>): string {
  if (view === 'weixin') return t('wx.title')
  return t(view === 'docs' ? 'multimodal.view.docs' : 'multimodal.view.home')
}

function settingsCategoryLabel(t: TranslateFn, category: SettingsCategoryId): string {
  if (category === 'weixin') return t('wx.title')
  return t(`multimodal.settingsCategory.${category}`)
}

function searchScopeLabel(t: TranslateFn, scope: AppSearchScope): string {
  return t(`multimodal.searchScope.${scope}`)
}
