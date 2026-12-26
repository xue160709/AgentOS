import type { ChatModelPick, ClaudePermissionMode } from '../src/claude-chat-types'
import type { OpenRuntimeDevelopmentResult, ResolvedRuntimeChatScope, RuntimeCreationErrorCode, RuntimeDevelopmentThread, RuntimeScopeId } from '../src/runtime-development-contract'
import zh from '../src/locales/zh.json'
import en from '../src/locales/en.json'
import type { ChatPreflight, PrepareChat } from './chat-preflight'
import type { RuntimeChatBroker, RuntimeChatStore } from './runtime-chat-broker'
import type { RuntimeDevelopmentAuthority, RuntimeDevelopmentCoordinator } from './runtime-development-coordinator'
import type { RuntimeDevelopmentRuntimeBridge } from './runtime-development-runtime-bridge'
import type { RuntimeDevelopmentWindow, RuntimeDevelopmentWindowManager } from './runtime-development-window-manager'

type CreationOptions = {
  scope: ResolvedRuntimeChatScope
  copy: { createWithAgent: string; createPrompt: string }
  store: Pick<RuntimeChatStore, 'read'>
  broker: Pick<RuntimeChatBroker, 'createThread' | 'submitRun'>
  coordinator: Pick<RuntimeDevelopmentCoordinator, 'snapshot' | 'canSubmit' | 'discardUnsubmittedCreation'>
  bridge: Pick<RuntimeDevelopmentRuntimeBridge, 'acquireProspective' | 'abort'>
  manager: Pick<RuntimeDevelopmentWindowManager, 'get' | 'open' | 'close' | 'saveViewState'>
  busyThreadId(): string | undefined
  permission(): ClaudePermissionMode
  model(bound?: ChatModelPick): ChatModelPick | undefined
  preflight: ChatPreflight
  prepare: PrepareChat
  current(): boolean
  conflict(error: unknown): OpenRuntimeDevelopmentResult | undefined
}

const creating = new Map<RuntimeScopeId, Promise<OpenRuntimeDevelopmentResult>>()

// 旧版自动创建也记为 user，且会复用空线程。标题与当前语言都不能证明来源。
// 只认旧版完整的无附件首条请求，只用于恢复，绝不向此类线程补发或改写来源。
const legacyPrompts = new Set([
  zh.runtime.createPrompt, en.runtime.createPrompt,
  zh.runtime.createPrompt.replace('数据可视化页面', '数据可视化工作台'),
  en.runtime.createPrompt.replace('data-visualization page', 'data-visualization workbench'),
])
function isLegacyCreation(thread: RuntimeDevelopmentThread): boolean {
  if (thread.creationSource.kind !== 'user' || thread.runtimeDefinitionId) return false
  const first = thread.chatState.items.find(item => item.type === 'message' && item.role === 'user')
  return first?.type === 'message' && !first.attachments?.length && legacyPrompts.has(first.content)
}

// 窗口管理器只合并开窗。模型检查到首条消息受理也必须在同一个项目内去重。
export async function openControlledRuntimeCreation(options: CreationOptions): Promise<OpenRuntimeDevelopmentResult> {
  const id = options.scope.runtimeScopeId
  const existing = creating.get(id)
  if (existing) return existing
  const operation = create(options)
  creating.set(id, operation)
  try {
    return await operation
  } finally {
    if (creating.get(id) === operation) creating.delete(id)
  }
}

function failure(code: RuntimeCreationErrorCode | 'runtime-scope-stale' | 'runtime-root-missing' | 'runtime-live-preview-unavailable', threadId?: string): OpenRuntimeDevelopmentResult {
  console.warn('[runtime-development/ipc] fail', { operation: 'controlled-create', code })
  return { ok: false, error: { code, message: code, retryable: code !== 'runtime-creation-project-busy', ...(threadId ? { threadId } : {}) } }
}

async function create(options: CreationOptions): Promise<OpenRuntimeDevelopmentResult> {
  const { scope, copy, coordinator, bridge, manager, broker } = options
  const { runtimeScopeId, routeGeneration, developmentGeneration } = scope
  let authority: RuntimeDevelopmentAuthority = { runtimeScopeId, routeGeneration, developmentGeneration }
  let ownedWindow: RuntimeDevelopmentWindow | undefined
  let reserved = false
  let stage: 'preflight' | 'lease' | 'thread' | 'window' | 'submit' = 'preflight'
  const success = (generation: number): OpenRuntimeDevelopmentResult => {
    reserved = false
    console.info('[runtime-development/ipc] success', { operation: 'controlled-create', stage })
    return { ok: true, value: { runtimeScopeId, developmentGeneration: generation } }
  }
  const resume = async () => {
    const opened = await manager.open(runtimeScopeId)
    return success(opened.context.development?.developmentGeneration ?? developmentGeneration)
  }
  const inUse = () => {
    const active = coordinator.snapshot(runtimeScopeId)
    return Boolean(manager.get(runtimeScopeId) || (active && active.phase !== 'closed'))
  }
  try {
    if (!options.current()) return failure('runtime-scope-stale')
    // 已打开或仍有任务的会话只聚焦或重入，不重发、不接管其占用。
    if (inUse()) return await resume()
    const busy = options.busyThreadId()
    if (busy) return failure('runtime-creation-project-busy', busy)
    const threads = options.store.read().runtimeDevelopmentThreads
      .filter(item => item.runtimeScopeId === runtimeScopeId && !item.projectAppId && !item.archivedAt)
      .sort((a, b) => b.updatedAt - a.updatedAt)
    const controlled = threads.filter(item => item.creationSource.kind === 'app-command')
    // 重试留下的空线程不能遮住已经提交过的创建任务。
    const accepted = controlled.find(thread => thread.chatState.items.some(item => item.type === 'message' && item.role === 'user'))
      ?? threads.find(isLegacyCreation)
    const thread = accepted ?? controlled[0]
    const modelPick = accepted ? undefined : options.model(thread?.chatState.modelPick)
    if (!accepted) {
      if (options.permission() === 'plan') return failure('runtime-creation-read-only')
      if (!modelPick || options.preflight({ modelPick, text: copy.createPrompt }) || await options.prepare(modelPick)) {
        return failure('runtime-creation-model-unavailable')
      }
    }
    if (!options.current()) return failure('runtime-scope-stale')
    if (inUse()) return await resume()
    stage = 'lease'
    await bridge.acquireProspective(authority)
    reserved = true
    stage = 'thread'
    if (!options.current()) return failure('runtime-scope-stale')
    let threadId = thread?.id
    if (!threadId) {
      const created = await broker.createThread(authority, { title: copy.createWithAgent }, 'app-command')
      if (!created.ok) return failure('runtime-creation-rejected')
      threadId = created.value.threadId
    }
    // 开窗前选定受控线程，不清除其它对话未发的草稿。
    await manager.saveViewState(runtimeScopeId, { patch: { selectedThreadId: threadId } })
    if (!options.current()) return failure('runtime-scope-stale')
    if (inUse()) return await resume()
    stage = 'window'
    const opened = await manager.open(runtimeScopeId, undefined, (window, active) => {
      ownedWindow = window
      authority = active
    })
    const development = opened.context.development
    if (!development || development.routeGeneration !== routeGeneration) return failure('runtime-scope-stale')
    if (!ownedWindow || accepted) return success(development.developmentGeneration)
    if (!coordinator.canSubmit(authority) || ownedWindow.isDestroyed()) return failure('runtime-creation-cancelled')
    if (!options.current()) return failure('runtime-scope-stale')
    const blockingThread = options.busyThreadId()
    if (blockingThread) return failure('runtime-creation-project-busy', blockingThread)
    if (options.permission() === 'plan') return failure('runtime-creation-read-only')
    stage = 'submit'
    const submitted = await broker.submitRun(authority, { threadId, text: copy.createPrompt, modelPick }, {
      creation: true, canStart: () => options.current() && !options.busyThreadId(),
    })
    if (submitted.ok) return success(authority.developmentGeneration)
    const activeTask = options.busyThreadId()
    if (activeTask) return failure('runtime-creation-project-busy', activeTask)
    if (!options.current()) return failure('runtime-scope-stale')
    if (options.permission() === 'plan') return failure('runtime-creation-read-only')
    if (submitted.error.code === 'invalid-argument') return failure('runtime-creation-model-unavailable')
    return failure(ownedWindow.isDestroyed() ? 'runtime-creation-cancelled' : 'runtime-creation-rejected')
  } catch (error) {
    const conflict = options.conflict(error)
    if (conflict) return conflict
    if (stage === 'lease') return failure('runtime-root-missing')
    if (stage === 'window') {
      const cancelled = error instanceof Error && error.message.startsWith('runtime-development-window-stale-')
      return failure(cancelled ? 'runtime-creation-cancelled' : 'runtime-live-preview-unavailable')
    }
    return failure('runtime-creation-rejected')
  } finally {
    if (reserved) {
      const current = coordinator.snapshot(runtimeScopeId)
      const window = manager.get(runtimeScopeId)
      // 关闭事件可能发生在 activate() 与 open() 返回之间。只认本次窗口和对应代，
      // 其它线程已受理的任务（包括等待确认）始终保留原来的退出保护。
      if (!window || window === ownedWindow) {
        if (!current || current.phase === 'closed' || coordinator.discardUnsubmittedCreation(authority)) {
          if (ownedWindow) await manager.close(runtimeScopeId, ownedWindow)
          await bridge.abort(authority)
        }
      }
    }
  }
}
