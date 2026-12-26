import { publicName, speakerName, type GroupStart, type GroupKind } from '../../src/group-chat'
import { participantKey, type GroupParticipant } from '../../src/group-members'
import { redact, type discussionSnapshot } from './group-context'
import { planFrom, reviewFrom, signature } from './protocol'

type Snapshot = ReturnType<typeof discussionSnapshot>
export type Contribution = {
  text: string
  tokens: number
  through: number
  shared: Snapshot['shared']
  reportedModel?: string
}
type DiscussionPort = {
  snapshot: () => Snapshot
  speak: (pick: GroupParticipant, instruction: string, context: Snapshot, extra: object) => Promise<Contribution>
  publish: (pick: GroupParticipant, kind: GroupKind, text: string, reply: Contribution) => Promise<void>
}

// 只负责编排对话。调用、存储、取消、重试和权限由外部运行时处理。
export async function runDiscussion(c: GroupStart, { speak, publish, snapshot }: DiscussionPort) {
  const { host, targets } = c

  const start = snapshot()
  const roster = targets.map((p, i) => ({ member: i + 1, model: redact(publicName(p)) }))
  const seen = new Set<string>()
  const reply = async (p: GroupParticipant, task: string | undefined, context: Snapshot) => {
    const answer = await speak(
      p,
      'You are a guest in a group conversation. Answer your assignment (or the goal if no assignment) directly with specific reasoning. Address objections if supplied. Do not speak for anyone else.',
      context,
      { yourName: redact(publicName(p)), ...(task ? { task: redact(task) } : {}) },
    )
    const key = participantKey(p) + '/' + signature(answer.text)
    if (seen.has(key)) throw new Error('repeat')
    seen.add(key)
    await publish(p, 'answer', answer.text, answer)
  }
  // 明确单点追问只唤醒被点名者，不再额外请求主持模型。
  if (targets.length === 1) {
    await reply(targets[0], undefined, start)
    return
  }
  const plan = await speak(
    host,
    'You are the moderator. Give one distinct, concise assignment to EACH invited guest in order. Return ONLY JSON {"criteria":"brief discussion focus","tasks":["one distinct question per guest", "..."]}. Match the number of guests. No Markdown. Each field under 900 characters.',
    start,
    { members: roster },
  )
  const parsed = planFrom(plan.text, targets.length)
  await publish(
    host,
    'plan',
    [parsed.criteria, ...parsed.tasks.map((task, i) => '@' + speakerName(targets[i]) + ' · ' + task)].join(
      '\n\n',
    ),
    plan,
  )
  // 首轮使用同一份不可变的上下文，不受他人回复速度影响。
  const answers = await Promise.allSettled(targets.map((p, i) => reply(p, parsed.tasks[i], start)))
  // 即使某位嘉宾失败，也让其余已发起的回答正常落盘。禁止把部分回答冒充完整共识。
  const failure = answers.find((a) => a.status === 'rejected')
  if (failure?.status === 'rejected') throw failure.reason
  const asked = new Set<string>()
  for (let i = 0; i <= c.revisions; i++) {
    const context = snapshot()
    const review = await speak(
      host,
      'Moderate the discussion using the actual replies. State evidence and disagreement. If needed ask one guest a specific counterargument to check. When no follow-ups remain, finish or ask the human. Return ONLY ONE JSON object, no markdown: {"action":"finish","summary":"conclusion","evidence":"support and caveats"} OR {"action":"ask","member":1,"reason":"specific objection","question":"follow-up"} OR {"action":"human","summary":"issue","question":"decision needed"}. Use 1-based member numbers. Each field under 1000 characters.',
      context,
      { members: roster, revisionsRemaining: c.revisions - i },
    )
    const result = reviewFrom(review.text, targets.length)
    if (result.action === 'finish') {
      await publish(host, 'summary', result.summary + '\n\n' + result.evidence, review)
      return
    }
    if (result.action === 'human') {
      await publish(host, 'decision', result.summary + '\n\n' + result.question, review)
      throw new Error('human')
    }
    if (i === c.revisions) throw new Error('limit')
    const key = signature(result.question)
    if (!key || asked.has(key)) throw new Error('repeat')
    asked.add(key)
    const guest = targets[result.member - 1]
    await publish(
      host,
      'question',
      '@' + speakerName(guest) + ' · ' + result.reason + '\n\n' + result.question,
      review,
    )
    await reply(guest, result.question, snapshot())
  }
}
