import { CodexChildTurns } from './child-turns'
import { projectTool } from './project-tool'
import { libraryTool } from './library-tool'
import { reportUsage } from '../../activity/usage'
import { Timeline, type Fields, blocks, fields, outputText, preview, stringOf } from '../timeline'
import type { AgentBackendTurnContext } from '../types'

type Reason = { id: string; text: string; summary: boolean; part?: number }
type Stream = {
  completed: Set<string>
  messages: Map<string, string>
  reasons: Map<string, Reason>
  tools: Map<string, { name: string; input: Fields; output: string }>
  answer: string
  answerId?: string
}
const toolNames: Record<string, string> = {
  commandExecution: 'Bash', fileChange: 'Edit', mcpToolCall: 'MCP', dynamicToolCall: 'Tool',
  webSearch: 'WebSearch', imageView: 'View', imageGeneration: 'Image',
}
const joinText = (value: unknown) => Array.isArray(value) ? value.map(stringOf).join('\n') : stringOf(value)

export class CodexTimeline {
  private readonly timeline: Timeline
  private readonly children = new CodexChildTurns()

  promptSignal(threadId: unknown) { return this.children.signal(threadId) }
  private readonly streams = new Map<string, Stream>()
  private sequence = 0
  constructor(private readonly context: AgentBackendTurnContext) { this.timeline = new Timeline(context) }

  get result() { return this.streams.get('')?.answer ?? '' }

  get finalBlockId() { return this.streams.get('')?.answerId }

  /** 子代理有自己的轮次，只能通过已登记的父子关系进入根对话。 */
  belongsToTurn(rec: Fields, root: string, turnId: string, method?: string) {
    const thread = rec.threadId
    if (method === 'thread/started' && thread !== undefined && thread !== root) {
      const child = fields(rec.thread)
      const parent = stringOf(child.parentThreadId)
      return thread === child.id && !!parent && (parent === root || this.children.live(parent))
        && (rec.turnId === undefined || rec.turnId === turnId)
    }
    if (thread !== undefined && thread !== root) return typeof thread === 'string' && this.children.matches(thread, rec, method)
    return [rec.turnId, fields(rec.turn).id].every(id => id === undefined || id === turnId)
  }

  private stream(id: string) {
    let stream = this.streams.get(id)
    if (!stream) {
      stream = { completed: new Set(), messages: new Map(), reasons: new Map(), tools: new Map(), answer: '' }
      this.streams.set(id, stream)
    }
    return stream
  }

  private closeReason(agent: string, key: string, durationMs?: number) {
    const stream = this.stream(agent)
    const reason = stream.reasons.get(key)
    if (!reason) return
    stream.reasons.delete(key)
    this.timeline.step(agent, { type: 'thinking_done', requestId: this.context.requestId, thinkingId: reason.id, durationMs })
  }

  private reasoning(agent: string, key: string, text: string, summary: boolean, snapshot = false, part?: number) {
    const { requestId } = this.context
    const stream = this.stream(agent)
    let reason = stream.reasons.get(key)
    if (reason && reason.summary !== summary) {
      if (reason.text && snapshot) return
      if (reason.text) this.closeReason(agent, key)
      reason = stream.reasons.get(key)
    }
    if (!reason || reason.summary !== summary) {
      reason = { id: reason?.id ?? 'reason-' + ++this.sequence, text: '', summary }
      stream.reasons.set(key, reason)
      this.timeline.step(agent, { type: 'thinking_start', requestId, thinkingId: reason.id, title: 'Think', summary })
    }
    const separator = reason.text && part !== undefined && reason.part !== undefined && part !== reason.part ? '\n' : ''
    if (part !== undefined) reason.part = part
    const delta = snapshot ? (text.startsWith(reason.text) ? text.slice(reason.text.length) : '') : separator + text
    if (!delta) return
    reason.text += delta
    this.timeline.step(agent, { type: 'thinking_delta', requestId, thinkingId: reason.id, text: delta })
  }

  private message(agent: string, key: string, text: string, snapshot: boolean) {
    const stream = this.stream(agent)
    const previous = stream.messages.get(key) ?? ''
    const delta = snapshot ? (text.startsWith(previous) ? text.slice(previous.length) : '') : text
    if (!delta) return
    const content = previous + delta
    stream.messages.set(key, content)
    if (!previous || stream.answerId === key) {
      stream.answerId = key
      stream.answer = content
    }
    this.timeline.step(agent, { type: 'assistant_delta', requestId: this.context.requestId,
      messageId: this.context.assistantMessageId, blockId: key, text: delta })
  }

  // 返回 true 仅表示主线程仍需宿主处理的控制事件；子线程结束绝不能关闭主请求。
  handle(method: string, rec: Fields, root: string): boolean {
    const thread = fields(rec.thread)
    const threadId = stringOf(rec.threadId)
    const agent = threadId && threadId !== root ? threadId : ''
    const { requestId } = this.context
    if (method === 'thread/started') {
      const parent = stringOf(thread.parentThreadId)
      const id = stringOf(thread.id)
      if (id && id !== root && parent && (parent === root || this.children.live(parent))) {
        this.children.register(id, parent === root ? '' : parent)
        this.timeline.agent(id, { title: stringOf(thread.agentNickname) || stringOf(thread.agentRole) }, parent === root ? undefined : parent)
      }
      return false
    }
    if (agent && !this.timeline.has(agent)) return false
    if (method === 'thread/closed' && agent) this.children.finish(agent)
    if (method === 'thread/tokenUsage/updated') {
      reportUsage(this.context.reportUsage, 'codex', fields(rec.tokenUsage).total, threadId || root,
        'total', this.context.modelPick?.anthropicModel ?? '', true)
      return false
    }
    const stream = this.stream(agent)
    const item = fields(rec.item)
    const type = stringOf(item.type)
    const key = stringOf(item.id) || stringOf(rec.itemId)
    const complete = method === 'item/completed'
    if (method === 'turn/completed' || (method === 'error' && !rec.willRetry)) {
      const turn = fields(rec.turn)
      if (turn.status === 'completed') {
        // 部分版本只在终态给出完整条目。补齐未完成的条目，已确认的工具不能再次触发宿主回调。
        for (const entry of blocks(turn.items)) {
          const id = stringOf(entry.id)
          if (entry.type === 'agentMessage') {
            const key = id || 'answer'
            const text = stringOf(entry.text)
            this.message(agent, key, text, true)
            // The completed list fixes the order even when every byte has
            // already streamed and the last delta belonged to another item.
            const content = text || stream.messages.get(key)
            if (content?.trim()) {
              stream.answerId = key
              stream.answer = content
            }
          } else if (id && !stream.completed.has(id)) this.handle('item/completed', { threadId, item: entry }, root)
        }
        for (const reasonKey of stream.reasons.keys()) this.closeReason(agent, reasonKey)
      }
      if (!agent) return true
      this.children.finish(agent)
      this.timeline.agent(agent, {
        status: turn.status === 'completed' ? 'done' : turn.status === 'interrupted' ? 'cancelled' : 'error',
        result: stringOf(fields(turn.error ?? rec.error).message) || undefined,
      })
      return false
    }
    if (method === 'item/agentMessage/delta' || method === 'agentMessage/delta') {
      this.message(agent, key || 'answer', stringOf(rec.delta ?? rec.text), false)
    } else if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta' || method === 'reasoning/delta') {
      const part = rec.summaryIndex ?? rec.contentIndex
      this.reasoning(agent, key || 'legacy', stringOf(rec.delta ?? rec.text), method === 'item/reasoning/summaryTextDelta',
        false, typeof part === 'number' ? part : undefined)
    } else if (method === 'item/commandExecution/outputDelta' || method === 'item/fileChange/outputDelta') {
      const tool = stream.tools.get(key)
      if (tool && tool.output.length <= 32768) {
        tool.output = preview(tool.output + stringOf(rec.delta))
        this.timeline.step(agent, { type: 'tool_update', requestId, toolUseId: key, output: tool.output })
      }
    } else if (complete || method === 'item/started') {
      if (key && stream.completed.has(key)) return false
      if (complete && key) stream.completed.add(key)
      if (type !== 'reasoning') this.closeReason(agent, 'legacy')
      // The host already publishes the consulted source labels. Do not save
      // the dynamic tool's raw queries or returned passages as a second copy.
      if (type === 'dynamicToolCall' && (item.tool === libraryTool.name || item.tool === projectTool.name)) return false
      if (type === 'agentMessage') {
        if (complete) this.message(agent, key || 'answer', stringOf(item.text), true)
      } else if (type === 'reasoning') {
        const summary = joinText(item.summary)
        const text = summary || joinText(item.content)
        if (!complete || text || !stream.reasons.has(key)) this.reasoning(agent, key, text, Boolean(summary) || !text, true)
        if (complete) this.closeReason(agent, key, typeof item.completedAtMs === 'number' && typeof item.startedAtMs === 'number'
          ? Math.max(0, item.completedAtMs - item.startedAtMs) : undefined)
      } else if (type === 'subAgentActivity') {
        const id = stringOf(item.agentThreadId)
        const title = stringOf(item.agentPath).split('/').pop()
        if (id && id !== root && id !== agent) {
          const status = item.kind === 'completed' ? 'done' : item.kind === 'failed' ? 'error'
            : item.kind === 'cancelled' ? 'cancelled' : undefined
          this.children.register(id, agent)
          if (status) this.children.finish(id)
          this.timeline.agent(id, { title, status }, agent)
        }
      } else if (type === 'collabAgentToolCall') {
        const states = fields(item.agentsStates)
        const ids = new Set([...(Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds.map(stringOf) : []), ...Object.keys(states)])
        for (const id of ids) {
          if (!id || id === root || id === agent) continue
          const state = fields(states[id])
          const result = stringOf(state.message)
          const spawn = item.tool === 'spawnAgent' || item.tool === 'spawn'
          const status = state.status === 'completed' ? 'done' : state.status === 'errored' || state.status === 'failed' ? 'error'
            : state.status === 'shutdown' ? 'cancelled' : undefined
          const restart = item.tool === 'sendInput' || item.tool === 'resumeAgent'
          if (this.children.register(id, agent, restart && !status)) {
            this.timeline.restart(id)
            this.streams.delete(id)
          }
          if (status) this.children.finish(id)
          this.timeline.agent(id, { task: spawn ? preview(item.prompt) : undefined, status,
            ...(!this.stream(id).answer && result ? { result: preview(result), summaryOnly: true } : {}),
          }, spawn ? agent : undefined)
        }
        if (item.status === 'failed' && !ids.size) this.timeline.step(agent, { type: 'tool_done', requestId, toolUseId: key,
          name: stringOf(item.tool) || 'Agent', status: 'error', output: outputText(item.error) })
      } else if (Object.prototype.hasOwnProperty.call(toolNames, type) && key) {
        const previous = stream.tools.get(key)
        const name = previous?.name || (type === 'mcpToolCall' && item.server ? 'mcp__' + item.server + '__' + item.tool
          : stringOf(item.tool) || toolNames[type])
        if (!previous) {
          const input = item.command ?? item.arguments ?? item.changes ?? item.query ?? item.path ?? item.prompt
          this.context.notifyBeforeTool(key, name, item)
          stream.tools.set(key, { name, input: item, output: '' })
          this.timeline.step(agent, { type: 'tool_start', requestId, toolUseId: key, name, inputPreview: preview(input) })
        }
        if (complete) {
          const status = item.status === 'declined' || item.status === 'denied' ? 'denied'
            : item.status === 'cancelled' ? 'cancelled'
            : item.status === 'failed' || item.status === 'error' || item.success === false || fields(item.result).isError
              || (typeof item.exitCode === 'number' && item.exitCode !== 0) ? 'error' : 'done'
          const output = outputText(item.aggregatedOutput || item.output || item.error || item.result || item.contentItems || item.action) || previous?.output
          this.context.notifyAfterTool(key, name, { ...previous?.input, ...item }, status === 'done', type === 'fileChange')
          this.timeline.step(agent, { type: 'tool_done', requestId, toolUseId: key, status, output,
            durationMs: typeof item.durationMs === 'number' ? item.durationMs : undefined,
            detail: typeof item.exitCode === 'number' ? 'exit ' + item.exitCode : undefined })
          stream.tools.delete(key)
        }
      }
    }
    return !agent && method === 'turn/diff/updated'
  }
}
