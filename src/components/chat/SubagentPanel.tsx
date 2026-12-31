import { one, sameName, useVoiceState, useWorkspaceVoice, voicePlan } from '../../multimodal/workspace-voice'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../../i18n/i18n'
import { IconInline } from '../../icon-inline'
import type { AgentStep, ChatSubagentItem } from '../types'
import { formatDuration } from './format'

export type AgentSelection = { id: string; trigger: HTMLButtonElement; host: Element; fallback: HTMLButtonElement | null }
const statusKeys = {
  running: 'chat.toolRunning', done: 'chat.toolDone', error: 'chat.toolError',
  cancelled: 'chat.stepCancelled', unavailable: 'chat.agentMissing',
}

export function AgentGroup({ agents, selectedId, select }: {
  agents: ChatSubagentItem[]
  selectedId?: string
  select: (selection: AgentSelection) => void
}) {
  const { t } = useI18n()
  const toggle = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(true)
  const chosen = useVoiceState(selectedId)
  const selectAgent = (id: string, trigger: HTMLButtonElement) =>
    select({ id, trigger, fallback: toggle.current, host: trigger.closest('.chat-page') ?? document.body })
  useWorkspaceVoice(agents.map(agent => [agent.id, agent.title]), {
    subagentDetail: ([name]) => {
      const agent = one(agents, a => sameName(a.title, name) || sameName(a.agentKey, name))
      if (!agent) return
      const find = () => Array.from(toggle.current?.parentElement?.querySelectorAll<HTMLButtonElement>('.agent-group__item') ?? [])
        .find(node => node.dataset.transcriptItemId === agent.id)
      return voicePlan(agent.id, async ({ wait }) => {
        setOpen(true)
        if (!await wait(find)) return false
        const button = find()
        if (!button) return false
        selectAgent(agent.id, button)
        return wait(() => chosen.current === agent.id && !!document.querySelector('.agent-pane'))
      })
    },
  }, toggle)
  const running = agents.filter(a => a.status === 'running').length
  const errors = agents.filter(a => a.status === 'error').length
  const title = t('chat.agentCount', { count: agents.length })
  return (
    <section className="agent-group" data-testid="transcript-agents">
      <button ref={toggle} type="button" className="agent-group__toggle" aria-expanded={open}
        data-mm-label={title} onClick={() => setOpen(value => !value)}>
        <IconInline name="agent" />{title}
        {!open && running > 0 && <span className="agent-status">{t('chat.agentActive', { count: running })}</span>}
        {errors > 0 && <span className="timeline-error">{t('chat.agentFailed', { count: errors })}</span>}
        <IconInline name="chevron" className="agent-group__chevron" />
      </button>
      {open && <div className="agent-group__list">{agents.map(agent => {
        const name = agent.title || t('chat.agentName', { number: agent.agentKey })
        const parent = agent.parentKey && agents.find(a => a.agentKey === agent.parentKey)
        const label = t('chat.agentDetails', { name })
        const last = agent.steps.at(-1)
        const reply = agent.result || (last?.type === 'commentary' ? last.content : '')
        const snippet = reply.trim().slice(0, 180).replace(/\s+/g, ' ')
        return <button key={agent.id} type="button" className="agent-group__item" data-status={agent.status}
          data-testid="transcript-agent" data-transcript-item-id={agent.id} data-mm-label={label}
          aria-label={label + ' · ' + t(statusKeys[agent.status])} aria-expanded={agent.id === selectedId}
          onClick={event => selectAgent(agent.id, event.currentTarget)}>
          <span className="agent-group__text">
            <span className="agent-group__name" title={name}>{name}
              {parent && <small>{t('chat.childOf', { parent: parent.title || parent.agentKey })}</small>}
            </span>
            {snippet && <span className="agent-group__preview">
              {agent.summaryOnly && <small>{t('chat.agentSummary')}</small>}{snippet}
            </span>}
          </span>
          <span className="agent-status">{t(statusKeys[agent.status])}</span>
          {Boolean(agent.durationMs) && <time>{formatDuration(agent.durationMs!)}</time>}
          <IconInline name="chevron" className="agent-group__chevron" />
        </button>
      })}</div>}
    </section>
  )
}

export function SubagentPanel({ agents, selection, onSelect, renderStep }: {
  agents: ChatSubagentItem[]
  selection: AgentSelection
  onSelect: (selection?: AgentSelection) => void
  renderStep: (step: AgentStep) => ReactNode
}) {
  const { t } = useI18n()
  const panel = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const closeButton = useRef<HTMLButtonElement>(null)
  const [docked, setDocked] = useState(false)
  const host = selection.host
  const agent = agents.find(item => item.id === selection.id)
  const close = () => {
    onSelect(undefined)
    const origin = selection.trigger.isConnected ? selection.trigger : selection.fallback
    origin?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    closeButton.current?.focus({ preventScroll: true })
    const resize = () => setDocked(host !== document.body && host.clientWidth >= 880)
    const observer = new ResizeObserver(resize)
    resize()
    observer.observe(host)
    return () => observer.disconnect()
  }, [host])
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && panel.current?.contains(document.activeElement)) {
        event.stopPropagation()
        close()
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  })
  useLayoutEffect(() => {
    follow.current = agent?.status === 'running'
    if (body.current) body.current.scrollTop = agent?.status === 'running' ? body.current.scrollHeight : 0
  }, [selection.id])
  useLayoutEffect(() => {
    // 终态和最后一段输出可能在同一帧；已经向上浏览的用户保留原位置。
    if (follow.current && body.current) body.current.scrollTop = body.current.scrollHeight
  }, [agent])

  if (!agent) return null
  const name = agent.title || t('chat.agentName', { number: agent.agentKey })
  const last = agent.steps.at(-1)
  const finalNote = last?.type === 'commentary' && agent.status === 'done' &&
    (!agent.result?.trim() || agent.result.trim() === last.content.trim()) ? last : undefined
  const result = agent.result || finalNote?.content
  const steps = finalNote ? agent.steps.slice(0, -1) : agent.steps
  const label = t('chat.agentClose')
  return createPortal(
    <aside className="agent-pane" ref={panel} data-docked={docked || undefined} data-testid="transcript-agent-panel"
      aria-label={name} data-status={agent.status}>
      <header>
        <IconInline name="agent" />
        {agents.length === 1 ? <strong title={name}>{name}</strong> :
          <select aria-label={t('chat.agentSwitch')} data-mm-label={t('chat.agentSwitch')}
            value={agent.id} onChange={event => onSelect({ ...selection, id: event.target.value })}>
            {agents.map(item => <option key={item.id} value={item.id}>
              {item.title || t('chat.agentName', { number: item.agentKey })}
            </option>)}
          </select>}
        <button className="agent-pane__close" ref={closeButton} type="button" onClick={close}
          aria-label={label} title={label} data-mm-label={label}><IconInline name="x" /></button>
      </header>
      <div className="agent-pane__body" ref={body} onScroll={event => {
        const view = event.currentTarget
        follow.current = view.scrollHeight - view.scrollTop - view.clientHeight < 32
      }}>
        <div className="agent-pane__status">
          <span className="agent-status">{t(statusKeys[agent.status])}</span>
          {!!agent.durationMs && <time>{formatDuration(agent.durationMs)}</time>}
        </div>
        {agent.task && <details className="agent-pane__task" key={agent.id} open={agent.task.length < 420}>
          <summary data-mm-label={t('chat.agentTask')}>{t('chat.agentTask')}</summary>
          <p>{agent.task}</p>
        </details>}
        <div className="agent-pane__steps" key={'steps-' + agent.id}>{steps.map(renderStep)}</div>
        {result && <section className="agent-pane__reply">
          <h3>{t(agent.summaryOnly ? 'chat.agentSummary' : 'chat.agentOutput')}</h3>
          {renderStep({ type: 'commentary', id: agent.id + '-reply', content: result })}
        </section>}
        {!result && !steps.some(step => step.type === 'commentary') && agent.status !== 'unavailable' &&
          <p className="agent-pane__empty">{t(agent.status === 'running' ? 'chat.agentWaiting' : 'chat.agentMissing')}</p>}
      </div>
    </aside>, host)
}
