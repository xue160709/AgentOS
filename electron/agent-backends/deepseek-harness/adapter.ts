import { textOnlyPatch } from './text-only'
import { personalCliStatus, withCliModel, type CliModelLaunch, type ResolveCliModel } from '../model-transport'
/**
 * DeepSeek Harness CLI 后端适配器：基于 `dsh --profile sdk`（双向 JSON-RPC 2.0 over stdio）。
 * DeepSeek Harness Backend Adapter driving `dsh --profile sdk` over bidirectional stdio JSON-RPC 2.0.
 */

import { DeepSeekTimeline } from './timeline'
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
  resumeCliSession,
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

  constructor(private readonly getConfig: () => CliAgentBackendConfig, private readonly resolveModel?: ResolveCliModel) {}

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
    const personal = personalCliStatus(this.id, config, context, this.resolveModel)
    if (personal) return personal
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
    return withCliModel(this.id, context.modelPick, this.resolveModel, async launch => {
      let resumeSessionId = context.sessionId?.trim() || undefined
      let retriedWithoutResume = false

      while (true) {
        const outcome = await this.executeSingleTurn(context, binary.executablePath, config, model, launch, resumeSessionId)
        if (outcome.retryWithoutSession && resumeSessionId && !retriedWithoutResume) {
          resumeSessionId = undefined
          retriedWithoutResume = true
          continue
        }
        return
      }
    })
  }

  private async executeSingleTurn(
    context: AgentBackendTurnContext,
    executablePath: string,
    config: CliAgentBackendConfig,
    model: string,
    launch?: CliModelLaunch,
    resumeSessionId?: string,
  ): Promise<{ retryWithoutSession: boolean }> {
    const profile = config.profile?.trim() || 'sdk'
    const guard = context.textOnly ? textOnlyPatch(context.cwd) : undefined
    const args = guard ? [...(launch?.args ?? ['--profile', 'sdk']), ...guard.args]
      : launch?.args ?? ['--profile', profile, ...(config.extraArgs ?? [])]
    const sessionId = resumeSessionId || randomUUID()
    const signal = context.abortSignal
    const requestId = context.requestId
    const timeline = new DeepSeekTimeline(context, sessionId)
    let accepting = false
    let initialized = false
    const client = new StdioJsonRpcClient({
      // The SDK profile reads this at startup. Never inherit a more permissive
      // shell preset or enable an experimental approval plugin on the user's behalf.
      env: { ...(launch?.env ?? process.env), DSH_PERMISSION_MODE:
        context.effectivePermissionMode === 'acceptEdits' || context.effectivePermissionMode === 'bypassPermissions'
          ? 'workspace-write' : 'read-only' },
      command: executablePath, args, cwd: context.cwd,
      onNotification: (method, params) => {
        if (accepting && !signal.aborted && !timeline.ended) timeline.handle(method, asRecord(params))
      },
      onServerRequest: async (method, params, id) => {
        if (method !== 'approval/request') throw new Error('Unsupported dsh request')
        const rec = asRecord(params)
        if (!accepting || signal.aborted || context.textOnly) return { outcome: signal.aborted ? 'cancelled' : 'rejected' }
        const approval = timeline.approvalSignal(rec.sessionId)
        if (!approval) return { outcome: 'rejected' }
        const toolUseId = readString(rec, 'callId') || String(id)
        const toolName = readString(rec, 'toolName')
        if (!toolName) return { outcome: 'rejected' }
        const title = `DeepSeek Harness · ${toolName}`
        const decision = await evaluateCliApprovalRequest(context, {
          signal: approval,
          toolUseId, toolName, title, displayName: title, description: readString(rec, 'reason') || title,
          input: timeline.callInput(readString(rec, 'sessionId'), toolUseId) ?? rec,
        })
        return { outcome: signal.aborted || approval.aborted ? 'cancelled' : decision.behavior === 'allow' ? 'allowed-once' : 'rejected' }
      },
    })
    try {
      await initializeCli(client, this.id, context.cwd, { signal, model, provider: launch?.provider ?? config.provider, reasoningEffort: context.modelPick?.reasoningEffort })
      initialized = true
      guard?.check()
      if (resumeSessionId && !await resumeCliSession(client, 'session/resume', { sessionId }, signal)) {
        return { retryWithoutSession: true }
      }
      const text = buildCliTurnPrompt(cliMessage(context, resumeSessionId), context.appendSystemPrompt, !resumeSessionId, context.runtimeRoot)
      const contentBlocks = [
        ...(text ? [{ type: 'text', text }] : []),
        ...(context.attachments ?? []).filter(file => file.kind === 'image').map(file => ({
          type: 'image', data: file.base64, mimeType: file.mimeType, name: file.name,
        })),
      ]
      if (guard) context.emit({
        type: 'session_start', requestId, sessionId, backendId: this.id, model, cwd: context.cwd,
        tools: [], skills: [], slashCommands: [], agents: [], mcpServers: [], plugins: [], permissionMode: 'plan',
      })
      await client.request<{messageId: string}>('session/prompt', { sessionId, contentBlocks }, {
        signal, onResponse: receipt => {
          if (receipt === undefined || signal.aborted) return
          if (!readString(asRecord(receipt), 'messageId')) throw new Error('dsh 没有返回入队凭据，请检查 SDK 版本。')
          accepting = true
          if (!guard) context.emit({
            type: 'session_start', requestId, sessionId, backendId: this.id, model, cwd: context.cwd,
            tools: [], skills: [], slashCommands: [], agents: [], mcpServers: [], plugins: [],
            permissionMode: context.effectivePermissionMode,
          })
        },
      })
      await client.request('session/wait', { sessionId }, { signal, timeoutMs: 0 })
      if (!timeline.ended || timeline.failure) throw new Error(timeline.failure || 'dsh 缺少本轮完成事件，请检查 SDK 版本。')
      if (!signal.aborted) context.emit({ type: 'result', requestId, sessionId, result: timeline.result, finalBlockId: timeline.finalBlockId })
    } catch (error) {
      if (signal.aborted) return { retryWithoutSession: false }
      const detail = error instanceof Error ? error.message : String(error)
      context.emit({ type: 'error', requestId, code: initialized ? 'cli_error' : 'cli_start_failed',
        message: initialized ? detail : `dsh 启动失败，请在后端设置检查路径、Profile、Provider 和模型。中止原因为 ${detail}` })
    } finally {
      accepting = false
      timeline.closeTools()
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
