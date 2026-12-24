import type { Discussion, Line, Peer } from '../../src/collaboration'
import type { TextReply } from './turn'
import { planFrom, reviewFrom, signature } from './protocol'

type Speak = (peer: Peer, instruction: string, data: Record<string, unknown>) => Promise<TextReply>
type Publish = (kind: Line['kind'], from: Peer, text: string, to?: Peer, tokens?: number) => void

// AI 只能建议下一位成员，不能提供可执行命令、路径、会话 ID 或扩大参与名单。
export async function discuss(run: Discussion, speak: Speak, publish: Publish) {
  const { owner, peers, lines, mode } = run
  const goal = lines[0].text
  const members = peers.map((p, i) => ({ member: i + 1, role: p.title, project: p.project }))
  const worker = async (peer: Peer, task: string, criteria: string, review = '') => {
    const reply = await speak(
      peer,
      'Answer your assigned question concisely with reasons, a counterexample or an uncertainty. No greetings. Do not claim to have run tools. Do not reveal private context, keys, paths or unrelated discussion.',
      { goal, criteria, task, ...(review ? { review } : {}) },
    )
    const repeated = lines.some(
      (l) => l.kind === 'answer' && l.from === peer.threadId && signature(l.text) === signature(reply.text),
    )
    publish('answer', peer, reply.text, owner, reply.tokens)
    if (repeated) throw new Error('repeat')
  }
  if (mode === 'ask') {
    const question = await speak(
      owner,
      'Formulate one precise question for this teammate to help solve the stated goal. Return just that question. Do not disclose unrelated details.',
      { goal, members },
    )
    publish('question', owner, question.text, peers[0], question.tokens)
    await worker(peers[0], question.text, 'Address the question directly.')
    const final = await speak(
      owner,
      'Explain the answer to the user. State what remains uncertain. No additional requests.',
      { goal, question: question.text, answer: lines[lines.length - 1].text },
    )
    publish('summary', owner, final.text, undefined, final.tokens)
    return
  }
  const proposed = await speak(
    owner,
    `You coordinate a bounded discussion. Define verifiable criteria and a distinct assignment for EACH member in order. Include an independent critic. Output ONLY this JSON shape: ${JSON.stringify({ criteria: '...', tasks: peers.map((_, i) => 'assignment ' + (i + 1)) })}. Each field under 1000 characters.`,
    { goal, members },
  )
  function parse<T>(reply: TextReply, parser: (text: string, size: number) => T): T {
    try {
      return parser(reply.text, peers.length)
    } catch (error) {
      publish('review', owner, reply.text, undefined, reply.tokens)
      throw error
    }
  }
  const { criteria, tasks } = parse(proposed, planFrom)
  publish('plan', owner, criteria, undefined, proposed.tokens)
  for (const [i, peer] of peers.entries()) publish('task', owner, tasks[i], peer)
  // 首轮只给每人同一目标、条件和自己的分工。即使先收到答复，也不影响其他人的独立判断。
  await Promise.all(peers.map((peer, i) => worker(peer, tasks[i], criteria)))
  const asked = new Set<string>()
  for (let round = 0; round <= run.revisions; round++) {
    const record = lines
      .filter((l) => l.kind === 'answer' || l.kind === 'question')
      .map((line) => ({
        member: peers.findIndex((peer) => peer.threadId === (line.to === owner.threadId ? line.from : line.to)) + 1,
        kind: line.kind,
        text: line.text.slice(0, 3200),
      }))
    const judgment = await speak(
      owner,
      'Evaluate the acceptance criteria against the evidence. Agreement alone is not evidence. Respect explicit requirements for independent follow-up checks within the remaining rounds. Finish only with a supported conclusion. For missing evidence or unresolved disagreement ask a human, or if revisions remain ask ONE listed member to address a specific objection, including the relevant counterargument. Return exactly one JSON object, no markdown. Choices: {"action":"finish","summary":"...","evidence":"..."} or {"action":"human","summary":"...","question":"..."} or {"action":"ask","member":1,"reason":"...","question":"..."}. Use 1-based member numbers. Keep each field under 1000 characters.',
      { goal, criteria, members, tasks, record, revisionsRemaining: run.revisions - round },
    )
    const result = parse(judgment, reviewFrom)
    if (result.action === 'finish') {
      publish('summary', owner, result.summary + '\n\n' + result.evidence, undefined, judgment.tokens)
      return
    }
    if (result.action === 'human') {
      publish('review', owner, result.summary + '\n\n' + result.question, undefined, judgment.tokens)
      throw new Error('human')
    }
    const peer = peers[result.member - 1]
    const key = signature(result.question)
    if (!key || asked.has(key) || round === run.revisions) {
      publish('review', owner, result.reason + '\n' + result.question, undefined, judgment.tokens)
      throw new Error(asked.has(key) ? 'repeat' : 'limit')
    }
    asked.add(key)
    publish('question', owner, result.reason + '\n' + result.question, peer, judgment.tokens)
    await worker(
      peer,
      result.question,
      criteria,
      JSON.stringify({ reason: result.reason, responses: record.filter((l) => l.kind === 'answer') }),
    )
  }
}
