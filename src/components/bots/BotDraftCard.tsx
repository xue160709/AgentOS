import type { BotSuggestion } from '../../bot-draft'
import './bot-draft.css'

export function BotDraftCard({ draft, action, apply }: {
  draft: BotSuggestion; action?: string; apply?: () => void
}) {
  return <section className="bot-draft-card" data-mm-sensitive="true">
    <strong>{draft.name}</strong>
    <div>{draft.role}</div>
    <div className="bot-draft-body">{draft.instructions}</div>
    {action && apply && <button className="btn btn-primary" type="button" data-mm-label={action}
      onClick={apply}>{action}</button>}
  </section>
}
