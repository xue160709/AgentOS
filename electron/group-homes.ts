import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { GROUP_HOME_PREFIX, isGroupHome } from '../src/bot-profiles'
import { latestGroup, previousGuests } from '../src/group-chat'
import { redact } from '../src/discussion-redaction'
import type { ChatWorkspaceState, WorkspaceProject, WorkspaceThread } from '../src/components/types'
import { privateDirectory, writePrivateFile } from './agent-home-paths'

const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
function ownId(projectId:string) {
  const id = projectId.slice(GROUP_HOME_PREFIX.length)
  if (!isGroupHome(projectId) || !validId.test(id)) throw Error('invalid-group-home')
  return id
}

function groupId(thread:WorkspaceThread) {
  return isGroupHome(thread.projectId) ? ownId(thread.projectId) :
    'project-'+createHash('sha256').update(JSON.stringify([thread.projectId,thread.id])).digest('hex')
}

// 只保留本次公开讨论的主持结论。重邀以前的记录、附件、私聊和个人记忆不进入群记忆。
function shared(thread:WorkspaceThread) {
  const summaries: {round:string; text:string}[] = []
  for (const item of thread.chatState.items) {
    if (item.type!=='message' || !item.group || item.group.copied) continue
    const g = item.group
    if (g.kind==='request' && g.reopenAfter) summaries.length = 0
    if (item.status==='done' && (g.kind==='summary' || g.kind==='decision')) {
      summaries.push({round:g.round,text:redact(item.content).slice(0,4000)})
    }
  }
  return summaries.slice(-20)
}

function projectFile(file:string,value:unknown) {
  const text=JSON.stringify(value,null,2)
  const info=lstatSync(file,{throwIfNoEntry:false})
  if (info && (!info.isFile() || info.nlink!==1)) throw Error('unsafe-group-file')
  if (info?.size===Buffer.byteLength(text) && readFileSync(file,'utf8')===text) return
  writePrivateFile(file,text)
}

/** 聊天历史是唯一可写的时间线，群资料和公开结论可以在冷启动重建。 */
export class GroupHomes {
  private readonly base: string
  private readonly versions = new Map<string,string>()
  constructor(root:string) { this.base = path.join(root,'groups') }

  private folder(id:string) {
    privateDirectory(this.base)
    return privateDirectory(path.join(this.base,id))
  }
  workspace(projectId:string) {
    return privateDirectory(path.join(this.folder(ownId(projectId)),'workspace'))
  }
  matches(project:WorkspaceProject) {
    try { return !project.space && !project.pathMissing && project.path === this.workspace(project.id) }
    catch { return false }
  }

  sync(state:ChatWorkspaceState|null) {
    const present = new Set<string>()
    for (const thread of state?.threads ?? []) {
      const group = latestGroup(thread.chatState.items)
      if (!group && !isGroupHome(thread.projectId)) continue
      const id = groupId(thread)
      present.add(id)
      const signature = JSON.stringify([thread.updatedAt,thread.title,thread.archivedAt,thread.chatState.items.length,group])
      if (signature===this.versions.get(id)) continue
      const dir = this.folder(id)
      if (isGroupHome(thread.projectId)) this.workspace(thread.projectId)
      const memory = privateDirectory(path.join(dir,'memory'))
      const data = { version:1, id, threadId:thread.id, title:thread.title,
        projectId:isGroupHome(thread.projectId) ? null : thread.projectId,
        host:group?.host, members:group ? previousGuests(group):[], closed:!!group?.closed,
        createdAt:thread.createdAt, updatedAt:thread.updatedAt, archivedAt:thread.archivedAt }
      projectFile(path.join(memory,'shared.json'),shared(thread))
      projectFile(path.join(dir,'group.json'),data)
      this.versions.set(id,signature)
    }
    for (const id of this.versions.keys()) if (!present.has(id)) this.forget(id)
  }
  // 清空历史只移除可再生的群资料，保留用户工作文件和其他自建内容。
  clear() {
    privateDirectory(this.base)
    for (const id of readdirSync(this.base)) if (validId.test(id) || /^project-[0-9a-f]{64}$/.test(id)) this.forget(id)
  }
  private forget(id:string) {
    const dir = this.folder(id)
    const file = path.join(dir,'group.json')
    if (lstatSync(file,{throwIfNoEntry:false})?.isFile() && JSON.parse(readFileSync(file,'utf8')).id===id) {
      const memory = path.join(dir,'memory')
      const shared = path.join(memory,'shared.json')
      if (lstatSync(memory,{throwIfNoEntry:false})?.isDirectory() && lstatSync(shared,{throwIfNoEntry:false})?.isFile()) unlinkSync(shared)
      unlinkSync(file)
    }
    this.versions.delete(id)
  }
}
