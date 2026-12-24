import { useLayoutEffect, useRef, useState } from 'react'
import { HANDOFF_MAX_MESSAGES } from '../../chat-handoff'
import type { ClaudeChatAttachment } from '../../claude-chat-types'
import { useI18n } from '../../i18n/i18n'
import { quoteChat, type ReferenceDraft } from './composer-references'

type Props = {
  draft?: ReferenceDraft
  preview?: ClaudeChatAttachment
  onClose: () => void
  onAdd?: (attachment: ClaudeChatAttachment) => void
}

export function ComposerReferenceDialog({draft, preview, onClose, onAdd}: Props) {
  const { t, locale } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  const [selected, setSelected] = useState(() =>
    draft?.messages.find(message => message.id === draft.source.matchId)?.id ?? '')
  const quote = draft ? quoteChat(draft, selected, locale === 'zh' ? 'zh' : 'en') : undefined
  const item = preview ?? quote?.attachment
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog ref={ref} className="composer-reference-dialog" aria-label={t('chat.referencePreview')}
    onCancel={onClose} onClick={event => { if (event.target === ref.current) onClose() }}>
    <div>
      <header><strong>{t('chat.referencePreview')}</strong>
        <button type="button" data-mm-label={t('chat.closeReference')} onClick={onClose} aria-label={t('chat.closeReference')}>×</button>
      </header>
      <div className="composer-reference-source">{draft
        ? [draft.source.project,draft.source.title,draft.source.tool].filter(Boolean).join(' · ') : item?.name}</div>
      {draft && <label>{t('chat.referenceRange')}
        <select data-mm-label={t('chat.referenceRange')} data-mm-sensitive="true" value={selected} onChange={event => setSelected(event.currentTarget.value)}>
          <option value="">{t('chat.referenceRecent', { count: Math.min(HANDOFF_MAX_MESSAGES, draft.messages.length) })}</option>
          {draft.messages.map((message,i) => <option key={message.id} value={message.id}>
            {i + 1} · {t(message.role === 'user' ? 'chat.refUser' : 'chat.refAssistant')} · {message.content.slice(0,70)}
          </option>)}
        </select>
      </label>}
      {quote?.partial && <small>{t('chat.referencePartial')}</small>}
      <pre key={selected} data-mm-sensitive="true">{item?.text}</pre>
      <footer>
        <span>{t('chat.referenceHint')}</span>
        <button type="button" data-mm-label={t('chat.closeReference')} className="btn btn-ghost" onClick={onClose}>{t('chat.closeReference')}</button>
        {quote && onAdd && <button type="button" data-mm-label={t('chat.addReference')} className="btn btn-primary" disabled={!quote.count}
          onClick={() => onAdd(quote.attachment)}>{t('chat.addReference')}</button>}
      </footer>
    </div>
  </dialog>
}
