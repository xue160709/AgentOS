import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isComposerDraft, type ComposerDraft, type DraftRequest } from '../src/composer-draft'

export { parseDraftRequest } from '../src/composer-draft'
export type DraftOwner = ['main-window' | 'project-chat-window', string] | ['runtime-development', string, string?]
type Pending = { draft: ComposerDraft | null; complete: (ok: boolean) => void; saved: Promise<boolean> }

/** 输入变化立即交给主进程，磁盘写入按会话合并。正常退出不能依赖被 destroy 的窗口触发 unload。 */
export class ComposerDraftStore {
  private readonly directory: string
  private readonly pending = new Map<string, Pending>()
  private timer?: ReturnType<typeof setTimeout>

  constructor(userDataPath: string) {
    this.directory = join(userDataPath, 'composer-drafts')
  }

  // 老窗口只存过一份正文。新窗口可交互前按旧选择迁移，避免切换后把这份正文认成另一条对话的。
  async migrateLegacy<T extends { draft: string; selectedThreadId?: string }>(
    owner: DraftOwner, state: T, clearLegacy: () => Promise<T>,
  ): Promise<T> {
    if (!state.draft) return state
    const threadId = state.selectedThreadId
    if (!await this.request(owner, { op: 'read', threadId })) {
      await this.request(owner, { op: 'save', threadId, draft: {
        text: state.draft, references: [], version: randomUUID(),
      } })
    }
    return clearLegacy()
  }

  async request(owner: DraftOwner, request: DraftRequest): Promise<ComposerDraft | null> {
    // 空线程使用独立的 null 槽位。主窗口可引用其他项目，不能把其草稿交给受限的独立窗口。
    const key = JSON.stringify([owner, request.threadId ?? null])
    const file = join(this.directory, createHash('sha256').update(key).digest('hex') + '.json')
    const queued = this.pending.get(file)
    if (request.op === 'read') return queued ? queued.draft : this.read(file)
    if (request.op === 'clear') {
      const current = queued ? queued.draft : this.read(file)
      if (current?.version !== request.version) return null
    }
    const draft = request.op === 'save' && (request.draft.text || request.draft.references.length) ? request.draft : null
    let entry = queued
    if (!entry) {
      let complete!: (ok: boolean) => void
      const saved = new Promise<boolean>(resolve => { complete = resolve })
      entry = { draft, complete, saved }
      this.pending.set(file, entry)
    } else entry.draft = draft
    this.timer ??= setTimeout(() => this.flush(), 160)
    if (!await entry.saved) throw new Error('draft-save-failed')
    return null
  }

  flush(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.pending.size) return
    console.info('[composer-drafts] flush', { count: this.pending.size })
    for (const [file, entry] of this.pending) {
      const temp = file + '.' + randomUUID() + '.tmp'
      try {
        if (entry.draft) {
          mkdirSync(this.directory, { recursive: true, mode: 0o700 })
          writeFileSync(temp, JSON.stringify(entry.draft), { mode: 0o600, flag: 'wx' })
          renameSync(temp, file)
        } else rmSync(file, { force: true })
        entry.complete(true)
      } catch {
        console.error('[composer-drafts] fail', { code: 'write-failed' })
        try { rmSync(temp, { force: true }) } catch { /* 私有临时文件，不覆盖上一份草稿 */ }
        entry.complete(false)
      }
    }
    this.pending.clear()
  }

  private read(file: string): ComposerDraft | null {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'))
      if (isComposerDraft(raw)) return raw
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    }
    console.error('[composer-drafts] fail', { code: 'read-failed' })
    throw new Error('draft-read-failed')
  }
}
