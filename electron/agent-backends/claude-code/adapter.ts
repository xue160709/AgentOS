import { canRememberMcpTool, mcpRisk } from '../../../src/mcp-connections'
import { reportUsage } from '../../activity/usage'
import { withClaudeModel } from '../model-transport'
import { cliExtraDirectories } from '../project-directories'
import { ClaudeAutoUnavailableError, ClaudeCliSession } from './session'
import type { CliMessage, ContextUsage, Permission, PermissionOptions, RewindFilesResult } from './protocol'
import { resolveConfiguredCliBinary } from '../cli-shared'
import type { CliAgentBackendConfig } from '../../../src/claude-chat-types'
import {
  DEFAULT_AGENT_BACKEND_ID,
  type AgentBackendAvailability,
  type AgentBackendCapabilities,
  type ChatModelPick,
  type ClaudeAgentResolvedConfig,
  type ClaudeAgentStatusContextUsage,
  type ClaudeAskUserQuestion,
  type ClaudeFileRewindResult,
} from '../../../src/claude-chat-types'
import type { AgentModeProjectSettings, AgentWebSearchSettings } from '../../../src/desktop-types'
import {
  buildCliEnv,
  getConfigSignature,
  summarizeConfigForLog,
  summarizeErrorForLog,
  summarizeCliEnvForLog,
} from '../../claude-agent-runner/config'
import { fileDiffFromPostToolUse } from '../../claude-agent-runner/file-diff'
import { buildCliPromptInput } from '../../claude-agent-runner/input'
import { buildMcpPermissionCopy, buildMcpRuntimeOptions, mergeMcpRuntimeOptions } from '../../claude-agent-runner/mcp'
import { ClaudeCliMessageRouter } from '../../claude-agent-runner/cli-message-router'
import { buildWebSearchRuntimeOptions, isAgentOsWebSearchServerName } from '../../claude-agent-runner/web-search'
import { safeConsoleError, safeConsoleInfo, safeConsoleWarn } from '../../safe-console'
import type {
  AgentBackendAdapter,
  AgentBackendRewindContext,
  AgentBackendStatusContext,
  AgentBackendStatusPatch,
  AgentBackendTurnContext,
} from '../types'

const READ_ONLY_AUTO_ALLOWED_TOOLS = ['Read', 'Glob', 'Grep']
const STATUS_QUERY_TIMEOUT_MS = 3_000
const STATUS_PROBE_TIMEOUT_MS = 8_000

export const CLAUDE_CODE_CAPABILITIES: AgentBackendCapabilities = {
  streaming: true,
  thinking: true,
  toolCalls: true,
  permissionGating: true,
  autoReview: 'classifier',
  askUserQuestion: true,
  fileDiff: true,
  fileRewind: true,
  sessionResume: true,
  nativeCompact: true,
  contextUsage: true,
  mcpServers: true,
  images: true,
  cancel: true,
}

type ClaudeThreadCache = {
  sessionId?: string
  model: string
  configSignature?: string
  cwd?: string
  claudeCodeVersion?: string
  apiKeySource?: string
  permissionMode?: string
  tools?: string[]
  slashCommands?: string[]
  agents?: string[]
  mcpServers?: { configSignature?:string; name: string; status: string; error?: string; toolCount?: number }[]
  plugins?: string[]
  contextUsage?: ClaudeAgentStatusContextUsage
  lastUsage?: AgentBackendStatusPatch['lastUsage']
  lastError?: string
  updatedAt?: number
}

type ActiveCliTurn = {
  requestId: string
  assistantMessageId: string
  threadId: string
  cwd: string
  cancelled: boolean
  didEmitText: boolean
  didEmitThinking: boolean
  checkpointId?: string
  compactionItemId?: string
  query?: ClaudeCliSession
  seenToolUseIds: Set<string>
  seenTaskInputToolUseIds: Set<string>
  toolNamesByUseId: Map<string, string>
  diffedToolUseIds: Set<string>
  streamBlocks: Map<number, { id: string; type: 'text' | 'thinking' | 'tool' | 'other'; toolUseId?: string; inputJson: string }>
}

export type ClaudeCodeAdapterOptions = {
  appRoot: string
  resolveTool: () => CliAgentBackendConfig
  resolveConfig: (modelPick?: ChatModelPick) => ClaudeAgentResolvedConfig
  resolveAgentModeSettings: (rootPath: string) => Promise<AgentModeProjectSettings>
  resolveWebSearchSettings: () => Promise<AgentWebSearchSettings>
}

export class ClaudeCodeBackendAdapter implements AgentBackendAdapter {
  readonly id = DEFAULT_AGENT_BACKEND_ID
  readonly displayName = 'Claude Code'
  readonly kind = 'cli' as const
  readonly capabilities: AgentBackendCapabilities = { ...CLAUDE_CODE_CAPABILITIES }

  private readonly threadCaches = new Map<string, ClaudeThreadCache>()
  private readonly activeTurns = new Map<string, ActiveCliTurn>()
  private readonly activeTurnByThread = new Map<string, ActiveCliTurn>()
  private readonly statusProbeByThread = new Map<string, Promise<void>>()

  constructor(private readonly options: ClaudeCodeAdapterOptions) {}

  isEnabled(): boolean {
    return this.options.resolveTool().enabled
  }

  private executable(): string {
    if (!this.isEnabled()) throw new Error('Claude Code 已停用，请在「模型与工具」中启用。')
    const binary = resolveConfiguredCliBinary('claude-code', this.options.resolveTool())
    if (!binary.ok) throw new Error(binary.reason)
    return binary.executablePath
  }

  async checkAvailability(): Promise<AgentBackendAvailability> {
    try { return { available: true, executablePath: this.executable() } }
    catch (error) { return { available: false, reason: (error as Error).message } }
  }

  async resetThread(threadId: string): Promise<void> {
    this.threadCaches.delete(threadId)
  }

  async runTurn(context: AgentBackendTurnContext): Promise<void> {
    const available = await this.checkAvailability()
    if (!available.available) {
      context.emit({ type: 'error', requestId: context.requestId, code: 'backend_disabled', message: available.reason! })
      return
    }
    const config = this.options.resolveConfig(context.modelPick)
    return withClaudeModel(config, scoped => this.runScopedTurn(context, scoped, getConfigSignature(config)))
  }

  private async runScopedTurn(context: AgentBackendTurnContext, config: ClaudeAgentResolvedConfig, signature: string): Promise<void> {
    const cache = this.getThreadCache(context.threadId)
    cache.cwd = context.cwd
    cache.lastError = undefined
    cache.updatedAt = Date.now()

    if (!config.native && !config.apiKey && !config.authToken) {
      context.emit({
        type: 'error',
        requestId: context.requestId,
        code: 'missing_api_key',
        message:
          config.configSource === 'env'
            ? '缺少 ANTHROPIC_API_KEY 或 ANTHROPIC_AUTH_TOKEN。请在项目根目录 .env.local 或系统环境变量中设置后重启应用。'
            : '缺少 Claude API Key。请在设置页填写 API Key，或切换为环境变量模式。',
      })
      return
    }

    const attachments = context.attachments ?? []
    const imageAttachmentCount = attachments.filter((attachment) => attachment.kind === 'image').length
    if (imageAttachmentCount > 0 && !config.supportsImages) {
      context.emit({
        type: 'error',
        requestId: context.requestId,
        code: 'image_input_disabled',
        message: '当前模型未开启图片输入。请在设置 · 模型中为该模型打开图片开关。',
      })
      return
    }

    const cliEnv = buildCliEnv(config)
    const webSearchSettings = context.textOnly ? undefined : await this.getWebSearchSettings()
    const mcpRuntime = mergeMcpRuntimeOptions(
      buildMcpRuntimeOptions(context.agentModeSettings, READ_ONLY_AUTO_ALLOWED_TOOLS, process.env),
      buildWebSearchRuntimeOptions(webSearchSettings, process.env),
    )

    const nextConfigSignature = JSON.stringify([signature, mcpRuntime.configSignature, context.cwd, cliExtraDirectories(context)])
    let resumeSessionId = context.sessionId?.trim() || undefined
    if (cache.configSignature && cache.configSignature !== nextConfigSignature) {
      cache.sessionId = undefined
      resumeSessionId = undefined
    }
    cache.configSignature = nextConfigSignature

    const executable = this.executable()

    const activeTurn: ActiveCliTurn = {
      requestId: context.requestId,
      assistantMessageId: context.assistantMessageId,
      threadId: context.threadId,
      cwd: context.cwd,
      cancelled: context.abortSignal.aborted,
      didEmitText: false,
      didEmitThinking: false,
      seenToolUseIds: new Set(),
      seenTaskInputToolUseIds: new Set(),
      toolNamesByUseId: new Map(),
      diffedToolUseIds: new Set(),
      streamBlocks: new Map(),
    }

    const messageRouter = new ClaudeCliMessageRouter(
      (event) => {
        if (event.type === 'session_start') {
          context.emit({ ...event, backendId: this.id })
          return
        }
        context.emit(event)
      },
      (tid) => this.getThreadCache(tid),
      mcpRuntime.versions,
    )

    const cliAbortController = new AbortController()
    const onParentAbort = () => {
      activeTurn.cancelled = true
      cliAbortController.abort()
      try {
        activeTurn.query?.close()
      } catch {
        // ignore
      }
    }
    if (context.abortSignal.aborted) {
      onParentAbort()
      return
    }
    context.abortSignal.addEventListener('abort', onParentAbort, { once: true })

    this.activeTurns.set(context.requestId, activeTurn)
    this.activeTurnByThread.set(context.threadId, activeTurn)

    try {
      let retriedWithoutResume = false
      let permissionMode = context.effectivePermissionMode

      while (true) {
        // 每轮和每次重试都会启动新的 CLI，不沿用上一轮的连接。
        cache.mcpServers = undefined
        let response: ClaudeCliSession | undefined
        try {
          safeConsoleInfo('[ClaudeCodeBackendAdapter] starting CLI query', {
            requestId: context.requestId,
            threadId: context.threadId,
            cwd: context.cwd,
            permissionMode,
            attachmentCount: attachments.length,
            imageAttachmentCount,
            resumeSessionIdPresent: Boolean(resumeSessionId),
            claudeCodeExecutablePath: executable,
            config: summarizeConfigForLog(config),
            cliEnv: summarizeCliEnvForLog(cliEnv),
            mcpServerCount: Object.keys(mcpRuntime.mcpServers ?? {}).length,
            mcpUnresolvedEnvCount: mcpRuntime.unresolvedEnv.length,
            toolAliasCount: Object.keys(mcpRuntime.toolAliases ?? {}).length,
          })

          response = new ClaudeCliSession({
            executable, cwd: context.cwd, signal: cliAbortController.signal, env: cliEnv,
            nativeSettings: !context.runtimeRoot && !context.textOnly && !context.isolateSettings,
            additionalDirectories: cliExtraDirectories(context),
            reasoningEffort: context.modelPick?.reasoningEffort,
            agents: context.agents, appendSystemPrompt: context.appendSystemPrompt,
            textOnly: context.textOnly, mcp: context.textOnly ? undefined : mcpRuntime, permissionMode, resume: resumeSessionId,
            approve: (name, input, opts) => this.handleCanUseTool(context, activeTurn, name, input, opts),
            hooks: {
              PreToolUse: input => this.handlePreToolUseHook(context, input),
              PostToolUse: input => this.handlePostToolUseHook(context, activeTurn, input),
              PostToolUseFailure: input => this.handlePostToolUseFailureHook(context, input),
              PostCompact: input => this.handlePostCompactHook(context, activeTurn, input),
            },
          })
          activeTurn.query = response
          try {
            await response.ready
          } catch (error) {
            if (!(error instanceof ClaudeAutoUnavailableError) || permissionMode !== 'auto'
              || activeTurn.cancelled || context.abortSignal.aborted) throw error
            // No user frame has been written. Keep the same resume binding and
            // fall back once. A failure after send must never replay a message.
            permissionMode = 'default'
            context.emit({ type: 'agent_activity', requestId: context.requestId,
              activityId: 'permission-mode-' + context.requestId, status: 'done',
              title: '此 Claude Code 会话未提供自动审查，本轮使用「询问」。' })
            continue
          }
          await response.send(buildCliPromptInput(resumeSessionId ? context.prompt : context.freshPrompt ?? context.prompt, attachments), message => {
            if (activeTurn.cancelled || context.abortSignal.aborted) return
            if (message.type === 'result') {
              for (const [model, usage] of Object.entries(message.modelUsage ?? {})) {
                reportUsage(context.reportUsage, 'claude-code', usage, message.session_id, model, model, true)
              }
            }
            this.captureCheckpointFromCliMessage(context, message, activeTurn)
            messageRouter.handleCliMessage(message, activeTurn)
          })
          if (!context.textOnly) await this.refreshQueryStatus(response, context.threadId)
          return
        } catch (error) {
          if (
            !activeTurn.cancelled &&
            isMissingConversationSessionError(error) &&
            resumeSessionId &&
            !retriedWithoutResume &&
            !activeTurn.didEmitText &&
            !activeTurn.didEmitThinking
          ) {
            safeConsoleWarn('[ClaudeCodeBackendAdapter] session missing, retrying without resume', {
              requestId: context.requestId,
              threadId: context.threadId,
              error: summarizeErrorForLog(error),
            })
            cache.sessionId = undefined
            resumeSessionId = undefined
            retriedWithoutResume = true
            continue
          }

          if (!activeTurn.cancelled) {
            const isSessionMissing = isMissingConversationSessionError(error)
            if (isSessionMissing) {
              cache.sessionId = undefined
            }
            safeConsoleError('[ClaudeCodeBackendAdapter] CLI query failed', {
              requestId: context.requestId,
              config: summarizeConfigForLog(config),
              error: summarizeErrorForLog(error),
            })
            context.emit({
              type: 'error',
              requestId: context.requestId,
              code: isSessionMissing ? 'session_missing' : 'cli_error',
              message: error instanceof Error ? error.message : String(error),
            })
          }
          return
        } finally {
          activeTurn.query = undefined
          if (this.activeTurnByThread.get(context.threadId) === activeTurn) {
            // 连接随本轮 CLI 关闭。只保留供排查的失败信息。
            cache.mcpServers = mcpFailures(cache.mcpServers)
          }
          try {
            await response?.close()
          } catch {
            // best-effort close
          }
        }
      }
    } finally {
      context.abortSignal.removeEventListener('abort', onParentAbort)
      this.activeTurns.delete(context.requestId)
      if (this.activeTurnByThread.get(context.threadId) === activeTurn) {
        this.activeTurnByThread.delete(context.threadId)
      }
    }
  }

  async getStatus(context: AgentBackendStatusContext): Promise<AgentBackendStatusPatch> {
    const available = await this.checkAvailability()
    if (!available.available) return { health: 'unconfigured', lastError: available.reason, route: 'cli' }
    const activeTurn = this.activeTurnByThread.get(context.threadId)
    if (activeTurn?.query) {
      await this.refreshQueryStatus(activeTurn.query, context.threadId)
    } else if (context.refresh) {
      const existingProbe = this.statusProbeByThread.get(context.threadId)
      if (existingProbe) {
        await existingProbe
      } else {
        const probe = this.probeThreadRuntimeStatus(context).finally(() => {
          this.statusProbeByThread.delete(context.threadId)
        })
        this.statusProbeByThread.set(context.threadId, probe)
        await probe
      }
    }

    const cache = this.threadCaches.get(context.threadId)
    const config = this.options.resolveConfig(context.modelPick)
    const hasCredential = Boolean(config.native || config.apiKey || config.authToken)
    const hasMcpIssue = (cache?.mcpServers ?? []).some(
      (server) => server.status !== 'connected' && server.status !== 'disabled',
    )
    const sessionId = cache?.sessionId || context.sessionId?.trim() || undefined
    const health = !hasCredential
      ? 'unconfigured'
      : activeTurn
        ? 'running'
        : cache?.lastError
          ? 'error'
          : hasMcpIssue
            ? 'partial'
            : sessionId
              ? 'ready'
              : 'idle'

    return {
      health,
      backendVersion: cache?.claudeCodeVersion ?? '',
      configSource: config.configSource,
      authentication: config.native ? 'unverified' : config.authToken ? 'auth-token' : config.apiKey ? 'api-key' : 'missing',
      route: config.baseUrl ? 'custom-gateway' : 'anthropic-default',
      baseUrl: config.baseUrl,
      endpointHost: hostFromUrl(config.baseUrl),
      configuredModel: config.model,
      reportedModel: cache?.model ?? '',
      claudeCodeVersion: cache?.claudeCodeVersion ?? '',
      apiKeySource: cache?.apiKeySource ?? '',
      permissionMode: cache?.permissionMode ?? '',
      tools: cache?.tools,
      slashCommands: cache?.slashCommands,
      agents: cache?.agents,
      mcpServers: cache?.mcpServers,
      plugins: cache?.plugins,
      contextUsage: cache?.contextUsage,
      lastUsage: cache?.lastUsage,
      lastError: cache?.lastError,
    }
  }

  async rewindFiles(context: AgentBackendRewindContext): Promise<ClaudeFileRewindResult> {
    const available = await this.checkAvailability()
    if (!available.available) return { ok: false, changeSetId: context.payload.changeSetId, message: available.reason! }
    const checkpointId = context.payload.checkpointId.trim()
    const activeTurn = context.payload.requestId ? this.activeTurns.get(context.payload.requestId) : undefined
    if (activeTurn?.query) {
      try {
        return toClaudeFileRewindResult(await activeTurn.query.rewindFiles(checkpointId), context.payload.changeSetId)
      } catch (error) {
        return toFailedRewindResult(error, context.payload.changeSetId)
      }
    }

    const config = this.options.resolveConfig(context.modelPick)
    if (!config.native && !config.apiKey && !config.authToken) {
      return {
        ok: false,
        changeSetId: context.payload.changeSetId,
        message: '缺少 Claude 凭据，无法恢复 CLI 会话执行回滚。',
      }
    }

    return withClaudeModel(config, scoped => this.rewindScoped(context, scoped, checkpointId))
  }

  private async rewindScoped(context: AgentBackendRewindContext, config: ClaudeAgentResolvedConfig, checkpointId: string): Promise<ClaudeFileRewindResult> {
    const abortController = new AbortController()
    const timeout = setTimeout(() => abortController.abort(), 30_000)
    let response: ClaudeCliSession | undefined
    try {
      // 只发送控制帧，撤销不应产生模型请求或重跑工具。
      response = new ClaudeCliSession({ executable: this.executable(), cwd: context.cwd,
        env: buildCliEnv(config), signal: abortController.signal, resume: context.sessionId })
      return toClaudeFileRewindResult(await response.rewindFiles(checkpointId), context.payload.changeSetId)
    } catch (error) {
      return toFailedRewindResult(error, context.payload.changeSetId)
    } finally {
      clearTimeout(timeout)
      await response?.close()
    }
  }

  private async probeThreadRuntimeStatus(context: AgentBackendStatusContext): Promise<void> {
    const cache = this.threadCaches.get(context.threadId)
    const sessionId = cache?.sessionId || context.sessionId?.trim()
    const config = this.options.resolveConfig(context.modelPick)
    if (!sessionId || (!config.native && !config.apiKey && !config.authToken)) return
    return withClaudeModel(config, scoped => this.probeScoped(context, scoped, sessionId, cache))
  }

  private async probeScoped(context: AgentBackendStatusContext, config: ClaudeAgentResolvedConfig, sessionId: string, cache?: ClaudeThreadCache) {

    const abortController = new AbortController()
    const timeout = setTimeout(() => abortController.abort(), STATUS_PROBE_TIMEOUT_MS)
    const cwd = context.cwd || cache?.cwd || this.options.appRoot
    const cliEnv = buildCliEnv(config)
    // 只读取会话用量。后台恢复会话不能启动本地 MCP，也不能把临时进程的状态写作实际调用状态。
    const response = new ClaudeCliSession({ executable: this.executable(), cwd,
      env: cliEnv, signal: abortController.signal, resume: sessionId })
    try {
      await this.refreshQueryStatus(response, context.threadId, STATUS_PROBE_TIMEOUT_MS, false)
    } catch (error) {
      safeConsoleWarn('[ClaudeCodeBackendAdapter] status probe failed', {
        threadId: context.threadId,
        error: summarizeErrorForLog(error),
      })
    } finally {
      clearTimeout(timeout)
      abortController.abort()
      await response.close()
    }
  }

  private async refreshQueryStatus(response: ClaudeCliSession, threadId: string, timeoutMs = STATUS_QUERY_TIMEOUT_MS, includeMcp = true): Promise<void> {
    const cache = this.getThreadCache(threadId)
    const initialization = await settledWithin(response.ready, timeoutMs)
    if (initialization.status === 'fulfilled') {
      cache.slashCommands = mergeUnique(cache.slashCommands, ...(initialization.value.commands ?? []).map((c) => c.name))
      cache.agents = mergeUnique(cache.agents, ...(initialization.value.agents ?? []).map((a) => a.name))
    }

    const [mcpServers, contextUsage] = await Promise.all([
      includeMcp ? settledWithin(response.mcpServerStatus(), timeoutMs) : undefined,
      settledWithin(response.getContextUsage(), timeoutMs),
    ])
    // 上一轮的异步查询可能晚于关闭或重试返回，只接收仍归当前 CLI 所有的结果。
    const currentQuery = this.activeTurnByThread.get(threadId)?.query === response
    if (currentQuery && mcpServers?.status === 'rejected') {
      // 超时或无法读取时，等待本轮下一次查询，不能继续显示之前的绿色连接。
      cache.mcpServers = undefined
    } else if (currentQuery && mcpServers?.status === 'fulfilled') {
      cache.mcpServers = mcpServers.value
        .filter((server) => !isAgentOsWebSearchServerName(server.name))
        .map((server) => ({
          name: server.name,
          configSignature:server.configSignature,
          status: server.status,
          error: redactSensitiveStatusText(server.error),
          toolCount: server.tools?.length,
        }))
      const mcpToolNames = mcpServers.value.flatMap((server) => server.tools?.map((tool) => tool.name) ?? [])
      if (mcpToolNames.length > 0) cache.tools = mergeUnique(cache.tools, ...mcpToolNames)
    }
    if (contextUsage.status === 'fulfilled' && Array.isArray(contextUsage.value?.categories)) {
      cache.contextUsage = statusContextUsageFromCli(contextUsage.value)
      const toolNames = [
        ...(contextUsage.value.systemTools?.map((tool) => tool.name) ?? []),
        ...(contextUsage.value.deferredBuiltinTools?.map((tool) => tool.name) ?? []),
        ...(contextUsage.value.mcpTools ?? []).map((tool) => tool.name),
      ]
      if (toolNames.length > 0) cache.tools = mergeUnique(cache.tools, ...toolNames)
    }
    cache.updatedAt = Date.now()
  }

  private async handleCanUseTool(
    context: AgentBackendTurnContext,
    activeTurn: ActiveCliTurn,
    toolName: string,
    input: Record<string, unknown>,
    options: PermissionOptions,
  ): Promise<Permission> {
    if (activeTurn.cancelled || options.signal.aborted || context.abortSignal.aborted) {
      return { behavior: 'deny', message: 'Request cancelled.', toolUseID: options.toolUseID }
    }

    const mutationCheck = await context.checkRuntimeMutation(toolName, input)
    if (!mutationCheck.allowed) {
      return {
        behavior: 'deny',
        message: mutationCheck.reason || 'This Runtime can only modify files inside its Runtime root.',
        toolUseID: options.toolUseID,
      }
    }

    const toolUseId = options.toolUseID || `permission-${context.requestId}`
    if (toolName === 'AskUserQuestion') {
      const questions = normalizeAskUserQuestions(input)
      if (questions.length === 0) {
        return { behavior: 'allow', updatedInput: input, toolUseID: toolUseId }
      }
      const decision = await context.requestUserQuestion({
        toolUseId,
        questions,
        input,
      })
      return decision.behavior === 'allow'
        ? { behavior: 'allow', updatedInput: decision.updatedInput ?? input, toolUseID: toolUseId }
        : { behavior: 'deny', message: decision.message, toolUseID: toolUseId }
    }

    const permissionCopy = buildMcpPermissionCopy(toolName, options.title, options.displayName)
    const decision = await context.requestPermission({
      toolUseId,
      toolName,
      title: permissionCopy.title,
      displayName: permissionCopy.displayName,
      description: options.description || '',
      input,
      inputPreview: previewValue(input),
    })
    return decision.behavior === 'allow'
      ? { behavior: 'allow', updatedInput: decision.updatedInput ?? input, toolUseID: toolUseId }
      : { behavior: 'deny', message: decision.message, toolUseID: toolUseId }
  }

  private async handlePreToolUseHook(
    context: AgentBackendTurnContext,
    input: unknown,
  ): Promise<{
    continue: true
    suppressOutput: true
    hookSpecificOutput?: {
      hookEventName: 'PreToolUse'
      permissionDecision: 'deny' | 'allow'
      permissionDecisionReason: string
    }
  }> {
    if (isRecord(input) && typeof input.tool_use_id === 'string' && typeof input.tool_name === 'string') {
      const toolInput = isRecord(input.tool_input) ? input.tool_input : {}
      const check = await context.checkRuntimeMutation(input.tool_name, toolInput)
      if (!check.allowed) {
        return {
          continue: true,
          suppressOutput: true,
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: 'deny',
            permissionDecisionReason: check.reason || 'This Runtime can only modify files inside its Runtime root.',
          },
        }
      }
      // 外部 MCP 的权限不受 CLI 全局免确认模式影响。服务器自报的只读标志不足以跳过确认。
      const parsed = /^mcp__(.+?)__(.+)$/.exec(input.tool_name)
      if (parsed && !isAgentOsWebSearchServerName(parsed[1])) {
        const [, name, tool] = parsed
        const server = context.agentModeSettings?.mcpServers.find((s) => s.name === name && s.enabled)
        const policy = context.agentModeSettings?.mcpToolPolicies[input.tool_name] ?? 'ask'
        let allowed = false
        if (server && policy !== 'deny' && !context.abortSignal.aborted) {
          if (policy === 'allow' && canRememberMcpTool(server, tool)) allowed = true
          else {
            const descriptor = context.agentModeSettings?.mcpServerProbeCache?.[name]?.tools.find(
              (t) => t.name === tool,
            )
            const risk = mcpRisk(descriptor ?? { name: tool })
            const action = {
              delete: '可能删除数据',
              write: '可能修改数据',
              send: '可能向外发送数据',
              read: '可能读取数据',
              unknown: '用途未核实',
            }[risk]
            const decision = await context.requestPermission({
              toolUseId: input.tool_use_id,
              toolName: input.tool_name,
              title: name + ' · ' + action,
              displayName: name + ' · ' + tool,
              description: '将把以下参数交给 ' + name + '。此次允许仅适用于这一次调用。',
              input: toolInput,
              inputPreview: previewValue(toolInput),
            })
            allowed = decision.behavior === 'allow' && !context.abortSignal.aborted
          }
        }
        if (allowed) context.notifyBeforeTool(input.tool_use_id, input.tool_name, toolInput)
        return {
          continue: true,
          suppressOutput: true,
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: allowed ? 'allow' : 'deny',
            permissionDecisionReason: allowed ? '已批准该工具调用。' : '项目策略或用户拒绝了此次调用。',
          },
        }
      }
      context.notifyBeforeTool(input.tool_use_id, input.tool_name, toolInput)
    }
    return { continue: true, suppressOutput: true }
  }

  private async handlePostToolUseHook(
    context: AgentBackendTurnContext,
    activeTurn: ActiveCliTurn,
    input: unknown,
  ): Promise<{ continue: true; suppressOutput: true }> {
    try {
      const toolUseId = isRecord(input) && typeof input.tool_use_id === 'string' ? input.tool_use_id : ''
      if (toolUseId && activeTurn.diffedToolUseIds.has(toolUseId)) return { continue: true, suppressOutput: true }
      const file = fileDiffFromPostToolUse(input, context.cwd)
      if (toolUseId && isRecord(input) && typeof input.tool_name === 'string') {
        context.notifyAfterTool(toolUseId, input.tool_name, isRecord(input.tool_input) ? input.tool_input : {}, true, Boolean(file))
      }
      if (file) {
        if (toolUseId) activeTurn.diffedToolUseIds.add(toolUseId)
        context.emit({
          type: 'file_diff',
          requestId: context.requestId,
          changeSetId: `file-diff-${context.requestId}`,
          checkpointId: activeTurn.checkpointId,
          backendId: this.id,
          rewindable: Boolean(activeTurn.checkpointId),
          files: [file],
        })
      }
    } catch (error) {
      if (isRecord(input) && typeof input.tool_use_id === 'string' && typeof input.tool_name === 'string') {
        context.notifyAfterTool(input.tool_use_id, input.tool_name, {}, true, false)
      }
      safeConsoleWarn('[ClaudeCodeBackendAdapter] failed to collect file diff', {
        requestId: context.requestId,
        error: summarizeErrorForLog(error),
      })
    }
    return { continue: true, suppressOutput: true }
  }

  private async handlePostToolUseFailureHook(
    context: AgentBackendTurnContext,
    input: unknown,
  ): Promise<{ continue: true; suppressOutput: true }> {
    if (isRecord(input) && typeof input.tool_use_id === 'string' && typeof input.tool_name === 'string') {
      context.notifyAfterTool(input.tool_use_id, input.tool_name, {}, false, false)
    }
    return { continue: true, suppressOutput: true }
  }

  private async handlePostCompactHook(
    context: AgentBackendTurnContext,
    activeTurn: ActiveCliTurn,
    input: unknown,
  ): Promise<{ continue: true; suppressOutput: true }> {
    try {
      if (!isRecord(input) || input.hook_event_name !== 'PostCompact') return { continue: true, suppressOutput: true }
      const summary = typeof input.compact_summary === 'string' ? input.compact_summary.trim() : ''
      activeTurn.compactionItemId = activeTurn.compactionItemId || `context-compact-${context.requestId}`
      context.emit({
        type: 'context_compaction',
        requestId: context.requestId,
        compactionId: activeTurn.compactionItemId,
        status: 'done',
        trigger: input.trigger === 'auto' || input.trigger === 'manual' ? input.trigger : 'unknown',
        summary: summary || undefined,
      })
    } catch (error) {
      safeConsoleWarn('[ClaudeCodeBackendAdapter] failed to collect compact summary', {
        requestId: context.requestId,
        error: summarizeErrorForLog(error),
      })
    }
    return { continue: true, suppressOutput: true }
  }

  private captureCheckpointFromCliMessage(
    context: AgentBackendTurnContext,
    message: CliMessage,
    activeTurn: ActiveCliTurn,
  ): void {
    const record = message as unknown
    if (!isRecord(record) || record.type !== 'user') return
    if (activeTurn.checkpointId || typeof record.uuid !== 'string') return
    if (record.parent_tool_use_id !== null && record.parent_tool_use_id !== undefined) return

    activeTurn.checkpointId = record.uuid
    context.emit({
      type: 'agent_activity',
      requestId: context.requestId,
      activityId: `activity-${context.requestId}-file-checkpoint`,
      title: '文件快照已创建',
      status: 'done',
      detail: '可用于撤销本轮文件改动',
    })
  }

  private async getWebSearchSettings(): Promise<AgentWebSearchSettings | undefined> {
    try {
      return await this.options.resolveWebSearchSettings()
    } catch (error) {
      safeConsoleWarn('[ClaudeCodeBackendAdapter] failed to resolve web search settings', {
        error: summarizeErrorForLog(error),
      })
      return undefined
    }
  }

  private getThreadCache(threadId: string): ClaudeThreadCache {
    const existing = this.threadCaches.get(threadId)
    if (existing) return existing
    const next: ClaudeThreadCache = { model: 'Claude Agent' }
    this.threadCaches.set(threadId, next)
    return next
  }
}

// --- Module helpers ---

function mcpFailures(servers: ClaudeThreadCache['mcpServers']) {
  return servers?.filter((server) => server.status === 'failed' || server.status === 'needs-auth')
}

function hostFromUrl(value: string): string {
  if (!value.trim()) return ''
  try {
    return new URL(value).host
  } catch {
    return value
  }
}

async function settledWithin<T>(promise: Promise<T>, timeoutMs: number): Promise<PromiseSettledResult<T>> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    const value = await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Timed out while reading Agent status.')), timeoutMs)
      }),
    ])
    return { status: 'fulfilled', value }
  } catch (reason) {
    return { status: 'rejected', reason }
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

function mergeUnique(existing: string[] | undefined, ...values: string[]): string[] {
  return Array.from(
    new Set(
      [...(existing ?? []), ...values]
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  )
}

function statusContextUsageFromCli(usage: ContextUsage): ClaudeAgentStatusContextUsage {
  return {
    model: usage.model,
    totalTokens: usage.totalTokens,
    maxTokens: usage.maxTokens,
    rawMaxTokens: usage.rawMaxTokens,
    percentage: usage.percentage,
    autoCompactThreshold: usage.autoCompactThreshold,
    isAutoCompactEnabled: usage.isAutoCompactEnabled,
    categories: usage.categories.map((category) => ({
      name: category.name,
      tokens: category.tokens,
      color: category.color,
      isDeferred: category.isDeferred,
    })),
    slashCommands: usage.slashCommands,
    skills: usage.skills
      ? {
          totalSkills: usage.skills.totalSkills,
          includedSkills: usage.skills.includedSkills,
          tokens: usage.skills.tokens,
        }
      : undefined,
    apiUsage: usage.apiUsage
      ? {
          inputTokens: usage.apiUsage.input_tokens,
          outputTokens: usage.apiUsage.output_tokens,
          cacheCreationInputTokens: usage.apiUsage.cache_creation_input_tokens,
          cacheReadInputTokens: usage.apiUsage.cache_read_input_tokens,
        }
      : undefined,
  }
}

export function isMissingConversationSessionError(error: unknown): boolean {
  const matchText = (text: string) =>
    /no conversation found with session id|session.*not found|session.*expired|unknown session|thread not found/i.test(text)
  if (typeof error === 'string') return matchText(error)
  if (error instanceof Error) {
    if (matchText(error.message)) return true
    return isMissingConversationSessionError((error as Error & { cause?: unknown }).cause)
  }
  if (!isRecord(error)) return false
  if (typeof error.message === 'string' && matchText(error.message)) return true
  return isMissingConversationSessionError(error.cause)
}

function previewValue(value: unknown): string {
  if (value === undefined || value === null) return ''
  try {
    const json = JSON.stringify(value)
    if (!json) return ''
    return json.length > 180 ? `${json.slice(0, 177)}...` : json
  } catch {
    const text = String(value)
    return text.length > 180 ? `${text.slice(0, 177)}...` : text
  }
}

function redactSensitiveStatusText(value: string | undefined): string | undefined {
  if (!value) return value
  return value
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1***')
    .replace(/\b(sk-ant-[A-Za-z0-9._-]+|ghp_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g, '***')
    .replace(/([?&](?:access_token|api_key|key|token)=)[^&\s]+/gi, '$1***')
    .replace(/\b(authorization|api[-_ ]?key|token|password|secret)(["':=\s]+)([^,\s}]+)/gi, '$1$2***')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function toClaudeFileRewindResult(result: RewindFilesResult, changeSetId: string | undefined): ClaudeFileRewindResult {
  return {
    ok: result.canRewind,
    changeSetId,
    message: result.error || (result.canRewind ? '文件改动已撤销。' : '无法撤销文件改动。'),
    filesChanged: result.filesChanged,
    insertions: result.insertions,
    deletions: result.deletions,
  }
}

function toFailedRewindResult(error: unknown, changeSetId: string | undefined): ClaudeFileRewindResult {
  return {
    ok: false,
    changeSetId,
    message: error instanceof Error ? error.message : String(error),
  }
}

function normalizeAskUserQuestions(input: Record<string, unknown>): ClaudeAskUserQuestion[] {
  const rawQuestions = Array.isArray(input.questions) ? input.questions : []
  return rawQuestions
    .map((question): ClaudeAskUserQuestion | undefined => {
      if (!isRecord(question) || typeof question.question !== 'string') return undefined
      const options = normalizeAskUserQuestionOptions(question.options)
      if (options.length < 2) return undefined
      return {
        question: question.question,
        header: typeof question.header === 'string' ? question.header : 'Question',
        options,
        multiSelect: question.multiSelect === true,
      }
    })
    .filter((question): question is ClaudeAskUserQuestion => Boolean(question))
}

function normalizeAskUserQuestionOptions(value: unknown): ClaudeAskUserQuestion['options'] {
  if (!Array.isArray(value)) return []
  const options: ClaudeAskUserQuestion['options'] = []
  for (const option of value) {
    if (!isRecord(option) || typeof option.label !== 'string') continue
    const normalized: ClaudeAskUserQuestion['options'][number] = {
      label: option.label,
      description: typeof option.description === 'string' ? option.description : '',
    }
    if (typeof option.preview === 'string') normalized.preview = option.preview
    options.push(normalized)
  }
  return options
}
