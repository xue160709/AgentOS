import type { ClaudeChatAttachment } from '../../claude-chat-types'
import type { ComposerDraft, DraftPort, DraftReference } from '../../composer-draft'
import { folderLabel } from '../../project-folder-files'
import type { ThreadMetadata, WorkspaceProject } from '../types'
import type { ChatBridge } from './chat-bridge'
import { draftReference, quoteChat, quoteFile, quoteLibrary, rankChats, referenceMessages } from './composer-references'
import { threadChatStore } from './thread-chat-state-store'

type File = ClaudeChatAttachment
type Presentation = { text: string; files: File[]; loading?: boolean; missing?: boolean }
type Target = {
  key: string
  threadId?: string
  port?: DraftPort
  restore: (ref: DraftReference) => Promise<File | undefined>
  display: (data: Presentation) => void
  failed: (kind: 'read' | 'save') => void
}
type Entry = { draft: ComposerDraft; files: File[]; byReference: (File | undefined)[]; missing: boolean }
export type DraftToken = { target: Target; version: string }
export const draftKey = (projectId: string, threadId?: string) => JSON.stringify([projectId, threadId ?? null])

// 未恢复的资料仍属于草稿。只有从资料库重新选中相同对象，才会占用它之前的名额。
function missingSources(entry: Entry | undefined, references: DraftReference[]) {
  if (!entry?.missing) return []
  return entry.draft.references.flatMap((ref, index) => {
    if (ref.kind !== 'library' || entry.byReference[index]) return []
    const restored = references.some(item => item.kind === 'library'
      && item.ref.kind === ref.ref.kind && item.ref.id === ref.ref.id)
    return restored ? [] : [{ ref, index }]
  })
}

/** 窗口只持有当前编辑与临时附件。输入框的赋值、发送回执、文件读取都先核对所属版本。 */
export class ComposerDrafts {
  private readonly entries = new Map<string, Entry>()
  private active?: Target
  private loading = false

  has(key: string) { return this.entries.has(key) }
  missingLibraryReference() {
    return this.reservedLibrarySlots([]) > 0
  }
  reservedLibrarySlots(files: File[]) {
    const entry = this.active && this.entries.get(this.active.key)
    return entry?.missing ? missingSources(entry, files.map(draftReference)).length : 0
  }
  discardMissingReferences() {
    const target = this.active
    if (!target || this.loading) return false
    const entry = this.entries.get(target.key)
    if (!entry?.missing) return false
    this.replace(target, entry.draft.text, entry.files)
    return true
  }
  snapshot(): DraftToken | undefined {
    const target = this.active
    if (!target || this.loading) return
    return { target, version: this.entries.get(target.key)?.draft.version ?? '' }
  }
  current(token?: DraftToken) {
    return !!token && token.target === this.active && token.version === this.snapshot()?.version
  }

  async open(target: Target, transfer?: DraftToken) {
    this.active = target
    const { key, port, threadId, display } = target
    const cached = this.entries.get(key)
    const source = transfer && this.entries.get(transfer.target.key)
    if (!cached && source && transfer.version === source.draft.version && transfer.target.key !== key) {
      this.loading = false
      display({ ...source.draft, files: source.files, missing: source.missing })
      this.entries.set(key, source)
      if (await this.save(target, source.draft)) this.accept(transfer)
      return
    }
    if (cached && !cached.missing && !cached.draft.references.some(ref => ref.kind !== 'reselect')) {
      this.loading = false
      display({ text: cached.draft.text, files: cached.files })
      return
    }
    this.loading = true
    display({ text: cached?.draft.text ?? '', files: [], loading: true })
    try {
      const result = !cached && port ? await port({ op: 'read', threadId }) : undefined
      if (this.active !== target) return
      if (port && !cached && !result?.ok) throw new Error('read-failed')
      const draft = cached?.draft ?? (result?.ok ? result.value : null)
      const files: File[] = []
      if (draft) {
        // Promise.all 保持引用顺序，单项失效只提示补选，不带入上次缓存的文件正文。
        const restored = await Promise.all(draft.references.map((ref, index) => ref.kind === 'reselect'
          ? cached?.byReference[index] : target.restore(ref).catch(() => undefined)))
        // A → B → A 时旧消息可能在校验文件期间被接受，已清理的版本不能再次出现。
        if (this.active !== target || this.entries.get(key) !== cached) return
        for (const file of restored) if (file) files.push(file)
        this.entries.set(key, { draft, files, byReference: restored, missing: files.length !== draft.references.length })
      }
      this.loading = false
      display({ text: draft?.text ?? '', files, missing: this.entries.get(key)?.missing })
    } catch {
      if (this.active !== target) return
      this.loading = false
      display({ text: '', files: [] })
      target.failed('read')
    }
  }

  close() { this.active = undefined }

  edit(text: string, files: File[]) {
    const target = this.active
    if (!target || this.loading) return
    const before = this.entries.get(target.key)
    if ((before?.draft.text ?? '') === text && (before ? before.files === files : !files.length)) return
    return this.replace(target, text, files, before)
  }

  private replace(target: Target, text: string, files: File[], before?: Entry) {
    let references = files.map(draftReference)
    let byReference: (File | undefined)[] = [...files]
    if (before?.missing) {
      if (before.files === files) {
        // 编辑文字（包括清空）不会改变任何已选来源或其顺序。
        references = before.draft.references
        byReference = before.byReference
      } else {
        for (const { ref, index } of missingSources(before, references)) {
          references.splice(index, 0, ref)
          byReference.splice(index, 0, undefined)
        }
      }
    }
    const missing = references.length > files.length
    const draft = { text, references, version: crypto.randomUUID() }
    if (text || references.length) this.entries.set(target.key, { draft, files, missing, byReference })
    else this.entries.delete(target.key)
    void this.save(target, draft)
    return { missing }
  }

  accept(token?: DraftToken) {
    if (!token?.version) return
    const { target, version } = token
    if (this.entries.get(target.key)?.draft.version !== version) return
    this.entries.delete(target.key)
    if (this.active?.key === target.key) {
      this.loading = false
      this.active.display({ text: '', files: [] })
    }
    void target.port?.({ op: 'clear', threadId: target.threadId, version }).then(result => {
      if (!result?.ok) this.reportSaveFailure(target)
    }).catch(() => this.reportSaveFailure(target))
  }

  private reportSaveFailure(target: Target) {
    if (this.active?.key === target.key) target.failed('save')
  }

  private async save(target: Target, draft: ComposerDraft) {
    if (!target.port) return true
    try {
      const result = await target.port({ op: 'save', threadId: target.threadId, draft })
      if (result?.ok) return true
    } catch { /* 不在错误信息或日志中记录草稿 */ }
    const current = this.entries.get(target.key)
    if (!current || current.draft.version === draft.version) this.reportSaveFailure(target)
    return false
  }
}

type Sources = { bridge?: ChatBridge; scoped: boolean; libraryEnabled?: boolean; project: WorkspaceProject; threadId?: string;
  projects: WorkspaceProject[]; threads: ThreadMetadata[]; lang: 'zh' | 'en' }

export async function restoreReference(ref: DraftReference, origin: Sources): Promise<File | undefined> {
  const { bridge, scoped, project, threadId, projects, threads, lang } = origin
  if (ref.kind === 'reselect') return
  if (ref.kind === 'library') {
    if (!origin.libraryEnabled || scoped || bridge?.kind === 'runtime') return
    const matches = await window.desktop?.library?.mentions(project.id, '', [ref.ref])
    const match = matches?.find(item => item.kind === ref.ref.kind && item.id === ref.ref.id)
    return match && quoteLibrary(match, lang)
  }
  if (ref.kind === 'file') {
    const result = await bridge?.readReferences?.({
      ...(ref.folderId ? { folderId: ref.folderId } : {}), relativePaths: [ref.relativePath], allowImages: true,
    })
    const file = result?.ok && result.value.attachments[0]
    if (!file || (file.kind === 'text' && !file.text)) return
    const folders = project.space?.folders ?? []
    const folder = folders.find(item => item.id === ref.folderId)
    const attachment = quoteFile(file, { ...ref, folderLabel: folder && folders.length > 1 ? folderLabel(folder, folders) : undefined })
    return attachment.kind === 'text' && attachment.size > 512 * 1024 ? undefined : attachment
  }
  const app = ref.source.startsWith('app:')
  const history = !app && !scoped ? await window.desktop?.listRecentChats?.({ period: 'all', limit: 200 }) : undefined
  const source = rankChats(app ? threads.filter(row => 'app:' + row.id === ref.source) : [],
    scoped ? [project] : projects, project.id, threadId, '', history?.rows ?? [],
    id => threadChatStore.read(id)).find(item => item.key === ref.source)
  if (!source) return
  const native = !source.threadId && !scoped ? await window.desktop?.readRecentChat?.(source.key) : undefined
  const all = referenceMessages(source.threadId ? threadChatStore.read(source.threadId).items : native?.items ?? [])
  // 摘录限定为当时勾选的消息，重开后不得自动带入后续新消息。
  const messages = ref.messages.flatMap(id => all.filter(row => row.id === id))
  if (messages.length !== ref.messages.length) return
  return quoteChat({ source, messages, incomplete: native?.incomplete || messages.length !== all.length },
    ref.single ? ref.messages[0] : '', lang).attachment
}
