/**
 * CLI Agent Backend Adapter 共享辅助：权限策略判定、系统上下文注入、Diff 归约与状态快照。
 * Shared helpers for CLI adapters: permission gating, system prompt injection, diff folding, status.
 */

import * as path from 'node:path'
import { StdioJsonRpcError, type StdioJsonRpcClient } from './stdio-jsonrpc'
import { fields } from './timeline'
import type {
  AgentBackendAvailability,
  ClaudeFileDiffFile,
  CliAgentBackendConfig,
  CliAgentBackendId,
} from '../../src/claude-chat-types'
import { CLI_BACKEND_BINARY_NAMES, testCliBackendAvailability } from '../agent-backend-settings'
import { resolveCliExecutablePath } from './cli-env'
import {
  isFileMutationToolName,
  isShellToolName,
  resolveCliPermissionPolicy,
  type AgentBackendPermissionDecision,
  type AgentBackendStatusContext,
  type AgentBackendStatusPatch,
  type AgentBackendTurnContext,
} from './types'

/** 只有恢复 RPC 明确拒绝旧会话才能重建。发送后、认证错误和 stderr 文本均不能触发重放。 */
export async function resumeCliSession(
  client: StdioJsonRpcClient,
  method: 'thread/resume' | 'session/load' | 'session/resume',
  params: Record<string, unknown>,
  signal: AbortSignal,
): Promise<Record<string, unknown> | null> {
  let response: unknown
  try {
    response = await client.request(method, params, { signal })
  } catch (error) {
    if (!signal.aborted && error instanceof StdioJsonRpcError && isMissingSessionMessage(error.message)) return null
    throw error
  }
  // 旧协议可省略回显，但显式不匹配时不能把正文交给另一条会话。
  const loaded = fields(response)
  const codex = method === 'thread/resume'
  const expected = codex ? params.threadId : params.sessionId
  const candidates = codex ? [loaded.threadId, fields(loaded.thread).id] : [loaded.sessionId]
  if (candidates.some(id => id !== undefined && id !== expected)) {
    throw new Error('工具恢复了其他会话，已停止发送。请重新打开对话。')
  }
  return loaded
}

export function isMissingSessionMessage(message: string): boolean {
  // A missing model, folder or parameter may be reported during resume too.
  // Only accept messages whose subject is the old conversation itself.
  const reason = message.trim().replace(/^error:\s*/i, '')
  return /^(?:session|thread) (?:not found|expired|does not exist)[.!]?$/i.test(reason)
    || /^unknown (?:session|thread)[.!]?$/i.test(reason)
    || /^(?:no rollout found for thread id|no conversation found with session id)(?::?\s+["']?[\w-]+["']?)?[.!]?$/i.test(reason)
}

/**
 * 在首轮对话将宿主拼装的系统提示词（项目指令、Agent Mode、Runtime 围栏说明）前置注入到 CLI 提示词（AC-BACKEND-017）。
 */
export function cliMessage(context: AgentBackendTurnContext, resumeSessionId?: string): string {
  const prompt = resumeSessionId ? context.prompt : context.freshPrompt ?? context.prompt
  const files = (context.attachments ?? []).filter(file => file.kind === 'text')
    .map(file => `附件：${path.basename(file.name)}\n${file.text ?? ''}`)
  return [prompt, ...files].filter(Boolean).join('\n\n')
}

export function buildCliTurnPrompt(
  prompt: string,
  appendSystemPrompt: string | undefined,
  isFreshSession: boolean,
  runtimeRoot?: string,
): string {
  const sections: string[] = []
  if (isFreshSession && appendSystemPrompt?.trim()) {
    sections.push(`<host_system_instructions>\n${appendSystemPrompt.trim()}\n</host_system_instructions>`)
  }
  if (runtimeRoot) {
    sections.push(
      `<runtime_workspace_fence>\nYou are operating inside a Runtime Development session. Only modify files inside: ${runtimeRoot}\n</runtime_workspace_fence>`,
    )
  }
  sections.push(prompt)
  return sections.join('\n\n')
}

/**
 * 统一评估 CLI 服务端发起的双向审批请求（满足 Q-004 = A, Q-005 = A, AC-BACKEND-010/011/012）。
 */
export async function evaluateCliApprovalRequest(
  context: AgentBackendTurnContext,
  params: {
    signal?: AbortSignal
    toolUseId: string
    toolName: string
    title: string
    displayName: string
    description: string
    input: Record<string, unknown>
  },
): Promise<AgentBackendPermissionDecision> {
  if (context.abortSignal.aborted || params.signal?.aborted) {
    return { behavior: 'deny', message: 'Request cancelled.' }
  }

  // 1. Runtime 专用开发线程文件围栏（Q-004 = A）
  const mutationCheck = await context.checkRuntimeMutation(params.toolName, params.input)
  if (context.abortSignal.aborted || params.signal?.aborted) return { behavior: 'deny', message: 'Request cancelled.' }
  if (!mutationCheck.allowed) {
    return {
      behavior: 'deny',
      message: mutationCheck.reason || 'This Runtime can only modify files inside its Runtime root.',
    }
  }

  // 2. 5 档权限模式显式映射（Q-005 = A）
  const policy = resolveCliPermissionPolicy(context.effectivePermissionMode, {
    isRuntimeThread: Boolean(context.runtimeRoot),
  })

  const isFileEdit = isFileMutationToolName(params.toolName)
  const isShell = isShellToolName(params.toolName)

  if (policy.readOnlyPlan && (isFileEdit || isShell)) {
    return {
      behavior: 'deny',
      message: '当前处于只读计划模式（plan），禁止修改文件或执行命令。',
    }
  }

  if (isFileEdit && policy.autoApproveFileEdits) {
    return { behavior: 'allow', updatedInput: params.input }
  }
  if (isShell && policy.autoApproveShell) {
    return { behavior: 'allow', updatedInput: params.input }
  }
  if (!isFileEdit && !isShell && policy.autoApproveOther) {
    return { behavior: 'allow', updatedInput: params.input }
  }

  // 3. 转交宿主统一挂起队列等待用户批准或拒绝
  return context.requestPermission({
    signal: params.signal,
    toolUseId: params.toolUseId,
    toolName: params.toolName,
    title: params.title,
    displayName: params.displayName,
    description: params.description,
    input: params.input,
    inputPreview: previewInput(params.input),
  })
}

export function previewInput(input: unknown): string {
  if (input === undefined || input === null) return ''
  try {
    const json = JSON.stringify(input)
    if (!json) return ''
    return json.length > 180 ? `${json.slice(0, 177)}...` : json
  } catch {
    const text = String(input)
    return text.length > 180 ? `${text.slice(0, 177)}...` : text
  }
}

export function resolveConfiguredCliBinary(
  backendId: CliAgentBackendId,
  config: CliAgentBackendConfig,
): { ok: true; executablePath: string } | { ok: false; reason: string } {
  const binaryName = CLI_BACKEND_BINARY_NAMES[backendId]
  const resolved = resolveCliExecutablePath(binaryName, config.executablePath)
  if (!resolved.found || !resolved.path) {
    const reason = config.executablePath.trim()
      ? `未找到 ${backendId} 可执行文件：${config.executablePath.trim()}。请前往设置页检查路径。`
      : `未在 PATH 中找到 ${binaryName}。请先安装该 CLI 或前往设置页手动指定可执行路径。`
    return { ok: false, reason }
  }
  return { ok: true, executablePath: resolved.path }
}

const MAX_DIFF_LINES_PER_FILE = 800

export function parseUnifiedDiffToFileDiffs(unifiedDiff: string, cwd: string): ClaudeFileDiffFile[] {
  if (!unifiedDiff.trim()) return []
  const files: ClaudeFileDiffFile[] = []
  const blocks = unifiedDiff.split(/^diff --git /m)
  for (const block of blocks) {
    const lines = block.split(/\r?\n/)
    const plusLine = lines.find((l) => l.startsWith('+++ '))
    const minusLine = lines.find((l) => l.startsWith('--- '))
    const fileName = (header?: string) => header?.slice(4).split('\t', 1)[0].trim()
    const before = fileName(minusLine)
    const after = fileName(plusLine)
    const rawRel = (after === '/dev/null' ? before : after || before)?.replace(/^[ab]\//, '')
    if (!rawRel || rawRel === '/dev/null') continue
    const absPath = path.isAbsolute(rawRel) ? rawRel : path.resolve(cwd, rawRel)
    let additions = 0
    let deletions = 0
    const hunks: ClaudeFileDiffFile['hunks'] = []
    let hunk: typeof hunks[number] | undefined
    let hasHeader = false
    let oldLine = 1, newLine = 1, totalLines = 0
    // 文件头只出现在块的开始，正文中也可能有 ++count、--count。
    const headerEnd = Math.max(lines.indexOf(plusLine ?? ''), lines.indexOf(minusLine ?? ''))
    for (let i = headerEnd + 1; i < lines.length; i++) {
      const line = lines[i]
      const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
      if (header) {
        hasHeader = true
        if (totalLines >= MAX_DIFF_LINES_PER_FILE) continue
        oldLine = Number(header[1])
        newLine = Number(header[3])
        hunk = { oldStart: oldLine, oldLines: Number(header[2] ?? 1), newStart: newLine, newLines: Number(header[4] ?? 1), lines: [] }
        continue
      }
      if (!/^[+ -]/.test(line)) continue
      if (line.startsWith('+')) additions++
      if (line.startsWith('-')) deletions++
      if (!hasHeader) {
        hunk ??= { oldStart: 1, oldLines: 0, newStart: 1, newLines: 0, lines: [] }
        if (!line.startsWith('+')) hunk.oldLines++
        if (!line.startsWith('-')) hunk.newLines++
      }
      // 限制窗口预览大小，文件总增删数仍按整份差异统计。
      if (++totalLines > MAX_DIFF_LINES_PER_FILE || !hunk) continue
      if (!hunk.lines.length) hunks.push(hunk)
      if (line.startsWith('+')) {
        hunk.lines.push({ kind: 'add', content: line.slice(1), newLineNumber: newLine++ })
      } else if (line.startsWith('-')) {
        hunk.lines.push({ kind: 'delete', content: line.slice(1), oldLineNumber: oldLine++ })
      } else {
        hunk.lines.push({ kind: 'context', content: line.slice(1), oldLineNumber: oldLine++, newLineNumber: newLine++ })
      }
    }
    const status =
      before === '/dev/null' ? 'added' : after === '/dev/null' ? 'deleted' : 'modified'
    files.push({
      path: absPath,
      relativePath: path.relative(cwd, absPath) || rawRel,
      status,
      additions,
      deletions,
      hunks,
      ...(totalLines > MAX_DIFF_LINES_PER_FILE ? { truncated: true } : {}),
    })
  }
  return files
}

export async function buildCliStatusPatch(
  backendId: CliAgentBackendId,
  config: CliAgentBackendConfig,
  context: AgentBackendStatusContext,
  cachedAvailability?: AgentBackendAvailability,
): Promise<{ patch: AgentBackendStatusPatch; availability: AgentBackendAvailability }> {
  const availability =
    !config.enabled ? { available: false, reason: '工具已停用。' } :
    cachedAvailability && !context.refresh
      ? cachedAvailability
      : await testCliBackendAvailability({
          backendId,
          executablePath: config.executablePath,
          profile: config.profile, provider: config.provider, model: config.defaultModel,
        })

  const configuredModel = context.modelPick?.anthropicModel || config.defaultModel || config.models[0] || ''
  const health = !config.enabled
    ? 'unconfigured'
    : !availability.available
      ? 'error'
      : context.sessionId
        ? 'ready'
        : 'idle'

  return {
    availability,
    patch: {
      health,
      backendVersion: availability.version ?? '',
      configSource: 'settings',
      authentication: 'unverified',
      route: 'cli',
      baseUrl: availability.executablePath ?? config.executablePath ?? '',
      endpointHost: availability.executablePath ? path.basename(availability.executablePath) : CLI_BACKEND_BINARY_NAMES[backendId],
      configuredModel,
      reportedModel: '',
      lastError: availability.available ? undefined : availability.reason,
    },
  }
}
