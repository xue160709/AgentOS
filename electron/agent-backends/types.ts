/**
 * 后端无关的 Agent Backend Adapter 契约。
 * Backend-agnostic Agent Backend Adapter contract (no SDK-specific imports).
 */

import type {
  AgentBackendAvailability,
  AgentBackendCapabilities,
  AgentBackendId,
  ChatModelPick,
  ClaudeAgentStatusContextUsage,
  ClaudeAgentStatusHealth,
  ClaudeAgentStatusMcpServer,
  ClaudeAgentStatusUsage,
  ClaudeAskUserQuestion,
  ClaudeChatAttachment,
  ClaudeChatEvent,
  ClaudeChatSubmitPayload,
  ClaudeFileRewindPayload,
  ClaudeFileRewindResult,
  ClaudePermissionMode,
} from '../../src/claude-chat-types'
import type { AgentModeProjectSettings, AppUiLocale } from '../../src/desktop-types'
import type { AgentSubagentDefinition } from '../agent-context'

export type AgentBackendPermissionRequest = {
  signal?: AbortSignal
  toolUseId: string
  toolName: string
  title: string
  displayName: string
  description: string
  input: Record<string, unknown>
  inputPreview: string
}

export type AgentBackendPermissionDecision =
  | {
      behavior: 'allow'
      updatedInput?: Record<string, unknown>
    }
  | {
      behavior: 'deny'
      message: string
    }

export type AgentBackendUserQuestionRequest = {
  signal?: AbortSignal
  toolUseId: string
  questions: ClaudeAskUserQuestion[]
  input: Record<string, unknown>
}

export type AgentBackendRuntimeMutationCheck = {
  allowed: boolean
  reason?: string
}

export type AgentBackendTurnContext = {
  /** Host-only read capability. Reissued for an authorized turn and never persisted. */
  projectLookup?: import('../project-awareness-turn').ProjectLookup
  libraryDispatch?: import('../library/turn').LibraryDispatch
  /** Explicit private or isolated turns must not start user-configured Claude hooks. */
  isolateSettings?: boolean
  /** 仅限主进程隔离的文本请求；不继承会话、工具、技能或项目目录。 */
  textOnly?: boolean
  requestId: string
  assistantMessageId: string
  threadId: string
  cwd: string
  /** Already validated against the thread and the live project folder bindings. */
  additionalDirectories?: string[]
  /** Runtime 专用开发会话的权威根目录；普通会话为 undefined */
  runtimeRoot?: string
  permissionMode: ClaudePermissionMode
  /** Runtime 会话会强制降级 bypassPermissions，确保不会免审批绕过围栏 */
  effectivePermissionMode: ClaudePermissionMode
  modelPick?: ChatModelPick
  /** 仅当同后端续聊时由宿主传入；切换后端后宿主保证为 undefined */
  sessionId?: string
  /** 原始用户提交载荷（供 Claude Code Adapter 兼容现有提示词与上下文处理） */
  payload: ClaudeChatSubmitPayload
  /** Only set for an explicit /goal in the submitted user message. */
  goalRequested?: boolean
  /** 宿主解析后的最终提示词（已含 handoffContext / slash skill 展开） */
  prompt: string
  /** 恢复失败后才使用，绝不追加到已恢复的会话。 */
  freshPrompt?: string
  /** 宿主拼装的追加系统提示词（项目指令、Agent Mode、Home Plugin、Runtime 围栏说明等） */
  appendSystemPrompt?: string
  attachments?: ClaudeChatAttachment[]
  agents: Record<string, AgentSubagentDefinition>
  agentModeSettings?: AgentModeProjectSettings
  uiLocale: AppUiLocale
  abortSignal: AbortSignal
  /** 主进程私有，计量不随聊天事件广播，避免多窗口重复计数。 */
  reportUsage?: (sample: import('../activity/usage').Sample) => void
  /** 向宿主发射统一事件流（自动注入 threadId 并经 EventCoalescer 节流） */
  emit: (event: ClaudeChatEvent) => void
  /** 触发宿主统一权限挂起队列（支持允许/拒绝/取消） */
  requestPermission: (request: AgentBackendPermissionRequest) => Promise<AgentBackendPermissionDecision>
  /** 触发宿主统一用户提问弹窗（仅 askUserQuestion: true 后端调用） */
  requestUserQuestion: (request: AgentBackendUserQuestionRequest) => Promise<AgentBackendPermissionDecision>
  /** Runtime 文件修改围栏检查（Q-004 选 A：对各后端文件写工具路径归一化校验） */
  checkRuntimeMutation: (toolName: string, input: Record<string, unknown>) => Promise<AgentBackendRuntimeMutationCheck>
  /** 通知 RuntimeEditRunnerHook：文件工具执行前/后 */
  notifyBeforeTool: (toolUseId: string, toolName: string, input: Record<string, unknown>) => void
  notifyAfterTool: (
    toolUseId: string,
    toolName: string,
    input: Record<string, unknown>,
    succeeded: boolean,
    hasProjectDiff?: boolean,
  ) => void
}

export type AgentBackendStatusContext = {
  threadId: string
  sessionId?: string
  cwd?: string
  modelPick?: ChatModelPick
  refresh?: boolean
}

export type AgentBackendStatusPatch = {
  health?: ClaudeAgentStatusHealth
  backendVersion?: string
  configSource?: 'settings' | 'env'
  authentication?: 'api-key' | 'auth-token' | 'missing' | 'unverified'
  route?: 'anthropic-default' | 'custom-gateway' | 'cli'
  baseUrl?: string
  endpointHost?: string
  configuredModel?: string
  reportedModel?: string
  claudeCodeVersion?: string
  apiKeySource?: string
  permissionMode?: string
  tools?: string[]
  skills?: string[]
  slashCommands?: string[]
  agents?: string[]
  mcpServers?: ClaudeAgentStatusMcpServer[]
  plugins?: string[]
  contextUsage?: ClaudeAgentStatusContextUsage
  lastUsage?: ClaudeAgentStatusUsage
  lastError?: string
}

export type AgentBackendRewindContext = {
  payload: ClaudeFileRewindPayload
  threadId: string
  sessionId: string
  cwd: string
  modelPick?: ChatModelPick
}

export interface AgentBackendAdapter {
  readonly id: AgentBackendId
  readonly displayName: string
  readonly kind: 'cli'
  readonly capabilities: AgentBackendCapabilities

  isEnabled(): boolean
  runTurn(context: AgentBackendTurnContext): Promise<void>
  getStatus?(context: AgentBackendStatusContext): Promise<AgentBackendStatusPatch>
  rewindFiles?(context: AgentBackendRewindContext): Promise<ClaudeFileRewindResult>
  resetThread?(threadId: string): Promise<void>
  checkAvailability?(): Promise<AgentBackendAvailability>
  invalidateAvailabilityCache?(): void
  dispose?(): Promise<void> | void
}

/**
 * 5 档权限模式在 CLI 后端的统一策略解释（Q-005 = A，AC-BACKEND-012）。
 * Runtime 线程在传入前已由宿主将 bypassPermissions 降级为 default（Q-004 = A，AC-BACKEND-011）。
 */
export type CliPermissionPolicy = {
  /** 是否只读计划模式（宿主直接拒绝一切写工具与 shell 执行） */
  readOnlyPlan: boolean
  /** 文件编辑工具是否自动放行 */
  autoApproveFileEdits: boolean
  /** Shell / 命令执行工具是否自动放行 */
  autoApproveShell: boolean
  /** 其他工具是否自动放行 */
  autoApproveOther: boolean
  /** 传给 Codex app-server 的 approvalPolicy / sandbox */
  codexApprovalPolicy: 'untrusted' | 'on-request' | 'never'
  codexSandboxMode: 'read-only' | 'workspace-write' | 'danger-full-access'
  /** 传给 Antigravity `agy acp` 的 --mode 映射 */
  agyMode: 'plan' | 'accept-edits' | 'auto' | 'default'
}

export function resolveCliPermissionPolicy(
  mode: ClaudePermissionMode,
  options: { isRuntimeThread?: boolean } = {},
): CliPermissionPolicy {
  // Q-004 = A: Runtime 线程禁止 bypassPermissions，强制走审批与 runtimeRoot 沙箱
  const effectiveMode: ClaudePermissionMode =
    options.isRuntimeThread && mode === 'bypassPermissions' ? 'default' : mode

  switch (effectiveMode) {
    case 'plan':
      return {
        readOnlyPlan: true,
        autoApproveFileEdits: false,
        autoApproveShell: false,
        autoApproveOther: false,
        codexApprovalPolicy: 'on-request',
        codexSandboxMode: 'read-only',
        agyMode: 'plan',
      }
    case 'acceptEdits':
    case 'auto':
      return {
        readOnlyPlan: false,
        // Native review already handles safe actions. Requests that reach the
        // host still require a person unless automatic editing was explicit.
        autoApproveFileEdits: effectiveMode === 'acceptEdits',
        autoApproveShell: false,
        autoApproveOther: false,
        codexApprovalPolicy: 'on-request',
        codexSandboxMode: 'workspace-write',
        agyMode: effectiveMode === 'auto' ? 'auto' : 'accept-edits',
      }
    case 'bypassPermissions':
      return {
        readOnlyPlan: false,
        autoApproveFileEdits: true,
        autoApproveShell: true,
        autoApproveOther: true,
        codexApprovalPolicy: 'never',
        codexSandboxMode: 'danger-full-access',
        agyMode: 'auto',
      }
    case 'default':
    default:
      return {
        readOnlyPlan: false,
        autoApproveFileEdits: false,
        autoApproveShell: false,
        autoApproveOther: false,
        codexApprovalPolicy: 'on-request',
        codexSandboxMode: 'read-only',
        agyMode: 'default',
      }
  }
}

/** 常见 CLI 文件写工具名集合（用于权限分级与 Runtime 围栏归一化） */
const FILE_MUTATION_TOOL_NAMES = new Set([
  'edit',
  'write',
  'notebookedit',
  'write_file',
  'edit_file',
  'replace_file_content',
  'multi_replace_file_content',
  'write_to_file',
  'apply_patch',
  'patch_file',
  'file_write',
  'file_edit',
  'create_file',
  'delete_file',
  'delete',
  'move',
  'replace',
  'fs_write',
  'str_replace_editor',
])

const SHELL_TOOL_NAMES = new Set([
  'bash',
  'shell',
  'run_command',
  'exec',
  'execute',
  'command',
  'terminal',
  'execute_command',
  'powershell',
  'pwsh',
  'run_shell_command',
  'local_shell',
  'commandexecution',
])

export function isFileMutationToolName(toolName: string): boolean {
  const normalized = toolName.trim().toLowerCase()
  if (!normalized) return false
  if (FILE_MUTATION_TOOL_NAMES.has(normalized)) return true
  return (
    normalized.includes('file_change') ||
    normalized.includes('filechange') ||
    normalized.includes('apply_patch') ||
    normalized.includes('write_file') ||
    normalized.includes('edit_file')
  )
}

export function isShellToolName(toolName: string): boolean {
  const normalized = toolName.trim().toLowerCase()
  if (!normalized) return false
  if (SHELL_TOOL_NAMES.has(normalized)) return true
  return (
    normalized.includes('shell') ||
    normalized.includes('bash') ||
    normalized.includes('command_execution') ||
    normalized.includes('commandexecution') ||
    normalized.includes('exec_command')
  )
}
