import { BOT_CHANNEL, type BotBridge } from '../src/bot-profiles'
/**
 * 预加载脚本：`contextBridge` 暴露受约束的 `desktop` 与 `claudeChat`。
 * Preload bridge exposing constrained `desktop` and `claudeChat` adapters.
 */

import { ipcRenderer, contextBridge, type IpcRendererEvent } from 'electron'
import { CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT } from '../src/app-events'
import type {
  AppUpdaterState,
  DesktopPreferences,
  HomePluginDeleteResult,
  HomePluginTaskEvent,
  HomePluginTaskReadResult,
  HomePluginTaskRunResult,
  HomePluginTaskSaveResult,
  HomePluginTaskStopResult,
  OmniDirectoryResult,
  OmniIntentResolveResult,
  ProjectContextAddMode,
  ProjectContextAddResult,
  ProjectContextResult,
  ProjectFilesChangedEvent,
  ProjectFileWatchResult,
  SpeechRecognitionCommandResult,
  SpeechRecognitionEvent,
  SpeechRecognitionSnapshot,
  SystemOpenAppResult,
  TrayMenuAction,
  VoiceCommandExecutionResult,
  VoiceWindowContext,
  VoiceCommandResponseRequest,
  VoiceCommandRequestEvent,
  VoiceCommandSubmitRequest,
  VoiceCommandSubmitResult,
} from '../src/desktop-types'
import type {
  ActiveChatPickPayload,
  ClaudeAgentSettings,
  ClaudeAgentStatusRequest,
  CliAgentBackendSettings,
  CliAgentBackendTestPayload,
  ClaudeAgentStatusSnapshot,
  ClaudeChatEvent,
  ClaudeChatEventHandler,
  ClaudeFileRewindPayload,
  ClaudePermissionResponsePayload,
  ClaudeChatSubmitPayload,
  ChatHistorySearchOptions,
  ChatHistorySearchResult,
  AgentKnowledgeSearchOptions,
  AgentKnowledgeSearchProject,
  AgentKnowledgeSearchResult,
  ClaudeChatAttachmentPickerResult,
  ClaudeChatAPI,
} from '../src/claude-chat-types'
import type { LiveKeyStatus, LiveControl, LiveAck, LiveEvent, LiveRequest, LiveWorkspace } from '../src/live/contract'
import type { DesktopAPI, LocalAppCloseTabResult, LocalAppCreationResult, LocalAppDefinitionResult, LocalAppOpenTabResult, LocalAppPreviewResult, LocalAppRelocationResult, ProjectRuntimeResult, RuntimeDefinitionResult, RuntimeInspectResult, RuntimePreviewHost, RuntimePreviewLayout, RuntimePreviewLayoutSize, RuntimePreviewNavigationState, RuntimePreviewResult } from '../src/desktop-api'
import type { LocalAppRuntimeEvent, LocalAppRuntimeSnapshot, RuntimeEvent, RuntimeSnapshot } from '../src/components/types'
import type { WorkspaceCommand, WorkspaceCommandResult } from '../src/workspace-commands'
import { DESKTOP_EVENT_CHANNELS, DESKTOP_INVOKE_CHANNELS } from '../src/desktop-seam'
import {
  type AnswerProjectPromptInput,
  type ArchiveProjectThreadInput,
  type CancelProjectRunInput,
  type CreateProjectThreadInput,
  type EditAndSubmitProjectRunInput,
  type ForkProjectThreadInput,
  type MarkProjectFileDiffReviewedInput,
  type RewindProjectFileDiffInput,
  type ReportProjectChatPresenceInput,
  type SaveProjectChatWindowViewStateInput,
  type SubmitProjectRunInput,
  type SetProjectThreadModelInput,
  type SetProjectThreadPinnedInput,
  type ProjectChatAPI,
  type ProjectChatClientEvent,
  type GetProjectChatThreadStatusInput,
  type ReadProjectChatAttachmentsInput,
  type SearchProjectChatFilesInput,
} from '../src/project-chat-contract'
import { PROJECT_CHAT_EVENT_CHANNELS, PROJECT_CHAT_INVOKE_CHANNELS } from '../src/project-chat-ipc-seam'
import {
  type RuntimeChatAPI,
  type RuntimeChatEvent,
  type RuntimeDevelopmentMainEvent,
} from '../src/runtime-development-contract'
import { RUNTIME_CHAT_INVOKE_CHANNELS } from './runtime-chat-ipc'

const CLAUDE_CHAT_EVENT_CHANNEL = 'claude-chat:event'
let settingsReturnToken: string | undefined

// --- Desktop bridge / 桌面通用 API ---

const desktopAdapter = {
  library: {
    describe: (request, group, documents) => ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.library, 'describe', request, group, documents),
    cancelDescription: request => ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.library, 'cancelDescription', request),
    snapshot: refresh => ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.library, 'snapshot', refresh),
    edit: change => ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.library, 'edit', change),
    pick: (kind, single) => ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.library, 'pick', kind, single),
    search: (query, groupId) => ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.library, 'search', query, groupId),
    preview: target => ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.library, 'preview', target),
    reveal: id => ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.library, 'reveal', id),
    mentions: (projectId, query, refs) => ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.library, 'mentions', projectId, query, refs),
    onChanged(callback) {
      const listener = () => callback()
      ipcRenderer.on('library:changed', listener)
      return () => { ipcRenderer.off('library:changed', listener) }
    },
  },
  platform: process.platform,
  workspaceNamespace: process.argv.find(arg=>/^--agentos-workspace=[a-f0-9]{64}$/.test(arg))?.split('=')[1],
  legacyChat: process.argv.includes('--agentos-legacy-chat'),
  isDevRuntime: process.env.AGENTOS_DEV_RUNTIME === '1' || Boolean(process.env.VITE_DEV_SERVER_URL),
  windowEffects: {
    macVibrancy: process.platform === 'darwin',
    windowsAcrylic: process.platform === 'win32',
    windowsTitlebarOverlay: process.platform === 'win32',
  },
  projectApp(command) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.projectApp, command)
  },
  onProjectAppNotice(handler) {
    const listener = (_event: IpcRendererEvent, value: import('../src/project-app/contract').AppNotice) => handler(value)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onProjectAppNotice, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onProjectAppNotice, listener)
  },
  discoverProjectApps(folder: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.discoverProjectApps, folder)
  },
  pickProjectDirectory() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.pickProjectDirectory) as Promise<string | null>
  },
  pickChatAttachments(options?: { allowImages?: boolean }) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.pickChatAttachments, options) as Promise<ClaudeChatAttachmentPickerResult>
  },
  readChatAttachments(filePaths: string[], options?: { allowImages?: boolean }) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.readChatAttachments, filePaths, options) as Promise<ClaudeChatAttachmentPickerResult>
  },
  listProjectFiles(rootPath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.listProjectFiles, rootPath)
  },
  watchProjectFiles(rootPath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.watchProjectFiles, rootPath) as Promise<ProjectFileWatchResult>
  },
  unwatchProjectFiles(rootPath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.unwatchProjectFiles, rootPath) as Promise<void>
  },
  onProjectFilesChanged(handler: (event: ProjectFilesChangedEvent) => void) {
    const listener = (_event: IpcRendererEvent, event: ProjectFilesChangedEvent) => handler(event)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onProjectFilesChanged, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onProjectFilesChanged, listener)
  },
  readProjectFile(rootPath: string, filePath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.readProjectFile, rootPath, filePath)
  },
  searchProjectFiles(rootPath: string, query: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.searchProjectFiles, rootPath, query)
  },
  searchChatHistory(projectId: string, query: string, options?: ChatHistorySearchOptions) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.searchChatHistory, projectId, query, options) as Promise<ChatHistorySearchResult>
  },
  searchAgentKnowledge(projects: AgentKnowledgeSearchProject[], query: string, options?: AgentKnowledgeSearchOptions) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.searchAgentKnowledge, projects, query, options) as Promise<AgentKnowledgeSearchResult>
  },
  listAgentContext(rootPath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.listAgentContext, rootPath)
  },
  validateProjectPaths(projectPaths: string[]) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.validateProjectPaths, projectPaths) as Promise<Record<string, boolean>>
  },
  pathExistsUnderProject(rootPath: string, relativePath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.pathExistsUnderProject, rootPath, relativePath) as Promise<boolean>
  },
  runHomePlugin(rootPath: string, options?: unknown) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.runHomePlugin, rootPath, options)
  },
  saveHomePluginOrder(rootPath: string, order: unknown) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.saveHomePluginOrder, rootPath, order)
  },
  saveHomePluginLayout(rootPath: string, order: unknown, cards: unknown) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.saveHomePluginLayout, rootPath, order, cards)
  },
  deleteHomePlugin(rootPath: string, slug: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.deleteHomePlugin, rootPath, slug) as Promise<HomePluginDeleteResult>
  },
  saveTaskHomePlugin(rootPath: string, payload: unknown) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.saveTaskHomePlugin, rootPath, payload) as Promise<HomePluginTaskSaveResult>
  },
  getTaskHomePlugin(rootPath: string, slug: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getTaskHomePlugin, rootPath, slug) as Promise<HomePluginTaskReadResult>
  },
  runTaskHomePlugin(rootPath: string, slug: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.runTaskHomePlugin, rootPath, slug) as Promise<HomePluginTaskRunResult>
  },
  stopTaskHomePlugin(rootPath: string, slug: string, expectedThreadId?: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.stopTaskHomePlugin, rootPath, slug, expectedThreadId) as Promise<HomePluginTaskStopResult>
  },
  getAgentModeStatus(projectId: string, locale?: 'zh' | 'en') {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getAgentModeStatus, projectId, locale)
  },
  agentModeFiles(projectId: string, command: unknown, locale?: 'zh' | 'en') {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.agentModeFiles, projectId, command, locale)
  },
  getAgentModeSettings(rootPath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getAgentModeSettings, rootPath)
  },
  getGlobalMcpSettings() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getGlobalMcpSettings)
  },
  saveGlobalMcpSettings(settings: unknown) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.saveGlobalMcpSettings, settings)
  },
  testGlobalMcpServer(server: unknown) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.testGlobalMcpServer, server)
  },
  mcpAction(action,server,rootPath) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.mcpAction,action,server,rootPath)
  },
  cancelMcpOperation(id) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.cancelMcpOperation,id)
  },
  getGlobalWebSearchSettings() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getGlobalWebSearchSettings)
  },
  saveGlobalWebSearchSettings(settings: unknown) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.saveGlobalWebSearchSettings, settings)
  },
  testGlobalWebSearchProvider(settings: unknown) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.testGlobalWebSearchProvider, settings)
  },
  saveAgentModeSettings(rootPath: string, payload: unknown) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.saveAgentModeSettings, rootPath, payload)
  },
  readAgentProjectDocuments(rootPath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.readAgentProjectDocuments, rootPath)
  },
  saveAgentProjectDocuments(rootPath: string, files: Record<string, string>) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.saveAgentProjectDocuments, rootPath, files)
  },
  listProjectContext(rootPath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.listProjectContext, rootPath) as Promise<ProjectContextResult>
  },
  saveProjectContextInstructions(rootPath: string, instructions: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.saveProjectContextInstructions, rootPath, instructions) as Promise<ProjectContextResult>
  },
  addProjectContextEntries(rootPath: string, mode: ProjectContextAddMode) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.addProjectContextEntries, rootPath, mode) as Promise<ProjectContextAddResult>
  },
  removeProjectContextEntry(rootPath: string, relativePath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.removeProjectContextEntry, rootPath, relativePath) as Promise<ProjectContextResult>
  },
  collaborate(input) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.collaborate, input)
  },
  onCollaborationChanged(callback) {
    const handler = (_event: Electron.IpcRendererEvent, notice: import('../src/collaboration').CollaborationNotice) => callback(notice)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onCollaborationChanged, handler)
    return () => { ipcRenderer.removeListener(DESKTOP_EVENT_CHANNELS.onCollaborationChanged, handler) }
  },
  listRecentChats(query) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.listRecentChats, query)
  },
  readRecentChat(key) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.readRecentChat, key)
  },
  getTokenOverview(period, refresh) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getTokenOverview, period, refresh)
  },
  getThreadTokens(threadId) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getThreadTokens, threadId)
  },
  onActivityChanged(callback) {
    const handler = () => callback()
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onActivityChanged, handler)
    return () => { ipcRenderer.removeListener(DESKTOP_EVENT_CHANNELS.onActivityChanged, handler) }
  },
  getChatWorkspace() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getChatWorkspace)
  },
  testChatConnection(pick: unknown) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.testChatConnection, pick)
  },
  preparePersonalChat() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.preparePersonalChat)
  },
  saveChatWorkspace(state: unknown) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.saveChatWorkspace, state)
  },
  applyWorkspaceCommand(command: WorkspaceCommand, expectedRevision?: number) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.applyWorkspaceCommand, command, expectedRevision) as Promise<WorkspaceCommandResult>
  },
  inspectLocalAppDirectory(rootPath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.inspectLocalAppDirectory, rootPath)
  },
  trustLocalAppDirectory(rootPath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.trustLocalAppDirectory, rootPath) as Promise<LocalAppDefinitionResult>
  },
  createLocalApp(rootPath: string, expectedRevision?: number, title?: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.createLocalApp, rootPath, expectedRevision, title) as Promise<LocalAppCreationResult>
  },
  openLocalAppTab(localAppId: string, expectedRevision?: number) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.openLocalAppTab, localAppId, expectedRevision) as Promise<LocalAppOpenTabResult>
  },
  closeLocalAppTab(tabId: string, expectedRevision?: number) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.closeLocalAppTab, tabId, expectedRevision) as Promise<LocalAppCloseTabResult>
  },
  relocateLocalApp(localAppId: string, rootPath: string, expectedRevision?: number) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.relocateLocalApp, localAppId, rootPath, expectedRevision) as Promise<LocalAppRelocationResult>
  },
  revokeLocalAppTrust(canonicalRoot: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.revokeLocalAppTrust, canonicalRoot) as Promise<void>
  },
  getLocalAppRuntime(localAppId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getLocalAppRuntime, localAppId) as Promise<LocalAppRuntimeSnapshot | null>
  },
  startLocalAppRuntime(localAppId: string, cause?: 'user' | 'restore', consumerId?: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.startLocalAppRuntime, localAppId, cause, consumerId) as Promise<LocalAppRuntimeSnapshot>
  },
  stopLocalAppRuntime(localAppId: string, reason?: 'user' | 'last-consumer' | 'app-quit') {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.stopLocalAppRuntime, localAppId, reason) as Promise<LocalAppRuntimeSnapshot | null>
  },
  releaseLocalAppRuntime(localAppId: string, consumerId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.releaseLocalAppRuntime, localAppId, consumerId) as Promise<LocalAppRuntimeSnapshot | null>
  },
  restartLocalAppRuntime(localAppId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.restartLocalAppRuntime, localAppId) as Promise<LocalAppRuntimeSnapshot>
  },
  buildLocalAppRuntime(localAppId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.buildLocalAppRuntime, localAppId)
  },
  cancelLocalAppRuntimeBuild(localAppId: string, buildId?: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.cancelLocalAppRuntimeBuild, localAppId, buildId) as Promise<LocalAppRuntimeSnapshot | null>
  },
  createLocalAppPreview(tabId: string, localAppId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.createLocalAppPreview, tabId, localAppId) as Promise<LocalAppPreviewResult>
  },
  setLocalAppPreviewBounds(previewId: string, bounds: { x: number; y: number; width: number; height: number }) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.setLocalAppPreviewBounds, previewId, bounds) as Promise<boolean>
  },
  setLocalAppPreviewVisible(previewId: string, visible: boolean) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.setLocalAppPreviewVisible, previewId, visible) as Promise<boolean>
  },
  reloadLocalAppPreview(previewId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.reloadLocalAppPreview, previewId) as Promise<boolean>
  },
  closeLocalAppPreview(previewId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.closeLocalAppPreview, previewId) as Promise<boolean>
  },
  onLocalAppRuntimeEvent(handler: (event: LocalAppRuntimeEvent) => void) {
    const listener = (_event: IpcRendererEvent, event: LocalAppRuntimeEvent) => handler(event)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onLocalAppRuntimeEvent, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onLocalAppRuntimeEvent, listener)
  },
  inspectRuntimeDirectory(rootPath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.inspectRuntimeDirectory, rootPath) as Promise<RuntimeInspectResult>
  },
  trustRuntimeDirectory(rootPath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.trustRuntimeDirectory, rootPath) as Promise<RuntimeDefinitionResult>
  },
  relocateRuntime(runtimeDefinitionId: string, rootPath: string, expectedRevision?: number) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.relocateRuntime, runtimeDefinitionId, rootPath, expectedRevision) as Promise<LocalAppRelocationResult>
  },
  revokeRuntimeTrust(canonicalRoot: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.revokeRuntimeTrust, canonicalRoot) as Promise<void>
  },
  getRuntime(runtimeDefinitionId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getRuntime, runtimeDefinitionId) as Promise<RuntimeSnapshot | null>
  },
  startRuntime(runtimeDefinitionId: string, cause?: 'user' | 'restore', consumerId?: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.startRuntime, runtimeDefinitionId, cause, consumerId) as Promise<RuntimeSnapshot>
  },
  stopRuntime(runtimeDefinitionId: string, reason?: 'user' | 'last-consumer' | 'app-quit') {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.stopRuntime, runtimeDefinitionId, reason) as Promise<RuntimeSnapshot | null>
  },
  releaseRuntime(runtimeDefinitionId: string, consumerId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.releaseRuntime, runtimeDefinitionId, consumerId) as Promise<RuntimeSnapshot | null>
  },
  restartRuntime(runtimeDefinitionId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.restartRuntime, runtimeDefinitionId) as Promise<RuntimeSnapshot>
  },
  updateRuntime(runtimeDefinitionId: string, options?: { force?: boolean }) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.updateRuntime, runtimeDefinitionId, options) as Promise<RuntimeSnapshot | null>
  },
  buildRuntime(runtimeDefinitionId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.buildRuntime, runtimeDefinitionId)
  },
  cancelRuntimeBuild(runtimeDefinitionId: string, buildId?: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.cancelRuntimeBuild, runtimeDefinitionId, buildId) as Promise<RuntimeSnapshot | null>
  },
  setRuntimeServeOverride(runtimeDefinitionId: string, serveOverride: 'artifact' | 'server' | null) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.setRuntimeServeOverride, runtimeDefinitionId, serveOverride) as Promise<RuntimeSnapshot | null>
  },
  startRuntimeDevelopment(runtimeDefinitionId: string, consumerId?: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.startRuntimeDevelopment, runtimeDefinitionId, consumerId) as Promise<RuntimeSnapshot>
  },
  openRuntimeDevelopment(target, repair) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.openRuntimeDevelopment, target, repair)
  },
  async returnToEditor(target) {
    // 只有从独立窗口打开的设置才有一次性返回凭证。普通设置返回完全留在主窗口。
    if (target !== undefined) return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.returnToEditor, target)
    const token = settingsReturnToken
    settingsReturnToken = undefined
    if (!token) return { status: 'none' as const }
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.returnToEditor, undefined, token)
  },
  focusRuntimeDevelopmentConflict(conflictToken: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.focusRuntimeDevelopmentConflict, conflictToken)
  },
  endRuntimeDevelopment(target) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.endRuntimeDevelopment, target)
  },
  openRuntimeDevelopmentThread(threadId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.openRuntimeDevelopmentThread, threadId)
  },
  createRuntimePreview(host: RuntimePreviewHost) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.createRuntimePreview, host) as Promise<RuntimePreviewResult>
  },
  getRuntimePreviewLayout(projectId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getRuntimePreviewLayout, projectId) as Promise<RuntimePreviewLayout>
  },
  saveRuntimePreviewLayout(projectId: string, size: RuntimePreviewLayoutSize) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.saveRuntimePreviewLayout, projectId, size) as Promise<RuntimePreviewLayout>
  },
  resetRuntimePreviewLayout(projectId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.resetRuntimePreviewLayout, projectId) as Promise<RuntimePreviewLayout>
  },
  getRuntimePreviewNavigationState(previewId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getRuntimePreviewNavigationState, previewId) as Promise<RuntimePreviewNavigationState | null>
  },
  setRuntimePreviewBounds(previewId: string, bounds: { x: number; y: number; width: number; height: number }) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.setRuntimePreviewBounds, previewId, bounds) as Promise<boolean>
  },
  setRuntimePreviewVisible(previewId: string, visible: boolean) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.setRuntimePreviewVisible, previewId, visible) as Promise<boolean>
  },
  navigateRuntimePreview(previewId: string, direction: 'back' | 'forward') {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.navigateRuntimePreview, previewId, direction) as Promise<boolean>
  },
  reloadRuntimePreview(previewId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.reloadRuntimePreview, previewId) as Promise<boolean>
  },
  closeRuntimePreview(previewId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.closeRuntimePreview, previewId) as Promise<boolean>
  },
  onRuntimePreviewNavigationState(handler: (state: RuntimePreviewNavigationState) => void) {
    const listener = (_event: IpcRendererEvent, state: RuntimePreviewNavigationState) => handler(state)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onRuntimePreviewNavigationState, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onRuntimePreviewNavigationState, listener)
  },
  onRuntimeEvent(handler: (event: RuntimeEvent) => void) {
    const listener = (_event: IpcRendererEvent, event: RuntimeEvent) => handler(event)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onRuntimeEvent, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onRuntimeEvent, listener)
  },
  onRuntimeDevelopmentEvent(handler: (event: RuntimeDevelopmentMainEvent) => void) {
    const listener = (_event: IpcRendererEvent, event: RuntimeDevelopmentMainEvent) => handler(event)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onRuntimeDevelopmentEvent, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onRuntimeDevelopmentEvent, listener)
  },
  ensureProjectRuntime(projectId: string, mountId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.ensureProjectRuntime, projectId, mountId) as Promise<ProjectRuntimeResult>
  },
  trustProjectRuntime(projectId: string, mountId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.trustProjectRuntime, projectId, mountId) as Promise<ProjectRuntimeResult>
  },
  clearChatWorkspaceData() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.clearChatWorkspaceData) as Promise<void>
  },
  clearClaudeAgentSettings() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.clearClaudeAgentSettings) as Promise<void>
  },
  quitApp() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.quitApp) as Promise<void>
  },
  showItemInFolder(targetPath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.showItemInFolder, targetPath) as Promise<void>
  },
  openPath(targetPath: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.openPath, targetPath) as Promise<void>
  },
  openExternal(url: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.openExternal, url) as Promise<void>
  },
  resolveOmniNavigation(requestId: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.resolveOmniNavigation, requestId) as Promise<OmniDirectoryResult>
  },
  resolveOmniIntent(payload: { requestId: string; utterance: string; prompt: string }) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.resolveOmniIntent, payload) as Promise<OmniIntentResolveResult>
  },
  openApp(appName: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.openApp, appName) as Promise<SystemOpenAppResult>
  },
  getDesktopPreferences() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getDesktopPreferences) as Promise<DesktopPreferences>
  },
  setDesktopPreferences(partial: Partial<DesktopPreferences>) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.setDesktopPreferences, partial) as Promise<DesktopPreferences>
  },
  syncTrayLocale(locale: 'zh' | 'en') {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.syncTrayLocale, locale) as Promise<void>
  },
  copyPngToClipboard(dataUrl: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.copyPngToClipboard, dataUrl) as Promise<boolean>
  },
  copySvgToClipboard(svg: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.copySvgToClipboard, svg) as Promise<boolean>
  },
  getGeminiLiveKeyStatus() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getGeminiLiveKeyStatus) as Promise<LiveKeyStatus>
  },
  setGeminiLiveKey(key: string | null) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.setGeminiLiveKey, key) as Promise<LiveKeyStatus>
  },
  openGeminiLiveSettings() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.openGeminiLiveSettings) as Promise<boolean>
  },
  controlGeminiLive(request: LiveControl) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.controlGeminiLive, request) as Promise<LiveAck>
  },
  sendGeminiLiveAudio(id: string, pcm: ArrayBuffer) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.sendGeminiLiveAudio, id, pcm) as Promise<void>
  },
  sendGeminiLiveWorkspace(id: string, snapshot: LiveWorkspace) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.sendGeminiLiveWorkspace, id, snapshot) as Promise<void>
  },
  onGeminiLiveEvent(handler: (event: LiveEvent) => void) {
    const listener = (_event: IpcRendererEvent, event: LiveEvent) => handler(event)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onGeminiLiveEvent, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onGeminiLiveEvent, listener)
  },
  onGeminiLiveRequest(handler: (request: LiveRequest) => void) {
    const listener = (_event: IpcRendererEvent, request: LiveRequest) => handler(request)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onGeminiLiveRequest, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onGeminiLiveRequest, listener)
  },
  getSpeechRecognitionStatus() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getSpeechRecognitionStatus) as Promise<SpeechRecognitionSnapshot>
  },
  startSpeechRecognition(options?: { locale?: string; requiresOnDevice?: boolean; consumer?: 'composer' | 'voice-command' }) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.startSpeechRecognition, options) as Promise<SpeechRecognitionCommandResult>
  },
  stopSpeechRecognition() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.stopSpeechRecognition) as Promise<SpeechRecognitionCommandResult>
  },
  cancelSpeechRecognition() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.cancelSpeechRecognition) as Promise<SpeechRecognitionCommandResult>
  },
  onSpeechRecognitionEvent(handler: (event: SpeechRecognitionEvent) => void) {
    const listener = (_event: IpcRendererEvent, event: SpeechRecognitionEvent) => handler(event)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onSpeechRecognitionEvent, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onSpeechRecognitionEvent, listener)
  },
  onVoiceCapture(handler: (captureId: string) => void) {
    const listener = (_event: IpcRendererEvent, captureId: string) => handler(captureId)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onVoiceCapture, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onVoiceCapture, listener)
  },
  acknowledgeVoiceCapture(captureId: string, ready: boolean) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.acknowledgeVoiceCapture, captureId, ready) as Promise<boolean>
  },
  openVoiceWindow() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.openVoiceWindow) as Promise<void>
  },
  publishVoiceContext(context: (VoiceWindowContext & { root: string }) | null) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.publishVoiceContext, context) as Promise<void>
  },
  getVoiceContext() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getVoiceContext) as Promise<VoiceWindowContext | null>
  },
  onVoiceContext(handler: (context: VoiceWindowContext | null) => void) {
    const listener = (_event: IpcRendererEvent, context: VoiceWindowContext | null) => handler(context)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onVoiceContext, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onVoiceContext, listener)
  },
  listVoiceSkills(token: string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.listVoiceSkills, token) as Promise<string[] | null>
  },
  resizeVoiceWindow(height: number | 'live') {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.resizeVoiceWindow, height) as Promise<void>
  },
  submitVoiceCommand(request: VoiceCommandSubmitRequest | string) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.submitVoiceCommand, request) as Promise<VoiceCommandSubmitResult>
  },
  respondVoiceCommand(response: VoiceCommandResponseRequest) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.respondVoiceCommand, response) as Promise<VoiceCommandSubmitResult>
  },
  sendVoiceCommandResult(result: VoiceCommandExecutionResult) {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.sendVoiceCommandResult, result) as Promise<void>
  },
  onVoiceCommandRequest(handler: (event: VoiceCommandRequestEvent) => void) {
    const listener = (_event: IpcRendererEvent, event: VoiceCommandRequestEvent) => handler(event)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onVoiceCommandRequest, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onVoiceCommandRequest, listener)
  },
  onVoiceCommandResponse(handler: (event: VoiceCommandResponseRequest) => void) {
    const listener = (_event: IpcRendererEvent, event: VoiceCommandResponseRequest) => handler(event)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onVoiceCommandResponse, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onVoiceCommandResponse, listener)
  },
  onVoiceCommandResult(handler: (event: VoiceCommandExecutionResult) => void) {
    const listener = (_event: IpcRendererEvent, event: VoiceCommandExecutionResult) => handler(event)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onVoiceCommandResult, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onVoiceCommandResult, listener)
  },
  onTrayMenuAction(handler: (action: TrayMenuAction) => void) {
    const listener = (_event: IpcRendererEvent, raw: unknown) => {
      if (raw === 'new-thread') handler('new-thread')
      else if (raw === 'open-project') handler('open-project')
    }
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onTrayMenuAction, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onTrayMenuAction, listener)
  },
  onHomePluginTaskEvent(handler: (event: HomePluginTaskEvent) => void) {
    const listener = (_event: IpcRendererEvent, event: HomePluginTaskEvent) => handler(event)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onHomePluginTaskEvent, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onHomePluginTaskEvent, listener)
  },
  getAppVersion() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getAppVersion).then((state: AppUpdaterState) => state.currentVersion)
  },
  getAppUpdaterState() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.getAppUpdaterState) as Promise<AppUpdaterState>
  },
  checkForAppUpdates() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.checkForAppUpdates) as Promise<AppUpdaterState>
  },
  downloadAppUpdate() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.downloadAppUpdate) as Promise<AppUpdaterState>
  },
  quitAndInstallAppUpdate() {
    return ipcRenderer.invoke(DESKTOP_INVOKE_CHANNELS.quitAndInstallAppUpdate) as Promise<void>
  },
  onAppUpdaterState(handler: (state: AppUpdaterState) => void) {
    const listener = (_event: IpcRendererEvent, state: AppUpdaterState) => handler(state)
    ipcRenderer.on(DESKTOP_EVENT_CHANNELS.onAppUpdaterState, listener)
    return () => ipcRenderer.off(DESKTOP_EVENT_CHANNELS.onAppUpdaterState, listener)
  },
} satisfies DesktopAPI

// --- Claude chat IPC / Claude 聊天 IPC ---

const claudeChatAdapter: ClaudeChatAPI = {
  submit(payload: ClaudeChatSubmitPayload) {
    return ipcRenderer.invoke('claude-chat:submit', payload)
  },
  cancel(requestId?: string) {
    return ipcRenderer.invoke('claude-chat:cancel', requestId)
  },
  newThread(threadId?: string) {
    return ipcRenderer.invoke('claude-chat:new-thread', threadId)
  },
  getStatus(payload?: ClaudeAgentStatusRequest) {
    return ipcRenderer.invoke('claude-chat:get-status', payload) as Promise<ClaudeAgentStatusSnapshot>
  },
  answerPermissionRequest(payload: ClaudePermissionResponsePayload) {
    return ipcRenderer.invoke('claude-chat:answer-permission-request', payload)
  },
  rewindFiles(payload: ClaudeFileRewindPayload) {
    return ipcRenderer.invoke('claude-chat:rewind-files', payload)
  },
  providerImpact(id: string) {
    return ipcRenderer.invoke('claude-agent-settings:impact', id)
  },
  getSettings() {
    return ipcRenderer.invoke('claude-agent-settings:get')
  },
  saveSettings(settings: ClaudeAgentSettings) {
    return ipcRenderer.invoke('claude-agent-settings:save', settings)
  },
  testProvider(provider: ClaudeAgentSettings['providers'][number], requestId?: string) {
    return ipcRenderer.invoke('claude-agent-settings:test-provider', provider, requestId)
  },
  cancelProviderTest(requestId: string) {
    ipcRenderer.send('claude-agent-settings:cancel-test', requestId)
  },
  setActiveChatPick(payload: ActiveChatPickPayload) {
    return ipcRenderer.invoke('claude-agent-settings:set-active-chat-pick', payload)
  },
  listBackends() {
    return ipcRenderer.invoke('claude-chat:list-backends')
  },
  getBackendSettings() {
    return ipcRenderer.invoke('agent-backend-settings:get')
  },
  saveBackendSettings(settings: CliAgentBackendSettings, changes?: import('../src/claude-chat-types').CliAgentBackendId[]) {
    return ipcRenderer.invoke('agent-backend-settings:save', settings, changes)
  },
  manageTools(command: import('../src/cli-tools').ToolCommand) {
    return ipcRenderer.invoke('agent-tools:manage', command)
  },
  onToolsChanged(handler: (snapshot: import('../src/cli-tools').ToolsSnapshot) => void) {
    const listener = (_event: IpcRendererEvent, snapshot: import('../src/cli-tools').ToolsSnapshot) => handler(snapshot)
    ipcRenderer.on('agent-tools:changed', listener)
    return () => ipcRenderer.off('agent-tools:changed', listener)
  },
  testBackend(payload: CliAgentBackendTestPayload) {
    return ipcRenderer.invoke('agent-backend-settings:test', payload)
  },
  onEvent(handler: ClaudeChatEventHandler) {
    const listener = (_event: IpcRendererEvent, event: ClaudeChatEvent) => handler(event)
    ipcRenderer.on(CLAUDE_CHAT_EVENT_CHANNEL, listener)
    return () => ipcRenderer.off(CLAUDE_CHAT_EVENT_CHANNEL, listener)
  },
}

// 旧版仍使用同一个桥接对象查找文件和保存草稿。能力探测不调用已关闭的聊天通道。
const projectChatAdapter: ProjectChatAPI = {
  getSnapshot(projectId: string) {
    if (desktopAdapter.legacyChat) return Promise.reject(new Error('legacy-chat'))
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.getSnapshot, projectId)
  },
  createThread(input: CreateProjectThreadInput) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.createThread, input)
  },
  submitRun(input: SubmitProjectRunInput) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.submitRun, input)
  },
  forkThread(input: ForkProjectThreadInput) { return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.forkThread, input) },
  editAndSubmitRun(input: EditAndSubmitProjectRunInput) { return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.editAndSubmitRun, input) },
  archiveThread(input: ArchiveProjectThreadInput) { return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.archiveThread, input) },
  setThreadPinned(input: SetProjectThreadPinnedInput) { return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.setThreadPinned, input) },
  setThreadModel(input: SetProjectThreadModelInput) { return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.setThreadModel, input) },
  markFileDiffReviewed(input: MarkProjectFileDiffReviewedInput) { return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.markFileDiffReviewed, input) },
  rewindFileDiff(input: RewindProjectFileDiffInput) { return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.rewindFileDiff, input) },
  cancelRun(input: CancelProjectRunInput) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.cancelRun, input)
  },
  answerPrompt(input: AnswerProjectPromptInput) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.answerPrompt, input)
  },
  reportPresenceSelection(input: ReportProjectChatPresenceInput) { return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.reportPresenceSelection, input) },
  openProjectWindow(projectId: string) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.openProjectWindow, projectId)
  },
  startProjectRuntimeChat(projectId: string) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.startProjectRuntimeChat, projectId)
  },
  openWorkspaceTabProjectChat(workspaceTabId: string) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.openWorkspaceTabProjectChat, workspaceTabId)
  },
  openProjectPreview(projectId: string) { return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.openProjectPreview, projectId) },
  openProjectPathRecovery(projectId: string) { return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.openProjectPathRecovery, projectId) },
  composerDraft: input => ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.composerDraft, input),
  getWindowViewState(projectId: string) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.getWindowViewState, projectId)
  },
  saveWindowViewState(input: SaveProjectChatWindowViewStateInput) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.saveWindowViewState, input)
  },
  markExternalTasksSeen(projectId: string, seenAt: number) { return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.markExternalTasksSeen, { projectId, seenAt }) },
  listWebsiteBindings() {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.listWebsiteBindings)
  },
  revokeWebsiteBinding(bindingId: string) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.revokeWebsiteBinding, bindingId)
  },
  respondToWebsitePairing(input) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.respondToWebsitePairing, input)
  },
  initializePermissionMode(legacyMode) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.initializePermissionMode, legacyMode)
  },
  setPermissionMode(mode) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.setPermissionMode, mode)
  },
  getModelCatalog() {
    if (desktopAdapter.legacyChat) return Promise.reject(new Error('legacy-chat'))
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.getModelCatalog)
  },
  getAgentContext(projectId: string, threadId?: string) {
    if (desktopAdapter.legacyChat) return Promise.reject(new Error('legacy-chat'))
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.getAgentContext, threadId === undefined ? projectId : { projectId, threadId })
  },
  searchProjectFiles(input: SearchProjectChatFilesInput) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.searchProjectFiles, input)
  },
  pickAttachments(options?: { allowImages?: boolean }) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.pickAttachments, options)
  },
  readProjectAttachments(input: ReadProjectChatAttachmentsInput) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.readProjectAttachments, input)
  },
  getThreadStatus(input: GetProjectChatThreadStatusInput) {
    return ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.getThreadStatus, input)
  },
  onEvent(handler: (event: ProjectChatClientEvent) => void) {
    const listener = (_event: IpcRendererEvent, event: ProjectChatClientEvent) => handler(event)
    ipcRenderer.on(PROJECT_CHAT_EVENT_CHANNELS.onEvent, listener)
    return () => ipcRenderer.off(PROJECT_CHAT_EVENT_CHANNELS.onEvent, listener)
  },
}

const runtimeChatAdapter: RuntimeChatAPI = {
  getSnapshot: () => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.getSnapshot),
  createThread: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.createThread, input),
  submitRun: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.submitRun, input),
  forkThread: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.forkThread, input),
  editAndSubmitRun: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.editAndSubmitRun, input),
  archiveThread: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.archiveThread, input),
  setThreadPinned: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.setThreadPinned, input),
  setThreadModel: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.setThreadModel, input),
  markFileDiffReviewed: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.markFileDiffReviewed, input),
  rewindFileDiff: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.rewindFileDiff, input),
  cancelRun: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.cancelRun, input),
  answerPrompt: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.answerPrompt, input),
  getModelCatalog: () => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.getModelCatalog),
  getAgentContext: () => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.getAgentContext),
  searchFiles: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.searchFiles, input),
  pickAttachments: (options) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.pickAttachments, options),
  readAttachments: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.readAttachments, input),
  getThreadStatus: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.getThreadStatus, input),
  getWindowContext: () => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.getWindowContext),
  composerDraft: input => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.composerDraft, input),
  getWindowViewState: () => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.getWindowViewState),
  saveWindowViewState: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.saveWindowViewState, input),
  reportPresenceSelection: (input) => ipcRenderer.invoke(RUNTIME_CHAT_INVOKE_CHANNELS.reportPresenceSelection, input),
  onEvent(handler: (event: RuntimeChatEvent) => void) {
    const listener = (_event: IpcRendererEvent, event: RuntimeChatEvent) => handler(event)
    ipcRenderer.on('runtime-chat:event', listener)
    return () => ipcRenderer.off('runtime-chat:event', listener)
  },
}

/** Only Main-controlled BrowserWindow additionalArguments select this profile. */
export function isProjectChatWindowProfile(argv: readonly string[] = process.argv): boolean {
  return argv.includes('--agentos-window-kind=project-chat')
}

export function isRuntimeDevelopmentWindowProfile(argv: readonly string[] = process.argv): boolean {
  return argv.includes('--agentos-window-kind=runtime-development')
}

// 通知只携带失效信号；各窗口通过自己的受限接口重新读取模型目录。
ipcRenderer.on(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT, () => {
  window.dispatchEvent(new Event(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT))
})

// 子窗只能请求主窗显示后端设置，不能读取设置或凭据。
if (isRuntimeDevelopmentWindowProfile() || isProjectChatWindowProfile()) {
  globalThis.window?.addEventListener('agentos:open-backend-settings', event => {
    const id = (event as CustomEvent).detail
    if (typeof id === 'string') ipcRenderer.send('agentos:open-backend-settings', id)
  })
} else {
  ipcRenderer.on('agentos:open-backend-settings', (_event, id: string, token: string) => {
    settingsReturnToken = token
    window.location.hash = 'settings/general/' + encodeURIComponent(id)
  })
  globalThis.window?.addEventListener('hashchange', () => {
    if (!/^#\/?settings(?:\/|$)/.test(window.location.hash)) settingsReturnToken = undefined
  })
}

if (isRuntimeDevelopmentWindowProfile()) {
  // Runtime 开发窗口只能访问 capability-scoped Runtime Chat；不暴露 desktop、Project 或 Node/path API。
  contextBridge.exposeInMainWorld('runtimeChat', runtimeChatAdapter)
} else if (isProjectChatWindowProfile()) {
  projectChatAdapter.appFollowup = input => ipcRenderer.invoke(PROJECT_CHAT_INVOKE_CHANNELS.appFollowup, input)
  contextBridge.exposeInMainWorld('projectChat', projectChatAdapter)
} else if (process.argv.includes('--agentos-window-kind=voice')) {
  // A command window has no direct access to conversation history, Bot memory or CLI sessions.
  const {
    platform, windowEffects, getVoiceContext, onVoiceContext, resizeVoiceWindow, listVoiceSkills,
    getSpeechRecognitionStatus, onSpeechRecognitionEvent, onVoiceCommandResult, stopSpeechRecognition,
    startSpeechRecognition, cancelSpeechRecognition, submitVoiceCommand, respondVoiceCommand,
    getGeminiLiveKeyStatus, controlGeminiLive, sendGeminiLiveAudio, onGeminiLiveEvent, openGeminiLiveSettings,
  } = desktopAdapter
  contextBridge.exposeInMainWorld('desktop', {
    platform, windowEffects, getVoiceContext, onVoiceContext, resizeVoiceWindow, listVoiceSkills,
    getSpeechRecognitionStatus, onSpeechRecognitionEvent, onVoiceCommandResult, stopSpeechRecognition,
    startSpeechRecognition, cancelSpeechRecognition, submitVoiceCommand, respondVoiceCommand,
    getGeminiLiveKeyStatus, controlGeminiLive, sendGeminiLiveAudio, onGeminiLiveEvent, openGeminiLiveSettings,
  })
} else {
  contextBridge.exposeInMainWorld('workspaceMedia', {
    open: (project, source, folder) => ipcRenderer.invoke('side:media-open', project, source, folder),
    release: url => ipcRenderer.send('side:media-release', url),
    act: (project, target, action) => ipcRenderer.invoke('side:file-action', project, target, action),
  } satisfies NonNullable<Window['workspaceMedia']>)
  contextBridge.exposeInMainWorld('sideTerminal', {
    send: request => ipcRenderer.invoke('side:terminal', request),
    listen(callback) {
      const listener = (_event: IpcRendererEvent, event: import('../src/side-tools').TerminalEvent) => callback(event)
      ipcRenderer.on('side:output', listener)
      return () => { ipcRenderer.removeListener('side:output', listener) }
    },
  } satisfies NonNullable<Window['sideTerminal']>)
  contextBridge.exposeInMainWorld('desktop', desktopAdapter)
  contextBridge.exposeInMainWorld('claudeChat', claudeChatAdapter)
  contextBridge.exposeInMainWorld('projectChat', projectChatAdapter)
  contextBridge.exposeInMainWorld('botProfiles', {
    invoke: command => ipcRenderer.invoke(BOT_CHANNEL, command),
    draft: (...args) => ipcRenderer.invoke('bots:draft', ...args),
    stopDraft: id => void ipcRenderer.invoke('bots:stop-draft', id),
    onDraft: callback => {
      const listen = (_: Electron.IpcRendererEvent, draft: import('../src/bot-draft').BotSuggestion) => callback(draft)
      ipcRenderer.on('bots:open-draft', listen)
      return () => { ipcRenderer.removeListener('bots:open-draft', listen) }
    },
  } satisfies BotBridge)
  contextBridge.exposeInMainWorld('agentMemory', {
    invoke: (action, input = {}) => ipcRenderer.invoke('memory:action', action, input),
  } satisfies import('../src/memory-contract').MemoryBridge)
  contextBridge.exposeInMainWorld('weixin', {
    invoke: (action: import('../src/weixin').WxAction) => ipcRenderer.invoke('weixin:action', action),
    subscribe(callback: (state: import('../src/weixin').WxState) => void) {
      const listener = (_event: IpcRendererEvent, state: import('../src/weixin').WxState) => callback(state)
      ipcRenderer.on('weixin:state', listener)
      return () => { ipcRenderer.removeListener('weixin:state', listener) }
    },
  } satisfies NonNullable<Window['weixin']>)
}
