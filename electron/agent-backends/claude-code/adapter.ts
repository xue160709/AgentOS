import { withClaudeModel } from '../model-transport'
/**
 * Claude Code 后端适配器：封装 `@anthropic-ai/claude-agent-sdk` 的全部调用、Hooks、状态探测与文件回滚。
 * Claude Code Backend Adapter encapsulating all `@anthropic-ai/claude-agent-sdk` usage.
 */

import {
  query,
  type AgentDefinition,
  type CanUseTool,
  type PermissionMode,
  type PermissionResult,
  type Query,
  type RewindFilesResult,
  type SDKControlGetContextUsageResponse,
  type SDKMessage,
} from '@anthropic-ai/claude-agent-sdk'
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
  buildSdkEnv,
  getConfigSignature,
  summarizeConfigForLog,
  summarizeErrorForLog,
  summarizeSdkEnvForLog,
} from '../../claude-agent-runner/config'
import { resolveClaudeCodeExecutablePath } from '../../claude-agent-runner/executable'
import { fileDiffFromPostToolUse } from '../../claude-agent-runner/file-diff'
import { buildSdkPromptInput } from '../../claude-agent-runner/input'
import { buildMcpPermissionCopy, buildMcpRuntimeOptions, mergeMcpRuntimeOptions } from '../../claude-agent-runner/mcp'
import { ClaudeSdkMessageRouter } from '../../claude-agent-runner/sdk-message-router'
import { buildWebSearchRuntimeOptions, isAgentOsWebSearchServerName } from '../../claude-agent-runner/web-search'
import { safeConsoleError, safeConsoleInfo, safeConsoleWarn } from '../../safe-console'
import type {
  AgentBackendAdapter,
  AgentBackendRewindContext,
  AgentBackendStatusContext,
  AgentBackendStatusPatch,
  AgentBackendTurnContext,
} from '../types'

const READ_ONLY_AUTO_ALLOWED_TOOLS = ['Read', 'Glob', 'Grep', 'ListMcpResources', 'ReadMcpResource']
const DEFAULT_AGENT_TOOLS = { type: 'preset', preset: 'claude_code' } as const
const STATUS_QUERY_TIMEOUT_MS = 3_000
const STATUS_PROBE_TIMEOUT_MS = 8_000

export const CLAUDE_CODE_CAPABILITIES: AgentBackendCapabilities = {
  streaming: true,
  thinking: true,
  toolCalls: true,
  permissionGating: true,
  askUserQuestion: true,
  fileDiff: true,
  fileRewind: true,
  sessionResume: true,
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
  mcpServers?: { name: string; status: string; error?: string; toolCount?: number }[]
  plugins?: string[]
  contextUsage?: ClaudeAgentStatusContextUsage
  lastUsage?: AgentBackendStatusPatch['lastUsage']
  lastError?: string
  updatedAt?: number
}

type ActiveSdkTurn = {
  requestId: string
  assistantMessageId: string
  threadId: string
  cwd: string
  cancelled: boolean
  didEmitText: boolean
  didEmitThinking: boolean
  checkpointId?: string
  compactionItemId?: string
  query?: Query
  seenToolUseIds: Set<string>
  seenTaskInputToolUseIds: Set<string>
  toolNamesByUseId: Map<string, string>
  diffedToolUseIds: Set<string>
  streamBlocks: Map<number, { id: string; type: 'text' | 'thinking' | 'tool' | 'other'; toolUseId?: string; inputJson: string }>
}

export type ClaudeCodeAdapterOptions = {
  appRoot: string
  resolveConfig: (modelPick?: ChatModelPick) => ClaudeAgentResolvedConfig
  resolveAgentModeSettings: (rootPath: string) => Promise<AgentModeProjectSettings>
  resolveWebSearchSettings: () => Promise<AgentWebSearchSettings>
}

export class ClaudeCodeBackendAdapter implements AgentBackendAdapter {
  readonly id = DEFAULT_AGENT_BACKEND_ID
  readonly displayName = 'Claude Code'
  readonly kind = 'sdk' as const
  readonly capabilities: AgentBackendCapabilities = { ...CLAUDE_CODE_CAPABILITIES }

  private readonly threadCaches = new Map<string, ClaudeThreadCache>()
  private readonly activeTurns = new Map<string, ActiveSdkTurn>()
  private readonly activeTurnByThread = new Map<string, ActiveSdkTurn>()
  private readonly statusProbeByThread = new Map<string, Promise<void>>()

  constructor(private readonly options: ClaudeCodeAdapterOptions) {}

  isEnabled(): boolean {
    return true
  }

  async checkAvailability(): Promise<AgentBackendAvailability> {
    const config = this.options.resolveConfig()
    const executablePath = resolveClaudeCodeExecutablePath({ appRoot: this.options.appRoot })
    const hasCredential = Boolean(config.native || config.apiKey || config.authToken)
    return {
      available: hasCredential,
      executablePath,
      reason: hasCredential ? undefined : '未配置 Claude API Key / Auth Token',
    }
  }

  async resetThread(threadId: string): Promise<void> {
    this.threadCaches.delete(threadId)
  }

  async runTurn(context: AgentBackendTurnContext): Promise<void> {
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

    const sdkEnv = buildSdkEnv(config)
    const webSearchSettings = await this.getWebSearchSettings()
    const mcpRuntime = mergeMcpRuntimeOptions(
      buildMcpRuntimeOptions(context.agentModeSettings, READ_ONLY_AUTO_ALLOWED_TOOLS, process.env),
      buildWebSearchRuntimeOptions(webSearchSettings, process.env),
    )

    const nextConfigSignature = JSON.stringify([signature, mcpRuntime.configSignature])
    let resumeSessionId = context.sessionId?.trim() || undefined
    if (cache.configSignature && cache.configSignature !== nextConfigSignature) {
      cache.sessionId = undefined
      resumeSessionId = undefined
    }
    cache.configSignature = nextConfigSignature

    const pathToClaudeCodeExecutable = resolveClaudeCodeExecutablePath({ appRoot: this.options.appRoot })

    const activeTurn: ActiveSdkTurn = {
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

    const messageRouter = new ClaudeSdkMessageRouter(
      (event) => {
        if (event.type === 'session_start') {
          context.emit({ ...event, backendId: this.id })
          return
        }
        context.emit(event)
      },
      (tid) => this.getThreadCache(tid),
    )

    const sdkAbortController = new AbortController()
    const onParentAbort = () => {
      activeTurn.cancelled = true
      sdkAbortController.abort()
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

      while (true) {
        let response: Query | undefined
        try {
          safeConsoleInfo('[ClaudeCodeBackendAdapter] starting SDK query', {
            requestId: context.requestId,
            threadId: context.threadId,
            cwd: context.cwd,
            permissionMode: context.effectivePermissionMode,
            attachmentCount: attachments.length,
            imageAttachmentCount,
            resumeSessionIdPresent: Boolean(resumeSessionId),
            claudeCodeExecutablePath: pathToClaudeCodeExecutable,
            config: summarizeConfigForLog(config),
            sdkEnv: summarizeSdkEnvForLog(sdkEnv),
            mcpServerCount: Object.keys(mcpRuntime.mcpServers ?? {}).length,
            mcpUnresolvedEnvCount: mcpRuntime.unresolvedEnv.length,
            toolAliasCount: Object.keys(mcpRuntime.toolAliases ?? {}).length,
          })

          response = query({
            prompt: buildSdkPromptInput(resumeSessionId ? context.prompt : context.freshPrompt ?? context.prompt, attachments),
            options: {
              abortController: sdkAbortController,
              agents: context.agents as Record<string, AgentDefinition>,
              allowDangerouslySkipPermissions:
                context.effectivePermissionMode === 'bypassPermissions' ? true : undefined,
              allowedTools: mcpRuntime.allowedTools,
              canUseTool: (toolName, input, opts) => this.handleCanUseTool(context, activeTurn, toolName, input, opts),
              cwd: context.cwd,
              disallowedTools: mcpRuntime.disallowedTools,
              enableFileCheckpointing: true,
              env: sdkEnv,
              extraArgs: { 'replay-user-messages': null },
              forwardSubagentText: true,
              hooks: {
                PreToolUse: [
                  {
                    hooks: [async (input) => this.handlePreToolUseHook(context, input)],
                  },
                ],
                PostToolUse: [
                  {
                    hooks: [async (input) => this.handlePostToolUseHook(context, activeTurn, input)],
                  },
                ],
                PostToolUseFailure: [
                  {
                    hooks: [async (input) => this.handlePostToolUseFailureHook(context, input)],
                  },
                ],
                PostCompact: [
                  {
                    hooks: [async (input) => this.handlePostCompactHook(context, activeTurn, input)],
                  },
                ],
              },
              includeHookEvents: false,
              includePartialMessages: true,
              mcpServers: mcpRuntime.mcpServers,
              pathToClaudeCodeExecutable,
              permissionMode: context.effectivePermissionMode as PermissionMode,
              resume: resumeSessionId,
              settingSources: [],
              skills: 'all',
              systemPrompt: context.appendSystemPrompt
                ? { type: 'preset', preset: 'claude_code', append: context.appendSystemPrompt }
                : undefined,
              toolConfig: {
                askUserQuestion: { previewFormat: 'markdown' },
              },
              toolAliases: mcpRuntime.toolAliases,
              tools: DEFAULT_AGENT_TOOLS,
            },
          })

          activeTurn.query = response

          for await (const message of response) {
            if (activeTurn.cancelled || context.abortSignal.aborted) break
            this.captureCheckpointFromSdkMessage(context, message, activeTurn)
            messageRouter.handleSdkMessage(message, activeTurn)
            if (shouldRefreshStatusFromSdkMessage(message)) {
              await this.refreshQueryStatus(response, context.threadId)
            }
          }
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
            safeConsoleError('[ClaudeCodeBackendAdapter] SDK query failed', {
              requestId: context.requestId,
              config: summarizeConfigForLog(config),
              error: summarizeErrorForLog(error),
            })
            context.emit({
              type: 'error',
              requestId: context.requestId,
              code: isSessionMissing ? 'session_missing' : 'sdk_error',
              message: error instanceof Error ? error.message : String(error),
            })
          }
          return
        } finally {
          activeTurn.query = undefined
          try {
            response?.close()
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
        message: '缺少 Claude 凭据，无法恢复 SDK 会话执行回滚。',
      }
    }

    return withClaudeModel(config, scoped => this.rewindScoped(context, scoped, checkpointId))
  }

  private async rewindScoped(context: AgentBackendRewindContext, config: ClaudeAgentResolvedConfig, checkpointId: string): Promise<ClaudeFileRewindResult> {
    const abortController = new AbortController()
    const timeout = setTimeout(() => abortController.abort(), 30_000)
    const pathToClaudeCodeExecutable = resolveClaudeCodeExecutablePath({ appRoot: this.options.appRoot })
    const sdkEnv = buildSdkEnv(config)
    const agentModeSettings = await this.options.resolveAgentModeSettings(context.cwd).catch(() => undefined)
    const webSearchSettings = await this.getWebSearchSettings()
    const mcpRuntime = mergeMcpRuntimeOptions(
      buildMcpRuntimeOptions(agentModeSettings, READ_ONLY_AUTO_ALLOWED_TOOLS, process.env),
      buildWebSearchRuntimeOptions(webSearchSettings, process.env),
    )

    let response: Query | undefined
    try {
      response = query({
        prompt: '',
        options: {
          abortController,
          cwd: context.cwd,
          enableFileCheckpointing: true,
          allowedTools: mcpRuntime.allowedTools,
          disallowedTools: mcpRuntime.disallowedTools,
          env: sdkEnv,
          extraArgs: { 'replay-user-messages': null },
          mcpServers: mcpRuntime.mcpServers,
          pathToClaudeCodeExecutable,
          permissionMode: 'default',
          resume: context.sessionId,
          settingSources: [],
          toolAliases: mcpRuntime.toolAliases,
          tools: DEFAULT_AGENT_TOOLS,
        },
      })

      for await (const _message of response) {
        return toClaudeFileRewindResult(await response.rewindFiles(checkpointId), context.payload.changeSetId)
      }

      return {
        ok: false,
        changeSetId: context.payload.changeSetId,
        message: 'Claude 会话未返回可用于回滚的连接。',
      }
    } catch (error) {
      return toFailedRewindResult(error, context.payload.changeSetId)
    } finally {
      clearTimeout(timeout)
      response?.close()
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
    const sdkEnv = buildSdkEnv(config)
    const agentModeSettings = await this.options.resolveAgentModeSettings(cwd).catch(() => undefined)
    const webSearchSettings = await this.getWebSearchSettings()
    const mcpRuntime = mergeMcpRuntimeOptions(
      buildMcpRuntimeOptions(agentModeSettings, READ_ONLY_AUTO_ALLOWED_TOOLS, process.env),
      buildWebSearchRuntimeOptions(webSearchSettings, process.env),
    )

    const response = query({
      prompt: holdStatusProbeOpen(abortController.signal),
      options: {
        abortController,
        allowedTools: mcpRuntime.allowedTools,
        cwd,
        disallowedTools: mcpRuntime.disallowedTools,
        env: sdkEnv,
        extraArgs: { 'replay-user-messages': null },
        mcpServers: mcpRuntime.mcpServers,
        pathToClaudeCodeExecutable: resolveClaudeCodeExecutablePath({ appRoot: this.options.appRoot }),
        permissionMode: 'default',
        resume: sessionId,
        settingSources: [],
        skills: 'all',
        toolAliases: mcpRuntime.toolAliases,
        tools: DEFAULT_AGENT_TOOLS,
      },
    })

    try {
      await this.refreshQueryStatus(response, context.threadId, STATUS_PROBE_TIMEOUT_MS)
    } catch (error) {
      safeConsoleWarn('[ClaudeCodeBackendAdapter] status probe failed', {
        threadId: context.threadId,
        error: summarizeErrorForLog(error),
      })
    } finally {
      clearTimeout(timeout)
      abortController.abort()
      response.close()
    }
  }

  private async refreshQueryStatus(response: Query, threadId: string, timeoutMs = STATUS_QUERY_TIMEOUT_MS): Promise<void> {
    const cache = this.getThreadCache(threadId)
    const initialization = await settledWithin(response.initializationResult(), timeoutMs)
    if (initialization.status === 'fulfilled') {
      cache.slashCommands = mergeUnique(cache.slashCommands, ...initialization.value.commands.map((c) => c.name))
      cache.agents = mergeUnique(cache.agents, ...initialization.value.agents.map((a) => a.name))
    }

    const [mcpServers, contextUsage] = await Promise.all([
      settledWithin(response.mcpServerStatus(), timeoutMs),
      settledWithin(response.getContextUsage(), timeoutMs),
    ])
    if (mcpServers.status === 'fulfilled') {
      cache.mcpServers = mcpServers.value
        .filter((server) => !isAgentOsWebSearchServerName(server.name))
        .map((server) => ({
          name: server.name,
          status: server.status,
          error: redactSensitiveStatusText(server.error),
          toolCount: server.tools?.length,
        }))
      const mcpToolNames = mcpServers.value.flatMap((server) => server.tools?.map((tool) => tool.name) ?? [])
      if (mcpToolNames.length > 0) cache.tools = mergeUnique(cache.tools, ...mcpToolNames)
    }
    if (contextUsage.status === 'fulfilled') {
      cache.contextUsage = statusContextUsageFromSdk(contextUsage.value)
      const toolNames = [
        ...(contextUsage.value.systemTools?.map((tool) => tool.name) ?? []),
        ...(contextUsage.value.deferredBuiltinTools?.map((tool) => tool.name) ?? []),
        ...contextUsage.value.mcpTools.map((tool) => tool.name),
      ]
      if (toolNames.length > 0) cache.tools = mergeUnique(cache.tools, ...toolNames)
    }
    cache.updatedAt = Date.now()
  }

  private async handleCanUseTool(
    context: AgentBackendTurnContext,
    activeTurn: ActiveSdkTurn,
    toolName: string,
    input: Record<string, unknown>,
    options: Parameters<CanUseTool>[2],
  ): Promise<PermissionResult> {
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
    hookSpecificOutput?: { hookEventName: 'PreToolUse'; permissionDecision: 'deny'; permissionDecisionReason: string }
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
      context.notifyBeforeTool(input.tool_use_id, input.tool_name, toolInput)
    }
    return { continue: true, suppressOutput: true }
  }

  private async handlePostToolUseHook(
    context: AgentBackendTurnContext,
    activeTurn: ActiveSdkTurn,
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
    activeTurn: ActiveSdkTurn,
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

  private captureCheckpointFromSdkMessage(
    context: AgentBackendTurnContext,
    message: SDKMessage,
    activeTurn: ActiveSdkTurn,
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

function hostFromUrl(value: string): string {
  if (!value.trim()) return ''
  try {
    return new URL(value).host
  } catch {
    return value
  }
}

function shouldRefreshStatusFromSdkMessage(message: SDKMessage): boolean {
  return message.type === 'result' || (message.type === 'system' && message.subtype === 'init')
}

async function* holdStatusProbeOpen(signal: AbortSignal): AsyncGenerator<never, void, unknown> {
  if (signal.aborted) return
  await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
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

function statusContextUsageFromSdk(usage: SDKControlGetContextUsageResponse): ClaudeAgentStatusContextUsage {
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
