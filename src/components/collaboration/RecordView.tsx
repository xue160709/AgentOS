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
  return (
    <details className="discussion-card" open={expanded} data-testid="discussion-record">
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
