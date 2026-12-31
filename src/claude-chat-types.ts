/**
 * Claude 聊天与 Agent 相关的共享类型（渲染进程与 Electron 主进程通过 IPC 交换）。
 * Shared types for Claude chat and Agent payloads exchanged via IPC (renderer ↔ Electron main).
 */

// --- Multi-backend Agent contracts / 多 Agent 后端契约 ---

/** 支持的 Agent 后端标识 / Supported Agent backend identifier */
export type AgentBackendId = 'claude-code' | 'codex' | 'antigravity' | 'deepseek-harness' | (string & {})

/** CLI 类 Agent 后端标识 / CLI-based Agent backend identifier */
export type CliAgentBackendId = 'claude-code' | 'codex' | 'antigravity' | 'deepseek-harness'

/** 默认 Agent 后端（存量数据省略 backendId 时的回退值） / Default backend id for legacy snapshots */
export const DEFAULT_AGENT_BACKEND_ID: AgentBackendId = 'claude-code'

/** 本机 CLI 后端标识 / Local CLI backend ids */
export const CLI_AGENT_BACKEND_IDS: readonly CliAgentBackendId[] = ['claude-code', 'codex', 'deepseek-harness', 'antigravity'] as const

/** Agent 后端能力声明矩阵 / Capability matrix declared by each Agent backend */
export type AgentBackendCapabilities = {
  streaming: boolean
  thinking: boolean
  toolCalls: boolean
  permissionGating: boolean
  askUserQuestion: boolean
  fileDiff: boolean
  fileRewind: boolean
  sessionResume: boolean
  autoReview?: 'native' | 'native-account' | 'classifier'
  nativeCompact?: boolean
  contextUsage: boolean
  mcpServers: boolean
  images: boolean
  cancel: boolean
}

/** Agent 后端可用性探测结果 / Availability probe result for an Agent backend */
export type AgentBackendAvailability = {
  available: boolean
  executablePath?: string
  version?: string
  handshake?: 'passed' | 'failed'
  discoveredModels?: string[]
  reason?: string
}

/** 渲染进程可见的后端描述符 / Backend descriptor exposed to renderer */
export type AgentBackendDescriptor = {
  id: AgentBackendId
  displayName: string
  kind: 'cli'
  enabled: boolean
  capabilities: AgentBackendCapabilities
  availability?: AgentBackendAvailability
}

/** 单个 CLI 后端的持久化配置 / Persisted config for one CLI Agent backend */
export type CliAgentBackendConfig = {
  enabled: boolean
  /** Only included in the settings IPC response. Never persisted or treated as a successful login. */
  installed?: boolean
  /** 仅说明本机检测结果，与个人账号分开，不代表模型已回复。保存配置时丢弃。 */
  nativeAccount?: 'signedIn' | 'configured' | 'unknown'
  nativeIssue?: 'checking' | 'login' | 'connection' | 'path' | 'executable'
  /** 本机发现的公开型号，只读，不随编辑写回。 */
  discoveredModels?: string[]
  /** 本机工具公布的模型档位。仅随目录读取返回，不采信界面写入值。 */
  reasoningEfforts?: import('./reasoning-effort').EffortCatalog
  /** 留空则自动探测 PATH 与常见可执行目录 / Empty auto-detects from PATH and common bin dirs */
  executablePath: string
  defaultModel: string
  models: string[]
  extraArgs?: string[]
  /** DeepSeek Harness 等支持 profile 的 CLI 参数 / Optional profile flag (e.g. dsh --profile sdk) */
  profile?: string
  provider?: string
}

/** 独立持久化于 userData/agent-backend-settings.json 的 CLI 后端设置 / Persisted CLI backend settings */
export type CliAgentBackendSettings = {
  version: 1
  backends: Record<CliAgentBackendId, CliAgentBackendConfig>
}

/** 测试 CLI 后端连接/可用性的入参 / Input payload for testing a CLI backend */
export type CliAgentBackendTestPayload = {
  model?: string
  backendId: CliAgentBackendId
  executablePath?: string
  profile?: string
  provider?: string
}

/** 测试 CLI 后端可用性的结果 / Availability test result for a CLI backend */
export type CliAgentBackendTestResult = AgentBackendAvailability & {
  backendId: CliAgentBackendId
}

// --- Submit payload & attachments / 提交载荷与附件 ---

/** 用户发送对话的载荷 / Payload when submitting a user chat message */
export type ClaudeChatSubmitPayload = {
  text: string
  /** 本次选中的资料 ID。主进程还需独立判定当前对话是否允许查阅。 */
  libraryRefs?: import('./library-contract').LibraryRef[]
  /** Main-authoritative project identity used by the Project Chat broker. */
  projectId?: string
  /** Main-only capability bit. Legacy/main-window chat payloads are stripped of it. */
  projectRuntimePrompt?: boolean
  /** Main-only. Run in the project application builder instead of the website Runtime. */
  projectApp?: boolean
  /** Derived by the project broker from the workspace record, never from a renderer request. */
  additionalDirectories?: string[]
  offlineDirectoryCount?: number
  attachments?: ClaudeChatAttachment[]
  threadId?: string
  /** 本次请求使用的线程级模型选择 / Per-thread model pick for this request */
  modelPick?: ChatModelPick
  /** 切换模型或重建 session 时注入的精简历史上下文 / Condensed history when handing context to a fresh session */
  handoffContext?: string
  /** 仅当恢复失败且没有输出时，由适配器在重建会话时使用。 */
  retryHandoffContext?: string
  /** 仅主进程构造，供恢复既有会话时补入最近的公开群聊。 */
  discussionDelta?: string
  /** Group and child threads must not contribute to project handoffs. */
  privateAudience?: boolean
  /** 特殊提示词通道；普通聊天省略 / Special prompt channel; omitted for normal chat */
  promptMode?: 'home-plugin-customization' | 'home-plugin-card-customization' | 'home-plugin-task-run'
  /**
   * 可选 Agent Mode 覆盖；任务执行可临时注入 TODO 开关而不改全局设置。
   * Optional Agent Mode override for task execution without mutating global settings.
   */
  agentModeSettingsOverride?: Partial<{
    enabled: boolean
    todoEnabled: boolean
  }>
  /**
   * 上次 本机工具会话 ID（chatState 持久化）；主进程重启后可恢复同一会话；若已有活跃 session 则忽略。
   * Last CLI session id (persisted in chatState); resumes after main restart; ignored if session already active.
   */
  sessionId?: string
  /** 产生该 sessionId 的后端标识（缺省视为 'claude-code'），用于跨重启切后端时安全失效旧会话 / Backend id that owns sessionId */
  sessionBackendId?: AgentBackendId
  /** 工作区项目绝对路径；省略则回退应用根目录 / Absolute cwd for the workspace project; falls back to app root */
  cwd?: string
  permissionMode?: ClaudePermissionMode
}

/** 附件种类：文本或图片 / Attachment kind: text or image */
export type ClaudeChatAttachmentKind = 'text' | 'image'

/** 单个聊天附件的元数据与可选内联内容 / Chat attachment metadata plus optional inline payload */
export type ClaudeChatAttachment = {
  id: string
  kind: ClaudeChatAttachmentKind
  name: string
  path: string
  mimeType: string
  size: number
  /** 文本正文（仅送主进程/Agent，勿长期持久化）/ Text body for main/agent only; avoid persisting long-term */
  text?: string
  /** 图片 base64（仅送主进程/Agent）/ Image base64 for main/agent only */
  base64?: string
  /** UI 短预览 / Short preview for UI */
  preview?: string
  /** UI data URL 缩略图 / Data URL thumbnail for UI */
  dataUrl?: string
}

/** 被跳过附件的原因说明 / Reason an attachment was skipped */
export type ClaudeChatAttachmentSkipped = {
  name: string
  path: string
  reason: string
}

/** 附件选择器结果：成功含列表或失败信息 / Attachment picker outcome: success list or error */
export type ClaudeChatAttachmentPickerResult =
  | {
      ok: true
      attachments: ClaudeChatAttachment[]
      skipped: ClaudeChatAttachmentSkipped[]
    }
  | {
      ok: false
      message: string
    }

/** Claude Agent 权限模式 / Claude Agent permission mode */
export type ClaudePermissionMode = 'plan' | 'auto' | 'default' | 'acceptEdits' | 'bypassPermissions'

// --- User prompts & permission responses / 用户问答与权限应答 ---

/** Agent 询问用户的单个选项 / Single option for an agent ask-user prompt */
export type ClaudeAskUserQuestionOption = {
  label: string
  description: string
  preview?: string
}

/** Agent 向用户提出的问题块 / Agent question block shown to the user */
export type ClaudeAskUserQuestion = {
  question: string
  header: string
  options: ClaudeAskUserQuestionOption[]
  multiSelect: boolean
}

/** 用户对权限请求或问答的响应载荷 / User response payload for permission or ask-user flows */
export type ClaudePermissionResponsePayload =
  | {
      permissionRequestId: string
      behavior: 'allow'
      updatedInput?: Record<string, unknown>
    }
  | {
      permissionRequestId: string
      behavior: 'deny'
      message?: string
    }

// --- Agent context catalog / Agent 上下文目录 ---

/** 上下文条目作用域：用户级或项目级 / Context entry scope: user or project */
export type AgentContextScope = 'user' | 'project'

/** 上下文来源标记（CLI 目录约定）/ Context origin marker for CLI directories */
export type AgentContextSource = 'claude' | 'agents' | 'agentos'

/** Slash 命令种类：技能或命令 / Slash entry kind: skill or command */
export type AgentContextSlashKind = 'skill' | 'command'

/** Slash 技能/命令在 UI 与插入文本中的表示 / Slash skill/command representation for UI and insertion */
export type AgentContextSlashItem = {
  kind: AgentContextSlashKind
  name: string
  command: string
  title: string
  description: string
  argumentHint: string
  path: string
  relativePath: string
  scope: AgentContextScope
  source: AgentContextSource
  native: boolean
}

/** Agent 定义条目（子 agent）/ Sub-agent definition entry */
export type AgentContextAgentItem = {
  kind: 'agent'
  name: string
  description: string
  path: string
  relativePath: string
  scope: AgentContextScope
  source: AgentContextSource
  native: boolean
  model?: string
  tools: string[]
}

/** 指令文件（AGENTS 等）及其加载方式 / Instruction file (e.g. AGENTS) and load mode */
export type AgentInstructionFile = {
  name: string
  path: string
  relativePath: string
  scope: AgentContextScope
  source: AgentContextSource
  loadMode: 'cli' | 'host'
}

/** 扫描成功的上下文目录快照 / Successful scanned agent context catalog */
export type AgentContextCatalog = {
  ok: true
  rootPath: string
  skills: AgentContextSlashItem[]
  agents: AgentContextAgentItem[]
  instructionFiles: AgentInstructionFile[]
}

/** 上下文扫描结果：成功目录或错误 / Agent context scan result: catalog or error */
export type AgentContextResult =
  | AgentContextCatalog
  | {
      ok: false
      rootPath: string
      message: string
    }

// --- Project file search / 项目内文件搜索 ---

/** 搜索结果的单个文件或目录项 / Single file or directory hit from project search */
export type ProjectFileSearchItem = {
  folderId?: string
  folderLabel?: string
  label: string
  path: string
  relativePath: string
  type: 'directory' | 'file'
}

/** 项目文件搜索结果：列表或错误 / Project file search outcome: items or error */
export type ProjectFileSearchResult =
  | {
      ok: true
      rootPath: string
      items: ProjectFileSearchItem[]
      partial?: true
    }
  | {
      ok: false
      rootPath: string
      message: string
    }

// --- Chat history search / 聊天历史搜索 ---

/** 历史搜索索引中的文档类型 / Document kind stored in the chat-history search index */
export type ChatHistorySearchDocumentKind = 'activity' | 'message' | 'thread' | 'tool'

/** 历史消息搜索选项 / Chat-history search options */
export type ChatHistorySearchOptions = {
  includeArchived?: boolean
  limit?: number
}

/** 单条历史搜索命中 / Single chat-history search hit */
export type ChatHistorySearchItem = {
  id: string
  documentKind: ChatHistorySearchDocumentKind
  projectId: string
  threadId: string
  itemId?: string
  role?: 'assistant' | 'user'
  threadTitle: string
  title: string
  subtitle: string
  snippet: string
  body: string
  updatedAt: number
  archivedAt?: number
  score: number
  metadata: Record<string, unknown>
}

/** 历史消息搜索结果 / Chat-history search outcome */
export type ChatHistorySearchResult =
  | {
      ok: true
      projectId: string
      items: ChatHistorySearchItem[]
    }
  | {
      ok: false
      projectId: string
      message: string
    }

// --- AgentOS knowledge search / AgentOS 知识搜索 ---

/** 知识搜索项目输入 / Project input for knowledge search */
export type AgentKnowledgeSearchProject = {
  id: string
  name: string
  path: string
}

/** 知识搜索文档类型 / Knowledge search document kind */
export type AgentKnowledgeSearchKind = 'agent' | 'command' | 'home-plugin' | 'memory' | 'skill' | 'task'

/** 知识搜索选项 / Knowledge search options */
export type AgentKnowledgeSearchOptions = {
  limit?: number
  kinds?: AgentKnowledgeSearchKind[]
  recentDays?: number
}

/** 单条知识搜索命中 / Single knowledge search hit */
export type AgentKnowledgeSearchItem = {
  id: string
  kind: AgentKnowledgeSearchKind
  projectId: string
  projectName: string
  projectPath: string
  title: string
  subtitle: string
  body: string
  snippet: string
  path?: string
  relativePath?: string
  command?: string
  threadId?: string
  slug?: string
  scope?: AgentContextScope
  source?: AgentContextSource
  score: number
  updatedAt?: number
  metadata: Record<string, unknown>
}

/** 知识搜索结果 / Knowledge search outcome */
export type AgentKnowledgeSearchResult =
  | {
      ok: true
      items: AgentKnowledgeSearchItem[]
    }
  | {
      ok: false
      message: string
    }

// --- Claude Agent settings / Claude Agent 设置 ---

/** 配置来源：应用设置或环境变量 / Config origin: persisted settings or environment */
export type ClaudeAgentConfigSource = 'settings' | 'env'

/** 模型厂商鉴权写入方式 / How a provider credential is exposed to Claude-compatible runtimes */
export type ClaudeAgentProviderAuthMode = 'apiKey' | 'authToken'

export type ModelProtocol = 'anthropic' | 'responses' | 'chat'
export type SharedModel = { id: string; protocols: ModelProtocol[]; supportsImages: boolean }
export type ModelProbeFailure = { id: string; protocol: ModelProtocol; status?: number; reason: 'network' | 'timeout' | 'invalid' | 'http' }

/** 单个模型提供商的配置块 / Per-provider Claude/agent configuration block */
export type ClaudeAgentModelProvider = {
  /** 缺省为旧的 Claude 配置。显式列表只包含用户勾选且接口验证通过的型号。 */
  protocol?: ModelProtocol | 'both'
  responsesBaseUrl?: string
  sharedModels?: SharedModel[]
  /** 用户取消勾选的已验证型号。仅供本机编辑，不参与模型目录、匹配或请求。 */
  unselectedModels?: SharedModel[]
  id: string
  presetId: string
  name: string
  apiKeyUrl: string
  authMode: ClaudeAgentProviderAuthMode
  /** 已保存密钥仅存在主进程，空输入时沿用；手动清除将此值设为 false。 */
  hasStoredCredential?: boolean
  apiKey: string
  authToken: string
  baseUrl: string
  model: string
  modelSupportsImages: boolean
  defaultHaikuModel: string
  defaultHaikuSupportsImages: boolean
  defaultOpusModel: string
  defaultOpusSupportsImages: boolean
  defaultSonnetModel: string
  defaultSonnetSupportsImages: boolean
}

/** 全量 Agent 设置（多提供商）/ Full agent settings including multiple providers */
export type ClaudeAgentSettings = {
  configSource: ClaudeAgentConfigSource
  activeProviderId: string
  /** 覆盖主 Model 的实际请求 ID（须匹配档位映射）；空则用语义主模型 / Overrides primary model id (must match tier mapping); empty uses semantic primary */
  activeAnthropicModel: string
  providers: ClaudeAgentModelProvider[]
}

/** 当前选用的提供商与模型（聊天 UI）/ Active provider/model pick from chat UI */
export type ActiveChatPickPayload = {
  backendId?: AgentBackendId
  providerId: string
  /** 省略或空表示主模型；显式等于主模型时也归并为空 / Omit or empty uses primary model; explicit primary collapses to empty too */
  anthropicModel?: string | null
}

/** 线程或 Skill 绑定的实际模型选择 / Concrete provider + model pick for a thread or Skill */
export type ChatModelPick = {
  reasoningEffort?: import('./reasoning-effort').ReasoningEffort
  /** 后端引擎标识；省略视为 'claude-code' / Agent backend id; omitted defaults to 'claude-code' */
  backendId?: AgentBackendId
  providerId: string
  anthropicModel: string
}

/** 环境变量侧 Agent 配置快照（脱敏标志）/ Env-side agent snapshot with presence flags */
export type ClaudeAgentEnvSnapshot = {
  hasApiKey: boolean
  hasAuthToken: boolean
  baseUrl: string
  model: string
  supportsImages: boolean
  defaultHaikuModel: string
  defaultOpusModel: string
  defaultSonnetModel: string
}

/** 设置与环境快照的组合视图 / Combined settings + env snapshot for UI */
export type ClaudeAgentSettingsSnapshot = {
  settings: ClaudeAgentSettings
  env: ClaudeAgentEnvSnapshot
}

/** 主进程解析后的最终请求配置 / Fully resolved config used by the main-process runner */
export type ClaudeAgentResolvedConfig = {
  native?: boolean
  shared?: boolean
  configSource: ClaudeAgentConfigSource
  apiKey: string
  authToken: string
  baseUrl: string
  model: string
  supportsImages: boolean
  defaultHaikuModel: string
  defaultOpusModel: string
  defaultSonnetModel: string
}

/** 设置页测试单个模型厂商连接的结果 / Connection test result for a single provider row */
export type ClaudeAgentProviderTestResult = {
  models?: SharedModel[]
  failures?: ModelProbeFailure[]
  ok: boolean
  message: string
  status?: number
}

/** 提交对话后主进程返回的请求 ID / Request id returned after submitting a chat turn */
export type ClaudeChatSubmitResult = {
  requestId: string
}

/** 状态面板请求：按线程读取脱敏运行态 / Status panel request for a redacted thread runtime snapshot */
export type ClaudeAgentStatusRequest = {
  threadId?: string
  sessionId?: string
  modelPick?: ChatModelPick
  cwd?: string
  refresh?: boolean
}

/** 状态面板健康度 / Health indicator shown by the local Agent status panel */
export type ClaudeAgentStatusHealth = 'unconfigured' | 'idle' | 'running' | 'ready' | 'partial' | 'error'

/** MCP 连接摘要 / Redacted MCP connection summary */
export type ClaudeAgentStatusMcpServer = {
  configSignature?: string
  checkedAt?: string
  name: string
  status: string
  error?: string
  toolCount?: number
}

/** 单模型用量摘要 / Per-model usage summary */
export type ClaudeAgentStatusModelUsage = {
  model: string
  inputTokens: number
  outputTokens: number
  cacheReadInputTokens: number
  cacheCreationInputTokens: number
  costUsd: number
  contextWindow: number
}

/** 最近一次 Agent 轮次用量 / Last Agent turn usage summary */
export type ClaudeAgentStatusUsage = {
  costUsd: number
  durationMs: number
  numTurns: number
  models: ClaudeAgentStatusModelUsage[]
}

/** `/context` 同源的上下文占用摘要 / Context-window usage summary from the same source as `/context` */
export type ClaudeAgentStatusContextUsage = {
  model: string
  totalTokens: number
  maxTokens: number
  rawMaxTokens: number
  percentage: number
  autoCompactThreshold?: number
  isAutoCompactEnabled: boolean
  categories: {
    name: string
    tokens: number
    color: string
    isDeferred?: boolean
  }[]
  slashCommands?: {
    totalCommands: number
    includedCommands: number
    tokens: number
  }
  skills?: {
    totalSkills: number
    includedSkills: number
    tokens: number
  }
  apiUsage?: {
    inputTokens: number
    outputTokens: number
    cacheCreationInputTokens: number
    cacheReadInputTokens: number
  }
}

/** 状态面板快照：不包含凭据原文 / Status panel snapshot without credential secrets */
export type ClaudeAgentStatusSnapshot = {
  threadId: string
  backendId?: AgentBackendId
  backendDisplayName?: string
  backendVersion?: string
  capabilities?: AgentBackendCapabilities
  health: ClaudeAgentStatusHealth
  active: boolean
  requestId?: string
  sessionId?: string
  cwd?: string
  configSource: ClaudeAgentConfigSource
  authentication: 'api-key' | 'auth-token' | 'missing' | 'unverified'
  route: 'anthropic-default' | 'custom-gateway' | 'cli'
  baseUrl: string
  endpointHost: string
  configuredModel: string
  reportedModel: string
  claudeCodeVersion: string
  apiKeySource: string
  permissionMode: string
  tools?: string[]
  skills?: string[]
  slashCommands?: string[]
  agents?: string[]
  mcpServers?: ClaudeAgentStatusMcpServer[]
  plugins?: string[]
  contextUsage?: ClaudeAgentStatusContextUsage
  lastUsage?: ClaudeAgentStatusUsage
  lastError?: string
  updatedAt?: number
}

/** Agent 活动条的状态 / Status for inline agent activity rows */
export type ClaudeChatActivityStatus = 'running' | 'done' | 'error' | 'info'

/** 上下文压缩来源 / Context compaction trigger source */
export type ClaudeContextCompactionTrigger = 'manual' | 'auto' | 'unknown'

/** 上下文压缩状态 / Context compaction lifecycle status */
export type ClaudeContextCompactionStatus = 'running' | 'done' | 'error'

/** Claude Task 工具状态 / Status values from Claude Task tools */
export type ClaudeTaskStatus = 'pending' | 'in_progress' | 'completed' | 'deleted'

/** Task 工具返回或更新的单个任务快照 / Single task snapshot from Task tools */
export type ClaudeTaskSnapshot = {
  taskId: string
  subject: string
  description?: string
  activeForm?: string
  status?: ClaudeTaskStatus
  owner?: string
  blocks?: string[]
  blockedBy?: string[]
  metadata?: Record<string, unknown>
}

// --- File diffs & rewind / 文件 diff 与回滚 ---

/** 单行 diff 类型 / Single rendered diff line kind */
export type ClaudeFileDiffLineKind = 'context' | 'add' | 'delete'

/** 单行 diff，含旧/新文件行号 / Single diff line with old/new line numbers */
export type ClaudeFileDiffLine = {
  kind: ClaudeFileDiffLineKind
  content: string
  oldLineNumber?: number
  newLineNumber?: number
}

/** 单个 diff hunk / Single diff hunk */
export type ClaudeFileDiffHunk = {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: ClaudeFileDiffLine[]
}

/** 文件变更状态 / File change status */
export type ClaudeFileDiffFileStatus = 'added' | 'modified' | 'deleted' | 'unknown'

/** 单文件 diff 快照 / Single-file diff snapshot */
export type ClaudeFileDiffFile = {
  path: string
  relativePath: string
  status: ClaudeFileDiffFileStatus
  additions: number
  deletions: number
  hunks: ClaudeFileDiffHunk[]
  truncated?: boolean
}

/** 文件变更卡状态 / File change card status */
export type ClaudeFileChangeSetStatus = 'captured' | 'reviewed' | 'reverted' | 'error'

/** 请求回滚文件变更 / Request to rewind file changes */
export type ClaudeFileRewindPayload = {
  requestId?: string
  threadId?: string
  modelPick?: ChatModelPick
  changeSetId?: string
  checkpointId: string
  cwd?: string
  /** Main-only durable session restore for broker rewind; Project Chat renderer never supplies this. */
  sessionId?: string
}

/** 回滚文件变更的结果 / Result of rewinding file changes */
export type ClaudeFileRewindResult = {
  ok: boolean
  changeSetId?: string
  message?: string
  filesChanged?: string[]
  insertions?: number
  deletions?: number
}

// --- Streaming events & API surface / 流式事件与 API ---

// 子代理沿用主流程的内容事件，但不能携带会话切换、授权或主请求终态。
export type ChatStepEvent =
  | {
      type: 'assistant_delta'
      requestId: string
      messageId: string
      blockId?: string
      text: string
    }
  | {
      type: 'thinking_start'
      requestId: string
      thinkingId: string
      title: string
      summary?: boolean
    }
  | {
      type: 'thinking_delta'
      requestId: string
      thinkingId: string
      text: string
    }
  | {
      type: 'thinking_done'
      content?: string
      durationMs?: number
      requestId: string
      thinkingId: string
    }
  | {
      type: 'tool_start'
      requestId: string
      toolUseId: string
      name: string
      inputPreview: string
    }
  | {
      type: 'tool_update'
      permissionOnly?: true
      requestId: string
      toolUseId: string
      inputPreview?: string
      detail?: string
      output?: string
      name?: string
    }
  | {
      type: 'tool_done'
      permissionOnly?: true
      permissionRequestId?: string
      requestId: string
      toolUseId: string
      status: 'done' | 'error' | 'denied' | 'cancelled'
      durationMs?: number
      detail?: string
      output?: string
      name?: string
    }

export type SubagentEvent = {
  type: 'subagent'
  requestId: string
  agentKey: string
  parentKey?: string
  title?: string
  task?: string
  status?: 'running' | 'done' | 'error' | 'cancelled' | 'unavailable'
  result?: string
  summaryOnly?: boolean
  step?: ChatStepEvent
}

/** 单条聊天事件（含可选线程归属）/ Single streamed chat event with optional thread id */
export type ClaudeChatEvent = ClaudeChatEventBase & {
  /** 事件所属线程；旧负载可能缺省，UI 回退到 request 映射 / Owning thread; legacy events omit and UI maps by request */
  threadId?: string
}

/** 聊天事件判别联合（CLI → UI）/ Discriminated union of CLI→UI chat events */
export type ClaudeChatEventBase =
  | {
      type: 'session_start'
      requestId: string
      sessionId: string
      backendId?: AgentBackendId
      model: string
      cwd: string
      tools: string[]
      skills: string[]
      slashCommands: string[]
      agents: string[]
      mcpServers: { name: string; status: string }[]
      permissionMode: string
      plugins: string[]
    }
  | ChatStepEvent
  | SubagentEvent
  | {
      type: 'task_create'
      requestId: string
      toolUseId: string
      taskId?: string
      subject: string
      description?: string
      activeForm?: string
      metadata?: Record<string, unknown>
    }
  | {
      type: 'task_update'
      requestId: string
      toolUseId: string
      taskId: string
      status?: ClaudeTaskStatus
      subject?: string
      description?: string
      activeForm?: string
      owner?: string
      blocks?: string[]
      blockedBy?: string[]
      metadata?: Record<string, unknown>
    }
  | {
      type: 'task_list'
      requestId: string
      toolUseId: string
      tasks: ClaudeTaskSnapshot[]
    }
  | {
      type: 'ask_user_question'
      requestId: string
      permissionRequestId: string
      toolUseId: string
      questions: ClaudeAskUserQuestion[]
    }
  | {
      type: 'permission_request'
      requestId: string
      permissionRequestId: string
      toolUseId: string
      toolName: string
      title: string
      displayName: string
      description: string
      inputPreview: string
    }
  | {
      type: 'agent_activity'
      requestId: string
      activityId: string
      title: string
      status: ClaudeChatActivityStatus
      detail?: string
      preview?: string
    }
  | {
      type: 'context_compaction'
      requestId: string
      compactionId: string
      status: ClaudeContextCompactionStatus
      trigger?: ClaudeContextCompactionTrigger
      preTokens?: number
      postTokens?: number
      durationMs?: number
      preservedMessageCount?: number
      summary?: string
      error?: string
    }
  | {
      type: 'file_diff'
      requestId: string
      changeSetId: string
      /** 本轮完整快照会替换先前的文件集合，空快照撤销全部可见变更。其它工具默认增量合并。 */
      replaceFiles?: boolean
      checkpointId?: string
      backendId?: AgentBackendId
      rewindable?: boolean
      files: ClaudeFileDiffFile[]
    }
  | {
      type: 'file_rewind_result'
      requestId: string
      changeSetId?: string
      status: 'reverted' | 'error'
      detail?: string
    }
  | {
      type: 'result'
      requestId: string
      sessionId: string
      result: string
      finalBlockId?: string
      compactSummary?: string
      costUsd?: number
      durationMs?: number
    }
  | {
      type: 'error'
      requestId: string
      code: string
      message: string
    }
  | {
      type: 'cancelled'
      requestId: string
    }

/** 聊天事件订阅回调 / Subscriber callback for chat events */
export type ClaudeChatEventHandler = (event: ClaudeChatEvent) => void

/** 预加载暴露给渲染进程的聊天 API 形状 / Chat API shape exposed via preload to renderer */
export type ClaudeChatAPI = {
  submit(payload: ClaudeChatSubmitPayload): Promise<ClaudeChatSubmitResult>
  cancel(requestId?: string): Promise<void>
  newThread(threadId?: string): Promise<void>
  getStatus(payload?: ClaudeAgentStatusRequest): Promise<ClaudeAgentStatusSnapshot>
  answerPermissionRequest(payload: ClaudePermissionResponsePayload): Promise<void>
  rewindFiles(payload: ClaudeFileRewindPayload): Promise<ClaudeFileRewindResult>
  providerImpact?(id: string): Promise<{projects: string[]; threads: number; skills: number}>
  getSettings(): Promise<ClaudeAgentSettingsSnapshot>
  saveSettings(settings: ClaudeAgentSettings): Promise<ClaudeAgentSettingsSnapshot>
  testProvider(provider: ClaudeAgentModelProvider & {discoverModels?: boolean}, requestId?: string): Promise<ClaudeAgentProviderTestResult>
  cancelProviderTest?(requestId: string): void
  setActiveChatPick(payload: ActiveChatPickPayload): Promise<ClaudeAgentSettingsSnapshot>
  listBackends?(): Promise<AgentBackendDescriptor[]>
  getBackendSettings?(): Promise<CliAgentBackendSettings>
  saveBackendSettings?(settings: CliAgentBackendSettings, changes?: CliAgentBackendId[]): Promise<CliAgentBackendSettings>
  manageTools?(command: import('./cli-tools').ToolCommand): Promise<import('./cli-tools').ToolsSnapshot>
  onToolsChanged?(handler: (snapshot: import('./cli-tools').ToolsSnapshot) => void): () => void
  testBackend?(payload: CliAgentBackendTestPayload): Promise<CliAgentBackendTestResult>
  onEvent(handler: ClaudeChatEventHandler): () => void
}
