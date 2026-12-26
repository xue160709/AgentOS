// 资料库只保存本地链接。仅主窗口获得完整路径，聊天按 ID 申请本轮只读引用。
export type LibraryRef = { kind: 'group' | 'document'; id: string }
export type LibraryMention = LibraryRef & { name: string; detail: string }
export type LibraryTarget = { documentId: string; page?: number; line?: number; endLine?: number; revision?: string }
export type LibraryGroup = {
  id: string
  name: string
  description: string
  access: 'manual' | 'all' | 'projects'
  projectIds: string[]
}
export type LibrarySource = {
  id: string
  path: string
  name: string
  kind: 'folder' | 'file'
  groupIds: string[]
  addedAt: number
  status: 'ready' | 'missing' | 'denied' | 'partial'
}
export type LibraryDocument = {
  id: string
  name: string
  path: string
  sourceIds: string[]
  groupIds: string[]
  size: number
  modifiedAt: number
  revision: string
}
export type LibraryCatalog = {
  enabled: boolean
  groups: LibraryGroup[]
  sources: LibrarySource[]
  documents: LibraryDocument[]
}
export type LibrarySnapshot = LibraryCatalog & {
  projects: {id: string; name: string}[]
  progress: {done: number; total: number; failed: number}
}
export type LibraryEdit =
  | {op: 'enable'; enabled: boolean}
  | {op: 'saveGroup'; group: Omit<LibraryGroup,'id'> & {id?: string}}
  | {op: 'removeGroup'; id: string}
  | {op: 'add'; paths: string[]; groupIds: string[]}
  | {op: 'assign'; id: string; groupIds: string[]}
  | {op: 'remove'; id: string}
  | {op: 'relink'; id: string; path: string}
export type LibraryHit = LibraryTarget & {snippet: string}
export type LibraryPreview = {
  image?: string
  revision: string
  text: string
  page: number
  pageCount: number
  startLine: number
  lineCount: number
  truncated: boolean
  scanned: boolean
}
export interface LibraryApi {
  snapshot(refresh?: boolean): Promise<LibrarySnapshot>
  edit(change: LibraryEdit): Promise<LibrarySnapshot>
  pick(kind: 'file' | 'folder', single?: boolean): Promise<string[]>
  search(query: string, groupId?: string): Promise<LibraryHit[]>
  preview(target: LibraryTarget): Promise<LibraryPreview>
  reveal(id: string): Promise<void>
  mentions(projectId: string, query: string, refs?: LibraryRef[]): Promise<LibraryMention[]>
  describe(request: string, groupId: string, documentIds: string[]): Promise<string>
  cancelDescription(request: string): Promise<void>
  onChanged(listener: () => void): () => void
}
