import type { ClaudeChatAttachment } from './claude-chat-types'

// Store only display metadata in the workspace. The full payload is passed
// straight to the current turn, never copied into a second project's transcript.
export function attachmentMetadata({ id, kind, name, path, mimeType, size, preview, dataUrl }: ClaudeChatAttachment) {
  return { id, kind, name, path, mimeType, size, preview, dataUrl }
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
