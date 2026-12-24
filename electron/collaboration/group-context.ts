import type { TranscriptItem, ChatMessageItem } from '../../src/components/types'
import { publicName, interruptedRounds } from '../../src/group-chat'

// 共享白名单只取已完成的公开文字。永远不展开附件、工具、思考、会话 ID 或 agent 的私有步骤。
export function redact(text: string) {
  return text
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '[hidden]')
    .replace(
      /(?:\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|password|secret|authorization|bearer|token)\b["']?\s*[:=]?\s*(?:bearer\s+)?["']?)[\w+/.=-]{5,}/gi,
      '[hidden]',
    )
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|AIza|xox[baprs]-)[\w-]{10,}/g, '[hidden]')
    .replace(/(?:\/(?:Users|home|private|Volumes|var|tmp)\/|[a-z]:\\Users\\)[^\s"'，。]+/gi, '[local path]')
}
function completed(items: TranscriptItem[]) {
  return items.filter(
    (m): m is ChatMessageItem => m.type === 'message' && m.status === 'done' && !!m.content.trim(),
  )
}
export function publicContext(items: TranscriptItem[]) {
  const recent = completed(items)
  // 保留本次讨论开始处的原问题、上文与第一条邀请。只带用户可见的记录，已中断的调度不再指挥新轮。
  const lines: { n: number; from: string; text: string }[] = []
  const stopped = interruptedRounds(recent)
  let first = -1
  for (let i = recent.length - 1; i >= 0; i--) {
    const group = recent[i].group
    if (group?.closed) break
    if (group?.kind === 'request' && !stopped.has(group.round)) first = i
  }
  const anchors = first > 0 ? [first - 2, first - 1, first].filter((i) => i >= 0) : first === 0 ? [0] : []
  let left = 12000
  function add(i: number, limit: number) {
    const m = recent[i]
    if (m.group && stopped.has(m.group.round)) return
    const from = m.group?.speaker ? publicName(m.group.speaker) : m.role
    const text = redact(m.content).slice(-Math.min(left, limit))
    lines.push({ n: i + 1, from, text })
    left -= text.length
  }
  for (const i of anchors) add(i, 1200)
  for (let i = recent.length - 1; i >= 0 && lines.length < 18 && left > 0; i--) {
    if (!anchors.includes(i)) add(i, 3600)
  }
  return lines.sort((a, b) => a.n - b.n)
}

export function branchContext(items: TranscriptItem[]) {
  const recent = completed(items)
  return publicContext(recent).map((line) => {
    const { role, group } = recent[line.n - 1]
    return { role, content: line.text, ...(group ? { group } : {}) }
  })
}
