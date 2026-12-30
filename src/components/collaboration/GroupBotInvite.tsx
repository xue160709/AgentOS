import type { BotProfile } from '../../bot-profiles'
import { identity } from '../../group-chat'
import { sameParticipant, type GroupParticipant } from '../../group-members'
import { modelRowForPick, type ModelPickMenuRow } from '../../model-pick'
import { useLabels } from './labels'

type Props = {
  profiles: readonly BotProfile[]
  candidates: GroupParticipant[]
  selected: GroupParticipant[]
  rows: ModelPickMenuRow[]
  disabled: boolean
  selectionLocked: boolean
  onToggle: (pick: GroupParticipant) => void
  onDone: () => void
}

export function GroupBotInvite({ profiles, candidates, selected, rows, disabled, selectionLocked, onToggle, onDone }: Props) {
  const label = useLabels()
  if (!candidates.length) return null
  return (
    <div className="group-bot-invite" role="group" aria-label={label('inviteBots')}>
      <div className="group-line">
        <span>{label('inviteBots')}</span>
        {candidates.map((pick) => {
          const bot = profiles.find((p) => p.id === pick.bot?.id)
          if (!bot) return null
          const checked = selected.some((p) => sameParticipant(p, pick))
          const available = !!modelRowForPick(rows, pick)
          const detail = [bot.name, bot.role, !available && label('botUnavailable')].filter(Boolean).join(' · ')
          return (
            <button
              key={bot.id}
              type="button"
              data-testid="group-bot-option"
              data-bot-id={bot.id}
              data-mm-label={detail}
              title={detail + '\n' + identity(pick)}
              disabled={disabled || selectionLocked || (!available && !checked)}
              aria-pressed={checked}
              onClick={() => onToggle(pick)}
            >
              {detail}
            </button>
          )
        })}
        <button
          type="button"
          className="group-bot-done"
          data-testid="group-bot-done"
          data-mm-label={label('donePickingBots')}
          disabled={disabled}
          onClick={onDone}
        >
          {label('donePickingBots')}
        </button>
      </div>
      <span>{label('botGroupNote')}</span>
    </div>
  )
}
