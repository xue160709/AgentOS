import type {
  ClaudeChatEvent,
  ClaudeChatSubmitPayload,
  ClaudeFileRewindResult,
  ClaudePermissionMode,
} from '../src/claude-chat-types'
import { randomUUID } from 'node:crypto'
import { isCurrentDirectory, projectDirectories } from './agent-backends/project-directories'
import { attachmentMetadata } from '../src/chat-preflight'
import { publicGroup, copiedGroup, groupDelta, type GroupChange } from '../src/group-chat'
import { familyLink } from '../src/thread-family'
import { buildHandoffContext } from '../src/chat-handoff'
import { implicitBackendSwitch, resolveBackendId, sameModelPick, sameModelTarget } from '../src/model-pick'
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
import type { ChatWorkspaceState, ProjectThreadCreationSource, WorkspaceThread } from '../src/components/types'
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

/** Main-derived request context; renderer DTOs cannot opt into Runtime prompting. */
export type ProjectChatRunContext = { projectRuntimePrompt?: boolean }

export type ProjectChatBrokerOptions = {
  store: ProjectChatBrokerStore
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
        const boundState = project?.space ? { ...chatState, cwd: thread.chatState.cwd || project.path } : chatState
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
        if (project) await this.options.onProjectRunTerminal?.(project.id, cwd || project.path)
      },
    })
  }

  /** Check inside the workspace write queue, before detaching any directory grant. */
  projectBusy(projectId: string): boolean {
    return this.core.promptSnapshots('project', projectId).length > 0 ||
      this.core.runSnapshots('project', projectId).some(({ phase }) => phase !== 'succeeded' && phase !== 'failed' && phase !== 'cancelled')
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

  createThread(input: CreateProjectThreadInput): Promise<ProjectChatResult<CreateProjectThreadResult>> {
    return this.core.enqueue(async () => {
      const state = this.options.store.read()
      const project = state?.projects.find((candidate) => candidate.id === input.projectId)
      if (!state || !project) return this.fail('project-not-found', 'Project not found.')
      if (!await projectDirectories(project)) return this.fail('project-path-missing', threadFolderMissing)
      const title = input.title.trim()
      if (!title) return this.fail('invalid-argument', 'Thread title is required.')
      const source = this.creationSourceFor(input)
      if (!source) return this.fail('invalid-argument', 'Website thread source requires binding metadata.')
      const now = this.now()
      const thread: WorkspaceThread = {
        id: this.createId('thread'), projectId: project.id, title, createdAt: now, updatedAt: now,
        creationSource: source, chatState: { ...(project.space ? { cwd: project.path } : {}), model: 'Claude Agent', items: [] },
        ...(input.source === 'user' && input.purpose ? { purpose: input.purpose } : {}),
        ...(input.source === 'user' && input.skill ? { purpose: 'skill-run' as const, skillPath: input.skill.path, skillCommand: input.skill.command, skillTitle: input.skill.title } : {}),
      }
      const saved = await this.saveMutation({ ...state, projects: state.projects.map((item) => item.id === project.id ? { ...item, updatedAt: now } : item), threads: [thread, ...state.threads] })
      this.broadcastSnapshot(saved, project.id)
      return { ok: true, value: { threadId: thread.id, workspaceRevision: saved.workspaceRevision } }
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
  commitGroup(change: GroupChange): Promise<void> {
    return this.core.enqueue(async () => {
      const state = this.options.store.read()
      const thread = state?.threads.find((t) => t.id === change.threadId && !t.archivedAt && !t.purpose)
      if (
        !state ||
        !thread ||
        !state.projects.some((p) => p.id === thread.projectId && !p.pathMissing && p.path.trim())
      )
        throw new Error('unavailable')
      if (this.hasActiveRun(thread.projectId, thread.id) || this.hasCurrentPrompt(thread.projectId, thread.id))
        throw new Error('busy')
      const chat = thread.chatState
      const items = chat.items.slice()
      const last = items[items.length - 1]
      if (change.signal?.aborted || (last?.id ?? '') !== change.expectedTail) throw new Error('changed')
      const now = this.now()
      let title = thread.title
      if (change.op === 'append') {
        if (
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
        if (change.op === 'exclude' && !sameModelPick(chat.modelPick, change.host)) throw new Error('changed')
        const patch =
          change.op === 'end'
            ? {
                outcome: change.outcome,
                usage: change.usage,
                ...(change.failed.length ? { failed: change.failed } : {}),
              }
            : change.op === 'exclude'
              ? { excluded: [...(item.group.excluded ?? []), change.pick] }
              : { closed: true }
        items[i] = { ...item, group: { ...item.group, ...patch } }
      }
      const next = {
        ...thread,
        title,
        updatedAt: now,
        chatState: {
          ...chat,
          ...(!chat.modelPick && change.op === 'append'
            ? { model: change.host.anthropicModel, modelPick: change.host }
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
      if (!state || !source) throw new Error('unavailable')
      const now = this.now()
      const created: WorkspaceThread[] = []
      for (const seed of seeds) {
        const project = state.projects.find((p) => p.id === seed.projectId)
        if (
          !project ||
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
      if (!state || !project) return this.fail('project-not-found', 'Project not found.')
      const existing = state.threads.find((candidate) => candidate.id === input.threadId)
      if (existing) {
        if (existing.projectId !== input.projectId || existing.purpose !== 'task-run' || existing.homePluginSlug !== input.homePluginSlug) return this.fail('thread-not-found', 'Thread not found.')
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
      if (!state || !project) return this.fail('project-not-found', 'Project not found.')
      if (!thread || thread.archivedAt || thread.purpose !== 'task-run' || thread.homePluginSlug !== input.homePluginSlug) return this.fail('thread-not-found', 'Thread not found.')
      const directories = await projectDirectories(project, thread)
      if (!directories) return this.fail('project-path-missing', threadFolderMissing)
      if (!input.text.trim()) return this.fail('invalid-argument', 'Run text is required.')
      const unavailable = this.options.preflight?.({ modelPick: thread.chatState.modelPick, text: input.text })
      if (unavailable) return this.fail('invalid-argument', unavailable)
      if (this.hasActiveRun(input.projectId, input.threadId)) return this.fail('thread-busy', 'Thread already has an active run.')
      const now = this.now(); const pendingRequestId = this.createId('pending-run'); const routeGeneration = this.routeGenerationOf(input.projectId)
      const userMessage = { type: 'message' as const, id: this.createId('user'), role: 'user' as const, content: input.text, status: 'done' as const, createdAt: now, completedAt: now }
      const persistedThread = { ...thread, updatedAt: now, chatState: { ...thread.chatState,
        ...(directories.offlineDirectoryCount ? { sessionId: undefined, sessionBackendId: undefined } : {}), items: [...thread.chatState.items, userMessage] } }
      const saved = await this.saveMutation({ ...state, threads: state.threads.map((candidate) => candidate.id === thread.id ? persistedThread : candidate) })
      const run: ProjectChatRunSnapshot = { projectId: input.projectId, threadId: input.threadId, requestId: pendingRequestId, phase: 'submitting', routeGeneration, startedAt: now }
      const permissionMode = this.permissionMode()
      try {
        await this.options.onProjectRunStarting?.(project.id, directories.cwd)
        const submitted = await this.core.submit(projectRoute(input.projectId, input.threadId, routeGeneration, now), { text: input.text, projectId: project.id, threadId: input.threadId, modelPick: persistedThread.chatState.modelPick, sessionId: persistedThread.chatState.sessionId, ...directories, permissionMode, promptMode: input.promptMode, agentModeSettingsOverride: input.agentModeSettingsOverride }, pendingRequestId)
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
    return this.core.enqueue(async () => {
      const cancelled = await this.core.cancel({ scopeKind: 'project', scopeId: input.projectId, threadId: input.threadId, requestId: input.requestId, routeGeneration: this.routeGenerationOf(input.projectId) })
      if (!cancelled) return this.fail('request-not-found', 'Run request not found.')
      return { ok: true, value: undefined }
    })
  }

  async submitRun(input: SubmitProjectRunInput, context: ProjectChatRunContext = {}): Promise<ProjectChatResult<SubmitProjectRunResult>> {
    if (this.options.prepare) {
      const pick = input.modelPick ?? this.options.store.read()?.threads.find(t => t.id === input.threadId && t.projectId === input.projectId)?.chatState.modelPick
      if (pick?.backendId === 'deepseek-harness') {
        const issue = this.options.preflight?.({ ...input, modelPick: pick }) ?? await this.options.prepare(pick)
        if (issue) return this.fail('invalid-argument', issue)
      }
    }
    return this.core.enqueue(async () => {
      const state = this.options.store.read()
      const project = state?.projects.find((candidate) => candidate.id === input.projectId)
      const thread = state?.threads.find((candidate) => candidate.id === input.threadId && candidate.projectId === input.projectId)
      if (!state || !project) return this.fail('project-not-found', 'Project not found.')
      if (!thread || thread.archivedAt) return this.fail('thread-not-found', 'Thread not found.')
      const directories = await projectDirectories(project, thread)
      if (!directories) return this.fail('project-path-missing', threadFolderMissing)
      if (!input.text.trim() && !(input.attachments?.length)) return this.fail('invalid-argument', 'Run text is required.')
      if (this.hasActiveRun(input.projectId, input.threadId)) return this.fail('thread-busy', 'Thread already has an active run.')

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
      const clearSession = Boolean(directories.offlineDirectoryCount && thread.chatState.sessionId) || backendChanged || (modelChanged && !sameModelTarget(thread.chatState.modelPick, input.modelPick))
      if (clearSession) {
        try { await this.core.resetThread(thread.id) } catch { return this.fail('internal-error', 'Unable to reset the thread.') }
      }

      const now = this.now()
      const pendingRequestId = this.createId('pending-run')
      const routeGeneration = this.routeGenerationOf(input.projectId)
      const runnerAttachments = toRunnerAttachments(input.attachments)
      const userMessage = {
        type: 'message' as const, id: this.createId('user'), role: 'user' as const, content: input.text,
        status: 'done' as const, createdAt: now, completedAt: now, attachments: runnerAttachments?.map(attachmentMetadata),
      }
      const priorHasUserMessage = thread.chatState.items.some((item) => item.type === 'message' && item.role === 'user')
      const title = !priorHasUserMessage && (thread.title === '新对话' || thread.title === 'New thread') ? derivedThreadTitle(input.text) ?? thread.title : thread.title
      const persistedThread = {
        ...thread,
        title,
        updatedAt: now,
        chatState: {
          ...thread.chatState,
          ...(clearSession ? { sessionId: undefined, sessionBackendId: undefined } : {}),
          ...(modelChanged ? { model: input.modelPick!.anthropicModel, modelPick: input.modelPick } : {}),
          items: [...thread.chatState.items, userMessage],
        },
      }
      // 窗口快照隐藏 sessionId。仅主进程能判断恢复，历史候选不能混入正常续聊。
      const history = buildHandoffContext(thread.chatState.items) ?? input.handoffContext?.trim().slice(-12000)
      const effectiveHandoffContext = persistedThread.chatState.sessionId ? undefined : history
      const saved = await this.saveMutation({ ...state, threads: state.threads.map((candidate) => candidate.id === thread.id ? persistedThread : candidate) })
      const run: ProjectChatRunSnapshot = { projectId: input.projectId, threadId: input.threadId, requestId: pendingRequestId, phase: 'submitting', routeGeneration, startedAt: now }
      const permissionMode = this.permissionMode()

      try {
        await this.options.onProjectRunStarting?.(project.id, directories.cwd)
        const submitted = await this.core.submit(projectRoute(input.projectId, input.threadId, routeGeneration, now), {
          text: input.text, attachments: runnerAttachments, threadId: input.threadId,
          modelPick: persistedThread.chatState.modelPick, handoffContext: effectiveHandoffContext,
          ...(persistedThread.chatState.sessionId && history ? { retryHandoffContext: history, discussionDelta:groupDelta(thread.chatState.items) } : {}),
          sessionId: persistedThread.chatState.sessionId,
          ...(persistedThread.chatState.sessionBackendId ? { sessionBackendId: persistedThread.chatState.sessionBackendId } : {}),
          ...directories, projectId: project.id,
          ...(thread.chatState.items.some(item=>item.type==='message'&&item.group) || familyLink(thread.creationSource).parentThreadId ? {privateAudience:true} : {}),
          projectRuntimePrompt: !project.space?.home?.enabled && context.projectRuntimePrompt === true, permissionMode,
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

  forkThread(input: ForkProjectThreadInput): Promise<ProjectChatResult<CreateProjectThreadResult>> {
    return this.core.enqueue(async () => {
      const state = this.options.store.read(); const project = state?.projects.find((item) => item.id === input.projectId); const thread = state?.threads.find((item) => item.id === input.threadId && item.projectId === input.projectId)
      const stale = this.commandFence(input); if (stale) return stale
      if (!state || !project) return this.fail('project-not-found', 'Project not found.')
      if (!thread) return this.fail('thread-not-found', 'Thread not found.')
      const index = thread.chatState.items.findIndex((item) => item.type === 'message' && item.id === input.messageId)
      if (index < 0) return this.fail('invalid-argument', 'Message was not found.')
      const now = this.now(); const fork: WorkspaceThread = { id: this.createId('thread'), projectId: thread.projectId, title: thread.title, createdAt: now, updatedAt: now, creationSource: thread.purpose || thread.archivedAt ? {kind:'user'} : {kind:'user',parentThreadId:thread.id}, chatState: { ...(project.space ? { cwd: project.path } : {}), model: thread.chatState.model, modelPick: thread.chatState.modelPick, items: forkHistory(thread.chatState.items.slice(0, index + 1)) } }
      const saved = await this.saveMutation({ ...state, projects: state.projects.map((item) => item.id === thread.projectId ? { ...item, updatedAt: now } : item), threads: [fork, ...state.threads] }); this.broadcastSnapshot(saved, input.projectId)
      return { ok: true, value: { threadId: fork.id, workspaceRevision: saved.workspaceRevision } }
    })
  }

  editAndSubmitRun(input: EditAndSubmitProjectRunInput, context: ProjectChatRunContext = {}): Promise<ProjectChatResult<SubmitProjectRunResult>> { return this.core.enqueue(async () => {
    const state = this.options.store.read(); const project = state?.projects.find((item) => item.id === input.projectId); const thread = state?.threads.find((item) => item.id === input.threadId && item.projectId === input.projectId); const stale = this.commandFence(input); if (stale) return stale
    if (!state || !project) return this.fail('project-not-found', 'Project not found.')
    if (!thread || thread.archivedAt) return this.fail('thread-not-found', 'Thread not found.')
    const directories = await projectDirectories(project, thread)
    if (!directories) return this.fail('project-path-missing', threadFolderMissing)
    if (this.hasActiveRun(input.projectId, input.threadId) || this.hasCurrentPrompt(input.projectId, input.threadId)) return this.fail('thread-busy', 'Thread already has an active run.')
    if (implicitBackendSwitch(thread.chatState, input.modelPick)) return this.fail('invalid-argument', '请先在原 Claude 线程中确认新的后端和模型。')
    const issue = this.options.preflight?.({ modelPick: input.modelPick ?? thread.chatState.modelPick, text: input.text })
    if (issue) return this.fail('invalid-argument', issue)
    if (this.options.preflight && input.modelPick && thread.chatState.modelPick && !sameModelPick(input.modelPick, thread.chatState.modelPick)) return this.fail('invalid-argument', '请先确认线程模型。')
    const index = thread.chatState.items.findIndex((item) => item.type === 'message' && item.role === 'user' && item.id === input.messageId); const text = input.text.trim()
    if (index < 0 || !text) return this.fail('invalid-argument', 'User message is invalid.')
    try { await this.core.resetThread(thread.id) } catch { return this.fail('internal-error', 'Unable to reset the thread.') }
    const now = this.now(); const items = thread.chatState.items.slice(0, index + 1); const message = items[index] as Extract<typeof items[number], { type: 'message' }>; items[index] = { ...message, content: text, status: 'done', completedAt: now }
    const pick = input.modelPick ?? thread.chatState.modelPick; const edited = { ...thread, updatedAt: now, chatState: { ...thread.chatState, sessionId: undefined, sessionBackendId: undefined, model: pick?.anthropicModel ?? thread.chatState.model, modelPick: pick, items } }; const saved = await this.saveMutation({ ...state, threads: state.threads.map((item) => item.id === thread.id ? edited : item) })
    const pendingRequestId = this.createId('pending-run'); const routeGeneration = this.routeGenerationOf(input.projectId); const run: ProjectChatRunSnapshot = { projectId: input.projectId, threadId: input.threadId, requestId: pendingRequestId, phase: 'submitting', routeGeneration, startedAt: now }; const permissionMode = this.permissionMode()
    try {
      await this.options.onProjectRunStarting?.(project.id, directories.cwd)
      const editHandoffContext = index > 0 ? buildHandoffContext(thread.chatState.items.slice(0, index)) : undefined
      const submitted = await this.core.submit(projectRoute(input.projectId, thread.id, routeGeneration, now), { text, attachments: undefined, threadId: thread.id, modelPick: edited.chatState.modelPick, handoffContext: editHandoffContext, sessionId: undefined, ...directories, projectId: project.id, projectRuntimePrompt: !project.space?.home?.enabled && context.projectRuntimePrompt === true, permissionMode }, pendingRequestId); this.registerRuntimeAccepted(input.projectId, submitted.requestId, permissionMode); this.broadcastSnapshot(saved, input.projectId, permissionMode); return { ok: true, value: { requestId: submitted.requestId } }
    } catch {
      await this.options.onProjectRunTerminal?.(project.id, directories.cwd)
      const failed: ProjectChatRunSnapshot = { ...run, phase: 'failed', finishedAt: this.now(), error: projectChatError('sdk-submit-failed', 'Unable to submit the run.') }; const failureSaved = await this.saveMutation(this.appendFailedRun(saved, thread.id, failed)); this.broadcastSnapshot(failureSaved, input.projectId, permissionMode); return this.fail('sdk-submit-failed', 'Unable to submit the run.')
    }
  }) }

  archiveThread(input: ArchiveProjectThreadInput): Promise<ProjectChatResult<void>> { return this.core.enqueue(async () => {
    const state = this.options.store.read(); const project = state?.projects.find((item) => item.id === input.projectId); const thread = state?.threads.find((item) => item.id === input.threadId && item.projectId === input.projectId); const stale = this.commandFence(input); if (stale) return stale
    if (!state || !project) return this.fail('project-not-found', 'Project not found.')
    if (!thread || thread.archivedAt) return this.fail('thread-not-found', 'Thread not found.')
    if (this.hasActiveRun(input.projectId, input.threadId) || this.hasCurrentPrompt(input.projectId, input.threadId)) return this.fail('thread-busy', 'Thread already has an active run.')
    const now = this.now(); const saved = await this.saveMutation({ ...state, threads: state.threads.map((item) => item.id === thread.id ? { ...item, archivedAt: now, updatedAt: now } : item) }); this.broadcastSnapshot(saved, input.projectId); return { ok: true, value: undefined }
  }) }

  setThreadPinned(input: SetProjectThreadPinnedInput): Promise<ProjectChatResult<void>> { return this.core.enqueue(async () => {
    const state = this.options.store.read(); const project = state?.projects.find((item) => item.id === input.projectId); const thread = state?.threads.find((item) => item.id === input.threadId && item.projectId === input.projectId); const stale = this.commandFence(input); if (stale) return stale
    if (!state || !project) return this.fail('project-not-found', 'Project not found.')
    if (!thread) return this.fail('thread-not-found', 'Thread not found.')
    if ((thread.pinnedAt !== undefined) === input.pinned) return { ok: true, value: undefined }
    const now = this.now(); const saved = await this.saveMutation({ ...state, threads: state.threads.map((item) => item.id === thread.id ? { ...item, pinnedAt: input.pinned ? now : undefined, updatedAt: now } : item) }); this.broadcastSnapshot(saved, input.projectId); return { ok: true, value: undefined }
  }) }

  setThreadModel(input: SetProjectThreadModelInput): Promise<ProjectChatResult<void>> { return this.core.enqueue(async () => {
    const state = this.options.store.read(); const project = state?.projects.find((item) => item.id === input.projectId); const thread = state?.threads.find((item) => item.id === input.threadId && item.projectId === input.projectId); const stale = this.commandFence(input); if (stale) return stale
    if (!state || !project) return this.fail('project-not-found', 'Project not found.')
    if (!thread || thread.archivedAt) return this.fail('thread-not-found', 'Thread not found.')
    if (this.hasActiveRun(input.projectId, input.threadId) || this.hasCurrentPrompt(input.projectId, input.threadId)) return this.fail('thread-busy', 'Thread already has an active run.')
    const issue = this.options.preflight?.({ modelPick: input.modelPick })
    if (issue) return this.fail('invalid-argument', issue)
    if (sameModelPick(thread.chatState.modelPick, input.modelPick)) return { ok: true, value: undefined }
    const switchModel = !sameModelTarget(thread.chatState.modelPick, input.modelPick)
    if (switchModel) try { await this.core.resetThread(thread.id) } catch { return this.fail('internal-error', 'Unable to reset the thread.') }
    const now = this.now(); const saved = await this.saveMutation({ ...state, threads: state.threads.map((item) => item.id === thread.id ? { ...item, updatedAt: now, chatState: { ...item.chatState, model: input.modelPick.anthropicModel, modelPick: input.modelPick, ...(switchModel ? {sessionId: undefined, sessionBackendId: undefined} : {}) } } : item) }); this.broadcastSnapshot(saved, input.projectId); return { ok: true, value: undefined }
  }) }

  markFileDiffReviewed(input: MarkProjectFileDiffReviewedInput): Promise<ProjectChatResult<void>> { return this.core.enqueue(async () => {
    const state = this.options.store.read(); const project = state?.projects.find((item) => item.id === input.projectId); const thread = state?.threads.find((item) => item.id === input.threadId && item.projectId === input.projectId); const stale = this.commandFence(input); if (stale) return stale
    if (!state || !project) return this.fail('project-not-found', 'Project not found.')
    if (!thread || thread.archivedAt) return this.fail('thread-not-found', 'Thread not found.')
    const index = thread.chatState.items.findIndex((item) => item.type === 'file_diff' && item.changeSetId === input.changeSetId)
    if (index < 0) return this.fail('invalid-argument', 'File diff was not found.')
    const now = this.now(); const items = [...thread.chatState.items]; const diff = items[index] as Extract<typeof items[number], { type: 'file_diff' }>; items[index] = { ...diff, status: 'reviewed', detail: undefined }; const saved = await this.saveMutation({ ...state, threads: state.threads.map((item) => item.id === thread.id ? { ...item, updatedAt: now, chatState: { ...item.chatState, items } } : item) }); this.broadcastSnapshot(saved, input.projectId); return { ok: true, value: undefined }
  }) }

  rewindFileDiff(input: RewindProjectFileDiffInput): Promise<ProjectChatResult<RewindProjectFileDiffResult>> { return this.core.enqueue(async () => {
    const state = this.options.store.read(); const project = state?.projects.find((item) => item.id === input.projectId); const thread = state?.threads.find((item) => item.id === input.threadId && item.projectId === input.projectId); const stale = this.commandFence(input); if (stale) return stale
    if (!state || !project) return this.fail('project-not-found', 'Project not found.')
    if (!thread || thread.archivedAt) return this.fail('thread-not-found', 'Thread not found.')
    const directories = await projectDirectories(project, thread)
    if (!directories) return this.fail('project-path-missing', threadFolderMissing)
    if (this.hasActiveRun(input.projectId, input.threadId) || this.hasCurrentPrompt(input.projectId, input.threadId)) return this.fail('thread-busy', 'Thread already has an active run.')
    const diff = thread.chatState.items.find((item) => item.type === 'file_diff' && item.changeSetId === input.changeSetId)
    if (!diff || diff.type !== 'file_diff' || !diff.checkpointId?.trim()) return this.fail('invalid-argument', 'File diff was not found.')
    if (diff.status === 'reverted') return { ok: true, value: { changeSetId: input.changeSetId, status: 'reverted' } }
    if (project.space) {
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
      result = await this.core.rewindFiles({ requestId: diff.requestId, threadId: thread.id, modelPick: thread.chatState.modelPick, changeSetId: diff.changeSetId, checkpointId: diff.checkpointId, cwd: directories.cwd, sessionId: thread.chatState.sessionId })
    } catch { return this.fail('internal-error', 'Unable to rewind file changes.') }
    const status: RewindProjectFileDiffResult['status'] = result.ok ? 'reverted' : 'error'
    const detail = result.ok ? undefined : 'Unable to rewind file changes.'
    const now = this.now(); const saved = await this.saveMutation({ ...state, threads: state.threads.map((item) => item.id !== thread.id ? item : { ...item, updatedAt: now, chatState: { ...item.chatState, items: item.chatState.items.map((candidate) => candidate.type === 'file_diff' && candidate.changeSetId === input.changeSetId ? { ...candidate, status, detail } : candidate) } }) })
    this.broadcastSnapshot(saved, input.projectId)
    return { ok: true, value: { changeSetId: input.changeSetId, status, ...(detail ? { detail } : {}) } }
  }) }

  cancelRun(input: CancelProjectRunInput): Promise<ProjectChatResult<void>> {
    return this.core.enqueue(async () => {
      if (input.routeGeneration !== this.routeGenerationOf(input.projectId)) return this.fail('stale-revision', 'Route generation is stale.', true)
      const cancelled = await this.core.cancel({ scopeKind: 'project', scopeId: input.projectId, threadId: input.threadId, requestId: input.requestId, routeGeneration: input.routeGeneration })
      if (!cancelled) return this.fail('request-not-found', 'Run request not found.')
      return { ok: true, value: undefined }
    })
  }

  answerPrompt(input: AnswerProjectPromptInput, ownerWebContentsId?: number): Promise<ProjectChatResult<void>> {
    return this.core.enqueue(async () => {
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
    this.broadcast({ type: 'snapshot', projectId, sequence, routeGeneration: snapshot.routeGeneration, workspaceRevision: snapshot.workspaceRevision, snapshot: { ...snapshot, sequence } })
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
    return { ...state, threads: state.threads.map((thread) => thread.id !== threadId ? thread : { ...thread, updatedAt: run.finishedAt ?? run.startedAt, chatState: { ...thread.chatState, items: [...thread.chatState.items, { type: 'message', id: `assistant-${run.requestId}`, role: 'assistant', content: run.error?.message ?? 'Unable to submit the run.', status: 'error', createdAt: run.startedAt, startedAt: run.startedAt, completedAt: run.finishedAt, durationMs: Math.max(0, (run.finishedAt ?? run.startedAt) - run.startedAt) }] } }) }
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

/** Explicit durable-thread projection; snapshots never expose internal thread/chat state. */
function projectThreadSnapshot(thread: WorkspaceThread, directoryMissing?: boolean): ProjectChatThreadSnapshot {
  const tasks = thread.chatState.tasks
  return {
    id: thread.id,
    projectId: thread.projectId,
    ...(directoryMissing === undefined ? {} : { directoryMissing }),
    title: thread.title,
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
      tasks: tasks ? {
        updatedAt: tasks.updatedAt,
        items: tasks.items.map((item) => ({ id: item.id, toolUseId: item.toolUseId, subject: item.subject, description: item.description, activeForm: item.activeForm, status: item.status, owner: item.owner, blocks: item.blocks ? [...item.blocks] : undefined, blockedBy: item.blockedBy ? [...item.blockedBy] : undefined, createdAt: item.createdAt, updatedAt: item.updatedAt, order: item.order })),
      } : undefined,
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
      return { type: 'message', ...(item.group?{group:publicGroup(item.group)}:{}), id: item.id, role: item.role, content: item.content, status: item.status, createdAt: item.createdAt, startedAt: item.startedAt, completedAt: item.completedAt, durationMs: item.durationMs, attachments: item.attachments?.map((attachment) => ({ id: attachment.id, kind: attachment.kind, name: projectChatBasename(attachment.name) ?? 'Attachment', mimeType: attachment.mimeType, size: attachment.size, preview: attachment.preview, dataUrl: attachment.dataUrl })) }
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
