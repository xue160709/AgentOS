import { createHash } from 'node:crypto'
import { preview } from '../agent-backends/timeline'

export const hash = (id: string) => createHash('sha256').update(id).digest('hex')

// 只比较已知原生会话内同一顺序的助手回复。正文不经由侧栏、缓存或消息日志传播。
export function replySignature(content: string) {
  return hash(preview(content, 256000).replace(/\r\n/g, '\n').trim())
}
