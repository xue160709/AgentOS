import { suggestion, type BotSuggestion } from '../../src/bot-draft'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { AppCapability } from '../../src/project-app/contract'
import { maxAppText } from '../../src/project-app/extensions'
import type {
  AppDiscovery,
  AppPublicLine,
  AppRun,
  AppRunContext,
  AppRunInput,
  AppRunStatus,
  AppTarget,
  AppUpdate,
} from '../../src/project-app/extensions'
import { redactRuntimeLine } from '../local-app-runtime/child-process'

export type AgentPort = {
  run(input: AppRunInput, ctx: AppRunContext): Promise<AppUpdate>
  capabilities(): Promise<AppDiscovery>
  openBotDraft?(draft:BotSuggestion, ctx:AppRunContext): Promise<boolean>
  pickThread(ctx: AppRunContext): Promise<AppTarget | null>
  history(threadId: string, ctx: AppRunContext): Promise<AppPublicLine[]>
  open(run: AppRun & { modelId?: string }, ctx: AppRunContext): Promise<{ threadId: string }>
}
type Options = AgentPort & {
  directory: string
  permissions: readonly AppCapability[]
  check(): void
  confirm: AppRunContext['confirm']
  changed(): void
  read(run: AppRun, offset?: number, length?: number): Promise<unknown>
}
type RecordRow = {
  value: AppRun
  hash: string
  route: Pick<AppRunInput, 'skill' | 'botId' | 'modelId' | 'tools' | 'candidates' | 'budget' | 'targetId'>
}
type Work = RecordRow & { input?: AppRunInput; controller?: AbortController }
const terminal: AppRunStatus[] = ['completed', 'partial', 'failed', 'interrupted', 'cancelled']
const actions = ['chat', 'bot', 'skill', 'model', 'server', 'service', 'group']
const validKey = (arg: unknown): arg is string =>
  typeof arg === 'string' && !!arg.trim() && arg.length <= 160 && !/[\x00-\x1f\x7f]/.test(arg)
const invalid = '调用参数无效，请检查类型、标识和内容'
const stale = '调用已失效或不属于当前应用'
function requireId(input: unknown) {
  if (!validKey(input)) throw Error(invalid)
  return input
}
function validate(x: AppRunInput, permissions: readonly AppCapability[]) {
  if (
    !x ||
    !actions.includes(x.kind) ||
    !validKey(x.key) ||
    typeof x.text !== 'string' ||
    x.text.length > maxAppText(x.kind) ||
    (x.kind !== 'server' && x.kind !== 'service' && !x.text.trim()) ||
    (x.subject !== undefined &&
      (!validKey(x.subject?.id) ||
        !validKey(x.subject.version) ||
        Object.keys(x.subject).some((k) => !['id', 'version', 'label'].includes(k)) ||
        (x.subject.label !== undefined && !validKey(x.subject.label)))) ||
    (x.tools !== undefined && typeof x.tools !== 'boolean') ||
    (x.candidates !== undefined &&
      (!Array.isArray(x.candidates) || x.candidates.length > 12 || !x.candidates.every(validKey))) ||
    [x.botId, x.threadId, x.modelId, x.targetId, x.skill, x.serviceId].some((v) => v !== undefined && !validKey(v)) ||
    (x.method !== undefined && (typeof x.method !== 'string' || x.method.length > 1024)) ||
    (x.budget !== undefined && ![50000, 120000, 250000].includes(x.budget)) ||
    (x.kind === 'bot' && !x.botId) ||
    (x.kind === 'skill' && !x.skill) ||
    (x.kind === 'server' && !validKey(x.method)) ||
    (x.kind === 'service' && !validKey(x.serviceId)) ||
    (x.threadId && !['bot', 'chat', 'group'].includes(x.kind)) ||
    (x.kind !== 'group' && (x.candidates || x.targetId || x.budget)) ||
    Buffer.byteLength(JSON.stringify(x)) > 512 * 1024
  )
    throw Error(invalid)
  if (
    !permissions.includes('agent') ||
    (x.tools && (x.kind !== 'chat' || !permissions.includes('tools'))) ||
    (x.kind === 'group' && !permissions.includes('group')) ||
    (x.kind === 'server' && !permissions.includes('node')) ||
    (x.kind === 'service' && !permissions.includes('services'))
  )
    throw Error('未获得此项调用权限')
}
// Input field order may change when a page or a window reconstructs the same request.
function fingerprint(value: unknown) {
  const payload = JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((k) => [k, item[k]]),
        )
      : item,
  )
  return createHash('sha256').update(payload).digest('hex')
}
function recordEvent(value: AppRun) {
  const events = (value.events ??= [])
  const previous = events.at(-1)
  const progress = value.progress?.slice(0, 240)
  if (previous?.status === value.status && previous?.progress === progress) return
  events.push({ sequence: value.sequence, at: value.updatedAt, status: value.status, progress })
  if (events.length > 64) events.shift()
}
const retryable = (status: AppRunStatus) => ['failed', 'partial', 'cancelled', 'interrupted'].includes(status)
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))

/** One ledger per immutable project / application / grant. Page handles never own execution. */
export class AppRuns {
  private readonly file: string
  private readonly rows = new Map<string, Work>()
  private readonly opening = new Map<string, Promise<{ threadId: string }>>()
  private readonly lifetime = new AbortController()
  private flush?: ReturnType<typeof setTimeout>
  private closed = false

  private readonly changed = new Set<Work>()
  constructor(private opts: Options) {
    this.file = path.join(opts.directory, 'runs.json')
    if (!existsSync(this.file)) return
    const entries: (string | RecordRow)[] = JSON.parse(readFileSync(this.file, 'utf8'))
    if (!Array.isArray(entries) || entries.length > 64) throw Error('应用运行记录损坏')
    // Older snapshots had every public record inline. Rewrite once on migration.
    for (const entry of entries) {
      const inline = typeof entry !== 'string'
      const { value, hash, route }: RecordRow = inline
        ? entry
        : JSON.parse(readFileSync(this.recordPath(entry), 'utf8'))
      if (
        !validKey(value?.id) ||
        !uuid.test(value.id) ||
        (!inline && entry !== value.id) ||
        this.rows.has(value.id) ||
        !validKey(value.key) ||
        !route ||
        !actions.includes(value.kind)
      )
        throw Error('应用运行记录无效')
      const interrupted = !terminal.includes(value.status)
      if (interrupted) {
        delete value.progress
        Object.assign(value, {
          status: 'interrupted',
          error: '上次运行已中断，请核对结果后再发起。',
          updatedAt: Date.now(),
          sequence: value.sequence + 1,
        })
      }
      if (retryable(value.status)) value.needsInput = true
      recordEvent(value)
      const row = { value, hash, route }
      this.rows.set(value.id, row)
      if (inline || interrupted) this.save(row)
    }
    if (entries.some((e) => typeof e !== 'string')) this.saveIndex()
  }
  private recordPath(id: string) {
    if (!uuid.test(id)) throw Error('应用运行记录无效')
    return path.join(this.opts.directory, 'run-' + id + '.json')
  }
  private write(file: string, data: unknown) {
    mkdirSync(this.opts.directory, { recursive: true, mode: 0o700 })
    const tmp = path.join(this.opts.directory, randomUUID() + '.tmp')
    try {
      writeFileSync(tmp, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
      renameSync(tmp, file)
    } catch (error) {
      try {
        unlinkSync(tmp)
      } catch {
        /* No temporary file */
      }
      throw error
    }
  }
  // Save one public snapshot at a time. No raw input, tool arguments, credentials or chat history.
  private save(row: Work) {
    const { value, hash, route } = row
    this.write(this.recordPath(value.id), { value, hash, route })
    this.changed.delete(row)
  }
  private saveIndex() {
    this.write(this.file, Array.from(this.rows.keys()))
  }
  private schedule(row: Work) {
    this.changed.add(row)
    if (!this.flush)
      this.flush = setTimeout(() => {
        this.flush = undefined
        for (const work of this.changed) {
          try {
            this.save(work)
          } catch {
            /* Retry at next update or finish. */
          }
        }
      }, 500)
  }
  private check() {
    if (this.closed) throw Error(stale)
    this.opts.check()
  }
  private row(id: unknown) {
    const row = this.rows.get(requireId(id))
    if (!row) throw Error(stale)
    return row
  }
  private context(work?: Work): AppRunContext {
    const signal = work?.controller?.signal ?? this.lifetime.signal
    const check = () => {
      this.check()
      if (signal.aborted || (work && !work.controller)) throw Error(stale)
    }
    return {
      signal,
      check,
      confirm: async (title, detail) => {
        check()
        if (work) this.update(work, { status: 'approving' })
        const allowed = await this.opts.confirm(title, detail)
        check()
        if (work && allowed) this.update(work, { status: 'running' })
        return allowed
      },
      update: (patch) => {
        if (!work || signal.aborted || !work.controller) return
        check()
        this.update(work, patch)
      },
    }
  }
  private update(row: Work, patch: AppUpdate) {
    // sequence 表示完整公开快照的修订号，断线后一次 get 即可补读，避免重放每个 token。
    const old = row.value.status
    const values = clone(patch)
    if (Buffer.byteLength(JSON.stringify(values)) > 2 * 1024 * 1024) throw Error('结果过大，请通过文件引用返回')
    Object.assign(row.value, values, { sequence: row.value.sequence + 1, updatedAt: Date.now() })
    recordEvent(row.value)
    if (old !== row.value.status) this.opts.changed()
    this.schedule(row)
  }
  private finish(row: Work, status: AppRunStatus, error?: string) {
    if (!row.controller) return
    const controller = row.controller
    delete row.controller
    Object.assign(row.value, { status, error, updatedAt: Date.now(), sequence: row.value.sequence + 1 })
    if (status !== 'partial') delete row.value.progress
    recordEvent(row.value)
    if (status === 'cancelled' || status === 'interrupted') controller.abort()
    try {
      this.save(row)
    } catch {
      row.value.error = '本次状态未能保存到磁盘。请检查可用空间。'
    }
    this.opts.changed()
  }
  private async execute(row: Work) {
    if (!row.controller || !row.input) return
    try {
      const ctx = this.context(row)
      ctx.check()
      this.update(row, { status: 'running' })
      const patch = await this.opts.run(row.input, ctx)
      ctx.check()
      this.update(row, patch)
      this.finish(row, patch.status === 'partial' ? 'partial' : 'completed')
    } catch (error) {
      if (!row.controller) return
      const reason = redactRuntimeLine(error instanceof Error ? error.message : '运行失败', 600)
      this.finish(row, error instanceof Error && error.name === 'AbortError' ? 'cancelled' : 'failed', reason)
    }
  }
  private start(input: AppRunInput, parent?: AppRun, followup = false): AppRun {
    validate(input, this.opts.permissions)
    const hash = fingerprint(input)
    const existing = Array.from(this.rows.values()).find((r) => r.value.key === input.key)
    if (existing) {
      if (existing.hash !== hash) throw Error('同一调用标识不能用于不同内容')
      return clone(existing.value)
    }
    if (parent) {
      const latest = Array.from(this.rows.values())
        .reverse()
        .find((r) => (r.value.rootKey ?? r.value.key) === (parent.rootKey ?? parent.key))
      if (latest?.value.id !== parent.id || (parent.threadId && this.latest(parent.threadId)?.id !== parent.id))
        throw Error('已有更新的轮次，请刷新后再操作')
    }
    if (input.kind === 'group' && input.threadId && !this.latest(input.threadId, 'group')) throw Error(stale)
    if (this.active().length >= 8) throw Error('运行中的任务较多，请稍后再试')
    if (
      input.threadId &&
      [...this.rows.values()].some(
        (r) => r.controller && (r.value.threadId === input.threadId || r.input?.threadId === input.threadId),
      )
    )
      throw Error('当前对话仍在运行')
    const victim =
      this.rows.size >= 64
        ? [...this.rows.values()].find(
            (r) => !r.controller && r.value.id !== parent?.id && !this.opening.has(r.value.id),
          )
        : undefined
    if (this.rows.size >= 64 && !victim) throw Error('请等待当前任务结束')
    const now = Date.now()
    const value: AppRun = {
      id: randomUUID(),
      kind: input.kind,
      key: input.key,
      followup,
      rootKey: parent?.rootKey ?? parent?.key ?? input.key,
      status: 'queued',
      createdAt: now,
      updatedAt: now,
      sequence: 1,
      text: '',
      subject: input.subject,
      threadId: input.threadId && this.latest(input.threadId) ? input.threadId : undefined,
    }
    recordEvent(value)
    const { botId, modelId, tools, candidates, budget, targetId } = input
    const row: Work = {
      value,
      hash,
      route: { botId, modelId, tools, candidates, budget, targetId,
        ...(input.kind === 'skill' && input.skill?.replace(/^\//, '') === 'bot-draft' ? { skill:'bot-draft' } : {}) },
      input,
      controller: new AbortController(),
    }
    try {
      this.save(row)
      this.write(this.file, [...this.rows.keys()].filter((id) => id !== victim?.value.id).concat(value.id))
    } catch {
      try {
        unlinkSync(this.recordPath(value.id))
      } catch {
        /* Unpublished */
      }
      throw Error('无法保存调用记录，本次未执行')
    }
    if (victim) {
      this.changed.delete(victim)
      this.rows.delete(victim.value.id)
      try {
        unlinkSync(this.recordPath(victim.value.id))
      } catch {
        /* Already retired from index */
      }
    }
    this.rows.set(value.id, row)
    this.opts.changed()
    queueMicrotask(() => void this.execute(row))
    return clone(value)
  }
  active() {
    return Array.from(this.rows.values())
      .filter((r) => r.controller)
      .map((r) => r.value)
  }
  threads() {
    return [
      ...new Set(
        Array.from(this.rows.values())
          .map((row) => row.value.threadId)
          .filter((x): x is string => !!x),
      ),
    ]
  }
  latest(threadId: string, kind?: AppRun['kind']) {
    return Array.from(this.rows.values())
      .reverse()
      .find((r) => r.value.threadId === threadId && (!kind || r.value.kind === kind))?.value
  }
  cancel(id: string) {
    const row = this.row(id)
    this.finish(row, 'cancelled')
    return clone(row.value)
  }
  private async open(row: Work) {
    const { value } = row
    const pending = this.opening.get(value.id)
    if (pending) return pending
    if (!value.threadId && value.status !== 'completed' && value.status !== 'partial') throw Error('请等待对话准备就绪')
    const ctx = this.context()
    const remember = (threadId: string) => {
      ctx.check()
      if (value.threadId === threadId) return
      if (value.threadId) throw Error(stale)
      this.update(row, { threadId: requireId(threadId) })
      this.save(row)
    }
    // Save immediately after conversion, even if opening the project window later fails.
    ctx.update = (patch) => {
      if (patch.threadId) remember(patch.threadId)
    }
    const result = this.opts
      .open({ ...clone(value), modelId: row.route.modelId }, ctx)
      .then(({ threadId }) => {
        remember(threadId)
        return { threadId }
      })
      .finally(() => {
        this.opening.delete(value.id)
      })
    this.opening.set(value.id, result)
    return result
  }
  async call(method: string, args: unknown[]): Promise<unknown> {
    this.check()
    const [id, arg, key, targetId] = args
    if (method === 'agent.capabilities') return this.opts.capabilities()
    if (method === 'agent.run') return this.start(clone(id) as AppRunInput)
    if (method === 'agent.list')
      return [...this.rows.values()].reverse().map(({ value }) => {
        const { lines: _lines, result: _result, events: _events, ...summary } = value
        return clone({ ...summary, text: summary.text.slice(0, 512) })
      })
    if (method === 'agent.openBotDraft') {
      const draft = suggestion(id)
      if (!draft || args.length !== 1 || !this.opts.permissions.includes('agent') || !this.opts.openBotDraft)
        throw Error('Invalid or unavailable bot draft')
      return this.opts.openBotDraft(draft, this.context())
    }
    if (method === 'agent.pickThread') return this.opts.pickThread(this.context())
    if (method === 'agent.history') {
      if (!this.opts.permissions.includes('history')) throw Error('未获准读取历史记录')
      return this.opts.history(requireId(id), this.context())
    }
    const row = this.row(id)
    const value = row.value
    if (method === 'agent.get') return clone(value)
    if (method === 'agent.events') {
      if (arg !== undefined && (!Number.isSafeInteger(arg) || Number(arg) < 0)) throw Error(invalid)
      return clone((value.events ?? []).filter((e) => e.sequence > Number(arg ?? 0)))
    }
    if (method === 'agent.open') return this.open(row)
    if (method === 'agent.cancel') return this.cancel(value.id)
    if (method === 'agent.read') {
      if (
        value.status !== 'completed' ||
        !['server', 'service'].includes(value.kind) ||
        (arg !== undefined && (!Number.isSafeInteger(arg) || Number(arg) < 0)) ||
        (key !== undefined && (!Number.isSafeInteger(key) || Number(key) < 1 || Number(key) > 262144))
      )
        throw Error(invalid)
      return this.opts.read(value, arg as number | undefined, key as number | undefined)
    }
    if (method === 'agent.retry') {
      if (!retryable(value.status) || arg === value.key) throw Error('请核对原始内容并使用新的调用标识重试')
      let input = row.input
      if (!input) {
        if (value.followup || !key || typeof key !== 'object') throw Error('请核对原始内容并重新发起')
        input = { ...clone(key as AppRunInput), key: value.key }
        validate(input, this.opts.permissions)
        if (fingerprint(input) !== row.hash) throw Error('原始内容已变化，请重新发起')
      }
      return this.start({ ...input, key: requireId(arg) }, value, value.followup)
    }
    if (method === 'agent.followup') {
      if (row.route.skill === 'bot-draft' && value.kind === 'skill' && !row.controller &&
          value.status === 'completed' && typeof arg === 'string' && arg.trim()) {
        const text = JSON.stringify({ previous:value.text, request:arg })
        return this.start({kind:'skill', skill:'bot-draft', key:requireId(key), text, subject:value.subject}, value, true)
      }
      if (row.controller || !value.threadId || typeof arg !== 'string' || !arg.trim())
        throw Error('请先打开已就绪的对话')
      const kind = value.kind === 'group' ? 'group' : value.kind === 'bot' ? 'bot' : 'chat'
      return this.start(
        {
          ...row.route, skill:undefined,
          kind,
          threadId: value.threadId,
          text: arg,
          subject: value.subject,
          key: requireId(key),
          targetId: targetId === undefined ? undefined : requireId(targetId),
        },
        value,
        true,
      )
    }
    throw Error('未开放的应用操作')
  }
  dispose() {
    if (this.closed) return
    this.closed = true
    this.lifetime.abort()
    for (const row of this.rows.values())
      if (row.controller) this.finish(row, 'interrupted', '应用已停止或授权已变化。')
    clearTimeout(this.flush)
  }
}
