import type {
  ClaudeChatEvent,
  ClaudeChatSubmitPayload,
  ClaudeFileRewindPayload,
  ClaudeFileRewindResult,
  ClaudePermissionResponsePayload,
} from '../src/claude-chat-types'
import { realpath } from 'node:fs/promises'
import path from 'node:path'
import type { ChatState } from '../src/components/types'
import { foldChatRunEvent } from '../src/project-chat-reducer'
import {
  projectChatError,
  type ProjectChatError,
  type ProjectChatPromptPayload,
  type ProjectChatResult,
  type ProjectChatRunPhase,
} from '../src/project-chat-contract'
import { isFileMutationToolName } from './agent-backends/types'

export type ChatBrokerScopeKind = 'project' | 'runtime'

/** Main 在调用 Runner 前冻结的唯一事件路由；renderer 不能提供其中任何 authority 字段。 */
export type ChatBrokerRequestRoute = Readonly<{
  scopeKind: ChatBrokerScopeKind
  scopeId: string
  threadId: string
  routeGeneration: number
  developmentGeneration: number
  startedAt: number
}>

export type ChatBrokerRun = ChatBrokerRequestRoute & {
  requestId: string
  phase: ProjectChatRunPhase
  finishedAt?: number
  error?: ReturnType<typeof projectChatError>
  /** SDK's final answer, kept separate from the accumulated streaming transcript. */
  finalResult?: string
  assistantMessageId?: string
}

export type ChatBrokerPrompt = ChatBrokerRequestRoute & {
  requestId: string
  promptId: string
  kind: ProjectChatPromptPayload['kind']
  createdAt: number
  payload: ProjectChatPromptPayload
  ownerWebContentsId?: number
}

export type ChatBrokerRunnerSubmitPayload = ClaudeChatSubmitPayload & {
  /** Main-only Runtime mutation fence; never exposed through renderer DTOs. */
  runtimeRoot?: string
}

export type ChatBrokerRunner = {
  submit(payload: ChatBrokerRunnerSubmitPayload): { requestId: string } | Promise<{ requestId: string }>
  cancel(requestId?: string): Promise<void>
  answerPermissionRequest(payload: ClaudePermissionResponsePayload): Promise<void>
  resetThread(threadId: string): Promise<void>
  rewindFiles(payload: ClaudeFileRewindPayload): Promise<ClaudeFileRewindResult>
}

export type ChatBrokerThreadRecord = { chatState: ChatState }

export type ChatBrokerFacadeAdapter = {
  readThread(scopeId: string, threadId: string): ChatBrokerThreadRecord | null | Promise<ChatBrokerThreadRecord | null>
  /**
   * `options.durable === false` marks a mid-run streaming write: the facade may
   * keep it in memory and defer the disk write. Terminal events are durable.
   */
  saveThreadChatState(scopeId: string, threadId: string, chatState: ChatState, updatedAt: number, options?: { durable?: boolean }): Promise<boolean>
  broadcast(scopeId: string): void | Promise<void>
  isRouteCurrent(route: ChatBrokerRequestRoute): boolean | Promise<boolean>
  promptOwnerCandidates?(route: ChatBrokerRequestRoute): number[]
  filterEvent?(route: ChatBrokerRequestRoute, event: ClaudeChatEvent): ClaudeChatEvent | null
  onSubmitting?(route: ChatBrokerRequestRoute, pendingRequestId: string, permissionMode: string): boolean | Promise<boolean>
  onAccepted?(route: ChatBrokerRequestRoute, requestId: string, permissionMode: string, pendingRequestId: string): boolean | void | Promise<boolean | void>
  onSubmitRejected?(route: ChatBrokerRequestRoute, pendingRequestId: string, acceptedRequestId?: string): void | Promise<void>
  onPromptWaiting?(route: ChatBrokerRequestRoute, requestId: string, promptId: string): void | Promise<void>
  onPromptResolved?(route: ChatBrokerRequestRoute, requestId: string, promptId: string): void | Promise<void>
  onTerminal?(route: ChatBrokerRequestRoute, requestId: string, phase: 'succeeded' | 'failed' | 'cancelled'): void | Promise<void>
}

export type ChatBrokerCoreOptions = {
  runner: ChatBrokerRunner
  now?: () => number
  runExclusive?: <T>(operation: () => Promise<T> | T) => Promise<T>
}

type MutableRoute = Omit<ChatBrokerRequestRoute, 'developmentGeneration'> & {
  developmentGeneration: number
  assistantMessageId?: string
  unsaved?: ChatState
}

/**
 * Main-owned 单一聊天引擎。Facade 只负责各自 scope 的读取/投影；队列、Runner、route、
 * prompt 与 reducer 均只有这一份，防止 Project/Runtime 之间形成两个事实源。
 */
export class ChatBrokerCore {
  private operationChain: Promise<void> = Promise.resolve()
  private externalOperation: Promise<void> = Promise.resolve()
  private readonly adapters = new Map<ChatBrokerScopeKind, { token: symbol; adapter: ChatBrokerFacadeAdapter }>()
  private readonly runs = new Map<string, ChatBrokerRun>()
  private readonly finished = new Set<string>()
  private readonly routes = new Map<string, MutableRoute>()
  // 无工具文本轮次由单独的 textTurn 执行。主窗口与独立窗口沿用同一个运行状态和停止入口。
  private readonly textTurns = new Map<string, AbortController>()
  private readonly prompts = new Map<string, ChatBrokerPrompt>()
  private readonly promptOwners = new Map<string, number[]>()
  private readonly routeGenerations = new Map<string, number>()
  private unknownRequests = 0
  private readonly now: () => number

  constructor(private readonly options: ChatBrokerCoreOptions) {
    this.now = options.now ?? Date.now
  }

  registerFacade(scopeKind: ChatBrokerScopeKind, adapter: ChatBrokerFacadeAdapter): () => void {
    if (this.adapters.has(scopeKind)) throw new Error(`chat-broker-facade-already-registered:${scopeKind}`)
    const token = Symbol(scopeKind)
    this.adapters.set(scopeKind, { token, adapter })
    return () => {
      const registered = this.adapters.get(scopeKind)
      if (registered?.token === token) this.adapters.delete(scopeKind)
    }
  }

  enqueue<T>(operation: () => Promise<T> | T): Promise<T> {
    if (this.options.runExclusive) {
      const next = this.options.runExclusive(operation)
      this.externalOperation = next.then(() => undefined, () => undefined)
      return next
    }
    const next = this.operationChain.then(() => Promise.resolve().then(operation), () => Promise.resolve().then(operation))
    this.operationChain = next.then(() => undefined, () => undefined)
    return next
  }

  async idle(): Promise<void> {
    await (this.options.runExclusive ? this.externalOperation : this.operationChain)
  }

  routeGenerationOf(scopeKind: ChatBrokerScopeKind, scopeId: string): number {
    return this.routeGenerations.get(scopeKey(scopeKind, scopeId)) ?? 1
  }

  adoptRouteGeneration(scopeKind: ChatBrokerScopeKind, scopeId: string, generation: number): number {
    if (!Number.isSafeInteger(generation) || generation < 1) return this.routeGenerationOf(scopeKind, scopeId)
    if (this.routeGenerationOf(scopeKind, scopeId) === generation) return generation
    this.routeGenerations.set(scopeKey(scopeKind, scopeId), generation)
    for (const [id, route] of this.routes) {
      if (route.scopeKind !== scopeKind || route.scopeId !== scopeId || route.routeGeneration === generation) continue
      const run = this.runs.get(id)
      if (run) void this.retire(route, run)
    }
    return generation
  }

  advanceRouteGeneration(scopeKind: ChatBrokerScopeKind, scopeId: string): number {
    return this.adoptRouteGeneration(scopeKind, scopeId, this.routeGenerationOf(scopeKind, scopeId) + 1)
  }

  /** Reopen transfers still-active Runtime runs/prompts, while save/build callbacks keep their old operation fence. */
  rebaseDevelopmentGeneration(scopeKind: ChatBrokerScopeKind, scopeId: string, routeGeneration: number, fromGeneration: number, toGeneration: number): void {
    if (!Number.isSafeInteger(toGeneration) || toGeneration <= fromGeneration) return
    for (const route of this.routes.values()) {
      if (route.scopeKind === scopeKind && route.scopeId === scopeId && route.routeGeneration === routeGeneration && route.developmentGeneration === fromGeneration) {
        // Reopening transfers ownership of the same registration, including
        // reads and writes that have already started.
        route.developmentGeneration = toGeneration
      }
    }
    for (const [requestId, run] of this.runs) {
      if (run.scopeKind === scopeKind && run.scopeId === scopeId && run.routeGeneration === routeGeneration && run.developmentGeneration === fromGeneration && !isTerminal(run.phase)) {
        this.runs.set(requestId, { ...run, developmentGeneration: toGeneration })
      }
    }
    for (const [promptId, prompt] of this.prompts) {
      if (prompt.scopeKind === scopeKind && prompt.scopeId === scopeId && prompt.routeGeneration === routeGeneration && prompt.developmentGeneration === fromGeneration) {
        this.prompts.set(promptId, { ...prompt, developmentGeneration: toGeneration })
      }
    }
  }

  hasActiveRun(scopeKind: ChatBrokerScopeKind, scopeId: string, threadId: string): boolean {
    const generation = this.routeGenerationOf(scopeKind, scopeId)
    return [...this.runs.values()].some((run) => run.scopeKind === scopeKind && run.scopeId === scopeId && run.threadId === threadId && run.routeGeneration === generation && !isTerminal(run.phase))
  }

  hasCurrentPrompt(scopeKind: ChatBrokerScopeKind, scopeId: string, threadId: string): boolean {
    const generation = this.routeGenerationOf(scopeKind, scopeId)
    return [...this.prompts.values()].some((prompt) => prompt.scopeKind === scopeKind && prompt.scopeId === scopeId && prompt.threadId === threadId && prompt.routeGeneration === generation)
  }

  runSnapshots(scopeKind: ChatBrokerScopeKind, scopeId: string): ChatBrokerRun[] {
    const generation = this.routeGenerationOf(scopeKind, scopeId)
    const latest = new Map<string, ChatBrokerRun>()
    for (const run of this.runs.values()) {
      if (run.scopeKind === scopeKind && run.scopeId === scopeId && run.routeGeneration === generation)
        latest.set(run.threadId, run)
    }
    return [...latest.values()]
  }

  promptSnapshots(scopeKind: ChatBrokerScopeKind, scopeId: string): ChatBrokerPrompt[] {
    const generation = this.routeGenerationOf(scopeKind, scopeId)
    return [...this.prompts.values()].filter((prompt) => prompt.scopeKind === scopeKind && prompt.scopeId === scopeId && prompt.routeGeneration === generation)
  }

  async submit(routeInput: ChatBrokerRequestRoute, payload: ChatBrokerRunnerSubmitPayload, pendingRequestId: string): Promise<{ requestId: string }> {
    const route = Object.freeze({ ...routeInput })
    const pending: ChatBrokerRun = { ...route, requestId: pendingRequestId, phase: 'submitting' }
    const adapter = this.adapter(route.scopeKind)
    const permissionMode = payload.permissionMode ?? 'auto'
    let submittingRegistered = false
    let acceptedRequestId: string | undefined
    this.runs.set(pendingRequestId, pending)
    try {
      // Runtime potential writer 必须先进入 coordinator authority，exit 才不会越过 submit 窗口。
      if (adapter?.onSubmitting) {
        if (!(await adapter.onSubmitting(route, pendingRequestId, permissionMode))) throw new Error('chat-broker-submitting-route-rejected')
        submittingRegistered = true
      }
      const current = () => route.routeGeneration === this.routeGenerationOf(route.scopeKind, route.scopeId)
      if (!current()) throw new Error('chat-broker-stale-submission')
      const submitted = await this.options.runner.submit(payload)
      if (!submitted.requestId?.trim()) throw new Error('runner-request-id-invalid')
      acceptedRequestId = submitted.requestId
      if (!current()) throw new Error('chat-broker-stale-receipt')
      this.runs.delete(pendingRequestId)
      this.runs.set(submitted.requestId, { ...route, requestId: submitted.requestId, phase: 'running' })
      this.routes.set(submitted.requestId, { ...route })
      const accepted = await adapter?.onAccepted?.(route, submitted.requestId, permissionMode, pendingRequestId)
      if (accepted === false) throw new Error('chat-broker-accepted-route-rejected')
      if (!current()) {
        // The registered route was already retired while onAccepted awaited.
        acceptedRequestId = undefined
        throw new Error('chat-broker-stale-acceptance')
      }
      return { requestId: submitted.requestId }
    } catch (error) {
      if (acceptedRequestId) {
        // 无 coordinator route 的 accepted writer 不得继续产生 mutation；先撤销事件路由，再立即发 cancel。
        this.routes.delete(acceptedRequestId)
        this.runs.delete(acceptedRequestId)
        try {
          void this.options.runner.cancel(acceptedRequestId).catch(() => {
            console.error('[chat-broker/core] accepted-run-cancel-failed', { scopeKind: route.scopeKind, code: 'accepted-run-cancel-failed' })
          })
        } catch {
          console.error('[chat-broker/core] accepted-run-cancel-failed', { scopeKind: route.scopeKind, code: 'accepted-run-cancel-failed' })
        }
      }
      if (submittingRegistered) {
        try {
          await adapter?.onSubmitRejected?.(route, pendingRequestId, acceptedRequestId)
        } catch {
          console.error('[chat-broker/core] submit-authority-rollback-failed', { scopeKind: route.scopeKind, code: 'submit-authority-rollback-failed' })
        }
      }
      if (adapter?.onSubmitRejected) {
        this.runs.delete(pendingRequestId)
      } else {
        // Project facade 未采用 Runtime authority hook，保持原有失败 snapshot 语义。
        this.complete({
          ...pending,
          phase: 'failed',
          finishedAt: this.now(),
          error: projectChatError('sdk-submit-failed', 'Unable to submit the run.'),
        })
      }
      throw error
    }
  }

  /** Main only. Called inside the workspace queue after saving the visible question. */
  registerProjectText(route: ChatBrokerRequestRoute, requestId: string, controller: AbortController): void {
    if (route.scopeKind !== 'project' || this.routes.has(requestId)) throw new Error('invalid-text-route')
    this.routes.set(requestId, { ...route })
    this.runs.set(requestId, { ...route, requestId, phase: 'running' })
    this.textTurns.set(requestId, controller)
  }

  /** Same fold and durable-write boundary as regular chat, but explicit completion for the owner. */
  async finishProjectText(event: Extract<ClaudeChatEvent, {type:'result'|'error'|'cancelled'}>) {
    return this.enqueue(async () => {
      const turn = this.textTurns.get(event.requestId)
      if (!turn) throw new Error('invalid-text-route')
      try {
        // The stop button and a late model response can be queued in the same tick.
        await this.foldPublishedEvent(turn.signal.aborted ? {type:'cancelled', requestId:event.requestId} : event)
        const run = this.runs.get(event.requestId)
        if (!run || !isTerminal(run.phase) || run.error?.code === 'chat-save-failed') throw new Error('text-turn-interrupted')
      } finally {
        this.textTurns.delete(event.requestId)
        this.routes.delete(event.requestId)
        const run = this.runs.get(event.requestId)
        if (run && !isTerminal(run.phase)) {
          this.complete({...run, phase: 'failed', finishedAt: this.now()})
          await this.adapter('project')?.broadcast(run.scopeId)
        }
      }
    })
  }

  // 只向 Main 提供这一轮的归属，不从“最后一条回答”推断回复对象。
  projectRun(projectId: string, threadId: string, requestId: string) {
    const run = this.runs.get(requestId)
    if (!run || run.scopeKind !== 'project' || run.scopeId !== projectId || run.threadId !== threadId ||
      run.routeGeneration !== this.routeGenerationOf('project', projectId)) return
    return { phase: run.phase, ...(run.error ? { error: run.error } : {}), finalResult: run.finalResult, messageId: run.assistantMessageId ?? this.routes.get(requestId)?.assistantMessageId }
  }

  async cancel(
    route: Pick<ChatBrokerRequestRoute, 'scopeKind' | 'scopeId' | 'threadId' | 'routeGeneration'> & { requestId: string },
    validate: () => ProjectChatError | undefined,
  ): Promise<ProjectChatResult<void>> {
    // 队列内核对窗口、路由并发出停止。Runner 会同步发布取消事件，进程退出不能占住处理该事件的队列。
    const stopped = await this.enqueue(() => {
      const error = validate()
      if (error) return { error }
      const registered = this.routes.get(route.requestId)
      if (!registered || registered.scopeKind !== route.scopeKind || registered.scopeId !== route.scopeId ||
          registered.threadId !== route.threadId || registered.routeGeneration !== route.routeGeneration) {
        return { error: projectChatError('request-not-found', 'Run request not found.') }
      }
      const turn = this.textTurns.get(route.requestId)
      if (turn) turn.abort()
      return { cleanup: turn ? undefined : this.options.runner.cancel(route.requestId) }
    })
    if (stopped.error) return { ok: false, error: stopped.error }
    await stopped.cleanup
    return { ok: true, value: undefined }
  }

  resetThread(threadId: string): Promise<void> {
    return this.options.runner.resetThread(threadId)
  }

  rewindFiles(payload: ClaudeFileRewindPayload): Promise<ClaudeFileRewindResult> {
    return this.options.runner.rewindFiles(payload)
  }

  async answerPrompt(input: {
    scopeKind: ChatBrokerScopeKind
    scopeId: string
    threadId: string
    requestId: string
    promptId: string
    routeGeneration: number
    developmentGeneration: number
    response: ClaudePermissionResponsePayload
    ownerWebContentsId?: number
  }): Promise<'ok' | 'not-found' | 'stale' | 'not-owned' | 'failed'> {
    const prompt = this.prompts.get(input.promptId)
    if (input.response.permissionRequestId !== input.promptId || !prompt || prompt.scopeKind !== input.scopeKind || prompt.scopeId !== input.scopeId || prompt.threadId !== input.threadId || prompt.requestId !== input.requestId) return 'not-found'
    if (prompt.routeGeneration !== input.routeGeneration || prompt.developmentGeneration !== input.developmentGeneration || this.routeGenerationOf(input.scopeKind, input.scopeId) !== input.routeGeneration) return 'stale'
    if (prompt.ownerWebContentsId === undefined || prompt.ownerWebContentsId !== input.ownerWebContentsId) return 'not-owned'
    try {
      await this.options.runner.answerPermissionRequest(input.response)
    } catch {
      return 'failed'
    }
    await this.resolvePrompt(prompt)
    await this.notify(() => this.adapter(input.scopeKind)?.broadcast(input.scopeId))
    return 'ok'
  }

  publish(event: ClaudeChatEvent): void {
    void this.enqueue(() => this.foldPublishedEvent(event)).catch(() => {
      console.warn('[chat-broker] could not process event', event.type)
    })
  }

  unknownRequestCount(): number { return this.unknownRequests }

  setPromptOwnerCandidates(promptId: string, webContentsIds: number[]): ChatBrokerPrompt | null {
    const prompt = this.prompts.get(promptId)
    if (!prompt) return null
    const owners = validOwners(webContentsIds)
    this.promptOwners.set(promptId, owners)
    const next = { ...prompt, ownerWebContentsId: owners[0] }
    this.prompts.set(promptId, next)
    return next
  }

  reassignPromptOwner(promptId: string, unavailableWebContentsId: number): ChatBrokerPrompt | null {
    const prompt = this.prompts.get(promptId)
    if (!prompt) return null
    const owners = (this.promptOwners.get(promptId) ?? []).filter((owner) => owner !== unavailableWebContentsId)
    this.promptOwners.set(promptId, owners)
    const next = { ...prompt, ownerWebContentsId: owners[0] }
    this.prompts.set(promptId, next)
    return next
  }

  refreshPromptOwners(scopeKind?: ChatBrokerScopeKind, scopeId?: string, unavailable?: number): Promise<void> {
    return this.enqueue(async () => {
      const changed = new Set<string>()
      for (const [promptId, prompt] of this.prompts) {
        if (scopeKind && prompt.scopeKind !== scopeKind) continue
        if (scopeId && prompt.scopeId !== scopeId) continue
        const adapter = this.adapter(prompt.scopeKind)
        if (!adapter || !(await adapter.isRouteCurrent(prompt))) continue
        let candidates: number[]
        let resolved = true
        try { candidates = validOwners(adapter.promptOwnerCandidates?.(prompt) ?? []).filter((id) => id !== unavailable) } catch { candidates = []; resolved = false }
        const owner = prompt.ownerWebContentsId
        if (!resolved) {
          if (unavailable === undefined || owner !== unavailable) continue
          this.promptOwners.set(promptId, (this.promptOwners.get(promptId) ?? []).filter((id) => id !== unavailable))
          this.prompts.set(promptId, { ...prompt, ownerWebContentsId: undefined })
          changed.add(scopeKey(prompt.scopeKind, prompt.scopeId))
          continue
        }
        const nextOwner = owner !== undefined && candidates.includes(owner) ? owner : candidates[0]
        this.promptOwners.set(promptId, candidates)
        if (nextOwner !== owner) {
          this.prompts.set(promptId, { ...prompt, ownerWebContentsId: nextOwner })
          changed.add(scopeKey(prompt.scopeKind, prompt.scopeId))
        }
      }
      for (const key of changed) {
        const parsed = parseScopeKey(key)
        if (parsed) await this.adapter(parsed.scopeKind)?.broadcast(parsed.scopeId)
      }
    })
  }

  private adapter(scopeKind: ChatBrokerScopeKind): ChatBrokerFacadeAdapter | undefined {
    return this.adapters.get(scopeKind)?.adapter
  }

  private async notify(listener: () => void | Promise<void>) {
    try { await listener() } catch { console.warn('[chat-broker] status listener failed') }
  }

  private async resolvePrompt(prompt: ChatBrokerPrompt) {
    const { promptId, requestId, scopeKind } = prompt
    this.prompts.delete(promptId)
    this.promptOwners.delete(promptId)
    const run = this.runs.get(requestId)
    if (run && !isTerminal(run.phase)) {
      const next = [...this.prompts.values()].find(p => p.requestId === requestId)
      const phase = !next ? 'running' : next.kind === 'question' ? 'waiting_answer' : 'waiting_permission'
      this.runs.set(requestId, { ...run, phase })
    }
    await this.notify(() => this.adapter(scopeKind)?.onPromptResolved?.(prompt, requestId, promptId))
  }

  // 项目应用按 requestId 轮询短期结果。历史正文由 transcript 保存，事件路由只属于在途请求。
  private complete(run: ChatBrokerRun) {
    this.routes.delete(run.requestId)
    this.runs.set(run.requestId, run)
    this.finished.add(run.requestId)
    while (this.finished.size > 64) {
      const oldest = this.finished.values().next().value!
      this.finished.delete(oldest)
      this.runs.delete(oldest)
    }
  }

  private async finishRun(route: MutableRoute, run: ChatBrokerRun, phase: 'failed' | 'cancelled' | 'succeeded',
      error?: ChatBrokerRun['error'], finalResult?: string) {
    const { requestId } = run
    // Route retirement can finish first while a failed durable save is being staged.
    if (this.routes.get(requestId) !== route) return
    this.complete({ ...run, developmentGeneration:route.developmentGeneration, phase, error, finalResult,
      assistantMessageId:route.assistantMessageId, finishedAt:this.now() })
    const pending = [...this.prompts.values()].filter(prompt => prompt.requestId === requestId)
    if (pending.length) await Promise.all(pending.map(prompt => this.resolvePrompt(prompt)))
    if (!this.textTurns.has(requestId)) {
      await this.notify(() => this.adapter(route.scopeKind)?.onTerminal?.(route, requestId, phase))
    }
  }

  // Revoke routing and prompt ownership synchronously. A hung CLI must not
  // keep the next window from using this thread or the same prompt id.
  private async retire(route: MutableRoute, run: ChatBrokerRun, failed = false) {
    if (this.routes.get(run.requestId) !== route) return
    const text = this.textTurns.get(run.requestId)
    const done = this.finishRun(route, run, failed ? 'failed' : 'cancelled',
      failed ? projectChatError('chat-save-failed', '对话状态无法确认，请先核对记录。') : undefined)
    if (text) {
      this.textTurns.delete(run.requestId)
      text.abort()
    } else {
      void this.notify(() => this.options.runner.cancel(run.requestId))
    }
    await done
  }

  private async foldPublishedEvent(rawEvent: ClaudeChatEvent): Promise<void> {
    const { requestId } = rawEvent
    const route = this.routes.get(requestId)
    if (!route) {
      if (!this.finished.has(requestId)) this.unknownRequests++
      return
    }
    if (route.routeGeneration !== this.routeGenerationOf(route.scopeKind, route.scopeId)) return
    const run = this.runs.get(requestId)
    if (!run || isTerminal(run.phase)) return
    const adapter = this.adapter(route.scopeKind)
    const terminal = rawEvent.type === 'result' || rawEvent.type === 'error' || rawEvent.type === 'cancelled'
    let event: ClaudeChatEvent | null
    try {
      if (!adapter || !(await adapter.isRouteCurrent(route))) {
        if (this.routes.get(requestId) === route) await this.retire(route, run)
        return
      }
      if (this.routes.get(requestId) !== route) return
      event = adapter.filterEvent ? adapter.filterEvent(route, rawEvent) : rawEvent
    } catch {
      await this.retire(route, run, true)
      if (adapter) await this.notify(() => adapter.broadcast(route.scopeId))
      return
    }
    if (!event) {
      if (terminal) await this.retire(route, run, true)
      return
    }
    if (event.type === 'ask_user_question' || event.type === 'permission_request') {
      const prompt = this.promptFromEvent(route, event)
      if (this.prompts.has(prompt.promptId)) return
      let candidates: number[] = []
      try { candidates = validOwners(adapter.promptOwnerCandidates?.(route) ?? []) } catch { candidates = [] }
      this.promptOwners.set(prompt.promptId, candidates)
      this.prompts.set(prompt.promptId, { ...prompt, ownerWebContentsId: candidates[0] })
      this.runs.set(requestId, { ...run, developmentGeneration:route.developmentGeneration, phase: event.type === 'ask_user_question' ? 'waiting_answer' : 'waiting_permission' })
      await this.notify(() => adapter.onPromptWaiting?.(route, requestId, prompt.promptId))
      await this.notify(() => adapter.broadcast(route.scopeId))
      return
    }
    if (event.type === 'tool_done' && event.permissionOnly && event.permissionRequestId) {
      const prompt = this.prompts.get(event.permissionRequestId)
      if (prompt?.requestId === requestId && prompt.payload.toolUseId === event.toolUseId) await this.resolvePrompt(prompt)
    }
    const now = this.now()
    const context = { now, assistantMessageId:route.assistantMessageId, requestStartedAt:run.startedAt }
    let chatState: ChatState | undefined
    try {
      let previous = route.unsaved
      if (!previous) {
        let thread: ChatBrokerThreadRecord | null
        try {
          thread = await adapter.readThread(route.scopeId, route.threadId)
        } catch {
          // 只重试一次无副作用的读取。缺少线程或路由已撤销时不能重建旧对话。
          if (this.routes.get(requestId) !== route) return
          thread = await adapter.readThread(route.scopeId, route.threadId)
        }
        if (this.routes.get(requestId) !== route) return
        if (!thread) throw new Error('missing-thread')
        previous = thread.chatState
      }
      chatState = foldChatRunEvent(previous, event, context)
      if (event.type === 'result' && this.textTurns.has(requestId)) {
        // Text adapters can revise or trim their preview. The final public answer is authoritative.
        chatState.sessionId = undefined
        chatState.items = chatState.items.map(item =>
          item.type === 'message' && item.role === 'assistant' && item.id === 'assistant-' + requestId
            ? { ...item, content:event.result } : item)
      }
      if (event.type === 'assistant_delta') route.assistantMessageId = event.messageId
      const saved = await adapter.saveThreadChatState(route.scopeId, route.threadId, chatState, now, { durable:terminal })
      if (this.routes.get(requestId) !== route) return
      if (!saved) throw new Error('thread-not-saved')
      route.unsaved = undefined
    } catch {
      if (this.routes.get(requestId) !== route) return
      if (!terminal) {
        // 保留尚未折入存储的分块，下一帧在它之上继续，不能因暂时写盘失败跳过内容。
        if (chatState) route.unsaved = chatState
        // 读取或折叠失败时没有可重放的状态，继续运行只会把不完整的记录当作成功。
        else await this.retire(route, run, true)
        await this.notify(() => adapter.broadcast(route.scopeId))
        return
      }
      const error = projectChatError('chat-save-failed', '本轮记录未能保存。请先复制需要的内容，检查磁盘空间，再核对已完成的操作。')
      if (chatState && this.routes.get(requestId) === route) {
        const failed = foldChatRunEvent(chatState, { type:'error', requestId, code:error.code, message:error.message }, context)
        try {
          await adapter.saveThreadChatState(route.scopeId, route.threadId, failed, now, { durable:false })
        } catch { /* 即使临时投影也不可用，仍须释放确认项、运行锁与编辑协调器。 */ }
      }
      await this.finishRun(route, run, 'failed', error)
      await this.notify(() => adapter.broadcast(route.scopeId))
      return
    }

    if (event.type === 'result') await this.finishRun(route, run, 'succeeded', undefined, event.result)
    if (event.type === 'cancelled') await this.finishRun(route, run, 'cancelled')
    if (event.type === 'error') await this.finishRun(route, run, 'failed', projectChatError('internal-error', 'Run failed.'))
    await this.notify(() => adapter.broadcast(route.scopeId))
  }

  private promptFromEvent(route: ChatBrokerRequestRoute, event: Extract<ClaudeChatEvent, { type: 'ask_user_question' | 'permission_request' }>): ChatBrokerPrompt {
    const payload: ProjectChatPromptPayload = event.type === 'permission_request'
      ? { kind: 'permission', permissionRequestId: event.permissionRequestId, toolUseId: event.toolUseId, toolName: event.toolName, title: event.title, displayName: event.displayName, description: event.description, inputPreview: event.inputPreview }
      : { kind: 'question', permissionRequestId: event.permissionRequestId, toolUseId: event.toolUseId, questions: event.questions }
    return { ...route, requestId: event.requestId, promptId: event.permissionRequestId, kind: payload.kind, createdAt: this.now(), payload }
  }
}

function isTerminal(phase: ProjectChatRunPhase): boolean {
  return phase === 'succeeded' || phase === 'failed' || phase === 'cancelled'
}

function validOwners(values: number[]): number[] {
  return [...new Set(values.filter((id) => Number.isInteger(id) && id > 0))]
}

function scopeKey(scopeKind: ChatBrokerScopeKind, scopeId: string): string {
  return `${scopeKind}\0${scopeId}`
}

function parseScopeKey(value: string): { scopeKind: ChatBrokerScopeKind; scopeId: string } | null {
  const separator = value.indexOf('\0')
  if (separator < 0) return null
  const scopeKind = value.slice(0, separator)
  return scopeKind === 'project' || scopeKind === 'runtime' ? { scopeKind, scopeId: value.slice(separator + 1) } : null
}

function isReliableMutationTool(toolName: string): boolean {
  return toolName === 'Edit' || toolName === 'Write' || toolName === 'NotebookEdit' || isFileMutationToolName(toolName)
}

function extractMutationTargetPaths(toolName: string, input: Record<string, unknown>): string[] {
  if (toolName === 'NotebookEdit') {
    return typeof input.notebook_path === 'string' && input.notebook_path.trim() ? [input.notebook_path.trim()] : []
  }
  const directKeys = ['file_path', 'path', 'target_file', 'TargetFile', 'filename', 'file', 'destination']
  for (const key of directKeys) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) {
      return [value.trim()]
    }
  }
  if (Array.isArray(input.paths)) {
    const paths = input.paths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0).map((p) => p.trim())
    if (paths.length > 0) return paths
  }
  if (Array.isArray(input.changes)) {
    const paths = input.changes
      .map((entry) => (entry && typeof entry === 'object' ? (entry as Record<string, unknown>).path : undefined))
      .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      .map((p) => p.trim())
    if (paths.length > 0) return paths
  }
  return []
}

export async function runtimeMutationTargetAllowed(runtimeRoot: string, toolName: string, input: Record<string, unknown>, cwd = runtimeRoot): Promise<boolean> {
  if (!isReliableMutationTool(toolName)) return true
  const rawTargets = extractMutationTargetPaths(toolName, input)
  if (rawTargets.length === 0) return false
  try {
    const root = await canonicalPotentialPath(path.resolve(runtimeRoot))
    for (const rawTarget of rawTargets) {
      const target = await canonicalPotentialPath(path.isAbsolute(rawTarget) ? path.resolve(rawTarget) : path.resolve(cwd, rawTarget))
      const relative = path.relative(root, target)
      if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        return false
      }
    }
    return true
  } catch {
    return false
  }
}

/** 对尚未创建的文件向上寻找最近 realpath，避免 symlink parent 绕出 Runtime root。 */
async function canonicalPotentialPath(target: string): Promise<string> {
  let cursor = target
  const missing: string[] = []
  while (true) {
    try {
      const base = await realpath(cursor)
      return path.join(base, ...missing.reverse())
    } catch {
      const parent = path.dirname(cursor)
      if (parent === cursor) throw new Error('runtime-path-unresolvable')
      missing.push(path.basename(cursor))
      cursor = parent
    }
  }
}
