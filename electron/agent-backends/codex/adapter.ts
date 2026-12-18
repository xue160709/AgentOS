/**
 * Codex CLI 后端适配器：基于 `codex app-server`（双向 JSON-RPC 2.0 over stdio）。
 * Codex Backend Adapter driving `codex app-server` over bidirectional stdio JSON-RPC 2.0.
 */

import * as path from 'node:path'
import type {
  AgentBackendAvailability,
  AgentBackendCapabilities,
  CliAgentBackendConfig,
} from '../../../src/claude-chat-types'
import { testCliBackendAvailability } from '../../agent-backend-settings'
import {
  buildCliStatusPatch,
  buildCliTurnPrompt,
  cliMessage,
  evaluateCliApprovalRequest,
  isCliSessionMissingError,
  parseUnifiedDiffToFileDiffs,
  resolveConfiguredCliBinary,
} from '../cli-shared'
import { initializeCli } from '../cli-handshake'
import { StdioJsonRpcClient } from '../stdio-jsonrpc'
import {
  resolveCliPermissionPolicy,
  type AgentBackendAdapter,
  type AgentBackendStatusContext,
  type AgentBackendStatusPatch,
  type AgentBackendTurnContext,
} from '../types'

export const CODEX_CAPABILITIES: AgentBackendCapabilities = {
  streaming: true,
  thinking: true,
  toolCalls: true,
  permissionGating: true,
  askUserQuestion: true,
  fileDiff: true,
  fileRewind: false,
  sessionResume: true,
  contextUsage: false,
  mcpServers: false,
  images: false,
  cancel: true,
}

export class CodexBackendAdapter implements AgentBackendAdapter {
  readonly id = 'codex' as const
  readonly displayName = 'Codex'
  readonly kind = 'cli' as const
  readonly capabilities: AgentBackendCapabilities = { ...CODEX_CAPABILITIES }

  private cachedAvailability?: AgentBackendAvailability
  private probeGeneration = 0

  constructor(private readonly getConfig: () => CliAgentBackendConfig) {}

  isEnabled(): boolean {
    return this.getConfig().enabled === true
  }

  invalidateAvailabilityCache(): void {
    this.probeGeneration++
    this.cachedAvailability = undefined
  }

  async checkAvailability(): Promise<AgentBackendAvailability> {
    const config = this.getConfig()
    const generation = ++this.probeGeneration
    const result = await testCliBackendAvailability({
      backendId: this.id,
      executablePath: config.executablePath, provider: config.provider, model: config.defaultModel,
    })
    if (generation === this.probeGeneration) this.cachedAvailability = result
    return result
  }

  async getStatus(context: AgentBackendStatusContext): Promise<AgentBackendStatusPatch> {
    const config = this.getConfig()
    const generation = ++this.probeGeneration
    const { patch, availability } = await buildCliStatusPatch(this.id, config, context, this.cachedAvailability)
    if (generation === this.probeGeneration) this.cachedAvailability = availability
    return patch
  }

  async runTurn(context: AgentBackendTurnContext): Promise<void> {
    const config = this.getConfig()
    const binary = resolveConfiguredCliBinary(this.id, config)
    if (!binary.ok) {
      context.emit({
        type: 'error',
        requestId: context.requestId,
        code: 'cli_missing',
        message: binary.reason,
      })
      return
    }

    const model = context.modelPick?.anthropicModel?.trim() || config.defaultModel || config.models[0] || ''
    const policy = resolveCliPermissionPolicy(context.effectivePermissionMode, {
      isRuntimeThread: Boolean(context.runtimeRoot),
    })

    let resumeSessionId = context.sessionId?.trim() || undefined
    let retriedWithoutResume = false

    while (true) {
      const outcome = await this.executeSingleTurn(context, binary.executablePath, config, model, policy, resumeSessionId)
      if (outcome.retryWithoutSession && resumeSessionId && !retriedWithoutResume) {
        resumeSessionId = undefined
        retriedWithoutResume = true
        continue
      }
      return
    }
  }

  private async executeSingleTurn(
    context: AgentBackendTurnContext,
    executablePath: string,
    config: CliAgentBackendConfig,
    model: string,
    policy: ReturnType<typeof resolveCliPermissionPolicy>,
    resumeSessionId?: string,
  ): Promise<{ retryWithoutSession: boolean }> {
    const args = ['app-server', ...(config.extraArgs ?? [])]
    let didEmitOutput = false
    let didEmitTerminal = false
    let activeThreadId = resumeSessionId || ''
    let activeTurnId = ''
    let accumulatedText = ''
    let thinkingOpen = false
    const thinkingId = `thinking-${context.requestId}`

    let resolveTurnDone!: () => void
    let rejectTurnDone!: (error: Error) => void
    const turnDone = new Promise<void>((resolve, reject) => {
      resolveTurnDone = resolve
      rejectTurnDone = reject
    })

    // initialize 和 resume 期间进程就可能退出，立即接住 rejection，随后仍由 await 处理。
    void turnDone.catch(() => undefined)
    const client = new StdioJsonRpcClient({
      command: executablePath,
      args,
      cwd: context.cwd,
      onNotification: (method, params) => {
        if (didEmitTerminal || context.abortSignal.aborted) return
        const rec = asRecord(params)
        if (method === 'item/agentMessage/delta' || method === 'agentMessage/delta') {
          const delta = readString(rec, 'delta', 'text')
          if (delta) {
            didEmitOutput = true
            accumulatedText += delta
            context.emit({
              type: 'assistant_delta',
              requestId: context.requestId,
              messageId: context.assistantMessageId,
              text: delta,
            })
          }
          return
        }

        if (
          method === 'item/reasoning/summaryTextDelta' ||
          method === 'item/reasoning/textDelta' ||
          method === 'reasoning/delta'
        ) {
          const delta = readString(rec, 'delta', 'text')
          if (delta) {
            didEmitOutput = true
            if (!thinkingOpen) {
              thinkingOpen = true
              context.emit({
                type: 'thinking_start',
                requestId: context.requestId,
                thinkingId,
                title: '思考中',
              })
            }
            context.emit({
              type: 'thinking_delta',
              requestId: context.requestId,
              thinkingId,
              text: delta,
            })
          }
          return
        }

        if (method === 'item/started') {
          const item = asRecord(rec.item)
          const itemType = readString(item, 'type')
          const itemId = readString(item, 'id') || `tool-${Date.now()}`
          if (itemType === 'commandExecution' || itemType === 'fileChange' || itemType === 'mcpToolCall') {
            const name =
              itemType === 'commandExecution'
                ? 'Bash'
                : itemType === 'fileChange'
                  ? 'Edit'
                  : readString(item, 'tool', 'name') || 'Tool'
            const preview = readString(item, 'command', 'path', 'summary') || JSON.stringify(item).slice(0, 160)
            didEmitOutput = true
            context.notifyBeforeTool(itemId, name, item)
            context.emit({
              type: 'tool_start',
              requestId: context.requestId,
              toolUseId: itemId,
              name,
              inputPreview: preview,
            })
          }
          return
        }

        if (method === 'item/completed') {
          const item = asRecord(rec.item)
          const itemType = readString(item, 'type')
          const itemId = readString(item, 'id') || ''
          if (itemType === 'commandExecution' || itemType === 'fileChange' || itemType === 'mcpToolCall') {
            const statusRaw = readString(item, 'status')
            const status: 'done' | 'error' | 'denied' =
              statusRaw === 'declined' ? 'denied' : statusRaw === 'failed' || statusRaw === 'error' ? 'error' : 'done'
            const name = itemType === 'commandExecution' ? 'Bash' : itemType === 'fileChange' ? 'Edit' : 'Tool'
            context.notifyAfterTool(itemId, name, item, status === 'done', itemType === 'fileChange')
            context.emit({
              type: 'tool_done',
              requestId: context.requestId,
              toolUseId: itemId,
              status,
              detail: readString(item, 'aggregatedOutput', 'output', 'error') || undefined,
            })
          } else if (itemType === 'agentMessage') {
            const finalText = readString(item, 'text')
            if (finalText && !accumulatedText) {
              didEmitOutput = true
              accumulatedText = finalText
              context.emit({
                type: 'assistant_delta',
                requestId: context.requestId,
                messageId: context.assistantMessageId,
                text: finalText,
              })
            }
          }
          return
        }

        if (method === 'turn/diff/updated') {
          const diffText = readString(rec, 'diff', 'unifiedDiff')
          const files = diffText ? parseUnifiedDiffToFileDiffs(diffText, context.cwd) : []
          if (files.length > 0) {
            context.emit({
              type: 'file_diff',
              requestId: context.requestId,
              changeSetId: `file-diff-${context.requestId}`,
              backendId: this.id,
              rewindable: false,
              files,
            })
          }
          return
        }

        if (method === 'turn/completed') {
          if (thinkingOpen) {
            thinkingOpen = false
            context.emit({ type: 'thinking_done', requestId: context.requestId, thinkingId })
          }
          const turn = asRecord(rec.turn)
          const status = readString(turn, 'status') || readString(rec, 'status')
          if (status !== 'completed') {
            const errMsg = readString(asRecord(turn.error), 'message') || readString(rec, 'message') || (status === 'interrupted' ? 'Codex 已中断本轮，请检查已有输出后重试。' : 'Codex turn failed')
            didEmitTerminal = true
            rejectTurnDone(new Error(errMsg))
            return
          }
          didEmitTerminal = true
          context.emit({
            type: 'result',
            requestId: context.requestId,
            sessionId: activeThreadId,
            result: accumulatedText,
          })
          resolveTurnDone()
          return
        }

        if (method === 'error' && !rec.willRetry) {
          const errMsg = readString(rec, 'message') || readString(asRecord(rec.error), 'message') || 'Codex error'
          didEmitTerminal = true
          rejectTurnDone(new Error(errMsg))
        }
      },
      onServerRequest: async (method, params) => {
        const rec = asRecord(params)
        const itemId = readString(rec, 'itemId', 'callId', 'id') || `approval-${Date.now()}`
        didEmitOutput = true
        if (method === 'item/tool/requestUserInput') {
          const source = Array.isArray(rec.questions) ? rec.questions.map(asRecord) : []
          if (!source.length || source.some(q => !readString(q, 'id') || !readString(q, 'question') || q.isSecret)) {
            const error = new Error('Codex 问题格式不支持，请勿输入密钥。')
            didEmitTerminal = true
            rejectTurnDone(error)
            throw error
          }
          const questions = source.map((q, index) => ({
            header: readString(q, 'header'),
            question: source.length > 1 ? `${index + 1}. ${readString(q, 'question')}` : readString(q, 'question'),
            multiSelect: false,
            options: Array.isArray(q.options) ? q.options.map(asRecord).map(o => ({
              label: readString(o, 'label'), description: readString(o, 'description'),
            })) : [],
          }))
          const decision = await context.requestUserQuestion({ toolUseId: itemId, questions, input: { questions } })
          if (decision.behavior !== 'allow' || context.abortSignal.aborted) return { answers: {} }
          const answers = asRecord(decision.updatedInput?.answers)
          return { answers: Object.fromEntries(questions.map((q, i) => {
            const value = answers[q.question]
            return [source[i].id, { answers: typeof value === 'string' ? [value] : [] }]
          })) }
        }
        if (method === 'item/permissions/requestApproval') {
          const permissions = asRecord(rec.permissions)
          // 请求额外能力不能走普通命令自动许可，也不能扩大 Runtime 文件边界。
          if (context.effectivePermissionMode === 'plan' || (context.runtimeRoot && permissions.fileSystem)
            || !Object.keys(permissions).length || Object.keys(permissions).some(key => !['fileSystem', 'network'].includes(key))) {
            return { permissions: {}, scope: 'turn' }
          }
          const decision = await context.requestPermission({
            toolUseId: itemId, toolName: 'permissions', title: 'Codex 请求本轮权限',
            displayName: 'Codex', description: readString(rec, 'reason'), input: rec,
            inputPreview: JSON.stringify(permissions, null, 2),
          })
          return { permissions: decision.behavior === 'allow' && !context.abortSignal.aborted ? permissions : {}, scope: 'turn' }
        }
        const isFileChange = method === 'item/fileChange/requestApproval'
        if (!isFileChange && method !== 'item/commandExecution/requestApproval') {
          const error = new Error(`不支持的 Codex 请求：${method}，未授权。`)
          didEmitTerminal = true
          rejectTurnDone(error)
          throw error
        }
        const toolName = isFileChange ? 'file_change' : 'command_execution'
        const displayName = isFileChange ? 'Codex 文件修改' : 'Codex 命令执行'
        const description = readString(rec, 'reason', 'command', 'cwd') || method

        const decision = await evaluateCliApprovalRequest(context, {
          toolUseId: itemId,
          toolName,
          title: displayName,
          displayName,
          description,
          input: rec,
        })

        return {
          decision: decision.behavior === 'allow' && !context.abortSignal.aborted ? 'accept' : 'decline',
        }
      },
      onExit: ({ code, signal, stderr }) => {
        if (!didEmitTerminal && !context.abortSignal.aborted) {
          rejectTurnDone(
            new Error(
              `Codex 进程异常退出（code=${code ?? 'null'}, signal=${signal ?? 'null'}）${stderr ? `: ${stderr}` : ''}`,
            ),
          )
        }
      },
    })

    const onAbort = () => {
      if (activeThreadId && activeTurnId) {
        void client.request('turn/interrupt', { threadId: activeThreadId, turnId: activeTurnId }, { timeoutMs: 2_000 }).catch(() => undefined)
      }
      void client.close()
      resolveTurnDone()
    }

    if (context.abortSignal.aborted) {
      await client.close()
      return { retryWithoutSession: false }
    }
    context.abortSignal.addEventListener('abort', onAbort, { once: true })

    try {
      await initializeCli(client, this.id, context.cwd, { signal: context.abortSignal })

      if (resumeSessionId) {
        const resumed = asRecord(
          await client.request(
            'thread/resume',
            {
              threadId: resumeSessionId,
              cwd: context.cwd,
              ...(model ? { model } : {}),
              approvalPolicy: policy.codexApprovalPolicy,
              sandbox: policy.codexSandboxMode,
            },
            { signal: context.abortSignal },
          ),
        )
        activeThreadId = readString(asRecord(resumed.thread), 'id') || readString(resumed, 'threadId') || resumeSessionId
      } else {
        const started = asRecord(
          await client.request(
            'thread/start',
            {
              cwd: context.cwd,
              ...(model ? { model } : {}),
              approvalPolicy: policy.codexApprovalPolicy,
              sandbox: policy.codexSandboxMode,
            },
            { signal: context.abortSignal },
          ),
        )
        activeThreadId = readString(asRecord(started.thread), 'id') || readString(started, 'threadId') || `codex-${context.requestId}`
      }

      context.emit({
        type: 'session_start',
        requestId: context.requestId,
        sessionId: activeThreadId,
        backendId: this.id,
        model: model || 'codex',
        cwd: context.cwd,
        tools: ['command_execution', 'file_change'],
        skills: [],
        slashCommands: [],
        agents: [],
        mcpServers: [],
        permissionMode: context.effectivePermissionMode,
        plugins: [],
      })

      const finalPrompt = buildCliTurnPrompt(
        cliMessage(context, resumeSessionId),
        context.appendSystemPrompt,
        !resumeSessionId,
        context.runtimeRoot,
      )

      const turnResp = asRecord(
        await client.request(
          'turn/start',
          {
            threadId: activeThreadId,
            input: [{ type: 'text', text: finalPrompt }],
            ...(model ? { model } : {}),
            cwd: context.cwd,
            approvalPolicy: policy.codexApprovalPolicy,
            sandboxPolicy: context.runtimeRoot
              ? { type: 'workspaceWrite', writableRoots: [path.resolve(context.runtimeRoot)] }
              : undefined,
          },
          { signal: context.abortSignal },
        ),
      )
      activeTurnId = readString(asRecord(turnResp.turn), 'id') || readString(turnResp, 'turnId') || ''

      await turnDone
      return { retryWithoutSession: false }
    } catch (error) {
      if (context.abortSignal.aborted) {
        return { retryWithoutSession: false }
      }
      if (resumeSessionId && !didEmitOutput && isCliSessionMissingError(error)) {
        return { retryWithoutSession: true }
      }
      if (thinkingOpen) {
        context.emit({ type: 'thinking_done', requestId: context.requestId, thinkingId })
      }
      context.emit({
        type: 'error',
        requestId: context.requestId,
        code: isCliSessionMissingError(error) ? 'session_missing' : 'cli_error',
        message: error instanceof Error ? error.message : String(error),
      })
      return { retryWithoutSession: false }
    } finally {
      context.abortSignal.removeEventListener('abort', onAbort)
      await client.close()
    }
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function readString(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = record[key]
    if (typeof val === 'string' && val.length > 0) return val
  }
  return ''
}
