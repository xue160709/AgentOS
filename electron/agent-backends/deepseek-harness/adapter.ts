/**
 * DeepSeek Harness CLI 后端适配器：基于 `dsh --profile sdk`（双向 JSON-RPC 2.0 over stdio）。
 * DeepSeek Harness Backend Adapter driving `dsh --profile sdk` over bidirectional stdio JSON-RPC 2.0.
 */

import { randomUUID } from 'node:crypto'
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
  resolveConfiguredCliBinary,
} from '../cli-shared'
import { initializeCli } from '../cli-handshake'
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
      profile: config.profile,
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
    const sessionId = resumeSessionId || randomUUID()
    const signal = context.abortSignal
    const requestId = context.requestId
    let output = ''
    let admitted = false
    let accepting = false
    let ended = false
    let failure = ''
    let initialized = false
    const calls = new Map<string, { name: string; input: Record<string, unknown> }>()
    const client = new StdioJsonRpcClient({
      command: executablePath, args, cwd: context.cwd,
      onNotification: (method, params) => {
        const rec = asRecord(params)
        if (!accepting || signal.aborted || method !== 'session.event' || rec.sessionId !== sessionId) return
        const event = asRecord(rec.event)
        const data = asRecord(event.data)
        const message = asRecord(data.message)
        if (event.type === 'assistant/message') {
          // SDK 已将增量合并为持久消息。不能再遍历 stream 重发一遍。
          for (const block of Array.isArray(message.content) ? message.content.map(asRecord) : []) {
            const text = readString(block, 'text')
            if (!text) continue
            if (block.type === 'text') {
              output += text
              context.emit({ type: 'assistant_delta', requestId, messageId: context.assistantMessageId, text })
            } else if (block.type === 'reasoning') {
              const thinkingId = `thinking-${requestId}-${event.seq}`
              context.emit({ type: 'thinking_start', requestId, thinkingId, title: '思考中' })
              context.emit({ type: 'thinking_delta', requestId, thinkingId, text })
              context.emit({ type: 'thinking_done', requestId, thinkingId })
            }
          }
        } else if (event.type === 'tool/call') {
          const toolUseId = readString(data, 'callId')
          const name = readString(data, 'name')
          const args = readString(data, 'arguments')
          let input = {}
          try { input = asRecord(JSON.parse(args)) } catch { /* 不使用残缺参数进行授权 */ }
          calls.set(toolUseId, { name, input })
          context.notifyBeforeTool(toolUseId, name, input)
          context.emit({ type: 'tool_start', requestId, toolUseId, name, inputPreview: args.slice(0, 160) })
        } else if (event.type === 'tool/result') {
          const toolUseId = readString(message, 'toolCallId')
          const call = calls.get(toolUseId)
          if (call) context.notifyAfterTool(toolUseId, call.name, call.input, !message.isError)
          context.emit({ type: 'tool_done', requestId, toolUseId, status: message.isError ? 'error' : 'done' })
        } else if (event.type === 'turn/end') {
          ended = true
          const reason = asRecord(data.reason)
          if (reason.kind !== 'completed') failure = readString(asRecord(reason.error), 'message') || `dsh 本轮未完成（${reason.kind}），请检查后重试。`
        }
      },
      onServerRequest: async (method, params, id) => {
        if (method !== 'approval/request') throw new Error('Unsupported dsh request')
        if (!accepting || signal.aborted) return { outcome: 'cancelled' }
        const rec = asRecord(params)
        const toolUseId = readString(rec, 'callId') || String(id)
        const toolName = readString(rec, 'toolName')
        if (!toolName) return { outcome: 'rejected' }
        const title = `DeepSeek Harness · ${toolName}`
        const decision = await evaluateCliApprovalRequest(context, {
          toolUseId, toolName, title, displayName: title, description: readString(rec, 'reason') || title,
          input: calls.get(toolUseId)?.input ?? rec,
        })
        return { outcome: signal.aborted ? 'cancelled' : decision.behavior === 'allow' ? 'allowed-once' : 'rejected' }
      },
    })
    try {
      await initializeCli(client, this.id, context.cwd, { signal, model, provider: config.provider })
      initialized = true
      if (resumeSessionId) await client.request('session/resume', { sessionId }, { signal })
      const text = buildCliTurnPrompt(cliMessage(context, resumeSessionId), context.appendSystemPrompt, !resumeSessionId, context.runtimeRoot)
      const contentBlocks = [
        ...(text ? [{ type: 'text', text }] : []),
        ...(context.attachments ?? []).filter(file => file.kind === 'image').map(file => ({
          type: 'image', data: file.base64, mimeType: file.mimeType, name: file.name,
        })),
      ]
      accepting = true
      const receipt = await client.request<{messageId: string}>('session/prompt', { sessionId, contentBlocks }, { signal })
      if (!receipt?.messageId) throw new Error('dsh 没有返回入队凭据，请检查 SDK 版本。')
      admitted = true
      context.emit({
        type: 'session_start', requestId, sessionId, backendId: this.id, model, cwd: context.cwd,
        tools: [], skills: [], slashCommands: [], agents: [], mcpServers: [], plugins: [],
        permissionMode: context.effectivePermissionMode,
      })
      await client.request('session/wait', { sessionId }, { signal, timeoutMs: 0 })
      if (!ended || failure) throw new Error(failure || 'dsh 缺少本轮完成事件，请检查 SDK 版本。')
      if (!signal.aborted) context.emit({ type: 'result', requestId, sessionId, result: output })
    } catch (error) {
      if (signal.aborted) return { retryWithoutSession: false }
      if (resumeSessionId && initialized && !accepting && !admitted && !output && isCliSessionMissingError(error)) {
        return { retryWithoutSession: true }
      }
      const detail = error instanceof Error ? error.message : String(error)
      context.emit({ type: 'error', requestId, code: initialized ? 'cli_error' : 'cli_start_failed',
        message: initialized ? detail : `dsh 启动失败，请在后端设置检查路径、Profile、Provider 和模型。中止原因为 ${detail}` })
    } finally {
      accepting = false
      // 正常结束等待持久化，停止时先清理双向审批，再关闭传输。
      if (initialized && !signal.aborted) await client.request('shutdown', undefined, { timeoutMs: 3000 }).catch(() => undefined)
      await client.close()
    }
    return { retryWithoutSession: false }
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
