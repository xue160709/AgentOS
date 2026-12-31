import { useLayoutEffect, type RefObject } from 'react'
import type { AgentContextSlashItem } from '../../claude-chat-types'
import type { HomePluginTaskConfig, HomePluginTaskSchedule, HomePluginTaskSkillStep } from '../../desktop-types'
import type { VoiceHandlers } from '../../multimodal/workspace-bindings'
import { one, sameName, useVoiceState, useWorkspaceVoice, voiceEdit, voiceName, voiceNumber } from '../../multimodal/workspace-voice'

type Draft = Pick<HomePluginTaskConfig, 'title' | 'schedule' | 'runCount' | 'todoEnabled' | 'mode' | 'skillSteps' | 'sessionMode'>
type Editor = {
  projectId: string
  slug?: string
  ready: boolean
  skills: AgentContextSlashItem[]
  setSchedule: (next: HomePluginTaskSchedule) => void
  setRunCount: (count: number) => void
  setTodo: (enabled: boolean) => void
  setSkills: (skills: AgentContextSlashItem[]) => void
  setShared: () => void
  move: (id: string, offset: number) => void
  remove: (id: string) => void
}
export type TaskEditorHandle = { projectId: string; slug: string; handlers: VoiceHandlers }
export const draftOps = ['scheduleTask', 'taskRounds', 'taskTodo', 'taskSteps', 'moveStep', 'removeStep', 'shareTaskThread'] as const

// Dictation often omits the list separator. Keep only a unique segmentation
// using this project's actual titles/commands and the spoken number of steps.
export function resolveTaskSteps(skills: AgentContextSlashItem[], phrase: string, count: number) {
  const names = (s: AgentContextSlashItem) => [s.title || s.name, s.command].map(voiceName).filter(Boolean)
  const text = voiceName(phrase)
  if (!Number.isInteger(count) || count < 1 || count > text.length) return
  if (text.includes('、')) {
    const parts = text.split('、')
    if (parts.length !== count) return
    const result: AgentContextSlashItem[] = []
    for (const part of parts) {
      const skill = one(skills, item => names(item).includes(part))
      if (!skill) return
      result.push(skill)
    }
    return result
  }
  const candidates = skills.flatMap(skill => [...new Set(names(skill))].map(name => ({ name, skill })))
    .filter(({ name }) => text.includes(name))
  type Sequence = AgentContextSlashItem[]
  const memo = new Map<string, Sequence[]>()
  function split(start: number, left: number): Sequence[] {
    if (!left) return start === text.length ? [[]] : []
    if (text.length - start < left) return []
    const key = start + '/' + left
    const cached = memo.get(key)
    if (cached) return cached
    const results: Sequence[] = []
    memo.set(key, results)
    for (const { name, skill } of candidates) {
      if (!text.startsWith(name, start)) continue
      for (const tail of split(start + name.length, left - 1)) {
        if (results.some(seq => seq[0] === skill && tail.every((s, i) => seq[i + 1] === s))) continue
        results.push([skill, ...tail])
        if (results.length > 1) return results
      }
    }
    return results
  }
  return one(split(0, count), () => true)
}

function scheduleFor([, period, h, m, n, unit]: string[]): HomePluginTaskSchedule | undefined {
  const count = voiceNumber(n)
  const hours = unit === '天' ? count * 24 : unit === '分钟' ? count / 60 : count
  const interval = (['1h', '2h', '3h', '6h', '12h', '1d'] as const).find(v => (v === '1d' ? 24 : parseInt(v)) === hours)
  let hour = voiceNumber(h)
  const minute = m ? voiceNumber(m) : 0
  if (!interval || !(hour >= 0 && hour < (period ? 13 : 24) && minute >= 0 && minute < 60)) return
  if (period === '下午' || period === '晚上') hour = hour % 12 + 12
  else if (period && hour === 12) hour = 0
  return { enabled: true, hour, minute, interval }
}

export function useTaskDraftVoice(handle: RefObject<TaskEditorHandle | null>, editor: Editor, draft: Draft) {
  const { title, mode, skillSteps } = draft
  const { projectId, slug, ready } = editor
  const current = useVoiceState(draft)
  const byTitle = (label: string) => sameName(title, label)
  const namedStep = (label: string) => one(skillSteps, step => sameName(step.title, label))
  const shared = (steps: HomePluginTaskSkillStep[]) => steps.map(step => step.id).join('/')
  const handlers: VoiceHandlers = {
    scheduleTask: args => {
      const next = scheduleFor(args)
      if (!byTitle(args[0]) || !next) return
      return voiceEdit([slug, next], () => editor.setSchedule(next), () => current.current.schedule === next)
    },
    taskRounds: ([label, value]) => {
      const count = voiceNumber(value)
      if (!byTitle(label) || !(count >= 1 && count <= 100)) return
      return voiceEdit([slug, count], () => editor.setRunCount(count), () => current.current.runCount === count)
    },
    taskTodo: ([label]) => byTitle(label) && voiceEdit(slug, () => editor.setTodo(true), () => current.current.todoEnabled),
    taskSteps: ([label, steps, count]) => {
      if (!byTitle(label)) return
      const next = resolveTaskSteps(editor.skills, steps, voiceNumber(count))
      if (!next) return
      return voiceEdit([slug, next.map(s => s.path)], () => editor.setSkills(next), () => {
        const result = current.current
        return result.mode === 'skills' && result.skillSteps.length === next.length && next.every((s, i) => s.path === result.skillSteps[i].path)
      }, title + ' · ' + next.map(s => s.title || s.name).join(' → '))
    },
    moveStep: ([label, src, dest, direction]) => {
      const a = namedStep(src), b = namedStep(dest)
      if (mode !== 'skills' || !byTitle(label) || !a || !b || a === b) return
      const after = direction.startsWith('后') || direction === '之后'
      const next = skillSteps.filter(step => step !== a)
      const index = next.indexOf(b) + (after ? 1 : 0)
      next.splice(index, 0, a)
      return voiceEdit([slug, a.id, b.id, after], () => editor.move(a.id, index - skillSteps.indexOf(a)),
        () => shared(current.current.skillSteps) === shared(next))
    },
    removeStep: ([label, n, stepName]) => {
      const index = voiceNumber(n) - 1
      const step = skillSteps[index]
      if (mode !== 'skills' || !byTitle(label) || !step || !sameName(step.title, stepName)) return
      return voiceEdit([slug, step.id, index], () => editor.remove(step.id),
        () => shared(current.current.skillSteps) === shared(skillSteps.filter(item => item.id !== step.id)),
        title + ' · #' + (index + 1) + ' · ' + step.title)
    },
    shareTaskThread: ([label]) => byTitle(label) && mode === 'skills' && skillSteps.length > 0 &&
      voiceEdit(slug, editor.setShared, () => current.current.sessionMode === 'shared'),
  }
  useWorkspaceVoice(ready && !!slug && [projectId, slug, draft], handlers, '.project-home-modal--task')
  useLayoutEffect(() => {
    if (!ready || !slug) return
    handle.current = { projectId, slug, handlers }
    return () => { handle.current = null }
  })
}
