import { isInternalHome, type BotDraft, type BotMemory, type BotProfile, type BotStoreCommand } from '../../bot-profiles'
import type { ChatModelPick } from '../../claude-chat-types'
import { modelRowForPick, resolveBackendId, type ModelPickMenuRow } from '../../model-pick'
import type { ThreadMetadata, WorkspaceProject } from '../types'

export type MemoryDraft = Pick<BotMemory, 'text' | 'projectId' | 'sourceThreadId'> & {
  id?: string
  pausedProjectId?: string
  approvedPath?: string
}

export function editMemory({ id, text, sourceThreadId, projectId, scopeUnavailable }: BotMemory): MemoryDraft {
  return { id, text, sourceThreadId, projectId, pausedProjectId: scopeUnavailable ? projectId : undefined }
}

export function needsScopeApproval(draft: MemoryDraft) {
  return !!draft.id && !!draft.projectId && draft.pausedProjectId === draft.projectId
}

export function draftOf(bot?: BotProfile, copy = false): BotDraft {
  return {
    name: copy ? '' : bot?.name ?? '',
    role: bot?.role ?? '',
    instructions: bot?.instructions ?? '',
    modelPick: bot?.modelPick,
  }
}

export function nameError(value: string, profiles: BotProfile[], current?: string) {
  const name = value.trim()
  if (!name || name.length > 40 || /[@\u0000-\u001f\u007f]/.test(name)) return 'invalid'
  const normalized = name.normalize('NFKC').toLowerCase()
  if (profiles.some(bot => bot.id !== current && bot.name.normalize('NFKC').toLowerCase() === normalized)) return 'duplicate'
}

// 主进程的可读错误使用“中文 / English”，只展示当前语言。
export function botError(message: string, tr: (zh: string, en: string) => string) {
  const parts = message.split(' / ')
  return parts.length === 2 && /[一-鿿]/.test(parts[0]) ? tr(parts[0], parts[1]) : message
}

export function modelOptions(rows: ModelPickMenuRow[], pick?: ChatModelPick) {
  const tools = [...new Set(rows.map(row => resolveBackendId(row.backendId)))]
  const tool = pick ? resolveBackendId(pick.backendId) : tools[0]
  const choices = rows.filter(row => resolveBackendId(row.backendId) === tool)
  return { tools, tool, choices, selected: modelRowForPick(choices, pick) }
}

// 聊天建议默认限于来源项目，只有主动选择后才扩大范围。
export function reviewDraft(suggestion: MemoryDraft | undefined, threads: ThreadMetadata[]): MemoryDraft | undefined {
  if (!suggestion) return
  const linked = threads.find(t => t.id === suggestion.sourceThreadId)
  const projectId = suggestion.projectId ?? linked?.projectId
  return { text: suggestion.text, sourceThreadId: suggestion.sourceThreadId, projectId: isInternalHome(projectId) ? undefined : projectId }
}

// 带原始项目的建议不得借“项目切换”写进其他项目，失效时显式提示。
export function memoryProjects(projects: WorkspaceProject[], sourceProjectId?: string) {
  return projects.filter(project => !isInternalHome(project.id) && !project.pathMissing &&
    (!sourceProjectId || project.id === sourceProjectId))
}

export function memoryCommand(bot: BotProfile, draft: MemoryDraft, projects: WorkspaceProject[]): BotStoreCommand | undefined {
  const text = draft.text.trim()
  const project = projects.find(p => p.id === draft.projectId)
  if (!text || text.length > 2000 || (draft.projectId && (!project || project.pathMissing || isInternalHome(project.id)))) return
  // 确认只适用于用户刚看到的目录。路径和暂停标志留在界面层。
  const needsApproval = needsScopeApproval(draft)
  if (needsApproval && (!project?.path || project.path !== draft.approvedPath)) return
  return {
    kind: 'remember', id: bot.id, revision: bot.revision, text,
    ...(draft.id ? { memoryId: draft.id } : {}),
    ...(needsApproval ? { allowScopeChange: true as const } : {}),
    ...(draft.projectId ? { projectId: draft.projectId } : {}),
    ...(draft.sourceThreadId ? { sourceThreadId: draft.sourceThreadId } : {}),
  }
}
