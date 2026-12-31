import { matchesPersonalHome } from './personal-chat'
import { awarenessGrant } from './project-awareness-turn'
import { allowsChat } from '../src/project-app/navigation'
import type {
  ChatModelPick,
  ClaudeChatEvent,
  ClaudeChatSubmitPayload,
  ClaudeFileRewindResult,
  ClaudePermissionMode,
} from '../src/claude-chat-types'
import { allowsLibrary, declinesLibrary, libraryTurnKey, parseLibraryRefs } from './library/turn'
import { randomUUID } from 'node:crypto'
import { isCurrentDirectory, projectDirectories } from './agent-backends/project-directories'
import { attachmentMetadata, changedEditHint, editRequiresDraft, guardEdit } from '../src/chat-preflight'
import { publicGroup, copiedGroup, groupDelta } from '../src/group-chat'
import type { GroupCommit } from './collaboration/group-runtime'
import { familyLink } from '../src/thread-family'
import {
  botHomeId, botRef, isInternalHome, isPersonalHome, PERSONAL_HOME_ID, isBotHome, isGroupHome, groupHomeId, type NewGroupHome, withoutSessionSecrets,
  type BotBindInput, type BotLocation, type BotNewInput, type BotRef,
} from '../src/bot-profiles'
import {
  availableBot, bindAssistantMessages, botParticipants, botRewindKey, personalTurnKey, chatIdentity, checkedModelPick,
  conflictingBotSession, emptyBotWorkspace, ensureBotHome,
  publicBotBinding, scopedDigest, threadHandoff, type BotChatStore,
} from './bot-chat'
import { implicitBackendSwitch, normalizeModelPick, resolveBackendId, sameModelPick, sameModelTarget } from '../src/model-pick'
import {
  projectChatError,
  normalizeProjectChatRelativePath,
  projectChatBasename,
  type AnswerProjectPromptInput,
  type ArchiveProjectThreadInput,
  type CancelProjectRunInput,
  type ClaudeChatEventSink,
  type CreateProjectThreadInput,
  type CreateProjectThreadResult,
  type EditAndSubmitProjectRunInput,
  type ForkProjectThreadInput,
  type MarkProjectFileDiffReviewedInput,
  type RewindProjectFileDiffInput,
  type RewindProjectFileDiffResult,
  type ProjectChatInternalEvent,
  type ProjectChatInternalSnapshot,
  type ProjectChatOwnedPromptSnapshot,
  type ProjectChatResult,
  type ProjectChatRunSnapshot,
  type ProjectChatAttachment,
  type ProjectChatThreadSnapshot,
  type ProjectChatTranscriptItem,
  type SubmitProjectRunInput,
  type SubmitProjectRunResult,
  type SetProjectThreadModelInput,
  type SetProjectThreadPinnedInput,
} from '../src/project-chat-contract'
import type { ChatWorkspaceState, ProjectThreadCreationSource, WorkspaceProject, WorkspaceThread } from '../src/components/types'
import type { RuntimeEditCoordinator, RuntimeEditRunnerHook } from './runtime-edit-coordinator'
import {
  ChatBrokerCore,
  runtimeMutationTargetAllowed,
  type ChatBrokerPrompt,
  type ChatBrokerRequestRoute,
  type ChatBrokerRun,
  type ChatBrokerRunner,
} from './chat-broker-core'

const threadFolderMissing = '本对话的工作文件夹已断开或不再关联，请在项目设置中重新关联原文件夹，或使用 + 新建对话。'

export type ProjectChatBrokerStore = {
  read(): ChatWorkspaceState | null
  save(state: ChatWorkspaceState): Promise<ChatWorkspaceState>
  /** In-memory projection of the last committed state; used on the stream hot path. */
  current?(): ChatWorkspaceState | null
  /** Memory-only commit with a deferred durable write; used for mid-run deltas. */
  stage?(state: ChatWorkspaceState): ChatWorkspaceState
  /** Force any staged mutation to disk. */
  flushPending?(): Promise<void>
}

export type ProjectChatBrokerRunner = ChatBrokerRunner & {
  setRuntimeEditHook?(hook?: RuntimeEditRunnerHook): void
}

/** Main-internal authority only; never crosses the renderer seam. */
export type ProjectChatManagedRunInput = {
  projectId: string
  threadId: string
  title: string
  purpose: 'task-run'
  homePluginSlug: string
  text: string
  promptMode: 'home-plugin-task-run'
  agentModeSettingsOverride: { enabled: true; todoEnabled: boolean }
}

/** Determined from the registered sender, never from a renderer DTO. Internal
 * task callers supply no main-window authority. Runtime prompting is independent. */
export type ProjectChatRunContext = {
  projectRuntimePrompt?: boolean; mainWindow?: boolean
  /** Project-app approvals are checked again after queued work and model preparation. Never supplied by IPC. */
  appGuard?: (thread: WorkspaceThread) => void
}

export type ProjectChatBrokerOptions = {
  store: ProjectChatBrokerStore
  bots?: BotChatStore
  groups?: import('./group-homes').GroupHomes
  readProjectDefault?: (rootPath: string) => ChatModelPick | undefined
  groupBusy?: (threadId: string) => boolean
  runner: ProjectChatBrokerRunner
  now?: () => number
  createId?: (prefix: string) => string
  broadcast?: (event: ProjectChatInternalEvent) => void
  preflight?: import('./chat-preflight').ChatPreflight
  prepare?: import('./chat-preflight').PrepareChat
  permissionMode?: () => ClaudePermissionMode
  /** Production injects Main's workspace coordinator; tests may use the local queue. */
  runExclusive?: <T>(operation: () => Promise<T> | T) => Promise<T>
  promptOwnerCandidates?: (input: { projectId: string; threadId: string; routeGeneration: number }) => number[]
  runtimeEditCoordinator?: RuntimeEditCoordinator
  runtimeEditEligible?: (projectId: string) => boolean
  onProjectRunStarting?: (projectId: string, projectRoot: string) => Promise<void> | void
  onProjectRunTerminal?: (projectId: string, projectRoot: string) => Promise<void> | void
  /** Runtime facade 注入同一实例；省略时保持现有 Project facade 构造语义。 */
  core?: ChatBrokerCore
}

export class ProjectChatBroker implements ClaudeChatEventSink {
  private readonly sequences = new Map<string, number>()
  // Display only. Every actual submission checks projectDirectories again.
  private readonly directoryAvailability = new Map<string, Map<string, boolean>>()
  private readonly externalSeenAt = new Map<string, number>()
  private readonly now: () => number
  private readonly createId: (prefix: string) => string
  private readonly broadcast: (event: ProjectChatInternalEvent) => void
  private readonly permissionMode: () => ClaudePermissionMode
  readonly core: ChatBrokerCore
  private readonly unregisterCoreFacade: () => void

  constructor(private readonly options: ProjectChatBrokerOptions) {
    this.now = options.now ?? Date.now
    this.createId = options.createId ?? ((prefix) => `${prefix}-${randomUUID()}`)
    this.broadcast = options.broadcast ?? (() => undefined)
    this.permissionMode = options.permissionMode ?? (() => 'auto')
    options.runner.setRuntimeEditHook?.(options.runtimeEditCoordinator)
    this.core = options.core ?? new ChatBrokerCore({ runner: options.runner, now: this.now, runExclusive: options.runExclusive })
    this.unregisterCoreFacade = this.core.registerFacade('project', {
      // Stream hot path: Main is the only writer while the app runs, so the
      // in-memory projection is authoritative here. read() would re-parse the
      // whole workspace JSON on every coalesced delta.
      readThread: (projectId, threadId) => {
        const state = this.workspaceProjection()
        const thread = state?.threads.find((candidate) => candidate.id === threadId && candidate.projectId === projectId)
        return thread ? { chatState: thread.chatState } : null
      },
      saveThreadChatState: async (projectId, threadId, chatState, updatedAt, options) => {
        const state = this.workspaceProjection()
        const thread = state?.threads.find((candidate) => candidate.id === threadId && candidate.projectId === projectId)
        if (!state || !thread) return false
        // The CLI may report a changed cwd. Persist the broker's binding, never a child process's redirect.
        const project = state.projects.find(p => p.id === projectId)
        const stamped = bindAssistantMessages(thread, chatState)
        const boundState = project && (project.space || isInternalHome(project.id))
          ? { ...stamped, cwd: project.space ? thread.chatState.cwd || project.path : project.path }
          : stamped
        const next = { ...state, threads: state.threads.map((candidate) => candidate.id === thread.id ? { ...candidate, updatedAt, chatState: boundState } : candidate) }
        // Mid-run deltas stage; the run's terminal event commits durably.
        await this.saveMutation(next, { durable: options?.durable !== false })
        return true
      },
      broadcast: (projectId) => this.broadcastProjectSnapshot(projectId),
      isRouteCurrent: (route) => route.routeGeneration === this.routeGenerationOf(route.scopeId),
      promptOwnerCandidates: (route) => this.options.promptOwnerCandidates?.({ projectId: route.scopeId, threadId: route.threadId, routeGeneration: route.routeGeneration }) ?? [],
      onTerminal: async (route, requestId, phase) => {
        this.options.runtimeEditCoordinator?.markRunTerminal(requestId, phase)
        const state = this.options.store.read()
        const project = state?.projects.find((candidate) => candidate.id === route.scopeId)
        const cwd = project?.space && state?.threads.find(t => t.projectId === project.id && t.id === route.threadId)?.chatState.cwd
        if (project && !isPersonalHome(project.id)) await this.options.onProjectRunTerminal?.(project.id, cwd || project.path)
      },
    })
  }

  /** Check inside the workspace write queue, before detaching any directory grant. */
  threadBusy(projectId: string, threadId: string): boolean {
    return this.hasActiveRun(projectId, threadId) || this.hasCurrentPrompt(projectId, threadId) ||
      !!this.options.groupBusy?.(threadId)
  }

  projectBusy(projectId: string): boolean {
    return this.busyThreadId(projectId) !== undefined
  }

  busyThreadId(projectId: string): string | undefined {
    return this.core.promptSnapshots('project', projectId)[0]?.threadId ??
      this.core.runSnapshots('project', projectId).find(({ phase }) => phase !== 'succeeded' && phase !== 'failed' && phase !== 'cancelled')?.threadId ??
      (this.options.groupBusy ? this.workspaceProjection()?.threads.find(t => t.projectId === projectId && this.options.groupBusy?.(t.id))?.id : undefined)
  }

  /** The caller already holds the workspace write queue. Clear both the
   * runner and adapter caches; the durable session reset is part of the save. */
  async resetProjectSessions(projectId: string): Promise<void> {
    if (this.projectBusy(projectId)) throw new Error('项目任务仍在运行，无法修改文件夹。')
    const threads = this.workspaceProjection()?.threads ?? []
    await Promise.all(threads.filter(t => t.projectId === projectId && t.id.trim()).map(t => this.core.resetThread(t.id)))
    this.directoryAvailability.delete(projectId)
  }

  /** 仅解除 Project facade 注册；共享 Core、Runner 与 Runtime facade 继续存活。 */
  dispose(): void { this.unregisterCoreFacade() }

  async getSnapshot(projectId: string): Promise<ProjectChatResult<ProjectChatInternalSnapshot>> {
    return this.core.enqueue(async () => {
      const state = this.options.store.read()
      const project = state?.projects.find(candidate => candidate.id === projectId)
      if (!state || !project) return this.fail('project-not-found', 'Project not found.')
      // Explicit reads (open / focus) probe each bound root once. Stream deltas never touch disk.
      if (project.space) {
        const roots = project.space.folders.map(folder => folder.path)
        const live = await Promise.all(roots.map(isCurrentDirectory))
        this.directoryAvailability.set(projectId, new Map(roots.map((path, index) => [path, live[index]])))
      }
      return { ok: true, value: this.snapshot(state, projectId) }
    })
  }

  /** View-state remains durable; this only refreshes the safe recipient projection without a workspace write. */
  async refreshExternalUnread(projectId: string, seenAt: number): Promise<void> {
    return this.core.enqueue(async () => {
      this.externalSeenAt.set(projectId, Number.isFinite(seenAt) ? seenAt : 0)
      const state = this.options.store.read(); if (state?.projects.some((project) => project.id === projectId)) this.broadcastSnapshot(state, projectId)
    })
  }

  /** 普通群和项目群共用线程与群调度。首条请求的 UUID 也用于找回丢失的建群回执。 */
  private async threadDirectories(project: WorkspaceProject, thread: WorkspaceThread) {
    if (isPersonalHome(project.id)) {
      return matchesPersonalHome(project) && thread.chatState.cwd === project.path
        ? { cwd: project.path, additionalDirectories: [] as string[] } : null
    }
    if (isGroupHome(project.id) && !this.options.groups?.matches(project)) return null
    return projectDirectories(project,thread)
  }

  createGroupHome(input: NewGroupHome): Promise<BotLocation> {
    return this.core.enqueue(async () => {
      const groups = this.options.groups
      if (!groups) throw Error('群聊服务未就绪。')
      const state = this.options.store.read() ?? emptyBotWorkspace()
      const id = groupHomeId(input.requestId)
      const threadId = 'group-thread-' + input.requestId
      const prior = state.projects.find(p => p.id===id)
      const existing = state.threads.find(t=>t.id===threadId)
      if (prior || existing) {
        if (!prior || !groups.matches(prior) || existing?.projectId !== id || existing.archivedAt) throw Error('群聊已更改，请重新打开。')
        return {project:prior, threadId}
      }
      const modelPick = checkedModelPick(input.modelPick)
      const issue = this.options.preflight?.({modelPick})
      if (issue) throw Error(issue)
      const now = this.now()
      const project = {id, name:input.title==='New thread' ? 'Group chat' : '普通群聊', path:groups.workspace(id), createdAt:now, updatedAt:now}
      const thread: WorkspaceThread = { id:threadId, projectId:id, title:input.title, createdAt:now, updatedAt:now,
        creationSource:{kind:'user'}, chatState:{model:modelPick?.anthropicModel ?? 'Claude Agent',modelPick,cwd:project.path,items:[]} }
      const saved = await this.saveMutation({...state,projects:[...state.projects,project],threads:[thread,...state.threads],
        ...(!state.projects.length ? {activeProjectId:id,activeThreadId:threadId} : {}),
      })
      this.broadcastSnapshot(saved,id)
      return {project,threadId}
    })
  }

  createBotChat(input: BotNewInput): Promise<BotLocation> {
    return this.core.enqueue(async () => {
      const bots = this.options.bots
      if (!bots) throw new Error('助手服务不可用。')
      const profile = availableBot(bots, input.botId)
      const title = input.title.trim()
      if (!title) throw new Error('请填写对话标题。')
      const modelPick = checkedModelPick(profile.modelPick ?? input.modelPick)
      const issue = modelPick && this.options.preflight?.({ modelPick })
      if (issue) throw new Error(issue)
      const state = this.options.store.read() ?? emptyBotWorkspace()
      const id = botHomeId(profile.id)
      const now = this.now()
      const existing = state.projects.find(project => project.id === id)
      const project = existing
        ? { ...existing, name: profile.name, updatedAt: now }
        : { id, name: profile.name, path: bots.workspacePath(profile.id), createdAt: now, updatedAt: now }
      ensureBotHome(bots, project, profile.id)
      if (!await projectDirectories(project)) throw new Error(threadFolderMissing)
      const active = botRef(profile)
      const thread: WorkspaceThread = {
        id: this.createId('thread'), projectId: id, title, createdAt: now, updatedAt: now,
        creationSource: { kind: 'user' }, bot: { active, participants: [active] },
        chatState: { model: modelPick?.anthropicModel ?? 'Claude Agent', modelPick, cwd: project.path, items: [] },
      }
      const projects = existing ? state.projects.map(p => p === existing ? project : p) : [...state.projects, project]
      const saved = await this.saveMutation({ ...state, projects, threads: [thread, ...state.threads] })
      this.broadcastSnapshot(saved, id)
      return { project, threadId: thread.id }
    })
  }

  /** The same project thread owns the draft, transcript and model restoration. */
  bindBot(input: BotBindInput): Promise<void> {
    return this.core.enqueue(async () => {
      if (this.commandFence(input)) throw new Error('窗口已过期，请重新打开对话。')
      const state = this.options.store.read()
      const project = state?.projects.find(p => p.id === input.projectId)
      const thread = state?.threads.find(t => t.projectId === input.projectId && t.id === input.threadId)
      if (!state || !project || isPersonalHome(project.id) || isGroupHome(project.id) || !thread || thread.archivedAt || thread.purpose || thread.creationSource?.kind === 'website') {
        throw new Error('此对话不能切换助手。')
      }
      if (this.threadBusy(project.id, thread.id)) throw new Error('请等待当前回复或讨论结束后再切换助手。')
      ensureBotHome(this.options.bots, project, input.botId)
      const profile = input.botId === undefined ? undefined : availableBot(this.options.bots, input.botId)
      const active = profile && botRef(profile)
      const current = thread.bot?.active
      if (!current && !active) return
      const previousModelPick = current ? thread.bot?.previousModelPick : thread.chatState.modelPick
      const modelPick = checkedModelPick(profile
        ? profile.modelPick ?? input.modelPick ?? thread.chatState.modelPick
        : input.modelPick ?? previousModelPick)
      const issue = modelPick && this.options.preflight?.({ modelPick })
      if (issue) throw new Error(issue)
      if (current?.id === active?.id && current?.name === active?.name && sameModelPick(thread.chatState.modelPick, modelPick)) return
      // Even two roles sharing an identical CLI/model must not share adapter state.
      await this.core.resetThread(thread.id)
      const next: WorkspaceThread = {
        ...thread,
        updatedAt: this.now(),
        bot: {
          ...(active ? { active, previousModelPick } : {}),
          participants: botParticipants(thread.bot, [current, active]),
        },
        chatState: {
          ...thread.chatState, model: modelPick?.anthropicModel ?? 'Claude Agent', modelPick,
          sessionId: undefined, sessionBackendId: undefined, items: withoutSessionSecrets(thread.chatState.items),
        },
      }
      const saved = await this.saveMutation({ ...state, threads: state.threads.map(t => t === thread ? next : t) })
      this.broadcastSnapshot(saved, project.id)
    })
  }

  createThread(input: CreateProjectThreadInput, initialModel?: 'project-default'): Promise<ProjectChatResult<CreateProjectThreadResult>> {
    return this.core.enqueue(async () => {
      const state = this.options.store.read()
      const project = state?.projects.find((candidate) => candidate.id === input.projectId)
      const personal = isPersonalHome(input.projectId)
      if (personal && (!project || !matchesPersonalHome(project) || input.source !== 'user' || input.purpose || input.skill)) {
        return this.fail('invalid-argument', '个人对话不可用，请重新打开。')
      }
      if (!personal && isInternalHome(input.projectId)) return this.fail('invalid-argument', '请从助手入口新建私聊。')
      if (!state || !project) return this.fail('project-not-found', 'Project not found.')
      if (!allowsChat(project)) return this.fail('invalid-argument', '该项目已关闭添加对话，请在项目设置中开启。')
      if (!await projectDirectories(project)) return this.fail('project-path-missing', threadFolderMissing)
      const title = input.title.trim()
      if (!title) return this.fail('invalid-argument', 'Thread title is required.')
      const source = this.creationSourceFor(input)
      if (!source) return this.fail('invalid-argument', 'Website thread source requires binding metadata.')
      // Legacy commands submit only text. Pin the trusted project choice before
      // creating the thread. SDK tasks already approve a specific model separately.
      const modelPick = input.source === 'app-command' && initialModel === 'project-default'
        ? checkedModelPick(this.options.readProjectDefault?.(project.path))
        : undefined
      const issue = modelPick && this.options.preflight?.({ modelPick })
      if (issue) return this.fail('invalid-argument', issue)
      const now = this.now()
      const thread: WorkspaceThread = {
        id: this.createId('thread'), projectId: project.id, title, createdAt: now, updatedAt: now,
        creationSource: source,
        chatState: {
          ...(personal || project.space ? { cwd: project.path } : {}),
          model: modelPick?.anthropicModel ?? 'Claude Agent', ...(modelPick ? { modelPick } : {}), items: [],
        },
        ...(input.source === 'user' && input.purpose ? { purpose: input.purpose } : {}),
        ...(input.source === 'user' && input.skill ? { purpose: 'skill-run' as const, skillPath: input.skill.path, skillCommand: input.skill.command, skillTitle: input.skill.title } : {}),
      }
      const saved = await this.saveMutation({ ...state, projects: state.projects.map((item) => item.id === project.id ? { ...item, updatedAt: now } : item), threads: [thread, ...state.threads] })
      this.broadcastSnapshot(saved, project.id)
      return { ok: true, value: { threadId: thread.id, workspaceRevision: saved.workspaceRevision } }
    })
  }

  /** 主进程专用。普通应用聊天只写公开问题和回答，不恢复任何 Bot 私聊，也不复用带工具的会话。 */
  appendAppText(input: {
    projectId: string; threadId?: string; text: string; modelPick: ChatModelPick
    bot?: BotRef; controller?: AbortController; check: () => void
  }): Promise<{threadId: string; requestId: string}> {
    return this.core.enqueue(async () => {
      input.check()
      const state = this.workspaceProjection()
      const project = state?.projects.find(item => item.id === input.projectId)
      if (project && !input.threadId && !allowsChat(project)) throw new Error('该项目已关闭添加对话，请在项目设置中开启。')
      const existing = state?.threads.find(item => item.projectId === input.projectId && item.id === input.threadId)
      if (!state || !project || isInternalHome(project.id) || (input.threadId !== undefined && !existing)
        || existing?.archivedAt || existing?.purpose || existing?.bot || existing?.creationSource.kind === 'website'
        || existing?.chatState.items.some(item => item.type === 'message' && item.group)
        || (existing && (this.threadBusy(project.id, existing.id) || implicitBackendSwitch(existing.chatState, input.modelPick)
          || (existing.chatState.modelPick && !sameModelPick(existing.chatState.modelPick, input.modelPick))))
        || !await projectDirectories(project, existing)) {
        throw new Error('chat-unavailable')
      }
      input.check()
      if (existing?.chatState.sessionId) await this.core.resetThread(existing.id)
      input.check()
      const now = this.now()
      const threadId = existing?.id ?? this.createId('thread')
      const requestId = this.createId('app-text')
      const identity = input.bot && botRef(input.bot)
      const thread: WorkspaceThread = existing ?? {
        id: threadId, title: derivedThreadTitle(input.text) ?? '新对话', projectId: project.id,
        createdAt: now, updatedAt: now, creationSource: {kind: 'app-command'},
        chatState: { model: input.modelPick.anthropicModel, items: [], ...(project.space ? {cwd:project.path} : {}) },
      }
      const items = [...thread.chatState.items]
      if (input.controller) {
        items.push({type:'message', id:this.createId('user'), role:'user', content:input.text,
          status:'done', createdAt:now, completedAt:now, bot:identity})
      }
      items.push({type:'message', id:'assistant-' + requestId, role:'assistant',
        content:input.controller ? '' : input.text, status:input.controller ? 'streaming' : 'done',
        createdAt:now, ...(input.controller ? {startedAt:now} : {completedAt:now}), bot:identity})
      const next: WorkspaceThread = {
        ...thread, updatedAt: now, chatState: {
          ...thread.chatState, sessionId: undefined, sessionBackendId: undefined,
          model:input.modelPick.anthropicModel, modelPick:input.modelPick, items,
        },
      }
      const saved = await this.saveMutation({
        ...state, threads:existing ? state.threads.map(t=>t===existing ? next : t) : [next,...state.threads],
        projects:state.projects.map(p=>p===project ? {...p, updatedAt:now} : p),
      })
      if (input.controller) this.core.registerProjectText(
        projectRoute(project.id, threadId, this.routeGenerationOf(project.id), now), requestId, input.controller,
      )
      this.broadcastSnapshot(saved, project.id)
      return {threadId, requestId}
    })
  }

  /** 父对话只参与组织，不拥有子对话的会话、归档权或运行。 */
  detachThread(threadId: string): Promise<void> {
    return this.core.enqueue(async () => {
      const state = this.options.store.read()
      const thread = state?.threads.find((t) => t.id === threadId && !t.archivedAt && !t.purpose)
      if (!state || !thread || !familyLink(thread.creationSource).parentThreadId) throw new Error('unavailable')
      const saved = await this.saveMutation({
        ...state,
        threads: state.threads.map((t) =>
          t === thread ? { ...t, creationSource: { kind: 'user' as const } } : t,
        ),
      })
      this.broadcastSnapshot(saved, thread.projectId)
    })
  }

  /** 与普通消息共用单写队列。队列内重查最后条目，防止迟到发言跨越插话、重提或模型切换。 */
  commitGroup(change: GroupCommit): Promise<void> {
    return this.core.enqueue(async () => {
      const state = this.options.store.read()
      const thread = state?.threads.find((t) => t.id === change.threadId && !t.archivedAt && !t.purpose)
      const project = state?.projects.find(p=>p.id===thread?.projectId)
      if (!state || !thread || !project || project.pathMissing || !project.path.trim())
        throw new Error('unavailable')
      if (this.hasActiveRun(thread.projectId, thread.id) || this.hasCurrentPrompt(thread.projectId, thread.id))
        throw new Error('busy')
      if (isPersonalHome(thread.projectId) || isBotHome(thread.projectId) || (isGroupHome(thread.projectId) &&
          !this.options.groups?.matches(project))) throw new Error('unavailable')
      const host = change.host as ChatModelPick & { bot?: BotRef }
      if ((change.op === 'append' || change.op === 'exclude') && host.bot?.id !== thread.bot?.active?.id) {
        throw new Error('changed')
      }
      const chat = thread.chatState
      const items = chat.items.slice()
      const last = items[items.length - 1]
      if (change.signal?.aborted || (last?.id ?? '') !== change.expectedTail) throw new Error('changed')
      const now = this.now()
      let title = thread.title
      if (change.op === 'append') {
        change.check?.(thread)
        const messageHost = change.message.group?.host as (ChatModelPick & { bot?: BotRef }) | undefined
        if (
          messageHost?.bot?.id !== host.bot?.id ||
          (chat.modelPick && !sameModelPick(chat.modelPick, change.host)) ||
          implicitBackendSwitch(chat, change.host) ||
          this.options.preflight?.({ modelPick: change.host })
        )
          throw new Error('changed')
        if (items.some((i) => i.id === change.message.id)) throw new Error('duplicate')
        if (!items.length && (title === '新对话' || title === 'New thread'))
          title = derivedThreadTitle(change.message.content) ?? title
        items.push(change.message)
      } else {
        const i = items
          .map((item) => (item.type === 'message' ? item.group?.round : undefined))
          .lastIndexOf(change.round)
        const item = items[i]
        if (item?.type !== 'message' || !item.group) throw new Error('changed')
        if (change.op === 'exclude' && (!sameModelPick(chat.modelPick, change.host)
          || (item.group.host as ChatModelPick & { bot?: BotRef }).bot?.id !== host.bot?.id)) throw new Error('changed')
        const patch =
          change.op === 'end'
            ? {
                outcome: change.outcome,
                usage: change.usage,
                ...(change.failed.length ? { failed: change.failed } : {}),
              }
            : change.op === 'exclude'
              ? { excluded: [...(item.group.excluded ?? []), change.pick] }
              : { closed: true, closedAfter: last?.id }
        items[i] = { ...item, group: { ...item.group, ...patch } }
      }
      const group = change.op === 'append' && change.message.group
      const participants = group && botParticipants(thread.bot, [host.bot,
        ...group.members.map(pick => (pick as ChatModelPick & { bot?: BotRef }).bot)])
      const next = {
        ...thread,
        ...(participants && participants.length ? { bot: { ...thread.bot, participants } } : {}),
        title,
        updatedAt: now,
        chatState: {
          ...chat,
          ...(!chat.modelPick && change.op === 'append'
            ? { model: change.host.anthropicModel, modelPick: normalizeModelPick(change.host) }
            : {}),
          items,
        },
      }
      const saved = await this.saveMutation({
        ...state,
        threads: state.threads.map((t) => (t === thread ? next : t)),
      })
      this.broadcastSnapshot(saved, thread.projectId)
    })
  }

  // 仅主进程协作服务调用。目标一起落盘，绝不复制原生会话、工具调用或附件。
  createDiscussionThreads(sourceId: string, seeds: import('./collaboration/service').ThreadSeed[]): Promise<void> {
    return this.core.enqueue(async () => {
      const state = this.options.store.read()
      const source = state?.threads.find((t) => t.id === sourceId && !t.archivedAt && !t.purpose)
      if (!state || !source || isInternalHome(source.projectId)) throw new Error('unavailable')
      const now = this.now()
      const created: WorkspaceThread[] = []
      for (const seed of seeds) {
        const project = state.projects.find((p) => p.id === seed.projectId)
        if (
          !project || isInternalHome(project.id) || !allowsChat(project) ||
          !await projectDirectories(project) ||
          this.options.preflight?.({ modelPick: seed.pick })
        )
          throw new Error('unavailable')
        if (state.threads.some((t) => t.id === seed.threadId)) throw new Error('duplicate')
        created.push({
          id: seed.threadId,
          projectId: project.id,
          title: seed.title,
          createdAt: now,
          updatedAt: now,
          creationSource:
            project.id === source.projectId
              ? { kind: 'user', parentThreadId: source.id }
              : { kind: 'user', originThreadId: source.id },
          chatState: {
            ...(project.space ? { cwd: project.path } : {}),
            model: seed.pick.anthropicModel,
            modelPick: seed.pick,
            items: seed.messages.map((m) => ({
              type: 'message',
              role: m.role,
              content: m.content,
              status: 'done',
              ...(m.group && source.projectId === project.id ? { group: copiedGroup(m.group) } : {}),
              createdAt: now,
              completedAt: now,
              id: this.createId(m.role),
            })),
          },
        })
      }
      const ids = new Set(created.map((t) => t.projectId))
      const saved = await this.saveMutation({
        ...state,
        threads: [...created, ...state.threads],
        projects: state.projects.map((p) => (ids.has(p.id) ? { ...p, updatedAt: now } : p)),
      })
      for (const id of ids) this.broadcastSnapshot(saved, id)
    })
  }

  ensureManagedThread(input: Pick<ProjectChatManagedRunInput, 'projectId' | 'threadId' | 'title' | 'purpose' | 'homePluginSlug'>): Promise<ProjectChatResult<void>> {
    return this.core.enqueue(async () => {
      const state = this.options.store.read()
      const project = state?.projects.find((candidate) => candidate.id === input.projectId)
      if (isInternalHome(input.projectId)) return this.fail('invalid-argument', '请从助手入口新建私聊。')
      if (!state || !project) return this.fail('project-not-found', 'Project not found.')
      const existing = state.threads.find((candidate) => candidate.id === input.threadId)
      if (existing) {
        if (existing.projectId !== input.projectId || existing.purpose !== 'task-run' || existing.bot?.active || existing.homePluginSlug !== input.homePluginSlug) return this.fail('thread-not-found', 'Thread not found.')
        return { ok: true, value: undefined }
      }
      if (!await projectDirectories(project)) return this.fail('project-path-missing', threadFolderMissing)
      const now = this.now()
      const thread: WorkspaceThread = { id: input.threadId, projectId: project.id, title: input.title, purpose: input.purpose, homePluginSlug: input.homePluginSlug, createdAt: now, updatedAt: now, creationSource: { kind: 'user' }, chatState: { ...(project.space ? { cwd: project.path } : {}), model: 'Claude Agent', items: [] } }
      const saved = await this.saveMutation({ ...state, projects: state.projects.map((item) => item.id === project.id ? { ...item, updatedAt: now } : item), threads: [thread, ...state.threads] })
      this.broadcastSnapshot(saved, project.id)
      return { ok: true, value: undefined }
    })
  }

  submitManagedRun(input: ProjectChatManagedRunInput): Promise<ProjectChatResult<SubmitProjectRunResult>> {
    return this.core.enqueue(async () => {
      const state = this.options.store.read()
      const project = state?.projects.find((candidate) => candidate.id === input.projectId)
      const thread = state?.threads.find((candidate) => candidate.id === input.threadId && candidate.projectId === input.projectId)
      if (isInternalHome(input.projectId)) return this.fail('invalid-argument', '请从助手入口新建私聊。')
      if (!state || !project) return this.fail('project-not-found', 'Project not found.')
      if (!thread || thread.archivedAt || thread.purpose !== 'task-run' || thread.bot?.active || thread.homePluginSlug !== input.homePluginSlug) return this.fail('thread-not-found', 'Thread not found.')
      const directories = await this.threadDirectories(project,thread)
      if (!directories) return this.fail('project-path-missing', threadFolderMissing)
      if (!input.text.trim()) return this.fail('invalid-argument', 'Run text is required.')
      const unavailable = this.options.preflight?.({ modelPick: thread.chatState.modelPick, text: input.text })
      if (unavailable) return this.fail('invalid-argument', unavailable)
      if (this.threadBusy(input.projectId, input.threadId)) return this.fail('thread-busy', 'Thread already has an active run.')
      const now = this.now(); const pendingRequestId = this.createId('pending-run'); const routeGeneration = this.routeGenerationOf(input.projectId)
      const userMessage = { type: 'message' as const, id: this.createId('user'), role: 'user' as const, content: input.text, status: 'done' as const, createdAt: now, completedAt: now }
      const persistedThread = { ...thread, updatedAt: now, chatState: { ...thread.chatState,
        ...(directories.offlineDirectoryCount ? { sessionId: undefined, sessionBackendId: undefined } : {}), items: [...thread.chatState.items, userMessage] } }
      const saved = await this.saveMutation({ ...state, threads: state.threads.map((candidate) => candidate.id === thread.id ? persistedThread : candidate) })
      const run: ProjectChatRunSnapshot = { projectId: input.projectId, threadId: input.threadId, requestId: pendingRequestId, phase: 'submitting', routeGeneration, startedAt: now }
      const permissionMode = this.permissionMode()
      try {
        if (!isPersonalHome(project.id)) await this.options.onProjectRunStarting?.(project.id, directories.cwd)
        const { modelPick, sessionId, sessionBackendId } = persistedThread.chatState
        const submitted = await this.core.submit(projectRoute(input.projectId, input.threadId, routeGeneration, now), {
          text: input.text, projectId: project.id, threadId: input.threadId, modelPick, sessionId, sessionBackendId,
          ...directories, permissionMode, promptMode: input.promptMode, agentModeSettingsOverride: input.agentModeSettingsOverride,
        }, pendingRequestId)
        this.registerRuntimeAccepted(input.projectId, submitted.requestId, permissionMode); this.broadcastSnapshot(saved, input.projectId, permissionMode)
        return { ok: true, value: { requestId: submitted.requestId } }
      } catch {
        await this.options.onProjectRunTerminal?.(project.id, directories.cwd)
        const failed: ProjectChatRunSnapshot = { ...run, phase: 'failed', finishedAt: this.now(), error: projectChatError('sdk-submit-failed', 'Unable to submit the run.') }
        const failureSaved = await this.saveMutation(this.appendFailedRun(saved, input.threadId, failed)); this.broadcastSnapshot(failureSaved, input.projectId, permissionMode)
        return this.fail('sdk-submit-failed', 'Unable to submit the run.')
      }
    })
  }

  cancelManagedRun(input: { projectId: string; threadId: string; requestId: string }): Promise<ProjectChatResult<void>> {
    return this.cancelRun({ ...input, routeGeneration: this.routeGenerationOf(input.projectId) })
  }

  // The optional CLI handshake stays outside the workspace write queue. The
  // queued paths still resolve the current identity and validate the pick again.
  // 在等待 CLI 预检和工作区队列前记录可见收件人。两个助手可以选中完全相同的模型。
  private runTarget(input: SubmitProjectRunInput | EditAndSubmitProjectRunInput) {
    const thread = this.workspaceProjection()?.threads.find(t => t.id === input.threadId && t.projectId === input.projectId)
    const botId = thread?.bot?.active?.id
    const model = thread?.chatState.modelPick
    return {
      botId,
      currentEdit: 'messageId' in input && thread ? guardEdit(thread.chatState.items, input.messageId, input.editOrigin) : undefined,
      recipientChanged: input.expectedBotId !== undefined && (botId ?? null) !== input.expectedBotId,
      pick: botId ? model ?? input.modelPick : input.modelPick ?? model,
      matches: (current: WorkspaceThread) => botId === current.bot?.active?.id && sameModelPick(model, current.chatState.modelPick),
    }
  }

  private async prepareRun(input: SubmitProjectRunInput, context: ProjectChatRunContext, target: ReturnType<ProjectChatBroker['runTarget']>) {
    if ((target.botId || isInternalHome(input.projectId)) && context.mainWindow !== true) return '请在主窗口中使用助手。'
    const { pick } = target
    if (pick?.backendId !== 'deepseek-harness') return
    return this.options.preflight?.({ ...input, modelPick: pick }) ?? await this.options.prepare?.(pick)
  }

  async submitRun(input: SubmitProjectRunInput, context: ProjectChatRunContext = {}): Promise<ProjectChatResult<SubmitProjectRunResult>> {
    const target = this.runTarget(input)
    if (target.recipientChanged) return this.fail('invalid-argument', '助手已变更，消息未发送。请核对当前助手后再发送。')
    if (this.options.prepare) {
      const issue = await this.prepareRun(input, context, target)
      if (issue) return this.fail('invalid-argument', issue)
    }
    return this.core.enqueue(async () => {
      const state = this.options.store.read()
      const project = state?.projects.find((candidate) => candidate.id === input.projectId)
      const thread = state?.threads.find((candidate) => candidate.id === input.threadId && candidate.projectId === input.projectId)
      if (!state || !project) return this.fail('project-not-found', 'Project not found.')
      if (!thread || thread.archivedAt) return this.fail('thread-not-found', 'Thread not found.')
      if (!target.matches(thread)) return this.fail('invalid-argument', '助手或模型已变更，消息未发送。请核对后再发送。')
      const directories = await this.threadDirectories(project,thread)
      if (!directories) return this.fail('project-path-missing', threadFolderMissing)
      if (!input.text.trim() && !(input.attachments?.length)) return this.fail('invalid-argument', 'Run text is required.')
      if (this.threadBusy(input.projectId, input.threadId)) return this.fail('thread-busy', 'Thread already has an active run.')

      context.appGuard?.(thread)
      const identity = chatIdentity(this.options.bots, project, thread, input.modelPick, context.mainWindow === true)
      if (typeof identity === 'string') return this.fail('invalid-argument', identity)
      const { bot, privateAudience } = identity
      const libraryAllowed = allowsLibrary(context, thread, privateAudience, input.text)
      const refs = input.libraryRefs === undefined ? [] : parseLibraryRefs(input.libraryRefs)
      if (!refs) return this.fail('invalid-argument', '资料引用无效，请重新选择。')
      if (refs.length && !libraryAllowed) {
        return this.fail('invalid-argument', declinesLibrary(input.text)
          ? '这条消息要求跳过资料库，请移除已选资料或修改消息。'
          : '当前对话或命令不支持资料库，请在主窗口的普通项目对话中重新选择资料。')
      }
      if (implicitBackendSwitch(thread.chatState, input.modelPick)) return this.fail('invalid-argument', '请先在原 Claude 线程中确认新的后端和模型。')
      const stored = thread.chatState.modelPick
      const issue = (stored && this.options.preflight?.({ modelPick: stored })) ??
        this.options.preflight?.({ ...input, modelPick: input.modelPick ?? stored })
      if (issue) return this.fail('invalid-argument', issue)
      if (this.options.preflight && stored && input.modelPick && !sameModelPick(stored, input.modelPick)) {
        return this.fail('invalid-argument', '线程模型已变更，请核对后重新发送。')
      }
      const modelChanged = input.modelPick !== undefined && !sameModelPick(thread.chatState.modelPick, input.modelPick)
      const effectiveModelPick = modelChanged ? input.modelPick : thread.chatState.modelPick
      const backendChanged =
        Boolean(thread.chatState.sessionId) &&
        Boolean(effectiveModelPick) &&
        resolveBackendId(thread.chatState.sessionBackendId) !== resolveBackendId(effectiveModelPick?.backendId)
      const clearSession = bot?.reset || conflictingBotSession(state, thread) || Boolean(directories.offlineDirectoryCount && thread.chatState.sessionId) || backendChanged || (modelChanged && !sameModelTarget(thread.chatState.modelPick, input.modelPick))
      if (clearSession) {
        try { await this.core.resetThread(thread.id) } catch { return this.fail('internal-error', 'Unable to reset the thread.') }
      }

      const now = this.now()
      const pendingRequestId = this.createId('pending-run')
      const routeGeneration = this.routeGenerationOf(input.projectId)
      const runnerAttachments = toRunnerAttachments(input.attachments)
      const userMessage = {
        type: 'message' as const, id: this.createId('user'), role: 'user' as const, content: input.text,
        ...(bot ? { bot: bot.binding.active } : {}),
        // 历史只记需要重新选择，绝不恢复先前的授权或原文。
        ...(refs.length ? { hadLibraryReferences:true } : {}),
        status: 'done' as const, createdAt: now, completedAt: now, attachments: runnerAttachments?.map(attachmentMetadata),
      }
      const priorHasUserMessage = thread.chatState.items.some((item) => item.type === 'message' && item.role === 'user')
      const title = !priorHasUserMessage && (thread.title === '新对话' || thread.title === 'New thread') ? derivedThreadTitle(input.text) ?? thread.title : thread.title
      const historyItems = clearSession && thread.bot ? withoutSessionSecrets(thread.chatState.items) : thread.chatState.items
      const persistedThread = {
        ...thread,
        ...(bot ? { bot: bot.binding } : {}),
        title,
        updatedAt: now,
        chatState: {
          ...thread.chatState,
          ...(clearSession ? { sessionId: undefined, sessionBackendId: undefined } : {}),
          ...(modelChanged ? { model: input.modelPick!.anthropicModel, modelPick: input.modelPick } : {}),
          items: [...historyItems, userMessage],
        },
      }
      // 窗口快照隐藏 sessionId。仅主进程能判断恢复，历史候选不能混入正常续聊。
      const history = threadHandoff(thread, historyItems, input.handoffContext)
      const effectiveHandoffContext = persistedThread.chatState.sessionId ? undefined : history
      context.appGuard?.(thread)
      const saved = await this.saveMutation({ ...state, threads: state.threads.map((candidate) => candidate.id === thread.id ? persistedThread : candidate) })
      const run: ProjectChatRunSnapshot = { projectId: input.projectId, threadId: input.threadId, requestId: pendingRequestId, phase: 'submitting', routeGeneration, startedAt: now }
      const permissionMode = this.permissionMode()

      try {
        if (!isPersonalHome(project.id)) await this.options.onProjectRunStarting?.(project.id, directories.cwd)
        context.appGuard?.(thread)
        const submitted = await this.core.submit(projectRoute(input.projectId, input.threadId, routeGeneration, now), {
          text: input.text, attachments: runnerAttachments, threadId: input.threadId,
          modelPick: persistedThread.chatState.modelPick, handoffContext: effectiveHandoffContext,
          ...(persistedThread.chatState.sessionId && history ? { retryHandoffContext: history, discussionDelta:groupDelta(thread.chatState.items) } : {}),
          sessionId: persistedThread.chatState.sessionId,
          ...(persistedThread.chatState.sessionBackendId ? { sessionBackendId: persistedThread.chatState.sessionBackendId } : {}),
          ...directories, projectId: project.id,
          ...(isPersonalHome(project.id) ? { [personalTurnKey]: true as const } : bot?.payload), ...scopedDigest(thread, historyItems, identity),
          ...awarenessGrant(context, thread, privateAudience, input.text),
          ...(libraryAllowed ? { [libraryTurnKey]: true as const } : {}),
          ...(refs.length ? { libraryRefs: refs } : {}),
          ...(privateAudience ? { privateAudience: true } : {}),
          projectRuntimePrompt: !isPersonalHome(project.id) && !project.space?.home?.enabled && context.projectRuntimePrompt === true, permissionMode,
          ...(thread.purpose === 'home-plugin-card-customization' ? { promptMode: thread.purpose } : {}),
        }, pendingRequestId)
        this.registerRuntimeAccepted(input.projectId, submitted.requestId, permissionMode)
        this.broadcastSnapshot(saved, input.projectId, permissionMode)
        return { ok: true, value: { requestId: submitted.requestId } }
      } catch {
        await this.options.onProjectRunTerminal?.(project.id, directories.cwd)
        const failed: ProjectChatRunSnapshot = { ...run, phase: 'failed', finishedAt: this.now(), error: projectChatError('sdk-submit-failed', 'Unable to submit the run.') }
        const failure = this.appendFailedRun(saved, input.threadId, failed)
        const failureSaved = await this.saveMutation(failure)
        this.broadcastSnapshot(failureSaved, input.projectId, permissionMode)
        return this.fail('sdk-submit-failed', 'Unable to submit the run.')
      }
    })
  }

  forkThread(input: ForkProjectThreadInput, context: ProjectChatRunContext = {}): Promise<ProjectChatResult<CreateProjectThreadResult>> {
    return this.core.enqueue(async () => {
      const state = this.options.store.read()
      const project = state?.projects.find(item => item.id === input.projectId)
      const thread = state?.threads.find(item => item.id === input.threadId && item.projectId === input.projectId)
      const stale = this.commandFence(input); if (stale) return stale
      if (isInternalHome(input.projectId)) return this.fail('invalid-argument', '请从助手入口新建私聊。')
      if (!state || !project) return this.fail('project-not-found', 'Project not found.')
      if (!allowsChat(project)) return this.fail('invalid-argument', '该项目已关闭添加对话，请在项目设置中开启。')
      if (!thread) return this.fail('thread-not-found', 'Thread not found.')
      if (thread.bot?.active && context.mainWindow !== true) return this.fail('sender-not-authorized', '请在主窗口中使用助手。')
      const index = thread.chatState.items.findIndex((item) => item.type === 'message' && item.id === input.messageId)
      if (index < 0) return this.fail('invalid-argument', 'Message was not found.')
      const now = this.now()
      const history = thread.chatState.items.slice(0, index + 1)
      const fork: WorkspaceThread = {
        id: this.createId('thread'), projectId: thread.projectId, title: thread.title, createdAt: now, updatedAt: now,
        ...(thread.bot ? { bot: publicBotBinding(thread.bot) } : {}),
        creationSource: thread.purpose || thread.archivedAt ? { kind: 'user' } : { kind: 'user', parentThreadId: thread.id },
        chatState: {
          ...(project.space ? { cwd: project.path } : {}),
          model: thread.chatState.model, modelPick: thread.chatState.modelPick,
          items: forkHistory(thread.bot ? withoutSessionSecrets(history) : history),
        },
      }
      const saved = await this.saveMutation({
        ...state,
        projects: state.projects.map(item => item.id === thread.projectId ? { ...item, updatedAt: now } : item),
        threads: [fork, ...state.threads],
      })
      this.broadcastSnapshot(saved, input.projectId)
      return { ok: true, value: { threadId: fork.id, workspaceRevision: saved.workspaceRevision } }
    })
  }

  async editAndSubmitRun(input: EditAndSubmitProjectRunInput, context: ProjectChatRunContext = {}): Promise<ProjectChatResult<SubmitProjectRunResult>> {
    const target = this.runTarget(input)
    if (target.recipientChanged) return this.fail('invalid-argument', '助手已变更，消息未发送。请核对当前助手后再发送。')
    if (this.options.prepare) {
      const issue = await this.prepareRun(input, context, target)
      if (issue) return this.fail('invalid-argument', issue)
    }
    return this.core.enqueue(async () => {
      const state = this.options.store.read()
      const project = state?.projects.find(item => item.id === input.projectId)
      const thread = state?.threads.find(item => item.id === input.threadId && item.projectId === input.projectId)
      const stale = this.commandFence(input)
      if (stale) return stale
      if (!state || !project) return this.fail('project-not-found', 'Project not found.')
      if (!thread || thread.archivedAt) return this.fail('thread-not-found', 'Thread not found.')
      if (!target.matches(thread)) return this.fail('invalid-argument', '助手或模型已变更，消息未发送。请核对后再发送。')
      if (target.currentEdit && !target.currentEdit.matches(thread.chatState.items)) return this.fail('invalid-argument', changedEditHint)
      const directories = await this.threadDirectories(project,thread)
      if (!directories) return this.fail('project-path-missing', threadFolderMissing)
      if (this.threadBusy(input.projectId, input.threadId)) return this.fail('thread-busy', 'Thread already has an active run.')
      const identity = chatIdentity(this.options.bots, project, thread, input.modelPick, context.mainWindow === true)
      if (typeof identity === 'string') return this.fail('invalid-argument', identity)
      const { bot, privateAudience } = identity
      if (implicitBackendSwitch(thread.chatState, input.modelPick)) return this.fail('invalid-argument', '请先在原 Claude 线程中确认新的后端和模型。')
      const issue = this.options.preflight?.({ modelPick: input.modelPick ?? thread.chatState.modelPick, text: input.text })
      if (issue) return this.fail('invalid-argument', issue)
      if (this.options.preflight && input.modelPick && thread.chatState.modelPick && !sameModelPick(input.modelPick, thread.chatState.modelPick)) return this.fail('invalid-argument', '请先确认线程模型。')
      const index = thread.chatState.items.findIndex((item) => item.type === 'message' && item.role === 'user' && item.id === input.messageId); const text = input.text.trim()
      if (index < 0 || !text) return this.fail('invalid-argument', 'User message is invalid.')
      const original = thread.chatState.items[index]
      if (original.type === 'message' && original.group) {
        return this.fail('invalid-argument', '群聊消息请放回草稿，重新确认接收者后再发送。')
      }
      if (original.type === 'message' && editRequiresDraft(original)) {
        return this.fail('invalid-argument', '这条消息带有附件或引用资料，请在输入框重新选择后发送。')
      }
      try { await this.core.resetThread(thread.id) } catch { return this.fail('internal-error', 'Unable to reset the thread.') }
      const now = this.now()
      const history = thread.chatState.items.slice(0, index + 1)
      const items = thread.bot ? withoutSessionSecrets(history, !bot?.reset && !privateAudience) : history
      const message = items[index] as Extract<typeof items[number], { type: 'message' }>
      items[index] = { ...message, ...(thread.bot ? { bot: bot?.binding.active } : {}), content: text, status: 'done', completedAt: now }
      const pick = input.modelPick ?? thread.chatState.modelPick
      const edited = {
        ...thread, ...(bot ? { bot: bot.binding } : {}), updatedAt: now,
        chatState: { ...thread.chatState, sessionId: undefined, sessionBackendId: undefined, tasks: undefined, model: pick?.anthropicModel ?? thread.chatState.model, modelPick: pick, items },
      }
      const saved = await this.saveMutation({ ...state, threads: state.threads.map(item => item.id === thread.id ? edited : item) })
      const pendingRequestId = this.createId('pending-run')
      const routeGeneration = this.routeGenerationOf(input.projectId)
      const run: ProjectChatRunSnapshot = {
        projectId: input.projectId, threadId: input.threadId, requestId: pendingRequestId, phase: 'submitting', routeGeneration, startedAt: now,
      }
      const permissionMode = this.permissionMode()
      try {
        if (!isPersonalHome(project.id)) await this.options.onProjectRunStarting?.(project.id, directories.cwd)
        const editHandoffContext = index > 0 ? threadHandoff(thread, items.slice(0, index)) : undefined
        const submitted = await this.core.submit(projectRoute(input.projectId, thread.id, routeGeneration, now), {
          text, attachments: undefined, threadId: thread.id, modelPick: edited.chatState.modelPick,
          handoffContext: editHandoffContext, sessionId: undefined, ...directories, projectId: project.id,
          ...(isPersonalHome(project.id) ? { [personalTurnKey]: true as const } : bot?.payload), ...scopedDigest(thread, items.slice(0, index), identity),
          ...awarenessGrant(context, thread, privateAudience, text),
          ...(allowsLibrary(context, thread, privateAudience, text) ? { [libraryTurnKey]: true as const } : {}),
          ...(privateAudience ? { privateAudience: true } : {}),
          projectRuntimePrompt: !isPersonalHome(project.id) && !project.space?.home?.enabled && context.projectRuntimePrompt === true, permissionMode,
        }, pendingRequestId)
        this.registerRuntimeAccepted(input.projectId, submitted.requestId, permissionMode)
        this.broadcastSnapshot(saved, input.projectId, permissionMode)
        return { ok: true, value: { requestId: submitted.requestId } }
      } catch {
        await this.options.onProjectRunTerminal?.(project.id, directories.cwd)
        const failed: ProjectChatRunSnapshot = {
          ...run, phase: 'failed', finishedAt: this.now(), error: projectChatError('sdk-submit-failed', 'Unable to submit the run.'),
        }
        const failureSaved = await this.saveMutation(this.appendFailedRun(saved, thread.id, failed))
        this.broadcastSnapshot(failureSaved, input.projectId, permissionMode)
        return this.fail('sdk-submit-failed', 'Unable to submit the run.')
      }
    })
  }

  archiveThread(input: ArchiveProjectThreadInput, context: ProjectChatRunContext = {}): Promise<ProjectChatResult<void>> { return this.core.enqueue(async () => {
    const state = this.options.store.read(); const project = state?.projects.find((item) => item.id === input.projectId); const thread = state?.threads.find((item) => item.id === input.threadId && item.projectId === input.projectId); const stale = this.commandFence(input); if (stale) return stale
    if (!state || !project) return this.fail('project-not-found', 'Project not found.')
    if (!thread || thread.archivedAt) return this.fail('thread-not-found', 'Thread not found.')
    if (this.botControlDenied(input, context, thread)) return this.fail('sender-not-authorized', '请在主窗口中操作助手对话。')
    if (this.threadBusy(input.projectId, input.threadId)) return this.fail('thread-busy', 'Thread already has an active run.')
    const now = this.now(); const saved = await this.saveMutation({ ...state, threads: state.threads.map((item) => item.id === thread.id ? { ...item, archivedAt: now, updatedAt: now } : item) }); this.broadcastSnapshot(saved, input.projectId); return { ok: true, value: undefined }
  }) }

  setThreadPinned(input: SetProjectThreadPinnedInput, context: ProjectChatRunContext = {}): Promise<ProjectChatResult<void>> { return this.core.enqueue(async () => {
    const state = this.options.store.read(); const project = state?.projects.find((item) => item.id === input.projectId); const thread = state?.threads.find((item) => item.id === input.threadId && item.projectId === input.projectId); const stale = this.commandFence(input); if (stale) return stale
    if (!state || !project) return this.fail('project-not-found', 'Project not found.')
    if (!thread) return this.fail('thread-not-found', 'Thread not found.')
    if (this.botControlDenied(input, context, thread)) return this.fail('sender-not-authorized', '请在主窗口中操作助手对话。')
    if ((thread.pinnedAt !== undefined) === input.pinned) return { ok: true, value: undefined }
    const now = this.now(); const saved = await this.saveMutation({ ...state, threads: state.threads.map((item) => item.id === thread.id ? { ...item, pinnedAt: input.pinned ? now : undefined, updatedAt: now } : item) }); this.broadcastSnapshot(saved, input.projectId); return { ok: true, value: undefined }
  }) }

  setThreadModel(input: SetProjectThreadModelInput, context: ProjectChatRunContext = {}): Promise<ProjectChatResult<void>> { return this.core.enqueue(async () => {
    const state = this.options.store.read(); const project = state?.projects.find((item) => item.id === input.projectId); const thread = state?.threads.find((item) => item.id === input.threadId && item.projectId === input.projectId); const stale = this.commandFence(input); if (stale) return stale
    if (!state || !project) return this.fail('project-not-found', 'Project not found.')
    if (!thread || thread.archivedAt) return this.fail('thread-not-found', 'Thread not found.')
    if (this.threadBusy(input.projectId, input.threadId)) return this.fail('thread-busy', 'Thread already has an active run.')
    if (isGroupHome(project.id) && context.mainWindow !== true) return this.fail('sender-not-authorized','请在主窗口中操作群聊。')
    if (thread.bot?.active || isBotHome(project.id)) {
      if (context.mainWindow !== true) return this.fail('sender-not-authorized', '请在主窗口中使用助手。')
      try {
        ensureBotHome(this.options.bots, project, thread.bot?.active?.id)
        const profile = availableBot(this.options.bots, thread.bot?.active?.id ?? '')
        if (profile.modelPick && !sameModelPick(profile.modelPick, input.modelPick)) {
          return this.fail('invalid-argument', '此助手已固定模型，请在助手管理中修改。')
        }
      } catch { return this.fail('invalid-argument', '助手不可用，请检查助手配置。') }
    }
    const issue = this.options.preflight?.({ modelPick: input.modelPick })
    if (issue) return this.fail('invalid-argument', issue)
    if (sameModelPick(thread.chatState.modelPick, input.modelPick)) return { ok: true, value: undefined }
    const switchModel = !sameModelTarget(thread.chatState.modelPick, input.modelPick)
    if (switchModel) try { await this.core.resetThread(thread.id) } catch { return this.fail('internal-error', 'Unable to reset the thread.') }
    const next: WorkspaceThread = {
      ...thread, updatedAt: this.now(),
      ...(switchModel && thread.bot ? { bot: publicBotBinding(thread.bot) } : {}),
      chatState: {
        ...thread.chatState, model: input.modelPick.anthropicModel, modelPick: input.modelPick,
        ...(switchModel ? { sessionId: undefined, sessionBackendId: undefined } : {}),
        ...(switchModel && thread.bot ? { items: withoutSessionSecrets(thread.chatState.items) } : {}),
      },
    }
    const saved = await this.saveMutation({ ...state, threads: state.threads.map(item => item === thread ? next : item) })
    this.broadcastSnapshot(saved, input.projectId)
    return { ok: true, value: undefined }
  }) }

  markFileDiffReviewed(input: MarkProjectFileDiffReviewedInput, context: ProjectChatRunContext = {}): Promise<ProjectChatResult<void>> { return this.core.enqueue(async () => {
    const state = this.options.store.read(); const project = state?.projects.find((item) => item.id === input.projectId); const thread = state?.threads.find((item) => item.id === input.threadId && item.projectId === input.projectId); const stale = this.commandFence(input); if (stale) return stale
    if (!state || !project) return this.fail('project-not-found', 'Project not found.')
    if (!thread || thread.archivedAt) return this.fail('thread-not-found', 'Thread not found.')
    if (this.botControlDenied(input, context, thread)) return this.fail('sender-not-authorized', '请在主窗口中操作助手对话。')
    const index = thread.chatState.items.findIndex((item) => item.type === 'file_diff' && item.changeSetId === input.changeSetId)
    if (index < 0) return this.fail('invalid-argument', 'File diff was not found.')
    const now = this.now(); const items = [...thread.chatState.items]; const diff = items[index] as Extract<typeof items[number], { type: 'file_diff' }>; items[index] = { ...diff, status: 'reviewed', detail: undefined }; const saved = await this.saveMutation({ ...state, threads: state.threads.map((item) => item.id === thread.id ? { ...item, updatedAt: now, chatState: { ...item.chatState, items } } : item) }); this.broadcastSnapshot(saved, input.projectId); return { ok: true, value: undefined }
  }) }

  rewindFileDiff(input: RewindProjectFileDiffInput, context: ProjectChatRunContext = {}): Promise<ProjectChatResult<RewindProjectFileDiffResult>> { return this.core.enqueue(async () => {
    const state = this.options.store.read(); const project = state?.projects.find((item) => item.id === input.projectId); const thread = state?.threads.find((item) => item.id === input.threadId && item.projectId === input.projectId); const stale = this.commandFence(input); if (stale) return stale
    if (!state || !project) return this.fail('project-not-found', 'Project not found.')
    if (!thread || thread.archivedAt) return this.fail('thread-not-found', 'Thread not found.')
    const directories = await this.threadDirectories(project,thread)
    if (!directories) return this.fail('project-path-missing', threadFolderMissing)
    if (this.threadBusy(input.projectId, input.threadId)) return this.fail('thread-busy', 'Thread already has an active run.')
    const identity = chatIdentity(this.options.bots, project, thread, thread.chatState.modelPick, context.mainWindow === true)
    if (typeof identity === 'string') return this.fail('invalid-argument', identity)
    if (conflictingBotSession(state, thread) || (identity.bot && (identity.bot.reset || !thread.chatState.sessionId))) {
      return this.fail('invalid-argument', '助手会话已变更，无法回滚该文件。')
    }
    const diff = thread.chatState.items.find((item) => item.type === 'file_diff' && item.changeSetId === input.changeSetId)
    if (!diff || diff.type !== 'file_diff' || !diff.checkpointId?.trim()) return this.fail('invalid-argument', 'File diff was not found.')
    if (diff.status === 'reverted') return { ok: true, value: { changeSetId: input.changeSetId, status: 'reverted' } }
    if (project.space || isInternalHome(project.id)) {
      if (!thread.chatState.sessionId || directories.offlineDirectoryCount) {
        return this.fail('invalid-argument', '项目文件夹已更改或断开，无法安全恢复此前的文件。')
      }
      const roots = [directories.cwd, ...(directories.additionalDirectories ?? [])]
      for (const file of diff.files) {
        const allowed = await Promise.all(roots.map(root => runtimeMutationTargetAllowed(root, 'Edit', { file_path: file.path || file.relativePath }, directories.cwd)))
        if (!allowed.some(Boolean)) return this.fail('invalid-argument', '此文件不在当前关联的文件夹内。')
      }
    }
    let result: ClaudeFileRewindResult
    try {
      result = await this.core.rewindFiles({
        requestId: diff.requestId, threadId: thread.id, modelPick: thread.chatState.modelPick,
        changeSetId: diff.changeSetId, checkpointId: diff.checkpointId, cwd: directories.cwd, sessionId: thread.chatState.sessionId,
        ...(isPersonalHome(project.id) ? { [botRewindKey]: PERSONAL_HOME_ID } : {}),
        ...(identity.bot ? { [botRewindKey]: identity.bot.binding.sessionStamp } : {}),
      })
    } catch { return this.fail('internal-error', 'Unable to rewind file changes.') }
    const status: RewindProjectFileDiffResult['status'] = result.ok ? 'reverted' : 'error'
    const detail = result.ok ? undefined : 'Unable to rewind file changes.'
    const now = this.now(); const saved = await this.saveMutation({ ...state, threads: state.threads.map((item) => item.id !== thread.id ? item : { ...item, updatedAt: now, chatState: { ...item.chatState, items: item.chatState.items.map((candidate) => candidate.type === 'file_diff' && candidate.changeSetId === input.changeSetId ? { ...candidate, status, detail } : candidate) } }) })
    this.broadcastSnapshot(saved, input.projectId)
    return { ok: true, value: { changeSetId: input.changeSetId, status, ...(detail ? { detail } : {}) } }
  }) }

  cancelRun(input: CancelProjectRunInput, context: ProjectChatRunContext = {}): Promise<ProjectChatResult<void>> {
    return this.core.cancel({ scopeKind: 'project', scopeId: input.projectId, threadId: input.threadId,
      requestId: input.requestId, routeGeneration: input.routeGeneration }, () => {
      if (this.botControlDenied(input, context)) return projectChatError('sender-not-authorized', '请在主窗口中操作助手对话。')
      if (input.routeGeneration !== this.routeGenerationOf(input.projectId)) return projectChatError('stale-revision', 'Route generation is stale.', true)
    })
  }

  answerPrompt(input: AnswerProjectPromptInput, ownerWebContentsId?: number, context: ProjectChatRunContext = {}): Promise<ProjectChatResult<void>> {
    return this.core.enqueue(async () => {
      if (this.botControlDenied(input, context)) return this.fail('sender-not-authorized', '请在主窗口中操作助手对话。')
      if (input.response.permissionRequestId !== input.promptId) return this.fail('invalid-argument', 'Prompt response does not match the prompt.')
      const result = await this.core.answerPrompt({ scopeKind: 'project', scopeId: input.projectId, threadId: input.threadId, requestId: input.requestId, promptId: input.promptId, routeGeneration: input.routeGeneration, developmentGeneration: 0, response: input.response, ownerWebContentsId })
      if (result === 'stale') return this.fail('stale-revision', 'Route generation is stale.', true)
      if (result === 'not-found' || result === 'not-owned') return this.fail('prompt-not-owned', result === 'not-owned' ? 'Prompt is owned by another window.' : 'Prompt is no longer available.')
      if (result === 'failed') return this.fail('internal-error', 'Unable to answer the prompt.')
      return { ok: true, value: undefined }
    })
  }

  publish(event: ClaudeChatEvent): void {
    this.core.publish(event)
  }

  async idle(): Promise<void> { await this.core.idle() }
  /** Emits fresh snapshots without changing durable workspace revision. */
  broadcastAllSnapshots(permissionMode: ClaudePermissionMode): Promise<void> {
    return this.core.enqueue(async () => {
      const state = this.options.store.read()
      if (!state) return
      for (const project of state.projects) this.broadcastSnapshot(state, project.id, permissionMode)
    })
  }
  unknownRequestCount(_projectId?: string): number { return this.core.unknownRequestCount() }
  routeGenerationOf(projectId: string): number { return this.core.routeGenerationOf('project', projectId) }
  advanceRouteGeneration(projectId: string): number { return this.core.advanceRouteGeneration('project', projectId) }

  setPromptOwnerCandidates(promptId: string, webContentsIds: number[]): ProjectChatOwnedPromptSnapshot | null {
    const prompt = this.core.setPromptOwnerCandidates(promptId, webContentsIds)
    return prompt?.scopeKind === 'project' ? projectPromptSnapshot(prompt) : null
  }

  reassignPromptOwner(promptId: string, unavailableWebContentsId: number): ProjectChatOwnedPromptSnapshot | null {
    const prompt = this.core.reassignPromptOwner(promptId, unavailableWebContentsId)
    return prompt?.scopeKind === 'project' ? projectPromptSnapshot(prompt) : null
  }

  refreshPromptOwners(projectId?: string): Promise<void> { return this.core.refreshPromptOwners('project', projectId) }
  /** Ephemeral Main projection only: no workspace write or revision increment. */
  broadcastProjectSnapshot(projectId: string): void {
    // Runs once per chat event; the projection already carries staged deltas.
    const state = this.workspaceProjection()
    if (state?.projects.some((project) => project.id === projectId)) this.broadcastSnapshot(state, projectId)
  }
  onWebContentsUnavailable(webContentsId: number): Promise<void> { return this.core.refreshPromptOwners('project', undefined, webContentsId) }

  private snapshot(state: ChatWorkspaceState, projectId: string, permissionMode = this.permissionMode()): ProjectChatInternalSnapshot {
    const routeGeneration = this.routeGenerationOf(projectId)
    const project = state.projects.find((candidate) => candidate.id === projectId)
    if (!project) throw new Error('project-chat-project-missing')
    const availability = this.directoryAvailability.get(projectId)
    const roots = project.space && new Set(project.space.folders.map(folder => folder.path))
    const missing = (path: string) => {
      if (!roots) return undefined
      if (project.space?.folders[0]?.path !== project.path || !roots.has(path)) return true
      const live = availability?.get(path)
      return live === undefined ? undefined : !live
    }
    return {
      projectId, project: { id: project.id, name: project.name, pathMissing: missing(project.path) ?? project.pathMissing === true },
      workspaceRevision: state.workspaceRevision, sequence: this.sequences.get(projectId) ?? 0, routeGeneration,
      threads: state.threads.filter((thread) => thread.projectId === projectId)
        .map(thread => projectThreadSnapshot(thread, missing(thread.chatState.cwd || project.path))),
      runs: this.core.runSnapshots('project', projectId).map(projectRunSnapshot),
      pendingPrompts: this.core.promptSnapshots('project', projectId).map(projectPromptSnapshot),
      permissionMode, ...this.externalUnread(state, projectId),
      ...(this.options.runtimeEditCoordinator?.snapshot(projectId) ? { runtimeEdit: this.options.runtimeEditCoordinator.snapshot(projectId) } : {}),
    }
  }

  private externalUnread(state: ChatWorkspaceState, projectId: string): { unreadExternalTaskCount: number; latestUnreadExternalThreadId?: string } {
    const seenAt = this.externalSeenAt.get(projectId) ?? 0
    const unread = state.threads.filter((thread): thread is WorkspaceThread & { creationSource: Extract<ProjectThreadCreationSource, { kind: 'website' }> } => thread.projectId === projectId && thread.creationSource.kind === 'website' && thread.creationSource.receivedAt > seenAt).sort((a, b) => b.creationSource.receivedAt - a.creationSource.receivedAt)
    return unread.length ? { unreadExternalTaskCount: unread.length, latestUnreadExternalThreadId: unread[0].id } : { unreadExternalTaskCount: 0 }
  }

  private broadcastSnapshot(state: ChatWorkspaceState, projectId: string, permissionMode?: ClaudePermissionMode): void {
    const sequence = (this.sequences.get(projectId) ?? 0) + 1
    this.sequences.set(projectId, sequence)
    const snapshot = this.snapshot(state, projectId, permissionMode)
    try {
      this.broadcast({ type: 'snapshot', projectId, sequence, routeGeneration: snapshot.routeGeneration, workspaceRevision: snapshot.workspaceRevision, snapshot: { ...snapshot, sequence } })
    } catch {
      // 通知失败不能撤销已经提交的消息或制造第二份失败回执。窗口可按 sequence 补拉。
      console.warn('[project-chat] snapshot delivery failed')
    }
  }
  private registerRuntimeAccepted(projectId: string, requestId: string, permissionMode: ClaudePermissionMode): void {
    if (this.options.runtimeEditEligible && !this.options.runtimeEditEligible(projectId)) return
    this.options.runtimeEditCoordinator?.registerAcceptedRun({ projectId, requestId, permissionMode })
  }

  private async saveMutation(state: ChatWorkspaceState, options?: { durable?: boolean }): Promise<ChatWorkspaceState> {
    const next = { ...state, workspaceRevision: state.workspaceRevision + 1 }
    if (options?.durable === false && this.options.store.stage) return this.options.store.stage(next)
    return this.options.store.save(next)
  }

  /**
   * Workspace as Main last committed it. Falls back to a disk read only before
   * the first read of the session.
   */
  private workspaceProjection(): ChatWorkspaceState | null {
    return this.options.store.current?.() ?? this.options.store.read()
  }

  private appendFailedRun(state: ChatWorkspaceState, threadId: string, run: ProjectChatRunSnapshot): ChatWorkspaceState {
    return { ...state, threads: state.threads.map((thread) => thread.id !== threadId ? thread : { ...thread, updatedAt: run.finishedAt ?? run.startedAt, chatState: { ...thread.chatState, items: [...thread.chatState.items, { type: 'message', id: `assistant-${run.requestId}`, role: 'assistant', ...(thread.bot?.active ? { bot: botRef(thread.bot.active) } : {}), content: run.error?.message ?? 'Unable to submit the run.', status: 'error', createdAt: run.startedAt, startedAt: run.startedAt, completedAt: run.finishedAt, durationMs: Math.max(0, (run.finishedAt ?? run.startedAt) - run.startedAt) }] } }) }
  }

  // Always call inside the write queue. A role may have been switched after
  // a project window took its snapshot, including while a command was waiting.
  private botControlDenied(
    input: { projectId: string; threadId: string }, context: ProjectChatRunContext, resolved?: WorkspaceThread,
  ): boolean {
    if (context.mainWindow === true) return false
    if (isInternalHome(input.projectId)) return true
    const thread = resolved ?? this.workspaceProjection()?.threads.find(t => t.id === input.threadId && t.projectId === input.projectId)
    return !!thread?.bot?.active
  }

  private hasActiveRun(projectId: string, threadId: string): boolean {
    return this.core.hasActiveRun('project', projectId, threadId)
  }
  private hasCurrentPrompt(projectId: string, threadId: string): boolean {
    return this.core.hasCurrentPrompt('project', projectId, threadId)
  }
  private commandFence(input: { projectId: string; routeGeneration: number }): ProjectChatResult<never> | null {
    return input.routeGeneration === this.routeGenerationOf(input.projectId) ? null : this.fail('stale-revision', 'Route generation is stale.', true)
  }
  private creationSourceFor(input: CreateProjectThreadInput): ProjectThreadCreationSource | null {
    if (input.source === 'user') return { kind: 'user' }
    if (input.source === 'app-command') return { kind: 'app-command' }
    if (input.source !== 'website') return null
    if (!input.bindingId.trim() || !Number.isFinite(input.receivedAt) || !input.idempotencyKey.trim()) return null
    return { kind: 'website', bindingId: input.bindingId.trim(), receivedAt: input.receivedAt }
  }
  private fail(code: Parameters<typeof projectChatError>[0], message: string, retryable = false): ProjectChatResult<never> { return { ok: false, error: projectChatError(code, message, retryable) } }
}

function projectRoute(projectId: string, threadId: string, routeGeneration: number, startedAt: number): ChatBrokerRequestRoute {
  return { scopeKind: 'project', scopeId: projectId, threadId, routeGeneration, developmentGeneration: 0, startedAt }
}

function projectRunSnapshot(run: ChatBrokerRun): ProjectChatRunSnapshot {
  return { projectId: run.scopeId, threadId: run.threadId, requestId: run.requestId, phase: run.phase, routeGeneration: run.routeGeneration, startedAt: run.startedAt, finishedAt: run.finishedAt, error: run.error, ...(run.finalResult !== undefined ? { finalResult: run.finalResult } : {}) }
}

function projectPromptSnapshot(prompt: ChatBrokerPrompt): ProjectChatOwnedPromptSnapshot {
  return { projectId: prompt.scopeId, threadId: prompt.threadId, requestId: prompt.requestId, promptId: prompt.promptId, kind: prompt.kind, createdAt: prompt.createdAt, payload: prompt.payload, ownerWebContentsId: prompt.ownerWebContentsId }
}

function forkHistory(items:WorkspaceThread['chatState']['items']){
  return structuredClone(items).map(item=>item.type==='message'&&item.group ? {...item,group:copiedGroup(item.group)} : item)
}

function derivedThreadTitle(text: string): string | null { const first = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean); return first ? (first.length > 34 ? `${first.slice(0, 34)}...` : first) : null }

function toRunnerAttachments(attachments?: ProjectChatAttachment[]): ClaudeChatSubmitPayload['attachments'] {
  return attachments?.map((attachment) => ({ ...attachment, path: '' }))
}

/** Only presentation fields cross the bridge. Internal task metadata stays in Main. */
export function projectChatTasks(tasks: WorkspaceThread['chatState']['tasks']): import('../src/project-chat-contract').ProjectChatTaskState | undefined {
  if (!tasks) return
  return {
    updatedAt: tasks.updatedAt,
    items: tasks.items.map(item => ({
      id: item.id, toolUseId: item.toolUseId, subject: item.subject, description: item.description, activeForm: item.activeForm,
      status: item.status, owner: item.owner, blocks: item.blocks?.slice(), blockedBy: item.blockedBy?.slice(),
      createdAt: item.createdAt, updatedAt: item.updatedAt, order: item.order,
    })),
  }
}

/** Explicit durable-thread projection; snapshots never expose internal thread/chat state. */
function projectThreadSnapshot(thread: WorkspaceThread, directoryMissing?: boolean): ProjectChatThreadSnapshot {
  return {
    id: thread.id,
    projectId: thread.projectId,
    ...(directoryMissing === undefined ? {} : { directoryMissing }),
    title: thread.title,
    ...(thread.bot ? { bot: publicBotBinding(thread.bot) } : {}),
    ...(thread.creationSource?.kind==='user' && (thread.creationSource.parentThreadId||thread.creationSource.originThreadId) ? {link:familyLink(thread.creationSource)} : {}),
    purpose: thread.purpose,
    homePluginSlug: thread.homePluginSlug,
    skillCommand: thread.skillCommand,
    skillTitle: thread.skillTitle,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
    pinnedAt: thread.pinnedAt,
    archivedAt: thread.archivedAt,
    chatState: {
      model: thread.chatState.model,
      modelPick: thread.chatState.modelPick ? { ...(thread.chatState.modelPick.backendId ? { backendId: thread.chatState.modelPick.backendId } : {}), providerId: thread.chatState.modelPick.providerId, anthropicModel: thread.chatState.modelPick.anthropicModel, ...(thread.chatState.modelPick.reasoningEffort ? {reasoningEffort:thread.chatState.modelPick.reasoningEffort} : {}) } : undefined,
      tasks: projectChatTasks(thread.chatState.tasks),
      items: thread.chatState.items.map((item) => projectChatTranscriptItem(item, thread.chatState.modelPick?.backendId ?? 'claude-code')),
    },
  }
}

// 子步骤也走显式白名单，不能把 SDK 元数据和内部线程标识透传给独立窗口。
function projectStep(item: import('../src/components/types').AgentStep): import('../src/components/types').AgentStep {
  if (item.type === 'commentary') return { type: 'commentary', id: item.id, content: item.content }
  const timing = { startedAt: item.startedAt, durationMs: item.durationMs }
  if (item.type === 'tool') return { type: 'tool', id: item.id, toolUseId: item.toolUseId, name: item.name,
    inputPreview: item.inputPreview, status: item.status, detail: item.detail, output: item.output, ...timing }
  return { type: 'thinking', id: item.id, thinkingId: item.thinkingId, title: item.title, content: item.content,
    summary: item.summary, status: item.status, ...timing }
}

export function projectChatTranscriptItem(item: WorkspaceThread['chatState']['items'][number], threadBackendId = 'claude-code'): ProjectChatTranscriptItem {
  switch (item.type) {
    case 'message':
      return { type: 'message', ...(item.hadLibraryReferences ? {hadLibraryReferences:true} : {}), ...(item.bot ? { bot: botRef(item.bot) } : {}), ...(item.group?{group:publicGroup(item.group)}:{}), id: item.id, role: item.role, content: item.content, status: item.status, createdAt: item.createdAt, startedAt: item.startedAt, completedAt: item.completedAt, durationMs: item.durationMs, attachments: item.attachments?.map((attachment) => ({ id: attachment.id, kind: attachment.kind, name: projectChatBasename(attachment.name) ?? 'Attachment', mimeType: attachment.mimeType, size: attachment.size, preview: attachment.preview, dataUrl: attachment.dataUrl })) }
    case 'tool':
    case 'commentary':
    case 'thinking':
      return projectStep(item)
    case 'subagent':
      return { type: 'subagent', id: item.id, agentKey: item.agentKey, parentKey: item.parentKey,
        title: item.title, task: item.task, status: item.status, startedAt: item.startedAt, durationMs: item.durationMs,
        result: item.result, summaryOnly: item.summaryOnly, steps: item.steps.map(projectStep) }
    case 'activity':
      return { type: 'activity', id: item.id, title: item.title, status: item.status, detail: item.detail, preview: item.preview }
    case 'context_compaction':
      return { type: 'context_compaction', id: item.id, status: item.status, trigger: item.trigger, preTokens: item.preTokens, postTokens: item.postTokens, durationMs: item.durationMs, preservedMessageCount: item.preservedMessageCount, summary: item.summary, error: item.error, createdAt: item.createdAt, updatedAt: item.updatedAt }
    case 'file_diff': {
      const diffBackendId = item.backendId ?? 'claude-code'
      const rewindable = item.rewindable !== false && diffBackendId === 'claude-code' && threadBackendId === 'claude-code' && Boolean(item.checkpointId?.trim())
      return { type: 'file_diff', id: item.id, changeSetId: item.changeSetId, backendId: item.backendId, rewindable, files: item.files.flatMap((file) => {
        const relativePath = normalizeProjectChatRelativePath(file.relativePath)
        return relativePath ? [{ relativePath, status: file.status, additions: file.additions, deletions: file.deletions, hunks: file.hunks.map((hunk) => ({ oldStart: hunk.oldStart, oldLines: hunk.oldLines, newStart: hunk.newStart, newLines: hunk.newLines, lines: hunk.lines.map((line) => ({ kind: line.kind, content: line.content, oldLineNumber: line.oldLineNumber, newLineNumber: line.newLineNumber })) })), truncated: file.truncated }] : []
      }), status: item.status, detail: item.detail }
    }
  }
}
