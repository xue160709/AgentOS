import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { useI18n } from '../../i18n/i18n'
import type { MemoryOperation, MemoryNote } from '../../memory-contract'

export function call<T>(action: MemoryOperation, input: Record<string, unknown> = {}): Promise<T> {
  if (!window.agentMemory) return Promise.reject(Error('请在 AgentOS 主窗口打开 / Open in AgentOS'))
  return window.agentMemory.invoke<T>(action, input)
}
export const types = ['preference', 'decision', 'method', 'experience', 'identity', 'goal', 'note']
export const sources = ['dream', 'context', 'codex', 'claude', 'agy'] as const
const labels: Record<string, [string, string]> = {
  all: ['全部记忆', 'All memory'],
  bank: ['个人', 'Personal'],
  work: ['工作记忆', 'Working memory'],
  handoff: ['交接', 'Handoff'],
  long: ['长期记忆', 'Long-term'],
  shared: ['已共享', 'Shared'],
  private: ['仅自己', 'Private'],
  pending: ['待确认', 'Suggestions'],
  archived: ['归档', 'Archived'],
  rejected: ['已拒绝', 'Rejected'],
  local: ['本机只读', 'Local only'],
  user: ['我', 'Me'],
  preference: ['偏好', 'Preference'],
  decision: ['决策', 'Decision'],
  method: ['方法', 'Method'],
  experience: ['经验', 'Experience'],
  identity: ['个人信息', 'Identity'],
  goal: ['目标', 'Goal'],
  note: ['笔记', 'Note'],
  task: ['事项', 'Task'],
  habit: ['习惯', 'Habit'],
  add: ['新增', 'Add'],
  edit: ['修订', 'Edit'],
  forget: ['遗忘', 'Forget'],
  claude: ['Claude Code', 'Claude Code'],
  dsh: ['DeepSeek Harness (DSH)', 'DeepSeek Harness (DSH)'],
  codex: ['Codex', 'Codex'],
  context: ['newAgentOS', 'newAgentOS'],
  dream: ['Dream', 'Dream'],
  agentos: ['AgentOS', 'AgentOS'],
  cli: ['本机命令', 'CLI'],
  done: ['完成', 'Done'],
  completed: ['完成', 'Completed'],
  cancelled: ['取消', 'Cancelled'],
  paused: ['暂停', 'Paused'],
  active: ['进行中', 'Active'],
  next: ['下一步', 'Next'],
  blocked: ['受阻', 'Blocked'],
  scheduled: ['已计划', 'Scheduled'],
  doing: ['进行中', 'Doing'],
}
export function useCopy() {
  const { locale } = useI18n()
  const en = locale === 'en'
  return {
    tr: (zh: string, english: string) => (en ? english : zh),
    label: (key: string) => labels[key]?.[en ? 1 : 0] ?? key,
  }
}
export const refOf = (note: MemoryNote) => ({ id: note.id, revision: note.revision, scopeId: note.scopeId })
export const active = (c: MemoryNote) => !['archived', 'pending', 'applied', 'rejected'].includes(c.status)
export const keyOf = (c: MemoryNote) => [c.scopeId ?? '', c.source, c.id].join('/')
export function dateOf(time: string) {
  const value = new Date(time)
  return Number.isFinite(value.getTime())
    ? value.toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : ''
}
export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const { tr } = useCopy()
  useEffect(() => {
    const d = ref.current
    d?.showModal()
    return () => d?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="mem-dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <header>
        <strong>{title}</strong>
        <button
          data-mm-sensitive="true"
          data-mm-label={tr('关闭', 'Close')}
          type="button"
          onClick={close}
          aria-label={tr('关闭', 'Close')}
        >
          <X size={16} />
        </button>
      </header>
      <div className="mem-content">{children}</div>
    </dialog>
  )
}
export function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method .*?: Error: /,
    '',
  )
}
