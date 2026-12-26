import { normalizeProjectChatRelativePath, type ProjectChatResult } from './project-chat-contract'
import type { LibraryRef } from './library-contract'

// 仅保存可按当前权限重新解析的来源。粘贴内容和系统文件选择器没有可复用的授权。
export type DraftReference =
  | { kind: 'library'; ref: LibraryRef }
  | { kind: 'file'; relativePath: string; folderId?: string }
  | { kind: 'chat'; source: string; messages: string[]; single: boolean }
  | { kind: 'reselect' }

export type ComposerDraft = { version: string; text: string; references: DraftReference[] }
export type DraftRequest = { threadId?: string } & (
  | { op: 'read' }
  | { op: 'save'; draft: ComposerDraft }
  | { op: 'clear'; version: string }
)
export type DraftResult = ProjectChatResult<ComposerDraft | null>
export type DraftPort = (input: DraftRequest) => Promise<DraftResult | undefined>

function record(raw: unknown, fields: string[]): raw is Record<string, unknown> {
  return !!raw && typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw).every(key => fields.includes(key))
}
function id(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= 512 && !value.includes('\0')
}
function reference(raw: unknown): raw is DraftReference {
  if (record(raw, ['kind']) && raw.kind === 'reselect') return true
  if (record(raw, ['kind', 'ref']) && raw.kind === 'library') {
    return record(raw.ref, ['kind', 'id']) && (raw.ref.kind === 'document' || raw.ref.kind === 'group')
      && typeof raw.ref.id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(raw.ref.id)
  }
  if (record(raw, ['kind', 'relativePath', 'folderId']) && raw.kind === 'file') {
    return typeof raw.relativePath === 'string' && raw.relativePath.length <= 4096 &&
      normalizeProjectChatRelativePath(raw.relativePath) === raw.relativePath && (raw.folderId === undefined || id(raw.folderId))
  }
  return record(raw, ['kind', 'source', 'messages', 'single']) && raw.kind === 'chat' && id(raw.source) &&
    typeof raw.single === 'boolean' && Array.isArray(raw.messages) && raw.messages.length > 0 &&
    raw.messages.length <= (raw.single ? 1 : 18) && raw.messages.every(id)
}
export function isComposerDraft(raw: unknown): raw is ComposerDraft {
  return record(raw, ['version', 'text', 'references']) && id(raw.version) && typeof raw.text === 'string' &&
    raw.text.length <= 100_000 && Array.isArray(raw.references) && raw.references.length <= 8 && raw.references.every(reference)
}
export function parseDraftRequest(raw: unknown): DraftRequest | null {
  if (!record(raw, ['op', 'threadId', 'draft', 'version']) || (raw.threadId !== undefined && !id(raw.threadId))) return null
  const target = raw.threadId === undefined ? {} : { threadId: raw.threadId }
  if (raw.op === 'read' && !('draft' in raw) && !('version' in raw)) return { op: 'read', ...target }
  if (raw.op === 'save' && isComposerDraft(raw.draft) && !('version' in raw)) return { op: 'save', ...target, draft: raw.draft }
  if (raw.op === 'clear' && id(raw.version) && !('draft' in raw)) return { op: 'clear', ...target, version: raw.version }
  return null
}
