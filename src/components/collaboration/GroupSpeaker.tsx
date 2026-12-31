import { useRef } from 'react'
import { sameName, useWorkspaceVoice, voiceEdit, voiceVisible } from '../../multimodal/workspace-voice'
import type { GroupMessage } from '../../group-chat'
import { speakerName, identity } from '../../group-chat'
import { BotAvatar } from '../bots/BotRail'
import { useLabels } from './labels'

export function GroupSpeaker({ group }: { group: GroupMessage }) {
  const label = useLabels()
  const p = group.speaker
  const details = useRef<HTMLDetailsElement>(null)
  useWorkspaceVoice(p && [group.round, group.through, identity(p)], {
    memberSpeech: ([name]) => {
      const node = details.current
      if (!p || !node || !sameName(speakerName(p), name)) return
      const speakers = Array.from(node.closest('#chat-transcript')?.querySelectorAll('.group-speaker') ?? [])
        .filter(el => voiceVisible(el) && sameName(el.querySelector('strong')?.textContent ?? '', name))
      if (speakers.at(-1) !== node.parentElement || speakers.some(el => el.getAttribute('title') !== identity(p))) return
      return voiceEdit([group.round, group.through], () => {
        node.open = true
        node.scrollIntoView({ block: 'nearest' })
      }, () => node.open)
    },
  }, details)
  if (!p) return null
  const role = {
    plan: 'groupPlan', question: 'groupQuestion', summary: 'groupSummary',
    decision: 'decision', answer: 'answer', request: 'topic',
  }[group.kind]
  return (
    <div
      className="group-speaker"
      data-testid="group-speaker"
      data-kind={group.kind}
      data-bot-id={p.bot?.id}
      data-backend={p.backendId ?? 'claude-code'}
      title={identity(p)}
    >
      {p.bot && <BotAvatar bot={p.bot} />}
      <strong>{speakerName(p)}</strong>
      <span className="group-role">{label(role)}</span>
      {group.shared?.compacted && <span data-testid="group-compacted">{label('compacted')}</span>}
      <details ref={details} className="group-info">
        <summary data-mm-label={label('groupInfo')}>{label('groupInfo')}</summary>
        <span>{identity(p)}</span>
        {group.reportedModel && group.reportedModel !== p.anthropicModel && <span> · {group.reportedModel}</span>}
        {group.through > 0 && <span> · {label('seen')}{group.through}{label('seenSuffix')}</span>}
        {group.tokens && <span> · {group.tokens.toLocaleString()} Token</span>}
      </details>
    </div>
  )
}
