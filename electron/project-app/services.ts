import { request, type IncomingMessage } from 'node:http'
import { createServer } from 'node:net'
import { join } from 'node:path'
import type { AppRunContext, AppRunInput, AppUpdate, ServicePlan } from '../../src/project-app/extensions'
import { RuntimeChildProcess } from '../local-app-runtime/child-process'
import { LOCAL_APP_RUNTIME_DEFAULTS } from '../local-app-runtime/defaults'
import { normalizeLoopbackUrl, waitWithAbort } from '../local-app-runtime/loopback'
import { commandFor, runCommand } from './service-command'
import { ownsListener } from './service-listener'
import { ServiceFiles } from './service-files'

type Options = { directory: string; cache: string; plans: ServicePlan[]; check: () => void }
type Managed = { child: RuntimeChildProcess; failure?: Error; stopped: AbortController }

function serviceUrl(plan: ServicePlan, route?: string) {
  const value = plan.kind === 'http' ? plan.url : 'http://127.0.0.1:' + plan.port
  const normalized = value && normalizeLoopbackUrl(value)
  if (!normalized || !normalized.startsWith('http:') || /[\\?#]/.test(value)) throw new Error('服务仅能使用声明的本机 HTTP 地址')
  const url = new URL(normalized)
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1'
  if (route !== undefined) {
    if (typeof route !== 'string' || !/^\/(?!\/)/.test(route) || route.length > 2048 || /[\\#\u0000-\u001f]/.test(route)) {
      throw new Error('服务请求路径无效')
    }
    const path = new URL(route, url)
    if (path.origin !== url.origin) throw new Error('服务请求路径超出本机地址')
    return path
  }
  return url
}

function send(url: URL, signal: AbortSignal, body?: string) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    // 使用固定的本机 HTTP 请求，不共享 Electron cookies、系统代理，也不跟随重定向。
    const req = request(url, {
      agent: false, method: body === undefined ? 'GET' : 'POST', signal,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, res => {
      const status = res.statusCode ?? 0
      if (status >= 200 && status < 300) resolve(res)
      else {
        res.destroy()
        reject(new Error('本机服务返回 HTTP ' + status))
      }
    })
    req.on('error', () => reject(new Error('无法连接本机服务，请检查服务是否已启动')))
    req.end(body)
  })
}

async function healthy(url: URL, signal: AbortSignal) {
  try {
    const response = await send(url, AbortSignal.any([signal, AbortSignal.timeout(LOCAL_APP_RUNTIME_DEFAULTS.probeTimeoutMs)]))
    response.destroy()
    return true
  } catch { return false }
}

function assertPortFree(port: number) {
  return new Promise<void>((resolve, reject) => {
    const probe = createServer()
    probe.once('error', () => reject(new Error('端口 ' + port + ' 已被占用或不可用，请检查后重试')))
    probe.listen({ host: '127.0.0.1', port, exclusive: true }, () => probe.close(() => resolve()))
  })
}

/** One trusted app revision. Only processes created here are ever stopped. */
export class AppServices {
  private readonly files: ServiceFiles
  private readonly lifetime = new AbortController()
  private readonly servers = new Map<string, Managed>()
  private readonly busy = new Set<string>()

  constructor(private opts: Options) {
    this.files = new ServiceFiles(join(opts.cache, 'results'), () => this.check())
  }

  private check() {
    this.lifetime.signal.throwIfAborted()
    this.opts.check()
  }

  read(fileId: string, offset?: number, length?: number) {
    return this.files.read(fileId, offset, length)
  }

  private stop(id: string) {
    const managed = this.servers.get(id)
    if (!managed) return
    this.servers.delete(id)
    managed.stopped.abort()
    void managed.child.terminate()
  }

  dispose() {
    this.lifetime.abort()
    for (const id of this.servers.keys()) this.stop(id)
  }

  private async ensureServer(plan: ServicePlan, ctx: AppRunContext) {
    const path = serviceUrl(plan, plan.health ?? '/health')
    const previous = this.servers.get(plan.id)
    if (previous && !previous.failure) {
      if (await healthy(path, ctx.signal) && !previous.stopped.signal.aborted) return previous
      this.stop(plan.id)
      throw new Error('本机服务健康检查失败，已停止，可重试')
    }
    const command = await commandFor(plan, this.opts.directory, this.opts.cache, ctx)
    ctx.check()
    await assertPortFree(plan.port!)
    ctx.check()
    const port = String(plan.port)
    ctx.update({ progress: '正在启动 ' + plan.id + ' 并检查服务状态' })
    const child = RuntimeChildProcess.run({
      ...command, env: { ...command.env, HOST: '127.0.0.1', PORT: port, AGENTOS_PORT: port },
      onLine: command.diagnostic?.capture ?? (() => {}),
    })
    const owned: Managed = { child, stopped: new AbortController() }
    this.servers.set(plan.id, owned)
    const lost = (reason: string) => {
      owned.failure = new Error(reason)
      owned.stopped.abort()
      if (this.servers.get(plan.id) === owned) this.servers.delete(plan.id)
    }
    child.onceError(() => lost('本机服务无法启动'))
    child.onceExit((code, signal) => {
      const hint = command.diagnostic?.hint()
      lost('本机服务已退出，退出码 ' + (code ?? signal) + (hint ? '。' + hint : ''))
    })
    const deadline = Date.now() + LOCAL_APP_RUNTIME_DEFAULTS.readinessTimeoutMs
    try {
      while (Date.now() < deadline) {
        ctx.check()
        if (owned.failure) throw owned.failure
        if (await healthy(path, ctx.signal) && !owned.stopped.signal.aborted) return owned
        await waitWithAbort(LOCAL_APP_RUNTIME_DEFAULTS.probeIntervalMs, ctx.signal)
      }
      throw new Error('本机服务启动超时，请检查健康检查路径后重试')
    } catch (error) {
      this.stop(plan.id)
      throw error
    }
  }

  private async call(plan: ServicePlan, input: AppRunInput, ctx: AppRunContext) {
    const local = plan.kind !== 'http'
    const text = input.text || ''
    const body = input.input === undefined ? text : JSON.stringify(input.input)
    if (typeof body !== 'string' || Buffer.byteLength(body) > 1024 * 1024) throw new Error('服务输入无效或超过 1 MiB')
    if (local && plan.port === undefined) {
      if (input.method !== undefined) throw new Error('一次性程序不接受请求路径')
      const cmd = await commandFor(plan, this.opts.directory, this.opts.cache, ctx)
      ctx.check()
      ctx.update({ progress: '正在运行 ' + plan.id })
      return runCommand(cmd, body, this.files, ctx)
    }
    const url = serviceUrl(plan, input.method)
    const managed = local ? await this.ensureServer(plan, ctx) : undefined
    if (!local && plan.health && !(await healthy(serviceUrl(plan, plan.health), ctx.signal))) {
      throw new Error('外接服务健康检查失败，请检查服务后重试')
    }
    ctx.check()
    if (managed && !(await ownsListener(managed.child.process.pid, plan.port!, ctx.signal))) {
      this.stop(plan.id)
      throw new Error('无法确认本机监听端口归属，请让服务主进程直接监听 127.0.0.1')
    }
    ctx.check()
    const signal = managed ? AbortSignal.any([ctx.signal, managed.stopped.signal]) : ctx.signal
    signal.throwIfAborted()
    ctx.update({ progress: '正在请求 ' + plan.id })
    try {
      const response = await send(url, signal, input.input !== undefined ? body : text ? JSON.stringify(text) : undefined)
      return await this.files.collect(response, signal)
    } catch (error) {
      if (managed?.failure) throw managed.failure
      throw error
    }
  }

  async run(input: AppRunInput, context: AppRunContext): Promise<AppUpdate> {
    this.check()
    context.check()
    const plan = this.opts.plans.find(item => item.id === input.serviceId)
    if (input.kind !== 'service' || !plan) throw new Error('应用未声明该服务')
    if (this.busy.has(plan.id)) throw new Error('该服务正在执行，请稍后重试')
    const abort = new AbortController()
    const signal = AbortSignal.any([this.lifetime.signal, context.signal, abort.signal])
    const check = () => {
      signal.throwIfAborted()
      this.check()
      context.check()
    }
    check()
    this.busy.add(plan.id)
    const watcher = setInterval(() => {
      try { check() } catch (reason) { abort.abort(reason) }
    }, 200)
    try {
      const lines: NonNullable<AppUpdate['lines']> = []
      const update = (value: AppUpdate) => {
        check()
        if (value.progress) lines.push({ kind: 'service', speaker: plan.id, text: value.progress })
        context.update({ ...value, lines: [...lines] })
      }
      const value = await this.call(plan, input, { ...context, check, signal, update })
      check()
      return { ...value, progress: plan.id + ' 已完成' }
    } catch (error) {
      if (signal.aborted) this.stop(plan.id)
      check()
      throw error
    } finally {
      clearInterval(watcher)
      this.busy.delete(plan.id)
    }
  }
}
