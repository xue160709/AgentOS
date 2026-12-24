import type { ChatStepEvent, ClaudeChatEvent, SubagentEvent } from '../../src/claude-chat-types'

export type Fields = Record<string, unknown>
export function fields(input: unknown): Fields {
  return input && typeof input === 'object' && !Array.isArray(input) ? input as Fields : {}
}
export function stringOf(input: unknown): string {
  return typeof input === 'string' ? input : ''
}
export function blocks(input: unknown): Fields[] {
  return Array.isArray(input) ? input.map(fields) : []
}

// 工具快照可能包含凭据、二进制或大文件。只保存有界的可读文本，不把协议对象直接传给页面。
export const PREVIEW_LIMIT = 32768
export function preview(value: unknown, limit = PREVIEW_LIMIT): string {
  if (value == null) return ''
  const raw = typeof value === 'string' ? value : JSON.stringify(value, (key, item) => {
    if (/^(?:authorization|cookie|api[-_]?key|(?:access[-_]?|auth[-_]?|refresh[-_]?)?token|password|secret|private[-_]?key|base64|signature)$/i.test(key)) return '•••'
    return item
  }, 2) ?? ''
  const text = raw.slice(0, limit)
    // 同时覆盖文本日志、嵌在字符串里的 JSON 及被长度上限截断的字段。
    .replace(/((?:authorization|cookie)\\?["']?\s*[:=]\s*)[^\r\n]*/gi, '$1•••')
    .replace(/((?:api[-_]?key|(?:access[-_]?|auth[-_]?|refresh[-_]?)?token|password|secret|private[-_]?key)\\?["']?\s*[=:]\s*)(?:"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|\\["'][^\r\n]*|[^\s"',;]+)/gi, '$1•••')
    .replace(/\b(?:sk-[a-zA-Z0-9_-]{18,}|gh[pousr]_[a-zA-Z0-9]{20,})\b/g, '•••')
  return raw.length > limit ? text + '\n… [truncated]' : text
}

export function outputText(value: unknown): string {
  if (typeof value === 'string') return preview(value)
  if (Array.isArray(value)) {
    const text = blocks(value).map(block => {
      if (block.type === 'content') return outputText(block.content)
      if (block.type === 'diff') return [block.path, block.newText].filter(Boolean).join('\n')
      if (block.type === 'text' || !block.type) return stringOf(block.text)
      if (block.type === 'resource') return stringOf(fields(block.resource).text)
      return ''
    }).filter(Boolean).join('\n')
    return preview(text)
  }
  const record = fields(value)
  if (record.content) return outputText(record.content) || preview(record.structuredContent)
  if (record.type === 'image' || record.type === 'audio') return ''
  return preview(record.text ?? record.message ?? record.output ?? value)
}

type Patch = Omit<SubagentEvent, 'type' | 'requestId' | 'agentKey'>
export type TimelineContext = {
  requestId: string
  assistantMessageId: string
  emit: (event: ClaudeChatEvent) => void
  reportUsage?: (sample: import('../activity/usage').Sample) => void
}

// 每轮分配本地序号，避免向渲染进程暴露可复用的子会话 ID。只接收已建立归属的子流。
export class Timeline {
  private readonly keys = new Map<string, string>()
  private sequence = 0
  constructor(readonly context: TimelineContext) {}

  has(id: string) { return this.keys.has(id) }

  restart(id: string) { this.keys.delete(id) }

  agent(id: string, patch: Patch, parent?: string) {
    if (!id || (parent && !this.has(parent))) return
    const agentKey = this.keys.get(id) ?? String(++this.sequence)
    this.keys.set(id, agentKey)
    this.context.emit({
      type: 'subagent', requestId: this.context.requestId, agentKey,
      ...(parent ? { parentKey: this.keys.get(parent) } : {}), ...patch,
    })
  }

  step(id: string | undefined, step: ChatStepEvent) {
    if (!id) this.context.emit(step)
    else if (this.has(id)) this.agent(id, { step })
  }
}
