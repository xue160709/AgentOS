import { redact } from '../../src/discussion-redaction'
import type { TranscriptItem } from '../../src/components/types'
import {
  discussionTurns,
  MAX_SHARED_CHARS,
  MAX_SHARED_MESSAGES,
  packDiscussion,
  type SharedSize,
} from '../../src/discussion-context'

export { redact }

function selected(items: TranscriptItem[]) {
  return packDiscussion(discussionTurns(items).turns, MAX_SHARED_CHARS).entries
}

export function publicContext(items: TranscriptItem[]) {
  return selected(items).map((e) => e.line)
}

export function discussionSnapshot(items: TranscriptItem[], round: string) {
  // The broker owns this boundary. Apply it before ranking/compaction, including
  // future directed turns and interrupted restarts whose messages are skipped.
  let start = -1
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item.type === 'message' && item.group?.kind === 'request' && item.group.reopenAfter && !item.group.copied) {
      start = i
      break
    }
  }
  const history = discussionTurns(items, round)
  const { through } = history
  const turns = start < 0 ? history.turns : discussionTurns(
    items.slice(start).filter(i => i.type === 'message' && i.group && !i.group.copied), round,
  ).turns
  const request = turns.find(({ message: m }) => m.group?.round === round && m.group.kind === 'request')
  if (!request) throw new Error('changed')
  // The goal is already carried separately in the prompt. Count it once and preserve it in full.
  const goal = redact(request.message.content)
  const { entries, compacted } = packDiscussion(
    turns.filter((t) => t !== request),
    MAX_SHARED_CHARS - goal.length,
    MAX_SHARED_MESSAGES - 1,
  )
  const publicMessages = entries.map((e) => e.line)
  const shared: SharedSize = {
    messages: publicMessages.length + 1,
    characters: goal.length + publicMessages.reduce((n, line) => n + line.text.length, 0),
    compacted,
  }
  return { goal, publicMessages, shared, through }
}

export function branchContext(items: TranscriptItem[]) {
  return selected(items).map(({ turn: { message }, line }) => {
    const { role, group } = message
    return { role, content: line.text, ...(group ? { group } : {}) }
  })
}
