/**
 * 共享 Stdio JSON-RPC 2.0 传输层（供 Codex / Antigravity / DeepSeek Harness 复用）。
 * Shared bidirectional JSON-RPC 2.0 over stdio transport with NDJSON framing,
 * server-initiated approval callbacks, timeouts, and SIGTERM -> SIGKILL cleanup.
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { closeCliProcess, DIAGNOSTIC_LIMIT, watchCliProcess } from './cli-process'
import { waitAtMost } from '../shutdown'
import { preview } from './timeline'
import { cliInvocation, buildCliExecutableEnv, type EnvRecord } from './cli-env'

export type JsonRpcId = string | number

export type JsonRpcRequestMessage = {
  jsonrpc?: '2.0'
  id: JsonRpcId
  method: string
  params?: unknown
}

export type JsonRpcNotificationMessage = {
  jsonrpc?: '2.0'
  method: string
  params?: unknown
}

export type JsonRpcResponseMessage = {
  jsonrpc?: '2.0'
  id: JsonRpcId
  result?: unknown
  error?: {
    code: number
    message: string
    data?: unknown
  }
}

export type StdioJsonRpcClientOptions = {
  command: string
  args: string[]
  cwd?: string
  env?: EnvRecord
  /** 默认单次请求超时毫秒数 */
  requestTimeoutMs?: number
  /** SIGTERM 后等待强制 SIGKILL 的宽限毫秒数 */
  killGraceMs?: number
  onNotification?: (method: string, params: unknown) => void | Promise<void>
  onServerRequest?: (method: string, params: unknown, id: JsonRpcId) => Promise<unknown> | unknown
  onStderrLine?: (line: string) => void
  onExit?: (info: { code: number | null; signal: NodeJS.Signals | null; stderr: string }) => void
}

type PendingRequest = {
  method: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer?: ReturnType<typeof setTimeout>
}

const activeClients = new Set<StdioJsonRpcClient>()

/** 应用退出时清理全部受管 CLI 子进程（DI-BE-07 / AC-BACKEND-018） */
export async function disposeAllStdioJsonRpcClients(): Promise<void> {
  const snapshot = [...activeClients]
  await Promise.all(snapshot.map((client) => client.close().catch(() => undefined)))
}

export function getActiveStdioJsonRpcClientCount(): number {
  return activeClients.size
}

export class StdioJsonRpcError extends Error {
  readonly code: number
  readonly data?: unknown

  constructor(code: number, message: string, data?: unknown) {
    super(message)
    this.name = 'StdioJsonRpcError'
    this.code = code
    this.data = data
  }
}

export class StdioJsonRpcClient {
  private readonly child: ChildProcessWithoutNullStreams
  private readonly requestTimeoutMs: number
  private readonly killGraceMs: number
  private readonly pending = new Map<string, PendingRequest>()
  private readonly stderrLines: string[] = []
  private readonly maxStderrLines = 12
  private readonly onNotification?: StdioJsonRpcClientOptions['onNotification']
  private readonly onServerRequest?: StdioJsonRpcClientOptions['onServerRequest']
  private readonly onStderrLine?: StdioJsonRpcClientOptions['onStderrLine']
  private readonly onExit?: StdioJsonRpcClientOptions['onExit']

  private nextId = 1
  private closing?: Promise<void>
  private readonly replies = new Set<Promise<void>>()
  private closed = false
  private exited = false
  private readonly exitPromise: Promise<void>

  constructor(options: StdioJsonRpcClientOptions) {
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000
    this.killGraceMs = options.killGraceMs ?? 2_000
    this.onNotification = options.onNotification
    this.onServerRequest = options.onServerRequest
    this.onStderrLine = options.onStderrLine
    this.onExit = options.onExit

    const env = buildCliExecutableEnv(options.env ?? process.env)
    const launch = cliInvocation(options.command, options.args)
    this.child = spawn(launch.command, launch.args, {
      cwd: options.cwd,
      env: { ...env as NodeJS.ProcessEnv, AGENTOS_MEMORY_HOST: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })

    activeClients.add(this)

    this.exitPromise = watchCliProcess(this.child, {
      output: line => this.handleStdoutLine(line),
      diagnostic: line => {
        const safe = preview(line, DIAGNOSTIC_LIMIT)
        this.stderrLines.push(safe)
        if (this.stderrLines.length > this.maxStderrLines) this.stderrLines.shift()
        this.onStderrLine?.(safe)
      },
      failed: error => this.breakTransport(error),
    }).then(() => {
      this.exited = true
      activeClients.delete(this)
      if (!this.closing && !this.closed) this.breakTransport(new Error('工具意外退出，请检查已收到的内容。'))
    })
  }

  private breakTransport(error: Error) {
    if (this.closed || this.closing) return
    this.closed = true
    this.failAllPending(error)
    try {
      this.onExit?.({code:this.child.exitCode, signal:this.child.signalCode, stderr:this.getStderrSummary()})
    } catch { /* 外部观察者不能阻止进程回收 */ }
    if (!this.exited) void this.close()
  }

  get pid(): number | undefined {
    return this.child.pid
  }

  get isClosed(): boolean {
    return this.closed || this.exited
  }

  getStderrSummary(): string {
    return this.stderrLines.join('\n').slice(-DIAGNOSTIC_LIMIT).trim()
  }

  waitForExit(): Promise<void> {
    return this.exitPromise
  }

  request<T = unknown>(
    method: string,
    params?: unknown,
    options: {
      timeoutMs?: number
      signal?: AbortSignal
      /** 与响应同一批到达的通知必须看到最新的接单状态，不能等下一次微任务。失败时传 undefined。 */
      onResponse?: (value: T | undefined) => void
    } = {},
  ): Promise<T> {
    if (this.closing || this.closed || this.exited) {
      return Promise.reject(new Error(`Cannot send JSON-RPC request "${method}": transport is closed`))
    }
    if (options.signal?.aborted) {
      return Promise.reject(new Error(`JSON-RPC request "${method}" aborted`))
    }

    const id = this.nextId++
    const key = String(id)
    const timeoutMs = options.timeoutMs ?? this.requestTimeoutMs

    return new Promise<T>((resolve, reject) => {
      const cleanupAbort = () => {
        if (options.signal && onAbort) {
          options.signal.removeEventListener('abort', onAbort)
        }
      }

      const pendingEntry: PendingRequest = {
        method,
        resolve: (value) => {
          cleanupAbort()
          try {
            options.onResponse?.(value as T)
            resolve(value as T)
          } catch (error) { reject(error) }
        },
        reject: (error) => {
          cleanupAbort()
          try { options.onResponse?.(undefined) } catch { /* 保留原始请求错误 */ }
          reject(error)
        },
      }

      const onAbort = () => {
        if (!this.pending.has(key)) return
        this.pending.delete(key)
        if (pendingEntry.timer) clearTimeout(pendingEntry.timer)
        pendingEntry.reject(new Error(`JSON-RPC request "${method}" aborted`))
      }

      if (options.signal) {
        options.signal.addEventListener('abort', onAbort, { once: true })
      }

      if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
        pendingEntry.timer = setTimeout(() => {
          if (!this.pending.has(key)) return
          this.pending.delete(key)
          pendingEntry.reject(
            new Error(
              `JSON-RPC request "${method}" timed out after ${timeoutMs}ms${
                this.getStderrSummary() ? ` (${this.getStderrSummary()})` : ''
              }`,
            ),
          )
        }, timeoutMs)
      }

      this.pending.set(key, pendingEntry)
      this.writeMessage({
        jsonrpc: '2.0',
        id,
        method,
        ...(params !== undefined ? { params } : {}),
      }).catch((error) => {
        if (!this.pending.has(key)) return
        this.pending.delete(key)
        if (pendingEntry.timer) clearTimeout(pendingEntry.timer)
        pendingEntry.reject(error instanceof Error ? error : new Error(String(error)))
      })
    })
  }

  notify(method: string, params?: unknown): Promise<void> {
    if (this.closing || this.closed || this.exited) return Promise.resolve()
    return this.writeMessage({
      jsonrpc: '2.0',
      method,
      ...(params !== undefined ? { params } : {}),
    })
  }

  /**
   * 关闭连接并确保子进程退出：先关 stdin + SIGTERM，超时后强制 SIGKILL（DI-BE-07）。
   */
  close(): Promise<void> {
    return this.closing ??= this.closeTransport()
  }

  private async closeTransport(): Promise<void> {
    // 取消触发的审批答复仍需经过 Promise 队列。给已收到的请求一次有界写回机会。
    const drainingReplies = this.replies.size > 0
    if (drainingReplies && !this.exited) await waitAtMost(Promise.allSettled(this.replies), 350)
    this.closed = true
    this.failAllPending(new Error('CLI JSON-RPC client closed'))
    if (!this.exited) await closeCliProcess(this.child, this.exitPromise, drainingReplies ? 1000 : 100, this.killGraceMs)
    activeClients.delete(this)
  }

  private writeMessage(payload: Record<string, unknown>): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (this.exited || !this.child.stdin.writable) {
        reject(new Error('CLI stdin is not writable'))
        return
      }
      const line = `${JSON.stringify(payload)}\n`
      this.child.stdin.write(line, 'utf8', (error) => {
        if (error) reject(error)
        else resolve()
      })
    })
  }

  private handleStdoutLine(line: string): void {
    if (this.closed || this.closing) return
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      // 某些 CLI 在 stdout 会夹杂非 JSON 日志，忽略以免中断会话
      return
    }
    if (!parsed || typeof parsed !== 'object') return
    const msg = parsed as Record<string, unknown>

    const hasId = typeof msg.id === 'string' || typeof msg.id === 'number'
    if (!hasId && msg.id != null) return
    const hasMethod = typeof msg.method === 'string' && msg.method.length > 0

    // 1. 服务端响应客户端请求
    if (hasId && !hasMethod) {
      const key = String(msg.id)
      const pending = this.pending.get(key)
      if (!pending) return
      this.pending.delete(key)
      if (pending.timer) clearTimeout(pending.timer)
      if (msg.error && typeof msg.error === 'object' && !Array.isArray(msg.error) && !('result' in msg)) {
        const errObj = msg.error as Record<string, unknown>
        const code = typeof errObj.code === 'number' ? errObj.code : -32000
        const message = typeof errObj.message === 'string' ? errObj.message : 'JSON-RPC error'
        pending.reject(new StdioJsonRpcError(code, message, errObj.data))
      } else if ('result' in msg && msg.error == null) {
        pending.resolve(msg.result)
      } else {
        pending.reject(new Error('工具返回了无效的响应，请检查工具版本。'))
      }
      return
    }

    // 2. 服务端主动发起的请求（双向审批等）
    if (hasId && hasMethod) {
      const id = msg.id as JsonRpcId
      const method = msg.method as string
      const params = msg.params
      if (this.closing || this.closed) return
      const reply = this.dispatchServerRequest(id, method, params)
      this.replies.add(reply)
      void reply.finally(() => this.replies.delete(reply))
      return
    }

    // 3. 服务端通知（实时流式事件）
    if (hasMethod && this.onNotification) {
      void Promise.resolve(this.onNotification(msg.method as string, msg.params))
        .catch(() => this.breakTransport(new Error('工具消息处理失败。')))
    }
  }

  private async dispatchServerRequest(id: JsonRpcId, method: string, params: unknown): Promise<void> {
    if (!this.onServerRequest) {
      await this.writeMessage({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not handled by client: ${method}` },
      }).catch(() => undefined)
      return
    }
    try {
      const result = await this.onServerRequest(method, params, id)
      await this.writeMessage({
        jsonrpc: '2.0',
        id,
        result: result === undefined ? {} : result,
      }).catch(() => undefined)
    } catch (error) {
      await this.writeMessage({
        jsonrpc: '2.0',
        id,
        error: {
          code: -32000,
          message: error instanceof Error ? error.message : String(error),
        },
      }).catch(() => undefined)
    }
  }

  private failAllPending(error: Error): void {
    for (const [key, entry] of this.pending.entries()) {
      this.pending.delete(key)
      if (entry.timer) clearTimeout(entry.timer)
      entry.reject(error)
    }
  }

}
