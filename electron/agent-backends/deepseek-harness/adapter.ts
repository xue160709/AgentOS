/**
 * DeepSeek Harness CLI 后端适配器：基于 `dsh --profile sdk`（双向 JSON-RPC 2.0 over stdio）。
 * DeepSeek Harness Backend Adapter driving `dsh --profile sdk` over bidirectional stdio JSON-RPC 2.0.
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
  evaluateCliApprovalRequest,
  isCliSessionMissingError,
  parseUnifiedDiffToFileDiffs,
  resolveConfiguredCliBinary,
} from '../cli-shared'
import { StdioJsonRpcClient } from '../stdio-jsonrpc'
import {
  type AgentBackendAdapter,
  type AgentBackendStatusContext,
  type AgentBackendStatusPatch,
  type AgentBackendTurnContext,
} from '../types'

export const DEEPSEEK_HARNESS_CAPABILITIES: AgentBackendCapabilities = {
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
  images: true,
  cancel: true,
}

export class DeepSeekHarnessBackendAdapter implements AgentBackendAdapter {
  readonly id = 'deepseek-harness' as const
  readonly displayName = 'DeepSeek Harness'
  readonly kind = 'cli' as const
  readonly capabilities: AgentBackendCapabilities = { ...DEEPSEEK_HARNESS_CAPABILITIES }

  private cachedAvailability?: AgentBackendAvailability

  constructor(private readonly getConfig: () => CliAgentBackendConfig) {}

  isEnabled(): boolean {
    return this.getConfig().enabled === true
  }

  invalidateAvailabilityCache(): void {
    this.cachedAvailability = undefined
  }

  async checkAvailability(): Promise<AgentBackendAvailability> {
    const config = this.getConfig()
    const result = await testCliBackendAvailability({
      backendId: this.id,
      executablePath: config.executablePath,
      profile: config.profile,
    })
    this.cachedAvailability = result
    return result
  }

  async getStatus(context: AgentBackendStatusContext): Promise<AgentBackendStatusPatch> {
    const config = this.getConfig()
    const { patch, availability } = await buildCliStatusPatch(this.id, config, context, this.cachedAvailability)
    this.cachedAvailability = availability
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
    let resumeSessionId = context.sessionId?.trim() || undefined
    let retriedWithoutResume = false

    while (true) {
      const outcome = await this.executeSingleTurn(context, binary.executablePath, config, model, resumeSessionId)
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
    resumeSessionId?: string,
  ): Promise<{ retryWithoutSession: boolean }> {
    const profile = config.profile?.trim() || 'sdk'
    const args = ['--profile', profile, ...(config.extraArgs ?? [])]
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
        const rec = asRecord(params)
        if (method === 'session/delta' || method === 'assistant/delta' || method === 'message/delta') {
          const text = readString(rec, 'delta', 'text')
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

        if (method === 'thinking/delta' || method === 'reasoning/delta') {
          const text = readString(rec, 'delta', 'text')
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

        if (method === 'tool/start' || method === 'tool_call/start') {
          const toolUseId = readString(rec, 'toolUseId', 'id') || `dsh-tool-${Date.now()}`
          const name = readString(rec, 'name', 'toolName') || 'Tool'
          const input = asRecord(rec.input)
          context.notifyBeforeTool(toolUseId, name, input)
          context.emit({
            type: 'tool_start',
            requestId: context.requestId,
            toolUseId,
            name,
            inputPreview: readString(rec, 'inputPreview') || JSON.stringify(input).slice(0, 160),
          })
          return
        }

        if (method === 'tool/done' || method === 'tool_call/done') {
          const toolUseId = readString(rec, 'toolUseId', 'id')
          if (!toolUseId) return
          const name = readString(rec, 'name', 'toolName') || 'Tool'
          const statusRaw = readString(rec, 'status')
          const status: 'done' | 'error' | 'denied' =
            statusRaw === 'denied' || statusRaw === 'rejected'
              ? 'denied'
              : statusRaw === 'error' || statusRaw === 'failed'
                ? 'error'
                : 'done'
          context.notifyAfterTool(toolUseId, name, asRecord(rec.input), status === 'done', false)
          context.emit({
            type: 'tool_done',
            requestId: context.requestId,
            toolUseId,
            status,
            detail: readString(rec, 'detail', 'output', 'error') || undefined,
          })
          return
        }

        if (method === 'file/diff') {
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
        }
      },
      onServerRequest: async (method, params) => {
        if (!method.includes('approval') && !method.includes('permission')) return {}
        const rec = asRecord(params)
        const toolUseId = readString(rec, 'toolUseId', 'callId', 'id') || `dsh-perm-${Date.now()}`
        const toolName = readString(rec, 'toolName', 'name', 'tool') || 'tool'
        const displayName = readString(rec, 'displayName', 'title') || `DeepSeek Harness · ${toolName}`
        const input = asRecord(rec.input ?? rec.args ?? rec)

        const decision = await evaluateCliApprovalRequest(context, {
          toolUseId,
          toolName,
          title: displayName,
          displayName,
          description: readString(rec, 'description', 'reason') || displayName,
          input,
        })

        if (decision.behavior === 'allow') {
          return { decision: 'allowed-once' }
        }
        return {
          decision: context.abortSignal.aborted ? 'cancelled' : 'rejected',
          reason: decision.message,
        }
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
      await client.request(
        'initialize',
        {
          clientInfo: { name: 'agentos', version: '0.1.0' },
          capabilities: { approvalRequests: true },
        },
        { signal: context.abortSignal },
      )

      if (resumeSessionId) {
        const resumed = asRecord(
          await client.request(
            'session/open',
            {
              sessionId: resumeSessionId,
              cwd: context.cwd,
              ...(model ? { model } : {}),
            },
            { signal: context.abortSignal },
          ),
        )
        activeSessionId = readString(resumed, 'sessionId') || resumeSessionId
      } else {
        const created = asRecord(
          await client.request(
            'session/open',
            {
              cwd: context.cwd,
              ...(model ? { model } : {}),
              systemPrompt: context.appendSystemPrompt,
            },
            { signal: context.abortSignal },
          ),
        )
        activeSessionId = readString(created, 'sessionId') || `dsh-${context.requestId}`
      }

      context.emit({
        type: 'session_start',
        requestId: context.requestId,
        sessionId: activeSessionId,
        backendId: this.id,
        model: model || 'deepseek-harness',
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
        context.prompt,
        context.appendSystemPrompt,
        !resumeSessionId,
        context.runtimeRoot,
      )

      const contentBlocks: Array<Record<string, unknown>> = [{ type: 'text', text: finalPrompt }]
      for (const attachment of context.attachments ?? []) {
        if (attachment.kind === 'image' && attachment.base64) {
          contentBlocks.push({
            type: 'image',
            mimeType: attachment.mimeType || 'image/png',
            data: attachment.base64,
          })
        }
      }

      const resp = asRecord(
        await client.request(
          'session/prompt',
          {
            sessionId: activeSessionId,
            content: contentBlocks,
            ...(model ? { model } : {}),
          },
          { signal: context.abortSignal, timeoutMs: 0 },
        ),
      )

      if (thinkingOpen) {
        thinkingOpen = false
        context.emit({ type: 'thinking_done', requestId: context.requestId, thinkingId })
      }

      if (!context.abortSignal.aborted) {
        const fallbackText = readString(resp, 'text', 'result', 'output')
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
