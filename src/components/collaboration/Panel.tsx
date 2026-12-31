import { isInternalHome } from '../../bot-profiles'
import { useEffect, useRef, useState } from 'react'
import type { ChatModelPick } from '../../claude-chat-types'
import type { CollaborationView } from '../../collaboration'
import { SideChat } from './SideChat'
import { DiscussionForm } from './DiscussionForm'
import { RecordView } from './RecordView'
import { blank, empty, type Fields, type Prefill, type Send } from './fields'
export type { Fields, Prefill } from './fields'
import type { ThreadMetadata, WorkspaceProject } from '../types'
import { useLabels } from './labels'
import { useCatalog } from './models'
import './panel.css'
type Props = {
  thread: ThreadMetadata
  projects: WorkspaceProject[]
  threads: ThreadMetadata[]
  model?: ChatModelPick
  active: 'btw' | 'team' | undefined
  insert: (text: string) => void
  navigate: (id: string) => void
  prefill?: Prefill
  consumed: () => void
  drafts: Map<string, Fields>
}

export function CollaborationPanel({
  thread,
  projects,
  threads,
  model,
  active,
  insert,
  navigate,
  prefill,
  consumed,
  drafts,
}: Props) {
  const label = useLabels()
  const threadId = thread.id
  const [fields, set] = useState(() => drafts.get(threadId) ?? blank(thread.projectId))
  const patch = (update: Partial<Fields>) => set((previous) => ({ ...previous, ...update }))
  useEffect(() => {
    drafts.set(threadId, fields)
  }, [drafts, threadId, fields])
  const [view, show] = useState<CollaborationView>()
  const [issue, fail] = useState('')
  const [hint, hintAt] = useState('')
  const [pending, setPending] = useState(false)
  const [form, setForm] = useState<boolean>()
  const [focus, setFocus] = useState<string>()
  const sending = useRef(false)
  const alive = useRef(true)
  const editor = useRef<HTMLTextAreaElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const catalog = useCatalog(!!active)
  const data = (v: CollaborationView) => show((old) => (old && old.revision > v.revision ? old : v))
  const send: Send = async (command) => {
    if (sending.current) return
    sending.current = true
    setPending(true)
    fail('')
    hintAt('')
    try {
      const response = await window.desktop?.collaborate?.(command)
      if (!alive.current) return
      if (!response?.ok) {
        fail(response?.error ?? 'error')
        return
      }
      data(response.value)
      return response.value
    } catch {
      if (alive.current) fail('error')
    } finally {
      sending.current = false
      if (alive.current) setPending(false)
    }
  }
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    if (!active) return
    let valid = true
    let queued = false
    const refresh = async () => {
      if (queued) return
      queued = true
      try {
        const response = await window.desktop?.collaborate?.({
          kind: active === 'team' && !form ? 'read' : 'get',
          threadId,
        })
        if (!valid) return
        if (response?.ok) data(response.value)
        else fail(response?.error ?? 'error')
      } catch {
        if (valid) fail('error')
      } finally {
        queued = false
      }
    }
    // 刷新期间如果又收到结束事件，必须再取一次，避免 UI 留在运行中。
    let dirty = false
    const changed = async () => {
      if (queued) {
        dirty = true
        return
      }
      do {
        dirty = false
        await refresh()
      } while (valid && dirty)
    }
    void changed()
    const off = window.desktop?.onCollaborationChanged?.((notice) => {
      if (!notice.groupThreadId) void changed()
    })
    return () => {
      valid = false
      off?.()
    }
  }, [active, threadId, form])
  useEffect(() => {
    if (prefill?.threadId !== threadId || prefill.tab !== active) return
    const text = prefill.text.slice(0, 6000)
    if (active === 'btw') patch(prefill.asQuestion ? { question: text } : { quote: text })
    else {
      if (prefill.asTeamGoal) {
        const targets = fields.targets.slice(0, 3)
        while (targets.length < 2) targets.push(empty(thread.projectId))
        patch({ mode: 'team', goal: text, targets })
      } else patch(prefill.target ? { mode: 'mail', targets: [prefill.target] } : { goal: text })
      setForm(true)
    }
    hintAt(prefill.text.length > 6000 ? 'excerpt' : '')
    consumed()
    requestAnimationFrame(() => editor.current?.focus())
  }, [prefill, active, threadId, consumed])
  useEffect(() => {
    if (active) {
      editor.current?.focus()
    }
  }, [active, !!view])
  useEffect(() => {
    if (!hint) return
    const timer = setTimeout(() => hintAt(''), 3000)
    return () => clearTimeout(timer)
  }, [hint])
  if (!active) return null
  if (!view)
    return (
      <div className="discussion-panel discussion-top">
        <p role="status">{label(issue || 'loading')}</p>
      </div>
    )

  const add = (text: string) => {
    insert(text)
    hintAt('added')
  }
  const mode = fields.mode
  const discussions = view?.discussions ?? []
  const composing = form ?? !discussions.length
  const current = discussions.find((d) => d.state === 'running')
  const start = async () => {
    const id = crypto.randomUUID()
    if (
      await send({
        kind: 'start',
        threadId,
        id,
        mode,
        text: fields.goal,
        targets: fields.targets,
        budget: fields.budget,
        revisions: fields.revisions,
      })
    ) {
      setFocus(id)
      setForm(false)
      patch({ goal: '' })
      if (scroll.current) scroll.current.scrollTop = 0
    }
  }
  const notice = (
    <>
      {issue && (
        <p className="discussion-error" role="alert">
          {label(issue)}
        </p>
      )}
      {hint && (
        <p role="status" className="discussion-hint" data-mm-ignore={hint === 'added' ? 'true' : undefined}>
          {label(hint)}
        </p>
      )}
    </>
  )

  const editProps = { threadId, model, catalog, editor, fields, patch, pending }
  if (active === 'btw')
    return <SideChat {...editProps} send={send} add={add} navigate={navigate} aside={view.aside} notice={notice} />
  return (
    <div className="discussion-panel" data-testid="team-panel">
      {current && (
        <div className="discussion-live discussion-row">
          <small role="status">
            {label('active')} ·{' '}
            {[current.owner, ...current.peers]
              .filter((p) => current.active.includes(p.threadId))
              .map((p) => p.title)
              .join(', ') || label('progress')}
          </small>
          <button
            data-mm-label={label('stop')}
            data-testid="discussion-stop"
            onClick={() => void send({ kind: 'stop', threadId, id: current.id })}
          >
            {label('stop')}
          </button>
        </div>
      )}
      <div className="discussion-stream" ref={scroll}>
        {discussions.length > 0 && (
          <div className="discussion-row discussion-switch">
            <strong>{label(composing ? 'new' : 'discussions')}</strong>
            <button
              data-mm-label={label(composing ? 'discussions' : 'new')}
              onClick={() => {
                setForm(!composing)
                fail('')
              }}
            >
              {label(composing ? 'discussions' : 'new')}
            </button>
          </div>
        )}
        {composing ? (
          <DiscussionForm
            {...editProps}
            projectId={thread.projectId}
            projects={projects.filter((p) => !isInternalHome(p.id))}
            threads={threads.filter((t) => !isInternalHome(t.projectId))}
            start={start}
          />
        ) : (
          discussions.map((d, index) => (
            <RecordView
              key={d.id}
              d={d}
              expanded={focus ? d.id === focus : index === 0}
              threadId={threadId}
              insert={add}
              send={send}
              navigate={navigate}
              reply={fields.replies[d.id] ?? ''}
              edit={(text) => patch({ replies: { ...fields.replies, [d.id]: text } })}
              revise={() => {
                patch({
                  goal: (d.lines[0].text + '\n\n' + d.lines[d.lines.length - 1].text + '\n').slice(0, 5000),
                  mode: d.mode,
                  targets: d.peers.map(({ threadId, projectId }) => ({ threadId, projectId })),
                })
                setForm(true)
                requestAnimationFrame(() => editor.current?.focus())
              }}
            />
          ))
        )}
      </div>
      {/* Removing the whole acknowledgment row has the same meaning as
          removing its text in SideChat. Keep errors and warnings observable. */}
      {(issue || hint) && (
        <div className="discussion-bottom" data-mm-ignore={!issue && hint === 'added' ? 'true' : undefined}>
          {notice}
        </div>
      )}
    </div>
  )
}
