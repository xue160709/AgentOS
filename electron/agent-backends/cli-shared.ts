/**
 * CLI Agent Backend Adapter 共享辅助：权限策略判定、系统上下文注入、Diff 归约与状态快照。
 * Shared helpers for CLI adapters: permission gating, system prompt injection, diff folding, status.
 */

import * as path from 'node:path'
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

export function isCliSessionMissingError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error ?? '')
  return /session.*(?:not found|expired|does not exist)|unknown session|thread not found|no rollout found for thread id\b|no conversation found|invalid session/i.test(text)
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
    toolUseId: string
    toolName: string
    title: string
    displayName: string
    description: string
    input: Record<string, unknown>
  },
): Promise<AgentBackendPermissionDecision> {
  if (context.abortSignal.aborted) {
    return { behavior: 'deny', message: 'Request cancelled.' }
  }

  // 1. Runtime 专用开发线程文件围栏（Q-004 = A）
  const mutationCheck = await context.checkRuntimeMutation(params.toolName, params.input)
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

export function parseUnifiedDiffToFileDiffs(unifiedDiff: string, cwd: string): ClaudeFileDiffFile[] {
  const text = unifiedDiff.trim()
  if (!text) return []
  const files: ClaudeFileDiffFile[] = []
  const blocks = text.split(/^diff --git /m).filter((b) => b.trim().length > 0)
  for (const block of blocks) {
    const lines = block.split(/\r?\n/)
    const plusLine = lines.find((l) => l.startsWith('+++ '))
    const minusLine = lines.find((l) => l.startsWith('--- '))
    const rawRel = (plusLine?.slice(4) || minusLine?.slice(4) || '').replace(/^[ab]\//, '').trim()
    if (!rawRel || rawRel === '/dev/null') continue
    const absPath = path.isAbsolute(rawRel) ? rawRel : path.resolve(cwd, rawRel)
    let additions = 0
    let deletions = 0
    const diffLines: ClaudeFileDiffFile['hunks'][number]['lines'] = []
    for (const line of lines) {
      if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@') || line.startsWith('index ')) {
        continue
      }
      if (line.startsWith('+')) {
        additions++
        diffLines.push({ kind: 'add', content: line.slice(1) })
      } else if (line.startsWith('-')) {
        deletions++
        diffLines.push({ kind: 'delete', content: line.slice(1) })
      } else if (line.startsWith(' ')) {
        diffLines.push({ kind: 'context', content: line.slice(1) })
      }
    }
    const status =
      minusLine?.includes('/dev/null') ? 'added' : plusLine?.includes('/dev/null') ? 'deleted' : 'modified'
    files.push({
      path: absPath,
      relativePath: path.relative(cwd, absPath) || rawRel,
      status,
      additions,
      deletions,
      hunks: diffLines.length > 0 ? [{ oldStart: 1, oldLines: deletions, newStart: 1, newLines: additions, lines: diffLines }] : [],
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
