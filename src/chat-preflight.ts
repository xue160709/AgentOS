import type { TranscriptItem } from './components/types'
import type { ClaudeChatAttachment } from './claude-chat-types'

// Store only display metadata in the workspace. The full payload is passed
// straight to the current turn, never copied into a second project's transcript.
export function attachmentMetadata({ id, kind, name, path, mimeType, size, preview, dataUrl }: ClaudeChatAttachment) {
  return { id, kind, name, path, mimeType, size, preview, dataUrl }
}

// Historical attachments are display metadata. Neither those bytes nor a
// one-turn library grant can be reconstructed by a text-only edit RPC.
export function editRequiresDraft(item: { group?: unknown; hadLibraryReferences?: boolean; attachments?: readonly unknown[] }) {
  return !!item.group || !!item.hadLibraryReferences || !!item.attachments?.length
}

export const changedEditHint = '对话记录已变更，原文已保留。请先复制修改的文字，核对最新记录后重新编辑。'

export type EditOrigin = { originalText: string; itemCount: number; tailId: string }

export function isEditOrigin(raw: unknown): raw is EditOrigin {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const fields = raw as Record<string, unknown>
  return Object.keys(fields).length === 3 && typeof fields.originalText === 'string' &&
    typeof fields.itemCount === 'number' && Number.isSafeInteger(fields.itemCount) && fields.itemCount > 0 &&
    typeof fields.tailId === 'string' && fields.tailId.length > 0
}

// Capture scalars before an asynchronous model check. Appended replies and
// other edits must survive even if the old question still has the same id.
export function guardEdit(items: readonly TranscriptItem[], messageId: string, visible?: EditOrigin) {
  const length = items.length
  const index = items.findIndex(item => item.id === messageId)
  const original = items[index]
  const text = original?.type === 'message' ? original.content : undefined
  const last = items.at(-1)
  const origin: EditOrigin = visible ?? { originalText: text ?? '', itemCount: length, tailId: last?.id ?? '' }
  const lastText = last?.type === 'message' ? last.content : undefined
  const matches = (latest: readonly TranscriptItem[]) => {
    const question = latest[index]
    const tail = latest.at(-1)
    return latest.length === origin.itemCount && tail?.id === origin.tailId &&
      (tail?.type === 'message' ? tail.content : undefined) === lastText &&
      question?.type === 'message' && question.id === messageId && question.content === origin.originalText
  }
  return { origin, matches }
}

export type AttachmentIssue = { name: string; reason: 'unsupportedImage' | 'attachmentLimit' | 'attachmentEmpty' }

// 和主进程附件解码限制一致。预检不能靠截断或丢弃附件“修复”请求。
export function attachmentIssue(files: ReadonlyArray<Omit<ClaudeChatAttachment, 'path'>>, supportsImages: boolean): AttachmentIssue | undefined {
  let total = 0
  for (const [index, file] of files.entries()) {
    const { name } = file
    if (file.kind === 'image' && !supportsImages) return { name, reason: 'unsupportedImage' }
    const content = file.kind === 'image' ? file.base64 : file.text
    if (!content) return { name, reason: 'attachmentEmpty' }
    const bytes = file.kind === 'image'
      ? Math.floor(content.replace(/=+$/, '').length * 3 / 4)
      : new TextEncoder().encode(content).length
    const size = Math.max(bytes, file.size)
    total += size
    if (index >= 8 || size > (file.kind === 'image' ? 5 * 1024 * 1024 : 512 * 1024) || total > 24 * 1024 * 1024) {
      return { name, reason: 'attachmentLimit' }
    }
  }
}

export function isCompactCommand(text: string): boolean {
  return /^\/compact(?:\s|$)/i.test(text.trim())
}
