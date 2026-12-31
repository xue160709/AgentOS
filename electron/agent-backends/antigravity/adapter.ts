import { textOnlyAgent } from './text-only'
import { agyVariant } from '../../../src/reasoning-effort'
import { blocks, stringOf } from '../timeline'
import { reportUsage } from '../../activity/usage'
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
  resumeCliSession,
  parseUnifiedDiffToFileDiffs,
  resolveConfiguredCliBinary,
} from '../cli-shared'
import { Timeline, outputText, preview } from '../timeline'
import { AgySubagents } from './subagents'
import { cliExtraDirectories } from '../project-directories'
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
  autoReview: 'native',
  askUserQuestion: false,
  fileDiff: true,
  fileRewind: false,
  sessionResume: true,
  contextUsage: false,
  mcpServers: false,
  images: false,
  cancel: true,
}

class UnavailableOption extends Error {}

export class AntigravityBackendAdapter implements AgentBackendAdapter {
  readonly id = 'antigravity' as const
  readonly displayName = 'Antigravity'
  readonly kind = 'cli' as const
  readonly capabilities: AgentBackendCapabilities = { ...ANTIGRAVITY_CAPABILITIES }

  private readonly commandsByThread = new Map<string, { sessionId: string; names: string[] }>()
  private cachedAvailability?: AgentBackendAvailability
  private probeGeneration = 0

  constructor(private readonly getConfig: () => CliAgentBackendConfig) {}

  isEnabled(): boolean {
    return this.getConfig().enabled === true
  }

  invalidateAvailabilityCache(): void {
    this.probeGeneration++
    this.cachedAvailability = undefined
    this.commandsByThread.clear()
  }

  async resetThread(threadId: string) {
    this.commandsByThread.delete(threadId)
  }

  dispose() {
    this.commandsByThread.clear()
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
    const commands = this.commandsByThread.get(context.threadId)
    if (commands && commands.sessionId === context.sessionId) patch.slashCommands = [...commands.names]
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
    let refreshedOptions = false

    while (true) {
      const outcome = await this.executeSingleTurn(context, binary.executablePath, config, model, policy, resumeSessionId, refreshedOptions)
      // 临时 ACP 会话有时只返回部分选项。仅在发送任何正文前重取一次，绝不换模型或重发 prompt。
      if(outcome.refreshOptions){refreshedOptions=true; continue}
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
    refreshedOptions=false,
  ): Promise<{ retryWithoutSession: boolean;refreshOptions?:boolean }> {
    const args = context.textOnly ? textOnlyAgent(context.cwd) : [
      'acp', ...cliExtraDirectories(context).flatMap(directory => ['--add-dir', directory]), ...(config.extraArgs ?? []),
    ]
    let accumulatedText = ''
    let activeSessionId = resumeSessionId || ''
    let accepting = false
    let effectiveMode = context.effectivePermissionMode
    let pendingCommands: { sessionId: string; names: string[] } | undefined
    const publishCommands = () => {
      if (pendingCommands?.sessionId === activeSessionId && !context.textOnly) {
        this.commandsByThread.set(context.threadId, pendingCommands)
      }
    }
    let thought = ''
    let thoughtSource = ''
    let sequence = 0
    let messageBlock = ''
    const sourceBlocks = new Map<string, string>()
    const interruptMessage = () => {
      messageBlock = ''
      sourceBlocks.clear()
    }
    let subagents: AgySubagents | undefined
    const { requestId } = context
    const calls = new Map<string, { name: string; input: Record<string, unknown>; delegated: boolean }>()
    const completed = new Set<string>()
    const approvals = new Map<string, AbortController>()
    const finishPrompt = () => {
      accepting = false
      for (const owner of approvals.values()) owner.abort()
      approvals.clear()
    }
    const closeThought = () => {
      if (thought) context.emit({ type: 'thinking_done', requestId, thinkingId: thought })
      thought = ''
    }

    const client = new StdioJsonRpcClient({
      command: executablePath,
      args,
      cwd: context.cwd,
      onNotification: (method, params) => {
        if (context.abortSignal.aborted || method !== 'session/update') return
        const rec = asRecord(params)
        if (activeSessionId && rec.sessionId && rec.sessionId !== activeSessionId) return
        const update = asRecord(rec.update ?? rec)
        const type = readString(update, 'sessionUpdate', 'type')
        // ACP can announce commands during session/new or session/load, while
        // replayed messages from the previous turn must still be ignored.
        if (type === 'available_commands_update' && Array.isArray(update.availableCommands)) {
          const sessionId = readString(rec, 'sessionId') || activeSessionId
          if (!sessionId) return
          const names = blocks(update.availableCommands).map(command => readString(command, 'name').trim().replace(/^\//, ''))
            .filter(name => /^[\p{L}\p{N}_][\p{L}\p{N}_.:-]{0,100}$/u.test(name))
          pendingCommands = { sessionId, names: [...new Set(names)].slice(0, 512) }
          publishCommands()
          return
        }
        if (!accepting) return
        const source = readString(update, 'messageId')
        const text = readString(asRecord(update.content), 'text') || readString(update, 'text', 'delta')
        if (type === 'agent_message_chunk' || type === 'message_chunk') {
          if (!text) return
          closeThought()
          // 同一阶段的迟到分块回到原说明。思考或工具之后，ACP 可能复用之前的消息编号。
          const known = source ? sourceBlocks.get(source) : messageBlock
          const blockId = known || 'message-' + ++sequence
          if (!known) {
            if (source) sourceBlocks.set(source, blockId)
            messageBlock = blockId
            accumulatedText = ''
          }
          if (messageBlock === blockId) accumulatedText += text
          context.emit({ type: 'assistant_delta', requestId, messageId: context.assistantMessageId, blockId, text })
          return
        }
        if (type === 'agent_thought_chunk' || type === 'thought_chunk') {
          if (!text) return
          interruptMessage()
          if (source && source !== thoughtSource) closeThought()
          if (!thought) {
            thought = 'thought-' + ++sequence
            thoughtSource = source
            context.emit({ type: 'thinking_start', requestId, thinkingId: thought, title: 'Think' })
          }
          context.emit({ type: 'thinking_delta', requestId, thinkingId: thought, text })
          return
        }
        if (type !== 'tool_call' && type !== 'tool_call_update') return
        const toolUseId = readString(update, 'toolCallId', 'id')
        if (!toolUseId || completed.has(toolUseId)) return
        const previous = calls.get(toolUseId)
        const name = previous?.name || readString(update, 'name', 'title', 'kind') || 'Tool'
        const input = asRecord(update.rawInput ?? update.args ?? update.input ?? previous?.input)
        const delegated = previous?.delegated ?? /^(?:run )?invoke_subagent$/i.test(name)
        calls.set(toolUseId, { name, input, delegated })
        if (previous && delegated && Object.keys(input).length) subagents?.start(toolUseId, input)
        if (!previous) {
          closeThought()
          interruptMessage()
          context.notifyBeforeTool(toolUseId, name, input)
          if (delegated) subagents?.start(toolUseId, input)
          else context.emit({ type: 'tool_start', requestId, toolUseId, name,
            inputPreview: Object.keys(input).length ? preview(input) : preview(readString(update, 'title')) })
        }
        const diffText = readString(update, 'diff', 'unifiedDiff')
        if (diffText) {
          const files = parseUnifiedDiffToFileDiffs(diffText, context.cwd)
          if (files.length) context.emit({ type: 'file_diff', requestId, changeSetId: 'file-diff-' + requestId,
            backendId: this.id, rewindable: false, files })
        }
        const status = readString(update, 'status')
        const output = outputText(update.content) || outputText(update.rawOutput) || outputText(update.error)
        const detail = preview(readString(update, 'detail', 'error')) || undefined
        if (['completed', 'failed', 'cancelled', 'denied'].includes(status)) {
          completed.add(toolUseId)
          approvals.get(toolUseId)?.abort()
          approvals.delete(toolUseId)
          const mapped = status === 'completed' ? 'done' : status === 'denied' || status === 'cancelled' ? status : 'error'
          context.notifyAfterTool(toolUseId, name, input, mapped === 'done', Boolean(diffText))
          if (delegated) subagents?.settle(toolUseId, mapped !== 'done', output || detail || '')
          else context.emit({ type: 'tool_done', requestId, toolUseId, status: mapped, output: output || undefined, detail })
        } else if (!delegated && (previous || output)) {
          context.emit({ type: 'tool_update', requestId, toolUseId, detail, output: output || undefined,
            inputPreview: Object.keys(input).length ? preview(input) : undefined })
        }
      },
      onServerRequest: async (method, params, id) => {
        if (method !== 'session/request_permission') throw new Error('Unsupported ACP method')
        const rec = asRecord(params)
        const current = () => accepting && !context.textOnly && !context.abortSignal.aborted
          && (rec.sessionId === undefined || rec.sessionId === activeSessionId)
        if (!current()) return { outcome: { outcome: 'cancelled' } }
        const toolCall = asRecord(rec.toolCall)
        const toolUseId = readString(toolCall, 'toolCallId', 'id') || `acp-perm-${id}`
        if (completed.has(toolUseId)) return { outcome: { outcome: 'cancelled' } }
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
        const owner = approvals.get(toolUseId) ?? new AbortController()
        approvals.set(toolUseId, owner)
        const decision = await evaluateCliApprovalRequest({ ...context, effectivePermissionMode: effectiveMode }, {
          signal: owner.signal,
          toolUseId, toolName, title: displayName, displayName,
          description: [readString(rec, 'description', 'reason') || displayName, note].filter(Boolean).join(' '),
          input: rawInput,
        })
        const selected = decision.behavior === 'allow' ? allow : reject
        if (owner.signal.aborted || !current() || !selected) return { outcome: { outcome: 'cancelled' } }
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

      let sessionOptions: unknown
      let sessionModes: unknown
      if (resumeSessionId) {
        const loaded = await resumeCliSession(client, 'session/load', {
          sessionId: resumeSessionId, cwd: context.cwd, mcpServers: [],
        }, context.abortSignal)
        if (!loaded) return { retryWithoutSession: true }
        sessionOptions = loaded.configOptions
        sessionModes = loaded.modes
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
        sessionOptions = created.configOptions
        sessionModes = created.modes
        activeSessionId = readString(created, 'sessionId')
        if (!activeSessionId) throw new Error('Antigravity 未返回新会话标识，已停止发送。')
      }

      // ACP restores the saved mode on load. Confirm the actual option before
      // sending text, including when moving from auto to a stricter mode.
      publishCommands()
      const mode = blocks(sessionOptions).find(option => option.id === 'mode')
      const legacy = asRecord(sessionModes)
      const choices = mode ? blocks(mode.options).map(option => option.value)
        : blocks(legacy.availableModes).map(option => option.id)
      const desired = policy.agyMode === 'auto' && !choices.includes('auto') ? 'default' : policy.agyMode
      if (desired !== policy.agyMode) {
        effectiveMode = 'default'
        context.emit({ type: 'agent_activity', requestId, activityId: 'permission-mode-' + requestId, status: 'done',
          title: '此 Antigravity 会话未提供自动审查，本轮使用「询问」。' })
      }
      if (mode) {
        if (mode.currentValue !== desired) {
          if (!choices.includes(desired)) throw new Error('Antigravity 当前会话不支持所选权限。')
          const updated = asRecord(await client.request('session/set_config_option',
            { sessionId: activeSessionId, configId: 'mode', value: desired }, { signal: context.abortSignal }))
          sessionOptions = updated.configOptions
          if (!blocks(sessionOptions).some(option => option.id === 'mode' && option.currentValue === desired)) {
            throw new Error('Antigravity 未确认权限切换，已停止发送。')
          }
        }
      } else if (legacy.currentModeId !== desired && (resumeSessionId || choices.length || desired !== policy.agyMode)) {
        // Older ACP implementations expose modes separately. A resumed
        // session can still have a previously saved, more permissive mode.
        if (choices.length && !choices.includes(desired)) throw new Error('Antigravity 当前会话不支持所选权限。')
        await client.request('session/set_mode', { sessionId: activeSessionId, modeId: desired },
          { signal: context.abortSignal })
      }

      // agy 的 --effort 仅适用于交互 CLI。ACP 中先确定模型，再按该模型返回的选项设置强度。
      const variant = agyVariant(model)
      const effort = context.modelPick?.reasoningEffort
      let effectiveModel = model
      if (effort || (variant.effort && Array.isArray(sessionOptions))) {
        let options = blocks(sessionOptions)
        const setOption = async (configId: string, value: string) => {
          const config = options.find(item=>item.id===configId)
          if (config?.currentValue===value) return
          if (!config || !blocks(config.options).some(option=>option.value===value)) {
            throw new UnavailableOption('Antigravity 当前模型不支持所选模型或思考强度，请刷新模型列表。')
          }
          const updated = asRecord(await client.request('session/set_config_option',
            {sessionId:activeSessionId,configId,value},{signal:context.abortSignal}))
          options=blocks(updated.configOptions)
          if (!options.some(item=>item.id===configId && item.currentValue===value)) {
            throw new Error('Antigravity 未确认模型或思考强度的变更。')
          }
        }
        if (variant.family) await setOption('model',variant.family)
        await setOption('thought_level',effort || variant.effort!)
        const family = stringOf(options.find(item=>item.id==='model')?.currentValue) || variant.family
        effectiveModel = family + '-' + (effort || variant.effort)
      }
      context.emit({
        type: 'session_start',
        requestId: context.requestId,
        sessionId: activeSessionId,
        backendId: this.id,
        model: effectiveModel || 'antigravity',
        cwd: context.cwd,
        tools: [],
        skills: [],
        slashCommands: pendingCommands?.sessionId === activeSessionId ? pendingCommands.names : [],
        agents: [],
        mcpServers: [],
        permissionMode: effectiveMode,
        plugins: [],
      })

      const nativeGoal = context.goalRequested && pendingCommands?.sessionId === activeSessionId
        && pendingCommands.names.includes('goal')
      const finalPrompt = buildCliTurnPrompt(
        cliMessage(context, resumeSessionId),
        context.appendSystemPrompt,
        !resumeSessionId,
        context.runtimeRoot,
      )

      // load 会回放旧轮次。到发起新 prompt 时才开始接收。
      if (!context.textOnly) {
        subagents = new AgySubagents(new Timeline(context), activeSessionId, context.abortSignal)
        await subagents.prepare(context.cwd, Boolean(resumeSessionId))
      }
      accepting = true
      const promptResp = asRecord(
        await client.request(
          'session/prompt',
          {
            sessionId: activeSessionId,
            prompt: [{ type: 'text', text: nativeGoal ? '/goal ' + finalPrompt : finalPrompt }],
            ...(effectiveModel ? { model: effectiveModel } : {}),
          },
          { signal: context.abortSignal, timeoutMs: 0, onResponse: finishPrompt },
        ),
      )

      const meta = asRecord(promptResp._meta)
      const vendor = asRecord(meta.antigravity)
      reportUsage(context.reportUsage, this.id, vendor.turnUsage ?? meta.turnUsage ?? promptResp.usage,
        activeSessionId, requestId, effectiveModel)
      await subagents?.finish()
      closeThought()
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
        if (promptResp.stopReason === 'cancelled') throw new Error('Antigravity 已中断本轮，请检查后重试。')
        if (promptResp.stopReason !== undefined && promptResp.stopReason !== 'end_turn') {
          throw new Error('Antigravity 的回答提前结束。请查看已收到的内容，再决定是否继续。')
        }
        if (!promptResp.stopReason && !accumulatedText) throw new Error('Antigravity 未返回完成标识或回答。')
        context.emit({
          type: 'result',
          requestId: context.requestId,
          sessionId: activeSessionId,
          result: accumulatedText,
          finalBlockId: messageBlock || undefined,
        })
      }

      return { retryWithoutSession: false }
    } catch (error) {
      if (context.abortSignal.aborted) {
        return { retryWithoutSession: false }
      }
      if(context.textOnly && !refreshedOptions && error instanceof UnavailableOption){
        return {retryWithoutSession:false,refreshOptions:true}
      }
      context.emit({
        type: 'error',
        requestId: context.requestId,
        code: 'cli_error',
        message: error instanceof Error ? error.message : String(error),
      })
      return { retryWithoutSession: false }
    } finally {
      finishPrompt()
      subagents?.stop()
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
