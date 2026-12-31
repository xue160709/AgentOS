import { useRef } from 'react'
import { useWorkspaceVoice, voiceEdit, voiceVisible } from '../../multimodal/workspace-voice'
import { backendDisplayName } from '../../model-pick'
import type { Discussion } from '../../collaboration'
import type { Send } from './fields'
import { useLabels } from './labels'

export function RecordView({
  d,
  threadId,
  insert,
  navigate,
  reply,
  edit,
  send,
  expanded,
  revise,
}: {
  d: Discussion
  threadId: string
  insert: (text: string) => void
  navigate: (id: string) => void
  reply: string
  edit: (value: string) => void
  send: Send
  expanded: boolean
  revise: () => void
}) {
  const label = useLabels()
  const people = [d.owner, ...d.peers]
  const name = (id: string) => people.find((p) => p.threadId === id)?.title ?? '—'
  const conclusion = d.lines.find((l) => l.kind === 'summary')
  const action = d.state === 'decision' ? [...d.lines].reverse().find((l) => l.kind === 'review') : undefined
  const card = useRef<HTMLDetailsElement>(null)
  useWorkspaceVoice([threadId, d.id, d.state, d.lines.length], {
    appendConclusion: () => {
      if (!card.current?.open || !conclusion?.text.trim()) return
      const input = document.querySelector<HTMLTextAreaElement>('textarea.chat-input')
      if (!input || !voiceVisible(input) || input.disabled || input.readOnly) return
      const before = input.value
      const expected = before + (before.trim() && !before.endsWith('\n') ? '\n' : '') + conclusion.text.trim()
      return voiceEdit([d.id, before, conclusion.text], () => insert(conclusion.text), () => input.value === expected)
    },
    resumeDiscussion: () => {
      if (!card.current?.open || d.mode === 'mail' || d.state === 'running' || threadId !== d.owner.threadId) return
      const expected = (d.lines[0].text + '\n\n' + d.lines[d.lines.length - 1].text + '\n').slice(0, 5000)
      return voiceEdit([d.id, expected, d.peers], revise, () =>
        document.querySelector<HTMLTextAreaElement>('[data-testid=discussion-goal]')?.value === expected &&
        d.peers.every((peer, i) => document.querySelectorAll<HTMLSelectElement>('[data-testid=target-thread]')[i]?.value === peer.threadId))
    },
  }, card)
  return (
    <details ref={card} className="discussion-card" open={expanded} data-testid="discussion-record">
      <summary data-mm-label={label(d.mode)}>
        <small>
          {label(d.mode)} · {label(d.state)}
        </small>
        <strong>{d.lines[0].text.slice(0, 90)}</strong>
      </summary>
      {d.reason && (
        <p className="discussion-error" role="status">
          {label(d.reason)}
        </p>
      )}
      {(conclusion || action) && (
        <div className="discussion-result">
          <strong>{label(conclusion ? 'summary' : 'review')}</strong>
          <div className="discussion-text">{(conclusion ?? action)?.text}</div>
          <button
            data-mm-label={label('draft')}
            data-mm-sensitive="true"
            data-testid="discussion-result-draft"
            onClick={() => insert((conclusion ?? action)!.text)}
          >
            {label('draft')}
          </button>
        </div>
      )}
      <div className="discussion-people">
        {people.map((p) => (
          <button
            data-mm-label={label('thread')}
            data-mm-sensitive="true"
            key={p.threadId}
            disabled={threadId === p.threadId}
            onClick={() => navigate(p.threadId)}
          >
            {p.project} / {p.title}
            {p.pick ? ' · ' + backendDisplayName(p.pick.backendId) : ''}
          </button>
        ))}
      </div>
      {d.mode !== 'mail' && (
        <small>
          {d.calls} {label('calls')} · {d.spent.toLocaleString()} / {d.budget.toLocaleString()} Token
        </small>
      )}
      {d.lines.map((line, i) =>
        line === conclusion || line === action ? null : (
          <div key={i} className="discussion-line">
            <small>
              {label(
                line.kind === 'question' ? 'ask' : line.kind === 'mail' && d.mode !== 'mail' ? 'topic' : line.kind,
              )}{' '}
              · {name(line.from)}
              {line.to ? ' → ' + name(line.to) : ''}
            </small>
            <div className="discussion-text">{line.text}</div>
            {(d.mode === 'mail' || line.kind === 'answer') && (
              <button data-mm-label={label('draft')} data-mm-sensitive="true" onClick={() => insert(line.text)}>
                {label('draft')}
              </button>
            )}
          </div>
        ),
      )}
      {d.mode === 'mail' ? (
        <>
          <textarea
            data-mm-label={label('reply')}
            data-mm-sensitive="true"
            value={reply}
            data-testid="mail-reply"
            maxLength={6000}
            placeholder={label('reply')}
            onChange={(e) => edit(e.target.value)}
          />
          <button
            data-mm-label={label('reply')}
            data-mm-sensitive="true"
            disabled={!reply.trim()}
            onClick={async () => {
              if (await send({ kind: 'reply', threadId, discussion: d.id, id: crypto.randomUUID(), text: reply }))
                edit('')
            }}
          >
            {label('reply')}
          </button>
        </>
      ) : (
        d.state !== 'running' &&
        threadId === d.owner.threadId && (
          <button data-mm-label={label('continue')} onClick={revise}>
            {label('continue')}
          </button>
        )
      )}
    </details>
  )
}
