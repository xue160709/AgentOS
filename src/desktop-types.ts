/**
 * 桌面端偏好与 Agent Mode 相关共享类型（渲染进程与主进程对齐）。
 * Desktop preference and Agent Mode shared types aligned across renderer and main.
 */

import type { ChatModelPick, ClaudePermissionMode } from './claude-chat-types'
export type LocalAppInspectResult =
  | {
      ok: true
      rootPath: string
      canonicalRoot: string
      name: string
      hasLockfile: boolean
      lockfilePath?: string
      lockDigest?: string
      nodeModulesPresent: boolean
    }
  | {
      ok: false
      rootPath: string
      code: 'invalid-root' | 'path-missing' | 'package-json-missing' | 'standalone-html' | 'package-json-invalid' | 'dev-script-missing'
      message: string
    }

/** UI 文本语言；与会话偏好一致并由主进程写入模板 / UI text locale; matches session prefs and main-process templates */
export type AppUiLocale = 'zh' | 'en'

/** Electron 偏好：托盘、登录启动与语言（持久化 userData）/ Electron prefs: tray, login item, locale (persisted userData) */
export type DesktopPreferences = {
  voiceShortcut?: import('./voice-shortcuts').VoiceShortcut
  /** Computed at runtime and never persisted. */
  voiceShortcutAvailable?: boolean
  closeToTray: boolean
  openAtLogin: boolean
  /** 界面整体暖色叠层 / Warm interface overlay */
  eyeComfortMode: boolean
  /** 缺省或未识别时按 zh 处理 / Defaults to zh when missing or unknown */
  locale?: AppUiLocale
  /** Omission means the Main-owned Project Chat preference has not been initialized yet. */
  chatPermissionMode?: ClaudePermissionMode
}

/** 托盘菜单动作（与 IPC 载荷一致）/ Tray menu action matching IPC payloads */
export type TrayMenuAction = 'new-thread' | 'open-project'

/** Project file watcher notification; renderer decides whether to reload visible file trees. */
export type ProjectFilesChangedEvent = {
  rootPath: string
  relativePath?: string
}

/** Result returned when the renderer subscribes to project file changes. */
export type ProjectFileWatchResult =
  | {
      ok: true
      rootPath: string
    }
  | {
      ok: false
      rootPath: string
      message: string
    }

/** Apple Speech helper lifecycle exposed to the renderer / 暴露给渲染层的 Apple 语音状态 */
export type SpeechRecognitionStatus =
  | 'unsupported'
  | 'idle'
  | 'starting'
  | 'requesting_permission'
  | 'listening'
  | 'transcribing'
  | 'error'

/** Renderer command result for native speech recognition / 原生语音命令结果 */
export type SpeechRecognitionCommandResult =
  | {
      ok: true
      status: SpeechRecognitionStatus
      generation?: number
    }
  | {
      ok: false
      status: SpeechRecognitionStatus
      message: string
      generation?: number
    }

/** Current native speech recognizer snapshot / 原生语音识别当前快照 */
export type SpeechRecognitionSnapshot = {
  supported: boolean
  status: SpeechRecognitionStatus
  generation?: number
}

export type SpeechRecognitionConsumer = 'composer' | 'voice-command'

/** Streaming events from the Apple Speech helper / Apple 语音 helper 事件流 */
export type SpeechRecognitionEvent =
  | {
      type: 'status'
      status: SpeechRecognitionStatus
      locale?: string
      supportsOnDevice?: boolean
      requiresOnDevice?: boolean
      generation?: number
    }
  | {
      type: 'partial'
      text: string
      generation?: number
    }
  | {
      type: 'final'
      captureId?: string
      text: string
      generation?: number
    }
  | {
      type: 'error'
      code: string
      message: string
      generation?: number
    }

// A string is an exact catalog ID. Null refuses dispatch, undefined lets
// independent legacy rules try. Descriptions are inert local answers only.
export type OmniDirectoryResult = string | { purpose: string } | null | undefined

export type OmniIntentResolveResult =
  | {
      ok: true
      content: string
    }
  | {
      ok: false
      code: 'provider_unconfigured' | 'intent_failed'
      message: string
    }

export type SystemOpenAppResult =
  | {
      ok: true
      appName: string
      message: string
    }
  | {
      ok: false
      appName: string
      message: string
    }

export type VoiceCommandMode = 'auto' | 'command' | 'chat'

export type VoiceWindowContext = {
  token: string
  project: string
  thread: string | null
}

export type VoiceCommandSubmitRequest = {
  contextToken?: string
  captureId?: string
  /** 编辑只能撤销本次录音的导航纠错资格。 */
  transcriptEdited?: true
  id?: string
  utterance: string
  mode?: VoiceCommandMode
}

export type VoiceCommandRequestEvent = {
  contextToken?: string
  live?: boolean
  captureId?: string
  id: string
  utterance: string
  mode: VoiceCommandMode
  source: 'voice-window'
}

export type VoiceCommandResponseAction = 'confirm' | 'cancel' | 'choose'

export type VoiceCommandResponseRequest = {
  step?: number
  id: string
  action: VoiceCommandResponseAction
  candidateId?: string
}

export type VoiceCommandSubmitResult =
  | {
      ok: true
      id: string
    }
  | {
      ok: false
      message: string
    }

export type VoiceCommandExecutionStatus =
  | 'success'
  | 'failed'
  | 'unsupported'
  | 'needs_confirmation'
  | 'needs_clarification'

export type VoiceCommandExecutionResult = {
  step?: number
  id: string
  status: VoiceCommandExecutionStatus
  message: string
  candidates?: Array<{ id: string; label: string }>
}

/** 预览只暴露生成的差异，原文件及撤回依据始终留在主进程。 */
export type AgentModeFileChange = {
  relativePath: string
  directory: boolean
  action: 'create' | 'append' | 'keep' | 'remove' | 'restore'
  diff?: string
  reason?: 'edited' | 'nonempty' | 'missing' | 'unsafe'
  result?: 'done' | 'failed' | 'pending' | 'partial'
}

export type AgentModeFileCommand =
  | { type: 'preview'; intent: 'enable' | 'undo' }
  | { type: 'confirm' | 'cancel'; token: string }
  | { type: 'disable' }

export type AgentModeFilesResult =
  | { ok: true; type: 'preview'; token: string; rootPath: string; files: AgentModeFileChange[]; pendingUndo: boolean }
  | { ok: true; type: 'applied'; enabled: boolean; todoEnabled: boolean; files: AgentModeFileChange[] }
  | { ok: true; type: 'canceled' }
  | { ok: false; code: 'project' | 'stale' | 'unsafe' | 'read' | 'write' | 'settings'; files: AgentModeFileChange[]; path?: string; pendingUndo?: boolean }

/** Agent Mode 项目级 MCP 连接传输类型 / Project-level MCP server transport type */
export type AgentMcpServerTransport = 'stdio' | 'http' | 'sse'

/** Agent Mode 项目级 MCP 服务配置（脱敏、可持久化）/ Persisted project-level MCP server config */
export type AgentMcpServerConfig = {
  /** Main-owned ID survives renames. Missing projectPaths means all projects (legacy default). */
  id?: string
  projectPaths?: string[]
  projectOverrides?: Record<string, boolean>
  configSignature?: string
  credentialVersion?: string
  signedIn?: boolean
  authFailed?: boolean
  requiresLogin?: boolean
  name: string
  enabled: boolean
  transport: AgentMcpServerTransport
  command: string
  args: string[]
  env: Record<string, string>
  cwd: string
  url: string
  headers: Record<string, string>
  alwaysLoad: boolean
}

export type AgentMcpServerProbeStatus = 'connected' | 'failed' | 'needs-auth' | 'pending' | 'disabled'

export type AgentMcpToolDescriptor = {
  name: string
  description?: string
  annotations?: {
    readOnly?: boolean
    destructive?: boolean
    openWorld?: boolean
  }
}

export type McpIssue = 'auth' | 'env' | 'command' | 'directory' | 'timeout' | 'cancelled' | 'address' | 'network' | 'protocol' | 'storage'

export type AgentMcpServerProbeSnapshot = {
  issue?: McpIssue
  serverName: string
  status: AgentMcpServerProbeStatus
  checkedAt: string
  configSignature: string
  serverInfo?: {
    name: string
    version?: string
  }
  tools: AgentMcpToolDescriptor[]
  error?: string
}

export type AgentMcpServerProbeCache = Record<string, AgentMcpServerProbeSnapshot>

export type McpAction = 'login' | 'logout' | 'example'
export type McpExampleItem = { title:string; detail?:string; url?:string }
export type McpActionResult = { ok:true; output?:McpExampleItem[] } | { ok:false; message:string; issue?:McpIssue }

export type AgentMcpServerProbeResult =
  | {
      ok: true
      snapshot: AgentMcpServerProbeSnapshot
    }
  | {
      ok: false
      snapshot?: AgentMcpServerProbeSnapshot
      message: string
    }

/** MCP tool permission policy stored at project scope / 项目级 MCP tool 权限策略 */
export type AgentMcpToolPolicy = 'ask' | 'allow' | 'deny'

export type AgentMcpToolPolicies = Record<string, AgentMcpToolPolicy>

/** Per-project enablement override for globally defined MCP servers. */
export type AgentMcpServerOverrides = Record<string, { enabled: boolean }>

/** Agent Mode 项目级开关与身份文案 / Project-level Agent Mode toggles and identity copy */
export type AgentModeProjectSettings = {
  enabled: boolean
  todoEnabled: boolean
  user: string
  identity: string
  projectModelPick?: ChatModelPick
  skillModelOverrides: Record<string, ChatModelPick>
  mcpRevision?: string
  /** Effective globally-defined MCP servers visible to this project. */
  mcpServers: AgentMcpServerConfig[]
  /** Project-local enabled overrides by MCP server name. */
  mcpServerOverrides: AgentMcpServerOverrides
  mcpToolPolicies: AgentMcpToolPolicies
  /** Cached global MCP connection tests, keyed by global server name. */
  mcpServerProbeCache: AgentMcpServerProbeCache
}

export type AgentMcpGlobalSettings = {
  revision?: string
  mcpServers: AgentMcpServerConfig[]
  mcpServerProbeCache: AgentMcpServerProbeCache
}

export type AgentMcpGlobalSettingsResult =
  | {
      ok: true
      settings: AgentMcpGlobalSettings
    }
  | {
      ok: false
      message: string
    }

export type AgentWebSearchMode = 'native' | 'agentos'

export type AgentWebSearchProviderId = 'duckduckgo' | 'brave' | 'tavily'

export type AgentWebSearchSettings = {
  mode: AgentWebSearchMode
  provider: AgentWebSearchProviderId
  /** Legacy single-key fields kept for older settings payloads. New code should read the pools below. */
  braveApiKey: string
  tavilyApiKey: string
  braveApiKeys: string[]
  tavilyApiKeys: string[]
}

export type AgentWebSearchSettingsResult =
  | {
      ok: true
      settings: AgentWebSearchSettings
    }
  | {
      ok: false
      message: string
    }

export type AgentWebSearchCredentialStatus =
  | 'not-required'
  | 'missing'
  | 'configured'
  | 'env-resolved'
  | 'env-missing'

export type AgentWebSearchProviderErrorKind =
  | 'missing-credential'
  | 'auth'
  | 'quota'
  | 'bot-challenge'
  | 'network'
  | 'service'
  | 'unknown'

export type AgentWebSearchProviderTestResult =
  | {
      ok: true
      providerId: AgentWebSearchProviderId
      providerName: string
      credentialStatus: AgentWebSearchCredentialStatus
      resultCount: number
      credentialAttemptCount?: number
      credentialFallbackCount?: number
      checkedAt: string
      message: string
    }
  | {
      ok: false
      providerId: AgentWebSearchProviderId
      providerName: string
      credentialStatus: AgentWebSearchCredentialStatus
      errorKind: AgentWebSearchProviderErrorKind
      checkedAt: string
      message: string
      recoveryHint?: string
    }

/** Agent Mode 状态查询结果 / Agent Mode status query result */
export type AgentModeStatusResult =
  | {
      ok: true
      rootPath: string
      enabled: boolean
      todoEnabled: boolean
      instructionFile: string
      missingFiles: string[]
    }
  | {
      ok: false
      rootPath: string
      message: string
    }

/** Agent Mode 设置读写结果 / Agent Mode settings read/write result */
export type AgentModeSettingsPatch = Partial<Pick<AgentModeProjectSettings,
  'user' | 'identity' | 'projectModelPick' | 'skillModelOverrides' | 'mcpServers' | 'mcpServerOverrides' | 'mcpToolPolicies'
>> & { expectedMcpVersion?: string; expectedMcpRevision?: string }

export type AgentModeSettingsResult =
  | {
      ok: true
      rootPath: string
      settings: AgentModeProjectSettings
      mcpServerVersions?: Record<string, string>
    }
  | {
      ok: false
      rootPath: string
      message: string
      code?: 'mcp_changed'
    }

export type AgentProjectDocumentName = 'AGENTS.md' | 'SOUL.md' | 'GOAL.md'

export type AgentProjectDocumentsResult =
  | {
      ok: true
      rootPath: string
      files: Record<AgentProjectDocumentName, string>
    }
  | {
      ok: false
      rootPath: string
      message: string
    }

export type ProjectContextEntryMode = 'reference' | 'local'

export type ProjectContextEntryKind = 'file' | 'directory' | 'other'

export type ProjectContextEntry = {
  name: string
  path: string
  relativePath: string
  mode: ProjectContextEntryMode
  kind: ProjectContextEntryKind
  targetPath?: string
  targetMissing?: boolean
  size?: number
  updatedAt?: number
}

export type ProjectContextSkippedEntry = {
  name: string
  path: string
  reason: string
}

export type ProjectContextAddMode = 'reference' | 'copy'

export type ProjectContextResult =
  | {
      ok: true
      rootPath: string
      contextPath: string
      contextMode: ProjectContextEntryMode
      contextTargetPath?: string
      readOnly: boolean
      instructions: string
      entries: ProjectContextEntry[]
    }
  | {
      ok: false
      rootPath: string
      message: string
    }

export type ProjectContextAddResult =
  | {
      ok: true
      rootPath: string
      contextPath: string
      contextMode: ProjectContextEntryMode
      contextTargetPath?: string
      readOnly: boolean
      instructions: string
      entries: ProjectContextEntry[]
      added: ProjectContextEntry[]
      skipped: ProjectContextSkippedEntry[]
    }
  | {
      ok: false
      rootPath: string
      message: string
    }

/** Home Plugin 运行状态 / Home Plugin run state */
export type HomePluginRunStatus = 'empty' | 'ready' | 'unchanged'

/** Home Plugin 卡片尺寸 / Home Plugin card display span */
export type HomePluginCardSize = 'small' | 'medium' | 'large'

/** Home Plugin manifest 元数据 / Home Plugin manifest metadata */
export type HomePluginManifest = {
  id: string
  name: string
  version: string
  description: string
  entry: string
  outputFormat: string
  kind: 'data' | 'task'
  preferredSize: HomePluginCardSize
  threadId?: string
  createdAt?: string
  updatedAt?: string
  order?: number
}

/** 单个 Home Plugin 卡片运行结果 / Single Home Plugin card run item */
export type HomePluginRunItem = {
  slug: string
  rootPath: string
  pluginPath: string
  manifest: HomePluginManifest
  status: HomePluginRunStatus
  outputHash?: string
  messages?: unknown[]
  variants?: Partial<Record<HomePluginCardSize, unknown[]>>
  diagnostics?: string[]
}

/** Home Plugin 运行选项 / Home Plugin run options */
export type HomePluginRunOptions = {
  /** 指定卡片时仅运行该卡的读取器。省略时刷新全组。 */
  onlySlug?: string
  /** 渲染层已持有的输出 hash；相同时主进程返回 unchanged / Renderer-held hash; returns unchanged when equal */
  knownOutputHash?: string
  /** 多插件模式下按 slug 传入已知 hash / Per-plugin known hashes for multi-plugin mode */
  knownOutputHashes?: Record<string, string>
}

/** 项目首页插件输出 / Project home plugin output */
export type HomePluginRunResult =
  | {
      ok: true
      rootPath: string
      pluginRootPath?: string
      pluginPath?: string
      status: HomePluginRunStatus
      outputHash?: string
      messages?: unknown[]
      plugins?: HomePluginRunItem[]
      order?: string[]
      diagnostics?: string[]
    }
  | {
      ok: false
      rootPath: string
      pluginPath?: string
      message: string
      diagnostics?: string[]
    }

/** Home Plugin 排序保存结果 / Home Plugin order save result */
export type HomePluginOrderSaveResult =
  | {
      ok: true
      rootPath: string
      pluginRootPath: string
      order: string[]
    }
  | {
      ok: false
      rootPath: string
      message: string
    }

/** Home Plugin 卡片布局项 / Home Plugin card layout item */
export type HomePluginCardLayoutItem = {
  slug: string
  preferredSize: HomePluginCardSize
}

/** Home Plugin 布局保存结果 / Home Plugin layout save result */
export type HomePluginLayoutSaveResult =
  | {
      ok: true
      rootPath: string
      pluginRootPath: string
      order: string[]
      cards: HomePluginCardLayoutItem[]
    }
  | {
      ok: false
      rootPath: string
      message: string
    }

/** Home Plugin 删除结果 / Home Plugin delete result */
export type HomePluginDeleteResult =
  | {
      ok: true
      rootPath: string
      pluginRootPath: string
      slug: string
      deletedPath: string
      order: string[]
    }
  | {
      ok: false
      rootPath: string
      slug?: string
      message: string
    }

/** Home Plugin 任务运行模式 / Home Plugin task execution mode */
export type HomePluginTaskMode = 'agent' | 'skills'

/** Home Plugin 任务技能步骤 / A single skill step in a task sequence */
export type HomePluginTaskSkillStep = {
  id: string
  command: string
  path: string
  title: string
  description?: string
  addedAt: string
}

/** Home Plugin 任务定时配置 / Home Plugin schedule configuration */
export type HomePluginTaskSchedule = {
  enabled: boolean
  hour: number
  minute: number
  interval: 'off' | '1h' | '2h' | '3h' | '6h' | '12h' | '1d'
}

/** Home Plugin 任务卡配置 / Task card configuration persisted in task.json */
export type HomePluginTaskConfig = {
  version: 1
  slug: string
  title: string
  mode: HomePluginTaskMode
  sessionMode: 'independent' | 'shared'
  skillSteps: HomePluginTaskSkillStep[]
  todoEnabled: boolean
  runCount: number
  schedule: HomePluginTaskSchedule
  enabled: boolean
  createdAt: string
  updatedAt: string
}

/** Home Plugin 任务运行态 / Task runtime snapshot persisted in runtime.json */
export type HomePluginTaskRuntimeStatus = 'idle' | 'queued' | 'running' | 'waiting' | 'done' | 'error' | 'cancelled'

/** Home Plugin 任务运行态快照 / Task runtime snapshot */
export type HomePluginTaskRuntime = {
  version: 1
  projectPath: string
  slug: string
  threadId?: string
  threadTitle?: string
  status: HomePluginTaskRuntimeStatus
  requestId?: string
  runIndex?: number
  runTotal?: number
  stepIndex?: number
  stepTotal?: number
  stepTitle?: string
  lastRunAt?: string
  lastCompletedAt?: string
  lastResult?: string
  lastError?: string
  nextRunAt?: string
  summary?: string
  detail?: string
  updatedAt: string
}

/** Home Plugin 任务持久化保存结果 / Task config save result */
export type HomePluginTaskSaveResult =
  | {
      ok: true
      rootPath: string
      pluginRootPath: string
      slug: string
      manifestPath: string
      taskPath: string
      runtimePath: string
      manifest: HomePluginManifest
      task: HomePluginTaskConfig
      runtime: HomePluginTaskRuntime
    }
  | {
      ok: false
      rootPath: string
      message: string
    }

/** Home Plugin 任务运行结果 / Task run launch result */
export type HomePluginTaskRunResult =
  | {
      ok: true
      rootPath: string
      slug: string
      threadId: string
      requestId: string
      title: string
    }
  | {
      ok: false
      rootPath: string
      slug: string
      message: string
    }

/** Home Plugin 任务停止结果 / Task stop result */
export type HomePluginTaskStopResult =
  | {
      ok: true
      rootPath: string
      slug: string
      stopped: boolean
    }
  | {
      ok: false
      rootPath: string
      slug: string
      message: string
    }

/** Home Plugin 任务读取结果 / Task read result */
export type HomePluginTaskReadResult =
  | {
      ok: true
      rootPath: string
      slug: string
      task: HomePluginTaskConfig
      runtime: HomePluginTaskRuntime
      manifest: HomePluginManifest
    }
  | {
      ok: false
      rootPath: string
      slug: string
      message: string
    }

/** Home Plugin 任务列表结果 / Task list result */
export type HomePluginTaskListResult =
  | {
      ok: true
      rootPath: string
      pluginRootPath: string
      tasks: Array<{
        slug: string
        manifest: HomePluginManifest
        task: HomePluginTaskConfig
        runtime: HomePluginTaskRuntime
      }>
    }
  | {
      ok: false
      rootPath: string
      message: string
    }

/** Home Plugin 任务状态事件 / Task state event mirrored to the renderer */
export type HomePluginTaskEvent = {
  projectPath: string
  slug: string
  task: HomePluginTaskConfig
  runtime: HomePluginTaskRuntime
  thread?: {
    id: string
    projectId: string
    title: string
    purpose: 'task-run'
    homePluginSlug: string
    createdAt: number
    updatedAt: number
  }
}

/** 应用更新阶段 / In-app update lifecycle phase */
export type AppUpdaterPhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'

/** 应用更新状态（主进程 → 渲染进程）/ App update state pushed to the renderer */
export type AppUpdaterState = {
  phase: AppUpdaterPhase
  /** 打包应用为 true；开发模式为 false / true when packaged production build */
  updatesSupported: boolean
  currentVersion: string
  availableVersion?: string
  releaseNotes?: string
  percent?: number
  bytesPerSecond?: number
  transferred?: number
  total?: number
  errorMessage?: string
}
