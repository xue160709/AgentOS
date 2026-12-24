import { reportUsage } from '../../activity/usage'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { blocks, fields, preview, stringOf, Timeline, type Fields } from '../timeline'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Launch = {
  title: string
  task: string
  child?: string
  seen: Set<number>
  result?: string
  lastText?: string
  failed?: boolean
}
const generated = (id: string) => path.join(id, '.system_generated')
function decode(value: unknown) {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) as unknown } catch { return value }
}

// ACP 的 invoke_subagent 成功仅表示派发成功。只跟随本次会话新增的描述文件，
// 双向校验工作区、父会话和任务；不跟随模型返回的路径，也不扫描其他会话。
export class AgySubagents {
  private readonly launches = new Map<string, Launch>()
  private readonly existing = new Set<string>()
  private timer?: ReturnType<typeof setInterval>
  private reading?: Promise<void>
  private root = ''
  private workspace = ''

  constructor(private readonly timeline: Timeline, private readonly session: string,
    private readonly signal: AbortSignal, private readonly brain = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain')) {}

  async prepare(cwd: string, resumed: boolean) {
    if (!uuid.test(this.session)) return
    try {
      this.workspace = await fs.realpath(cwd)
      this.root = await fs.realpath(this.brain)
      if (resumed) {
        for (const name of await this.names()) this.existing.add(name)
      }
    } catch { this.root = '' }
  }

  private async names() {
    const dir = path.join(this.root, generated(this.session), 'subagents')
    try {
      if (await fs.realpath(dir) !== dir) return []
      return (await fs.readdir(dir)).filter(n => n.endsWith('.json') && uuid.test(n.slice(0, -5)))
    } catch { return [] }
  }

  private async read(relative: string, limit: number) {
    const file = path.join(this.root, relative)
    if (await fs.realpath(file) !== file) return ''
    const stat = await fs.stat(file)
    if (!stat.isFile() || stat.size > limit) return ''
    return fs.readFile(file, 'utf8')
  }

  start(id: string, input: Fields) {
    if (this.signal.aborted) return
    const title = preview(input.Role ?? input.role ?? input.TypeName, 256)
    const task = preview(input.Prompt ?? input.prompt)
    const current = this.launches.get(id)
    if (current && (current.child || (current.title === title && current.task === task))) return
    this.launches.set(id, { title, task, seen: new Set() })
    this.timeline.agent(id, { status: 'running', title, task })
    if (this.root && !this.timer) this.timer = setInterval(() => this.refresh(), 950)
  }

  settle(id: string, failed: boolean, result: string) {
    const launch = this.launches.get(id)
    if (!launch || this.signal.aborted) return
    launch.failed = failed
    if (failed) this.timeline.agent(id, { status: 'error', result })
    // 1.6.3 的成功回执仅确认已派发，不能当成子任务输出。
  }

  private refresh() {
    if (!this.root || this.signal.aborted || !this.launches.size || this.reading) return
    this.reading = this.sync().catch(() => undefined).finally(() => { this.reading = undefined })
  }

  private async sync() {
    const names = (await this.names()).filter(name => !this.existing.has(name))
    for (const name of names) {
      if (this.signal.aborted) return
      try {
        const descriptor = fields(JSON.parse(await this.read(path.join(generated(this.session), 'subagents', name), 65536)))
        const id = name.slice(0, -5)
        if (descriptor.conversationId !== id || !Array.isArray(descriptor.workspaceUris)) continue
        const workspaces = await Promise.all(descriptor.workspaceUris.map(uri => fs.realpath(fileURLToPath(uri))))
        if (!workspaces.includes(this.workspace)) continue
        const title = stringOf(fields(descriptor.subagentDescriptor).role)
        const log = await this.read(path.join(generated(id), 'logs', 'transcript.jsonl'), 8 * 1024 * 1024)
        const steps = log.split('\n').filter(Boolean).map(line => fields(JSON.parse(line)))
        const first = steps[0]
        if (first?.source !== 'SYSTEM' || first.type !== 'SYSTEM_MESSAGE') continue
        const envelope = stringOf(first.content)
        const header = envelope.match(/^\[Message\][^\n]*?\bsender=([^\s]+)[^\n]*?\bcontent=([\s\S]*?)\s*<\/SYSTEM_MESSAGE>\s*$/m)
        if (!header || header[1] !== this.session) continue
        const task = preview(header[2].trim())
        const matches = [...this.launches].filter(([, launch]) => !launch.failed &&
          (launch.child ? launch.child === id : launch.title === title && launch.task && task === launch.task.trim()))
        if (matches.length !== 1) continue
        const [callId, launch] = matches[0]
        launch.child = id
        if (!this.signal.aborted) this.replay(callId, launch, steps)
      } catch { /* 写入中的 JSONL 或版本差异不能中断主回复。 */ }
    }
  }

  private replay(id: string, launch: Launch, steps: Fields[]) {
    const { requestId, assistantMessageId } = this.timeline.context
    const pending: { toolUseId: string; message?: string }[] = []
    for (const step of steps) {
      if (step.source !== 'MODEL' || typeof step.step_index !== 'number') continue
      const index = step.step_index
      const seen = launch.seen.has(index)
      const key = 'step-' + index
      if (step.type === 'PLANNER_RESPONSE') {
        if (step.status && step.status !== 'DONE') continue
        if (!seen && launch.child) {
          reportUsage(this.timeline.context.reportUsage, 'antigravity', step, launch.child,
            String(index), stringOf(step.model))
        }
        if (!seen && stringOf(step.thinking)) {
          this.timeline.step(id, { type: 'thinking_start', requestId, thinkingId: key, title: 'Think' })
          this.timeline.step(id, { type: 'thinking_delta', requestId, thinkingId: key, text: preview(step.thinking) })
          this.timeline.step(id, { type: 'thinking_done', requestId, thinkingId: key })
        }
        const content = preview(stringOf(step.content)).trim()
        if (!seen && content && content !== launch.lastText) {
          launch.lastText = content
          if (!blocks(step.tool_calls).length) launch.result = content
          this.timeline.step(id, { type: 'assistant_delta', requestId, messageId: assistantMessageId, blockId: key, text: content })
        }
        for (const [i, call] of blocks(step.tool_calls).entries()) {
          const args = Object.fromEntries(Object.entries(fields(call.args)).map(([k, v]) => [k, decode(v)]))
          const message = call.name === 'send_message' && args.Recipient === this.session ? preview(args.Message) : undefined
          const toolUseId = key + '-' + i
          pending.push({ toolUseId, message })
          if (!seen && !message) this.timeline.step(id, { type: 'tool_start', requestId, toolUseId,
            name: stringOf(call.name) || 'Tool', inputPreview: preview(args) })
        }
      } else if (step.type === 'GENERIC') {
        const call = pending.shift()
        if (!call || seen || !['DONE','FAILED','ERROR','CANCELLED'].includes(stringOf(step.status))) continue
        if (call.message && step.status === 'DONE') {
          launch.result = call.message
          if (call.message !== launch.lastText) this.timeline.step(id, {
            type: 'assistant_delta', requestId, messageId: assistantMessageId, blockId: key, text: call.message,
          })
          launch.lastText = call.message
        } else {
          this.timeline.step(id, { type: 'tool_done', requestId, toolUseId: call.toolUseId,
            status: step.status === 'DONE' ? 'done' : step.status === 'CANCELLED' ? 'cancelled' : 'error',
            output: preview(stringOf(step.content).replace(/^(?:(?:Created|Completed) At: [^\n]+\n){1,2}/, '')) })
        }
      }
      launch.seen.add(index)
    }
  }

  async finish() {
    this.stop()
    await this.reading
    // CLI 写日志可能晚于 ACP 回包，仅在确有未匹配子任务时短暂补读。
    for (const wait of [0, 180, 420]) {
      if (this.signal.aborted || !this.root || !this.launches.size) break
      if (wait) await delay(wait, undefined, { signal: this.signal }).catch(() => undefined)
      this.refresh()
      await this.reading
      if ([...this.launches.values()].every(item => item.failed || item.result)) break
    }
    if (this.signal.aborted) return
    for (const [id, launch] of this.launches) {
      if (!launch.failed) this.timeline.agent(id, { status: launch.result ? 'done' : 'unavailable', result: launch.result })
    }
  }

  stop() { clearInterval(this.timer) }
}
