import { botHomeId, isInternalHome, isPersonalHome, isGroupHome } from '../../bot-profiles'
import type { ThreadMetadata } from '../types'

function recent(a: ThreadMetadata, b: ThreadMetadata) {
  return (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
}

export function privateChats(threads: ThreadMetadata[], id: string) {
  return threads.filter(row => !row.archivedAt && row.projectId === botHomeId(id)).sort(recent)
}

// 参与是引用。这里始终返回原项目的那一条记录，包括已切回通用助手的会话。
export function relatedChats(threads: ThreadMetadata[], id: string) {
  return threads.filter(row => !row.archivedAt && !isInternalHome(row.projectId) &&
    (row.bot?.active?.id === id || row.bot?.participants.some(ref => ref.id === id))).sort(recent)
}

export function reusableBlank(threads: ThreadMetadata[], id: string, occupied: (threadId: string) => boolean) {
  return privateChats(threads, id).find(row => row.bot?.active?.id === id && !occupied(row.id))
}

// Search never falls back to the currently open project for somebody else's thread.
export function conversationSource(
  thread: ThreadMetadata, projects: {id:string;name:string;path:string}[], locale:string,
) {
  if (isPersonalHome(thread.projectId)) return {name:locale==='en'?'Personal chat':'个人对话',path:''}
  if (isGroupHome(thread.projectId)) return {name:locale==='en'?'Group chat':'普通群聊',path:''}
  if (!isInternalHome(thread.projectId)) {
    const project = projects.find(row=>row.id===thread.projectId)
    return {name:project?.name ?? '', path:project?.path ?? ''}
  }
  const kind = locale === 'en' ? 'Private chat' : '私聊'
  return {name: [thread.bot?.active?.name, kind].filter(Boolean).join(' · '), path:''}
}
