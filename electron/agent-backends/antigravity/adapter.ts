/**
 * Antigravity CLI 后端适配器：基于 `agy acp`（ACP JSON-RPC 2.0 over stdio）。
 * Antigravity Backend Adapter driving `agy acp` over bidirectional stdio ACP JSON-RPC 2.0.
 */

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

export const ANTIGRAVITY_CAPABILITIES: AgentBackendCapabilities = {
  streaming: true,
  thinking: true,
  toolCalls: true,
  permissionGating: true,
  askUserQuestion: false,
  fileDiff: true,
  fileRewind: false,
  sessionResume: true,
  contextUsage: false,
  mcpServers: false,
  images: false,
  cancel: true,
}

export class AntigravityBackendAdapter implements AgentBackendAdapter {
  readonly id = 'antigravity' as const
  readonly displayName = 'Antigravity'
  readonly kind = 'cli' as const
  readonly capabilities: AgentBackendCapabilities = { ...ANTIGRAVITY_CAPABILITIES }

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
    const args = ['acp', ...(config.extraArgs ?? [])]
    let didEmitOutput = false
    let accumulatedText = ''
    let activeSessionId = resumeSessionId || ''
    let thinkingOpen = false
    const thinkingId = `thinking-${context.requestId}`

    const client = new StdioJsonRpcClient({
      command: executablePath,
      args,
      cwd: context.cwd,
      onNotification: (method, params) => {
        if (method !== 'session/update') return
        const rec = asRecord(params)
        const update = asRecord(rec.update ?? rec)
        const updateType = readString(update, 'sessionUpdate', 'type')

        if (updateType === 'agent_message_chunk' || updateType === 'message_chunk') {
          const content = asRecord(update.content)
          const text = readString(content, 'text') || readString(update, 'text', 'delta')
          if (text) {
            didEmitOutput = true
            accumulatedText += text
            context.emit({
              type: 'assistant_delta',
              requestId: context.requestId,
              messageId: context.assistantMessageId,
              text,
            })
          }
          return
        }

        if (updateType === 'agent_thought_chunk' || updateType === 'thought_chunk') {
          const content = asRecord(update.content)
          const text = readString(content, 'text') || readString(update, 'text', 'delta')
          if (text) {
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
              text,
            })
          }
          return
        }

        if (updateType === 'tool_call') {
          const toolUseId = readString(update, 'toolCallId', 'id') || `tool-${Date.now()}`
          const name = readString(update, 'title', 'name', 'kind') || 'Tool'
          const rawInput = asRecord(update.rawInput ?? update.input)
          context.notifyBeforeTool(toolUseId, name, rawInput)
          context.emit({
            type: 'tool_start',
            requestId: context.requestId,
            toolUseId,
            name,
            inputPreview: JSON.stringify(rawInput).slice(0, 160),
          })
          return
        }

        if (updateType === 'tool_call_update') {
          const toolUseId = readString(update, 'toolCallId', 'id')
          if (!toolUseId) return
          const status = readString(update, 'status')
          const name = readString(update, 'title', 'name') || 'Tool'
          const diffText = readString(update, 'diff', 'unifiedDiff')
          if (diffText) {
            const files = parseUnifiedDiffToFileDiffs(diffText, context.cwd)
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
          }
          if (status === 'completed' || status === 'failed' || status === 'cancelled' || status === 'denied') {
            const mappedStatus: 'done' | 'error' | 'denied' =
              status === 'completed' ? 'done' : status === 'denied' || status === 'cancelled' ? 'denied' : 'error'
            context.notifyAfterTool(toolUseId, name, asRecord(update.rawInput), mappedStatus === 'done', Boolean(diffText))
            context.emit({
              type: 'tool_done',
              requestId: context.requestId,
              toolUseId,
              status: mappedStatus,
              detail: readString(update, 'detail', 'error') || undefined,
            })
          } else {
            context.emit({
              type: 'tool_update',
              requestId: context.requestId,
              toolUseId,
              detail: readString(update, 'title', 'detail') || undefined,
            })
          }
        }
      },
      onServerRequest: async (method, params) => {
        if (method !== 'session/request_permission') throw new Error('Unsupported ACP method')
        didEmitOutput = true
        const rec = asRecord(params)
        const toolCall = asRecord(rec.toolCall)
        const toolUseId = readString(toolCall, 'toolCallId', 'id') || `acp-perm-${Date.now()}`
        const toolName = readString(toolCall, 'kind', 'name', 'title') || 'tool'
        const displayName = readString(toolCall, 'title', 'name') || 'Antigravity 工具执行'
        const rawInput = asRecord(toolCall.rawInput ?? toolCall.input ?? rec)

        const options = Array.isArray(rec.options) ? rec.options.map(asRecord) : []
        const once = (kind: string) => options.find(option => option.kind === kind && typeof option.optionId === 'string' && option.optionId)
        const allow = once('allow_once')
        const reject = once('reject_once')
        const note = !allow || !reject ? '缺少对应的一次性选项时将取消此次请求。' : ''
        if (!allow && !reject) {
          context.emit({ type: 'agent_activity', requestId: context.requestId, activityId: toolUseId,
            title: '此工具没有一次性授权选项，已取消请求。', status: 'error' })
          return { outcome: { outcome: 'cancelled' } }
        }
        const decision = await evaluateCliApprovalRequest(context, {
          toolUseId, toolName, title: displayName, displayName,
          description: [readString(rec, 'description', 'reason') || displayName, note].filter(Boolean).join(' '),
          input: rawInput,
        })
        const selected = decision.behavior === 'allow' ? allow : reject
        if (context.abortSignal.aborted || !selected) return { outcome: { outcome: 'cancelled' } }
        return { outcome: { outcome: 'selected', optionId: selected.optionId } }
      },
    })

    const onAbort = () => {
      if (activeSessionId) {
        void client.notify('session/cancel', { sessionId: activeSessionId }).catch(() => undefined)
      }
      void client.close()
    }

    if (context.abortSignal.aborted) {
      await client.close()
      return { retryWithoutSession: false }
    }
    context.abortSignal.addEventListener('abort', onAbort, { once: true })

    try {
      await initializeCli(client, this.id, context.cwd, { signal: context.abortSignal })

      if (resumeSessionId) {
        const loaded = asRecord(
          await client.request(
            'session/load',
            {
              sessionId: resumeSessionId,
              cwd: context.cwd,
              mcpServers: [],
            },
            { signal: context.abortSignal },
          ),
        )
        activeSessionId = readString(loaded, 'sessionId') || resumeSessionId
      } else {
        const created = asRecord(
          await client.request(
            'session/new',
            {
              cwd: context.cwd,
              mcpServers: [],
              ...(model ? { model } : {}),
              mode: policy.agyMode,
            },
            { signal: context.abortSignal },
          ),
        )
        activeSessionId = readString(created, 'sessionId') || `agy-${context.requestId}`
      }

      context.emit({
        type: 'session_start',
        requestId: context.requestId,
        sessionId: activeSessionId,
        backendId: this.id,
        model: model || 'antigravity',
        cwd: context.cwd,
        tools: [],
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

      const promptResp = asRecord(
        await client.request(
          'session/prompt',
          {
            sessionId: activeSessionId,
            prompt: [{ type: 'text', text: finalPrompt }],
            ...(model ? { model } : {}),
          },
          { signal: context.abortSignal, timeoutMs: 0 },
        ),
      )

      if (thinkingOpen) {
        thinkingOpen = false
        context.emit({ type: 'thinking_done', requestId: context.requestId, thinkingId })
      }

      if (promptResp.stopReason === 'cancelled') throw new Error('Antigravity 已中断本轮，请检查后重试。')
      if (!context.abortSignal.aborted) {
        const fallbackText = readString(promptResp, 'text', 'output')
        if (fallbackText && !accumulatedText) {
          accumulatedText = fallbackText
          context.emit({
            type: 'assistant_delta',
            requestId: context.requestId,
            messageId: context.assistantMessageId,
            text: fallbackText,
          })
        }
        context.emit({
          type: 'result',
          requestId: context.requestId,
          sessionId: activeSessionId,
          result: accumulatedText,
        })
      }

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
