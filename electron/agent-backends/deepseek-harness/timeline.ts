import { reportUsage } from '../../activity/usage'
import { Timeline, blocks, fields, outputText, preview, stringOf, type Fields } from '../timeline'
import type { AgentBackendTurnContext } from '../types'

type Call = { name: string; input: Fields }

export class DeepSeekTimeline {
  private readonly timeline: Timeline
  private readonly calls = new Map<string, Call>()
  private readonly seen = new Set<string>()
  private readonly finished = new Set<string>()
  private readonly replies = new Map<string, string>()
  private readonly launches = new Map<string, Fields>()
  private sequence = 0
  ended = false
  failure = ''

  constructor(private readonly context: AgentBackendTurnContext, private readonly root: string) {
    this.timeline = new Timeline(context)
  }

  get result() { return this.replies.get(this.root) ?? '' }

  ownsSession(id: unknown) {
    return id === undefined || id === this.root ||
      (typeof id === 'string' && this.timeline.has(id) && !this.finished.has(id))
  }

  callInput(session: string, callId: string) {
    return this.calls.get((session || this.root) + ':' + callId)?.input
  }

  handle(method: string, rec: Fields) {
    const { requestId, assistantMessageId } = this.context
    // SDK 按会话广播。仅接受从本轮根会话明确派出的子树，不使用最近一次工具调用猜测关联。
    if (method === 'subagent.started' || method === 'subagent.finished') {
      const parent = stringOf(rec.parentSessionId)
      const child = stringOf(rec.childSessionId)
      if (!child || child === this.root || child === parent || (parent !== this.root && !this.timeline.has(parent))) return
      if (method === 'subagent.started' && this.finished.delete(child)) {
        this.timeline.restart(child)
        this.replies.delete(child)
      }
      if (method === 'subagent.finished') this.finished.add(child)
      const last = rec.lastAssistantMessage
      const result = stringOf(last) || blocks(fields(last).content ?? last).filter(b => b.type === 'text').map(b => stringOf(b.text)).join('')
      this.timeline.agent(child, method === 'subagent.started' ? { status: 'running' } : {
        status: rec.status === 'ok' || rec.status === 'completed' ? 'done' : rec.status === 'cancelled' ? 'cancelled' : 'error',
        result: outputText(rec.error) || (result && result !== this.replies.get(child) ? preview(result) : undefined),
      }, parent === this.root ? undefined : parent)
      return
    }
    const session = stringOf(rec.sessionId)
    const agent = session === this.root ? '' : session
    if (method !== 'session.event' || !session || (agent && !this.timeline.has(agent))) return
    const event = fields(rec.event)
    const data = fields(event.data)
    const message = fields(data.message)
    const key = session + ':' + event.seq
    if (typeof event.seq === 'number') {
      if (this.seen.has(key)) return
      this.seen.add(key)
    }
    if (typeof event.seq === 'number' && data.usage) {
      reportUsage(this.context.reportUsage, 'deepseek-harness', data.usage, session, String(event.seq),
        stringOf(fields(message.source).model) || this.context.modelPick?.anthropicModel || '')
    }
    if (event.type === 'subagent/catalog') {
      const id = stringOf(data.childId)
      if (!id || id === session || id === this.root) return
      const name = stringOf(data.name)
      const launch = this.launches.get(session + ':' + name)
      this.timeline.agent(id, { title: preview(data.label || name), task: preview(launch?.prompt) }, agent)
    } else if (event.type === 'subagent/descriptor' && agent) {
      this.timeline.agent(agent, { title: preview(data.label) })
    } else if (event.type === 'assistant/message') {
      // data.stream 是已经合并到 message 的回放片段，不能重复追加。
      const blockId = 'message-' + ++this.sequence
      let reply = ''
      for (const [index, block] of blocks(message.content).entries()) {
        const text = stringOf(block.text)
        if (!text) continue
        if (block.type === 'reasoning') {
          const thinkingId = blockId + '-' + index
          this.timeline.step(agent, { type: 'thinking_start', requestId, thinkingId, title: 'Think' })
          this.timeline.step(agent, { type: 'thinking_delta', requestId, thinkingId, text })
          const times = blocks(data.stream).filter(part => fields(part.chunk).index === index && typeof part.time === 'number')
          const durationMs = times.length > 1 ? Math.max(0, Number(times[times.length - 1].time) - Number(times[0].time)) : undefined
          this.timeline.step(agent, { type: 'thinking_done', requestId, thinkingId, durationMs })
        } else if (block.type === 'text') {
          reply += text
          this.timeline.step(agent, { type: 'assistant_delta', requestId, messageId: assistantMessageId,
            blockId: blockId + '-' + index, text })
        }
      }
      if (reply) this.replies.set(session, reply)
    } else if (event.type === 'tool/call') {
      const toolUseId = stringOf(data.callId)
      const name = stringOf(data.name)
      if (!toolUseId || !name) return
      let input = fields(data.arguments)
      if (typeof data.arguments === 'string') {
        try { input = fields(JSON.parse(data.arguments)) } catch { /* 不用残缺参数授权 */ }
      }
      this.calls.set(session + ':' + toolUseId, { name, input })
      if (name === 'subagent' && input.name) this.launches.set(session + ':' + stringOf(input.name), input)
      this.context.notifyBeforeTool(toolUseId, name, input)
      this.timeline.step(agent, { type: 'tool_start', requestId, toolUseId, name,
        inputPreview: preview(Object.keys(input).length ? input : data.arguments) })
    } else if (event.type === 'tool/result') {
      const toolUseId = stringOf(message.toolCallId ?? data.callId)
      if (!toolUseId) return
      const call = this.calls.get(session + ':' + toolUseId)
      if (call) this.context.notifyAfterTool(toolUseId, call.name, call.input, !message.isError)
      this.timeline.step(agent, { type: 'tool_done', requestId, toolUseId, status: message.isError ? 'error' : 'done',
        output: outputText(message.content) })
      this.calls.delete(session + ':' + toolUseId)
    } else if (event.type === 'turn/end') {
      const reason = fields(data.reason)
      const failure = stringOf(fields(reason.error).message)
      if (agent) {
        this.finished.add(agent)
        this.timeline.agent(agent, { status: reason.kind === 'completed' ? 'done' : reason.kind === 'cancelled' ? 'cancelled' : 'error',
          result: preview(failure) || undefined })
      } else {
        this.ended = true
        if (reason.kind !== 'completed') this.failure = failure || 'dsh 本轮未完成（' + reason.kind + '），请检查后重试。'
      }
    }
  }
}
