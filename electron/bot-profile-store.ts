import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync,
  realpathSync, unlinkSync,
} from 'node:fs'
import path from 'node:path'
import { writePrivateFile } from './agent-home-paths'
import { z } from 'zod'
import { botHomeId, botMemoryView, isBotHome, isInternalHome, type BotMemory, type BotProfile, type BotStoreResult } from '../src/bot-profiles'
import { CLI_AGENT_BACKEND_IDS } from '../src/claude-chat-types'
import { effortLevels } from '../src/reasoning-effort'
import type { ChatWorkspaceState, WorkspaceProject } from '../src/components/types'

const invalid = '请检查助手名称、工作说明和选项。 / Check the Bot name, instructions and settings.'
const unavailable = '助手不可用，请在管理面板检查。 / Bot unavailable. Check Bot management.'
const changed = '内容已更新，请重新打开再试。 / Data changed. Reopen and try again.'
const storageError = '无法安全读取或保存助手资料，请检查本地文件。 / Could not safely read or save Bot data.'
const maxNotes = 100
const maxBytes = 2 * 1024 * 1024
const key = z.string().uuid().refine(value => value === value.toLowerCase())
const revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const identifier = z.string().trim().min(1).max(256).regex(/^[^\x00-\x1f\x7f]+$/)
const name = z.string().trim().min(1).max(40).regex(/^[^@\x00-\x1f\x7f]+$/)
const content = (size: number) => z.string().trim().min(1).max(size).regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+$/)
// 只保存工具目录里的引用。任何附带的密钥、路径、配置对象或会话句柄都使整次请求失效。
const model = z.object({
  backendId: z.enum(CLI_AGENT_BACKEND_IDS).optional(),
  anthropicModel: identifier,
  providerId: identifier,
  reasoningEffort: z.enum(effortLevels).optional(),
}).strict()
const draft = z.object({
  name, role: identifier.max(120), instructions: content(8000), modelPick: model.optional(),
}).strict()
const profile = draft.extend({ id: key, revision, archived: z.boolean().optional() })
const note = z.object({
  text: content(2000), projectId: identifier.optional(), sourceThreadId: identifier.optional(),
}).strict()
const diskNote = note.extend({
  id: key, updatedAt: z.number().int().nonnegative(), scopeKey: z.string().regex(/^[\da-f]{64}$/).optional(),
}).refine(value => !!value.projectId === !!value.scopeKey)
const record = z.object({
  version: z.literal(1), profile, memories: z.array(diskNote).max(maxNotes),
}).strict()
type BotRecord = z.infer<typeof record>
const view = z.union([z.literal('general'), z.literal('paused'), z.string().regex(/^project:[^\x00-\x1f\x7f]{1,256}$/)]).optional()

const command = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list') }).strict(),
  z.object({ kind: z.literal('save'), id: key.optional(), revision: revision.optional(), draft }).strict(),
  z.object({ kind: z.literal('archive'), id: key, revision, archived: z.boolean() }).strict(),
  z.object({ kind: z.literal('memories'), id: key, view }).strict(),
  note.extend({ kind: z.literal('remember'), view, allowScopeChange: z.literal(true).optional(), id: key, revision, memoryId: key.optional() }),
  z.object({ kind: z.literal('forget'), view, id: key, revision, memoryId: key }).strict(),
])

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

// 项目 ID 可能在重定位后保留；根目录变化或路径离线时不把旧范围自动授予新目录。
function projectKey(project: WorkspaceProject): string | undefined {
  if (isInternalHome(project.id) || project.pathMissing || !path.isAbsolute(project.path)) return
  try {
    return digest([project.id, realpathSync(project.path)])
  } catch {
    return
  }
}

function local<T>(run: () => T): T {
  // 文件系统异常含真实路径或文件正文，IPC 只返回可读的固定错误。
  try { return run() } catch { throw new Error(storageError) }
}

function checkDirectory(dir: string, create: boolean) {
  let info = lstatSync(dir, { throwIfNoEntry: false })
  if (!info && create) {
    mkdirSync(dir, { mode: 0o700 })
    info = lstatSync(dir)
  }
  if (info && !info.isDirectory()) throw new Error(storageError)
  return !!info
}

function readPrivate(file:string) {
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.nlink!==1 || stat.size>maxBytes) throw new Error(storageError)
  const fd = openSync(file,constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const opened = fstatSync(fd)
    if (stat.ino!==opened.ino || stat.dev!==opened.dev || !opened.isFile()) throw new Error(storageError)
    return readFileSync(fd,'utf8')
  } finally { closeSync(fd) }
}

function publicNotes(entry: BotRecord, workspace: ChatWorkspaceState | null, view?: string) {
  const scopes = new Map<string, string | undefined>()
  // 搜索与写后回显只送回所选范围。失效条目仅在本人主动打开“已暂停”时可供重新授权。
  const memories = entry.memories.map(({ scopeKey, ...fields }): BotMemory => {
    const id = fields.projectId
    if (!id) return fields
    if (!scopes.has(id)) {
      const project = workspace?.projects.find(p => p.id === id)
      scopes.set(id, project && projectKey(project))
    }
    return scopes.get(id) === scopeKey ? fields : {...fields, scopeUnavailable:true}
  }).filter(note => !view || (note.scopeUnavailable ? 'paused' : botMemoryView(note.projectId)) === view)
  // 容量按整位 Bot 判断，范围外条目不返回数量或摘要。
  return { memories, canAddMemory: !entry.profile.archived && entry.memories.length < maxNotes }
}

function validateSource(workspace: ChatWorkspaceState | null, id: string, projectId?: string, source?: string) {
  const project = projectId ? workspace?.projects.find(row => row.id === projectId) : undefined
  const scopeKey = project && projectKey(project)
  if (projectId && !scopeKey) throw new Error('项目不可用，请检查记忆范围。 / Project unavailable. Check the scope.')
  if (source) {
    const thread = workspace?.threads.find(row => row.id === source)
    const belongs = thread && (isBotHome(thread.projectId)
      ? thread.projectId === botHomeId(id)
      : thread.bot?.active?.id === id || thread.bot?.participants.some(ref => ref.id === id) ||
        thread.chatState.items.some(item => item.type === 'message' && (item.bot?.id === id ||
          (item.group?.speaker as { bot?: { id?: string } } | undefined)?.bot?.id === id)))
    if (!belongs || (projectId && thread.projectId !== projectId)) {
      throw new Error('请确认这位助手参与过来源对话。 / Check the Bot and source conversation.')
    }
  }
  return scopeKey
}

/** 只由 Electron 主进程使用。一次操作在一个同步事务内完成读、版本比较和原子替换。 */
export class BotProfileStore {
  private readonly root: string
  // 群聊每次发言与提交都复核版本。仅缓存公开配置的副本，不保留记忆或工作区。
  private readonly profiles = new Map<string, { version: string; profile: BotProfile }>()
  constructor(home: string) {
    this.root = path.join(home, 'bots')
  }

  private read(id: string): BotRecord | undefined
  private read(id: string, profileOnly: true): BotProfile | undefined
  private read(id: string, profileOnly = false): BotRecord | BotProfile | undefined {
    if (!key.safeParse(id).success) throw new Error(invalid)
    return local(() => {
      const dir = path.join(this.root, id)
      if (!checkDirectory(this.root, false) || !checkDirectory(dir, false)) return
      const journal = path.join(dir,'.pending.json')
      if (lstatSync(journal,{throwIfNoEntry:false})) {
        const pending = record.parse(JSON.parse(readPrivate(journal)))
        if (pending.profile.id !== id) throw new Error(storageError)
        this.publish(dir,pending)
      }
      const file = path.join(dir, 'agent.json')
      if (!lstatSync(file,{throwIfNoEntry:false})) return
      const instructions = path.join(dir,'AGENTS.md')
      const notes = path.join(dir,'memory','notes.json')
      const split = checkDirectory(path.dirname(notes),false)
      const version = [file,instructions,...(split ? [notes] : [])].map(file=>{
        const stat = lstatSync(file, {throwIfNoEntry:false,bigint:true})
        if (!stat) return ''
        if (!stat.isFile() || stat.nlink !== BigInt(1) || stat.size>maxBytes) throw new Error(storageError)
        return [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs,stat.mode].join('/')
      }).join(':')
      const cached = profileOnly && this.profiles.get(id)
      if (cached && cached.version === version) return structuredClone(cached.profile)
      const raw = JSON.parse(readPrivate(file))
      if (raw?.version === 2) {
        if (!split) throw new Error(storageError)
        raw.version = 1
        raw.profile.instructions = readPrivate(instructions)
        raw.memories = JSON.parse(readPrivate(notes))
      }
      const data = record.parse(raw)
      if (data.profile.id !== id || new Set(data.memories.map(item => item.id)).size !== data.memories.length) {
        throw new Error(storageError)
      }
      if (!profileOnly) return data
      if (this.profiles.size >= 32) this.profiles.delete(this.profiles.keys().next().value!)
      this.profiles.set(id, { version, profile: structuredClone(data.profile) })
      return data.profile
    })
  }

  // 只在离线迁移副本中拆分 v1。备份中的原资料保持可由旧版读取。
  upgradeLegacy() {
    for (const id of readdirSync(this.root)) {
      if (!key.safeParse(id).success || !checkDirectory(path.join(this.root,id),false)) continue
      const dir = path.join(this.root,id)
      if (!lstatSync(path.join(dir,'agent.json'),{throwIfNoEntry:false})) continue
      let data:BotRecord|undefined
      try { data = this.read(id) } catch {
        // 沿用旧版的单档案容错，原文件保留，其他 Bot 和历史仍能打开。
        console.warn('[home] unreadable Bot profile preserved')
        continue
      }
      if (data && JSON.parse(readPrivate(path.join(dir,'agent.json'))).version===1) {
        if (['AGENTS.md','memory/notes.json'].some(name=>lstatSync(path.join(dir,name),{throwIfNoEntry:false}))) throw Error('bot-target-conflict')
        this.write(data)
      }
    }
  }

  // 一份预写记录覆盖三份文件，最后发布新版本号。崩溃后读取前先完成同一次提交。
  private publish(dir:string, data:BotRecord) {
    const {instructions,...metadata} = data.profile
    checkDirectory(path.join(dir,'memory'),true)
    writePrivateFile(path.join(dir,'AGENTS.md'),instructions)
    writePrivateFile(path.join(dir,'memory','notes.json'),JSON.stringify(data.memories,null,2))
    writePrivateFile(path.join(dir,'agent.json'),JSON.stringify({version:2,profile:metadata},null,2))
    unlinkSync(path.join(dir,'.pending.json'))
    this.profiles.delete(data.profile.id)
  }

  private write(data: BotRecord) {
    local(() => {
      const json = JSON.stringify(record.parse(data), null, 2)
      if (Buffer.byteLength(json) > maxBytes) throw new Error(storageError)
      const dir = path.join(this.root, data.profile.id)
      checkDirectory(this.root, true)
      checkDirectory(dir, true)
      for (const name of ['skills','memory','workspace']) checkDirectory(path.join(dir,name),true)
      writePrivateFile(path.join(dir,'.pending.json'),json)
      this.publish(dir,data)
    })
  }

  list(): BotProfile[] {
    const names = local(() => checkDirectory(this.root, false) ? readdirSync(this.root) : [])
    const profiles: BotProfile[] = []
    for (const id of names) {
      if (!key.safeParse(id).success) continue
      // 单个版本不支持或文件损坏时仍允许使用其它助手。按 ID 的读写会明确失败。
      try {
        const item = this.get(id)
        if (item) profiles.push(item)
      } catch { continue }
    }
    return profiles.sort((a, b) => a.name.localeCompare(b.name))
  }

  get(id: string): BotProfile | undefined {
    return this.read(id, true)
  }

  workspacePath(id: string): string {
    const bot = this.get(id)
    if (!bot || bot.archived) throw new Error(unavailable)
    return local(() => {
      const cwd = path.join(this.root,id,'workspace')
      checkDirectory(cwd, true)
      return cwd
    })
  }

  context(id: string, project: WorkspaceProject) {
    const data = this.read(id)
    if (!data || data.profile.archived || (isBotHome(project.id) && project.id !== botHomeId(id))) {
      throw new Error(unavailable)
    }
    const bot = data.profile
    const scope = projectKey(project)
    const instructions = ['Bot: ' + bot.name, 'Role: ' + bot.role, bot.instructions].join('\n')
    // 有界注入最近更新的完整记忆，不把范围指纹、来源、聊天正文发给模型。
    let memory = ''
    for (const item of data.memories) {
      if (item.projectId && (item.projectId !== project.id || item.scopeKey !== scope)) continue
      if (memory.length + item.text.length + 3 > 8000) break
      memory += '- ' + item.text + '\n'
    }
    return {
      profile: bot, instructions, memory: memory.trim(),
      stamp: digest([bot, project.id, scope, memory]),
    }
  }

  handle(input: unknown, workspace: ChatWorkspaceState | null): BotStoreResult {
    const parsed = command.safeParse(input)
    if (!parsed.success) throw new Error(invalid)
    const cmd = parsed.data
    if (cmd.kind === 'list') return { profiles: this.list() }
    const prior = cmd.id ? this.read(cmd.id) : undefined
    if (cmd.id && !prior) throw new Error(unavailable)
    if (cmd.kind === 'memories' && prior) return { profiles: this.list(), ...publicNotes(prior, workspace, cmd.view) }
    if (cmd.kind === 'memories') throw new Error(unavailable)
    if (cmd.revision !== prior?.profile.revision) throw new Error(changed)
    const next = (cmd.revision ?? 0) + 1
    let updated: BotRecord
    if (cmd.kind === 'save') {
      if (prior?.profile.archived) throw new Error(unavailable)
      const normalized = cmd.draft.name.normalize('NFKC').toLowerCase()
      if (this.list().some(p => p.id !== cmd.id && p.name.normalize('NFKC').toLowerCase() === normalized)) {
        throw new Error('已有同名助手，请换个名字。 / Choose a different Bot name.')
      }
      const id = cmd.id ?? randomUUID()
      updated = { version: 1, profile: { ...cmd.draft, id, revision: next }, memories: prior?.memories ?? [] }
    } else {
      if (!prior || (cmd.kind !== 'archive' && prior.profile.archived)) throw new Error(unavailable)
      updated = { ...prior, profile: { ...prior.profile, revision: next } }
      if (cmd.kind === 'archive') {
        updated.profile.archived = cmd.archived
      } else {
        if (cmd.memoryId && !updated.memories.some(m => m.id === cmd.memoryId)) throw new Error(changed)
        updated.memories = updated.memories.filter(m => m.id !== cmd.memoryId)
        if (cmd.kind === 'remember') {
          if (updated.memories.length >= maxNotes) {
            throw new Error('这位 Bot 的记忆已满，忘记一条后可继续添加。 / This bot’s memory is full. Remove an entry before adding another.')
          }
          const scopeKey = validateSource(workspace, cmd.id, cmd.projectId, cmd.sourceThreadId)
          const previous = cmd.memoryId && prior.memories.find(note => note.id === cmd.memoryId)
          if (previous && previous.projectId === cmd.projectId && previous.scopeKey !== scopeKey && !cmd.allowScopeChange) {
            throw new Error('项目目录已变更，请重新确认使用范围。 / Project folder changed. Confirm the new scope.')
          }
          updated.memories.unshift({
            id: cmd.memoryId ?? randomUUID(), updatedAt: Date.now(), text: cmd.text,
            projectId: cmd.projectId, sourceThreadId: cmd.sourceThreadId, scopeKey,
          })
        }
      }
    }
    this.write(updated)
    return {
      profiles: this.list(), savedId: updated.profile.id,
      ...(cmd.kind === 'remember' || cmd.kind === 'forget' ? publicNotes(updated, workspace, cmd.view) : {}),
    }
  }
}
