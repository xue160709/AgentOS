import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { isInternalHome } from '../src/bot-profiles'
import { usesBotHomePath } from '../src/project-path'
import { isBotThread, normalizeChatWorkspaceState, publicBotThread } from '../src/chat-workspace-persistence'
import type { ChatWorkspaceState, WorkspaceThread } from '../src/components/types'
import { familyLink } from '../src/thread-family'

// 整库入口供主窗口首次迁移及镜像同步。只有 broker 可以在已有工作区创建、删除或变更这些事实。
// 比较规范化后的公开字段，不依赖对象键顺序或本地 UI 的运行时字段。
function discussionRecords(state: ChatWorkspaceState) {
  const records = new Map<string, object>()
  const ids = new Set<string>()
  for (const t of state.threads) {
    if (ids.has(t.id)) throw new Error('Invalid workspace mirror')
    ids.add(t.id)
    const link = familyLink(t.creationSource)
    const messages = t.chatState.items.flatMap((m) =>
      m.type === 'message' && m.group
        ? [{ id: m.id, role: m.role, status: m.status, content: m.content, group: m.group }]
        : [],
    )
    if (link.parentThreadId || link.originThreadId || messages.length) {
      records.set(t.id, { project: t.projectId, link, messages })
    }
  }
  return records
}

/** Main may send these fields to the main window, but never a Bot's CLI resume capability. */
export function publicBotWorkspace(state: ChatWorkspaceState): ChatWorkspaceState
export function publicBotWorkspace(state: null): null
export function publicBotWorkspace(state: ChatWorkspaceState | null): ChatWorkspaceState | null
export function publicBotWorkspace(state: ChatWorkspaceState | null) {
  return state && { ...state, threads: state.threads.map(publicBotThread) }
}

function botMessages(thread: WorkspaceThread) {
  return thread.chatState.items.flatMap(item => item.type === 'message' && item.bot
    ? [{ id: item.id, role: item.role, status: item.status, content: item.content, bot: item.bot }] : [])
}

/** The renderer may change selection, never create, relocate, edit or remove a
 * Bot chat via a whole-workspace write. A broker projection omits private fields
 * (and can redact attachments), so retain the complete committed row in Main. */
function protectBotRecords(next: ChatWorkspaceState, current: ChatWorkspaceState | null, raw: unknown) {
  const homes = new Map(current?.projects.filter(p => isInternalHome(p.id)).map(p => [p.id, p]))
  const original = new Map(current?.threads.map(t => [t.id, t]))
  const protectedThreads = current?.threads.filter(isBotThread) ?? []
  const protectedIds = new Set(protectedThreads.map(t => t.id))
  const projects = new Map(next.projects.map(p => [p.id, p]))
  const reject = () => { throw new Error('Workspace Bot data changed') }
  if (projects.size !== next.projects.length) reject()
  const incomingHomes = new Map(next.projects.filter(p => isInternalHome(p.id)).map(p => [p.id, p]))
  if (!isDeepStrictEqual(homes, incomingHomes)) reject()
  const privateProjects = [...homes.values()]
  const privatePath = (value?: string) => privateProjects.length && value && usesBotHomePath(privateProjects, path.resolve(value))
  for (const project of next.projects) {
    if (!isInternalHome(project.id) && privatePath(project.path)) reject()
  }
  if (next.runtimeDefinitions.some(definition => privatePath(definition.rootPath))) reject()

  const incoming = (raw as Partial<ChatWorkspaceState> | null)?.threads
  if (Array.isArray(incoming)) {
    for (const thread of incoming) {
      // Validate explicit values before normalization can fill a missing active
      // participant or drop an invalid stamp.
      if (!thread?.bot) continue
      const prior = original.get(thread.id)?.bot
      if (!prior || !isDeepStrictEqual(thread.bot.participants, prior.participants) ||
          (thread.bot.sessionStamp !== undefined && thread.bot.sessionStamp !== prior.sessionStamp)) reject()
    }
  }
  const hasBots = protectedThreads.length > 0 || homes.size > 0
  const oldProjects = new Map(current?.projects.map(p => [p.id, p]))
  for (const [index, thread] of next.threads.entries()) {
    const prior = original.get(thread.id)
    if (!protectedIds.has(thread.id)) {
      if (isBotThread(thread) || privatePath(thread.chatState.cwd)) reject()
      // A retired Bot session is no longer present in Main's current handles.
      // Only an existing handle of this very same ordinary thread may round-trip.
      if (hasBots && thread.chatState.sessionId !== undefined && (
        prior?.projectId !== thread.projectId || prior.chatState.sessionId !== thread.chatState.sessionId ||
        prior.chatState.sessionBackendId !== thread.chatState.sessionBackendId
      )) reject()
      continue
    }
    if (!prior) throw new Error('Invalid workspace thread')
    const { cwd, sessionId, sessionBackendId } = thread.chatState
    if (thread.projectId !== prior.projectId ||
        projects.get(thread.projectId)?.path !== oldProjects.get(prior.projectId)?.path ||
        !isDeepStrictEqual(publicBotThread(thread).bot, publicBotThread(prior).bot) ||
        !isDeepStrictEqual(botMessages(thread), botMessages(prior)) ||
        (cwd !== undefined && cwd !== prior.chatState.cwd) ||
        (sessionId !== undefined && sessionId !== prior.chatState.sessionId) ||
        (sessionBackendId !== undefined && sessionBackendId !== prior.chatState.sessionBackendId)) reject()
    next.threads[index] = prior
    protectedIds.delete(thread.id)
  }
  if (protectedIds.size) reject()
}

export function validatedWorkspaceMirror(raw: unknown, current: ChatWorkspaceState | null) {
  const next = normalizeChatWorkspaceState(raw)
  const trusted = current && normalizeChatWorkspaceState(current)
  const discussions = discussionRecords(next)
  if (trusted && !isDeepStrictEqual(discussions, discussionRecords(trusted))) {
    throw new Error('Workspace discussion changed')
  }
  protectBotRecords(next, trusted, raw)
  // Only Main's project command may grant folders or install an app.
  for (const project of next.projects) {
    const prior = current?.projects.find(item => item.id === project.id)
    if (prior?.space) {
      project.path = prior.path
      project.space = prior.space
    } else {
      delete project.space
    }
  }
  // Older renderer mirrors may still have a CLI handle capable of reading a removed folder.
  const scoped = new Set(current?.projects.filter(p => p.space).map(p => p.id))
  if (scoped.size && current) {
    const prior = new Map(current.threads.map(t => [t.id, t]))
    for (const thread of next.threads) {
      if (!scoped.has(thread.projectId)) continue
      const original = prior.get(thread.id)
      if (!original || original.projectId !== thread.projectId) throw new Error('Invalid workspace thread')
      const { cwd, sessionId, sessionBackendId } = original.chatState
      thread.chatState = { ...thread.chatState, cwd, sessionId, sessionBackendId }
    }
  }
  return next
}
