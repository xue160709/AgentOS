/**
 * 对话页：Composer、模型/权限选择、Agent 事件流与线程状态同步。
 * Chat surface coordinating composer, model/permission pickers, Agent IPC stream, and per-thread state.
 */

import { BotPicker } from '../bots/BotPicker'
import { BotAvatar } from '../bots/BotRail'
import { useBots } from '../bots/BotWorkspace'
import { groupBotPicks, groupHost } from '../../group-members'
import { lastGroup } from '../../group-chat'
import type { LibraryRef } from '../../library-contract'
import { isBotHome, isGroupHome, isInternalHome, isPersonalHome } from '../../bot-profiles'
import { GroupComposer, type GroupHandle } from '../collaboration/GroupComposer'
import { agyVariant, availableEfforts, effortField, type ReasoningEffort } from '../../reasoning-effort'
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import { flushSync } from 'react-dom'
import { ATTACHMENT_THUMBNAIL_MAX_CHARS, thumbnailSizeFor } from '../../chat-attachment-thumbnail'
import { IconInline } from '../../icon-inline'
import type {
  AgentContextCatalog,
  ChatModelPick,
  ClaudeChatAttachment,
  ClaudeChatAttachmentPickerResult,
  ClaudeAgentStatusSnapshot,
  ClaudeAgentSettingsSnapshot,
  ClaudeChatEvent,
  ClaudeChatSubmitPayload,
  ClaudePermissionMode,
} from '../../claude-chat-types'
import { CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, CLAUDE_AGENT_SETTINGS_CHANGED_EVENT, OPEN_AGENT_STATUS_EVENT } from '../../app-events'
import { effectiveChatPermission } from '../../chat-permission'
import { projectSurface } from '../project-surface'
import { attachmentIssue, attachmentMetadata, changedEditHint, editRequiresDraft, guardEdit, isCompactCommand } from '../../chat-preflight'
import { buildHandoffContext } from '../../chat-handoff'
import type { HomePluginRunItem, SpeechRecognitionStatus } from '../../desktop-types'
import { fileNamed, one, sameName, useVoiceState, useWorkspaceVoice, voiceEdit, voiceName, voiceOrdinal, voicePlan } from '../../multimodal/workspace-voice'
import { useI18n } from '../../i18n/i18n'
import {
  buildAllModelPickRows,
  backendDisplayName,
  chatModelSelection,
  matchingAccountRow,
  isNativeRow,
  modelSwitchOptions,
  modelPickFromRow,
  modelPickKey,
  modelRowForPick,
  resolveBackendId,
  sameModelPick,
  isLegacyClaudeThread,
  sameModelTarget,
  toolSetupTarget,
} from '../../model-pick'
import type { CliAgentBackendSettings } from '../../claude-chat-types'
import type {
  ChatFileDiffItem,
  ChatMessageItem,
  ChatTaskItem,
  ChatState,
  CreateWorkspaceThreadOptions,
  FileTreeNode,
  AgentSettingsPanelId,
  ProjectSkillRunRequest,
  ThreadRunState,
  TranscriptItem,
  WorkspaceProject,
  ThreadMetadata,
} from '../types'
import { AgentInputPromptModal, type PendingUserInputPrompt, type UserInputDecision } from './AgentInputPromptModal'
import { bindProjectDrafts, createProjectChatBridge, projectAgentContextRoot, requestComposerAgentContext, type ChatBridge, type ChatBrokerPrompt } from './chat-bridge'
import { samePrompt, useBrokerSnapshotSelector, type ChatBrokerSnapshotSource } from './broker-snapshot-source'
import { threadChatStore, useThreadChatSelector } from './thread-chat-state-store'
import { targetThreadDirectoryMissing, useThreadDirectoryMissing } from './thread-directory'
import { ChatStartView } from './ChatStartView'
import { ChatHtmlFallback } from './GenerativeWidget'
import { ChatThreadView } from './ChatThreadView'
import { FailedPromptRecovery, type RecoveryIntent } from './FailedPromptRecovery'
import { ChatRun, type ChatRunTransition } from './chat-run'
import { writeClipboardText } from './clipboard'
import { Composer } from './Composer'
import type { WindowFollowup } from './use-app-window-followup'
import { ComposerReferenceDialog } from './ComposerReferenceDialog'
import { libraryThreadAllowed, mentionQuery, quoteChat, quoteFile, quoteLibrary, rankChats, referenceMessages, splitComposerReferences, type ReferenceDraft } from './composer-references'
import { submissionNotice, type EditOptions, type SubmitNotice } from '../../chat-recovery'
import { ComposerDrafts, draftKey, restoreReference, type DraftToken } from './composer-drafts'
import { groupIntent, startsWithAddress } from '../../group-intent'
import { buildComposerSuggestions, commandName, composerAction, getComposerTrigger, isComposerSuggestionAlreadyApplied, type ComposerAction } from './composer-suggestions'
import { useComposerMentions } from './use-composer-mentions'
import { formatBytes } from './format'
import type { ChatModelMenuRow, ComposerSuggestion, PermissionModeRow } from './local-types'
import type { WorkspaceAgentModeState } from '../useWorkspaceAgentMode'
import { agentCommandChannel } from '../../agent-command-channel'
import type {
  ProjectChatAttachment,
  ProjectChatAttachmentSelection,
  ProjectChatModelCatalog,
  ProjectChatThreadStatus,
} from '../../project-chat-contract'

const PROCESS_TRACE_TOGGLE_EVENT = 'chat-process-trace:toggle'
const MAX_COMPOSER_ATTACHMENTS = 8
const COMPOSER_ATTACHMENT_MAX_TOTAL_BYTES = 24 * 1024 * 1024
const COMPOSER_PASTE_IMAGE_MAX_BYTES = 5 * 1024 * 1024
const COMPOSER_PASTE_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const ACTIVE_SPEECH_RECOGNITION_STATUSES = new Set<SpeechRecognitionStatus>([
  'starting',
  'requesting_permission',
  'listening',
  'transcribing',
])

type SpeechDraftRange = {
  start: number
  end: number
  replacedText: string
  committedText: string
  liveText: string
}

function isCjkCharacter(value: string) {
  return /[\u3400-\u9fff\uf900-\ufaff]/u.test(value)
}

function needsSpeechSeparator(left: string, right: string) {
  if (!left || !right) return false
  const last = left.trimEnd().at(-1)
  const first = right.trimStart().at(0)
  if (!last || !first) return false
  if (/^[,.;:!?，。！？；：、）)\]}]/u.test(first)) return false
  if (isCjkCharacter(last) || isCjkCharacter(first)) return false
  return true
}

function joinSpeechSegments(left: string, right: string) {
  const cleanLeft = left.trim()
  const cleanRight = right.trim()
  if (!cleanLeft) return cleanRight
  if (!cleanRight) return cleanLeft
  return `${cleanLeft}${needsSpeechSeparator(cleanLeft, cleanRight) ? ' ' : ''}${cleanRight}`
}

function commonPrefixLength(a: string, b: string) {
  const maxLength = Math.min(a.length, b.length)
  let length = 0
  while (length < maxLength && a[length] === b[length]) {
    length += 1
  }
  return length
}

function shouldStartNewSpeechSegment(previous: string, next: string) {
  if (!previous || !next || previous === next) return false
  if (next.startsWith(previous) || previous.startsWith(next)) return false
  const sharedPrefixLength = commonPrefixLength(previous, next)
  const shorterLength = Math.min(previous.length, next.length)
  if (shorterLength > 0 && sharedPrefixLength / shorterLength >= 0.6) return false
  return next.length + 1 < previous.length || sharedPrefixLength < Math.min(2, shorterLength)
}

function escapeCssAttributeValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value)
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function getNativeFilePath(file: File): string {
  const maybeNativeFile = file as File & { path?: unknown }
  return typeof maybeNativeFile.path === 'string' ? maybeNativeFile.path : ''
}

function dedupeFiles(files: File[]): File[] {
  const seen = new Set<string>()
  return files.filter((file) => {
    const key = `${file.name}:${file.type}:${file.size}:${file.lastModified}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function imageExtensionForMimeType(mimeType: string): string {
  if (mimeType === 'image/jpeg') return 'jpg'
  if (mimeType === 'image/gif') return 'gif'
  if (mimeType === 'image/webp') return 'webp'
  return 'png'
}

/**
 * 生成用于持久化的缩略图；失败时回退到原图，保证预览不丢。
 * Produce the durable UI thumbnail. The full image still reaches the Agent via
 * `base64`; only this shrunken form is persisted, so a pasted screenshot no
 * longer adds megabytes to every later workspace write and broker snapshot.
 */
async function readImageThumbnailDataUrl(file: File, fullDataUrl: string): Promise<string> {
  if (fullDataUrl.length <= ATTACHMENT_THUMBNAIL_MAX_CHARS) return fullDataUrl
  try {
    const bitmap = await createImageBitmap(file)
    const { width, height } = thumbnailSizeFor(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) {
      bitmap.close()
      return fullDataUrl
    }
    context.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
    const thumbnail = canvas.toDataURL('image/png')
    return thumbnail.length < fullDataUrl.length ? thumbnail : fullDataUrl
  } catch {
    return fullDataUrl
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('无法读取剪贴板图片'))
    }
    reader.onerror = () => reject(reader.error ?? new Error('无法读取剪贴板图片'))
    reader.readAsDataURL(file)
  })
}

function mergeComposerAttachments(
  current: ClaudeChatAttachment[],
  incoming: ClaudeChatAttachment[],
  drafts: ComposerDrafts,
): { attachments: ClaudeChatAttachment[]; skipped: Array<{ name: string; reason: string }> } {
  // 受限窗口不暴露绝对路径，多个附件不能共用空字符串作为标识。
  const key = (item: ClaudeChatAttachment) => item.path || item.id
  const byPath = new Map(current.map((attachment) => [key(attachment), attachment]))
  const skipped: Array<{ name: string; reason: string }> = []

  for (const attachment of incoming) {
    const existing = byPath.get(key(attachment))
    const nextAttachments = existing
      ? [...byPath.values()].map((item) => (key(item) === key(attachment) ? attachment : item))
      : [...byPath.values(), attachment]

    if (!existing && nextAttachments.length + drafts.reservedLibrarySlots(nextAttachments) > MAX_COMPOSER_ATTACHMENTS) {
      skipped.push({ name: attachment.name, reason: `一次最多添加 ${MAX_COMPOSER_ATTACHMENTS} 个文件` })
      continue
    }

    if (totalAttachmentBytes(nextAttachments) > COMPOSER_ATTACHMENT_MAX_TOTAL_BYTES) {
      skipped.push({ name: attachment.name, reason: '附件总大小超过 24MB' })
      continue
    }

    byPath.set(key(attachment), attachment)
  }

  return { attachments: [...byPath.values()].slice(0, MAX_COMPOSER_ATTACHMENTS), skipped }
}

function totalAttachmentBytes(attachments: ClaudeChatAttachment[]): number {
  return attachments.reduce((sum, attachment) => sum + Math.max(0, attachment.size || 0), 0)
}

// --- Imperative handle / 命令式句柄 ---

export type ChatPageHandle = {
  startNewThread: () => Promise<void>
  focusComposer: () => void
  insertComposerText: (text: string) => void
  insertLibraryReference: (ref: LibraryRef, projectId: string) => Promise<boolean>
  setComposerText: (text: string) => void
  submitComposerDraft: () => Promise<boolean>
  preserveDraftForThread: (threadId: string) => void
  hasDraftForThread?: (threadId: string) => boolean
  currentModelPick: () => ChatModelPick | undefined
  selectModel: (pick: ChatModelPick, projectId: string, threadId?: string) => Promise<boolean>
  revealMessage: (messageId: string) => boolean
  submitPromptInNewThread: (projectId: string, prompt: string, options?: SubmitPromptOptions) => Promise<boolean>
  submitPromptInThread: (
    projectId: string,
    threadId: string,
    prompt: string,
    options?: ClaudeChatSubmitPayload['promptMode'] | SubmitPromptOptions,
  ) => Promise<boolean>
}

export type SubmitPromptOptions = {
  promptMode?: ClaudeChatSubmitPayload['promptMode']
  modelPick?: ChatModelPick
  activate?: boolean
  preserveComposerDraft?: boolean
}

type ChatPageProps = {
  hidden: boolean
  activeProject: WorkspaceProject
  activeThread: ThreadMetadata | undefined
  projectDefaultModelPick?: ChatModelPick
  projectDefaultStatus?: 'loading' | 'error'
  projectHomeModelPick?: ChatModelPick
  /** Broker 快照 seam：只订阅真正渲染的片段，流式期间 ChatPage 与 Composer 都不重渲染。 */
  projectChatSnapshots?: ChatBrokerSnapshotSource
  projectChatEnabled: boolean
  flushLegacyWorkspace?: () => Promise<void>
  /** 非 Project scope（如 Runtime 开发窗口）自带 broker 通道；缺省时按 activeProject 就地构造。 */
  chatBridge?: ChatBridge
  /** 有值时禁用输入并用它作为拦截文案；用于 Runtime 未就绪或只读态。 */
  submitBlockedReason?: string
  agentStatusSnapshot: ClaudeAgentStatusSnapshot | null
  /** 按 threadId 查找持久化 sessionId（重启后恢复 CLI 会话）/ Threads list for resolving persisted session ids */
  threads: ThreadMetadata[]
  projects: WorkspaceProject[]
  projectOrderIds: readonly string[]
  threadRunStates: Record<string, ThreadRunState>
  onStatusChange: (text: string) => void
  allowGroup?:boolean
  onMessageThread?:(target:ThreadMetadata)=>void
  onOpenAside?: (text: string) => boolean | void
  onNewThread: (projectId?: string, options?: CreateWorkspaceThreadOptions) => string | void
  onForkThread: (projectId: string, items: TranscriptItem[], title: string, model?: string, modelPick?: ChatModelPick) => void
  onCreateProject: (mode: 'scratch' | 'existing') => void | Promise<void>
  onSelectProject: (projectId: string) => void
  onSelectThread: (threadId: string) => void
  onThreadChatStateChange: (threadId: string, update: ChatState | ((prev: ChatState) => ChatState)) => void
  onThreadPromptSubmit: (threadId: string, prompt: string) => void
  onThreadRunStateChange: (threadId: string, state: ThreadRunState | null) => void
  onThreadCompletionStateChange: (threadId: string, completedAt: number | null) => void
  onProjectHomeModelPickChange: (projectId: string, pick: ChatModelPick | undefined) => void
  onRefreshAgentStatus: (refresh?: boolean) => void
  agentMode: WorkspaceAgentModeState
  agentModeEnabled: boolean
  todoEnabled: boolean
  agentModeLoading: boolean
  agentSettingsOpen: boolean
  agentSettingsPanel: AgentSettingsPanelId
  onOpenAgentSettings: (panel: AgentSettingsPanelId) => void
  onAgentSettingsPanelChange: (panel: AgentSettingsPanelId) => void
  onCloseAgentSettings: () => void
  homeModeResetKey: number
  hiddenSkillPaths: string[]
  onCreateHomePluginCardThread: (projectId: string, initialPrompt: string) => Promise<string | void> | string | void
  onEditHomePluginCard: (projectId: string, item: HomePluginRunItem) => void
  onOpenProjectFile: (node: FileTreeNode) => void
  onRunProjectSkill: (projectId: string, skill: ProjectSkillRunRequest) => void
  onStopProjectSkillRun: (projectId: string, skillPath: string) => void
  /** 独立窗口的可用功能受限，草稿由各自的主进程权限决定。 */
  projectWindow?: boolean
  appFollowup?: WindowFollowup
}

// --- Internal helpers / 模块内辅助 ---

type SubmitPromptTarget = {
  threadId?: string
  project?: WorkspaceProject
  promptMode?: ClaudeChatSubmitPayload['promptMode']
  modelPick?: ChatModelPick
  reuseUserMessageId?: string
  resetSession?: boolean
  suppressUserMessage?: boolean
  preserveComposerDraft?: boolean
}

/** 内置 slash 命令清单 / Built-in slash commands backed by i18n strings */
/** 为「数据卡片」Home Plugin 起草阶段拼装的系统提示词 / System prompt for creating a single data-card Home Plugin */
function buildDataCardPrompt(userRequest: string, threadId: string): string {
  return [
    '请基于下面的需求，只创建一张独立的数据卡片 Home Plugin。',
    `当前专用 threadId：${threadId}`,
    '要求：选择合适的小/中/大尺寸，在 manifest.json 写入 preferredSize、kind: "data"、threadId、createdAt、updatedAt；不要一次生成多张卡片。',
    '',
    '用户需求：',
    userRequest,
  ].join('\n')
}

/** 将线程用途映射到 `claudeChat.submit` 的 `promptMode` / Map thread `purpose` to CLI `promptMode` */
function promptModeForThreadPurpose(purpose: ThreadMetadata['purpose']): ClaudeChatSubmitPayload['promptMode'] | undefined {
  if (purpose === 'home-plugin-customization' || purpose === 'home-plugin-card-customization') return purpose
  if (purpose === 'task-run') return 'home-plugin-task-run'
  return undefined
}

const PERMISSION_MODE_STORAGE_KEY = 'codex-ui-template:claude-permission-mode'

/** 主聊天路由组件（forwardRef 暴露托盘动作）/ Primary chat route exposing imperative methods */
export const ChatPage = forwardRef<ChatPageHandle, ChatPageProps>(function ChatPage(
  {
    hidden,
    activeProject,
    activeThread,
    projectDefaultModelPick,
    projectDefaultStatus,
    projectHomeModelPick,
    projectChatSnapshots,
    projectChatEnabled,
    flushLegacyWorkspace,
    agentStatusSnapshot,
    threads,
    projects,
    projectOrderIds,
    threadRunStates,
    onStatusChange,
    onNewThread,
    allowGroup=false,
    onMessageThread,
    onOpenAside,
    onForkThread,
    onCreateProject,
    onSelectProject,
    onSelectThread,
    onThreadChatStateChange,
    onThreadPromptSubmit,
    onThreadRunStateChange,
    onThreadCompletionStateChange,
    onProjectHomeModelPickChange,
    onRefreshAgentStatus,
    agentMode,
    agentModeEnabled,
    todoEnabled,
    agentModeLoading,
    agentSettingsOpen,
    agentSettingsPanel,
    onOpenAgentSettings,
    onAgentSettingsPanelChange,
    onCloseAgentSettings,
    homeModeResetKey,
    hiddenSkillPaths,
    onCreateHomePluginCardThread,
    onEditHomePluginCard,
    onOpenProjectFile,
    onRunProjectSkill,
    onStopProjectSkillRun,
    projectWindow,
    appFollowup: windowFollowup,
    chatBridge: injectedChatBridge,
    submitBlockedReason,
  },
  ref,
) {
  // --- Local state & refs / 组件状态与引用 ---

  const { t, locale } = useI18n()
  const botWorkspace = useBots()
  const bots = botWorkspace?.profiles
  const privateChat = isBotHome(activeProject.id)
  const personal = isPersonalHome(activeProject.id)
  const internalChat = isInternalHome(activeProject.id)
  const activeBot = activeThread?.bot?.active
  const appFollowup = projectWindow ? windowFollowup : undefined
  const appTextOnly = appFollowup?.textOnly
  const blockAdd = appTextOnly?.notice || appFollowup?.issue
  const blockAddRef = useRef(blockAdd)
  blockAddRef.current = blockAdd
  const profile = activeBot && bots?.find(bot => bot.id === activeBot.id)
  // Project scope 的 bridge 就地构造；Runtime 等其它 scope 由上层注入同一个接口。
  // routeGeneration 每次调用时现读，因此 bridge 不需要随快照重建，也不需要 ChatPage 重渲染。
  const brokerSourceRef = useRef(projectChatSnapshots)
  brokerSourceRef.current = projectChatSnapshots
  const brokerScopeIdRef = useRef(activeProject.id)
  brokerScopeIdRef.current = activeProject.id
  const readBrokerSnapshot = useCallback(() => brokerSourceRef.current?.get(brokerScopeIdRef.current), [])
  const brokerScope = useCallback(
    () => ({ projectId: brokerScopeIdRef.current, routeGeneration: readBrokerSnapshot()?.routeGeneration ?? 0 }),
    [readBrokerSnapshot],
  )
  const chatBridge = useMemo(
    () => injectedChatBridge ?? (projectChatEnabled ? createProjectChatBridge(brokerScope) : undefined),
    [brokerScope, injectedChatBridge, projectChatEnabled],
  )
  const activeRunState = activeThread ? threadRunStates[activeThread.id] : undefined
  const isRunning = Boolean(activeRunState)
  const [inputValue, setInputValue] = useState('')
  const [isComposingText, setIsComposingText] = useState(false)
  const [showScrollButton, setShowScrollButton] = useState(false)
  const [catalogError, setCatalogError] = useState(false)
  const [submission, setSubmission] = useState<SubmitNotice>({ message: '' })
  const setSubmitError = useCallback((message: string) => setSubmission({ message }), [])
  const pendingThread = useRef<{ target: DraftToken['target']; threadId: string } | undefined>(undefined)
  const reportSubmission = (error?: Parameters<typeof submissionNotice>[0], inline = true) => {
    const notice = submissionNotice(error, locale)
    if (inline) setSubmission(notice)
    onStatusChange(notice.message)
    return false
  }
  const [submitting, setSubmitting] = useState(false)
  const groupRef=useRef<GroupHandle>(null)
  const submittingRef = useRef(false)
  const [modelPickerOpen, setModelPickerOpen] = useState(false)
  const [modelMenuRows, setModelMenuRows] = useState<ChatModelMenuRow[]>([])
  const [claudeSettingsSnapshot, setClaudeSettingsSnapshot] = useState<ClaudeAgentSettingsSnapshot | null>(null)
  const [cliBackendSettings, setCliBackendSettings] = useState<CliAgentBackendSettings | undefined>(undefined)
  const [projectModelCatalog, setProjectModelCatalog] = useState<ProjectChatModelCatalog | null>(null)
  const [pendingAttachments, setPendingAttachments] = useState<ClaudeChatAttachment[]>([])
  const pendingAttachmentsRef = useRef<ClaudeChatAttachment[]>([])
  const keepDraftForThreadRef = useRef<{ threadId: string; token?: DraftToken } | undefined>(undefined)
  const [contextReply, setContextReply] = useState<{ key: string; catalog: AgentContextCatalog | null }>()
  const [permissionMode, setPermissionMode] = useState<ClaudePermissionMode>(() => readStoredPermissionMode())
  const [permissionModeOpen, setPermissionModeOpen] = useState(false)
  const [pendingUserInputPrompts, setPendingUserInputPrompts] = useState<PendingUserInputPrompt[]>([])
  const [composerSelection, setComposerSelection] = useState({ start: 0, end: 0 })
  const [dismissedAutocompleteKey, setDismissedAutocompleteKey] = useState('')
  const [referenceDraft, setReferenceDraft] = useState<{ draft: ReferenceDraft; value: string; start: number; end: number }>()
  const [readingReference, setReadingReference] = useState(false)
  const [composerHint, setComposerHint] = useState('')
  const referenceRequest = useRef(0)
  // Only keep command names in this window. Never store user arguments, paths or quotes.
  const [recentCommands, setRecentCommands] = useState<string[]>([])
  const rememberCommand = (text: string) => {
    const name = commandName(text)
    if (name && !name.endsWith(':')) setRecentCommands(previous => [name, ...previous.filter(item => item !== name)].slice(0, 5))
  }
  const [composerSuggestionIndex, setComposerSuggestionIndex] = useState(0)
  const [homeComposerMode, setHomeComposerMode] = useState<'normal' | 'data-card-draft'>('normal')
  const [speechRecognitionStatus, setSpeechRecognitionStatus] = useState<SpeechRecognitionStatus>(
    window.desktop?.platform === 'darwin' ? 'idle' : 'unsupported',
  )

  const scrollRegionRef = useRef<HTMLDivElement>(null)
  const chatInputRef = useRef<HTMLTextAreaElement>(null)
  const modelPickerRef = useRef<HTMLDivElement>(null)
  const permissionModePickerRef = useRef<HTMLDivElement>(null)
  const composerAutocompleteSurfaceRef = useRef<HTMLDivElement>(null)
  const modelPopoverAnchorRef = useRef<HTMLButtonElement>(null)
  const modelPopoverSurfaceRef = useRef<HTMLDivElement>(null)
  const permissionModePopoverAnchorRef = useRef<HTMLButtonElement>(null)
  const permissionModePopoverSurfaceRef = useRef<HTMLDivElement>(null)
  const todoButtonRef = useRef<HTMLButtonElement>(null)
  const todoPanelRef = useRef<HTMLDivElement>(null)
  const activeThreadIdRef = useRef(activeThread?.id ?? '')
  const dataCardSubmitPendingRef = useRef(false)
  const threadScrollTopRef = useRef(new Map<string, number>())
  const chatRunRef = useRef<ChatRun | null>(null)
  if (!chatRunRef.current) chatRunRef.current = new ChatRun()
  const chatRun = chatRunRef.current

  /** Popover anchor avoids clipping by `.chat-composer` / fixed positioning avoids composer clipping */
  const [modelPopoverBox, setModelPopoverBox] = useState<{
    left: number
    bottom: number
    width: number
    maxHeight: number
  } | null>(null)
  const [permissionModePopoverBox, setPermissionModePopoverBox] = useState<{
    left: number
    bottom: number
    width: number
    maxHeight: number
  } | null>(null)
  const scrollIntentRef = useRef<'none' | 'force-bottom'>('none')
  /** 取消 / Esc 关闭编辑时抑制贴底，避免 ResizeObserver 误判 isNearBottom 把视口滚到底 */
  const suppressTranscriptResizeStickRef = useRef(false)
  const suppressTranscriptResizeStickTimerRef = useRef<number | null>(null)
  const searchHighlightTimerRef = useRef<number | null>(null)
  const isFirstTranscriptLayoutRef = useRef(true)
  const isRunningRef = useRef(false)
  const globalDisplayModelRef = useRef('Claude Agent')
  const currentModelPickRef = useRef<ChatModelPick | undefined>(undefined)
  const inputValueRef = useRef(inputValue)
  const composerSelectionRef = useRef(composerSelection)
  const composerAutocompleteBoxKeyRef = useRef('')
  const speechDraftRangeRef = useRef<SpeechDraftRange | null>(null)
  const lastSpeechAppliedValueRef = useRef<string | null>(null)
  const ignoreSpeechRecognitionTextRef = useRef(false)
  const speechRecognitionGenerationRef = useRef<number | null>(null)
  const ignoredSpeechRecognitionGenerationsRef = useRef<Set<number>>(new Set())
  const speechRestartAfterEditRef = useRef(false)
  const speechRecognitionStatusRef = useRef(speechRecognitionStatus)
  const speechSettleWaitersRef = useRef<Array<(hasFinal: boolean) => void>>([])
  const submitComposerRef = useRef<(() => Promise<boolean>) | null>(null)

  const [composerAutocompleteBox, setComposerAutocompleteBox] = useState<{
    left: number
    bottom: number
    width: number
    maxHeight: number
  } | null>(null)
  const [todoPanelOpen, setTodoPanelOpen] = useState(false)

  // 这几个派生值在一次流式回答里都不变，因此订阅它们不会带来渲染。
  const hasMessages = useThreadChatSelector(activeThread?.id, (chatState) => chatState.items.length > 0)
  const failedPrompt = useThreadChatSelector(activeThread?.id, ({ items }) => {
    // Only the most recent failed turn is eligible. Ignore tool and trace rows.
    let failed = false
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]
      if (item.type !== 'message') continue
      if (item.role === 'user') return failed ? item : undefined
      if (!failed && item.status !== 'error') return undefined
      failed = true
    }
    return undefined
  })
  const hasVisibleTasks = useThreadChatSelector(
    activeThread?.id,
    (chatState) => (chatState.tasks?.items ?? []).some((task) => task.status !== 'deleted'),
  )
  const activeThreadSessionId = useThreadChatSelector(activeThread?.id, (chatState) => chatState.sessionId)
  const activeDirectoryMissing = useThreadDirectoryMissing(activeProject, projectChatEnabled ? activeThread?.id : undefined)
  const activeThreadModelPick = useThreadChatSelector(activeThread?.id, (chatState) => chatState.modelPick, sameModelPick)
  // 旧版 Claude 线程可能只有模型名和历史。不能把当前目录首项当成它的选择。
  const historicalModel = useThreadChatSelector(activeThread?.id, state => state.model)
  const legacyClaude = useThreadChatSelector(activeThread?.id, isLegacyClaudeThread)
  const legacyProvider = projectChatEnabled ? projectModelCatalog : claudeSettingsSnapshot?.settings
  const legacyRow = legacyClaude ? modelMenuRows.find(row =>
    resolveBackendId(row.backendId) === 'claude-code' && row.providerId === legacyProvider?.activeProviderId &&
    row.anthropicModelId === legacyProvider.activeAnthropicModel &&
    (!historicalModel || historicalModel === 'Claude Agent' || historicalModel === row.anthropicModelId)
  ) : undefined
  const projectPick = projectDefaultModelPick ?? projectModelCatalog?.projectDefaultModelPick
  const defaults = legacyProvider ?? undefined
  const newThreadChoice = useMemo(() => chatModelSelection(modelMenuRows, defaults, {
    draft: projectHomeModelPick, project: projectPick,
  }), [modelMenuRows, defaults, projectHomeModelPick, projectPick])
  const newThreadModelPick = newThreadChoice.pick
  // 新建的空线程也需读取项目默认，但不能带入项目首页另一份草稿的临时选择。
  const threadChoice = useMemo(() => chatModelSelection(modelMenuRows, defaults, {
    thread: activeThreadModelPick, project: projectPick, legacy: legacyClaude,
  }), [activeThreadModelPick, defaults, legacyClaude, modelMenuRows, projectPick])
  const choice = activeThread ? threadChoice : newThreadChoice
  const boundPick = choice.pick
  const currentRow = legacyClaude ? legacyRow : choice.row
  const modelMenuSelectionKey = currentRow?.pickKey ?? (boundPick ? modelPickKey(boundPick) : '')
  const activeModelSupportsImages = currentRow?.supportsImages ?? false
  const globalDisplayModel = currentRow?.anthropicModelId ?? boundPick?.anthropicModel ?? t('chat.modelFallback')
  useLayoutEffect(() => {
    currentModelPickRef.current = boundPick
  }, [boundPick])
  const ownedBrokerPrompt = useBrokerSnapshotSelector(
    projectChatSnapshots,
    activeProject.id,
    (snapshot) => snapshot?.pendingPrompts.find((prompt) => prompt.threadId === activeThread?.id && prompt.isOwnedByCaller),
    samePrompt,
  )
  const activeUserInputPrompt = useMemo(() => {
    if (projectChatEnabled) return projectPromptToPendingInput(ownedBrokerPrompt)
    const activeThreadId = activeThread?.id ?? activeThreadIdRef.current
    if (!activeThreadId) return null
    return (
      pendingUserInputPrompts.find((prompt) => {
        const promptThreadId = prompt.threadId ?? chatRun.threadIdForRequest(prompt.requestId)
        return promptThreadId === activeThreadId
      }) ?? null
    )
  }, [activeThread?.id, chatRun, ownedBrokerPrompt, pendingUserInputPrompts, projectChatEnabled])
  const foreignBrokerPrompt = useBrokerSnapshotSelector(
    projectChatSnapshots,
    activeProject.id,
    (snapshot) => snapshot?.pendingPrompts.find((prompt) => prompt.threadId === activeThread?.id && !prompt.isOwnedByCaller),
    samePrompt,
  )
  const activeReadOnlyPrompt = projectChatEnabled ? foreignBrokerPrompt : undefined
  const saveFailed = useBrokerSnapshotSelector(
    projectChatSnapshots, activeProject.id,
    snapshot => snapshot?.runs.some(run => run.threadId === activeThread?.id && run.error?.code === 'chat-save-failed'),
  )
  const brokerPermissionMode = useBrokerSnapshotSelector(
    projectChatSnapshots,
    activeProject.id,
    (snapshot) => snapshot?.permissionMode,
  )
  const [legacyBackends, setLegacyBackends] = useState<import('../../claude-chat-types').AgentBackendDescriptor[]>([])
  useEffect(() => {
    if (projectChatEnabled || !window.claudeChat?.listBackends) return
    let current = true
    void window.claudeChat.listBackends().then(rows => { if (current) setLegacyBackends(rows) }).catch(() => {})
    return () => { current = false }
  }, [projectChatEnabled, cliBackendSettings])

  const speechRecognitionSupported =
    window.desktop?.platform === 'darwin' &&
    Boolean(
      window.desktop?.startSpeechRecognition &&
        window.desktop?.stopSpeechRecognition &&
        window.desktop?.cancelSpeechRecognition &&
        window.desktop?.onSpeechRecognitionEvent,
    )
  const setThreadChatState = useCallback(
    (threadId: string, update: ChatState | ((prev: ChatState) => ChatState)) => {
      onThreadChatStateChange(threadId, update)
    },
    [onThreadChatStateChange],
  )
  const setSpeechStatus = useCallback((status: SpeechRecognitionStatus) => {
    speechRecognitionStatusRef.current = status
    setSpeechRecognitionStatus(status)
  }, [])
  const rememberSpeechRecognitionGeneration = useCallback((generation: number | undefined) => {
    if (typeof generation !== 'number') return
    speechRecognitionGenerationRef.current = generation
    const ignored = ignoredSpeechRecognitionGenerationsRef.current
    for (const value of ignored) {
      if (value < generation - 2) ignored.delete(value)
    }
  }, [])
  const ignoreCurrentSpeechRecognitionGeneration = useCallback(() => {
    const generation = speechRecognitionGenerationRef.current
    if (generation !== null) ignoredSpeechRecognitionGenerationsRef.current.add(generation)
  }, [])
  const shouldIgnoreSpeechRecognitionEvent = useCallback((generation: number | undefined) => {
    if (typeof generation !== 'number') return ignoreSpeechRecognitionTextRef.current
    if (ignoredSpeechRecognitionGenerationsRef.current.has(generation)) return true
    const currentGeneration = speechRecognitionGenerationRef.current
    return currentGeneration !== null && generation < currentGeneration
  }, [])
  const resolveSpeechRecognitionSettleWaiters = useCallback((hasFinal = false) => {
    const waiters = speechSettleWaitersRef.current
    speechSettleWaitersRef.current = []
    waiters.forEach((resolve) => resolve(hasFinal))
  }, [])
  const waitForSpeechRecognitionSettle = useCallback((timeoutMs = 9500) => {
    return new Promise<boolean>((resolve) => {
      if (!ACTIVE_SPEECH_RECOGNITION_STATUSES.has(speechRecognitionStatusRef.current)) {
        resolve(false)
        return
      }

      let settled = false
      const finish = (hasFinal: boolean) => {
        if (settled) return
        settled = true
        window.clearTimeout(timeout)
        speechSettleWaitersRef.current = speechSettleWaitersRef.current.filter((item) => item !== finish)
        resolve(hasFinal)
      }
      const timeout = window.setTimeout(() => finish(false), timeoutMs)
      speechSettleWaitersRef.current = [...speechSettleWaitersRef.current, finish]
    })
  }, [])
  const setComposerDraftValue = useCallback((nextValue: string, selectionStart = nextValue.length, selectionEnd = selectionStart) => {
    const start = Math.max(0, Math.min(selectionStart, nextValue.length))
    const end = Math.max(start, Math.min(selectionEnd, nextValue.length))
    inputValueRef.current = nextValue
    composerSelectionRef.current = { start, end }
    setInputValue(nextValue)
    setComposerSelection({ start, end })
    if (!nextValue) setDismissedAutocompleteKey('')
  }, [])
  const beginSpeechDraft = useCallback(() => {
    const currentInput = inputValueRef.current
    const selection = composerSelectionRef.current
    const selectionStart = Math.max(0, Math.min(selection.start, currentInput.length))
    const selectionEnd = Math.max(selectionStart, Math.min(selection.end, currentInput.length))
    lastSpeechAppliedValueRef.current = currentInput
    speechDraftRangeRef.current = {
      start: selectionStart,
      end: selectionEnd,
      replacedText: currentInput.slice(selectionStart, selectionEnd),
      committedText: '',
      liveText: '',
    }
  }, [])
  const clearSpeechDraft = useCallback(() => {
    speechDraftRangeRef.current = null
    lastSpeechAppliedValueRef.current = null
  }, [])
  const botEnabled = !!botWorkspace && projectChatEnabled && !projectWindow && chatBridge?.kind !== 'runtime'
  const groupActive = useThreadChatSelector(activeThread?.id, state => Boolean(lastGroup(state.items)))
  const libraryEnabled = Boolean(window.desktop?.library && projectChatEnabled && !submitBlockedReason && !projectWindow && chatBridge?.kind === 'project'
    && !groupActive && homeComposerMode === 'normal' && !activeProject.pathMissing && libraryThreadAllowed(activeProject.id, activeThread))
  const composerScope = draftKey(activeProject.id, activeThread?.id)
  const drafts = useMemo(() => new ComposerDrafts(), [])
  const [draftLoading, setDraftLoading] = useState(false)
  const [draftMissing, setDraftMissing] = useState(false)
  const [draftError, setDraftError] = useState<'read' | 'save'>()
  const [retryDraft, setRetryDraft] = useState(0)
  useLayoutEffect(() => {
    setSubmitError('')
    setComposerHint('')
    setReferenceDraft(undefined)
    setReadingReference(false)
    setDraftError(undefined)
    referenceRequest.current++
    const transfer = keepDraftForThreadRef.current
    keepDraftForThreadRef.current = undefined
    const threadId = activeThread?.id
    activeThreadIdRef.current = threadId ?? ''
    const target = { bridge: chatBridge, scoped: !!projectWindow, libraryEnabled, project: activeProject, threadId, projects, threads, lang: locale }
    void drafts.open({
      key: composerScope, threadId, port: chatBridge?.bindDrafts?.() ?? (
        !projectChatEnabled && !projectWindow ? bindProjectDrafts(activeProject.id) : undefined
      ),
      restore: ref => restoreReference(ref, target),
      display: ({ text, files, loading, missing }) => {
        clearSpeechDraft()
        setComposerDraftValue(text)
        pendingAttachmentsRef.current = files
        setPendingAttachments(files)
        setDraftLoading(!!loading)
        setDraftMissing(!!missing)
      },
      failed: setDraftError,
    }, threadId && transfer?.threadId === threadId ? transfer.token : undefined)
    return () => drafts.close()
  }, [composerScope, drafts, chatBridge, projectChatEnabled, projectWindow, libraryEnabled, clearSpeechDraft, setComposerDraftValue, retryDraft])

  useLayoutEffect(() => {
    // 切换时上一个渲染周期的 state 仍在，只有已经归属本次输入框的值才能写入。
    if (inputValue !== inputValueRef.current || pendingAttachments !== pendingAttachmentsRef.current) return
    const changed = drafts.edit(inputValue, pendingAttachments)
    if (changed) {
      setDraftMissing(changed.missing)
      setDraftError(undefined)
    }
  }, [drafts, composerScope, inputValue, pendingAttachments])
  const discardSpeechDraftText = useCallback(() => {
    const draftRange = speechDraftRangeRef.current
    if (!draftRange) {
      clearSpeechDraft()
      return
    }

    const currentInput = inputValueRef.current
    const replacementStart = Math.max(0, Math.min(draftRange.start, currentInput.length))
    const replacementEnd = Math.max(replacementStart, Math.min(draftRange.end, currentInput.length))
    const nextValue = `${currentInput.slice(0, replacementStart)}${draftRange.replacedText}${currentInput.slice(replacementEnd)}`
    clearSpeechDraft()
    setComposerDraftValue(nextValue, replacementStart, replacementStart + draftRange.replacedText.length)
  }, [clearSpeechDraft, setComposerDraftValue])
  const replaceSpeechDraftText = useCallback((text: string) => {
    const cleanText = text.trim()
    const currentInput = inputValueRef.current

    if (!speechDraftRangeRef.current) {
      beginSpeechDraft()
    }

    const draftRange = speechDraftRangeRef.current
    if (!draftRange) return false

    let committedText = draftRange.committedText
    let liveText = draftRange.liveText
    if (committedText && (cleanText.startsWith(committedText) || cleanText.includes(committedText))) {
      committedText = ''
      liveText = cleanText
    } else if (shouldStartNewSpeechSegment(liveText, cleanText)) {
      committedText = joinSpeechSegments(committedText, liveText)
      liveText = cleanText
    } else {
      liveText = cleanText
    }

    const draftText = joinSpeechSegments(committedText, liveText)

    const replacementStart = Math.max(0, Math.min(draftRange.start, currentInput.length))
    const replacementEnd = Math.max(replacementStart, Math.min(draftRange.end, currentInput.length))
    const before = currentInput.slice(0, replacementStart)
    const after = currentInput.slice(replacementEnd)
    const leadingSpace = needsSpeechSeparator(before, draftText) ? ' ' : ''
    const trailingSpace = needsSpeechSeparator(draftText, after) ? ' ' : ''
    const insertion = draftText ? `${leadingSpace}${draftText}${trailingSpace}` : ''
    const nextValue = `${before}${insertion}${after}`
    const nextCursor = before.length + insertion.length

    speechDraftRangeRef.current = {
      start: replacementStart,
      end: nextCursor,
      replacedText: draftRange.replacedText,
      committedText,
      liveText,
    }
    inputValueRef.current = nextValue
    composerSelectionRef.current = { start: nextCursor, end: nextCursor }
    lastSpeechAppliedValueRef.current = nextValue
    setInputValue(nextValue)
    setComposerSelection({ start: nextCursor, end: nextCursor })
    requestAnimationFrame(() => {
      chatInputRef.current?.focus()
      chatInputRef.current?.setSelectionRange(nextCursor, nextCursor)
    })
    return draftText.length > 0
  }, [beginSpeechDraft])
  const speechRecognitionErrorMessage = useCallback(
    (code: string, fallback: string) => {
      if (code === 'speech_denied') return t('chat.voiceSpeechDenied')
      if (code === 'microphone_denied') return t('chat.voiceMicrophoneDenied')
      if (code === 'on_device_unavailable') return t('chat.voiceOnDeviceUnavailable')
      if (code === 'helper_start_failed') return t('chat.voiceHelperStartFailed')
      return fallback || t('chat.voiceError')
    },
    [t],
  )

  // --- Agent context catalog (skills/agents for slash & @) / Agent 上下文目录（斜杠与 @ 联想数据来源） ---

  const contextThreadId = activeThread?.id
  const storedCwd = useThreadChatSelector(contextThreadId, state => state.cwd)
  const legacyRoot = projectChatEnabled ? undefined : projectAgentContextRoot(activeProject, contextThreadId ? storedCwd : undefined)
  // Hide the previous catalog on the first render after a switch, before the
  // new effect runs. Paths are never included in the project-chat IPC request.
  const contextKey = JSON.stringify([activeProject.id, activeProject.path, activeProject.pathMissing,
    activeProject.space?.folders, contextThreadId, activeBot?.id, storedCwd, projectChatEnabled])
  const agentContext = contextReply?.key === contextKey ? contextReply.catalog : null

  // --- Effects: desktop IPC & settings sync / 副作用：桌面 IPC 与设置 ---

  useEffect(() => requestComposerAgentContext(chatBridge, contextThreadId, legacyRoot, catalog => {
    setContextReply({ key: contextKey, catalog })
  }), [chatBridge, contextThreadId, legacyRoot, contextKey])

  useEffect(() => {
    chatRun.syncRunStates(threadRunStates)
  }, [chatRun, threadRunStates])

  useEffect(() => {
    isRunningRef.current = isRunning
  }, [isRunning])

  useEffect(() => {
    composerSelectionRef.current = composerSelection
  }, [composerSelection])

  useEffect(() => {
    if (projectChatEnabled) return
    window.localStorage.setItem(PERMISSION_MODE_STORAGE_KEY, permissionMode)
  }, [permissionMode, projectChatEnabled])

  useEffect(() => {
    if (projectChatEnabled && brokerPermissionMode) setPermissionMode(brokerPermissionMode)
  }, [brokerPermissionMode, projectChatEnabled])

  useEffect(() => {
    globalDisplayModelRef.current = globalDisplayModel
  }, [globalDisplayModel])

  useEffect(() => {
    setTodoPanelOpen(false)
  }, [activeThread?.id])

  useEffect(() => {
    if (!hasVisibleTasks) setTodoPanelOpen(false)
  }, [hasVisibleTasks])

  useEffect(() => {
    if (!todoPanelOpen) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (todoPanelRef.current?.contains(target) || todoButtonRef.current?.contains(target)) return
      setTodoPanelOpen(false)
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setTodoPanelOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown, { capture: true })
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, { capture: true })
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [todoPanelOpen])

  useEffect(() => {
    if (!activeRunState) return
    onStatusChange(
      activeRunState.status === 'asking'
        ? t('chat.waitingForAnswer')
        : activeRunState.status === 'waiting'
          ? t('chat.waitingForPermission')
          : t('chat.statusProcessing'),
    )
  }, [activeRunState, onStatusChange, t])

  useEffect(() => {
    if (!speechRecognitionSupported) {
      setSpeechStatus('unsupported')
      return
    }

    let disposed = false
    let receivedEvent = false
    window.desktop?.getSpeechRecognitionStatus?.()
      .then((snapshot) => {
        if (!disposed && !receivedEvent) {
          rememberSpeechRecognitionGeneration(snapshot.generation)
          setSpeechStatus(snapshot.status)
        }
      })
      .catch(() => {
        if (!disposed && !receivedEvent) setSpeechStatus('error')
    })

    const unsubscribe = window.desktop?.onSpeechRecognitionEvent?.((event) => {
      const hasGeneration = typeof event.generation === 'number'
      if (hasGeneration && shouldIgnoreSpeechRecognitionEvent(event.generation)) return
      receivedEvent = true
      rememberSpeechRecognitionGeneration(event.generation)

      if (event.type === 'status') {
        setSpeechStatus(event.status)
        if (!ACTIVE_SPEECH_RECOGNITION_STATUSES.has(event.status)) {
          if (speechDraftRangeRef.current) discardSpeechDraftText()
          resolveSpeechRecognitionSettleWaiters()
        }
        if (event.status === 'requesting_permission') {
          onStatusChange(t('chat.voiceRequestingPermission'))
        } else if (event.status === 'listening') {
          ignoreSpeechRecognitionTextRef.current = false
          onStatusChange(t('chat.voiceListening'))
        } else if (event.status === 'transcribing') {
          onStatusChange(t('chat.voiceTranscribing'))
        }
        return
      }

      if (event.type === 'partial') {
        if (!hasGeneration && ignoreSpeechRecognitionTextRef.current) return
        replaceSpeechDraftText(event.text)
        return
      }

      if (event.type === 'final') {
        if (!hasGeneration && ignoreSpeechRecognitionTextRef.current) {
          resolveSpeechRecognitionSettleWaiters()
          return
        }
        if (event.text.trim()) {
          replaceSpeechDraftText(event.text)
          clearSpeechDraft()
          onStatusChange(t('chat.voiceInserted'))
        } else {
          discardSpeechDraftText()
          onStatusChange(t('chat.voiceNoSpeech'))
        }
        resolveSpeechRecognitionSettleWaiters(Boolean(event.text.trim()))
        return
      }

      const message = speechRecognitionErrorMessage(event.code, event.message)
      ignoreSpeechRecognitionTextRef.current = false
      discardSpeechDraftText()
      setSpeechStatus('error')
      resolveSpeechRecognitionSettleWaiters()
      onStatusChange(message)
    })

    return () => {
      disposed = true
      unsubscribe?.()
      resolveSpeechRecognitionSettleWaiters()
    }
  }, [
    clearSpeechDraft,
    discardSpeechDraftText,
    rememberSpeechRecognitionGeneration,
    onStatusChange,
    replaceSpeechDraftText,
    resolveSpeechRecognitionSettleWaiters,
    setSpeechStatus,
    shouldIgnoreSpeechRecognitionEvent,
    speechRecognitionErrorMessage,
    speechRecognitionSupported,
    t,
  ])

  const cliBackendSettingsRef = useRef<CliAgentBackendSettings | undefined>(cliBackendSettings)
  cliBackendSettingsRef.current = cliBackendSettings

  const applyGlobalModelFromSettings = useCallback(
    (snapshot: ClaudeAgentSettingsSnapshot, cliSettingsOverride?: CliAgentBackendSettings) => {
      const settings = snapshot.settings
      const effectiveCliSettings = cliSettingsOverride ?? cliBackendSettingsRef.current
      const slots = {
        primary: t('chat.modelSlotPrimary'),
        haiku: t('chat.modelSlotHaiku'),
        sonnet: t('chat.modelSlotSonnet'),
        opus: t('chat.modelSlotOpus'),
      }

      setClaudeSettingsSnapshot(snapshot)
      setModelMenuRows(buildAllModelPickRows(settings.providers, slots, t('chat.modelFallback'), effectiveCliSettings))
    },
    [t],
  )

  const applyProjectModelCatalog = useCallback((catalog: ProjectChatModelCatalog) => {
    const slots = {
      primary: t('chat.modelSlotPrimary'),
      haiku: t('chat.modelSlotHaiku'),
      sonnet: t('chat.modelSlotSonnet'),
      opus: t('chat.modelSlotOpus'),
    }
    // 子窗口目录只有公开字段，使用与主窗口相同的型号和工具映射。
    const rows = buildAllModelPickRows(catalog.providers.map(provider => ({
      ...provider, hasStoredCredential: true, apiKey: '', authToken: '', baseUrl: '', authMode: 'apiKey', presetId:'', apiKeyUrl:'',
    })), slots, t('chat.modelFallback'), catalog.cliBackends, catalog.backendCapabilities)
    setProjectModelCatalog(catalog)
    setModelMenuRows(rows)
  }, [t])

  useEffect(() => {
    if (!projectChatEnabled && claudeSettingsSnapshot && !isRunningRef.current) {
      onStatusChange(compactModelName(globalDisplayModel, t))
    }
  }, [claudeSettingsSnapshot, globalDisplayModel, onStatusChange, projectChatEnabled, t])

  useEffect(() => {
    setHomeComposerMode('normal')
  }, [homeModeResetKey])

  useEffect(() => {
    if (projectChatEnabled) {
      let sequence = 0
      let disposed = false
      const refresh = () => {
        const request = ++sequence
        void chatBridge?.getModelCatalog().then((result) => {
          if (disposed || request !== sequence) return
          setCatalogError(!result?.ok)
          if (result?.ok) applyProjectModelCatalog(result.value)
        }).catch(() => { if (!disposed && request === sequence) setCatalogError(true) })
      }
      refresh()
      window.addEventListener(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, refresh)
      return () => { disposed = true; window.removeEventListener(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, refresh) }
    }
    let legacySeq = 0
    let legacyDisposed = false
    const refreshLegacyCatalog = () => {
      const request = ++legacySeq
      Promise.all([
        window.claudeChat?.getSettings().catch(() => undefined),
        window.claudeChat?.getBackendSettings?.().catch(() => undefined),
      ])
        .then(([settingsSnap, cliSnap]) => {
          if (legacyDisposed || request !== legacySeq) return
          setCatalogError(!settingsSnap || !cliSnap)
          if (cliSnap) {
            cliBackendSettingsRef.current = cliSnap
            setCliBackendSettings(cliSnap)
          }
          if (settingsSnap) applyGlobalModelFromSettings(settingsSnap, cliSnap)
        })
        .catch(() => undefined)
    }
    refreshLegacyCatalog()

    const onSettingsChanged = (event: Event) => {
      legacySeq += 1
      applyGlobalModelFromSettings((event as CustomEvent<ClaudeAgentSettingsSnapshot>).detail)
    }
    window.addEventListener(CLAUDE_AGENT_SETTINGS_CHANGED_EVENT, onSettingsChanged)
    window.addEventListener(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, refreshLegacyCatalog)
    return () => {
      legacyDisposed = true
      window.removeEventListener(CLAUDE_AGENT_SETTINGS_CHANGED_EVENT, onSettingsChanged)
      window.removeEventListener(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, refreshLegacyCatalog)
    }
  }, [applyGlobalModelFromSettings, applyProjectModelCatalog, chatBridge, projectChatEnabled])

  // 后端改选只属于当前输入框。选齐以后再一次提交完整的线程绑定。
  const [pendingBackend, setPendingBackend] = useState<string>()
  const [applyingPick, setApplyingPick] = useState(false)
  const [pickerError, setPickerError] = useState('')
  const [handoffPending, setHandoffPending] = useState(false)
  const pickerGeneration = useRef(0)
  const boundBackend = resolveBackendId((boundPick ?? currentRow)?.backendId)
  const backend = pendingBackend ?? boundBackend
  // 直接进入聊天时也能发现工具型号，无需先打开全局设置。
  const lastModelProbe = useRef(new Map<string, number>())
  useEffect(() => {
    if (!modelPickerOpen || (backend !== 'codex' && backend !== 'antigravity')) return
    const now = Date.now()
    if (now - (lastModelProbe.current.get(backend) ?? 0) < 60000) return
    lastModelProbe.current.set(backend, now)
    void window.claudeChat?.manageTools?.({ action: 'account', id: backend }).catch(() => undefined)
  }, [backend, modelPickerOpen])
  const backendRows = modelMenuRows.filter(row => resolveBackendId(row.backendId) === backend)
  const effortOptions = !pendingBackend && currentRow && !legacyClaude
    ? availableEfforts(modelPickFromRow(currentRow), projectChatEnabled ? projectModelCatalog?.cliBackends : cliBackendSettings) : []
  // ACP 将一个系列的不同强度列成多个 id。模型菜单仅展示系列，强度交给相邻控件。
  const visibleModelRows = backend !== 'antigravity' ? backendRows : backendRows.filter((row, index) => {
    const family = agyVariant(row.anthropicModelId).family
    if (currentRow && boundBackend === backend && agyVariant(currentRow.anthropicModelId).family === family) return row === currentRow
    return index === backendRows.findIndex(candidate => agyVariant(candidate.anthropicModelId).family === family)
  })
  const pickerLocked = isRunning || submitting || applyingPick || Boolean(activeUserInputPrompt || activeReadOnlyPrompt)
  const permissionManaged = projectChatEnabled && !chatBridge?.setPermissionMode
  const capabilitiesOf = (id: string) => projectModelCatalog?.backendCapabilities?.[id]
    ?? legacyBackends.find(item => item.id === id)?.capabilities
  const capabilities = capabilitiesOf(boundBackend)
  const smartFallback = effectiveChatPermission('auto', capabilities, currentRow ? modelPickFromRow(currentRow) : boundPick, permissionManaged) !== 'auto'
  const permissionModeRows = useMemo(() => getPermissionModeRows(t).map(row =>
    row.mode === 'auto' && smartFallback ? { ...row, description: t('chat.smartFallbackDesc') } : row
  ), [smartFallback, t])
  const displayedMode = permissionManaged && permissionMode === 'bypassPermissions' ? 'default' : permissionMode
  const permissionModeLabel = displayedMode === 'auto' && smartFallback
    ? t('chat.smartFallback') : permissionModeRows.find(row => row.mode === displayedMode)?.label ?? t('chat.permissionModeAuto')
  const permissionForRow = (row: ChatModelMenuRow) => {
    const mode = effectiveChatPermission(displayedMode, capabilitiesOf(resolveBackendId(row.backendId)), modelPickFromRow(row), permissionManaged)
    return permissionModeRows.find(item => item.mode === mode)?.label ?? permissionModeLabel
  }
  const toolSettings = projectChatEnabled ? projectModelCatalog?.cliBackends : cliBackendSettings
  const needDefault = !legacyClaude && !(activeThread ? activeThreadModelPick : projectHomeModelPick)
  const modelLoadError = catalogError || (needDefault && projectDefaultStatus === 'error')
  const checking = Object.values(toolSettings?.backends ?? {}).some(item => item?.nativeIssue === 'checking')
  const loadingModels = !defaults || (needDefault && projectDefaultStatus === 'loading') ||
    (checking && (needDefault || !currentRow))
  const missingModel = !modelLoadError && !loadingModels && (!backendRows.length || (!pendingBackend && !currentRow))
  const noTools = missingModel && !modelMenuRows.length
  const setupTarget = toolSetupTarget(toolSettings, pendingBackend ?? (boundPick || legacyClaude ? boundBackend : undefined))
  const setupIssue = toolSettings?.backends[setupTarget]?.nativeIssue
  const changedBotModel = !!profile?.modelPick && !sameModelPick(profile.modelPick, boundPick)
  const unavailableBotModel = botEnabled && !!profile?.modelPick && !profile.archived && !loadingModels &&
    !modelLoadError && !modelRowForPick(modelMenuRows, profile.modelPick)
  const botIssue = botEnabled && activeBot && botWorkspace.loaded && (!profile || profile.archived)
    ? (locale === 'en' ? 'Bot unavailable. Check Bot manager.' : '助手已停用或不可用，请在 Bot 管理里检查。')
    : unavailableBotModel ? (locale === 'en' ? 'This bot’s model is unavailable. Check the connection or change its model.' : '这位 Bot 的模型不可用，请检查连接或更换模型。')
    : changedBotModel ? (locale === 'en' ? 'Select the assistant to apply its new model.' : '模型已更新，请点助手名称应用新模型。') : ''
  const switchOptions = missingModel && !profile?.modelPick && !botIssue && !pendingBackend
    ? modelSwitchOptions(modelMenuRows, defaults) : []
  const unbound = !boundPick && !currentRow && !legacyClaude && !pendingBackend
  const chooseTool = unbound && switchOptions.length > 0
  const setupTool = toolSettings?.backends[setupTarget]
  const chooseAccount = noTools && unbound && !Object.values(toolSettings?.backends ?? {}).some(tool =>
    tool.installed || (tool.enabled && tool.nativeIssue === 'path'))
  const setupLabel = chooseAccount ? t('chat.connectTool')
    : setupIssue === 'path' ? t('chat.openPath')
    : setupIssue === 'executable' ? t('chat.openRepair')
    : setupIssue === 'login' ? t('chat.openSignIn')
    : setupTool?.installed && !setupTool.enabled ? t('chat.openEnable')
    : noTools && !setupTool?.installed ? t('chat.openInstall')
    : setupIssue === 'connection' ? t('chat.openRepair')
    : t('chat.configureBackend')
  const unavailableMessage = chooseTool
    ? t(switchOptions.every(row => row.unconfirmedAccount) ? 'chat.confirmAccount' : 'chat.chooseTool')
    : chooseAccount ? t('chat.noBackendModels')
    : setupIssue === 'executable' ? t('chat.checkVersion', { tool: backendDisplayName(setupTarget) })
    : setupIssue === 'path' ? t('chat.repairPath', { tool: backendDisplayName(setupTarget) })
    : setupTool?.installed && !setupTool.enabled ? t('chat.enableToChat', { tool: backendDisplayName(setupTarget) })
    : !noTools ? t('chat.modelUnavailable')
    : setupIssue === 'login' ? t('chat.signInToChat', { tool: backendDisplayName(setupTarget) })
    : setupIssue === 'connection' ? t('chat.reconnectToChat', { tool: backendDisplayName(setupTarget) })
    : t('chat.noBackendModels')
  const selectionIssue = botIssue || (modelLoadError ? t('chat.errorGeneric') : loadingModels ? t('chat.loadingModels')
    : pickerError || (missingModel ? unavailableMessage
      : pendingBackend || applyingPick ? t('chat.chooseModel') : ''))
  const inputIssue = (text: string, files: ClaudeChatAttachment[], row?: ChatModelMenuRow) => {
    if (text.trim().toLowerCase() === '/goal') return t('chat.goalRequired')
    if (isCompactCommand(text) && files.length) return t('chat.compactAttachments')
    const { libraryRefs, attachments } = splitComposerReferences(files)
    if (libraryRefs.length && !libraryEnabled) return t('chat.libraryUnavailable')
    if (libraryRefs.length && !text.trim()) return t('chat.libraryQuestion')
    const issue = attachmentIssue(attachments, Boolean(row?.supportsImages))
    return issue ? issue.name + ' · ' + t(`chat.${issue.reason}`) : ''
  }
  const focusDraft = useCallback(() => {
    const input = chatInputRef.current
    if (!input) return
    input.focus({ preventScroll: true })
    input.setSelectionRange(composerSelectionRef.current.start, composerSelectionRef.current.end)
  }, [])
  useLayoutEffect(() => {
    referenceRequest.current++
    setComposerHint('')
    setReferenceDraft(undefined)
    setReadingReference(false)
    setDismissedAutocompleteKey('')
    pickerGeneration.current++
    setPendingBackend(undefined)
    setPickerError('')
    setApplyingPick(false)
    setHandoffPending(false)
    setModelPickerOpen(false)
    setSubmitError('')
    setPermissionModeOpen(false)
  }, [activeProject.id, activeThread?.id])
  useEffect(() => {
    if (pickerLocked) {
      setModelPickerOpen(false)
      setPermissionModeOpen(false)
    }
  }, [pickerLocked])
  const changeBackend = (value?: string, previewOnly = false) => {
    if (pickerLocked) return
    const next = value === boundBackend ? undefined : value
    const matching = !previewOnly && next && matchingAccountRow(modelMenuRows,currentRow,next)
    if (matching) {
      void pickChatMenuRow(matching, next)
      return
    }
    setPendingBackend(next)
    setSubmitError('')
    setPickerError('')
    setPermissionModeOpen(false)
    setModelPickerOpen(Boolean(value))
    if (!value) focusDraft()
  }

  // --- Composer autocomplete: slash commands, @mentions, debounced file search / 输入框联想：斜杠、@ 与防抖文件搜索 ---

  const activeComposerTrigger = useMemo(() => {
    const trigger = getComposerTrigger(inputValue, composerSelection.start, composerSelection.end)
    // 完整点名在回车时发送。文件、对话和不匹配的名称仍走原有补全。
    if (
      allowGroup &&
      trigger?.kind === 'mention' &&
      trigger.start === 0 &&
      mentionQuery(trigger.query).filter !== 'library' &&
      groupIntent(inputValue, [...modelMenuRows.map(modelPickFromRow), ...groupBotPicks(bots,boundPick)], [],
        groupHost(boundPick,activeBot,bots))
    )
      return null
    return trigger
  }, [composerSelection.end, composerSelection.start, inputValue, allowGroup, modelMenuRows, boundPick, activeBot, bots])
  const activeAutocompleteKey = activeComposerTrigger
    ? `${activeComposerTrigger.kind}:${activeComposerTrigger.start}:${activeComposerTrigger.query}`
    : ''
  const showSuggestions = !blockAdd && Boolean(activeComposerTrigger) && activeAutocompleteKey !== dismissedAutocompleteKey
    && !readingReference && !referenceDraft && !isComposingText && !modelPickerOpen && !permissionModeOpen
  const mentions = useComposerMentions({
    trigger: showSuggestions ? activeComposerTrigger : null,
    project: activeProject, threadId: activeThread?.id, threads, projects, bridge: chatBridge,
    scoped: Boolean(projectWindow) || chatBridge?.kind === 'runtime',
    libraryEnabled,
  })
  // Scoped windows have no access to the global session snapshot. Ask their
  // own broker only when browsing commands and discard late model/thread replies.
  const scopedStatusKey = projectWindow && hasMessages && activeThread
    ? JSON.stringify([contextKey, boundBackend, boundPick?.providerId, boundPick?.anthropicModel])
    : ''
  const [scopedStatus, setScopedStatus] = useState<{ key: string; value: ProjectChatThreadStatus }>()
  const browsingCommands = showSuggestions && activeComposerTrigger?.kind === 'slash'
  useEffect(() => {
    const threadId = activeThread?.id
    if (!browsingCommands || !scopedStatusKey || !threadId || !chatBridge?.getThreadStatus) return
    let active = true
    void chatBridge.getThreadStatus({ threadId }).then(result => {
      if (!active) return
      setScopedStatus(result?.ok && result.value.threadId === threadId
        ? { key: scopedStatusKey, value: result.value } : undefined)
    }).catch(() => { if (active) setScopedStatus(undefined) })
    return () => { active = false }
  }, [browsingCommands, scopedStatusKey, activeThread?.id, chatBridge])
  const currentStatus = projectWindow
    ? scopedStatus?.key === scopedStatusKey ? scopedStatus.value : undefined
    : activeThread && agentStatusSnapshot?.threadId === activeThread.id
      && agentStatusSnapshot.backendId === boundBackend && agentStatusSnapshot.sessionId === activeThreadSessionId
      ? agentStatusSnapshot : undefined
  const nativeCommands = currentStatus?.slashCommands
  const aside = onOpenAside ? true : !activeThread && !privateChat && !personal && !projectWindow && chatBridge?.kind !== 'runtime'
    ? 'needs-thread' as const : false
  const groupEnabled = allowGroup && !privateChat && projectChatEnabled && homeComposerMode === 'normal'
  const newChatTarget = privateChat ? 'private' : isGroupHome(activeProject.id) ? 'unavailable'
    : groupEnabled && activeThread ? 'branch' : 'regular'
  const composerSuggestions = useMemo(
    () => buildComposerSuggestions(activeComposerTrigger, agentContext, mentions.files, mentions.chats, t,
      { recent: recentCommands, native: nativeCommands, aside, newChatTarget, projectFiles: !internalChat }, libraryEnabled ? mentions.library : undefined),
    [activeComposerTrigger, agentContext, mentions.files, mentions.chats, t, recentCommands, nativeCommands, aside, newChatTarget, internalChat, libraryEnabled, mentions.library],
  )
  // A browser prefix is not a prompt. Esc dismisses the lookup and leaves the
  // token available as literal text. Ordinary slash commands can still be sent.
  const lookupPending = showSuggestions && (activeComposerTrigger?.kind === 'mention'
    || (activeComposerTrigger?.kind === 'slash' && /^(?:$|(?:skill|more):)/i.test(activeComposerTrigger.query)))
  const composerAutocompleteOpen = showSuggestions && (composerSuggestions.length > 0 || lookupPending)

  useLayoutEffect(() => {
    setComposerSuggestionIndex(0)
  }, [activeAutocompleteKey])
  useLayoutEffect(() => {
    if (composerSuggestionIndex >= composerSuggestions.length) setComposerSuggestionIndex(0)
  }, [composerSuggestionIndex, composerSuggestions.length])

  useLayoutEffect(() => {
    if (!composerAutocompleteOpen || !chatInputRef.current) {
      composerAutocompleteBoxKeyRef.current = ''
      setComposerAutocompleteBox((current) => current === null ? current : null)
      return
    }

    if (composerAutocompleteBoxKeyRef.current === activeAutocompleteKey) return
    composerAutocompleteBoxKeyRef.current = activeAutocompleteKey

    const gap = 8
    const pad = 8
    const maxListPx = 320

    const sync = () => {
      const input = chatInputRef.current
      if (!input) return
      const composer = input.closest('.chat-composer') ?? input
      const r = composer.getBoundingClientRect()
      const width = Math.min(Math.max(r.width, 280), window.innerWidth - pad * 2)
      let left = r.left
      if (left + width > window.innerWidth - pad) left = window.innerWidth - pad - width
      if (left < pad) left = pad
      const bottom = window.innerHeight - r.top + gap
      const maxHeight = Math.min(maxListPx, Math.max(120, r.top - pad - gap))
      setComposerAutocompleteBox((current) =>
        current?.left === left &&
        current.bottom === bottom &&
        current.width === width &&
        current.maxHeight === maxHeight
          ? current
          : { left, bottom, width, maxHeight },
      )
    }

    sync()
    window.addEventListener('resize', sync)
    document.addEventListener('scroll', sync, true)
    return () => {
      window.removeEventListener('resize', sync)
      document.removeEventListener('scroll', sync, true)
    }
  }, [activeAutocompleteKey, composerAutocompleteOpen])

  useEffect(() => {
    if (!composerAutocompleteOpen) return
    const onPointerDown = (event: MouseEvent) => {
      const t = event.target as Node | null
      if (!t) return
      if (chatInputRef.current?.contains(t)) return
      if (composerAutocompleteSurfaceRef.current?.contains(t)) return
      setDismissedAutocompleteKey(activeAutocompleteKey)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [activeAutocompleteKey, composerAutocompleteOpen])

  // --- Model & permission pickers: floating position + click-outside / 模型与权限选择器：浮层定位与点击外部关闭 ---

  const pickChatMenuRow = async (row: ChatModelMenuRow, target = backend, effort?: ReasoningEffort | null) => {
    if (pickerLocked || !modelMenuRows.includes(row) || resolveBackendId(row.backendId) !== target) return false
    const generation = ++pickerGeneration.current
    const applied = () => {
      setModelPickerOpen(false)
      setPendingBackend(undefined)
      setSubmitError('')
      setPickerError('')
      if (hasMessages && !sameModelTarget(boundPick, pick)) setHandoffPending(true)
      focusDraft()
    }
    const base = modelPickFromRow(row)
    const inherited = sameModelTarget(boundPick,base) ? boundPick?.reasoningEffort : undefined
    const pick = { ...base, ...effortField(effort === undefined ? inherited : effort) }
    if (activeThread?.id) {
      if (projectChatEnabled) {
        setApplyingPick(true)
        try {
          if(groupRef.current&&!await groupRef.current.stop())return false
          const result = await chatBridge?.setThreadModel({ threadId: activeThread.id, modelPick: pick })
          if (generation !== pickerGeneration.current) return false
          if (!result?.ok) setPickerError(result?.error.message ?? t('chat.errorGeneric'))
          else applied()
          return Boolean(result?.ok)
        } catch {
          if (generation === pickerGeneration.current) setPickerError(t('chat.errorGeneric'))
        } finally {
          if (generation === pickerGeneration.current) setApplyingPick(false)
        }
        return false
      }
      currentModelPickRef.current = pick
      setThreadChatState(activeThread.id, (prev) => {
        const changed = !sameModelTarget(prev.modelPick, pick)
        return {
          ...prev,
          model: pick.anthropicModel,
          modelPick: pick,
          sessionId: changed ? undefined : prev.sessionId,
          sessionBackendId: changed ? undefined : prev.sessionBackendId,
        }
      })
      applied()
      return true
    }

    onProjectHomeModelPickChange(activeProject.id, pick)
    currentModelPickRef.current = pick
    applied()
    return true
  }

  useLayoutEffect(() => {
    if (!modelPickerOpen || !modelPopoverAnchorRef.current) {
      setModelPopoverBox(null)
      return
    }
    const gap = 6
    const pad = 8
    const maxListPx = 476

    const sync = () => {
      const anchor = modelPopoverAnchorRef.current
      if (!anchor) return
      const r = anchor.getBoundingClientRect()
      const spaceAbove = r.top - pad
      const maxH = Math.min(maxListPx, Math.max(100, spaceAbove))
      const minWidth = Math.max(r.width, 248)
      const vw = window.innerWidth
      const width = Math.min(Math.max(minWidth, 354), vw - pad * 2)
      const left = Math.max(pad, Math.min(r.left, vw - pad - width))
      const bottom = window.innerHeight - r.top + gap
      setModelPopoverBox({ left, bottom, width, maxHeight: maxH })
    }

    sync()
    window.addEventListener('resize', sync)
    document.addEventListener('scroll', sync, true)
    return () => {
      window.removeEventListener('resize', sync)
      document.removeEventListener('scroll', sync, true)
    }
  }, [modelPickerOpen, modelMenuRows.length])

  useLayoutEffect(() => {
    if (!permissionModeOpen || !permissionModePopoverAnchorRef.current) {
      setPermissionModePopoverBox(null)
      return
    }
    const gap = 6
    const pad = 8
    const maxListPx = 420

    const sync = () => {
      const anchor = permissionModePopoverAnchorRef.current
      if (!anchor) return
      const r = anchor.getBoundingClientRect()
      const spaceAbove = r.top - pad
      const maxH = Math.min(maxListPx, Math.max(120, spaceAbove))
      const minWidth = Math.max(r.width, 248)
      const vw = window.innerWidth
      let width = Math.min(Math.max(minWidth, 326), vw - pad * 2)
      let left = r.left
      if (left + width > vw - pad) left = vw - pad - width
      if (left < pad) left = pad
      const bottom = window.innerHeight - r.top + gap
      setPermissionModePopoverBox({ left, bottom, width, maxHeight: maxH })
    }

    sync()
    window.addEventListener('resize', sync)
    document.addEventListener('scroll', sync, true)
    return () => {
      window.removeEventListener('resize', sync)
      document.removeEventListener('scroll', sync, true)
    }
  }, [permissionModeOpen, permissionModeRows.length])

  useEffect(() => {
    if (!modelPickerOpen) return
    const onPointerDown = (event: MouseEvent) => {
      const t = event.target as Node | null
      if (!t) return
      if (modelPickerRef.current?.contains(t)) return
      if (modelPopoverSurfaceRef.current?.contains(t)) return
      setPendingBackend(undefined)
      setModelPickerOpen(false)
    }
    const onKeyDown = (event: WindowEventMap['keydown']) => {
      if (event.key === 'Escape') { setPendingBackend(undefined); setModelPickerOpen(false); focusDraft() }
    }
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [modelPickerOpen, focusDraft])

  useEffect(() => {
    if (!permissionModeOpen) return
    const onPointerDown = (event: MouseEvent) => {
      const t = event.target as Node | null
      if (!t) return
      if (permissionModePickerRef.current?.contains(t)) return
      if (permissionModePopoverSurfaceRef.current?.contains(t)) return
      setPermissionModeOpen(false)
    }
    const onKeyDown = (event: WindowEventMap['keydown']) => {
      if (event.key === 'Escape') { setPermissionModeOpen(false); focusDraft() }
    }
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [permissionModeOpen, focusDraft])

  // --- Transcript region: stick to bottom, resize observer, “scroll to latest” chip / 会话区：吸底、ResizeObserver、回到底部按钮 ---

  const syncScrollButtonVisibility = useCallback(() => {
    const sr = scrollRegionRef.current
    if (!sr || sr.hidden) {
      setShowScrollButton(false)
      return
    }
    setShowScrollButton((prev) => shouldShowScrollToBottom(sr, prev))
  }, [])

  const saveActiveThreadScrollTop = useCallback(() => {
    const threadId = activeThreadIdRef.current
    const sr = scrollRegionRef.current
    if (!threadId || !sr) return
    threadScrollTopRef.current.set(threadId, sr.scrollTop)
  }, [])

  const restoreThreadScrollTop = useCallback(
    (threadId: string) => {
      const sr = scrollRegionRef.current
      const savedTop = threadScrollTopRef.current.get(threadId)
      if (!sr || savedTop === undefined) return false
      const maxTop = Math.max(0, sr.scrollHeight - sr.clientHeight)
      const previousScrollBehavior = sr.style.scrollBehavior
      sr.style.scrollBehavior = 'auto'
      sr.scrollTop = Math.min(savedTop, maxTop)
      sr.style.scrollBehavior = previousScrollBehavior
      syncScrollButtonVisibility()
      return true
    },
    [syncScrollButtonVisibility],
  )

  useLayoutEffect(() => {
    return () => saveActiveThreadScrollTop()
  }, [activeThread?.id, saveActiveThreadScrollTop])

  useEffect(() => {
    const nextThreadId = activeThread?.id ?? ''
    const hasSavedScrollTop = nextThreadId ? threadScrollTopRef.current.has(nextThreadId) : false
    activeThreadIdRef.current = nextThreadId
    isFirstTranscriptLayoutRef.current = true
    scrollIntentRef.current = hasSavedScrollTop ? 'none' : 'force-bottom'
    setShowScrollButton(false)
    setModelPickerOpen(false)
    let frame = 0
    if (hasSavedScrollTop) {
      frame = window.requestAnimationFrame(() => {
        restoreThreadScrollTop(nextThreadId)
      })
    }

    return () => {
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [activeThread?.id, activeProject.id, restoreThreadScrollTop])

  const suppressTranscriptResizeStick = useCallback((durationMs = 320) => {
    suppressTranscriptResizeStickRef.current = true
    if (suppressTranscriptResizeStickTimerRef.current !== null) {
      window.clearTimeout(suppressTranscriptResizeStickTimerRef.current)
    }
    suppressTranscriptResizeStickTimerRef.current = window.setTimeout(() => {
      suppressTranscriptResizeStickRef.current = false
      suppressTranscriptResizeStickTimerRef.current = null
    }, durationMs)
  }, [])

  const notifyUserMessageEditDismissed = useCallback(() => {
    suppressTranscriptResizeStick(280)
  }, [suppressTranscriptResizeStick])

  useEffect(() => {
    const onProcessTraceToggle = () => suppressTranscriptResizeStick(360)
    window.addEventListener(PROCESS_TRACE_TOGGLE_EVENT, onProcessTraceToggle)
    return () => window.removeEventListener(PROCESS_TRACE_TOGGLE_EVENT, onProcessTraceToggle)
  }, [suppressTranscriptResizeStick])

  useEffect(() => {
    return () => {
      if (suppressTranscriptResizeStickTimerRef.current !== null) {
        window.clearTimeout(suppressTranscriptResizeStickTimerRef.current)
      }
      if (searchHighlightTimerRef.current !== null) {
        window.clearTimeout(searchHighlightTimerRef.current)
      }
    }
  }, [])

  useLayoutEffect(() => {
    const sr = scrollRegionRef.current
    if (!sr || !hasMessages) {
      isFirstTranscriptLayoutRef.current = false
      setShowScrollButton(false)
      return
    }
    const transcriptEl = sr.querySelector('.chat-transcript')
    if (transcriptEl?.querySelector('.chat-message-edit')) {
      scrollIntentRef.current = 'none'
      syncScrollButtonVisibility()
      return
    }
    if (suppressTranscriptResizeStickRef.current) {
      scrollIntentRef.current = 'none'
      syncScrollButtonVisibility()
      return
    }
    const activeThreadId = activeThread?.id ?? ''
    const hasSavedScrollTop = activeThreadId ? threadScrollTopRef.current.has(activeThreadId) : false
    let stick = scrollIntentRef.current === 'force-bottom' || isNearBottom(sr)
    if (isFirstTranscriptLayoutRef.current) {
      if (hasSavedScrollTop && restoreThreadScrollTop(activeThreadId)) {
        scrollIntentRef.current = 'none'
        isFirstTranscriptLayoutRef.current = false
        return
      }
      stick = true
      isFirstTranscriptLayoutRef.current = false
    }
    scrollIntentRef.current = 'none'
    if (stick) {
      sr.scrollTo({ top: sr.scrollHeight, behavior: 'auto' })
      saveActiveThreadScrollTop()
      setShowScrollButton(false)
    } else {
      syncScrollButtonVisibility()
    }
    // 内容增长由下面的 ResizeObserver 负责吸底；这里只处理切换线程与首次布局，
    // 因此不再随每条 delta 重跑。
  }, [activeThread?.id, hasMessages, restoreThreadScrollTop, saveActiveThreadScrollTop, syncScrollButtonVisibility])

  useEffect(() => {
    const sr = scrollRegionRef.current
    if (!sr) return
    const onScroll = () => {
      if (!hasMessages) return
      saveActiveThreadScrollTop()
      syncScrollButtonVisibility()
    }
    sr.addEventListener('scroll', onScroll, { passive: true })
    return () => sr.removeEventListener('scroll', onScroll)
  }, [hasMessages, saveActiveThreadScrollTop, syncScrollButtonVisibility])

  useEffect(() => {
    const sr = scrollRegionRef.current
    const transcript = sr?.querySelector('.chat-transcript')
    if (!sr || !transcript || !hasMessages) return

    let lastHeight=transcript.scrollHeight
    const ro = new ResizeObserver(() => {
      const growth=Math.max(0,transcript.scrollHeight-lastHeight)
      lastHeight=transcript.scrollHeight
      if (transcript.querySelector('.chat-message-edit')) {
        syncScrollButtonVisibility()
        return
      }
      if (suppressTranscriptResizeStickRef.current) {
        syncScrollButtonVisibility()
        return
      }
      // 群聊整段到达时以增长前的底部距离为准。用户往上翻过则保持阅读位置。
      const followedGroup = growth>0 && transcript.querySelector('.group-speaker') && isNearBottom(sr,growth+56)
      if (scrollIntentRef.current === 'force-bottom' || isNearBottom(sr) || followedGroup) {
        sr.scrollTo({ top: sr.scrollHeight, behavior: 'auto' })
        setShowScrollButton(false)
        return
      }
      syncScrollButtonVisibility()
    })
    ro.observe(transcript)
    return () => ro.disconnect()
  }, [hasMessages, syncScrollButtonVisibility])

  // --- Composer `<textarea>` auto height (cap 180px) / 输入框自适应高度（上限 180px）---

  const resizeComposer = useCallback(() => {
    const ta = chatInputRef.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = `${Math.min(ta.scrollHeight, 180)}px`
  }, [])

  useLayoutEffect(() => {
    resizeComposer()
  }, [inputValue, resizeComposer])

  const scrollToBottom = useCallback((behavior: ScrollBehavior) => {
    const sr = scrollRegionRef.current
    if (!sr) return
    const threadId = activeThreadIdRef.current
    const targetTop = Math.max(0, sr.scrollHeight - sr.clientHeight)
    sr.scrollTo({ top: sr.scrollHeight, behavior })
    if (threadId) threadScrollTopRef.current.set(threadId, targetTop)
    setShowScrollButton(false)
  }, [])

  // --- Chat Run adapter / Chat Run 的 React adapter ---

  const getActiveSubmitTarget = useCallback((): SubmitPromptTarget | undefined => {
    if (!activeThread) return undefined
    const projectForThread = projects.find((project) => project.id === activeThread.projectId) ?? activeProject
    return {
      threadId: activeThread.id,
      project: projectForThread,
      promptMode: promptModeForThreadPurpose(activeThread.purpose),
    }
  }, [activeProject, activeThread, projects])

  const applyChatRunTransition = useCallback(
    (transition: ChatRunTransition) => {
      if (transition.updateState) {
        const applyState = () => setThreadChatState(transition.threadId, transition.updateState!)
        if (transition.flush) flushSync(applyState)
        else applyState()
      }
      if (transition.clearCompletion) {
        onThreadCompletionStateChange(transition.threadId, null)
      }
      if (transition.runState !== undefined) {
        onThreadRunStateChange(transition.threadId, transition.runState)
        if (transition.runState) {
          agentCommandChannel.reportThreadStatus(transition.threadId, transition.runState.status)
        }
      }
      if (transition.prompt) {
        setPendingUserInputPrompts((prev) =>
          prev.some((item) => item.permissionRequestId === transition.prompt?.permissionRequestId)
            ? prev
            : [...prev, transition.prompt!],
        )
        if (activeThreadIdRef.current === transition.threadId) {
          onStatusChange(
            transition.prompt.type === 'ask_user_question'
              ? t('chat.waitingForAnswer')
              : t('chat.waitingForPermission'),
          )
        }
      }
      if (transition.removePromptsForRequest) {
        setPendingUserInputPrompts((prev) =>
          prev.filter((item) => item.requestId !== transition.removePromptsForRequest),
        )
      }
      if (transition.markCompleted) {
        onThreadCompletionStateChange(
          transition.threadId,
          activeThreadIdRef.current === transition.threadId ? null : Date.now(),
        )
      }
      if (transition.scrollToBottom && activeThreadIdRef.current === transition.threadId) {
        scrollIntentRef.current = 'force-bottom'
      }
      if (!transition.terminal) return
      agentCommandChannel.reportThreadStatus(
        transition.threadId,
        transition.terminal.kind === 'result'
          ? 'succeeded'
          : transition.terminal.kind === 'error'
            ? 'failed'
            : 'cancelled',
        transition.terminal.kind === 'error' ? transition.terminal.code : undefined,
      )
      if (!transition.threadId || activeThreadIdRef.current === transition.threadId) {
        if (transition.terminal.kind === 'result') {
          onStatusChange(compactModelName(globalDisplayModelRef.current, t))
        } else if (transition.terminal.kind === 'error') {
          onStatusChange(
            transition.terminal.code === 'missing_api_key'
              ? t('chat.missingApiKey')
              : t('chat.errorGeneric'),
          )
        } else {
          onStatusChange(t('chat.stoppedStatus'))
        }
      }
      if (transition.terminal.kind !== 'cancelled') playAgentDoneSound()
    },
    [onStatusChange, onThreadCompletionStateChange, onThreadRunStateChange, setThreadChatState, t],
  )

  // --- Fold every Agent event through the Chat Run interface / 所有 Agent 事件统一穿过 Chat Run interface ---

  const handleClaudeEvent = useCallback(
    (event: ClaudeChatEvent) => {
      applyChatRunTransition(
        chatRun.handleEvent(event, {
          activeThreadId: activeThreadIdRef.current,
          fallbackModel: globalDisplayModelRef.current,
          stoppedBody: t('chat.stoppedBody'),
        }),
      )
    },
    [applyChatRunTransition, chatRun, t],
  )

  useEffect(() => {
    if (projectChatEnabled) return
    const unsub = window.claudeChat?.onEvent((ev) => handleClaudeEvent(ev))
    return () => {
      unsub?.()
    }
  }, [handleClaudeEvent, projectChatEnabled])

  // --- `submitPrompt`: optimistic user row, pending id → real `requestId`, bridge errors / 发送：乐观用户消息、pending id 对齐真实 requestId、桥接错误处理 ---

  const submitPrompt = async (
    rawText: string,
    target?: SubmitPromptTarget,
    attachmentsForSubmit: ClaudeChatAttachment[] = [],
    submittedDraft?: DraftToken,
  ): Promise<boolean> => {
    const text = rawText.trim()
    if (!text && attachmentsForSubmit.length === 0) return false
    if (submitBlockedReason) {
      onStatusChange(submitBlockedReason)
      return false
    }
    if (text.toLowerCase() === '/status' && attachmentsForSubmit.length === 0) {
      if (!target?.preserveComposerDraft) drafts.accept(submittedDraft)
      window.dispatchEvent(new CustomEvent(OPEN_AGENT_STATUS_EVENT, { detail: { refresh: true } }))
      onStatusChange(t('chat.statusPanelOpened'))
      return true
    }
    const differentThread = Boolean(target?.threadId && target.threadId !== activeThread?.id)
    const requestedPick = target?.modelPick ?? (differentThread ? threadChatStore.read(target?.threadId).modelPick : boundPick)
    const row = requestedPick ? modelRowForPick(modelMenuRows, requestedPick) : currentRow
    const legacyUnavailable = differentThread && !requestedPick && !modelMenuRows.some(item => resolveBackendId(item.backendId) === 'claude-code')
    const blocked = (!differentThread && selectionIssue) || (legacyUnavailable || (requestedPick && !row)
      ? t('chat.modelUnavailable')
      : inputIssue(text, attachmentsForSubmit, row))
    if (blocked) { onStatusChange(blocked); return false }
    const isLocalCompactCommand = isCompactCommand(text) && attachmentsForSubmit.length === 0
    const projectForSubmit =
      target?.project ?? (activeThread ? projects.find((project) => project.id === activeThread.projectId) : undefined) ?? activeProject

    if (projectChatEnabled) {
      if (!chatBridge) return reportSubmission()
      const directoryMissing = differentThread || projectForSubmit.id !== activeProject.id
        ? await targetThreadDirectoryMissing(projectForSubmit, threadChatStore.read(target?.threadId).cwd)
        : activeDirectoryMissing
      if (directoryMissing) {
        onStatusChange(t('shell.projectPathMissingSubmitBlocked'))
        return false
      }
      let threadId = target?.threadId ?? activeThread?.id
      const createdHere = !threadId
      const { attachments, libraryRefs } = splitComposerReferences(attachmentsForSubmit)
      if (libraryRefs.length) {
        if (!libraryEnabled || differentThread || projectForSubmit.id !== activeProject.id || !drafts.current(submittedDraft)) return false
        // 在创建对话之前发现已移除的资料。最终授权始终由主进程执行。
        const current = await window.desktop?.library?.mentions(projectForSubmit.id, '', libraryRefs).catch(() => undefined)
        if (!drafts.current(submittedDraft)) return false
        if (!current || !libraryRefs.every(ref => current.some(item => item.kind === ref.kind && item.id === ref.id))) {
          setComposerHint(t('chat.libraryUnavailable'))
          return false
        }
      }
      const modelPickForSubmit = requestedPick ?? (differentThread || legacyClaude || !row ? undefined : modelPickFromRow(row))
      if (!threadId && submittedDraft && pendingThread.current?.target === submittedDraft.target) {
        threadId = pendingThread.current.threadId
      }
      if (!threadId) {
        const created = await chatBridge.createThread({ title: t('thread.newThreadTitle') })
        if (brokerScopeIdRef.current !== projectForSubmit.id || (submittedDraft && !drafts.current(submittedDraft))) return false
        if (!created?.ok) return reportSubmission(created?.error)
        threadId = created.value.threadId
        if (submittedDraft) pendingThread.current = { target: submittedDraft.target, threadId }
      }
      // 快照不含 sessionId，恢复与历史交接由 Broker 判定。
      const result = await chatBridge.submitRun({
        threadId,
        text,
        ...(!differentThread && chatBridge.kind === 'project' ? { expectedBotId: activeBot?.id ?? null } : {}),
        attachments: attachments.map(projectChatAttachmentFromComposer),
        ...(libraryRefs.length ? { libraryRefs } : {}),
        modelPick: modelPickForSubmit,
      })
      if (!result?.ok) {
        if (submittedDraft && !drafts.current(submittedDraft)) return false
        if (createdHere && result?.error.code === 'thread-not-found') pendingThread.current = undefined
        return reportSubmission(result?.error, !differentThread)
      }
      if (createdHere && pendingThread.current?.threadId === threadId) pendingThread.current = undefined
      const current = !submittedDraft || drafts.current(submittedDraft)
      if (createdHere && current && !activeThreadIdRef.current && brokerScopeIdRef.current === projectForSubmit.id) {
        if (target?.preserveComposerDraft) keepDraftForThreadRef.current = { threadId, token: drafts.snapshot() }
        onSelectThread(threadId)
      }
      if (!target?.preserveComposerDraft) {
        drafts.accept(submittedDraft)
        if (current && !differentThread) setHandoffPending(false)
      }
      return true
    }

    if (projectForSubmit.pathMissing) {
      onStatusChange(t('shell.projectPathMissingSubmitBlocked'))
      return false
    }
    let submittingThreadId = target?.threadId ?? activeThreadIdRef.current
    let createdThreadModelPick: ChatModelPick | undefined
    if (!submittingThreadId) {
      const createdThreadId = onNewThread(projectForSubmit.id)
      if (!createdThreadId) return false
      submittingThreadId = createdThreadId
      createdThreadModelPick = newThreadModelPick
      activeThreadIdRef.current = createdThreadId
      isFirstTranscriptLayoutRef.current = true
      scrollIntentRef.current = 'force-bottom'
    }
    const submittingThread = threads.find((thread) => thread.id === submittingThreadId)
    const submittingChatState = threadChatStore.read(submittingThreadId)
    const modelPickForSubmit = target?.modelPick ?? submittingChatState.modelPick ?? createdThreadModelPick ?? currentModelPickRef.current
    if (modelPickForSubmit && !modelRowForPick(modelMenuRows, modelPickForSubmit)) {
      onStatusChange(t('chat.modelUnavailable'))
      return false
    }
    const modelPickChanged = !sameModelTarget(submittingChatState.modelPick, modelPickForSubmit)
    const backendChanged =
      Boolean(submittingChatState.sessionId) &&
      Boolean(modelPickForSubmit) &&
      resolveBackendId(submittingChatState.sessionBackendId) !== resolveBackendId(modelPickForSubmit?.backendId)
    const resumeSessionId = target?.resetSession || modelPickChanged || backendChanged
      ? undefined
      : submittingChatState.sessionId
    if (resumeSessionId && flushLegacyWorkspace) {
      try {
        await flushLegacyWorkspace()
      } catch {
        const message = t('chat.resumeSaveFailed')
        onStatusChange(message)
        if (activeThreadIdRef.current === submittingThreadId) setSubmitError(message)
        return false
      }
      if (threadChatStore.read(submittingThreadId).sessionId !== resumeSessionId) return false
    }
    const handoffContext =
      !resumeSessionId && submittingChatState.items.length
        ? buildHandoffContext(submittingChatState.items)
        : undefined

    const promptMode = target?.promptMode ?? promptModeForThreadPurpose(submittingThread?.purpose)
    const submitAttempt = chatRun.submit({
      threadId: submittingThreadId,
      text,
      attachments: attachmentsForSubmit.map(attachmentMetadata),
      model: modelPickForSubmit?.anthropicModel,
      modelPick: modelPickForSubmit,
      clearSession: modelPickChanged,
      reuseUserMessageId: Boolean(target?.reuseUserMessageId || target?.suppressUserMessage || isLocalCompactCommand),
      bridgeUnavailableBody: t('chat.bridgeErrorBody'),
      submit: window.claudeChat
        ? () =>
            window.claudeChat!.submit({
              text,
              attachments: attachmentsForSubmit,
              threadId: submittingThreadId,
              modelPick: modelPickForSubmit,
              handoffContext,
              retryHandoffContext: resumeSessionId ? buildHandoffContext(submittingChatState.items) : undefined,
              promptMode,
              sessionId: resumeSessionId,
              sessionBackendId: submittingChatState.sessionBackendId,
              cwd: projectForSubmit.path,
              permissionMode,
            })
        : undefined,
    })
    if (!submitAttempt) return false

    if (activeThreadIdRef.current === submittingThreadId) scrollIntentRef.current = 'force-bottom'
    if (!target?.suppressUserMessage && !isLocalCompactCommand) onThreadPromptSubmit(submittingThreadId, text)
    applyChatRunTransition(submitAttempt.startTransition)
    setHandoffPending(false)

    onStatusChange(t('chat.statusProcessing'))

    const submitResult = await submitAttempt.result
    applyChatRunTransition(submitResult.transition)
    if (submitResult.status === 'bridge_unavailable') {
      onStatusChange(t('chat.bridgeUnavailableStatus'))
      return false
    }
    if (submitResult.status === 'failed') {
      onStatusChange(t('chat.sendFailedStatus'))
      setSubmitError(t('chat.sendFailedStatus'))
      return false
    }
    if (!target?.preserveComposerDraft) drafts.accept(submittedDraft)
    return true
  }

  // --- Transcript actions: clipboard + edit user message (branch & resubmit) / 消息区：剪贴板与编辑用户消息后重发 ---

  const copyMessage = useCallback(
    async (text: string) => {
      const ok = await writeClipboardText(text)
      onStatusChange(ok ? t('chat.copiedMessage') : t('chat.copyFailed'))
      return ok
    },
    [onStatusChange, t],
  )

  const forkMessage = useCallback(
    async (messageId: string) => {
      if (!activeThread) return false
      if (projectChatEnabled) {
        const failed = () => {
          if (activeThreadIdRef.current === activeThread.id && brokerScopeIdRef.current === activeProject.id)
            setComposerHint(locale === 'en' ? 'Could not fork this chat. Check the project and try again.' : '未能分叉对话，请检查项目是否可用后重试。')
        }
        const result = await chatBridge?.forkThread({ threadId: activeThread.id, messageId }).catch(() => undefined)
        if (!result?.ok) failed()
        return !!result?.ok
      }
      const chatState = threadChatStore.read(activeThread.id)
      const items = chatState.items
      if (items.length === 0) return
      const idx = items.findIndex((item) => item.type === 'message' && item.id === messageId)
      if (idx < 0) return
      const forkedItems = items.slice(0, idx + 1).map((item) => structuredClone(item))
      const title = activeThread.title
      onForkThread(activeProject.id, forkedItems, title, chatState.model, chatState.modelPick)
      return true
    },
    [activeProject.id, activeThread, chatBridge, locale, onForkThread, projectChatEnabled],
  )

  const lastChange = () => {
    const rows = scrollRegionRef.current?.querySelectorAll<HTMLElement>('.file-diff-row')
    return rows?.length ? rows[rows.length - 1] : undefined
  }
  const showChange = (row: HTMLElement) => row.scrollIntoView({ block: 'center', behavior: 'smooth' })
  const assistantAt = (position: string) => voiceOrdinal(threadChatStore.read(activeThread?.id).items
    .filter(item => item.type === 'message' && item.role === 'assistant'), position)
  useWorkspaceVoice(activeThread && hasMessages && [activeProject.id, activeThread.id, projectChatEnabled], {
    latestDiff: () => {
      const row = lastChange()
      if (!row?.dataset.transcriptItemId) return
      return voiceEdit([activeThread?.id, row.dataset.transcriptItemId], () => showChange(row), () => {
        const pane = scrollRegionRef.current?.getBoundingClientRect()
        const rect = row.getBoundingClientRect()
        return pane && lastChange() === row && rect.height > 0 && rect.top < pane.bottom && rect.bottom > pane.top
      })
    },
    conversationEnd: () => voiceEdit(activeThread?.id, () => scrollToBottom('auto'), () => {
      const node = scrollRegionRef.current
      return node && node.scrollHeight - node.scrollTop - node.clientHeight < 3
    }),
    branchReply: ([position, hint]) => {
      const reply = assistantAt(position)
      if (internalChat || reply?.type !== 'message' || reply.status === 'streaming' || !reply.content.trim()) return
      if (hint && !/^(?:方案|计划|回答|助手|模型|完整|AI)$/i.test(hint) && !reply.content.includes(hint)) return
      return voicePlan([reply.id, reply.content], async () => !!await forkMessage(reply.id),
        activeThread?.title + ' · ' + position)
    },
    copyReply: ([position]) => {
      const reply = assistantAt(position)
      if (reply?.type !== 'message' || reply.status === 'streaming' || !reply.content.trim()) return
      return voicePlan([reply.id, reply.content], () => copyMessage(reply.content), activeThread?.title + ' · ' + position)
    },
  }, scrollRegionRef)

  const editUserMessage = async (messageId: string, text: string, { toDraft, origin, replaceDraft }: EditOptions = {}) => {
    if (!toDraft && (isRunningRef.current || submittingRef.current)) return submissionNotice({ code:'thread-busy', message:'' }, locale)
    const nextText = text.trim()
    if (!nextText) return false

    const threadId = activeThreadIdRef.current
    if (!threadId) return false

    const original = threadChatStore.read(threadId).items.find((item): item is ChatMessageItem =>
      item.type === 'message' && item.role === 'user' && item.id === messageId)
    if (!original) return false
    const addressed = groupEnabled && startsWithAddress(nextText)
    if (toDraft || addressed || editRequiresDraft(original)) {
      // 历史只保存是否引用过资料。编辑不能在丢失原授权后直接改用自动检索。
      if (draftLoading || draftError === 'read') {
        return { message:t('chat.draftReadFailed') }
      }
      const current = inputValueRef.current
      const different = !!current.trim() && current.trim() !== nextText
      // Only the first line determines recipients. Never silently prepend a
      // different invitation or attach a private source to a public question.
      const separate = !!original.group || addressed || (groupEnabled && startsWithAddress(current))
      if (separate && (pendingAttachmentsRef.current.length || draftMissing)) {
        return { message: t('chat.groupEditHasFiles') }
      }
      if (separate && different && replaceDraft !== current) {
        return { message: t('chat.groupEditConflict'), conflictingDraft: current }
      }
      if (separate) groupRef.current?.resetAudience()
      clearSpeechDraft()
      setComposerDraftValue(different && !separate ? current + '\n\n' + nextText : nextText)
      setComposerHint(original.group ? t('chat.groupEditReselect') : original.attachments?.length ? t('chat.fileEditReselect') :
        original.hadLibraryReferences ? t('chat.libraryReselect') : t('chat.editedDraftKept'))
      requestAnimationFrame(focusDraft)
      return true
    }

    if (selectionIssue || !currentRow) {
      return { message: selectionIssue || t('chat.modelUnavailable') }
    }
    if (projectChatEnabled) {
      const scope = brokerScopeIdRef.current
      const current = () => activeThreadIdRef.current === threadId && brokerScopeIdRef.current === scope
      submittingRef.current = true
      setSubmitting(true)
      setSubmitError('')
      try {
        const result = await chatBridge?.editAndSubmitRun({
          threadId, messageId, text: nextText, modelPick: boundPick, editOrigin: origin,
          ...(chatBridge.kind === 'project' ? { expectedBotId: activeBot?.id ?? null } : {}),
        })
        if (result?.ok) return true
        if (!current()) return false
        // An edited transcript can be durably committed before tool startup fails.
        // In that case the edited text and recovery controls are already in the thread.
        if (result?.error.code === 'sdk-submit-failed' && threadChatStore.read(threadId).items.some(item =>
          item.type === 'message' && item.id === messageId && item.content === nextText)) return true
        return submissionNotice(result?.error, locale)
      } catch {
        return current() && submissionNotice(undefined, locale)
      } finally {
        submittingRef.current = false
        setSubmitting(false)
      }
    }

    const projectForSubmit =
      activeThread ? projects.find((project) => project.id === activeThread.projectId) ?? activeProject : activeProject

    if (!window.claudeChat) return { message: t('chat.bridgeErrorBody') }
    if (projectForSubmit.pathMissing) return { message: t('shell.projectPathMissingSubmitBlocked') }
    const issue = submitBlockedReason || inputIssue(nextText, [], currentRow)
    if (issue) return { message: issue }
    if (nextText.toLowerCase() === '/status' || isCompactCommand(nextText)) {
      return { message: t('chat.editCommandDraft'), preserveEdit: true }
    }

    // In compatibility mode the renderer owns the history. Resetting the old
    // session can fail or finish after a navigation. Commit the edit only once
    // the reset has succeeded and the visible history is still current.
    const guard = guardEdit(threadChatStore.read(threadId).items, messageId, origin)
    const stale = () => !guard.matches(threadChatStore.read(threadId).items)
    const conflict = () => submissionNotice({ code: 'invalid-argument', message: changedEditHint }, locale)
    if (stale()) return conflict()
    submittingRef.current = true
    setSubmitting(true)
    try {
      await window.claudeChat.newThread(threadId)
      if (activeThreadIdRef.current !== threadId) return false
      if (stale()) return conflict()
      if (chatRun.isThreadRunning(threadId)) return submissionNotice({ code:'thread-busy', message:'' }, locale)
      const editedAt = Date.now()
      setThreadChatState(threadId, (prev) => {
        const idx = prev.items.findIndex((item) => item.type === 'message' && item.role === 'user' && item.id === messageId)
        if (idx < 0) return prev
        const item = prev.items[idx] as ChatMessageItem
        const nextItems = prev.items.slice(0, idx + 1)
        nextItems[idx] = {
          ...item,
          content: nextText,
          status: 'done',
          createdAt: item.createdAt ?? editedAt,
          completedAt: editedAt,
        }
        return {
          ...prev,
          sessionId: undefined,
          sessionBackendId: undefined,
          tasks: undefined,
          items: nextItems,
        }
      })

      scrollIntentRef.current = 'force-bottom'
      const submitted = await submitPrompt(nextText, {
        threadId,
        project: projectForSubmit,
        modelPick: boundPick,
        reuseUserMessageId: messageId,
        resetSession: true,
      })
      return submitted || { message: t('chat.startFailed') }
    } catch {
      return { message: t('chat.startFailed') }
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const revealMessage = useCallback(
    (messageId: string) => {
      const sr = scrollRegionRef.current
      if (!sr || !messageId) return false
      const node = sr.querySelector<HTMLElement>(`[data-transcript-item-id="${escapeCssAttributeValue(messageId)}"]`)
      if (!node) return false

      suppressTranscriptResizeStick(1400)
      scrollIntentRef.current = 'none'
      node.scrollIntoView({ block: 'center', behavior: 'smooth' })
      node.classList.remove('is-search-highlight')
      void node.offsetWidth
      node.classList.add('is-search-highlight')

      if (searchHighlightTimerRef.current !== null) {
        window.clearTimeout(searchHighlightTimerRef.current)
      }
      searchHighlightTimerRef.current = window.setTimeout(() => {
        node.classList.remove('is-search-highlight')
        searchHighlightTimerRef.current = null
        syncScrollButtonVisibility()
      }, 1800)
      window.setTimeout(syncScrollButtonVisibility, 320)
      return true
    },
    [suppressTranscriptResizeStick, syncScrollButtonVisibility],
  )

  // --- `forwardRef`: tray / shell entrypoints call into here / `forwardRef`：托盘等外部入口调用的命令式 API ---

  useImperativeHandle(
    ref,
    () => ({
      startNewThread: async () => {
        const threadId = onNewThread()
        if (threadId) activeThreadIdRef.current = threadId
        const modelPick = newThreadModelPick
        if (threadId && modelPick) {
          setThreadChatState(threadId, (prev) => ({
            ...prev,
            model: modelPick.anthropicModel,
            modelPick,
          }))
        }
        scrollIntentRef.current = 'force-bottom'
        isFirstTranscriptLayoutRef.current = true
        onStatusChange(compactModelName(globalDisplayModelRef.current, t))
        requestAnimationFrame(() => chatInputRef.current?.focus())
      },
      focusComposer: () => {
        requestAnimationFrame(() => chatInputRef.current?.focus())
      },
      insertLibraryReference: async (reference, projectId) => {
        const origin = drafts.snapshot()
        if (projectId !== activeProject.id || !libraryEnabled || !origin || draftError === 'read' || submittingRef.current ||
          readingReference || referenceDraft || blockAddRef.current || activeDirectoryMissing || submitBlockedReason ||
          projectSurface(activeProject, activeThread, hasMessages) === 'app') return false
        const request = ++referenceRequest.current
        const { kind, id } = reference
        const results = await window.desktop?.library?.mentions(projectId, '', [{ kind, id }]).catch(() => undefined)
        const item = results?.find(match => match.kind === kind && match.id === id)
        if (!item || request !== referenceRequest.current || !drafts.current(origin) || submittingRef.current) return false
        const merged = mergeComposerAttachments(pendingAttachmentsRef.current, [quoteLibrary(item, locale)], drafts)
        if (merged.skipped.length) throw Error('library-full')
        pendingAttachmentsRef.current = merged.attachments
        setPendingAttachments(merged.attachments)
        setComposerHint('')
        setSubmitError('')
        requestAnimationFrame(focusDraft)
        return true
      },
      insertComposerText: (text: string) => {
        const next = text.trim()
        if (!next) return
        const current = inputValueRef.current
        const separator = current.trim().length > 0 && !current.endsWith('\n') ? '\n' : ''
        const nextValue = `${current}${separator}${next}`
        clearSpeechDraft()
        setComposerDraftValue(nextValue, nextValue.length, nextValue.length)
        requestAnimationFrame(() => chatInputRef.current?.focus())
      },
      setComposerText: (text: string) => {
        const next = text.trim()
        clearSpeechDraft()
        setComposerDraftValue(next, next.length, next.length)
        requestAnimationFrame(() => chatInputRef.current?.focus())
      },
      submitComposerDraft: async () => {
        if (!inputValueRef.current.trim() && !pendingAttachmentsRef.current.length) return false
        if (ACTIVE_SPEECH_RECOGNITION_STATUSES.has(speechRecognitionStatusRef.current)) return false
        return submitComposerRef.current?.() ?? false
      },
      preserveDraftForThread: (threadId) => { keepDraftForThreadRef.current = { threadId, token: drafts.snapshot() } },
      hasDraftForThread: threadId => {
        if (threadId === activeThreadIdRef.current) return !!(inputValueRef.current || pendingAttachmentsRef.current.length)
        const owner = threads.find(row=>row.id===threadId)
        return !!owner && drafts.has(draftKey(owner.projectId, threadId))
      },
      currentModelPick: () => selectionIssue || pickerLocked
        ? undefined : currentModelPickRef.current,
      selectModel: async (pick, projectId, threadId) => {
        if (activeProject.id !== projectId || activeThread?.id !== threadId) return false
        const row = modelRowForPick(modelMenuRows, pick)
        return row ? pickChatMenuRow(row) : false
      },
      revealMessage,
      submitPromptInNewThread: async (projectId: string, prompt: string, options?: SubmitPromptOptions) => {
        const projectForSubmit = projects.find((project) => project.id === projectId)
        if (!projectForSubmit || projectForSubmit.pathMissing || !prompt.trim()) return false
        if (projectChatEnabled) {
          if (activeProject.id !== projectId || !chatBridge) return false
          if (!activeThread && !activeThreadIdRef.current) return submitPrompt(prompt, { project: projectForSubmit, ...options })
          if (options?.preserveComposerDraft || submitBlockedReason) return false
          if (!newThreadChoice.row || modelLoadError || loadingModels) return false
          const created = await chatBridge.createThread({ title: t('thread.newThreadTitle') })
          if (!created?.ok || brokerScopeIdRef.current !== projectId) return false
          const { threadId } = created.value
          const submitted = await submitPrompt(prompt, { threadId, project: projectForSubmit, modelPick: newThreadModelPick, ...options })
          if (submitted && brokerScopeIdRef.current === projectId) onSelectThread(threadId)
          return submitted
        }
        if (!window.claudeChat) return false
        const threadId = onNewThread(projectId)
        if (!threadId) return false
        if (options?.preserveComposerDraft) keepDraftForThreadRef.current = { threadId, token: drafts.snapshot() }

        activeThreadIdRef.current = threadId
        isFirstTranscriptLayoutRef.current = true
        scrollIntentRef.current = 'force-bottom'
        const modelPick = newThreadModelPick
        if (modelPick) {
          setThreadChatState(threadId, (prev) => ({ ...prev, model: modelPick.anthropicModel, modelPick }))
        }
        const submitted = await submitPrompt(prompt, { threadId, project: projectForSubmit, modelPick, ...options })
        if (!options?.preserveComposerDraft) requestAnimationFrame(() => chatInputRef.current?.focus())
        return submitted
      },
      submitPromptInThread: async (
        projectId: string,
        threadId: string,
        prompt: string,
        options?: ClaudeChatSubmitPayload['promptMode'] | SubmitPromptOptions,
      ) => {
        const projectForSubmit = projects.find((project) => project.id === projectId)
        if (!projectForSubmit) return false

        const resolvedOptions: SubmitPromptOptions =
          typeof options === 'string' ? { promptMode: options } : options ?? {}
        const { activate = true, preserveComposerDraft = !activate, ...submitOptions } = resolvedOptions
        if (activate && preserveComposerDraft && (activeThread?.id !== threadId || activeThread.projectId !== projectId)) return false
        if (activate) {
          activeThreadIdRef.current = threadId
          isFirstTranscriptLayoutRef.current = true
          scrollIntentRef.current = 'force-bottom'
        }
        if (resolvedOptions.modelPick) {
          setThreadChatState(threadId, (prev) => ({
            ...prev,
            model: resolvedOptions.modelPick?.anthropicModel ?? prev.model,
            modelPick: resolvedOptions.modelPick,
            sessionId: sameModelTarget(prev.modelPick, resolvedOptions.modelPick) ? prev.sessionId : undefined,
          }))
        }
        const submitted = await submitPrompt(prompt, {
          threadId,
          project: projectForSubmit,
          ...submitOptions,
          preserveComposerDraft,
        })
        if (activate && !preserveComposerDraft) requestAnimationFrame(() => chatInputRef.current?.focus())
        return submitted
      },
    }),
  )

  // --- Cancel streaming + answer permission / tool questions from modal / 停止生成；在弹窗中应答权限或工具提问 ---

  const cancelActiveRequest = async (expectedRequestId?: string) => {
    if (projectChatEnabled) return
    const requestId = chatRun.runStateForThread(activeThread?.id ?? activeThreadIdRef.current)?.requestId
    if (expectedRequestId && requestId !== expectedRequestId) return
    if (!requestId || isPendingRequestId(requestId) || !window.claudeChat) return
    await window.claudeChat.cancel(requestId)
  }

  const resolveActiveUserInputPrompt = async (decision: UserInputDecision) => {
    const prompt = activeUserInputPrompt
    if (!prompt) return

    if (projectChatEnabled) {
      const activePrompt = readBrokerSnapshot()?.pendingPrompts.find((item) => item.promptId === prompt.permissionRequestId)
      if (!activePrompt?.isOwnedByCaller || activePrompt.requestId !== prompt.requestId) return
      const result = await chatBridge?.answerPrompt({
        threadId: activePrompt.threadId,
        requestId: activePrompt.requestId,
        promptId: activePrompt.promptId,
        response: { permissionRequestId: prompt.permissionRequestId, ...decision },
      })
      if (!result?.ok) onStatusChange(result?.error.message ?? t('chat.errorGeneric'))
      return
    }

    setPendingUserInputPrompts((prev) => prev.filter((item) => item.permissionRequestId !== prompt.permissionRequestId))
    const transition = chatRun.resumeAfterPrompt(
      prompt.requestId,
      prompt.threadId ?? activeThreadIdRef.current,
    )
    if (transition.runState !== undefined) {
      onThreadRunStateChange(transition.threadId, transition.runState)
    }
    if (!window.claudeChat) return
    await window.claudeChat.answerPermissionRequest({
      permissionRequestId: prompt.permissionRequestId,
      ...decision,
    })
  }

  // --- Composer attachments via picker, paste, and drag/drop / 通过选择、粘贴、拖拽添加附件 ---

  // 切换到应用追问时撤下原生引用选择。已有草稿和附件保留，晚到的文件读取不能自动附加。
  useLayoutEffect(() => {
    setComposerHint('')
    if (!blockAdd) return
    referenceRequest.current++
    setReadingReference(false)
    setReferenceDraft(undefined)
  }, [blockAdd])

  const applyComposerAttachmentResult = (result: ClaudeChatAttachmentPickerResult) => {
    if (blockAddRef.current) return
    if (!result.ok) {
      setComposerHint(result.message || t('chat.attachmentPickerUnavailable'))
      return
    }

    if (result.attachments.length > 0) {
      const merged = mergeComposerAttachments(pendingAttachmentsRef.current, result.attachments, drafts)
      pendingAttachmentsRef.current = merged.attachments
      setPendingAttachments(merged.attachments)
      setComposerHint('')
      const first = result.skipped[0] ?? merged.skipped[0]
      if (first) {
        setComposerHint(t('chat.attachmentSkipped', { name: first.name, reason: first.reason }))
      }
      return
    }

    const first = result.skipped[0]
    if (first) {
      setComposerHint(t('chat.attachmentSkipped', { name: first.name, reason: first.reason }))
    }
  }

  const addComposerAttachments = async () => {
    if (blockAddRef.current) { setComposerHint(blockAddRef.current); return }
    const origin = drafts.snapshot()
    if (!origin) return
    if (projectChatEnabled) {
      if (isRunningRef.current) return
      try {
        const result = await chatBridge?.pickAttachments({ allowImages: activeModelSupportsImages })
        if (!drafts.current(origin)) return
        if (!result) {
          setComposerHint(t('chat.attachmentPickerUnavailable'))
          return
        }
        applyComposerAttachmentResult(projectChatAttachmentSelectionToComposerResult(result))
      } catch {
        if (drafts.current(origin)) setComposerHint(t('chat.attachmentPickerUnavailable'))
      }
      return
    }
    const pickChatAttachments = window.desktop?.pickChatAttachments
    if (!pickChatAttachments || isRunningRef.current) {
      if (!pickChatAttachments) setComposerHint(t('chat.attachmentPickerUnavailable'))
      return
    }

    try {
      const result = await pickChatAttachments({ allowImages: activeModelSupportsImages })
      if (drafts.current(origin)) applyComposerAttachmentResult(result)
    } catch {
      if (drafts.current(origin)) setComposerHint(t('chat.attachmentPickerUnavailable'))
    }
  }

  const addComposerAttachmentPaths = async (filePaths: string[]) => {
    if (projectChatEnabled) {
      // Native drops disclose absolute paths.  Project windows intentionally
      // accept only the scoped picker or in-memory clipboard attachments.
      if (filePaths.length > 0) setComposerHint(locale === 'en'
        ? 'File not added. Use + to choose an attachment.'
        : '未添加文件，请点「+」选择附件。')
      return
    }
    const readChatAttachments = window.desktop?.readChatAttachments
    if (!readChatAttachments || isRunningRef.current || filePaths.length === 0) {
      if (!readChatAttachments) setComposerHint(t('chat.attachmentPickerUnavailable'))
      return
    }

    const origin = drafts.snapshot()
    try {
      const result = await readChatAttachments(filePaths, { allowImages: activeModelSupportsImages })
      if (drafts.current(origin)) applyComposerAttachmentResult(result)
    } catch {
      if (drafts.current(origin)) setComposerHint(t('chat.attachmentPickerUnavailable'))
    }
  }

  const addComposerClipboardImages = async (files: File[]) => {
    const origin = drafts.snapshot()
    if (!origin || isRunningRef.current || files.length === 0) return

    if (!activeModelSupportsImages) {
      setComposerHint(t('chat.imageInputDisabledStatus'))
      return
    }

    const attachments: ClaudeChatAttachment[] = []
    const skipped: Array<{ name: string; path: string; reason: string }> = []
    for (const [index, file] of files.slice(0, MAX_COMPOSER_ATTACHMENTS).entries()) {
      const name = file.name || `pasted-image-${Date.now()}-${index + 1}.${imageExtensionForMimeType(file.type)}`
      if (!COMPOSER_PASTE_IMAGE_MIME_TYPES.has(file.type)) {
        skipped.push({ name, path: name, reason: '仅支持 PNG、JPG、GIF、WEBP' })
        continue
      }
      if (file.size > COMPOSER_PASTE_IMAGE_MAX_BYTES) {
        skipped.push({ name, path: name, reason: '图片超过 5MB' })
        continue
      }
      if (totalAttachmentBytes(attachments) + file.size > COMPOSER_ATTACHMENT_MAX_TOTAL_BYTES) {
        skipped.push({ name, path: name, reason: '附件总大小超过 24MB' })
        continue
      }
      try {
        const dataUrl = await readFileAsDataUrl(file)
        const base64 = dataUrl.split(',', 2)[1] ?? ''
        attachments.push({
          id: `attachment-${Date.now()}-${index}`,
          kind: 'image',
          name,
          path: `clipboard://${name}`,
          mimeType: file.type,
          size: file.size,
          base64,
          dataUrl: await readImageThumbnailDataUrl(file, dataUrl),
          preview: formatBytes(file.size),
        })
      } catch (error) {
        skipped.push({ name, path: name, reason: error instanceof Error ? error.message : '读取失败' })
      }
    }
    if (files.length > MAX_COMPOSER_ATTACHMENTS) {
      for (const file of files.slice(MAX_COMPOSER_ATTACHMENTS)) {
        skipped.push({
          name: file.name || 'clipboard image',
          path: file.name || 'clipboard image',
          reason: `一次最多添加 ${MAX_COMPOSER_ATTACHMENTS} 个文件`,
        })
      }
    }

    if (drafts.current(origin)) applyComposerAttachmentResult({ ok: true, attachments, skipped })
  }

  const handleComposerPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (blockAdd && (event.clipboardData.files.length || Array.from(event.clipboardData.items).some(item => item.kind === 'file'))) {
      event.preventDefault()
      setComposerHint(locale === 'en' ? 'No file added. Paste plain text instead.' : '未添加附件，请粘贴纯文字。')
      return
    }
    const itemFiles = Array.from(event.clipboardData.items)
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file))
    const files = dedupeFiles([...Array.from(event.clipboardData.files), ...itemFiles]).filter((file) => file.type.startsWith('image/'))
    if (files.length === 0) return
    event.preventDefault()
    void addComposerClipboardImages(files)
  }

  const handleComposerDrop = (event: DragEvent<HTMLFormElement>) => {
    if (blockAdd) { setComposerHint(blockAdd); return }
    const filePaths = Array.from(event.dataTransfer.files)
      .map((file) => getNativeFilePath(file))
      .filter((filePath): filePath is string => Boolean(filePath))
    if (filePaths.length === 0) return
    void addComposerAttachmentPaths(filePaths)
  }

  const removeComposerAttachment = (attachmentId: string) => {
    if (submittingRef.current) return
    if (attachmentId.startsWith('library-ref-')) {
      setComposerHint('')
      setSubmitError('')
    }
    const next = pendingAttachmentsRef.current.filter((attachment) => attachment.id !== attachmentId)
    pendingAttachmentsRef.current = next
    setPendingAttachments(next)
  }

  const syncComposerSelection = useCallback(() => {
    const input = chatInputRef.current
    if (!input) return
    setComposerSelection({ start: input.selectionStart, end: input.selectionEnd })
  }, [])
  const focusComposerInput = useCallback(() => {
    const restoreFocus = () => {
      const input = chatInputRef.current
      if (!input) return
      const selection = composerSelectionRef.current
      const start = Math.max(0, Math.min(selection.start, input.value.length))
      const end = Math.max(start, Math.min(selection.end, input.value.length))
      input.focus({ preventScroll: true })
      input.setSelectionRange(start, end)
    }

    restoreFocus()
    requestAnimationFrame(restoreFocus)
  }, [])

  const replaceComposerToken = (start: number, end: number, text: string) => {
    const current = inputValueRef.current
    setComposerDraftValue(current.slice(0, start) + text + current.slice(end), start + text.length)
    setDismissedAutocompleteKey('')
    requestAnimationFrame(focusDraft)
  }

  const runComposerAction = async (action: ComposerAction, start: number, end: number) => {
    if (action === 'btw') {
      if (!onOpenAside) {
        setDismissedAutocompleteKey(activeAutocompleteKey)
        setComposerHint(t('chat.asideUnavailable'))
        return false
      }
      const question = inputValueRef.current.slice(start, end).trim().replace(/^\/btw\b/i, '').trim()
      if (onOpenAside(question) === false) {
        setComposerHint(t('chat.asideTooLong'))
        return false
      }
      setComposerHint('')
      rememberCommand('/btw')
      setComposerDraftValue(inputValueRef.current.slice(0, start) + inputValueRef.current.slice(end), start)
      return true
    }
    if (pickerLocked) return false
    setComposerHint('')
    if ((action === 'new' && newChatTarget === 'unavailable') || (action === 'files' && internalChat)) {
      setComposerHint(t(action === 'new' ? 'chat.groupNewUnavailable' : 'chat.projectFilesUnavailable'))
      setDismissedAutocompleteKey(activeAutocompleteKey)
      return false
    }
    if (action === 'new' && pendingAttachmentsRef.current.length) {
      setComposerHint(t('chat.newWithAttachments'))
      setDismissedAutocompleteKey(activeAutocompleteKey)
      return false
    }
    if (action === 'new' && privateChat && (!activeBot || !botWorkspace || botWorkspace.pending || !profile || profile.archived)) {
      setComposerHint(botIssue || (locale === 'en' ? 'Cannot start a private chat yet. Check this bot and try again.' : '暂时无法新建私聊，请检查 Bot 后重试。'))
      return false
    }
    if (action === 'new' && groupRef.current && activeThread) {
      const draft = inputValueRef.current
      const created = await groupRef.current.branch(() => {
        if (inputValueRef.current === draft && activeThreadIdRef.current === activeThread.id) {
          replaceComposerToken(start, end, '')
          drafts.edit(inputValueRef.current, pendingAttachmentsRef.current)
        }
      })
      if (created) rememberCommand('/new')
      return created
    }
    rememberCommand('/' + action)
    replaceComposerToken(start, end, action === 'files' ? '@file:' : action === 'chats' ? '@chat:' : '')
    switch (action) {
      case 'model':
        setModelPickerOpen(true)
        break
      case 'permissions':
        if (permissionManaged) setComposerHint(t('chat.permissionModeManagedElsewhere'))
        else setPermissionModeOpen(true)
        break
      case 'new':
        // The thread switch can commit before the outgoing layout effect runs.
        // Save only the remaining text, never the already consumed command.
        drafts.edit(inputValueRef.current, pendingAttachmentsRef.current)
        // The ordinary new-thread action can fall back to the last open project.
        if (privateChat) botWorkspace?.chat(activeBot!.id)
        else if (personal) onSelectProject(activeProject.id)
        else onNewThread(activeProject.id)
        break
      case 'status':
        if (projectWindow || internalChat) {
          setComposerHint([currentRow?.headline ?? globalDisplayModel, permissionModeLabel,
            composerContextUsage && Math.round(composerContextUsage.percentage) + '%'].filter(Boolean).join(' · '))
          onRefreshAgentStatus(true)
        } else {
          window.dispatchEvent(new CustomEvent(OPEN_AGENT_STATUS_EVENT, { detail: { refresh: true } }))
          onStatusChange(t('chat.statusPanelOpened'))
        }
        break
      case 'diff': {
        const row = lastChange()
        if (row) showChange(row)
        else setComposerHint(t('chat.noDiff'))
        break
      }
    }
    return true
  }

  const addReference = (attachment: ClaudeChatAttachment, start: number, end: number) => {
    const merged = mergeComposerAttachments(pendingAttachmentsRef.current, [attachment], drafts)
    const first = merged.skipped[0]
    if (first) {
      setComposerHint(t('chat.attachmentSkipped', { name: first.name, reason: first.reason }))
      return
    }
    pendingAttachmentsRef.current = merged.attachments
    setPendingAttachments(merged.attachments)
    setComposerHint('')
    replaceComposerToken(start, end, '')
  }

  const readFileReference = async ({ folderId, folderLabel, relativePath }: { folderId?: string; folderLabel?: string; relativePath: string }, current: () => boolean) => {
    const result = await chatBridge?.readReferences?.({
      ...(folderId ? { folderId } : {}), relativePaths: [relativePath], allowImages: activeModelSupportsImages,
    })
    if (!current()) return
    const attachment = result?.ok && result.value.attachments[0]
    if (!attachment || (attachment.kind === 'text' && !attachment.text)) {
      const reason = result?.ok ? result.value.skipped[0]?.reason : result?.error.message
      setComposerHint(reason || t('chat.noReference'))
      return
    }
    const file = quoteFile(attachment, { relativePath, folderId, folderLabel })
    if (file.kind === 'text' && file.size > 512 * 1024) { setComposerHint(t('chat.attachmentLimit')); return }
    return file
  }

  const insertComposerSuggestion = async (suggestion: ComposerSuggestion) => {
    if (blockAddRef.current || !activeComposerTrigger || readingReference || submitting) return
    const { start, end } = activeComposerTrigger
    setComposerHint('')
    if (suggestion.kind === 'library') {
      if (libraryEnabled) {
        setSubmitError('')
        addReference(quoteLibrary(suggestion.item, locale), start, end)
      }
      return
    }
    if (suggestion.kind === 'slash' && suggestion.item.kind === 'built-in') {
      const action = composerAction(suggestion.insertText)
      if (action) { runComposerAction(action, start, end); return }
    }
    if (suggestion.kind !== 'chat' && !(suggestion.kind === 'file' && suggestion.item.type === 'file' && chatBridge?.readReferences)) {
      replaceComposerToken(start, end, suggestion.insertText)
      return
    }
    const request = ++referenceRequest.current
    const origin = drafts.snapshot()
    const current = () => drafts.current(origin) && request === referenceRequest.current && inputValueRef.current === inputValue
    setReadingReference(true)
    setDismissedAutocompleteKey(activeAutocompleteKey)
    try {
      if (suggestion.kind === 'chat') {
        const source = suggestion.item
        const local = source.threadId ? threadChatStore.read(source.threadId) : undefined
        const native = !source.threadId && !projectWindow && chatBridge?.kind !== 'runtime'
          ? await window.desktop?.readRecentChat?.(source.key) : undefined
        if (!current()) return
        const messages = referenceMessages(local?.items ?? native?.items ?? [])
        if (!messages.length || (source.matchId && !messages.some(message => message.id === source.matchId))) {
          setComposerHint(t('chat.noReference'))
          return
        }
        setReferenceDraft({ draft: { source, messages, incomplete: native?.incomplete }, value: inputValue, start, end })
        return
      }
      const file = await readFileReference(suggestion.item, current)
      if (file && current()) addReference(file, start, end)
    } catch {
      if (current()) setComposerHint(t('chat.noReference'))
    } finally {
      if (request === referenceRequest.current) setReadingReference(false)
    }
  }

  // --- Voice submit boundary + Home “data card” draft / 语音提交边界 + 首页「数据卡片」草稿 ---

  const cancelSpeechRecognitionDraft = useCallback(
    async (showStatus = true) => {
      ignoreSpeechRecognitionTextRef.current = true
      ignoreCurrentSpeechRecognitionGeneration()
      try {
        const result = await window.desktop?.cancelSpeechRecognition?.()
        discardSpeechDraftText()
        setSpeechStatus('idle')
        if (result && !result.ok) {
          setSpeechStatus(result.status)
          onStatusChange(result.message)
          return false
        }
        if (showStatus) onStatusChange(t('chat.voiceCancelled'))
        return true
      } catch (error) {
        const message = error instanceof Error ? error.message : t('chat.voiceError')
        clearSpeechDraft()
        setSpeechStatus('error')
        onStatusChange(message)
        return false
      } finally {
        resolveSpeechRecognitionSettleWaiters()
      }
    },
    [
      clearSpeechDraft,
      discardSpeechDraftText,
      ignoreCurrentSpeechRecognitionGeneration,
      onStatusChange,
      resolveSpeechRecognitionSettleWaiters,
      setSpeechStatus,
      t,
    ],
  )

  const finalizeSpeechRecognitionBeforeSubmit = useCallback(async () => {
    if (!speechRecognitionSupported) return true

    const status = speechRecognitionStatusRef.current
    if (!ACTIVE_SPEECH_RECOGNITION_STATUSES.has(status)) return true

    if (status === 'listening') {
      setSpeechStatus('transcribing')
      onStatusChange(t('chat.voiceTranscribing'))
      const settled = waitForSpeechRecognitionSettle()
      try {
        const result = await window.desktop?.stopSpeechRecognition?.()
        if (!result?.ok) {
          setSpeechStatus(result?.status ?? 'error')
          onStatusChange(result?.message ?? t('chat.voiceError'))
          resolveSpeechRecognitionSettleWaiters()
          return false
        }
        return settled
      } catch (error) {
        const message = error instanceof Error ? error.message : t('chat.voiceError')
        clearSpeechDraft()
        setSpeechStatus('error')
        resolveSpeechRecognitionSettleWaiters()
        onStatusChange(message)
        return false
      }
    }

    if (status === 'transcribing') {
      onStatusChange(t('chat.voiceTranscribing'))
      return waitForSpeechRecognitionSettle()
    }

    await cancelSpeechRecognitionDraft(false)
    return false
  }, [
    cancelSpeechRecognitionDraft,
    clearSpeechDraft,
    onStatusChange,
    resolveSpeechRecognitionSettleWaiters,
    setSpeechStatus,
    speechRecognitionSupported,
    t,
    waitForSpeechRecognitionSettle,
  ])

  const submitDataCardDraft = async (rawText: string, submittedDraft: DraftToken) => {
    const text = rawText.trim()
    if (!text || dataCardSubmitPendingRef.current) return false
    dataCardSubmitPendingRef.current = true
    try {
      const threadId = await onCreateHomePluginCardThread(activeProject.id, text)
      if (!threadId) return false
      activeThreadIdRef.current = threadId
      isFirstTranscriptLayoutRef.current = true
      scrollIntentRef.current = 'force-bottom'
      setHomeComposerMode('normal')
      if (!projectChatEnabled) await window.claudeChat?.newThread(threadId)
      return await submitPrompt(buildDataCardPrompt(text, threadId), {
        threadId,
        project: activeProject,
        promptMode: 'home-plugin-card-customization',
      }, [], submittedDraft)
    } finally {
      dataCardSubmitPendingRef.current = false
    }
  }

  const appIssue = appTextOnly?.issue(inputValue, Boolean(pendingAttachments.length || draftMissing)) || appFollowup?.issue

  const submitComposer = async () => {
    if (draftLoading || draftError === 'read' || readingReference || referenceDraft || lookupPending) return false
    const action = /^\/btw(?:\s|$)/i.test(inputValueRef.current.trim()) ? 'btw' : composerAction(inputValueRef.current)
    if (appIssue) return false
    if (!appFollowup?.send && action) return runComposerAction(action, 0, inputValueRef.current.length)
    setComposerHint('')
    if (isRunning && inputValueRef.current.trim()) {
      setComposerHint(submissionNotice({code: 'thread-busy', message: ''}, locale).message)
      return false
    }
    if (pickerLocked || (!appFollowup?.send && selectionIssue)) return false
    if (submittingRef.current) return false
    submittingRef.current = true
    setSubmitting(true)
    setSubmitError('')
    const origin = drafts.snapshot()
    try {
      return await sendDraft()
    } catch {
      return drafts.current(origin) && reportSubmission()
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const sendDraft = async () => {
    const initial = drafts.snapshot()
    const speechReady = await finalizeSpeechRecognitionBeforeSubmit()
    const submittedDraft = drafts.snapshot()
    if (!speechReady || !submittedDraft || submittedDraft.target !== initial?.target) return false

    const text = inputValueRef.current
    if (drafts.missingLibraryReference()) {
      setComposerHint(t('chat.libraryUnavailable'))
      return false
    }
    if (homeComposerMode === 'data-card-draft' && !hasMessages && !activeThread) {
      return submitDataCardDraft(text, submittedDraft)
    }
    // 仅独立项目窗口的应用追问经此路径。不能把失败、未选成员或携带附件的请求退回普通发送。
    if (appFollowup?.send) {
      if (submitBlockedReason || activeDirectoryMissing || pendingAttachmentsRef.current.length || draftMissing || !text.trim() ||
        !drafts.current(submittedDraft) || !submittedDraft.version) return false
      return appFollowup.send(text, submittedDraft.version, () => {
        if (drafts.current(submittedDraft)) scrollToBottom('auto')
        drafts.accept(submittedDraft)
      })
    }
    if (groupRef.current && !submitBlockedReason && !botIssue && text.trim()) {
      const origin = activeThreadIdRef.current
      const project = brokerScopeIdRef.current
      const routed = await groupRef.current.send(text, !!pendingAttachmentsRef.current.length, () =>
        origin === activeThreadIdRef.current && project === brokerScopeIdRef.current && drafts.current(submittedDraft))
      if (routed !== 'normal') {
        if (routed === 'sent') {
          if (drafts.current(submittedDraft)) scrollToBottom('auto')
          drafts.accept(submittedDraft)
        }
        return routed === 'sent'
      }
      if (origin !== activeThreadIdRef.current || project !== brokerScopeIdRef.current || !drafts.current(submittedDraft)) return false
    }
    const accepted = await submitPrompt(text, getActiveSubmitTarget(), pendingAttachmentsRef.current, submittedDraft)
    if (accepted) rememberCommand(text)
    return accepted
  }
  submitComposerRef.current = submitComposer

  // --- Composer form + keyboard routing (autocomplete vs send) / 表单提交与键盘路由（联想优先于发送）---

  const handleFormSubmit = (event: FormEvent) => {
    event.preventDefault()
    void submitComposer()
  }

  const handleSendClick = (event: React.MouseEvent) => {
    if (!isRunning) return
    event.preventDefault()
    stopTurn()
  }

  const stopTurn = (expectedRequestId?: string) => {
    if (projectChatEnabled) {
      const run = activeThread ? readBrokerSnapshot()?.runs.find((candidate) => candidate.threadId === activeThread.id && candidate.phase !== 'succeeded' && candidate.phase !== 'failed' && candidate.phase !== 'cancelled') : undefined
      if (expectedRequestId && run?.requestId !== expectedRequestId) return
      const stopFailed = () => setComposerHint(locale === 'en'
        ? 'Could not confirm the stop. Check whether the reply is still running before trying again.'
        : '还不能确认是否已停止。请查看回复进度，仍在运行时再试。')
      if (!run || !chatBridge) {
        stopFailed()
        return
      }
      const failure = () => {
        if (activeThreadIdRef.current === run.threadId && brokerScopeIdRef.current === activeProject.id &&
          readBrokerSnapshot()?.runs.some(r => r.requestId === run.requestId && r.threadId === run.threadId &&
            !['succeeded','failed','cancelled'].includes(r.phase))) stopFailed()
      }
      void chatBridge.cancelRun({ threadId: run.threadId, requestId: run.requestId })
        .then(result => { if (!result?.ok) failure() }, failure)
      return
    }
    void cancelActiveRequest(expectedRequestId)
  }

  const restartSpeechRecognitionAfterManualEdit = useCallback(() => {
    if (
      !speechRecognitionSupported ||
      speechRecognitionStatus !== 'listening' ||
      speechRestartAfterEditRef.current
    ) {
      return
    }

    speechRestartAfterEditRef.current = true
    ignoreSpeechRecognitionTextRef.current = true
    ignoreCurrentSpeechRecognitionGeneration()
    setSpeechStatus('starting')
    onStatusChange(t('chat.voiceStarting'))

    void (async () => {
      try {
        await window.desktop?.cancelSpeechRecognition?.()
        clearSpeechDraft()
        beginSpeechDraft()
        const result = await window.desktop?.startSpeechRecognition?.({ requiresOnDevice: true })
        if (result && !result.ok) {
          ignoreSpeechRecognitionTextRef.current = false
          clearSpeechDraft()
          setSpeechStatus(result.status)
          onStatusChange(result.message)
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : t('chat.voiceError')
        ignoreSpeechRecognitionTextRef.current = false
        clearSpeechDraft()
        setSpeechStatus('error')
        onStatusChange(message)
      } finally {
        speechRestartAfterEditRef.current = false
      }
    })()
  }, [
    beginSpeechDraft,
    clearSpeechDraft,
    ignoreCurrentSpeechRecognitionGeneration,
    onStatusChange,
    setSpeechStatus,
    speechRecognitionStatus,
    speechRecognitionSupported,
    t,
  ])

  const handleInputKeydown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isComposingText || event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape' && composerAutocompleteOpen) {
      event.preventDefault()
      setDismissedAutocompleteKey(activeAutocompleteKey)
      return
    }
    if (event.shiftKey && event.key === 'Enter') return
    if (composerAutocompleteOpen && !composerSuggestions.length && event.key === 'Enter') {
      event.preventDefault()
      return
    }
    if (composerAutocompleteOpen && composerSuggestions.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setComposerSuggestionIndex((index) => (index + 1) % composerSuggestions.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setComposerSuggestionIndex((index) => (index - 1 + composerSuggestions.length) % composerSuggestions.length)
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        const suggestion = composerSuggestions[composerSuggestionIndex] ?? composerSuggestions[0]
        if (event.key === 'Enter' && suggestion.id !== 'slash-built-in-goal' && activeComposerTrigger && isComposerSuggestionAlreadyApplied(inputValue, activeComposerTrigger, suggestion)) {
          setDismissedAutocompleteKey(activeAutocompleteKey)
        } else {
          event.preventDefault()
          void insertComposerSuggestion(suggestion)
          return
        }
      }
    }

    if (event.key !== 'Enter' || event.shiftKey || isComposingText) return
    event.preventDefault()
    void submitComposer()
  }

  const toggleSpeechRecognition = useCallback(async () => {
    focusComposerInput()

    if (!speechRecognitionSupported) {
      onStatusChange(t('chat.voiceUnavailable'))
      return
    }

    const isActive = ACTIVE_SPEECH_RECOGNITION_STATUSES.has(speechRecognitionStatus)
    try {
      if (isActive) {
        if (speechRecognitionStatus === 'listening') {
          setSpeechStatus('transcribing')
          onStatusChange(t('chat.voiceTranscribing'))
          const result = await window.desktop?.stopSpeechRecognition?.()
          if (result && !result.ok) {
            setSpeechStatus(result.status)
            onStatusChange(result.message)
          }
          return
        }

        await cancelSpeechRecognitionDraft()
        return
      }

      setSpeechStatus('starting')
      beginSpeechDraft()
      onStatusChange(t('chat.voiceStarting'))
      const result = await window.desktop?.startSpeechRecognition?.({ requiresOnDevice: true })
      if (result && !result.ok) {
        clearSpeechDraft()
        setSpeechStatus(result.status)
        onStatusChange(result.message)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : t('chat.voiceError')
      clearSpeechDraft()
      setSpeechStatus('error')
      onStatusChange(message)
    }
  }, [
    beginSpeechDraft,
    cancelSpeechRecognitionDraft,
    clearSpeechDraft,
    focusComposerInput,
    onStatusChange,
    setSpeechStatus,
    speechRecognitionStatus,
    speechRecognitionSupported,
    t,
  ])

  // --- File diff UX: mark reviewed + optional rewind via CLI / 文件 diff：标记已读与可选 CLI 回滚 ---

  const reviewFileChanges = useCallback(
    (item: ChatFileDiffItem) => {
      const threadId = item.threadId?.trim() || activeThreadIdRef.current
      if (projectChatEnabled) {
        void chatBridge?.markFileDiffReviewed({ threadId, changeSetId: item.changeSetId })
        return
      }
      setThreadChatState(threadId, (prev) => {
        const idx = prev.items.findIndex((it) => it.type === 'file_diff' && it.changeSetId === item.changeSetId)
        if (idx < 0) return prev
        const next = [...prev.items]
        const it = next[idx] as ChatFileDiffItem
        next[idx] = { ...it, status: 'reviewed', detail: undefined }
        return { ...prev, items: next }
      })
    },
    [chatBridge, projectChatEnabled, setThreadChatState],
  )

  const rewindFileChanges = useCallback(
    async (item: ChatFileDiffItem) => {
      const threadId = item.threadId?.trim() || activeThreadIdRef.current
      if (projectChatEnabled) {
        const result = await chatBridge?.rewindFileDiff({ threadId, changeSetId: item.changeSetId })
        if (!result?.ok) onStatusChange(result?.error.message ?? t('chat.fileDiffUnavailable'))
        return
      }
      const owningThread = threads.find((thread) => thread.id === threadId)
      const projectForThread = owningThread
        ? projects.find((project) => project.id === owningThread.projectId) ?? activeProject
        : activeProject
      if (!item.checkpointId || !window.claudeChat?.rewindFiles) {
        setThreadChatState(threadId, (prev) => updateFileDiffStatus(prev, item.changeSetId, 'error', t('chat.fileDiffUnavailable')))
        return
      }

      setThreadChatState(threadId, (prev) => updateFileDiffStatus(prev, item.changeSetId, 'captured', t('chat.fileDiffReverting')))
      const result = await window.claudeChat.rewindFiles({
        threadId,
        requestId: item.requestId,
        modelPick: threadChatStore.read(threadId).modelPick ?? currentModelPickRef.current,
        changeSetId: item.changeSetId,
        checkpointId: item.checkpointId,
        cwd: projectForThread.path,
      })
      if (!result.ok) {
        setThreadChatState(threadId, (prev) => updateFileDiffStatus(prev, item.changeSetId, 'error', result.message || t('chat.fileDiffUnavailable')))
      }
    },
    [activeProject, chatBridge, onStatusChange, projectChatEnabled, projects, setThreadChatState, t, threads],
  )

  const composerContextUsage = currentStatus?.contextUsage

  const compactContext = () => {
    const threadId = activeThread?.id
    const sessionId = threadChatStore.read(threadId).sessionId?.trim()
    if (!threadId || (!projectChatEnabled && !sessionId)) {
      onStatusChange(t('chat.contextCompactNoSessionStatus'))
      return
    }
    const projectForThread = projects.find((project) => project.id === activeThread.projectId) ?? activeProject
    void submitPrompt('/compact', {
      threadId,
      project: projectForThread,
      modelPick: threadChatStore.read(activeThread.id).modelPick ?? currentModelPickRef.current,
      suppressUserMessage: true,
      preserveComposerDraft: true,
    })
  }

  const handleUnsupportedContextCompact = useCallback(() => {
    onStatusChange(t('chat.contextCompactUnavailableStatus'))
  }, [onStatusChange, t])

  const selectPermissionMode = useCallback((value: ClaudePermissionMode | ((previous: ClaudePermissionMode) => ClaudePermissionMode)) => {
    const mode = typeof value === 'function' ? value(permissionMode) : value
    const setBrokerPermissionMode = chatBridge?.setPermissionMode
    if (!projectChatEnabled) {
      setPermissionMode(mode)
      return
    }
    // Runtime 开发对话没有独立开关：权限模式由主窗口 Project scope 决定。
    if (!setBrokerPermissionMode) {
      onStatusChange(t('chat.permissionModeManagedElsewhere'))
      return
    }
    void setBrokerPermissionMode(mode).then((result) => {
      if (result?.ok) setPermissionMode(result.value)
      else onStatusChange(result?.error.message ?? t('chat.errorGeneric'))
    }).catch(() => onStatusChange(t('chat.errorGeneric')))
  }, [chatBridge, onStatusChange, permissionMode, projectChatEnabled, t])

  // --- Composer subtree (props-only; layout lives in `Composer.tsx`) / Composer 子树（仅传参；布局在 Composer 组件内）---

  const discardMissing = () => {
    if (submittingRef.current || !drafts.discardMissingReferences()) return false
    setDraftMissing(false)
    setDraftError(undefined)
    setComposerHint('')
    return true
  }
  const reloadCatalog = () => window.dispatchEvent(new Event(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT))
  const composerState = useVoiceState({
    composerScope, inputValue, draftError, draftLoading, draftMissing, modelLoadError, modelPickerOpen,
    pendingBackend, boundPick, composerAutocompleteOpen, pendingAttachments,
  })
  const canPick = !pickerLocked && !profile?.modelPick && !appFollowup?.send && !activeDirectoryMissing && !submitBlockedReason
  useWorkspaceVoice([composerScope, boundPick, pendingBackend, modelLoadError, draftError, draftMissing, inputValue, pendingAttachments.map(file => file.id)], {
    reloadModels: () => modelLoadError && voiceEdit(composerScope, reloadCatalog, () => !composerState.current.modelLoadError),
    chooseBackend: ([name]) => {
      if (!canPick || !activeThread || pendingBackend) return
      const tools = [...new Set(modelMenuRows.map(row => resolveBackendId(row.backendId)))]
      const target = one(tools, tool => sameName(tool, name) || sameName(backendDisplayName(tool), name))
      return target && target !== boundBackend && voiceEdit(target, () => changeBackend(target, true),
        () => composerState.current.pendingBackend === target && composerState.current.modelPickerOpen)
    },
    setEffort: ([name]) => {
      if (!canPick || !activeThread || !currentRow || !boundPick || pendingBackend) return
      const levels: Record<string, ReasoningEffort> = { 最低: 'minimal', 低: 'low', 中: 'medium', 高: 'high', 很高: 'xhigh', 超高: 'xhigh', 最高: 'max' }
      const level = one(effortOptions, value => value === (levels[name] ?? name.toLowerCase()))
      return level && voiceEdit([boundPick, level], () => pickChatMenuRow(currentRow, backend, level),
        () => composerState.current.boundPick?.reasoningEffort === level,
        activeThread.title + ' · ' + currentRow.headline + ' · ' + t(`effort.${level}`))
    },
    retryDraft: () => draftError === 'read' && !draftLoading && voiceEdit(composerScope,
      () => setRetryDraft(n => n + 1), () => !composerState.current.draftLoading && !composerState.current.draftError),
    clearBadRefs: () => draftMissing && !submitting && !draftLoading &&
      voiceEdit(composerScope, discardMissing, () => !composerState.current.draftMissing, activeThread?.title || activeProject.name),
  }, chatInputRef)

  const draftEditable = !submitting && !draftLoading && draftError !== 'read' && !activeDirectoryMissing &&
    !submitBlockedReason && !isComposingText && !readingReference && !referenceDraft && !speechDraftRangeRef.current
  const canReference = !blockAdd && !isRunning
  const editText = (start: number, end: number, replacement: string, label?: string) => {
    const next = inputValue.slice(0, start) + replacement + inputValue.slice(end)
    if (next === inputValue) return
    return voiceEdit([start, end, next], () => {
      if (inputValueRef.current !== inputValue || submittingRef.current) return false
      replaceComposerToken(start, end, replacement)
    }, () => composerState.current.composerScope === composerScope && chatInputRef.current?.value === next, label)
  }
  useWorkspaceVoice(draftEditable && [composerScope, inputValue, pendingAttachments.map(file => file.id)], {
    dismissSuggestions: ([literal]) => composerAutocompleteOpen && (!literal || inputValue.includes(literal)) &&
      voiceEdit(activeAutocompleteKey, () => setDismissedAutocompleteKey(activeAutocompleteKey),
        () => !composerState.current.composerAutocompleteOpen && chatInputRef.current?.value === inputValue),
    replaceDraft: ([from, to]) => {
      const start = inputValue.indexOf(from)
      if (!from || start < 0 || inputValue.lastIndexOf(from) !== start) return
      return editText(start, start + from.length, to, '「' + from + '」 → 「' + to + '」')
    },
    clearText: () => !!inputValue && editText(0, inputValue.length, '', activeThread?.title || activeProject.name),
    prependSkill: ([name]) => {
      if (!canReference || !agentContext || /^\s*\//.test(inputValue)) return
      const skills = agentContext.skills.filter(skill => skill.kind === 'skill' && !/^\/(?:goal|btw)$/i.test(skill.title))
      const byName = skills.filter(skill => [skill.title.replace(/^\//, ''), skill.name, skill.command].some(label => sameName(label, name)))
      const skill = byName.length ? one(byName, () => true) : one(skills, item => voiceName(item.description).startsWith(voiceName(name)))
      if (!skill || !/^\/[^\s]+$/.test(skill.title)) return
      return editText(0, 0, skill.title + ' ', skill.title)
    },
    citeMessage: ([title, term]) => {
      if (!canReference || !voiceName(term)) return
      const visible = projectWindow || chatBridge?.kind === 'runtime' ? projects.filter(p => p.id === activeProject.id) : projects
      const source = one(rankChats(threads.filter(thread => sameName(thread.title, title)), visible,
        activeProject.id, activeThread?.id, '', [], id => threadChatStore.read(id)), item => !!item.threadId)
      if (!source?.threadId) return
      const messages = referenceMessages(threadChatStore.read(source.threadId).items)
      const message = one(messages, item => voiceName(item.content).includes(voiceName(term)))
      if (!message) return
      return voiceEdit([source.threadId, message.id, message.content], () => {
        const { attachment } = quoteChat({ source, messages }, message.id, locale)
        addReference(attachment, 0, 0)
        return pendingAttachmentsRef.current.includes(attachment)
      }, () => composerState.current.pendingAttachments !== pendingAttachments && composerState.current.inputValue === inputValue)
    },
    citeFile: ([name]) => {
      if (!canReference || internalChat || !chatBridge?.readReferences) return
      return voicePlan([composerScope, name], async ({ cancelled, wait }) => {
        const origin = drafts.snapshot()
        const request = ++referenceRequest.current
        const current = () => !cancelled() && drafts.current(origin) && request === referenceRequest.current &&
          inputValueRef.current === inputValue && !submittingRef.current && !blockAddRef.current && !isRunningRef.current
        setReadingReference(true)
        try {
          const results = await chatBridge.searchFiles({ query: name })
          if (!current() || !results?.ok) return false
          const found = one(results.value, file => file.type === 'file' &&
            (sameName(file.relativePath, name) || fileNamed(file.relativePath, name)))
          if (!found) return false
          const file = await readFileReference(found, current)
          if (!file || !current()) return false
          addReference(file, 0, 0)
          return wait(() => composerState.current.pendingAttachments.includes(file) && composerState.current.inputValue === inputValue)
        } finally {
          if (request === referenceRequest.current) setReadingReference(false)
        }
      })
    },
  }, chatInputRef)

  const composer = (
    <>
    {referenceDraft && <ComposerReferenceDialog draft={referenceDraft.draft}
      onClose={() => { setReferenceDraft(undefined); requestAnimationFrame(focusDraft) }}
      onAdd={attachment => {
        setReferenceDraft(undefined)
        if (inputValueRef.current === referenceDraft.value) addReference(attachment, referenceDraft.start, referenceDraft.end)
        else setComposerHint(t('chat.draftChanged'))
      }}
    />}
    <Composer
      blockAddReason={blockAdd}
      projectFiles={!internalChat}
      placeholder={submitBlockedReason || activeDirectoryMissing ? '' : groupActive && groupEnabled ? (locale === 'en' ? 'Ask a follow-up or start with @name' : '输入追问，或在开头用 @ 点名')
        : personal ? t('chat.personalPlaceholder')
        : privateChat && activeBot ? (locale === 'en' ? 'Message ' : '发消息给') + (profile?.name ?? activeBot.name)
        : !hasMessages && !projectWindow && homeComposerMode === 'normal' && chatBridge?.kind !== 'runtime'
          ? (locale === 'en' ? 'Ask a question or use + to attach a file' : '直接提问，或点「+」添加文件')
          : undefined}
      onManageBot={botEnabled && (unavailableBotModel || (activeBot && botWorkspace.loaded && (!profile || profile.archived)))
        ? () => botWorkspace.open({initialId: profile?.id, initialTab: 'profile'}) : undefined}
      fixedBotModel={Boolean(profile?.modelPick || appFollowup?.send)}
      botControls={botEnabled && !personal && !isGroupHome(activeProject.id) && !activeThread?.purpose && activeThread?.creationSource.kind !== 'website' && homeComposerMode==='normal'
        ? <BotPicker key={activeThread?.id ?? activeProject.id} active={activeBot} changed={changedBotModel} models={modelMenuRows} privateChat={privateChat}
            pick={boundPick ?? (currentRow ? modelPickFromRow(currentRow) : undefined)} locked={pickerLocked || !!submitBlockedReason}
            reset={() => { setPendingBackend(undefined); setPickerError(''); setSubmitError(''); setModelPickerOpen(false); setHandoffPending(false) }} />
        : undefined}
      groupControls={groupEnabled?<GroupComposer ref={groupRef} key={activeThread?.id??activeProject.id} text={inputValue}
        thread={activeThread} threads={threads} messageThread={onMessageThread} host={boundPick??(currentRow?modelPickFromRow(currentRow):undefined)}
        rows={modelMenuRows} bots={bots} settings={projectModelCatalog?.cliBackends} locked={pickerLocked||!!submitBlockedReason||!!botIssue}
        create={async()=>{
          const result=await chatBridge?.createThread({title:t('thread.newThreadTitle')})
          if(!result?.ok){setSubmitError(result?.error.message??t('chat.errorGeneric'));return}
          return brokerScopeIdRef.current===activeProject.id?result.value.threadId:undefined
        }}
        navigate={onSelectThread} focus={focusDraft}/>:appFollowup?.controls}
      onInvite={groupEnabled?()=>groupRef.current?.open('invite'):undefined}
      onBranch={newChatTarget === 'branch' ? () => groupRef.current?.open('branch') : undefined}
      inputValue={inputValue}
      isRunning={isRunning}
      disabled={activeDirectoryMissing || Boolean(submitBlockedReason)}
      activeModelSupportsImages={activeModelSupportsImages}
      pendingAttachments={pendingAttachments}
      permissionMode={displayedMode}
      permissionModeLabel={permissionModeLabel}
      permissionModeRows={permissionModeRows}
      permissionModeOpen={permissionModeOpen}
      permissionModePopoverBox={permissionModePopoverBox}
      modelPickerOpen={modelPickerOpen}
      backend={backend}
      switching={Boolean(pendingBackend)}
      pickerLocked={pickerLocked}
      permissionManaged={permissionManaged || Boolean(appFollowup?.send)}
      submitIssue={readingReference ? t('chat.readingReference') : submitBlockedReason || appIssue || (appFollowup?.send ? '' : selectionIssue || inputIssue(inputValue, pendingAttachments, currentRow))}
      hint={composerHint}
      libraryEnabled={libraryEnabled}
      libraryError={mentions.libraryError}
      searching={mentions.pending}
      lookupPending={lookupPending}
      submitting={submitting || draftLoading || draftError === 'read'}
      draftNotice={draftError || draftMissing ? (
        <div className="composer-notices" role="alert">
          {draftError && <span>{t(draftError === 'read' ? 'chat.draftReadFailed' : 'chat.draftSaveFailed')}</span>}
          {draftError === 'read' && <button type="button" data-mm-label={t('chat.retryDraft')} onClick={() => setRetryDraft(n => n + 1)}>{t('chat.retryDraft')}</button>}
          {draftMissing && <><span data-testid="draft-missing-reference">{t(drafts.missingLibraryReference() ? 'chat.libraryUnavailable' : 'chat.draftMissingReference')}</span>
            <button type="button" disabled={submitting || draftLoading} data-mm-label={t('chat.removeMissingReferences')} onClick={discardMissing}>{t('chat.removeMissingReferences')}</button></>}
        </div>
      ) : null}
      submitError={submitting && backend === 'deepseek-harness' ? t('chat.checkingBackend') : submission.message ||
        (saveFailed ? submissionNotice({ code: 'chat-save-failed', message: '' }, locale).message : '')}
      onReload={modelLoadError ? reloadCatalog : undefined}
      showSettings={missingModel || Boolean(pickerError || submission.setup)}
      noTools={noTools}
      setupLabel={setupLabel}
      chooseAccount={chooseAccount}
      unbound={unbound}
      testScope={composerScope}
      testPick={!projectWindow && chatBridge?.kind === 'project' && currentRow && !pendingBackend && window.desktop?.testChatConnection
        ? boundPick ?? modelPickFromRow(currentRow) : undefined}
      switchOptions={switchOptions}
      permissionForRow={permissionForRow}
      backendOptionLabel={id => {
        const next = matchingAccountRow(modelMenuRows, currentRow, id)
        return next ? [backendDisplayName(id), next.metaLine, next.headline, permissionForRow(next)].join(' · ') : backendDisplayName(id)
      }}
      showHandoff={hasMessages && (Boolean(pendingBackend) || handoffPending || switchOptions.length > 0)}
      onBackendChange={changeBackend}
      backendOptions={Array.from(new Set([
        ...Object.keys(projectModelCatalog?.backendCapabilities ?? {}),
        ...legacyBackends.map(row => row.id),
        ...Object.keys((projectChatEnabled ? projectModelCatalog?.cliBackends : cliBackendSettings)?.backends ?? {}),
        ...modelMenuRows.map(row => resolveBackendId(row.backendId)), backend,
      ]))}
      onConfigure={(target = missingModel ? setupTarget : backend) => {
        setModelPickerOpen(false)
        if (projectWindow) window.dispatchEvent(new CustomEvent('agentos:open-backend-settings', { detail: target }))
        else window.location.hash = 'settings/general/' + encodeURIComponent(target)
      }}
      modelMenuRows={visibleModelRows}
      effortOptions={effortOptions}
      effort={boundPick?.reasoningEffort}
      defaultEffort={backend === 'antigravity' && currentRow ? agyVariant(currentRow.anthropicModelId).effort : undefined}
      onEffortChange={effort => {
        if (currentRow && (!effort || effortOptions.includes(effort))) void pickChatMenuRow(currentRow, backend, effort ?? null)
      }}
      modelMenuSelectionKey={modelMenuSelectionKey}
      modelPopoverBox={modelPopoverBox}
      displayModelName={chooseAccount ? t('chat.selectAccount') : pendingBackend ? t('chat.chooseModel') : loadingModels ? t('chat.loadingModels') :
        currentRow && backend === 'antigravity' ? agyVariant(currentRow.anthropicModelId).family :
        currentRow && !isNativeRow(currentRow) ? [currentRow.headline, currentRow.metaLine.split(' · ')[0]].filter(Boolean).join(' · ') :
        currentRow?.headline ?? boundPick?.anthropicModel ?? (legacyClaude && historicalModel ? historicalModel : t('chat.chooseModel'))}
      contextUsage={composerContextUsage}
      composerAutocompleteOpen={composerAutocompleteOpen}
      composerAutocompleteBox={composerAutocompleteBox}
      activeComposerTrigger={activeComposerTrigger}
      composerSuggestions={composerSuggestions}
      composerSuggestionIndex={composerSuggestionIndex}
      speechRecognitionSupported={speechRecognitionSupported}
      speechRecognitionStatus={speechRecognitionStatus}
      chatInputRef={chatInputRef}
      composerAutocompleteSurfaceRef={composerAutocompleteSurfaceRef}
      permissionModePickerRef={permissionModePickerRef}
      permissionModePopoverAnchorRef={permissionModePopoverAnchorRef}
      permissionModePopoverSurfaceRef={permissionModePopoverSurfaceRef}
      modelPickerRef={modelPickerRef}
      modelPopoverAnchorRef={modelPopoverAnchorRef}
      modelPopoverSurfaceRef={modelPopoverSurfaceRef}
      setPermissionMode={selectPermissionMode}
      setPermissionModeOpen={setPermissionModeOpen}
      setModelPickerOpen={setModelPickerOpen}
      setComposerSuggestionIndex={setComposerSuggestionIndex}
      onInputChange={(value, selectionStart, selectionEnd) => {
        setComposerHint('')
        inputValueRef.current = value
        composerSelectionRef.current = { start: selectionStart, end: selectionEnd }
        if (speechDraftRangeRef.current && value !== lastSpeechAppliedValueRef.current) {
          clearSpeechDraft()
          restartSpeechRecognitionAfterManualEdit()
        }
        setInputValue(value)
        setComposerSelection({ start: selectionStart, end: selectionEnd })
        setDismissedAutocompleteKey('')
      }}
      onCompositionStart={() => setIsComposingText(true)}
      onCompositionEnd={() => setIsComposingText(false)}
      onInputKeyDown={handleInputKeydown}
      onInputPaste={handleComposerPaste}
      onSyncComposerSelection={syncComposerSelection}
      onFormSubmit={handleFormSubmit}
      onDropComposerFiles={handleComposerDrop}
      onSendClick={handleSendClick}
      onToggleSpeechRecognition={() => void toggleSpeechRecognition()}
      onAddComposerAttachments={() => void addComposerAttachments()}
      onCompactContext={compactContext}
      onCompactContextUnavailable={handleUnsupportedContextCompact}
      onRefreshContextUsage={() => onRefreshAgentStatus(false)}
      onRemoveComposerAttachment={removeComposerAttachment}
      onInsertComposerSuggestion={suggestion => void insertComposerSuggestion(suggestion)}
      onPickChatMenuRow={(row) => void pickChatMenuRow(row, resolveBackendId(row.backendId))}
    />
    </>
  )

  // --- Main render: active thread transcript vs empty “start” surface / 主渲染：有消息走会话轨，否则走起始视图 ---

  const surface = projectWindow || chatBridge?.kind === 'runtime'
    ? 'chat'
    : projectSurface(activeProject, activeThread, hasMessages)
  // Keep the chat subscriptions alive while the independent project app owns the content area.
  if (surface === 'app') return null
  const showThreadView = surface === 'chat'
  const recoveryLocked = draftLoading || draftError === 'read' || pickerLocked ||
    Boolean(pendingBackend || submitBlockedReason || activeDirectoryMissing) ||
    speechRecognitionStatus === 'listening'
  const restoreFailedMessage = (intent: RecoveryIntent) => {
    const owner = activeThread?.id
    if (!owner || !failedPrompt || owner !== activeThreadIdRef.current || recoveryLocked ||
      submittingRef.current || isRunningRef.current) return
    // A speech event or attachment selection may have changed the draft since the choice was displayed.
    const current = inputValueRef.current
    const files = pendingAttachmentsRef.current
    if (current !== inputValue || files.length !== pendingAttachments.length ||
      files.some((file, index) => file.id !== pendingAttachments[index].id)) return
    if (intent === 'restore' && (current || pendingAttachments.length)) return
    if (intent === 'replace') {
      pendingAttachmentsRef.current = []
      setPendingAttachments(pendingAttachmentsRef.current)
    }
    clearSpeechDraft()
    setComposerHint(failedPrompt.hadLibraryReferences ? t('chat.libraryReselect') : '')
    setComposerDraftValue(intent === 'append' && current ? current + '\n\n' + failedPrompt.content : failedPrompt.content)
    requestAnimationFrame(() => {
      if (activeThreadIdRef.current === owner) chatInputRef.current?.focus()
    })
  }

  return (
    <section
      className={`chat-page${showThreadView ? ' has-messages' : ''}`}
      id="panel-home"
      aria-label={t('chat.ariaPage')}
      hidden={hidden}
      aria-hidden={hidden}
    >
      {showThreadView ? (
        <ChatHtmlFallback.Provider value={Boolean(activeThread && !activeThread.purpose && chatBridge?.kind !== 'runtime')}>
          <ChatThreadView
            threadId={activeThread?.id}
            isRunning={isRunning}
            activeRunState={activeRunState}
            composer={composer}
            recovery={failedPrompt && activeThread && (
              <FailedPromptRecovery
                key={JSON.stringify([activeProject.id, activeThread.id, failedPrompt.id])}
                disabled={recoveryLocked}
                original={failedPrompt.content}
                needsAttachments={Boolean(failedPrompt.attachments?.length)}
                draft={inputValue}
                attachments={pendingAttachments}
                onCopy={() => void copyMessage(failedPrompt.content)}
                onRestore={restoreFailedMessage}
                onChooseFiles={() => void addComposerAttachments()}
              />
            )}
            scrollRegionRef={scrollRegionRef}
            showScrollButton={showScrollButton}
            onScrollToBottom={scrollToBottom}
            onCopyMessage={(text) => void copyMessage(text)}
            onForkMessage={internalChat ? undefined : forkMessage}
            groupEnabled={groupEnabled}
            onEditUserMessage={editUserMessage}
            onUserMessageEditDismissed={notifyUserMessageEditDismissed}
            onReviewFileChanges={reviewFileChanges}
            onRewindFileChanges={rewindFileChanges}
            rewindUsesBrokerLookup={projectChatEnabled}
          />
        </ChatHtmlFallback.Provider>
      ) : null}
      {!showThreadView && activeBot && !agentSettingsOpen && (
        <div className="chat-start-view bot-start">
          <div className="chat-start-view__hero">
            <BotAvatar bot={profile ?? activeBot} />
            <h1>{profile?.name ?? activeBot.name}</h1>
            <p>{profile?.role}</p>
            <small>{privateChat ? (locale === 'en' ? 'Private chat · Find it under My bots' : '独立私聊 · 之后可在「我的 Bot」里找到') : activeProject.name}</small>
          </div>
          {composer}
        </div>
      )}
      {!showThreadView && personal && (
        <div className="chat-start-view personal-chat-start" data-testid="personal-start">
          <div className="chat-start-view__hero">
            <h1>{t('chat.personalHeading')}</h1>
          </div>
          {composer}
        </div>
      )}
      {!personal && ((!showThreadView && !activeBot) || agentSettingsOpen) && (
        <ChatStartView
          settingsOnly={showThreadView}
          chatBlocked={!!submitBlockedReason}
          project={activeProject}
          projects={projects}
          projectOrderIds={projectOrderIds}
          composer={composer}
          agentMode={agentMode}
          agentModeEnabled={agentModeEnabled}
          todoEnabled={todoEnabled}
          agentModeLoading={agentModeLoading}
          agentStatusSnapshot={agentStatusSnapshot}
          agentSettingsOpen={agentSettingsOpen}
          agentSettingsPanel={agentSettingsPanel}
          onOpenAgentSettings={onOpenAgentSettings}
          onAgentSettingsPanelChange={onAgentSettingsPanelChange}
          onCloseAgentSettings={onCloseAgentSettings}
          threads={threads.filter((thread) => thread.projectId === activeProject.id)}
          threadRunStates={threadRunStates}
          hiddenSkillPaths={hiddenSkillPaths}
          heading={homeComposerMode === 'data-card-draft' ? t('chat.dataCardDraftHeading') : undefined}
          onStartDataCardDraft={() => {
            setHomeComposerMode('data-card-draft')
            requestAnimationFrame(() => chatInputRef.current?.focus())
          }}
          onCreateProject={onCreateProject}
          onSelectProject={onSelectProject}
          onEditHomePluginCard={(item) => onEditHomePluginCard(activeProject.id, item)}
          onOpenProjectFile={onOpenProjectFile}
          onRunProjectSkill={onRunProjectSkill}
          onStopProjectSkillRun={onStopProjectSkillRun}
          onRefreshAgentStatus={onRefreshAgentStatus}
        />
      )}
      {showThreadView && hasVisibleTasks ? (
        <ThreadTodoFloatingPanel
          threadId={activeThread?.id}
          buttonRef={todoButtonRef}
          panelRef={todoPanelRef}
          open={todoPanelOpen}
          onOpenChange={setTodoPanelOpen}
        />
      ) : null}
      {activeUserInputPrompt ? (
        <AgentInputPromptModal key={activeUserInputPrompt.permissionRequestId} prompt={activeUserInputPrompt}
          onStop={() => stopTurn(activeUserInputPrompt.requestId)} onResolve={resolveActiveUserInputPrompt} />
      ) : null}
      {activeReadOnlyPrompt ? <p className="chat-prompt-readonly" role="status">此请求正在其他窗口等待处理。</p> : null}
    </section>
  )
})

function ThreadTodoFloatingPanel({
  threadId,
  buttonRef,
  panelRef,
  open,
  onOpenChange,
}: {
  threadId: string | undefined
  buttonRef: RefObject<HTMLButtonElement | null>
  panelRef: RefObject<HTMLDivElement | null>
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  // 待办面板自己订阅任务，`ChatPage` 因此不必随任务更新重渲染。
  const taskState = useThreadChatSelector(threadId, (chatState) => chatState.tasks)
  const tasks = useMemo(() => (taskState?.items ?? []).filter((task) => task.status !== 'deleted'), [taskState?.items])
  if (tasks.length === 0) return null

  const completed = tasks.filter((task) => task.status === 'completed').length
  const activeTask = tasks.find((task) => task.status === 'in_progress')
  const progress = Math.round((completed / Math.max(1, tasks.length)) * 100)
  const buttonLabel = t('chat.todoPanelButton', { completed, total: tasks.length })

  return (
    <div className="thread-todo-floating">
      <button
        ref={buttonRef}
        type="button"
        className={`thread-todo-trigger${open ? ' is-open' : ''}${activeTask ? ' has-active-task' : ''}`}
        title={buttonLabel}
        aria-label={buttonLabel}
        aria-expanded={open}
        aria-controls="thread-todo-panel"
        data-mm-label={buttonLabel}
        data-mm-aliases={t('chat.todoPanelTitle')}
        onClick={() => onOpenChange(!open)}
      >
        <IconInline name="checklist" />
        <span>{completed}/{tasks.length}</span>
      </button>
      {open ? (
        <section
          ref={panelRef}
          id="thread-todo-panel"
          className="thread-todo-panel"
          aria-label={t('chat.todoPanelTitle')}
        >
          <header className="thread-todo-panel__header">
            <div className="thread-todo-panel__title">
              <IconInline name="checklist" />
              <span>{t('chat.todoPanelTitle')}</span>
            </div>
            <span className="thread-todo-panel__count">{completed}/{tasks.length}</span>
          </header>
          <div className="thread-todo-panel__progress" aria-label={t('chat.todoPanelProgress', { completed, total: tasks.length })}>
            <span style={{ width: `${progress}%` }} />
          </div>
          <div className="thread-todo-panel__body">
            {tasks.map((task) => (
              <article key={task.id} className={`thread-todo-item thread-todo-item--${task.status}`}>
                <span className="thread-todo-item__marker" aria-hidden="true">
                  {task.status === 'completed' ? <IconInline name="check" /> : null}
                </span>
                <div className="thread-todo-item__copy">
                  <h3>{task.subject}</h3>
                  {task.status === 'in_progress' && task.activeForm ? <p>{task.activeForm}</p> : task.description ? <p>{task.description}</p> : null}
                </div>
                <span className="thread-todo-item__status">{taskStatusLabel(task.status, t)}</span>
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  )
}

// --- Module-level pure helpers (no React) / 模块级纯函数（无 React 依赖）---

function taskStatusLabel(status: ChatTaskItem['status'], t: (path: string, vars?: Record<string, string | number>) => string): string {
  if (status === 'in_progress') return t('chat.todoStatusInProgress')
  if (status === 'completed') return t('chat.todoStatusCompleted')
  return t('chat.todoStatusPending')
}

function projectChatAttachmentFromComposer(attachment: ClaudeChatAttachment): ProjectChatAttachment {
  return attachment.kind === 'image'
    ? { id: attachment.id, kind: 'image', name: attachment.name, mimeType: attachment.mimeType, size: attachment.size, base64: attachment.base64, preview: attachment.preview, dataUrl: attachment.dataUrl }
    : { id: attachment.id, kind: 'text', name: attachment.name, mimeType: attachment.mimeType, size: attachment.size, text: attachment.text, preview: attachment.preview }
}

function projectChatAttachmentSelectionToComposerResult(result: import('../../project-chat-contract').ProjectChatResult<ProjectChatAttachmentSelection>): ClaudeChatAttachmentPickerResult {
  if (!result.ok) return { ok: false, message: result.error.message }
  return {
    ok: true,
    attachments: result.value.attachments.map((attachment) => ({ ...attachment, path: '' })),
    skipped: result.value.skipped.map((item) => ({ ...item, path: '' })),
  }
}

function projectPromptToPendingInput(prompt: ChatBrokerPrompt | undefined): PendingUserInputPrompt | null {
  if (!prompt) return null
  return prompt.payload.kind === 'permission'
    ? {
        type: 'permission_request', requestId: prompt.requestId, threadId: prompt.threadId,
        permissionRequestId: prompt.payload.permissionRequestId, toolUseId: prompt.payload.toolUseId,
        toolName: prompt.payload.toolName, title: prompt.payload.title, displayName: prompt.payload.displayName,
        description: prompt.payload.description, inputPreview: prompt.payload.inputPreview,
      }
    : {
        type: 'ask_user_question', requestId: prompt.requestId, threadId: prompt.threadId,
        permissionRequestId: prompt.payload.permissionRequestId, toolUseId: prompt.payload.toolUseId,
        questions: prompt.payload.questions,
      }
}

function updateFileDiffStatus(
  state: ChatState,
  changeSetId: string,
  status: ChatFileDiffItem['status'],
  detail?: string,
): ChatState {
  const idx = state.items.findIndex((it) => it.type === 'file_diff' && it.changeSetId === changeSetId)
  if (idx < 0) return state
  const next = [...state.items]
  const it = next[idx] as ChatFileDiffItem
  next[idx] = { ...it, status, detail }
  return { ...state, items: next }
}

function readStoredPermissionMode(): ClaudePermissionMode {
  const stored = window.localStorage.getItem(PERMISSION_MODE_STORAGE_KEY)
  return isClaudePermissionMode(stored) ? stored : 'auto'
}


function isClaudePermissionMode(value: unknown): value is ClaudePermissionMode {
  return value === 'plan' || value === 'auto' || value === 'default' || value === 'acceptEdits' || value === 'bypassPermissions'
}

function getPermissionModeRows(t: (path: string, vars?: Record<string, string | number>) => string): PermissionModeRow[] {
  return [
    {
      mode: 'default',
      label: t('chat.permissionModeDefault'),
      description: t('chat.permissionModeDefaultDesc'),
    },
    {
      mode: 'auto',
      label: t('chat.permissionModeAuto'),
      description: t('chat.permissionModeAutoDesc'),
    },
    {
      mode: 'acceptEdits',
      label: t('chat.permissionModeAcceptEdits'),
      description: t('chat.permissionModeAcceptEditsDesc'),
    },
    {
      mode: 'plan',
      label: t('chat.permissionModePlan'),
      description: t('chat.permissionModePlanDesc'),
    },
    {
      mode: 'bypassPermissions',
      label: t('chat.permissionModeFull'),
      description: t('chat.permissionModeFullDesc'),
    },
  ]
}

function compactModelName(model: string, t: (path: string, vars?: Record<string, string | number>) => string): string {
  if (!/^claude-/i.test(model)) return model || t('chat.modelFallback')

  return model
    .replace(/^claude-/i, '')
    .replace(/-/g, ' ')
    .replace(/\b(\w)/g, (letter) => letter.toUpperCase())
}

function isPendingRequestId(requestId: string): boolean {
  return requestId.startsWith('pending-')
}

function playAgentDoneSound(): void {
  if (typeof window === 'undefined') return
  const AudioContextCtor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioContextCtor) return

  try {
    const ctx = new AudioContextCtor()
    if (ctx.state === 'suspended') void ctx.resume()
    const now = ctx.currentTime
    const notes = [660, 880]

    notes.forEach((frequency, index) => {
      const start = now + index * 0.11
      const oscillator = ctx.createOscillator()
      const gain = ctx.createGain()
      oscillator.type = 'sine'
      oscillator.frequency.setValueAtTime(frequency, start)
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
      oscillator.connect(gain)
      gain.connect(ctx.destination)
      oscillator.start(start)
      oscillator.stop(start + 0.2)
    })

    window.setTimeout(() => void ctx.close(), 700)
  } catch {
    /* Some systems block Web Audio until the next user gesture. */
  }
}

/** 贴底跟随：距底部小于此值视为在底部 */
const SCROLL_STICK_THRESHOLD_PX = 96
/** 滞后显示：向上滚过此距离后才出现按钮，避免临界抖动 */
const SCROLL_SHOW_BUTTON_PX = 120
/** 滞后隐藏：回到距底部此距离内才隐藏 */
const SCROLL_HIDE_BUTTON_PX = 48
/** 内容至少高出可视区这么多才视为可滚动 */
const SCROLL_OVERFLOW_MIN_PX = 8

function getScrollMetrics(scrollRegion: HTMLElement) {
  const overflow = scrollRegion.scrollHeight - scrollRegion.clientHeight
  const remaining = scrollRegion.scrollHeight - scrollRegion.scrollTop - scrollRegion.clientHeight
  return { overflow, remaining }
}

function isScrollable(scrollRegion: HTMLElement): boolean {
  if (scrollRegion.hidden) return false
  return getScrollMetrics(scrollRegion).overflow > SCROLL_OVERFLOW_MIN_PX
}

function isNearBottom(
  scrollRegion: HTMLElement,
  threshold = SCROLL_STICK_THRESHOLD_PX,
): boolean {
  if (scrollRegion.hidden) return true
  if (!isScrollable(scrollRegion)) return true
  return getScrollMetrics(scrollRegion).remaining < threshold
}

function shouldShowScrollToBottom(scrollRegion: HTMLElement, currentlyShown: boolean): boolean {
  if (scrollRegion.hidden || !isScrollable(scrollRegion)) return false
  const { remaining } = getScrollMetrics(scrollRegion)
  if (currentlyShown) return remaining > SCROLL_HIDE_BUTTON_PX
  return remaining > SCROLL_SHOW_BUTTON_PX
}
