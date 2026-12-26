import type { GroupMessage } from '../../group-chat'
import { speakerName, identity } from '../../group-chat'
import { backendDisplayName } from '../../model-pick'
import { useLabels } from './labels'

export function GroupSpeaker({ group }: { group: GroupMessage }) {
  const label = useLabels()
  const p = group.speaker
  if (!p) return null
  const host = group.kind !== 'answer'
  return (
    <div
      className="group-speaker"
      data-testid="group-speaker"
      data-kind={group.kind}
      data-bot-id={p.bot?.id}
      data-backend={p.backendId ?? 'claude-code'}
      title={identity(p)}
    >
      <strong>{speakerName(p)}</strong>
      <span>
        {backendDisplayName(p.backendId)}
        {group.reportedModel ? ' · ' + group.reportedModel : p.bot ? ' · ' + p.anthropicModel : ''}
      </span>
      {host && <span className="group-role">{label(group.kind === 'summary' ? 'summary' : 'host')}</span>}
      <span>
        {label('seen')}
        {group.through}
        {label('seenSuffix')}
      </span>
      {group.shared?.compacted && <span data-testid="group-compacted">{label('compacted')}</span>}
      {group.tokens && <span>{group.tokens.toLocaleString()} Token</span>}
    </div>
  )
}
