// Adapted from IntelligentOS-APP/writing/contract.ts (MIT, see LICENSE).
export type Kind = 'article' | 'podcast'
export type Folder = { id: string; name: string; path: string; primary: boolean }
export type Options = {
  folders: Folder[]
  directory: string
  check: () => void
  confirm: (message: string, detail: string) => Promise<boolean>
  pickFolder?: (kind: string) => Promise<string | undefined>
  onDirty?: (dirty: boolean) => void
}

export type LibraryFile = { id: string; name: string; kind: Kind; parent: string; modified: number }
export type Directory = {
  id: string
  name: string
  kind: 'directory'
  children: LibraryNode[]
  count: number
  modified: number
  readonly: boolean
}
export type LibraryNode = LibraryFile | Directory
export type Mount = { id: string; name: string; path: string; kind: Kind; available: boolean; readonly: boolean; managed: boolean }
export type Library = { title: string; articles: Directory[]; podcasts: Directory[]; mounts: Mount[]; warnings: string[] }
export type DocumentRef = { id: string; revision: string }
export type Article = DocumentRef & { text: string; canIllustrate: boolean; readonly: boolean }
export type Document = Article | { id: string; audio: string; size: number; mime: string }
export type Attachment = { name: string; data: string }
export type SaveInput = DocumentRef & { text: string; images: Attachment[] }
export type SaveCopyInput = SaveInput & { name?: string; directory?: string }
export type CreateInput = { directory: string; name: string; text?: string }
export type Entry = {
  root: string
  file: string
  kind: Kind
  directory: boolean
  readonly: boolean
  managed: boolean
  // A missing drafts/ mount is shown immediately, created only on a confirmed write.
  virtual?: boolean
}

export const articleExt = /\.(md|markdown|mdx)$/i
export const audioTypes: Record<string, string> = {
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac', '.webm': 'audio/webm',
}
export const imageTypes: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.bmp': 'image/bmp',
}
export const MB = 1024 * 1024
export const textLimit = 16 * MB
export const imageLimit = 24 * MB

export function articleName(input: string) {
  if (typeof input !== 'string') throw new Error('请输入文章名称。')
  const name = input.trim().replace(/\.(md|markdown|mdx)$/i, '').trim()
  if (!name) throw new Error('请输入文章名称。')
  if (/^\.|\.$|[<>:"/\\|?*\x00-\x1f]/.test(name)) throw new Error('文件名不能以点开头或结尾，也不能包含路径或特殊字符。')
  if (Buffer.byteLength(name + '.md') > 255) throw new Error('文件名过长，请缩短名称。')
  return name
}
export function checkText(text: string) {
  if (typeof text !== 'string' || text.includes('\0') || Buffer.byteLength(text) > textLimit) {
    throw new Error('请选择不超过 16 MB 的 UTF-8 Markdown 文件。')
  }
}
export const message = (error: unknown) => error instanceof Error ? error.message : String(error)
