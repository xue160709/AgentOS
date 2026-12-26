import { maxAppText } from '../../project-app/extensions'
import type { ProjectAppWindowScope, ProjectAppWindowTarget, ProjectChatAPI } from '../../project-chat-contract'

// 仅当前聊天保留原生输入能力。应用追问没有附件字段，既不能代发，也不能静默丢弃附件。
export function windowTextPolicy(kind: ProjectAppWindowTarget['kind'] | undefined, en: boolean) {
  if (!kind) return
  const limit = maxAppText(kind)
  const attachments = kind === 'chat'
    ? (en ? 'Switch to “This chat only” for attachments.' : '发附件请选择「仅当前聊天」。')
    : (en ? 'Use “New conversation” for attachments.' : '发附件请用「新建对话」。')
  return {
    notice: (en ? 'Text only, up to ' + limit + ' characters. ' : '仅支持文字，最多 ' + limit + ' 字。') + attachments,
    issue(text: string, hasFiles: boolean) {
      if (text.length > limit) return en
        ? 'Over the ' + limit + '-character limit. Your draft is saved here. Shorten it before sending.'
        : '超过 ' + limit + ' 字，已保留草稿。请缩短后再发。'
      if (hasFiles) return en
        ? 'Remove the attachments or references before asking the app.'
        : '请先移除草稿中的附件或引用，再向应用追问。'
      return ''
    },
  }
}

type View =
  | { kind: 'checking' | 'ordinary' | 'failed' }
  | { kind: 'ready'; target: ProjectAppWindowTarget }

type PendingDraft = { key: string; version: string; runId?: string; accept: () => void }
export type PendingWindowDrafts = Map<string, PendingDraft>

/** 仅订阅当前窗口选中的线程。切换窗口或展示方式不会提交对话，也不取消宿主运行。 */
export class AppWindowSession {
  private readonly identity: string
  private value: View = {kind:'checking'}
  private notify?: () => void
  private ticket = 0
  private timer?: ReturnType<typeof setTimeout>
  private sending = false
  private managed = false

  constructor(
    private scope: ProjectAppWindowScope,
    private forward: NonNullable<ProjectChatAPI['appFollowup']>,
    private pending: PendingWindowDrafts,
  ) {
    this.identity = JSON.stringify([scope.projectId, scope.routeGeneration, scope.threadId])
  }

  state = () => this.value

  watch = (listener: () => void) => {
    this.notify = listener
    void this.refresh()
    return () => {
      this.notify = undefined
      this.ticket++
      clearTimeout(this.timer)
    }
  }

  private publish(view: View) {
    if (!this.notify) return
    this.value = view
    this.notify()
  }

  private show(target: ProjectAppWindowTarget | null) {
    if (!this.notify) return
    const draft = this.pending.get(this.identity)
    if (!target) {
      // 已知应用撤权时不能把同一份追问自动改投普通助手。
      this.publish({kind: this.managed || draft ? 'failed' : 'ordinary'})
      return
    }
    this.managed = true
    // 发送回执可能在窗口切换时丢失。只核销同一份草稿，不拿其他视图的新回复充当回执。
    if (draft && !target.busy && (target.runId === draft.runId || target.receiptKey === draft.key)) {
      this.pending.delete(this.identity)
      if (!target.failed) draft.accept()
    }
    this.publish({kind:'ready', target})
    if (target.busy) this.timer = setTimeout(this.refresh, 800)
  }

  refresh = async () => {
    if (!this.notify || this.sending) return
    clearTimeout(this.timer)
    const ticket = ++this.ticket
    try {
      const result = await this.forward({ ...this.scope, op:'inspect' })
      if (ticket !== this.ticket) return
      if (result.ok) this.show(result.value)
      else this.publish({kind:'failed'})
    } catch {
      if (ticket === this.ticket) this.publish({kind:'failed'})
    }
  }

  async send(text: string, version: string, accept: () => void, targetId?: string, expectedRun?: string) {
    if (!this.notify || this.value.kind !== 'ready' || this.sending || !text.trim()) return false
    const { target } = this.value
    if (text.length > maxAppText(target.kind) || target.busy || (expectedRun && expectedRun !== target.runId)) return false
    if (target.kind === 'group' ? !target.members.some(row => row.id === targetId) : targetId !== undefined) return false
    // 窗口重开后可能仍有未清除的同版本草稿。确认已送达后只清理该版本，不再发出新一轮。
    if (!target.failed && target.receiptKey?.endsWith(':' + version)) {
      accept()
      return true
    }
    this.ticket++
    clearTimeout(this.timer)
    this.sending = true
    const saved = this.pending.get(this.identity)
    const key = saved?.version === version ? saved.key : 'window:' + target.runId + ':' + version
    const draft: PendingDraft = {key, version, accept}
    this.pending.set(this.identity, draft)
    try {
      const response = await this.forward({
        ...this.scope, op:'send', text:text.trim(), key, runId:target.runId, ...(targetId ? {targetId} : {}),
      })
      if (!response.ok || !response.value) {
        this.publish({kind:'failed'})
        return false
      }
      const next = response.value
      // queued 只代表已登记。审批拒绝或任务中断时保留原文，成功只清除当次发送的草稿版本。
      draft.runId = next.runId
      if (!next.busy && this.pending.get(this.identity) === draft) {
        this.pending.delete(this.identity)
        if (!next.failed) accept()
      }
      this.show(next)
      return !next.failed
    } catch {
      this.publish({kind:'failed'})
      return false
    } finally {
      this.sending = false
    }
  }
}
