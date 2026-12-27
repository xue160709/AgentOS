import { replySignature } from './identity'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { CLI_AGENT_BACKEND_IDS } from '../../src/claude-chat-types'
import { periods, type ActivityPeriod, type RecentQuery, type ToolId } from '../../src/cli-activity'
import type { ChatThreadBase, ChatWorkspaceState } from '../../src/components/types'
import type { ActivityRequest } from './worker'
import type { LocalThread } from './catalog'
import type { Receipt } from './usage'

const tools: readonly string[] = CLI_AGENT_BACKEND_IDS
export function recentQuery(raw: unknown): RecentQuery {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('invalid recent query')
  const query = raw as RecentQuery
  if (
    Object.keys(query).some((k) => !['search', 'tool', 'period', 'limit', 'refresh', 'group', 'sort'].includes(k)) ||
    (query.group !== undefined && !['none', 'time', 'cli'].includes(query.group)) ||
    (query.sort !== undefined && !['newest', 'oldest', 'cliAsc', 'cliDesc'].includes(query.sort)) ||
    (query.search !== undefined && (typeof query.search !== 'string' || query.search.length > 160)) ||
    (query.tool !== undefined && !tools.includes(query.tool)) ||
    (query.period !== undefined && !periods.includes(query.period)) ||
    (query.refresh !== undefined && typeof query.refresh !== 'boolean') ||
    (query.limit !== undefined && (!Number.isSafeInteger(query.limit) || query.limit < 1 || query.limit > 100000))
  )
    throw new Error('invalid recent query')
  return query
}

export function workspaceRows(state: ChatWorkspaceState | null, runtime: ChatThreadBase[], target?: string) {
  const projects = new Map(state?.projects.map((p) => [p.id, p.name]))
  function row(t: ChatThreadBase, project?: string): LocalThread {
    const chat = t.chatState
    const backend =
      chat.sessionBackendId ?? chat.modelPick?.backendId ?? (chat.sessionId || chat.modelPick ? 'claude-code' : '')
    const tool = tools.includes(backend) ? (backend as ToolId) : undefined
    const hidden = !project || Boolean(t.archivedAt) || !chat.items.length
    const assistants: string[] = []
    const signatures: string[] = []
    const withAgents: string[] = []
    if (target === t.id && !hidden) {
      for (const item of chat.items) {
        // 群聊按独立执行收据计量，不把同文回答再次匹配到主线原生会话。
        if (item.type === 'message' && item.role === 'assistant' && !item.group) {
          assistants.push(item.id)
          signatures.push(replySignature(item.content))
        } else if (item.type === 'subagent') {
          const request = item.requestId || item.id.match(/^agent:([^:]+):/)?.[1]
          if (request) withAgents.push('assistant-' + request)
        }
      }
    }
    return {
      key: 'app:' + t.id,
      threadId: t.id,
      hidden,
      project: project ?? '',
      title: hidden ? '' : t.title,
      model: chat.modelPick?.anthropicModel ?? chat.model,
      updatedAt: t.updatedAt,
      tool,
      nativeKey: chat.sessionId && tool ? tool + ':' + chat.sessionId : undefined,
      ...(target === t.id ? { assistants, signatures, withAgents } : {}),
    }
  }
  // 归档与专用窗口的原生记录也必须排重，避免绕过各自的可见性限制。
  return [...(state?.threads ?? []).map((t) => row(t, projects.get(t.projectId))), ...runtime.map((t) => row(t))]
}

export class ActivityService {
  private worker?: Worker
  private closing?: Promise<number>
  private readsDrained?: () => void
  private idleTimer?: NodeJS.Timeout
  private seq = 0
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: () => void }>()
  private readonly ledger: string
  constructor(
    dir: string,
    private readonly home: string,
    private readonly entry: string,
    private readonly rows: (target?: string) => LocalThread[],
    private readonly cacheDir = dir,
  ) {
    this.ledger = join(dir, 'token-receipts.jsonl')
  }
  record(receipt: Receipt) {
    // 单一主进程只追加数值和归属。主窗口关闭后进程仍可能收到在途请求的末次用量。
    appendFileSync(this.ledger, JSON.stringify(receipt) + '\n', { mode: 0o600 })
    if (this.worker && !this.closing) this.worker.postMessage({ id: 0, request: { kind: 'record', receipt } })
  }
  list(raw: unknown) {
    const query = recentQuery(raw)
    return this.send({ kind: 'list', query, threads: this.rows() })
  }
  read(key: unknown) {
    if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) throw new Error('invalid recent key')
    return this.send({ kind: 'read', key, threads: this.rows() })
  }
  overview(period: unknown, refresh = false) {
    if (!periods.includes(period as ActivityPeriod) || typeof refresh !== 'boolean')
      throw new Error('invalid usage query')
    return this.send({ kind: 'overview', period: period as ActivityPeriod, refresh })
  }
  thread(id: unknown) {
    if (typeof id !== 'string' || !id || id.length > 256) throw new Error('invalid thread')
    const row = this.rows(id).find((t) => t.threadId === id && !t.hidden)
    if (!row) return { messages: {} }
    return this.send({ kind: 'thread', row })
  }
  private start() {
    const worker = new Worker(this.entry, {
      workerData: { dir: this.cacheDir, home: this.home, ledger: this.ledger },
      resourceLimits: { maxYoungGenerationSizeMb: 16, maxOldGenerationSizeMb: 384 },
    })
    this.worker = worker
    worker.on('message', ({ id, value, failed }) => {
      const item = this.pending.get(id)
      this.pending.delete(id)
      if (failed) item?.reject()
      else item?.resolve(value)
      this.releaseWhenIdle(worker)
    })
    worker.on('error', () => console.warn('[activity] worker unavailable'))
    worker.on('exit', () => {
      if (this.worker !== worker) return
      this.worker = undefined
      for (const item of this.pending.values()) item.reject()
      this.pending.clear()
      this.readsDrained?.()
    })
    worker.unref()
    return worker
  }
  private send(request: ActivityRequest) {
    if (this.closing) return Promise.reject(new Error('activity unavailable'))
    const worker = this.worker ?? this.start()
    clearTimeout(this.idleTimer)
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        this.releaseWhenIdle(worker)
        reject(new Error('activity timeout'))
      }, 60_000)
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: () => {
          clearTimeout(timer)
          reject(new Error('activity unavailable'))
        },
      })
      try {
        worker.postMessage({ id, request })
      } catch {
        this.pending.get(id)?.reject()
        this.pending.delete(id)
        this.releaseWhenIdle(worker)
      }
    })
  }
  // 大库只在查询时常驻。下次打开由本地缓存与只读目录重新核对，不保留正文。
  private releaseWhenIdle(worker: Worker) {
    if (this.pending.size || this.worker !== worker) return
    if (this.closing) { this.readsDrained?.(); return }
    clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      if (this.worker !== worker || this.pending.size) return
      this.worker = undefined
      void worker.terminate()
    }, 180_000).unref()
  }
  close(graceMs = 0) {
    if (this.closing) return this.closing
    clearTimeout(this.idleTimer)
    const worker = this.worker
    // Reject new reads immediately. A bounded drain avoids interrupting
    // ordinary IPC reads at app quit, even if the index is still warming up.
    return this.closing = (async () => {
      if (!worker) return 0
      if (graceMs > 0 && this.pending.size) {
        await new Promise<void>(resolve => {
          const timer = setTimeout(resolve, graceMs)
          this.readsDrained = () => { clearTimeout(timer); resolve() }
        })
        this.readsDrained = undefined
      }
      return this.worker === worker ? worker.terminate() : 0
    })()
  }
}
