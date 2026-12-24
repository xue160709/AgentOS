import { discussionHistory, MAX_SHARED_CHARS, MAX_SHARED_MESSAGES } from './discussion-context'
import type { ChatMessageItem, TranscriptItem } from './components/types'

export const HANDOFF_MAX_MESSAGES = MAX_SHARED_MESSAGES
export const HANDOFF_MAX_CHARS = MAX_SHARED_CHARS

// Main-session handoff may refer to earlier file names. Never copy file contents.
function hostBody(message: ChatMessageItem) {
  const attachments = message.attachments?.length
    ? `\n附件：${message.attachments.map((item) => `${item.name} (${item.kind})`).join(', ')}`
    : ''
  return message.content.trim() + attachments
}

/**
 * 构造跨模型/跨后端切换或开启新 session 时的精简历史上下文原文。
 * 供渲染进程（ChatPage）与主进程（ProjectChatBroker / RuntimeChatBroker）共用，
 * 避免通过 setThreadModel 预先清空 sessionId 后，下一条消息因 modelPick 已相同而遗漏历史交接。
 */
export function buildHandoffContext(items: TranscriptItem[]): string | undefined {
  // Reserve space for the last successful private digest before packing subsequent
  // discussion. Slicing the serialized result can lose speakers or break JSON.
  let prefix = ''
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (
      item.type !== 'context_compaction' ||
      item.status !== 'done' ||
      !item.summary ||
      !item.id.startsWith('handoff-')
    )
      continue
    const digest = item.summary.slice(0, HANDOFF_MAX_CHARS / 2).replace(/[\uD800-\uDBFF]$/, '')
    prefix = '此前对话的交接摘要：\n' + digest + '\n\n'
    items = items.slice(i + 1)
    break
  }

  const room = HANDOFF_MAX_CHARS - prefix.length
  const discussion = discussionHistory(items, room, hostBody)
  if (discussion) return prefix + discussion
  const messages = items
    .filter(
      (item): item is ChatMessageItem => item.type === 'message' && !item.group && Boolean(item.content.trim()),
    )
    .slice(-HANDOFF_MAX_MESSAGES)
  if (!messages.length) return prefix || undefined

  const lines = messages.map((m) => `${m.role === 'user' ? '用户' : '助手'}：${hostBody(m)}`)
  const omitted =
    messages.length < items.filter((item) => item.type === 'message').length ? ['较早的对话内容已省略。', ''] : []
  const text = [
    '以下是当前 thread 的精简历史上下文，用于在新模型 session 中延续对话。',
    '',
    ...omitted,
    ...lines,
  ].join('\n')
  const note = '（历史上下文已按长度截断。）\n'
  return prefix + (text.length > room ? note + text.slice(note.length - room).replace(/^[\uDC00-\uDFFF]/, '') : text)
}
