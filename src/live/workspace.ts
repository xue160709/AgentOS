import type { ChatMessageItem, ThreadRunStatus, TranscriptItem } from '../components/types'
import type { AgentPhase, LiveTool, LiveWatch } from './contract'

// 只看最新一轮的可见正文。没有新结果时不回退到上一轮，也不取附件、工具输入或思考过程。
export function liveExchange(items: TranscriptItem[], running?: ThreadRunStatus, tool?: LiveTool, watch?: LiveWatch) {
  let answer: ChatMessageItem | undefined
  let question: ChatMessageItem | undefined
  for (let i = items.length - 1; i >= 0; i--) {
    const row = items[i]
    if (row.type !== 'message') continue
    if (row.role === 'user') { question = row; break }
    answer ??= row
  }
  const phase: AgentPhase = running ?? (answer?.status === 'streaming' ? 'running' : answer?.status ?? 'idle')
  let excerpt: string | undefined
  if (tool === 'get_conversation_summary' || tool === 'get_task_result') {
    const lines = []
    if (tool === 'get_conversation_summary' && question?.content) lines.push('User: ' + question.content.slice(0, 360))
    if (phase === 'done' && answer?.content) lines.push('Agent: ' + answer.content.slice(0, 900))
    excerpt = lines.join('\n').trim().replace(/(?:AIza[\w-]{20,}|sk-[\w-]{12,}|(?:api[_-]?key|password|token|bearer)\s*[:=]?\s*\S+)/gi, '[…]')
  }
  // 后台完成通知必须属于刚才批准的用户消息。仅在本地比较，不回传聊天正文。
  const matches = !!watch && !!question && question.id !== watch.previousQuestion &&
    (watch.questionId ? question.id === watch.questionId : question.content.trim() === watch.prompt)
  return { phase, questionId: question?.id, excerpt, matches }
}
