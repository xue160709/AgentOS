/**
 * 向后兼容门面：保持既有 `ClaudeAgentRunner` 构造签名与 IPC/Broker/测试契约，
 * 内部委托给后端无关的 `AgentRunner` + `AgentBackendRegistry` + `ClaudeCodeBackendAdapter`。
 * Backward-compatible facade delegating to `AgentRunner` and `AgentBackendRegistry`.
 */

import type {
  AgentBackendDescriptor,
  ChatModelPick,
  CliAgentBackendConfig,
  ClaudeAgentResolvedConfig,
  ClaudeAgentStatusRequest,
  ClaudeAgentStatusSnapshot,
  ClaudeChatEvent,
  ClaudeChatSubmitPayload,
  ClaudeChatSubmitResult,
  ClaudeFileRewindPayload,
  ClaudeFileRewindResult,
  ClaudePermissionResponsePayload,
} from '../src/claude-chat-types'
import type { AgentModeProjectSettings, AgentWebSearchSettings, AppUiLocale } from '../src/desktop-types'
import type { ClaudeChatEventSink } from '../src/project-chat-contract'
import { ClaudeCodeBackendAdapter } from './agent-backends/claude-code/adapter'
import { AgentBackendRegistry } from './agent-backends/registry'
import type { AgentBackendAdapter } from './agent-backends/types'
import { AgentRunner } from './agent-runner'
import type { RuntimeEditRunnerHook } from './runtime-edit-coordinator'

/** 渲染进程订阅聊天事件的 IPC 信道 / IPC channel for streamed chat events to renderer */
export const CLAUDE_CHAT_EVENT_CHANNEL = 'claude-chat:event'

export class ClaudeAgentRunner {
  private readonly runner: AgentRunner

  constructor(
    eventSink: ClaudeChatEventSink,
    cwd: string,
    resolveConfig: (modelPick?: ChatModelPick) => ClaudeAgentResolvedConfig,
    resolveAgentModeSettings: (rootPath: string, backendId?:string) => Promise<AgentModeProjectSettings>,
    resolveWebSearchSettings: () => Promise<AgentWebSearchSettings>,
    resolveUiLocale: () => AppUiLocale,
    observeEvent?: (event: ClaudeChatEvent) => void,
    extraBackends: AgentBackendAdapter[] = [],
    resolveTool: () => CliAgentBackendConfig = () => ({enabled: true, executablePath: '', models: [], defaultModel: ''}),
    recordUsage?: (receipt: import('./activity/usage').Receipt) => void,
    memoryTurn?: import('./agent-runner').AgentRunnerOptions['memoryTurn'],
    memoryIsolated?: import('./agent-runner').AgentRunnerOptions['memoryIsolated'],
    botSessionOwner?: import('./agent-runner').AgentRunnerOptions['botSessionOwner'],
    libraryTurn?: import('./agent-runner').AgentRunnerOptions['libraryTurn'],
    awarenessTurn?: import('./project-awareness-turn').AwarenessTurn,
  ) {
    const registry = new AgentBackendRegistry()
    registry.register(
      new ClaudeCodeBackendAdapter({
        appRoot: cwd,
        resolveTool,
        resolveConfig,
        resolveAgentModeSettings,
        resolveWebSearchSettings,
      }),
    )
    for (const backend of extraBackends) {
      registry.register(backend)
    }

    this.runner = new AgentRunner({
      eventSink,
      cwd,
      registry,
      resolveAgentModeSettings,
      resolveUiLocale,
      observeEvent,
      recordUsage,
      memoryTurn,
      memoryIsolated,
      botSessionOwner,
      libraryTurn,
      awarenessTurn,
    })
  }

  getRegistry(): AgentBackendRegistry {
    return this.runner.getRegistry()
  }

  registerBackend(adapter: AgentBackendAdapter): void {
    this.runner.registerBackend(adapter)
  }

  listBackends(options?: { includeAvailability?: boolean }): Promise<AgentBackendDescriptor[]> {
    return this.runner.listBackends(options)
  }

  invalidateBackendAvailabilityCache(): void {
    this.runner.invalidateBackendAvailabilityCache()
  }

  setRuntimeEditHook(hook?: RuntimeEditRunnerHook): void {
    this.runner.setRuntimeEditHook(hook)
  }

  addRuntimeEditHook(hook: RuntimeEditRunnerHook): () => void {
    return this.runner.addRuntimeEditHook(hook)
  }

  submit(payload: ClaudeChatSubmitPayload & { runtimeRoot?: string }): ClaudeChatSubmitResult {
    return this.runner.submit(payload)
  }

  cancel(requestId?: string): Promise<void> {
    return this.runner.cancel(requestId)
  }

  newThread(threadId?: string): Promise<void> {
    return this.runner.newThread(threadId)
  }

  getStatus(payload?: ClaudeAgentStatusRequest): Promise<ClaudeAgentStatusSnapshot> {
    return this.runner.getStatus(payload)
  }

  answerPermissionRequest(payload: ClaudePermissionResponsePayload): Promise<void> {
    return this.runner.answerPermissionRequest(payload)
  }

  rewindFiles(payload: ClaudeFileRewindPayload): Promise<ClaudeFileRewindResult> {
    return this.runner.rewindFiles(payload)
  }

  dispose(): Promise<void> {
    return this.runner.dispose()
  }

  /** 向后兼容测试桩直接访问内部 Map 与 emit */
  get activeRequests() {
    return this.runner.activeRequests
  }

  get threadRuntimeStates() {
    return this.runner.threadRuntimeStates
  }

  emit(event: ClaudeChatEvent): void {
    this.runner.emit(event)
  }
}
