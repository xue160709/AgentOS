import { randomBytes } from 'node:crypto'
import { isInternalHome } from '../../src/bot-profiles'
import type { AnswerProjectPromptInput, ProjectChatInternalEvent, ProjectChatInternalSnapshot, ProjectChatOwnedPromptSnapshot } from '../../src/project-chat-contract'
import type { HomePluginTaskEvent } from '../../src/desktop-types'
import type { WxPrefs } from '../../src/weixin'

export type NoticeData = {
  prefs?: WxPrefs
  daily?: { day: string; done: number; failed: number; sent?: boolean }
  events?: string[]
}
type Pending = { prompt: ProjectChatOwnedPromptSnapshot; generation: number; expires: number }
const dayKey = (date: Date) => [date.getFullYear(), date.getMonth()+1, date.getDate()].join('-')

function hasBot(value: unknown) {
  return !!value && typeof value === 'object' && 'bot' in value && !!value.bot
}

// 项目标题与提问也可能来自历史 Bot 消息或复制的群聊。找不到原会话时不外发。
function noticeThread(snapshot: ProjectChatInternalSnapshot, threadId: string) {
  if (isInternalHome(snapshot.projectId) || snapshot.project.id !== snapshot.projectId) return
  const thread = snapshot.threads.find(t => t.id === threadId && t.projectId === snapshot.projectId)
  if (!thread || thread.bot) return
  const privateHistory = thread.chatState.items.some(item => {
    if (item.type !== 'message') return false
    const { group } = item
    return !!item.bot || hasBot(group?.host) || hasBot(group?.speaker) || group?.members.some(hasBot)
  })
  if (!privateHistory) return thread
}

export function canNotifyThread(snapshot: ProjectChatInternalSnapshot, threadId: string) {
  return !!noticeThread(snapshot, threadId)
}

export class Notices {
  private pending = new Map<string, Pending>()
  private started = Date.now()
  constructor(private data: NoticeData, private save: () => void,
    private push: (text: string, key: 'tasks'|'questions'|'daily', stillPending?: () => boolean) => void,
    private answer?: (input: AnswerProjectPromptInput) => Promise<boolean>) {}

  private remember(id: string) {
    if (this.data.events?.includes(id)) return false
    this.data.events = [...(this.data.events ?? []).slice(-255), id]
    return true
  }

  private stats(date: Date) {
    const day = dayKey(date)
    if (this.data.daily?.day !== day) this.data.daily = { day, done: 0, failed: 0 }
    return this.data.daily
  }

  tick(now = new Date()) {
    for (const [code, item] of this.pending) if (item.expires <= now.getTime()) this.pending.delete(code)
    if (!this.data.prefs?.daily) return
    const stats = this.stats(now)
    if (stats.sent || now.toTimeString().slice(0,5) < (this.data.prefs.time ?? '20:00')) return
    stats.sent = true
    this.save()
    this.push('AgentOS 今日汇总 · ' + now.toLocaleDateString() + '\n已完成 ' + stats.done + ' 项，失败 ' + stats.failed + ' 项。', 'daily')
  }

  private result(id: string, name: string, failed: boolean) {
    if ((!this.data.prefs?.tasks && !this.data.prefs?.daily) || !this.remember(id)) return
    this.stats(new Date())[failed ? 'failed' : 'done']++
    this.save()
    if (this.data.prefs.tasks) this.push((failed ? '任务失败 · ' : '任务完成 · ') + name.slice(0,160), 'tasks')
  }

  task({ runtime, task, projectPath, thread }: HomePluginTaskEvent) {
    if (isInternalHome(thread?.projectId) || hasBot(thread)) return
    if (runtime.status !== 'done' && runtime.status !== 'error') return
    const time = Date.parse(runtime.lastCompletedAt ?? runtime.updatedAt)
    if (!Number.isFinite(time) || time < this.started) return
    this.result(runtime.requestId || [projectPath, task.slug, time].join('/'), task.title, runtime.status === 'error')
  }

  observe({ snapshot }: ProjectChatInternalEvent, mainId: number) {
    if (this.data.prefs?.tasks || this.data.prefs?.daily) {
      for (const run of snapshot.runs) {
        if (!run.finishedAt || run.finishedAt < this.started || !['succeeded','failed'].includes(run.phase)) continue
        if (run.projectId !== snapshot.projectId || this.data.events?.includes(run.requestId)) continue
        const thread = noticeThread(snapshot, run.threadId)
        if (thread && thread.purpose !== 'task-run') this.result(run.requestId, thread.title || snapshot.project.name, run.phase === 'failed')
      }
    }
    if (!this.data.prefs?.questions) { this.pending.clear(); return }
    const prompts = snapshot.pendingPrompts.filter(p => p.ownerWebContentsId === mainId &&
      p.projectId === snapshot.projectId && canNotifyThread(snapshot, p.threadId))
    for (const [key, item] of this.pending) {
      if (item.prompt.projectId === snapshot.projectId && !prompts.some(p => p.promptId === item.prompt.promptId &&
        p.requestId === item.prompt.requestId && p.threadId === item.prompt.threadId)) this.pending.delete(key)
    }
    for (const p of prompts) {
      if (p.createdAt < this.started || p.createdAt+600000 <= Date.now() || p.kind !== 'question' ||
          p.payload.kind !== 'question' || p.payload.questions.length !== 1) continue
      const q = p.payload.questions[0]
      if (q.multiSelect || !q.options.length || q.options.length > 9 || !this.remember('q:' + p.promptId)) continue
      const code = randomBytes(4).toString('hex')
      const text = [snapshot.project.name, q.question, ...q.options.map((o,i)=> (i+1)+'. '+o.label),
        '10 分钟内回复「选择 ' + code + ' 1」选择第 1 项，可替换末尾编号。'].join('\n')
      if (text.length > 1000) continue
      this.pending.set(code, { prompt:p, generation:snapshot.routeGeneration, expires:p.createdAt+600000 })
      this.push(text, 'questions', () => this.pending.has(code))
    }
  }

  get questionsEnabled() { return !!this.data.prefs?.questions }

  clearQuestions() { this.pending.clear() }

  async respond(text: string) {
    const match = /^选择\s+([a-f0-9]{8})\s+([1-9])$/i.exec(text)
    if (!match) return
    const key = match[1].toLowerCase()
    const item = this.pending.get(key)
    const invalid = '该选项不可用或已过期，请回到电脑查看。'
    if (!this.data.prefs?.questions || !item || item.expires <= Date.now() || item.prompt.payload.kind !== 'question') return invalid
    const { projectId, threadId, requestId, promptId } = item.prompt
    const { questions, permissionRequestId } = item.prompt.payload
    const q = questions[0]
    const choice = q.options[Number(match[2])-1]
    if (!choice) return invalid
    this.pending.delete(key)
    const ok = await this.answer?.({ projectId,threadId,requestId,promptId,routeGeneration:item.generation,
      response:{permissionRequestId,behavior:'allow',updatedInput:{ questions, answers:{[q.question]:choice.label} }} }).catch(()=>false)
    return ok ? '已选择：' + choice.label : invalid
  }
}
