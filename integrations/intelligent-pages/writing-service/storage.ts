import fs from 'node:fs/promises'
import path from 'node:path'
import { absolute, assertWritable, checked, discard, ensureDirectory, maybeChecked, readBytes, replace } from './files'
import { MB, checkText, type Kind, type Article, type Attachment } from './types'

type Added = { folder: string; relative: string; kind: Kind }
export type Preferences = { added: Added[]; removed: string[] }
const isID = (id: string) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)
const draftMax = 48 * MB
const totalMax = 256 * MB

// A corrupted recovery item must not become a writable document when the window is reopened.
function validDraft(id: string, raw: unknown) {
  const draft = raw as { base?: Article; text?: string; images?: Attachment[] }
  if (!draft?.base || draft.base.id !== id || !isID(draft.base.revision) ||
      typeof draft.text !== 'string' || !Array.isArray(draft.images) ||
      !draft.images.every(item => typeof item?.name === 'string' && typeof item.data === 'string')) {
    throw new Error('本地恢复草稿格式无效。')
  }
  checkText(draft.base.text)
  checkText(draft.text)
  return draft
}

// Mount choices, unsaved text and copies are local to this application. Never load a global reader config.
export class Storage {
  readonly directory: string
  readonly copies: string
  private readonly config: string
  private readonly recovery: string
  constructor(directory: string, private check: () => void) {
    this.directory = path.join(absolute(directory), 'writing')
    assertWritable(this.directory)
    this.copies = path.join(this.directory, 'drafts')
    this.config = path.join(this.directory, 'folders.json')
    this.recovery = path.join(this.directory, 'recovery')
  }

  async preferences(): Promise<Preferences> {
    if (!await maybeChecked(this.config)) return { added: [], removed: [] }
    const value = JSON.parse((await readBytes(this.config, MB)).toString('utf8')) as Preferences
    if (!Array.isArray(value?.added) || !Array.isArray(value?.removed) || value.added.length > 128 ||
        !value.removed.every(isID) || !value.added.every(item => item &&
          (item.kind === 'article' || item.kind === 'podcast') &&
          typeof item.folder === 'string' && typeof item.relative === 'string')) {
      throw new Error('本地资料目录设置不完整。')
    }
    return value
  }

  async savePreferences(value: Preferences) {
    const body = JSON.stringify(value)
    if (value.added.length > 128 || Buffer.byteLength(body) > MB) throw new Error('关联目录过多，请先移除不用的目录。')
    await ensureDirectory(this.directory, this.check, true)
    await replace(this.config, body, this.check)
  }

  private async draftFiles() {
    if (!await maybeChecked(this.recovery, true)) return []
    const files = (await fs.readdir(this.recovery)).filter(file => /^[a-f0-9]{64}\.json$/.test(file))
    if (files.length > 128) throw new Error('恢复草稿过多，请先整理草稿。')
    const entries = []
    for (const name of files) {
      this.check()
      const file = path.join(this.recovery, name)
      const info = await checked(file)
      entries.push({ id: name.slice(0, -5), file, info })
    }
    return entries
  }

  async drafts(accessible: (id: string) => boolean) {
    const result: Record<string, unknown> = {}
    let total = 0
    for (const { id, file, info } of await this.draftFiles()) {
      if (!accessible(id)) continue
      if ((total += info.size) > totalMax) throw new Error('草稿总量超过 256 MB，请先整理草稿。')
      this.check()
      result[id] = validDraft(id, JSON.parse((await readBytes(file, draftMax)).toString('utf8')))
    }
    return result
  }

  async saveDraft(id: string, draft: unknown) {
    if (!isID(id)) throw new Error('无效的草稿编号。')
    const file = path.join(this.recovery, id + '.json')
    if (draft === null) {
      const info = await maybeChecked(file)
      if (info) {
        this.check()
        await discard({ path: file, dev: info.dev, ino: info.ino })
        if (await maybeChecked(file)) throw new Error('本地恢复草稿未能清除。')
      }
      return
    }
    const body = JSON.stringify(validDraft(id, draft))
    const size = Buffer.byteLength(body)
    if (size > draftMax) throw new Error('本地恢复草稿超过 48 MB，请先保存文章。')
    const others = (await this.draftFiles()).filter(item => item.id !== id)
    if (others.length >= 128 || others.reduce((n, f) => n + f.info.size, size) > totalMax) throw new Error('本地恢复草稿过多，请先保存文章。')
    await ensureDirectory(this.recovery, this.check, true)
    await replace(file, body, this.check)
  }
}
