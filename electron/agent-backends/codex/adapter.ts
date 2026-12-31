import { personalCliStatus, withCliModel, type CliModelLaunch, type ResolveCliModel } from '../model-transport'
/**
 * Codex CLI 后端适配器：基于 `codex app-server`（双向 JSON-RPC 2.0 over stdio）。
 * Codex Backend Adapter driving `codex app-server` over bidirectional stdio JSON-RPC 2.0.
 */

import { CodexTimeline } from './timeline'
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
  resumeCliSession,
  parseUnifiedDiffToFileDiffs,
  resolveConfiguredCliBinary,
} from '../cli-shared'
import { cliExtraDirectories } from '../project-directories'
import { initializeCli } from '../cli-handshake'
import { textOnlyArgs, textOnlyOptions, textOnlyReady } from './text-only'
import { StdioJsonRpcClient, StdioJsonRpcError } from '../stdio-jsonrpc'
import { answerProjectRequest, projectTool } from './project-tool'
import { answerLibraryRequest, libraryTool } from './library-tool'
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
  autoReview: 'native-account',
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
    const policy = resolveCliPermissionPolicy(context.effectivePermissionMode, {
      isRuntimeThread: Boolean(context.runtimeRoot),
    })

    return withCliModel(this.id, context.modelPick, this.resolveModel, async launch => {
      let resumeSessionId = context.sessionId?.trim() || undefined
      let retriedWithoutResume = false

      while (true) {
        const outcome = await this.executeSingleTurn(context, binary.executablePath, config, model, policy, launch, resumeSessionId)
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
    policy: ReturnType<typeof resolveCliPermissionPolicy>,
    launch?: CliModelLaunch,
    resumeSessionId?: string,
  ): Promise<{ retryWithoutSession: boolean }> {
    const additionalDirectories = cliExtraDirectories(context)
    const args = context.textOnly ? textOnlyArgs(launch?.args) : launch?.args ?? ['app-server', ...(config.extraArgs ?? [])]
    let didEmitTerminal = false
    let activeThreadId = resumeSessionId || ''
    let activeTurnId = ''
    let publishedDiff = false
    let projects = context.textOnly || context.runtimeRoot || context.isolateSettings ? undefined : context.projectLookup
    const libraryEnabled = !context.textOnly && !context.runtimeRoot && !context.isolateSettings && !!context.libraryDispatch
    let lookup = libraryEnabled ? context.libraryDispatch : undefined
    let accepting = false
    const timeline = new CodexTimeline(context)

    let resolveTurnDone!: () => void
    let rejectTurnDone!: (error: Error) => void
    const turnDone = new Promise<void>((resolve, reject) => {
      resolveTurnDone = resolve
      rejectTurnDone = reject
    })

    // initialize 和 resume 期间进程就可能退出，立即接住 rejection，随后仍由 await 处理。
    void turnDone.catch(() => undefined)
    const approvalsReviewer = context.effectivePermissionMode === 'auto' && !launch && !context.runtimeRoot
      ? 'auto_review' : 'user'
    const early: Array<{ method: string; rec: Record<string, unknown> }> = []
    const handleNotification = (method: string, rec: Record<string, unknown>) => {
      if (didEmitTerminal || context.abortSignal.aborted ||
          !timeline.belongsToTurn(rec, activeThreadId, activeTurnId, method) ||
          !timeline.handle(method, rec, activeThreadId)) return

      if (method === 'turn/diff/updated') {
        const diffText = rec.diff ?? rec.unifiedDiff
        if (typeof diffText !== 'string') return
        const files = parseUnifiedDiffToFileDiffs(diffText, context.cwd)
        // 空快照只用来撤回已展示的差异，纯文本任务收到首个空快照不代表调用了文件工具。
        if (files.length > 0 || (publishedDiff && !diffText.trim())) {
          publishedDiff = files.length > 0
          context.emit({
            type: 'file_diff',
            requestId: context.requestId,
            changeSetId: `file-diff-${context.requestId}`,
            replaceFiles: true,
            backendId: this.id,
            rewindable: false,
            files,
          })
        }
        return
      }

      if (method === 'turn/completed') {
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
          result: timeline.result,
          ...(timeline.finalBlockId ? { finalBlockId: timeline.finalBlockId } : {}),
        })
        resolveTurnDone()
        return
      }

      if (method === 'error' && !rec.willRetry) {
        const errMsg = readString(rec, 'message') || readString(asRecord(rec.error), 'message') || 'Codex error'
        didEmitTerminal = true
        rejectTurnDone(new Error(errMsg))
      }
    }

    const client = new StdioJsonRpcClient({
      env: launch?.env,
      command: executablePath,
      args,
      cwd: context.cwd,
      onNotification: (method, params) => {
        if (!accepting || didEmitTerminal || context.abortSignal.aborted) return
        const rec = asRecord(params)
        if (activeTurnId) return handleNotification(method, rec)
        // turn/started 可能先于 ACK。只暂存带明确轮次的帧，拒绝用旧终态提前结算。
        if (rec.turnId || asRecord(rec.turn).id) {
          if (early.length >= 128) throw new Error('Codex 在确认本轮前返回过多消息。')
          early.push({ method, rec })
        }
      },
      onServerRequest: async (method, params) => {
        if (context.textOnly) throw new Error('Tools disabled')
        const rec = asRecord(params)
        if (method === 'item/tool/call' && (rec.tool === libraryTool.name || rec.tool === projectTool.name)) {
          // The turn/start response and a server request can share one stdout
          // chunk. Bind the tool to the acknowledged turn, never to a subagent.
          const current = () => accepting && !didEmitTerminal && !context.abortSignal.aborted
            && !!activeThreadId && activeThreadId === rec.threadId && (!resumeSessionId || activeThreadId === resumeSessionId)
            && !!activeTurnId && activeTurnId === rec.turnId
          return rec.tool === projectTool.name ? answerProjectRequest(rec, projects, current) : answerLibraryRequest(rec, lookup, current)
        }
        const signal = timeline.promptSignal(rec.threadId)
        const current = () => accepting && !signal?.aborted && !!activeTurnId && !didEmitTerminal && !context.abortSignal.aborted
          && timeline.belongsToTurn(rec, activeThreadId, activeTurnId)
        if (!current()) {
          if (method === 'item/tool/requestUserInput') return { answers: {} }
          if (method === 'item/permissions/requestApproval') return { permissions: {}, scope: 'turn' }
          return { decision: 'decline' }
        }
        const itemId = readString(rec, 'itemId', 'callId', 'id') || `approval-${Date.now()}`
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
          const decision = await context.requestUserQuestion({ signal, toolUseId: itemId, questions, input: { questions } })
          if (decision.behavior !== 'allow' || !current()) return { answers: {} }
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
            signal, toolUseId: itemId, toolName: 'permissions', title: 'Codex 请求本轮权限',
            displayName: 'Codex', description: readString(rec, 'reason'), input: rec,
            inputPreview: JSON.stringify(permissions, null, 2),
          })
          return { permissions: decision.behavior === 'allow' && current() ? permissions : {}, scope: 'turn' }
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
          signal, toolUseId: itemId,
          toolName,
          title: displayName,
          displayName,
          description,
          input: rec,
        })

        return {
          decision: decision.behavior === 'allow' && current() ? 'accept' : 'decline',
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
        const resumed = await resumeCliSession(client, 'thread/resume', {
          threadId: resumeSessionId, cwd: context.cwd,
          ...(model ? { model } : {}),
          ...(launch ? { modelProvider: launch.provider } : {}),
          approvalsReviewer, approvalPolicy: policy.codexApprovalPolicy, sandbox: policy.codexSandboxMode,
        }, context.abortSignal)
        if (!resumed) return { retryWithoutSession: true }
      } else {
        const options = {
          ...(context.textOnly ? await textOnlyOptions(client, context.cwd, context.abortSignal) : {}),
          cwd: context.cwd,
          ...(model ? { model } : {}),
          ...(launch ? {modelProvider:launch.provider} : {}),
          approvalsReviewer,
          approvalPolicy: policy.codexApprovalPolicy,
          sandbox: policy.codexSandboxMode,
        }
        const start = () => client.request('thread/start', {
          ...options, ...(lookup || projects ? { dynamicTools: [...(lookup ? [libraryTool] : []), ...(projects ? [projectTool] : [])] } : {}),
        }, { signal: context.abortSignal })
        let started: Record<string, unknown>
        try {
          started = asRecord(await start())
        } catch (error) {
          // Older servers can reject experimental tool declarations. Only
          // retry rejected thread setup, never a submitted user turn.
          if ((!lookup && !projects) || context.abortSignal.aborted || !(error instanceof StdioJsonRpcError)
              || error.code !== -32602) throw error
          lookup = undefined
          projects = undefined
          started = asRecord(await start())
        }
        const issuedId = readString(asRecord(started.thread), 'id') || readString(started, 'threadId')
        if (!issuedId) throw new Error('Codex 未返回新会话标识，已停止发送。')
        activeThreadId = issuedId
        if (context.textOnly) await textOnlyReady(client, activeThreadId, context.abortSignal)
      }

      context.emit({
        type: 'session_start',
        requestId: context.requestId,
        sessionId: activeThreadId,
        backendId: this.id,
        model: model || 'codex',
        cwd: context.cwd,
        tools: context.textOnly ? [] : ['command_execution', 'file_change'],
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

      accepting = true
      await client.request(
        'turn/start',
        {
          threadId: activeThreadId,
          // 请求模型支持的公开摘要。自定义上游保留原本的能力协商。
          ...(launch ? {} : { summary: 'auto' }),
          input: [
            { type: 'text', text: finalPrompt },
            ...(!libraryEnabled ? [] : (context.attachments ?? [])
              .filter(file => file.kind === 'image' && file.base64)
              .map(file => ({ type: 'image', url: 'data:' + file.mimeType + ';base64,' + file.base64 }))),
          ],
          ...(model ? { model } : {}),
          ...(context.modelPick?.reasoningEffort ? { effort: context.modelPick.reasoningEffort } : {}),
          cwd: context.cwd,
          approvalsReviewer,
          approvalPolicy: policy.codexApprovalPolicy,
          sandboxPolicy: policy.codexSandboxMode === 'read-only'
            ? { type: 'readOnly' }
            : context.runtimeRoot
            ? { type: 'workspaceWrite', writableRoots: [path.resolve(context.runtimeRoot)] }
            : policy.codexSandboxMode === 'workspace-write' && additionalDirectories.length
            ? { type: 'workspaceWrite', writableRoots: [context.cwd, ...additionalDirectories] }
            : undefined,
        },
        { signal: context.abortSignal, onResponse: result => {
          if (result === undefined) return
          const turnResp = asRecord(result)
          activeTurnId = readString(asRecord(turnResp.turn), 'id') || readString(turnResp, 'turnId')
          if (!activeTurnId) throw new Error('Codex 未返回本轮标识，已停止接收。')
          for (const {method, rec} of early) handleNotification(method, rec)
          early.length = 0
        } },
      )
      await turnDone
      return { retryWithoutSession: false }
    } catch (error) {
      if (context.abortSignal.aborted) {
        return { retryWithoutSession: false }
      }
      context.emit({
        type: 'error',
        requestId: context.requestId,
        code: 'cli_error',
        message: error instanceof Error ? error.message : String(error),
      })
      return { retryWithoutSession: false }
    } finally {
      accepting = false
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
