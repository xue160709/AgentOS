import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { AgentStep, ChatSubagentItem, ChatToolItem, TranscriptItem } from '../../src/components/types'
import { dayStart, type NativeChat, type Tokens, type ToolId } from '../../src/cli-activity'
import { blocks, fields, preview, stringOf, type Fields } from '../agent-backends/timeline'
import { difference, normalizeTokens, sumTokens } from './usage'
import { database, inside, scanLines, validId } from './files'

export type Source = {
  tool: ToolId
  id: string
  title: string
  project: string
  model: string
  time: number
  parent?: string
  hidden?: boolean
  start?: number
  root: string
  file: string
  stamp?: string
  counts?: Tokens
  children?: Source[]
  role?: string
  forked?: boolean
  paginated?: boolean
}
export type Daily = { time: number; model: string; counts: Tokens }
export type Turn = {
  time: number
  text: string
  steps: AgentStep[]
  answer: string
  counts?: Tokens
  children: Map<string, string>
}
export const label = (s: unknown) => preview(stringOf(s).replace(/\s+/g, ' ').trim(), 120)
export function sourceKey(source: Pick<Source, 'tool' | 'id' | 'parent'>) {
  // Claude 子文件的 id 仅在父会话目录内唯一。
  const prefix = source.tool === 'claude-code' && source.parent ? source.parent + '/' : ''
  return source.tool + ':' + prefix + source.id
}
const text = (value: unknown) =>
  typeof value === 'string'
    ? value
    : blocks(value)
        .filter((b) => ['text', 'input_text', 'output_text'].includes(stringOf(b.type).toLowerCase()))
        .map((b) => stringOf(b.text))
        .join('\n')
const timestamp = (v: unknown) => (typeof v === 'number' ? v : Date.parse(stringOf(v)) || 0)
function cleanPrompt(s: string) {
  return (s.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/)?.[1] ?? s).trim()
}

// 分页续写可以指向当前会话自身。仅明确的分叉或跨会话引用需要扣除继承量。
function inheritedHistory(meta: Fields, id: string) {
  const parent = stringOf(fields(meta.history_base).thread_id)
  return Boolean(meta.forked_from_id || meta.forkedFromId || (parent && parent !== id))
}

// 只抽取人类输入、助手可见文本、工具结果和用量；跳过系统指令、凭据、原始推理和二进制附件。
export class TranscriptReader {
  readonly turns: Turn[] = []
  readonly daily = new Map<string, Daily>()
  private pending = new Map<string, ChatToolItem>()
  private outgoing = new Map<string, string>()
  private sentReply = ''
  private called = new Set<string>()
  private snapshot?: Tokens
  private userTurns = new Set<string>()
  private inherited = false
  private hasHistoryBase = false
  codexOffset?: number
  baselineChecked = false
  private forkTime = 0
  private counterMayReset = false
  private serial = 0
  private now = 0
  private turnId = ''
  private legacy = false
  private modernItems = false
  incomplete = false
  constructor(
    readonly source: Source,
    private readonly detail: boolean,
  ) {}

  private user(content: string) {
    if (!content.trim()) return
    if (!this.source.title) this.source.title = label(cleanPrompt(content))
    if (!this.detail) return
    this.turns.push({
      time: this.now,
      text: preview(cleanPrompt(content), 256_000),
      steps: [],
      answer: '',
      children: new Map(),
    })
    this.pending.clear()
  }
  private get current() {
    if (!this.turns.length) this.turns.push({ time: this.now, text: '', steps: [], answer: '', children: new Map() })
    return this.turns[this.turns.length - 1]
  }
  private answer(content: string) {
    if (!content.trim() || !this.detail) return
    const turn = this.current
    if (turn.answer && turn.answer !== content)
      turn.steps.push({ type: 'commentary', id: 'note-' + ++this.serial, content: turn.answer })
    turn.answer = preview(content, 256_000)
  }
  private call(id: string, name: string, input: unknown) {
    if (!id || !this.detail || this.pending.has(id)) return
    const tool: ChatToolItem = {
      type: 'tool',
      id: 'tool-' + ++this.serial,
      toolUseId: id,
      name: label(name) || 'Tool',
      inputPreview: preview(input),
      status: 'cancelled',
    }
    this.pending.set(id, tool)
    this.current.steps.push(tool)
  }
  private done(id: string, output: unknown, failed = false) {
    const tool = this.pending.get(id)
    if (!tool) return
    tool.status = failed ? 'error' : 'done'
    tool.output = preview(output)
    this.pending.delete(id)
  }
  private add(counts: Tokens | undefined, model = this.source.model) {
    if (!counts || !counts.total) return
    if (this.detail) this.current.counts = sumTokens(this.current.counts, counts)
    const time = dayStart(this.now || this.source.time)
    const key = time + '/' + model
    this.daily.set(key, { time, model, counts: sumTokens(this.daily.get(key)?.counts, counts) })
  }

  accept(row: Fields) {
    this.now =
      timestamp(row.timestamp ?? row.time ?? row.created_at) || this.now || this.source.start || this.source.time
    switch (this.source.tool) {
      case 'claude-code':
        this.claude(row)
        break
      case 'codex':
        this.codex(row)
        break
      case 'deepseek-harness':
        this.dsh(row)
        break
      case 'antigravity':
        this.agy(row)
        break
    }
  }
  private claude(row: Fields) {
    const src = this.source
    if (row.isSidechain === true && !src.parent) {
      src.hidden = true
      return
    }
    if (row.cwd) src.project = label(basename(stringOf(row.cwd)))
    if (row.type === 'ai-title' || row.type === 'custom-title')
      src.title = label(row.customTitle ?? row.aiTitle) || src.title
    const m = fields(row.message)
    if (row.type === 'user' && !row.isMeta) {
      this.user(text(m.content))
      if (!this.detail) return
      for (const b of blocks(m.content))
        if (b.type === 'tool_result') {
          const result = fields(row.toolUseResult)
          if (result.agentId) this.current.children.set(stringOf(result.agentId), label(result.agentType))
          this.done(stringOf(b.tool_use_id), result.agentId ? '' : text(b.content), Boolean(b.is_error))
        }
    } else if (row.type === 'assistant') {
      const model = label(m.model)
      if (model && model !== '<synthetic>') src.model = model
      // 同一条助手消息经常被按内容块拆成多行；分叉副本保留原 sessionId。
      const id = stringOf(m.id) || stringOf(row.uuid)
      if (id && !this.called.has(id) && (!row.sessionId || src.parent || row.sessionId === src.id)) {
        const counts = normalizeTokens(src.tool, m.usage)
        if (counts?.total) {
          this.called.add(id)
          this.add(counts)
        }
      }
      if (!this.detail) return
      this.answer(text(m.content))
      for (const b of blocks(m.content)) if (b.type === 'tool_use') this.call(stringOf(b.id), stringOf(b.name), b.input)
    }
  }
  private codex(row: Fields) {
    const p = fields(row.payload)
    if (row.type === 'session_meta') {
      // 压缩的分支日志可能在本线程元数据之后嵌入父线程元数据。
      if (p.id && p.id !== this.source.id) return
      this.hasHistoryBase = Boolean(this.source.forked || inheritedHistory(p, this.source.id))
      if (!this.hasHistoryBase) {
        this.codexOffset = 0
        this.baselineChecked = true
      }
      this.inherited = this.hasHistoryBase
      if (this.inherited) {
        this.source.forked = true
        this.forkTime = timestamp(p.timestamp) || this.source.start || 0
      }
      this.legacy = p.history_mode !== 'paginated'
      if (fields(p.source).subagent) this.source.hidden = true
      return
    }
    if (row.type === 'turn_context' && p.model) this.source.model = label(p.model)
    if (row.type !== 'event_msg') return
    if (p.type === 'task_started') {
      this.turnId = stringOf(p.turn_id)
      this.modernItems = false
      // 分叉中属于新线程的回合是继承前缀的明确边界。
      if (
        this.inherited &&
        (p.thread_id === this.source.id || (!p.thread_id && this.forkTime && timestamp(row.timestamp) >= this.forkTime))
      ) {
        this.inherited = false
        this.counterMayReset = true
      }
      return
    }
    if (p.type === 'token_count') {
      const current = normalizeTokens('codex', fields(p.info).total_token_usage)
      if (!current) return
      // 累积快照不能逐行累加。分叉沿用的旧快照只作为基线。
      let delta = difference(current, this.snapshot) ?? (this.counterMayReset ? current : undefined)
      // 分页历史可能只给出当前线程的事件，首个累计值已含父线程。仅采信当前调用。
      if (!this.snapshot && this.hasHistoryBase && !this.inherited) {
        const last = normalizeTokens('codex', fields(p.info).last_token_usage)
        delta = last && last.total <= current.total ? last : undefined
      }
      // Only an explicit fork boundary may reset the cumulative counter.
      if (!this.snapshot || current.total >= this.snapshot.total || this.counterMayReset) this.snapshot = current
      if (!this.inherited) {
        if (!this.baselineChecked) {
          this.baselineChecked = true
          if (delta) this.codexOffset = current.total - delta.total
        }
        if (delta) this.add(delta)
        else this.incomplete = true
        this.counterMayReset = false
      }
      return
    }
    if (!this.detail) return
    if (p.type === 'user_message' && this.legacy && !this.modernItems) {
      this.user(stringOf(p.message))
      if (this.turnId) this.userTurns.add(this.turnId)
    }
    if (p.type === 'agent_message' && this.legacy && !this.modernItems) this.answer(stringOf(p.message))
    if (p.type === 'exec_command_end' && this.legacy) {
      const id = stringOf(p.call_id)
      this.call(id, 'Bash', p.command)
      this.done(id, p.aggregated_output, Boolean(p.exit_code))
    }
    if (p.type !== 'item_completed') return
    this.modernItems = true
    const t = fields(p.item)
    const id = stringOf(t.id)
    if (id && this.called.has(id)) return
    if (id) this.called.add(id)
    const type = stringOf(t.type).toLowerCase()
    if (type === 'usermessage') {
      const turn = stringOf(p.turn_id) || this.turnId
      if (!turn || !this.userTurns.has(turn)) this.user(text(t.content))
      if (turn) this.userTurns.add(turn)
    } else if (type === 'agentmessage') this.answer(text(t.content) || stringOf(t.text))
    else if (type === 'commandexecution') {
      this.call(id, 'Bash', t.command)
      this.done(id, t.aggregated_output ?? t.aggregatedOutput, Boolean(t.exit_code ?? t.exitCode))
    } else if (type === 'subagentactivity') {
      const child = stringOf(t.agent_thread_id ?? t.agentThreadId)
      if (child)
        this.current.children.set(
          child,
          label(t.agent_path ?? t.agentPath)
            .split('/')
            .pop() ?? '',
        )
    } else if (type === 'collabagenttoolcall') {
      const ids = t.receiver_thread_ids ?? t.receiverThreadIds
      if (Array.isArray(ids)) for (const child of ids) this.current.children.set(stringOf(child), '')
    }
  }
  private dsh(row: Fields) {
    const d = fields(row.data),
      m = fields(d.message)
    if (row.type === 'session') {
      this.source.project = label(basename(stringOf(row.cwd)))
      this.source.start = timestamp(row.createdAt)
      this.source.parent = stringOf(row.parentSession) || undefined
      this.source.hidden = Boolean(this.source.parent || Number(row.delegationDepth) > 0)
      if (row.id !== this.source.id) {
        this.source.hidden = true
        this.incomplete = true
      }
      return
    }
    if (row.type === 'request/context' && d.model) this.source.model = label(d.model)
    if (row.type === 'session/title' && d.title) this.source.title = label(d.title)
    if (d.usage && !this.called.has(String(row.seq))) {
      this.called.add(String(row.seq))
      this.add(normalizeTokens('deepseek-harness', d.usage))
    }
    if (
      row.type === 'user/message' &&
      d.role !== 'system' &&
      (!fields(d.source).kind || fields(d.source).kind === 'user')
    )
      this.user(text(d.content))
    if (!this.detail) return
    if (row.type === 'assistant/message') this.answer(text(m.content))
    if (row.type === 'subagent/catalog') this.current.children.set(stringOf(d.childId), label(d.label ?? d.name))
    if (row.type === 'tool/call') this.call(stringOf(d.callId), stringOf(d.name), d.arguments)
    if (row.type === 'tool/result') this.done(stringOf(m.toolCallId), text(m.content), Boolean(m.isError))
  }
  private agy(row: Fields) {
    if (row.type === 'USER_INPUT') this.user(stringOf(row.content))
    if (row.source !== 'MODEL') return
    if (row.type === 'PLANNER_RESPONSE') {
      if (row.model) this.source.model = label(row.model)
      if (row.step_index === undefined || !this.called.has(String(row.step_index))) {
        this.called.add(String(row.step_index))
        this.add(normalizeTokens('antigravity', row))
      }
      if (!this.detail) return
      const content = stringOf(row.content)
      // 子代理往往先 send_message 报告结果，随后才输出“已发送”。保留真正交给父会话的内容。
      if (this.sentReply && content && content !== this.sentReply) {
        this.current.steps.push({ type: 'commentary', id: 'note-' + ++this.serial, content: preview(content) })
      } else this.answer(content)
      for (const [i, c] of blocks(row.tool_calls).entries()) {
        const args = Object.fromEntries(
          Object.entries(fields(c.args)).map(([key, value]) => {
            if (typeof value !== 'string') return [key, value]
            try {
              return [key, JSON.parse(value)]
            } catch {
              return [key, value]
            }
          }),
        )
        const callId = row.step_index + '-' + i
        if (c.name === 'send_message' && this.source.parent && args.Recipient === this.source.parent) {
          this.outgoing.set(callId, stringOf(args.Message))
          this.call(callId, stringOf(c.name), { message: args.Message })
        } else this.call(callId, stringOf(c.name), args)
      }
    } else if (row.type === 'GENERIC') {
      const first = this.pending.keys().next().value
      if (first) {
        const sent = this.outgoing.get(first)
        this.outgoing.delete(first)
        if (sent && row.status === 'DONE') {
          this.sentReply = sent
          this.answer(sent)
        }
        this.done(
          first,
          stringOf(row.content).replace(/^(?:(?:Created|Completed) At: [^\n]*\n){1,2}/, ''),
          row.status !== 'DONE',
        )
      }
    }
  }
}

// 旧的同日会话只需判定首个计数器的继承部分。无历史基线时读完元数据就停止。
export async function codexBaseline(source: Source) {
  await resolveRollout(source)
  const reader = new TranscriptReader({ ...source }, false)
  await scanLines(
    source.root,
    source.file,
    (row) => reader.accept(row),
    false,
    (line) => /"session_meta"|"task_started"|"token_count"/.test(line),
    () => reader.baselineChecked,
  )
  return reader.codexOffset
}

export async function readSource(src: Source, detail: boolean, headOnly = false) {
  await resolveRollout(src)
  const reader = new TranscriptReader({ ...src }, detail)
  // 索引阶段只解码涉及元信息与用量的行，尤其跳过包含大型工具输出和附件的记录。
  const accept = detail
    ? undefined
    : (line: string) => {
        if (src.tool === 'codex') return /"token_count"|"turn_context"|"session_meta"|"task_started"/.test(line)
        if (src.tool === 'claude-code') {
          if (headOnly && reader.source.title && reader.source.model) return false
          return (
            line.includes('"usage"') ||
            (headOnly &&
              (line.includes('"user"') ||
                line.includes('"isSidechain":true') ||
                /"ai-title"|"custom-title"/.test(line)))
          )
        }
        if (src.tool === 'antigravity') return line.includes('"PLANNER_RESPONSE"')
        if (src.tool === 'deepseek-harness' && !headOnly)
          return line.includes('"usage"') || line.includes('"request/context"')
        return true
      }
  try {
    reader.incomplete ||= await scanLines(src.root, src.file, (row) => reader.accept(row), headOnly, accept)
    if (!detail || reader.turns.length || src.tool !== 'codex') return reader
  } catch (error) {
    if (!detail || src.tool !== 'codex') throw error
  }
  // 迁移后的 Codex 可能只剩分页库。仅查询已枚举的会话 ID，绝不拼入用户输入或会话路径。
  if (!validId(src.id)) throw new Error('invalid session')
  const query = await database(src.root, /^thread_history_\d+\.sqlite$/)
  const rows = await query<{
    turn_id: string
    created_at_ms: number
    item_json: string
  }>(`SELECT turn_id,created_at_ms,item_json
    FROM thread_items WHERE thread_id='${src.id}' ORDER BY rollout_ordinal LIMIT 20001`)
  if (!rows.length) throw new Error('missing transcript')
  const fallback = new TranscriptReader({ ...src }, true)
  fallback.incomplete = rows.length > 20000
  for (const row of rows.slice(0, 20000)) {
    try {
      fallback.accept({
        timestamp: row.created_at_ms,
        type: 'event_msg',
        payload: {
          type: 'item_completed',
          turn_id: row.turn_id,
          item: JSON.parse(row.item_json),
        },
      })
    } catch {
      fallback.incomplete = true
    }
  }
  return fallback
}

export async function readNative(src: Source): Promise<NativeChat> {
  const parent = await readSource(src, true)
  if (!parent.turns.length || parent.source.hidden) throw new Error('unavailable')
  const result: NativeChat = { items: [], messages: {}, incomplete: parent.incomplete }
  const seen = new Set([sourceKey(src)])
  const turns = parent.turns
  // 仅有会话总计时也要保留它。若无法区分各轮，不能全算到最后一轮。
  const fallback = (record: Source, reader?: TranscriptReader) =>
    record.counts && !record.forked && !reader?.source.forked && !reader?.daily.size ? record.counts : undefined
  const parentCount = fallback(src, parent)
  if (parentCount) {
    if (turns.length === 1) turns[0].counts = parentCount
    else result.total = parentCount
  }
  const groups = new Map<Turn, ChatSubagentItem[]>()
  async function attach(child: Source, owner?: Turn, parentKey?: string, depth = 0) {
    if (!turns.length || seen.has(sourceKey(child)) || depth > 12) {
      result.incomplete = true
      return
    }
    seen.add(sourceKey(child))
    const turn =
      owner ??
      turns.find((t) => t.children.has(child.id)) ??
      [...turns].reverse().find((t) => t.time <= (child.start || child.time)) ??
      turns[0]
    const agents = groups.get(turn) ?? []
    groups.set(turn, agents)
    const key = String(seen.size - 1)
    const agent: ChatSubagentItem = {
      type: 'subagent',
      id: '',
      agentKey: key,
      parentKey,
      steps: [],
      status: 'unavailable',
      title: turn.children.get(child.id) || child.role || undefined,
    }
    agents.push(agent)
    try {
      const sub = await readSource(child, true)
      result.incomplete ||= sub.incomplete
      const childCount = fallback(child, sub)
      if (childCount) turn.counts = sumTokens(turn.counts, childCount)
      for (const step of sub.turns) {
        agent.task ||= step.text
        agent.steps.push(...step.steps)
        if (step.answer) {
          if (agent.result)
            agent.steps.push({ type: 'commentary', id: 'reply-' + agent.steps.length, content: agent.result })
          agent.result = step.answer
          agent.status = 'done'
        }
        if (step.counts) turn.counts = sumTokens(turn.counts, step.counts)
      }
    } catch {
      const childCount = fallback(child)
      if (childCount) turn.counts = sumTokens(turn.counts, childCount)
      result.incomplete = true
    }
    for (const nested of child.children ?? []) await attach(nested, turn, key, depth + 1)
  }
  for (const child of src.children ?? []) await attach(child)
  for (const [i, turn] of turns.entries()) {
    const requestId = 'local-' + i
    if (turn.text)
      result.items.push({
        type: 'message',
        role: 'user',
        status: 'done',
        id: 'user-' + i,
        content: turn.text,
        createdAt: turn.time,
      })
    const steps: TranscriptItem[] = [...turn.steps, ...(groups.get(turn) ?? [])]
    for (const [n, step] of steps.entries()) {
      step.id = (step.type === 'subagent' ? 'agent:' : 'step:') + requestId + ':' + n
      if ('requestId' in step || step.type === 'subagent' || step.type === 'commentary' || step.type === 'tool')
        step.requestId = requestId
      result.items.push(step)
    }
    const id = 'assistant-' + requestId
    if (turn.answer || steps.length)
      result.items.push({ type: 'message', role: 'assistant', status: 'done', id, content: turn.answer })
    if (turn.counts) {
      result.messages[id] = turn.counts
      result.total = sumTokens(result.total, turn.counts)
    }
  }
  return result
}

// 新版 Codex 会把较早的 rollout 原地压缩，数据库中的路径有时仍以 .jsonl 结尾。
export async function resolveRollout(source: Source) {
  if (source.tool !== 'codex' || !source.file || !inside(source.root, source.file)) return
  if (await stat(source.file).catch(() => undefined)) return
  if (source.file.endsWith('.jsonl')) {
    const compressed = source.file + '.zst'
    if (await stat(compressed).catch(() => undefined)) source.file = compressed
  }
}
