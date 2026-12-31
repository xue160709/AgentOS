import { useVoiceState, useWorkspaceVoice, voiceEdit } from '../../multimodal/workspace-voice'
import { useState, useEffect, useRef, type ReactNode } from 'react'
import { backendDisplayName, modelRowForPick } from '../../model-pick'
import type { Aside } from '../../collaboration'
import type { EditProps, Send } from './fields'
import { useLabels } from './labels'
import { MediaText } from '../chat/MediaText'
import { ModelSelect } from './models'

export function SideChat({
  threadId,
  model,
  catalog,
  editor,
  fields,
  patch,
  pending,
  send,
  add,
  navigate,
  aside,
  notice,
}: EditProps & {
  send: Send
  add: (text: string) => void
  navigate: (id: string) => void
  aside: Aside
  notice: ReactNode
}) {
  const label = useLabels()
  const turns = aside.turns
  const [confirm, setConfirm] = useState(false)
  const scroll = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const last = turns[turns.length - 1]
  const pick = fields.pick ?? last?.pick ?? model
  const running = last?.state === 'running'
  const ready = !!modelRowForPick(catalog?.rows ?? [], pick)
  useEffect(() => {
    if (stick.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [last?.answer, turns.length])
  const restore = (turn: Aside['turns'][number]) => {
    patch({ question: turn.question, quote: turn.quote ?? '' })
    editor.current?.focus()
  }
  const draft = useVoiceState(fields)
  useWorkspaceVoice(!running && !pending && !fields.question && !fields.quote && last && [threadId, last.id, last.state], {
    restoreAside: () => last && (last.state === 'failed' || last.state === 'stopped') && !!last.quote &&
      voiceEdit([last.id, last.question, last.quote], () => restore(last),
        () => draft.current.question === last.question && draft.current.quote === last.quote),
  }, editor)
  const ask = async () => {
    if (!pick || !ready || running || !fields.question.trim()) return
    stick.current = true
    if (
      await send({
        kind: 'btw',
        threadId,
        id: crypto.randomUUID(),
        question: fields.question,
        quote: fields.quote || undefined,
        pick,
      })
    ) {
      patch({ question: '', quote: '', pick })
      setConfirm(false)
    }
  }
  return (
    <div className="discussion-panel" data-testid="btw-panel">
      <div className="discussion-top">
        <ModelSelect value={pick} change={(pick) => patch({ pick })} disabled={running} catalog={catalog} />
        <small>{label('note')}</small>
      </div>
      <div
        className="discussion-stream"
        ref={scroll}
        onScroll={(e) => {
          const n = e.currentTarget
          stick.current = n.scrollHeight - n.clientHeight - n.scrollTop < 46
        }}
      >
        {!turns.length && (
          <div className="discussion-empty">
            <strong>{label('btw')}</strong>
            <p>{label('intro')}</p>
            <small>{label(fields.quote ? 'quoteOnly' : 'context')}</small>
          </div>
        )}
        {turns.map((t) => (
          <section key={t.id} className="btw-turn">
            {t.quote && <blockquote><MediaText text={t.quote}/></blockquote>}
            <div className="discussion-question"><MediaText text={t.question}/></div>
            <small>
              {backendDisplayName(t.pick.backendId)} · {t.pick.anthropicModel}
              {t.tokens !== undefined ? ' · ' + t.tokens.toLocaleString() + ' Token' : ''}
            </small>
            {t.answer && (
              <div className="discussion-text" data-testid="btw-answer">
                <MediaText text={t.answer}/>
              </div>
            )}
            {t.state === 'running' && (
              <span role="status" className="discussion-working">
                {label('progress')}…
              </span>
            )}
            {t.state === 'done' && (
              <button
                data-mm-label={label('draft')}
                title={label('addHint')}
                aria-description={label('addHint')}
                data-mm-sensitive="true"
                data-testid="btw-add"
                onClick={() => add(t.answer!)}
              >
                {label('draft')}
              </button>
            )}
            {(t.state === 'failed' || t.state === 'stopped') && (
              <p>
                {label(t.reason ?? t.state)}{' '}
                <button
                  data-mm-label={label('retry')}
                  onClick={() => restore(t)}
                >
                  {label('retry')}
                </button>
              </p>
            )}
          </section>
        ))}
      </div>
      <div className="discussion-bottom">
        {notice}
        {turns.length > 0 && (
          <div className="discussion-row">
            <button
              data-mm-label={label(aside.promoted ? 'saved' : 'promote')}
              data-mm-sensitive="true"
              disabled={running || pending || !turns.some((t) => t.state === 'done')}
              data-testid="btw-promote"
              onClick={async () => {
                const created = (await send({ kind: 'promote', threadId, id: crypto.randomUUID() }))?.createdThread
                if (created) navigate(created)
              }}
            >
              {label(aside.promoted ? 'saved' : 'promote')}
            </button>
            <button
              data-testid="btw-clear"
              data-mm-label={label(confirm ? 'confirmClear' : 'clear')}
              disabled={pending}
              onClick={async () => {
                if (!confirm) return setConfirm(true)
                if (await send({ kind: 'clear', threadId })) {
                  setConfirm(false)
                  patch({ quote: '', question: '' })
                }
              }}
              onBlur={() => setConfirm(false)}
            >
              {label(confirm ? 'confirmClear' : 'clear')}
            </button>
          </div>
        )}
        {fields.quote && (
          <blockquote>
            <button data-mm-label={label('close')} aria-label={label('close')} onClick={() => patch({ quote: '' })}>
              ×
            </button>
            {fields.quote}
          </blockquote>
        )}
        {turns.length > 0 && <small>{label('follow')}</small>}
        <textarea
          data-mm-label={label(turns.length ? 'more' : 'question')}
          data-mm-sensitive="true"
          data-testid="btw-input"
          maxLength={6000}
          ref={editor}
          placeholder={label(turns.length ? 'more' : 'question')}
          value={fields.question}
          onChange={(e) => patch({ question: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void ask()
            }
          }}
        />
        {running ? (
          <button
            data-testid="btw-stop"
            data-mm-label={label('stop')}
            className="discussion-main"
            onClick={() => void send({ kind: 'stop', threadId, id: last.id })}
          >
            {label('stop')}
          </button>
        ) : (
          <button
            data-mm-label={label('send')}
            data-mm-sensitive="true"
            className="discussion-main"
            data-testid="btw-send"
            disabled={!ready || pending || !fields.question.trim()}
            onClick={() => void ask()}
          >
            {label('send')}
          </button>
        )}
      </div>
    </div>
  )
}
