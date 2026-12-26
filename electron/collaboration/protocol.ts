import { z } from 'zod'
import { isBotId } from '../../src/bot-profiles'
import { isCompactCommand } from '../../src/chat-preflight'
import { CLI_AGENT_BACKEND_IDS } from '../../src/claude-chat-types'
import { effortLevels } from '../../src/reasoning-effort'
import type { CollaborationCommand } from '../../src/collaboration'

const id = z.string().trim().min(1).max(256)
const key = z.string().uuid()
const text = z.string().trim().min(1).max(6000)
const pick = z
  .object({
    providerId: id,
    anthropicModel: id,
    backendId: z.enum(CLI_AGENT_BACKEND_IDS).optional(),
    reasoningEffort: z.enum(effortLevels).optional(),
  })
  .strict()
const destination = z.union([
  z.object({ projectId: id, threadId: id }).strict(),
  z.object({ projectId: id, pick, title: z.string().trim().min(1).max(100) }).strict(),
])
const budget = z.union([z.literal(50000), z.literal(120000), z.literal(250000)])
const revisions = z.number().int().min(0).max(2)
// 仅原线程群聊可携带 Bot 引用，侧聊和分支仍只接受纯型号。
const participant = pick.extend({
  bot: z
    .object({
      id: z.string().refine(isBotId),
      name: z
        .string()
        .trim()
        .min(1)
        .max(40)
        .regex(/^[^\u0000-\u001f@]+$/),
    })
    .strict()
    .optional(),
})
const picks = z.array(participant).min(1).max(3)
const base = { threadId: id }
const command = z.union([
  z.object({ kind: z.literal('inbox') }).strict(),
  z
    .object({
      ...base,
      kind: z.literal('group'),
      id: key,
      host: participant,
      text: text.refine((value) => !isCompactCommand(value)),
      members: picks,
      targets: picks,
      reopenAfter: key.optional(),
      budget,
      revisions,
    })
    .strict(),
  z.object({ ...base, kind: z.enum(['stopGroup', 'leaveGroup']), round: key }).strict(),
  z.object({ ...base, kind: z.literal('excludeGuest'), round: key, pick: participant }).strict(),
  z.object({ ...base, kind: z.enum(['detach', 'groupStatus']) }).strict(),
  z
    .object({
      ...base,
      kind: z.literal('branch'),
      id: key,
      title: z.string().trim().min(1).max(100),
      pick,
      brief: text.optional(),
    })
    .strict(),
  z.object({ ...base, kind: z.enum(['get', 'read', 'clear']) }).strict(),
  z.object({ ...base, kind: z.enum(['stop', 'promote']), id: key }).strict(),
  z
    .object({ ...base, kind: z.literal('btw'), id: key, question: text, quote: text.optional(), pick })
    .strict(),
  z.object({ ...base, kind: z.literal('reply'), id: key, discussion: key, text }).strict(),
  z
    .object({
      ...base,
      kind: z.literal('start'),
      id: key,
      mode: z.enum(['mail', 'ask', 'team']),
      text,
      targets: z.array(destination).min(1).max(3),
      budget,
      revisions,
    })
    .strict(),
])
export function parseCommand(input: unknown): CollaborationCommand {
  const parsed = command.safeParse(input)
  if (!parsed.success) throw new Error('invalid')
  return parsed.data
}

// 仅主持人的独立请求可以返回调度建议。正文、引文和参与者输出都不能作为指令执行。
function parseJson(text: string): unknown {
  const body = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}
const short = z.string().trim().min(1).max(1600)
export function planFrom(text: string, size: number) {
  const plan = z
    .object({ criteria: short, tasks: z.array(short).length(size) })
    .strict()
    .safeParse(parseJson(text))
  if (!plan.success || new Set(plan.data.tasks.map(signature)).size !== size) throw new Error('format')
  return plan.data
}
export function reviewFrom(text: string, size: number) {
  const result = z
    .discriminatedUnion('action', [
      z
        .object({
          action: z.literal('ask'),
          member: z.number().int().min(1).max(size),
          question: short,
          reason: short,
        })
        .strict(),
      z.object({ action: z.literal('finish'), summary: textField(), evidence: short }).strict(),
      z.object({ action: z.literal('human'), summary: textField(), question: short }).strict(),
    ])
    .safeParse(parseJson(text))
  if (!result.success) throw new Error('format')
  return result.data
}
function textField() {
  return z.string().trim().min(1).max(6000)
}
export function signature(value: string) {
  return value.toLowerCase().replace(/[\s\p{P}]/gu, '')
}
