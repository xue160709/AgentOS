import { isDeepStrictEqual } from 'node:util'
import { normalizeChatWorkspaceState } from '../src/chat-workspace-persistence'
import type { ChatWorkspaceState } from '../src/components/types'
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

export function validatedWorkspaceMirror(raw: unknown, current: ChatWorkspaceState | null) {
  const next = normalizeChatWorkspaceState(raw)
  if (
    current &&
    !isDeepStrictEqual(discussionRecords(next), discussionRecords(normalizeChatWorkspaceState(current)))
  ) {
    throw new Error('Workspace discussion changed')
  }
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
