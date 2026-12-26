import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { identity } from '../../group-chat'
import { participantKey, type GroupParticipant } from '../../group-members'
import { useLabels } from './labels'

type ReviewProps = {
  title: string
  busy?: boolean
  cancel: () => void
  children: ReactNode
}

// Render outside the composer form so Enter or an unrelated draft cannot submit it.
export function GroupReview({ title, busy, cancel, children }: ReviewProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])
  return createPortal(
    <dialog className="bot-group-dialog no-drag" aria-label={title} ref={dialog}
      onCancel={event => { event.preventDefault(); if (!busy) cancel() }}>
      <div className="group-review">
        <h2>{title}</h2>
        {children}
      </div>
    </dialog>,
    document.body,
  )
}

type ReinviteProps = {
  host?: GroupParticipant
  guests: GroupParticipant[]
  available: (pick: GroupParticipant) => boolean
  busy: boolean
  locked: boolean
  error: string
  cancel: () => void
  submit: (members: GroupParticipant[], text: string) => void
}

export function ReinviteGroup({ host, guests, available, busy, locked, error, cancel, submit }: ReinviteProps) {
  const label = useLabels()
  const [checked, setChecked] = useState(() => guests.filter(available).map(participantKey))
  // Deliberately independent of the private composer and its attachments.
  const [text, setText] = useState('')
  const selected = guests.filter(p => checked.includes(participantKey(p)) && available(p))
  return <GroupReview title={label('reinvite')} busy={busy} cancel={cancel}>
    <p>{label('host')} · {host ? identity(host) : label('unavailableOwner')}</p>
    <fieldset disabled={busy}>
      <legend>{label('guests')}</legend>
      {guests.map(p => {
        const key = participantKey(p)
        const ready = available(p)
        return <label key={key} className="group-review-member">
          <input type="checkbox" data-mm-label={identity(p)} data-testid="group-review-member"
            checked={ready && checked.includes(key)} disabled={!ready}
            onChange={event => setChecked(event.target.checked ? [...checked, key] : checked.filter(id => id !== key))} />
          <span>{identity(p)}{!ready && ' · ' + label('guestUnavailable')}</span>
        </label>
      })}
    </fieldset>
    <label>{label('reinviteTopic')}
      <textarea data-mm-label={label('reinviteTopic')} data-mm-sensitive="true" data-testid="group-reinvite-text"
        rows={3} maxLength={6000} disabled={busy} value={text} onChange={event => setText(event.target.value)} />
    </label>
    <p>{label('reinviteNotice')}</p>
    {error && <p role="alert">{error}</p>}
    <footer>
      <button type="button" className="btn btn-ghost" data-testid="group-reinvite-cancel"
        data-mm-label={label('cancel')} disabled={busy} onClick={cancel}>{label('cancel')}</button>
      <button type="button" className="btn btn-primary" data-testid="group-reinvite-start"
        data-mm-label={label('reinviteStart')} data-mm-sensitive="true"
        disabled={!host || !selected.length || !text.trim() || locked || busy}
        onClick={() => submit(selected, text.trim())}>{busy ? label('loading') : label('reinviteStart')}</button>
    </footer>
  </GroupReview>
}
