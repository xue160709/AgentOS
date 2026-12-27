import { randomUUID } from 'node:crypto'
import type { LiveRequest, LiveUpdate, LiveWatch, LiveWorkspace } from '../../src/live/contract'
import type { VoiceCommandExecutionResult, VoiceCommandRequestEvent } from '../../src/desktop-types'
import type { LiveCall } from './transport'

type ToolHost = {
  inspect: (request: LiveRequest) => void
  update: (event: LiveUpdate) => void
  reply: (call: LiveCall, response: object) => void
  submit: (request: VoiceCommandRequestEvent) => boolean
  abandon: (requestId: string) => void
  completed: (phase: LiveWorkspace['phase']) => void
}
type Pending = {
  call: LiveCall
  token: string
  snapshot?: LiveWorkspace
  executing?: boolean
  cancelled?: boolean
}

/** 一个通话只持有一个待确认动作，令牌由本机签发，不接受模型返回的批准或目标 ID。 */
export class LiveTools {
  private pending?: Pending
  private expiry?: ReturnType<typeof setTimeout>
  private watch?: ReturnType<typeof setInterval>
  private pollId?: string
  private origin?: LiveWorkspace
  private watched?: LiveWatch
  private lastContext = ''
  constructor(private host: ToolHost, private enabled: boolean) {}

  start() {
    if (!this.enabled) return
    this.poll()
    this.watch = setInterval(() => this.poll(), 2000)
  }

  private poll() {
    this.pollId = randomUUID()
    this.host.inspect({ type: 'inspect', id: this.pollId, watch: this.watched })
  }

  call(call: LiveCall) {
    if (!this.enabled || this.pending || !this.origin) {
      this.host.reply(call, { error: !this.enabled ? 'not_authorized' : this.pending ? 'busy' : 'no_workspace' })
      return
    }
    const token = randomUUID()
    this.pending = { call, token }
    this.expiry = setTimeout(() => this.finish({ error: 'expired' }), 45_000)
    this.host.inspect({ type: 'inspect', id: token, tool: call.name })
  }

  receive(id: string, state: LiveWorkspace) {
    if (!this.enabled || !state?.projectId || !id) return
    if (id === this.pollId) {
      this.pollId = undefined
      this.origin ??= state
      if (state.projectId !== this.origin.projectId) {
        this.publish({ ...this.origin, phase: 'idle', thread: '', backend: '', project: '' })
        if (this.pending && !this.pending.executing) this.finish({ error: 'workspace_changed' })
        return
      }
      this.publish(state)
      const task = this.watched
      const tracked = state.tracked
      if (task && tracked && (!task.threadId || task.threadId === tracked.threadId) &&
          (!task.questionId || task.questionId === tracked.questionId)) {
        task.threadId = tracked.threadId
        task.questionId = tracked.questionId
        if (['done', 'cancelled', 'error'].includes(tracked.phase)) {
          this.watched = undefined
          this.host.completed(tracked.phase)
        }
      }
      return
    }
    const p = this.pending
    if (!p || p.token !== id || p.snapshot) return
    if (state.projectId !== this.origin?.projectId) return this.finish({ error: 'workspace_changed' })
    this.publish(state)
    const tool = p.call.name
    if (tool === 'get_bot_count') {
      const counts = state.botCounts
      if (!counts || ![counts.active, counts.archived].every(n => Number.isSafeInteger(n) && n >= 0)) {
        return this.finish({ error: 'unavailable' })
      }
      return this.finish({ active: counts.active, archived: counts.archived })
    }
    if (tool === 'get_agent_status') return this.finish({ status: state.phase, backend: state.backend })
    if (tool === 'get_current_context') {
      const { project, thread, page, backend, phase } = state
      return this.finish({ project, thread, page, backend, phase })
    }
    const content = tool === 'get_conversation_summary' || tool === 'get_task_result' ? state.excerpt : p.call.text
    if (!content) return this.finish({ error: 'nothing_available', status: state.phase })
    p.snapshot = state
    // 界面命令直接交给主窗口，具体动作仍由原有命令权限和目标校验决定。
    if (tool === 'execute_ui_command') return this.execute(p)
    this.host.update({ type: 'proposal', token: id, tool, content,
      target: [state.project, state.thread, state.backend].filter(Boolean).join(' · ') })
  }

  private publish({ project, thread, backend, phase }: LiveWorkspace) {
    const context = { project, thread, backend, phase }
    const key = JSON.stringify(context)
    if (key === this.lastContext) return
    this.lastContext = key
    this.host.update({ type: 'context', ...context })
  }

  decide(token: string, approve: boolean) {
    const p = this.pending
    if (!p?.snapshot || p.executing || p.token !== token) return
    if (!approve) return this.finish({ error: 'declined' })
    if (p.call.name === 'get_conversation_summary' || p.call.name === 'get_task_result') {
      return this.finish({ excerpt: p.snapshot.excerpt })
    }
    this.execute(p)
  }

  private execute(p: Pending) {
    const token = p.token
    p.executing = true
    clearTimeout(this.expiry)
    this.host.update({ type: 'executing', requestId: token })
    // 二次核对在主窗口的 VoiceCommandSession 内进行，与本机听写的锚点独立。
    if (!this.host.submit({
      source: 'voice-window', id: token, captureId: token, live: true,
      mode: p.call.name === 'execute_ui_command' ? 'command' : 'chat', utterance: p.call.text,
    })) this.finish({ error: 'unavailable' })
  }

  result(result: VoiceCommandExecutionResult) {
    const p = this.pending
    if (!p?.executing || result.id !== p.token) return
    if (result.status === 'needs_confirmation' || result.status === 'needs_clarification') {
      if (p.cancelled) this.host.abandon(p.token)
      return
    }
    const submitted = p.call.name === 'dispatch_agent_task' && result.status === 'success'
    if (submitted && p.snapshot) {
      this.watched = {
        projectId: p.snapshot.projectId, threadId: p.snapshot.threadId,
        previousQuestion: p.snapshot.questionId, prompt: p.call.text,
      }
      this.poll()
    }
    // 原命令回执仅在本机展示，不把引用的文件名或用户正文回传。
    this.host.update({ type: 'notice', message: result.message })
    this.finish({ status: submitted ? 'submitted' : result.status })
  }

  cancel(ids: string[]) {
    const p = this.pending
    if (!p || !ids.includes(p.call.id)) return
    p.cancelled = true
    if (p.executing) this.host.abandon(p.token)
    else this.finish({})
  }

  private finish(response: object) {
    const p = this.pending
    this.pending = undefined
    clearTimeout(this.expiry)
    if (!p) return
    this.host.update({ type: 'dismiss' })
    if (!p.cancelled) this.host.reply(p.call, response)
  }

  close() {
    clearInterval(this.watch)
    clearTimeout(this.expiry)
    const p = this.pending
    this.pending = undefined
    if (p?.executing) this.host.abandon(p.token)
  }
}
