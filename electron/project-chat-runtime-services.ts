import { matchesPersonalHome } from './personal-chat'
import { isPersonalHome, BOT_HOME_PREFIX, GROUP_HOME_PREFIX, isBotHome, isInternalHome, isBotId } from '../src/bot-profiles'
import { agentHome } from './agent-home-paths'
import { lstatSync } from 'node:fs'
import { projectAppCatalog } from '../src/project-app/catalog'
import { publicModels } from '../src/shared-models'
import { folderLabel } from '../src/project-folder-files'
import path from 'node:path'
import { providerHasCredential } from '../src/model-pick'
import type { AgentBackendCapabilities, AgentBackendId, ChatModelPick, ClaudeAgentSettingsSnapshot, ClaudeAgentStatusRequest, ClaudeAgentStatusSnapshot, ClaudeChatSubmitPayload, ClaudePermissionResponsePayload, ClaudeFileRewindPayload, ClaudeFileRewindResult, CliAgentBackendSettings } from '../src/claude-chat-types'
import { normalizeProjectChatRelativePath, projectChatBasename, type GetProjectChatThreadStatusInput, type ProjectChatAgentContext, type ProjectChatAttachmentSelection, type ProjectChatFileSearchItem, type ProjectChatModelCatalog, type ProjectChatThreadStatus, type ReadProjectChatAttachmentsInput, type SearchProjectChatFilesInput } from '../src/project-chat-contract'
import type { ChatWorkspaceState } from '../src/components/types'
import type { ReadRuntimeChatAttachmentsInput, ResolvedRuntimeChatScope, RuntimeDevelopmentWorkspace, RuntimeScopeId, SearchRuntimeChatFilesInput } from '../src/runtime-development-contract'

export type ProjectChatRunnerLike = {
  submit(payload: ClaudeChatSubmitPayload): { requestId: string } | Promise<{ requestId: string }>
  cancel(requestId?: string): Promise<void>
  answerPermissionRequest(payload: ClaudePermissionResponsePayload): Promise<void>
  newThread(threadId?: string): Promise<void>
  getStatus(payload?: ClaudeAgentStatusRequest): Promise<ClaudeAgentStatusSnapshot>
  rewindFiles(payload: ClaudeFileRewindPayload): Promise<ClaudeFileRewindResult>
}

/** Stateless adapter: Project Chat keeps neither SDK events nor request ownership here. */
export function createProjectChatBrokerRunnerAdapter(runner: ProjectChatRunnerLike) {
  return {
    submit: (payload: ClaudeChatSubmitPayload) => runner.submit(payload),
    cancel: (requestId?: string) => runner.cancel(requestId),
    answerPermissionRequest: (payload: ClaudePermissionResponsePayload) => runner.answerPermissionRequest(payload),
    resetThread: (threadId: string) => runner.newThread(threadId),
    rewindFiles: (payload: ClaudeFileRewindPayload) => runner.rewindFiles(payload),
  }
}

type WorkspaceReader = { read(): ChatWorkspaceState | null }
type RawAttachmentSelection = { attachments: unknown[]; skipped: unknown[] }

export type ProjectChatScopedReadOptions = {
  workspace: WorkspaceReader
  settings: { getSnapshot(): ClaudeAgentSettingsSnapshot }
  backendSettings?: { load(): CliAgentBackendSettings }
  readProjectDefault?: (rootPath: string) => ChatModelPick | undefined
  getBackendCapabilities?: () => Partial<Record<AgentBackendId, AgentBackendCapabilities>>
  runner: Pick<ProjectChatRunnerLike, 'getStatus'>
  discoverAgentContext(rootPath: string, options?:{botId?:string; skipMemory?:boolean}): Promise<unknown>
  searchProjectFiles(rootPath: string, query: string): Promise<unknown>
  pickAttachments(allowImages: boolean): Promise<unknown>
  readAttachments(filePaths: string[], allowImages: boolean): Promise<unknown>
  realpath(input: string): Promise<string>
}

type ProjectFileServices = Pick<ProjectChatScopedReadOptions, 'workspace' | 'searchProjectFiles' | 'realpath'>

// 内部目录没有普通项目的文件夹授权。搜索、上下文和附件都要重新确认归属。
function matchesInternalFolder(projectId:string, directory:string) {
  if (isPersonalHome(projectId)) return matchesPersonalHome({ id: projectId, path: directory })
  const bot = isBotHome(projectId)
  const id = projectId.slice((bot ? BOT_HOME_PREFIX : GROUP_HOME_PREFIX).length)
  if (!isBotId(id)) return false
  const root = agentHome()
  const store = path.join(root,bot ? 'bots':'groups')
  const folder = path.join(store,id)
  return directory===path.join(folder,'workspace') &&
    [root,store,folder,directory].every(dir=>lstatSync(dir,{throwIfNoEntry:false})?.isDirectory())
}

// Broker and legacy lookups must derive folder access from the
// current workspace and recheck the binding after asynchronous reads.
function createProjectFileAccess(options: ProjectFileServices) {
  const projectPath = (projectId: string, allowSecondary = false) => {
    const state = options.workspace.read()
    const project = state?.projects.find((item) => item.id === projectId)
    if (project && isInternalHome(projectId) && (project.space || !matchesInternalFolder(projectId,project.path))) return null
    return state && project && (!project.pathMissing || (allowSecondary && project.space)) && project.path.trim() ? { state, project, path: project.path } : null
  }
  const fileScope = (projectId: string) => {
    const resolved = projectPath(projectId, true)
    if (!resolved) throw new Error('project-unavailable')
    const { project } = resolved
    const folders = project.space?.folders
    const revision = JSON.stringify([project.path, folders])
    const check = () => {
      const now = projectPath(projectId, true)?.project
      if (!now || JSON.stringify([now.path, now.space?.folders]) !== revision) throw new Error('project-folders-changed')
    }
    return { project, folders, check }
  }
  const boundRoot = async (root: string) => {
    // Configured folder paths are canonical at association time. A symlink
    // replacing an unplugged/revoked location cannot grant a different tree.
    const canonical = await options.realpath(root)
    if (path.relative(root, canonical)) throw new Error('project-folder-unavailable')
    return canonical
  }
  async function searchProjectFiles(input: SearchProjectChatFilesInput, onPartial?: () => void): Promise<ProjectChatFileSearchItem[]> {
    if (isPersonalHome(input.projectId)) return []
    const { project, folders, check } = fileScope(input.projectId)
    if (!folders) {
      const files = projectFiles(await options.searchProjectFiles(project.path, input.query), onPartial)
      check()
      return files
    }
    // Bound concurrency and interleave per-folder rankings so a busy primary
    // directory doesn't hide every match in another attached repository.
    const lists: ProjectChatFileSearchItem[][] = []
    const query = input.query.replaceAll('\\', '/')
    const filter = folders.find(folder => query.startsWith(folderLabel(folder, folders) + '/'))
    const selected = filter ? [filter] : folders
    const term = filter ? query.slice(folderLabel(filter, folders).length + 1) : query
    for (let offset = 0; offset < selected.length; offset += 4) {
      check()
      const batch = await Promise.allSettled(selected.slice(offset, offset + 4).map(async folder => {
        const root = await boundRoot(folder.path)
        const files = projectFiles(await options.searchProjectFiles(root, term), onPartial)
        await boundRoot(root)
        const label = folders.length > 1 ? folderLabel(folder, folders) : undefined
        return files.map(file => ({ ...file, folderId: folder.id, ...(label ? { folderLabel: label } : {}) }))
      }))
      for (const result of batch) {
        if (result.status === 'fulfilled') lists.push(result.value)
        else onPartial?.()
      }
    }
    check()
    if (!lists.length) throw new Error('project-folders-unavailable')
    const files: ProjectChatFileSearchItem[] = []
    const limit = Math.max(24, folders.length)
    for (let i = 0; files.length < limit && lists.some(list => i < list.length); i++) {
      for (const list of lists) if (list[i] && files.length < limit) files.push(list[i])
    }
    return files
  }
  return { projectPath, fileScope, boundRoot, searchProjectFiles }
}

export function createScopedProjectFileSearch(options: ProjectFileServices) {
  return createProjectFileAccess(options).searchProjectFiles
}

export function createProjectChatScopedReadCollaborator(options: ProjectChatScopedReadOptions) {
  const { projectPath, fileScope, boundRoot, searchProjectFiles } = createProjectFileAccess(options)
  // Command discovery and native status must follow the same pinned cwd as
  // submission. A missing or detached thread must never fall back to another repo.
  const conversation = (projectId: string, threadId?: string) => {
    const resolved = projectPath(projectId, threadId !== undefined)
    if (!resolved) throw new Error('project-unavailable')
    const thread = threadId === undefined ? undefined
      : resolved.state.threads.find(item => item.id === threadId && item.projectId === projectId)
    if (threadId !== undefined && (!thread || thread.archivedAt !== undefined)) throw new Error('thread-unavailable')
    const folders = resolved.project.space?.folders
    const cwd = (folders && thread?.chatState.cwd) || resolved.path
    if (folders && (folders[0]?.path !== resolved.path || !folders.some(folder => folder.path === cwd))) {
      throw new Error('project-folder-unavailable')
    }
    const botId = thread?.bot?.active?.id
    const discussion = thread?.chatState.items.some(item=>item.type==='message' && !!item.group)
    return { thread, cwd, folders, botId, discussion, key: JSON.stringify([resolved.path, folders, cwd, botId, discussion]) }
  }
  const conversationScope = async (projectId: string, threadId?: string) => {
    const initial = conversation(projectId, threadId)
    const check = async () => {
      if (initial.folders) await boundRoot(initial.cwd)
      if (conversation(projectId, threadId).key !== initial.key) throw new Error('project-folders-changed')
    }
    if (initial.folders) await check()
    return { ...initial, check }
  }
  return {
    async getModelCatalog(projectId?: string): Promise<ProjectChatModelCatalog> {
      const root = projectId && !isInternalHome(projectId) && options.readProjectDefault ? projectPath(projectId)?.path : undefined
      const projectDefaultModelPick = root ? options.readProjectDefault?.(root) : undefined
      const { settings } = options.settings.getSnapshot()
      const cliBackends = options.backendSettings?.load()
      const backendCapabilities = options.getBackendCapabilities?.()
      return {
        ...(projectDefaultModelPick ? { projectDefaultModelPick } : {}),
        activeProviderId: settings.activeProviderId,
        activeAnthropicModel: settings.activeAnthropicModel,
        providers: settings.providers.filter(providerHasCredential).map((provider) => ({ id: provider.id, name: provider.name, model: provider.model, modelSupportsImages: provider.modelSupportsImages, defaultHaikuModel: provider.defaultHaikuModel, defaultHaikuSupportsImages: provider.defaultHaikuSupportsImages, defaultOpusModel: provider.defaultOpusModel, defaultOpusSupportsImages: provider.defaultOpusSupportsImages, defaultSonnetModel: provider.defaultSonnetModel, defaultSonnetSupportsImages: provider.defaultSonnetSupportsImages, ...(provider.sharedModels !== undefined ? { sharedModels: publicModels(provider.sharedModels) } : {}) })),
        ...(cliBackends ? { cliBackends } : {}),
        ...(backendCapabilities ? { backendCapabilities } : {}),
      }
    },
    async getAgentContext(projectId: string, threadId?: string, mainWindow=false): Promise<ProjectChatAgentContext> {
      const scope = await conversationScope(projectId, threadId)
      const context = await options.discoverAgentContext(scope.cwd, {
        botId: mainWindow && !scope.discussion ? scope.botId : undefined, skipMemory:isPersonalHome(projectId) || !!scope.botId || !!scope.discussion,
      })
      await scope.check()
      return projectContext(context)
    },
    searchProjectFiles,
    async pickAttachments(input?: { allowImages?: boolean }): Promise<unknown> {
      return options.pickAttachments(input?.allowImages === true)
    },
    async readProjectAttachments(input: ReadProjectChatAttachmentsInput): Promise<ProjectChatAttachmentSelection | RawAttachmentSelection> {
      if (!Array.isArray(input.relativePaths) || input.relativePaths.length < 1 || input.relativePaths.length > 8) throw new Error('attachment-path-invalid')
      const relativePaths = input.relativePaths.map(normalizeProjectChatRelativePath)
      if (relativePaths.some((item) => item === null)) throw new Error('attachment-path-invalid')
      const { project, folders, check } = fileScope(input.projectId)
      const selected = input.folderId === undefined ? folders?.[0] : folders?.find(folder => folder.id === input.folderId)
      if (!selected && input.folderId !== undefined) throw new Error('project-folder-unavailable')
      const root = selected ? await boundRoot(selected.path) : await options.realpath(project.path)
      const accepted: string[] = []; const skipped: Array<{ name: string; reason: string }> = []
      for (const relativePath of relativePaths as string[]) {
        const name = projectChatBasename(relativePath) ?? 'Attachment'
        try {
          const candidate = await options.realpath(path.join(root, ...relativePath.split('/')))
          const relative = path.relative(root, candidate)
          if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) { skipped.push({ name, reason: 'Attachment is unavailable.' }); continue }
          accepted.push(candidate)
        } catch { skipped.push({ name, reason: 'Attachment is unavailable.' }) }
      }
      check()
      if (!accepted.length) return { attachments: [], skipped }
      const raw = await options.readAttachments(accepted, input.allowImages === true)
      if (selected) await boundRoot(root)
      check()
      if (!isSelection(raw)) throw new Error('attachment-reader-invalid')
      return { attachments: raw.attachments, skipped: [...skipped, ...raw.skipped.map((item) => ({ name: safeName(item), reason: 'Attachment is unavailable.' }))] }
    },
    async getThreadStatus(input: GetProjectChatThreadStatusInput): Promise<ProjectChatThreadStatus> {
      const { thread, cwd, folders, check } = await conversationScope(input.projectId, input.threadId)
      if (!thread) throw new Error('thread-unavailable')
      const payload: ClaudeAgentStatusRequest = { threadId: thread.id, cwd, refresh: false, ...(thread.chatState.sessionId ? { sessionId: thread.chatState.sessionId } : {}), ...(thread.chatState.modelPick ? { modelPick: thread.chatState.modelPick as ChatModelPick } : {}) }
      const status = await options.runner.getStatus(payload)
      await check()
      if (status.threadId !== input.threadId || (folders && status.cwd && status.cwd !== cwd)) throw new Error('thread-status-mismatch')
      return { threadId: status.threadId, active: status.active, requestId: status.requestId, reportedModel: status.reportedModel, permissionMode: status.permissionMode, tools: status.tools ?? [], skills: status.skills ?? [], slashCommands: status.slashCommands ?? [], agents: status.agents ?? [], contextUsage: status.contextUsage, lastError: status.lastError, updatedAt: status.updatedAt }
    },
  }
}

export type RuntimeChatScopedReadOptions = Omit<ProjectChatScopedReadOptions, 'workspace'> & {
  runtimeWorkspace: { read(): RuntimeDevelopmentWorkspace }
  resolveScope(runtimeScopeId: RuntimeScopeId): ResolvedRuntimeChatScope | null
}

/** Runtime scoped read 每次由 Main fresh-resolve；Project 读上下文根，Workspace 读 Runtime root。 */
export function createRuntimeChatScopedReadCollaborator(options: RuntimeChatScopedReadOptions) {
  const resolved = (runtimeScopeId: RuntimeScopeId) => {
    const scope = options.resolveScope(runtimeScopeId)
    if (!scope || scope.runtimeScopeId !== runtimeScopeId || scope.available === false) throw new Error('runtime-scope-unavailable')
    return scope
  }
  const contextRoot = (scope: ResolvedRuntimeChatScope) => scope.runtimeOwner.kind === 'project' ? scope.cwd : scope.runtimeRoot
  return {
    async getModelCatalog(runtimeScopeId?: RuntimeScopeId): Promise<ProjectChatModelCatalog> {
      const scope = runtimeScopeId && options.readProjectDefault ? options.resolveScope(runtimeScopeId) : null
      const projectDefaultModelPick = scope?.runtimeOwner.kind === 'project' && scope.runtimeScopeId === runtimeScopeId
        ? options.readProjectDefault?.(scope.projectModelRoot ?? scope.cwd) : undefined
      const { settings } = options.settings.getSnapshot()
      const cliBackends = options.backendSettings?.load()
      const backendCapabilities = options.getBackendCapabilities?.()
      return {
        ...(projectDefaultModelPick ? { projectDefaultModelPick } : {}),
        activeProviderId: settings.activeProviderId,
        activeAnthropicModel: settings.activeAnthropicModel,
        providers: settings.providers.filter(providerHasCredential).map((provider) => ({ id: provider.id, name: provider.name, model: provider.model, modelSupportsImages: provider.modelSupportsImages, defaultHaikuModel: provider.defaultHaikuModel, defaultHaikuSupportsImages: provider.defaultHaikuSupportsImages, defaultOpusModel: provider.defaultOpusModel, defaultOpusSupportsImages: provider.defaultOpusSupportsImages, defaultSonnetModel: provider.defaultSonnetModel, defaultSonnetSupportsImages: provider.defaultSonnetSupportsImages, ...(provider.sharedModels !== undefined ? { sharedModels: publicModels(provider.sharedModels) } : {}) })),
        ...(cliBackends ? { cliBackends } : {}),
        ...(backendCapabilities ? { backendCapabilities } : {}),
      }
    },
    async getAgentContext(runtimeScopeId: RuntimeScopeId): Promise<ProjectChatAgentContext> {
      const scope = resolved(runtimeScopeId)
      if (scope.projectAppId) return projectContext(projectAppCatalog(scope.cwd))
      return projectContext(await options.discoverAgentContext(contextRoot(scope)))
    },
    async searchFiles(runtimeScopeId: RuntimeScopeId, input: SearchRuntimeChatFilesInput): Promise<ProjectChatFileSearchItem[]> {
      return projectFiles(await options.searchProjectFiles(contextRoot(resolved(runtimeScopeId)), input.query))
    },
    async pickAttachments(input?: { allowImages?: boolean }): Promise<unknown> { return options.pickAttachments(input?.allowImages === true) },
    async readAttachments(runtimeScopeId: RuntimeScopeId, input: ReadRuntimeChatAttachmentsInput): Promise<ProjectChatAttachmentSelection | RawAttachmentSelection> {
      if (!Array.isArray(input.relativePaths) || input.relativePaths.length < 1 || input.relativePaths.length > 8) throw new Error('attachment-path-invalid')
      const relativePaths = input.relativePaths.map(normalizeProjectChatRelativePath)
      if (relativePaths.some((item) => item === null)) throw new Error('attachment-path-invalid')
      const root = await options.realpath(contextRoot(resolved(runtimeScopeId)))
      const accepted: string[] = []; const skipped: Array<{ name: string; reason: string }> = []
      for (const relativePath of relativePaths as string[]) {
        const name = projectChatBasename(relativePath) ?? 'Attachment'
        try {
          const candidate = await options.realpath(path.join(root, ...relativePath.split('/')))
          const relative = path.relative(root, candidate)
          if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) { skipped.push({ name, reason: 'Attachment is unavailable.' }); continue }
          accepted.push(candidate)
        } catch { skipped.push({ name, reason: 'Attachment is unavailable.' }) }
      }
      if (!accepted.length) return { attachments: [], skipped }
      const raw = await options.readAttachments(accepted, input.allowImages === true)
      if (!isSelection(raw)) throw new Error('attachment-reader-invalid')
      return { attachments: raw.attachments, skipped: [...skipped, ...raw.skipped.map((item) => ({ name: safeName(item), reason: 'Attachment is unavailable.' }))] }
    },
    async getThreadStatus(runtimeScopeId: RuntimeScopeId, input: { threadId: string }): Promise<ProjectChatThreadStatus> {
      const scope = resolved(runtimeScopeId)
      const thread = options.runtimeWorkspace.read().runtimeDevelopmentThreads.find((item) => item.id === input.threadId &&
        item.runtimeScopeId === runtimeScopeId && item.projectAppId === scope.projectAppId && item.archivedAt === undefined)
      if (!thread) throw new Error('thread-unavailable')
      const payload: ClaudeAgentStatusRequest = { threadId: thread.id, cwd: scope.cwd, refresh: false, ...(thread.chatState.sessionId ? { sessionId: thread.chatState.sessionId } : {}), ...(thread.chatState.modelPick ? { modelPick: thread.chatState.modelPick as ChatModelPick } : {}) }
      const status = await options.runner.getStatus(payload)
      if (status.threadId !== input.threadId) throw new Error('thread-status-mismatch')
      return { threadId: status.threadId, active: status.active, requestId: status.requestId, reportedModel: status.reportedModel, permissionMode: status.permissionMode, tools: status.tools ?? [], skills: status.skills ?? [], slashCommands: status.slashCommands ?? [], agents: status.agents ?? [], contextUsage: status.contextUsage, lastError: status.lastError, updatedAt: status.updatedAt }
    },
  }
}

// A discovered command may be bundled with the host or inherited from an
// ancestor. Its catalog identifier is for display/deduplication only. Do not
// expose an absolute path, forward "..", or loosen file-reference validation.
function contextDisplayPath(item: Record<string, unknown>): string | null {
  const local = normalizeProjectChatRelativePath(item.relativePath)
  if (local) return local
  if (typeof item.relativePath !== 'string' || typeof item.path !== 'string' || !path.isAbsolute(item.path)) return null
  const display = item.relativePath.replaceAll('\\', '/')
  const marker = display.lastIndexOf(item.source === 'agents' ? '/.agents/' : '/.claude/')
  if (marker < 0) return null
  const tail = normalizeProjectChatRelativePath(display.slice(marker + 1))
  if (!tail || !/^\.(agents|claude)\/(skills|commands|agents)\//.test(tail) || !item.path.replaceAll('\\', '/').endsWith('/' + tail)) return null
  if (item.scope === 'user' && item.source === 'agents' && item.relativePath === item.path) return 'bundled/' + tail
  const prefix = display.slice(0, marker + 1)
  if (item.scope === 'project' && /^(\.\.\/)+$/.test(prefix)) return 'ancestor-' + (prefix.length / 3) + '/' + tail
  return null
}

function projectContext(raw: unknown): ProjectChatAgentContext {
  if (!record(raw) || !Array.isArray(raw.skills) || !Array.isArray(raw.agents)) throw new Error('context-invalid')
  return { skills: raw.skills.map((item) => {
    if (!record(item) || (item.kind !== 'skill' && item.kind !== 'command') || !strings(item, ['name', 'command', 'title', 'description', 'argumentHint', 'relativePath']) || (item.scope !== 'user' && item.scope !== 'project') || !source(item.source) || typeof item.native !== 'boolean') throw new Error('context-invalid')
    const relativePath = contextDisplayPath(item); if (!relativePath) throw new Error('context-invalid')
    return { kind: item.kind, name: item.name, command: item.command, title: item.title, description: item.description, argumentHint: item.argumentHint, relativePath, scope: item.scope, source: item.source, native: item.native }
  }), agents: raw.agents.map((item) => {
    if (!record(item) || item.kind !== 'agent' || !strings(item, ['name', 'description', 'relativePath']) || (item.scope !== 'user' && item.scope !== 'project') || !source(item.source) || typeof item.native !== 'boolean' || !Array.isArray(item.tools) || !item.tools.every((tool) => typeof tool === 'string')) throw new Error('context-invalid')
    const relativePath = contextDisplayPath(item); if (!relativePath) throw new Error('context-invalid')
    return { kind: 'agent' as const, name: item.name, description: item.description, relativePath, scope: item.scope, source: item.source, native: item.native, ...(typeof item.model === 'string' ? { model: item.model } : {}), tools: item.tools }
  }) }
}

function projectFiles(raw: unknown, onPartial?: () => void): ProjectChatFileSearchItem[] {
  if (!record(raw) || raw.ok !== true || !Array.isArray(raw.items)) throw new Error('search-invalid')
  if (raw.partial === true) onPartial?.()
  return raw.items.map((item) => { if (!record(item) || !strings(item, ['label', 'relativePath']) || (item.type !== 'file' && item.type !== 'directory')) throw new Error('search-invalid'); const relativePath = normalizeProjectChatRelativePath(item.relativePath); if (!relativePath) throw new Error('search-invalid'); return { label: item.label, relativePath, type: item.type } })
}
function record(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function strings(value: Record<string, unknown>, keys: string[]): value is Record<string, string> { return keys.every((key) => typeof value[key] === 'string') }
function source(value: unknown): value is 'claude' | 'agents' | 'agentos' { return value === 'claude' || value === 'agents' || value === 'agentos' }
function isSelection(value: unknown): value is RawAttachmentSelection { return record(value) && Array.isArray(value.attachments) && Array.isArray(value.skipped) }
function safeName(value: unknown): string { return record(value) && typeof value.name === 'string' ? projectChatBasename(value.name) ?? 'Attachment' : 'Attachment' }
