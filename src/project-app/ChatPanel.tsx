import { parseDraft } from '../bot-draft'
import { BotDraftCard } from '../components/bots/BotDraftCard'
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { IconInline } from '../icon-inline'
import { maxAppText, type AppRun, type AppRunEvent, type AppTarget, type AppWidgetProps } from './extensions'
import { canOpenChat, liveRun, supportsChat, usePanelRun, type PanelAgent } from './usePanelRun'
import './ChatPanel.css'

export type { PanelAgent } from './usePanelRun'
type Props = AppWidgetProps & { agent: PanelAgent; locale?: 'zh' | 'en' }
const copy = {
  zh: {
    status: {
      queued: '排队中', approving: '等待授权', running: '执行中', waiting: '等待输入', completed: '已完成',
      partial: '部分完成', failed: '执行失败', interrupted: '已中断', cancelled: '已停止',
    },
    mode: { direct: '直接执行', sidebar: '对话', inline: '行内批注', floating: '悬浮助手', window: '独立对话' },
    close: '收起', expand: '展开', load: '正在读取任务…', start: '开始执行', launch: '执行并打开对话',
    use: '采用结果', open: '打开独立窗口', stop: '停止', retry: '重试',
    reconnect: '重新连接', steps: '查看执行过程', followup: '继续追问', send: '发送', group: '讨论成员',
    target: '追问对象', all: '所有成员', file: '在独立窗口中添加附件', convert: '带入对话',
    stale: '选区或原文已变化。已保留原建议，无法应用到新内容。', ready: '准备就绪',
    noText: '本次没有返回文字。', opening: '等待对话就绪…', result: '返回数据',
    retype: '重启后未保留上次追问的内容。请在原对话中重新输入。',
    missing: '请重新选择追问对象',
    tooLong: (max: number, n: number) => `最多 ${max} 字，当前 ${n} 字。请删减后再发送。`,
  },
  en: {
    status: {
      queued: 'Queued', approving: 'Awaiting approval', running: 'Running', waiting: 'Waiting for input',
      completed: 'Completed', partial: 'Partial result', failed: 'Failed', interrupted: 'Interrupted', cancelled: 'Stopped',
    },
    mode: { direct: 'Run', sidebar: 'Chat', inline: 'Inline note', floating: 'Assistant', window: 'Chat window' },
    close: 'Collapse', expand: 'Expand', load: 'Loading task…', start: 'Start', launch: 'Run and open chat',
    use: 'Use result', open: 'Open chat window', stop: 'Stop', retry: 'Retry',
    reconnect: 'Reconnect', steps: 'View progress', followup: 'Ask a follow-up', send: 'Send', group: 'Participants',
    target: 'Send to', all: 'All participants', file: 'Add an attachment in the chat window', convert: 'Continue in chat',
    stale: 'The selection or text has changed. This suggestion is still available for the original version only.',
    ready: 'Ready', noText: 'No text returned.', opening: 'Waiting for chat…', result: 'Returned data',
    retype: 'The previous follow-up was not saved. Re-enter it in the original chat.',
    missing: 'Choose a participant again',
    tooLong: (max: number, n: number) => `Your message has ${n} characters. Shorten it to ${max} or fewer before sending.`,
  },
}

function members(run?: AppRun): AppTarget[] {
  if (run?.kind !== 'group') return []
  const value = (run?.result as {members?: unknown} | undefined)?.members
  return Array.isArray(value) ? value.filter(item => typeof item?.id === 'string' && typeof item.name === 'string') : []
}

function publicSteps(run?: AppRun): AppRunEvent[] {
  if (!run) return []
  if (!run.events?.length) return run.progress
    ? [{ sequence: run.sequence, at: run.updatedAt, status: run.status, progress: run.progress }] : []
  const steps: AppRunEvent[] = []
  let previous: AppRunEvent | undefined
  for (const event of [...run.events].sort((a, b) => a.sequence - b.sequence)) {
    if (event.sequence === previous?.sequence) continue
    const changed = event.progress !== previous?.progress
    if (changed || previous?.status !== event.status) {
      steps.push({ ...event, progress: changed ? event.progress : undefined })
    }
    previous = event
  }
  return steps
}

// A change of display mode only updates the layout. Switching the logical
// request creates a fresh observer, so a late response cannot replace its data.
export function ChatPanelView(props: Props) {
  return <Panel key={JSON.stringify([props.input.key, props.runId])} {...props} />
}

function Panel({ agent, input, title, theme, width, actions, onResult, locale, runId, mode }: Props) {
  const lang = locale ?? (typeof document !== 'undefined' && /^en/i.test(document.documentElement.lang) ? 'en' : 'zh')
  const t = copy[lang]
  const job = usePanelRun(agent, input, runId)
  const { run, busy, readError, actionError } = job
  const [collapsed, setCollapsed] = useState(false)
  const [draft, setDraft] = useState('')
  const [target, setTarget] = useState('')
  const [question, setQuestion] = useState<{id: string; text: string}>()
  const composer = useRef<HTMLTextAreaElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const followTail = useRef(true)
  const restore = useRef(false)
  const original = !run || (run.followup !== true && (input.key === run.key ||
    (run.followup === false && input.key === run.rootKey)))
  const prompt = original ? input.text : question?.id === run?.id ? question?.text : ''
  const people = members(run)
  const missingTarget = !!target && !people.some(person => person.id === target)
  const steps = publicSteps(run)
  const current = !run || (input.subject?.id === run.subject?.id && input.subject?.version === run.subject?.version)
  const allowed = (name: NonNullable<AppWidgetProps['actions']>[number]) => !actions || actions.includes(name)
  const live = run && liveRun(run)
  const success = run?.status === 'completed'
  const canOpen = run && allowed('open') && canOpenChat(run)
  const drafting = input.kind === 'skill' && input.skill?.replace(/^\//, '') === 'bot-draft'
  const reply = drafting && success ? parseDraft(run.text) : undefined
  const readyDraft = reply && !('question' in reply) ? reply : undefined
  const canFollow = current && allowed('followup') && run && supportsChat(run.kind) && (run.threadId || (drafting && success)) && !live
  const canAttach = canOpen && run.threadId && ['chat', 'model', 'skill'].includes(run.kind)
  const keepDraft = current && allowed('followup') && live && !!draft && question?.id !== run?.id
  const retype = run?.followup && run.needsInput && !success && !live
  const waitingForLatest = job.loading || !!readError
  const canUse = onResult && allowed('use') && success && !!run?.text.trim() && (!drafting || !!readyDraft)
  const max = maxAppText(run?.kind ?? input.kind)
  const tooLong = (run ? draft : input.text).length > max
  const label = title || t.mode[mode]
  const launch = mode === 'window' && allowed('open') && supportsChat(input.kind)
  const startLabel = launch ? t.launch : t.start
  const toggleLabel = collapsed ? t.expand : t.close
  const status = run ? t.status[run.status] : job.loading ? t.load : readError ? t.status.failed : t.ready
  const thread = run?.threadId
  const lines = run?.lines ?? []
  const latest = run?.text && !lines.some(item => item.text === run.text) ? run.text : undefined
  const showData = run?.result !== undefined && (!supportsChat(run.kind) || (success && !latest && !lines.length))
  const subject = run?.subject ?? input.subject

  useLayoutEffect(() => {
    if (!restore.current) return
    restore.current = false
    const el = collapsed ? toggle.current : (composer.current ?? toggle.current)
    el?.focus({ preventScroll: true })
  }, [collapsed])

  useLayoutEffect(() => {
    if (followTail.current && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [run?.id, run?.sequence, collapsed, mode, width, draft])

  // Keep an unaccepted draft intact while approval is pending and after a
  // refusal. A reply received from a separate window never clears this field.
  useLayoutEffect(() => {
    if (run && question?.id === run.id && (run.status === 'completed' || run.status === 'partial')) {
      setDraft('')
      setTarget('')
    }
  }, [question?.id, run?.id, run?.status])

  function collapse() {
    restore.current = true
    if (!collapsed) job.dismiss()
    setCollapsed(!collapsed)
  }

  async function send() {
    const text = draft.trim()
    if (!text || tooLong || missingTarget || !canFollow || busy || waitingForLatest) return
    if (await job.followup(text, target || undefined, id => setQuestion({ id, text }))) {
      followTail.current = true
    }
  }
  const operation = <>{live && allowed('stop') &&
    <button type="button" data-mm-label={t.stop} data-mm-sensitive="true" disabled={busy} onClick={job.stop}>
      <IconInline name="stop" />{t.stop}
    </button>}</>
  return <aside className="app-chat" data-mode={mode} data-appearance={theme ?? 'auto'} data-collapsed={collapsed}
    aria-label={label} style={width ? { '--app-chat-width': Math.round(width) + 'px' } as CSSProperties : undefined}
    onKeyDown={e => { if (e.key === 'Escape' && !e.nativeEvent.isComposing && !collapsed && mode === 'floating') {
      e.stopPropagation()
      collapse()
    } }}>
    <div className="app-chat-top">
      <span className="app-chat-icon"><IconInline name={mode === 'direct' ? 'checklist' : 'message'} /></span>
      <strong>{label}</strong>
      <span className="app-chat-status" data-state={run?.status} role="status">{status}</span>
      {collapsed && operation}
      <button type="button" ref={toggle} aria-expanded={!collapsed} data-mm-label={toggleLabel}
        aria-label={toggleLabel} title={toggleLabel} onClick={collapse}>
        <IconInline name={collapsed ? 'chevron' : 'x'} />
      </button>
    </div>
    {!collapsed && <>
      <div className="app-chat-scroll" ref={log} tabIndex={0} onScroll={event => {
        const el = event.currentTarget
        followTail.current = el.scrollHeight - el.clientHeight - el.scrollTop < 32
      }}>
        {subject && <div className="app-chat-subject">{subject.label || subject.id}</div>}
        {current && prompt && <div className="app-chat-question">{prompt}</div>}
        {people.length > 0 && <div className="app-chat-group">{t.group} · {people.map(person => person.name).join(lang === 'en' ? ', ' : '、')}</div>}
        {live && run.progress && <div className="app-chat-progress">{run.progress}</div>}
        {steps.length > 0 && <details key={run?.id}>
          <summary data-mm-label={t.steps}>{t.steps}</summary>
          <ol className="app-chat-steps">{steps.map(step => <li key={step.sequence}>
            <time>{new Date(step.at).toLocaleTimeString(lang, { hour12: false })}</time>
            <span data-state={step.status}>{t.status[step.status]}</span>
            {step.progress && <div>{step.progress}</div>}
          </li>)}</ol>
        </details>}
        {drafting && success && (readyDraft ? <BotDraftCard draft={readyDraft}/> :
          <div>{reply && 'question' in reply ? reply.question : lang === 'zh' ? '草稿格式无效，请追问重新生成。' : 'Invalid draft. Ask for a new draft.'}</div>)}
        {!drafting && lines.map((line, i) => <div className="app-chat-line" key={i}>
          <b>{line.speaker}</b><div>{line.text}</div>
        </div>)}
        {!drafting && latest && <div className="app-chat-answer">{latest}</div>}
        {showData && <details><summary data-mm-label={t.result}>{t.result}</summary>
          <pre>{JSON.stringify(run.result, null, 2)}</pre>
        </details>}
        {!showData && !latest && !lines.length && success && <div>{t.noText}</div>}
      </div>
      {!current && <div role="alert">{t.stale}</div>}
      {current && retype && <div role="status" className="app-chat-note">{t.retype}</div>}
      {tooLong && (!run || canFollow || keepDraft) &&
        <div role="alert">{t.tooLong(max, run ? draft.length : input.text.length)}</div>}
      {(run?.error || actionError || readError) && <div role="alert">{readError || actionError || run?.error}</div>}
      <div className="app-chat-actions">
        {readError && <button type="button" data-mm-label={t.reconnect} onClick={job.reconnect} disabled={job.loading}>{t.reconnect}</button>}
        {!run && !job.loading && !readError && <button type="button" data-mm-label={startLabel} data-mm-sensitive="true" data-primary disabled={busy || tooLong}
          onClick={() => !tooLong && job.start(launch)}>
          <IconInline name="play" />{startLabel}
        </button>}
        {operation}
        {run && !success && !live && !retype && current && allowed('retry') &&
          <button type="button" data-mm-label={t.retry} data-mm-sensitive="true" disabled={busy || waitingForLatest} onClick={job.retry}><IconInline name="refresh" />{t.retry}</button>}
        {canUse && <button type="button" data-mm-label={t.use} data-mm-sensitive="true" data-primary disabled={!current || busy || waitingForLatest}
          onClick={() => current && job.apply(() => onResult(readyDraft ? JSON.stringify(readyDraft) : run.text))}>
          <IconInline name="check" />{t.use}
        </button>}
        {job.toOpen ? <span>{t.opening}</span> : canOpen && <button type="button" data-mm-label={thread ? t.open : t.convert}
          data-mm-sensitive="true" disabled={busy} onClick={job.open}>
          <IconInline name="message" />{thread ? t.open : t.convert}
        </button>}
      </div>
      {(canFollow || keepDraft) && <div className="app-chat-compose">
        <textarea ref={composer} value={draft} data-mm-label={t.followup} data-mm-sensitive="true"
          aria-label={t.followup} placeholder={t.followup} disabled={busy}
          rows={2} aria-invalid={tooLong} onChange={e => setDraft(e.currentTarget.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
            e.preventDefault()
            void send()
          } }} />
        <div className="app-chat-row">
          {canAttach && <button type="button" data-mm-label={t.file} data-mm-sensitive="true"
            aria-label={t.file} title={t.file} onClick={job.open} disabled={busy}>
            <IconInline name="paperclip" />
          </button>}
          {(people.length > 0 || missingTarget) && <select aria-label={t.target} data-mm-label={t.target} data-mm-sensitive="true" value={target} disabled={busy}
            onChange={e => setTarget(e.currentTarget.value)}>
            {missingTarget && <option value={target} disabled>{t.missing}</option>}
            <option value="">{t.all}</option>
            {people.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}
          </select>}
          <button type="button" data-mm-label={t.send} data-mm-sensitive="true" data-primary
            disabled={!draft.trim() || tooLong || missingTarget || busy || !canFollow || waitingForLatest} onClick={send}>
            <IconInline name="arrowUp" />{t.send}
          </button>
        </div>
      </div>}
    </>}
  </aside>
}
