// Only IDs issued by the main process cross this boundary as file handles.
export type Kind = 'article' | 'podcast'
export type LibraryFile = { id: string; name: string; kind: Kind; parent: string; modified: number }
export type Directory = {
  readonly?: boolean
  id: string
  name: string
  kind: 'directory'
  children: LibraryNode[]
  count: number
  modified: number
}
export type LibraryNode = LibraryFile | Directory
export type Mount = { managed?: boolean; readonly?: boolean; id: string; name: string; path: string; kind: Kind; available: boolean }
export type Library = {
  title: string
  articles: Directory[]
  podcasts: Directory[]
  mounts: Mount[]
  warnings: string[]
}
export type DocumentRef = { id: string; revision: string }
export type Article = DocumentRef & { text: string; canIllustrate: boolean; readonly?: boolean }
export type Document = Article | { id: string; audio: string; size: number; mime: string }
export type Attachment = { name: string; data: string }
export type SaveInput = DocumentRef & { text: string; images: Attachment[] }
export type CreateInput = { directory: string; name: string; text?: string }
export type OpenLibrary = { library: Library; document?: Document; error?: string }
export type FormattedText = { html: string; text: string }
export type Category = string
export type Account = string
export type Capabilities = {
  accounts: {id: string; name: string}[]
  categories: string[]
  website?: string
  illustration: boolean
  setup: string
}
export type WechatInput = DocumentRef & {
  account: Account
  outro: boolean
  html: string
  title: string
  cover?: string
}
export type Illustration = {
  projectId: string
  phase: string
  summary?: string
  requestId: string
  threadId: string
}
export const AUDIO_SCHEME = 'writing-audio'

export type WritingAPI = {
  open: (id?: string) => Promise<OpenLibrary>
  read: (id: string) => Promise<Document>
  image: (id: string, source: string) => Promise<string>
  link: (id: string, source: string) => Promise<string>
  addFolder: (kind: Kind) => Promise<Library | null>
  removeFolder: (id: string) => Promise<Library>
  create: (input: CreateInput) => Promise<{ file: LibraryFile; article: Article }>
  save: (input: SaveInput) => Promise<Article>
  setDirty: (dirty: boolean) => Promise<void>
  copy: (content: FormattedText) => Promise<void>
  pdf: (id: string, payload: {html: string; title: string}) => Promise<boolean>
  saveCopy: (input: SaveInput & {name?: string; directory?: string}) => Promise<{file: LibraryFile; article: Article; library: Library}>
  drafts: () => Promise<Record<string, import('./ui/draft').Draft>>
  saveDraft: (id: string, draft: import('./ui/draft').Draft | null) => Promise<void>
  capabilities: () => Promise<Capabilities>
  audio: (id: string, offset: number, length: number) => Promise<{offset: number; base64: string; size: number; mime: string}>
  openExternal: (url: string) => Promise<void>
  openProjectWindow: (projectId: string) => Promise<void>
  draft: (input: WechatInput) => Promise<string>
  publish: (file: DocumentRef, category: Category) => Promise<{ fileName: string; commit: string }>
  illustrate: (file: DocumentRef, instructions: string) => Promise<Illustration>
  progress: (id: string) => Promise<Illustration | null>
}
export function articleName(input: string) {
  const name = input.trim().replace(/\.md$/i, '').trim()
  if (!name) throw new Error('请输入文章名称。')
  if (/^\.|\.$|[<>:"/\\|?*\x00-\x1f]/.test(name))
    throw new Error('文件名不能以点开头或结尾，也不能包含路径或特殊字符。')
  if (new TextEncoder().encode(name + '.md').length > 255) throw new Error('文件名过长，请缩短名称。')
  return name
}

export function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    '',
  )
}
