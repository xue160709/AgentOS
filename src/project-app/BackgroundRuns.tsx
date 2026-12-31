import { useWorkspaceVoice, voiceEdit } from '../multimodal/workspace-voice'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/i18n'
import { IconInline } from '../icon-inline'
import { SemanticButton } from '../multimodal/semantic-controls'
import { RUNTIME_PREVIEW_MODAL_EVENT } from '../runtime-preview-events'
import type { AppRunInput, AppRunStatus } from './extensions'
import './BackgroundRuns.css'

const copy = {
  zh: {
    title: '后台任务', stop: '停止', stopping: '停止中', close: '关闭', retry: '重试', empty: '所有任务已结束。',
    loadError: '未能刷新任务列表，当前状态可能已变化。', stopError: '未能停止任务，请重试。',
    kind: { build: '安装与构建', model: '模型', skill: '技能', bot: '助手', chat: '对话', group: '群聊', service: '本机服务', server: '后端任务' },
    status: { queued: '排队中', approving: '等待授权', running: '运行中', waiting: '等待中' },
  },
  en: {
    title: 'Background tasks', stop: 'Stop', stopping: 'Stopping', close: 'Close', retry: 'Retry', empty: 'All tasks have ended.',
    loadError: 'Couldn’t refresh tasks. Their status may have changed.', stopError: 'Couldn’t stop this task. Try again.',
    kind: { build: 'Install and build', model: 'Model', skill: 'Skill', bot: 'Bot', chat: 'Chat', group: 'Group chat', service: 'Local service', server: 'Server task' },
    status: { queued: 'Queued', approving: 'Awaiting approval', running: 'Running', waiting: 'Waiting' },
  },
}

type Job = {
  id: string
  projectName: string
  name: string
  subject?: string
  kind: AppRunInput['kind'] | 'build'
  status: Extract<AppRunStatus, keyof typeof copy.zh.status>
  stop?: 'pending' | 'failed'
}

// Keep just the host's public labels, never the prompt, output or raw error.
function projectJobs(value: unknown, current: Job[]): Job[] {
  if (!Array.isArray(value)) throw Error('Invalid task list')
  return value.flatMap(row => {
    if (!row || typeof row.id !== 'string' || !row.id || typeof row.projectName !== 'string' ||
      typeof row.name !== 'string' || typeof row.kind !== 'string' || typeof row.status !== 'string' ||
      !Object.hasOwn(copy.zh.kind, row.kind) || !Object.hasOwn(copy.zh.status, row.status)) return []
    const { id, projectName, name, kind, status } = row
    const subject = typeof row.subject === 'string' ? row.subject.slice(0, 160) : undefined
    return [{ id, projectName, name, kind, status, subject, stop: current.find(job => job.id === id)?.stop }]
  })
}

function useBackgroundRuns() {
  const [jobs, setJobs] = useState<Job[]>([])
  const [stale, setStale] = useState(false)
  const actions = useRef<{ refresh: () => void; stop: (id: string) => void } | null>(null)
  useEffect(() => {
    if (!window.desktop?.projectApp) return
    const command = window.desktop.projectApp
    let live = true
    let revision = 0
    let current: Job[] = []
    function publish(next: Job[]) {
      current = next
      setJobs(next)
    }
    async function refresh() {
      const request = ++revision
      try {
        const result = await command({ op: 'runs' })
        if (!live || request !== revision) return
        if (!result.ok) throw Error()
        publish(projectJobs(result.value, current))
        setStale(false)
      } catch {
        if (live && request === revision) setStale(true)
      }
    }
    async function stop(id: string) {
      const job = current.find(row => row.id === id)
      if (!job || job.stop === 'pending') return
      publish(current.map(row => row.id === id ? { ...row, stop: 'pending' } : row))
      try {
        const result = await command({ op: 'cancelRun', id })
        if (!result.ok) throw Error()
      } catch {
        if (live) publish(current.map(row => row.id === id ? { ...row, stop: 'failed' } : row))
      }
      // Re-read even on rejection: the task may have ended before the click reached the host.
      if (live) void refresh()
    }
    actions.current = { refresh, stop }
    const unsubscribe = window.desktop?.onProjectAppNotice?.(notice => {
      if (notice.runsChanged) void refresh()
    })
    window.addEventListener('focus', refresh)
    void refresh()
    return () => {
      live = false
      actions.current = null
      unsubscribe?.()
      window.removeEventListener('focus', refresh)
    }
  }, [])
  return { jobs, stale, actions }
}

export function BackgroundRuns() {
  const { locale } = useI18n()
  const text = copy[locale]
  const { jobs, stale, actions } = useBackgroundRuns()
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const modal = dialog.current
    if (!open || !modal) return
    const preview = (active: boolean) => window.dispatchEvent(new CustomEvent(RUNTIME_PREVIEW_MODAL_EVENT, { detail: { active } }))
    preview(true)
    modal.showModal()
    return () => {
      modal.close()
      preview(false)
      const target = trigger.current ?? document.getElementById('btn-footer-settings') ?? document.getElementById('btn-settings-back-app')
      target?.focus()
    }
  }, [open])
  useLayoutEffect(() => {
    // A completed job can remove the focused stop button while the dialog is open.
    if (dialog.current?.open && !dialog.current.contains(document.activeElement)) close.current?.focus()
  }, [open, jobs])

  const openJobs = () => { setOpen(true); actions.current?.refresh() }
  useWorkspaceVoice(!!jobs.length && !open && [jobs.map(job => job.id)], {
    pageJobs: () => voiceEdit('jobs', openJobs, () => dialog.current?.open),
  }, trigger)
  if (!jobs.length && !open) return null
  const title = text.title + ' (' + jobs.length + ')'
  return <>
    {!!jobs.length && <div className="project-runs-entry no-drag">
      <SemanticButton type="button" ref={trigger} className="app-sidebar-footer-settings"
        aria-label={title} title={title} aria-haspopup="dialog" aria-expanded={open}
        semantic={{ id: 'agentos.control.sidebar.backgroundRuns', role: 'button', label: title, actions: ['press'] }}
        onClick={openJobs}>
        <IconInline name="checklist" />
        <span>{text.title}</span>
        <strong>{jobs.length}</strong>
      </SemanticButton>
    </div>}
    {open && <dialog ref={dialog} className="project-runs-dialog no-drag" data-project-app-overlay=""
      aria-labelledby="project-runs-title" onClose={() => setOpen(false)}>
      <header>
        <h2 id="project-runs-title" aria-live="polite">{title}</h2>
        <SemanticButton type="button" ref={close} className="btn btn-toolbar" title={text.close} aria-label={text.close}
          semantic={{ id: 'agentos.control.backgroundRuns.close', role: 'button', label: text.close, actions: ['press'] }}
          onClick={() => setOpen(false)}><IconInline name="x" /></SemanticButton>
      </header>
      {stale && <div role="alert">{text.loadError}
        <SemanticButton type="button" className="btn btn-ghost btn-compact"
          semantic={{ id: 'agentos.control.backgroundRuns.retry', role: 'button', label: text.retry, actions: ['press'] }}
          onClick={() => actions.current?.refresh()}>{text.retry}</SemanticButton>
      </div>}
      {!jobs.length && <p role="status">{text.empty}</p>}
      {!!jobs.length && <ol>
        {jobs.map(({ id, projectName, name, kind, status, subject, stop }, index) => {
          const pending = stop === 'pending'
          const label = [text.stop, index + 1, projectName, name, subject, text.kind[kind]].filter(Boolean).join(' · ')
          return <li key={id}>
            <div>
              <strong>{index + 1}. {projectName} · {name}</strong>
              {subject ? <bdi>{subject}</bdi> : null}
              <span>{text.kind[kind]} · {text.status[status]}</span>
              {stop === 'failed' && <span role="alert">{text.stopError}</span>}
            </div>
            <SemanticButton type="button" className="btn btn-ghost btn-compact" disabled={pending}
              aria-label={label} aria-busy={pending}
              semantic={{ id: 'agentos.control.backgroundRuns.stop.' + id, role: 'button', label, actions: ['press'], state: { enabled: !pending } }}
              onClick={() => actions.current?.stop(id)}>{pending ? text.stopping : text.stop}</SemanticButton>
          </li>
        })}
      </ol>}
    </dialog>}
  </>
}
