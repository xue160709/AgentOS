import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ProjectFolder } from '../../src/project-app/contract'
import { resolveCliExecutablePath } from '../agent-backends/cli-env'
import { RuntimeChildProcess, redactRuntimeLine, terminateProcessTree } from '../local-app-runtime/child-process'
import { checkFile, installDependencies, npmCli, validateLock } from './npm-install'

type Options = {
  directory: string
  dataDirectory: string
  folders: ProjectFolder[]
  check: () => void
  signal?: AbortSignal
  offline?: boolean
  /** v2 的可执行目录已按锁文件准备完成。 */
  confirm?: (title:string,detail:string)=>Promise<boolean>
  previous?: unknown[]
  navigationId?: string
  ownerKey?: string
  prepared?: boolean
  /** 后台调用在独立进程执行，取消时不打断短请求。 */
  background?: boolean
  resultDirectory?: string
  onStop?: (message: string) => void
}

type Backend = {
  call(method: string, input?: unknown): Promise<unknown>
  dispose(): void
}

const maxBytes = 1024 * 1024
// Page replies are inline. Background calls move larger JSON to the result directory.
const maxPageReplyBytes = 24 * maxBytes
const startupMs = 12_000
const callMs = 30_000
const revoked = '项目应用授权已失效。'

// 不把用户目录、参数或源码拼到启动命令中。由 Node 在已核准的 release/server 中加载固定入口。
// 这是可信代码的进程生命周期管理。它与当前用户同权，目录列表仅供应用参考。
const bootstrap = String.raw`
'use strict'
process.on('disconnect', () => process.exit(0))
if (process.platform !== 'win32') {
  // 当前进程是独立进程组的组长。正常退出及 IPC 断连时同时清理该组的后代。
  process.once('exit', () => { try { process.kill(-process.pid, 'SIGKILL') } catch {} })
}
const errorText = e => String(e && e.message || e || 'Node.js error').slice(0, 512)
async function start() {
  let handle
  try {
    const entry = process.env.AGENTOS_BACKEND_ENTRY
    const target = require('node:path').join(process.cwd(), entry)
    const mod = entry.endsWith('.mjs') ? await import(require('node:url').pathToFileURL(target).href) : require(target)
    handle = typeof mod === 'function' ? mod : mod.default
    if (typeof handle !== 'function') throw new Error('server/index.ts 需要默认导出处理函数。')
  } catch (e) {
    process.send({ id: 0, error: errorText(e) })
    return
  }
  let seq=0
  const confirmations=new Map()
  const confirm=(title,detail)=>new Promise(resolve=>{
    confirmations.set(++seq,resolve)
    process.send({confirm:seq,title,detail})
  })
  process.on('message', async ({ id, method, input, answer, allowed }) => {
    if (answer) { confirmations.get(answer)?.(allowed); confirmations.delete(answer); return }
    try {
      const value = await handle(method, input, { confirm })
      const result = JSON.stringify(value === undefined ? null : value)
      const size = Buffer.byteLength(result)
      if (size <= (process.env.AGENTOS_RESULT_DIR ? ${maxBytes} : ${maxPageReplyBytes})) {
        process.send({ id, result })
        return
      }
      const dir = process.env.AGENTOS_RESULT_DIR
      if (!dir) throw new Error('后端返回的数据超过 24 MB。')
      if (size > 128 * ${maxBytes}) throw new Error('后台结果超过 128 MB。')
      const expiresAt = Date.now() + 86400000
      const fileId = expiresAt + '-' + require('node:crypto').randomUUID()
      const target = require('node:path').join(dir, fileId)
      await require('node:fs/promises').writeFile(target, result, { flag: 'wx', mode: 0o600 })
      process.send({ id, result: JSON.stringify({fileId, size, expiresAt}) })
    } catch (e) {
      if (process.connected) process.send({ id, error: errorText(e) })
    }
  })
  process.send({ id: 0, result: 'null' })
}
start()
`

// 普通 Runtime 的 IPC 子进程是独立监管器，本协议的 IPC 子进程则是应用本身。
// 不能把 runtime-shutdown 当作业务消息发过去，直接终止这次启动的进程组。
function stopGroup(child: RuntimeChildProcess) {
  const proc = child.process
  if (!proc.pid || proc.exitCode !== null || proc.signalCode !== null) return
  if (process.platform === 'win32') {
    void terminateProcessTree({ pid: proc.pid })
    return
  }
  try { process.kill(-proc.pid, 'SIGKILL') } catch { proc.kill('SIGKILL') }
}

type Pending = { resolve: (value: unknown) => void; reject: (cause: Error) => void; timer: NodeJS.Timeout }
type Reply = { id?: number; error?: string; result?: string }

export async function startAppBackend(options: Options): Promise<Backend> {
  const { directory, dataDirectory, folders, signal, check } = options
  check()
  if (signal?.aborted) throw new Error(revoked)
  const entry = options.prepared ? (existsSync(join(directory, 'app-handler.mjs')) ? 'app-handler.mjs' : 'app-handler.cjs') : 'index.cjs'
  checkFile(join(directory, entry))
  const node = resolveCliExecutablePath('node').path
  if (!node) throw new Error('未找到系统 Node.js，请先安装 Node.js。')
  const controller = new AbortController()
  const pending = new Map<number, Pending>()
  let child: RuntimeChildProcess | undefined
  let stopped = false
  let ready = false
  let serial = 0
  const shutdown = (reason: string, notify = true) => {
    if (stopped) return
    stopped = true
    clearInterval(watch)
    signal?.removeEventListener('abort', revoke)
    controller.abort()
    if (child) stopGroup(child)
    for (const request of pending.values()) {
      clearTimeout(request.timer)
      request.reject(new Error(reason))
    }
    pending.clear()
    if (ready && notify) options.onStop?.(reason)
  }
  const revoke = () => shutdown(revoked)
  // 安装和启动尚未返回句柄时，撤销同样需要中断已在执行的进程。
  const watch = setInterval(() => { try { check() } catch { revoke() } }, 250)
  watch.unref()
  signal?.addEventListener('abort', revoke, { once: true })
  const wait = (id: number) => new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => shutdown(id ? '后端请求超时，已停止运行。' : '后端启动超时。'), id ? (options.background ? 3_600_000 : callMs) : startupMs)
    pending.set(id, { resolve, reject, timer })
  })
  const receive = (reply: Reply) => {
    if (stopped || !reply || typeof reply.id !== 'number') return
    const request = pending.get(reply.id)
    if (!request) return
    pending.delete(reply.id)
    clearTimeout(request.timer)
    try {
      check()
      if (typeof reply.error === 'string') throw new Error(redactRuntimeLine(reply.error).slice(0, 512))
      if (typeof reply.result !== 'string' || Buffer.byteLength(reply.result) > (options.background ? maxBytes : maxPageReplyBytes)) throw new Error('无效的后端响应。')
      request.resolve(JSON.parse(reply.result))
    } catch (error) { request.reject(error instanceof Error ? error : new Error('后端响应失败。')) }
  }
  try {
    if (!options.prepared && validateLock(directory, {legacy: true})) await installDependencies({
      directory, node, cli: npmCli(), cache: join(dirname(dataDirectory), 'npm-cache'),
      offline: options.offline, check, signal: controller.signal,
    })
    const resultDir = options.background && options.resultDirectory
    if (resultDir) await mkdir(resultDir, { recursive: true, mode: 0o700 })
    await mkdir(dataDirectory, { recursive: true })
    check()
    if (stopped) throw new Error(revoked)
    child = RuntimeChildProcess.run({
      executable: node, args: ['--input-type=commonjs', '-e', bootstrap], cwd: directory, ipc: true,
      env: { AGENTOS_NAVIGATION_ID: options.navigationId ?? '',
        AGENTOS_PREVIOUS_PAGES: JSON.stringify(options.previous??[]), AGENTOS_PAGE_OWNER: options.ownerKey ?? 'local', AGENTOS_DATA_DIR: dataDirectory, AGENTOS_FOLDERS: JSON.stringify(folders), AGENTOS_BACKEND_ENTRY: entry,
        ...(resultDir ? { AGENTOS_RESULT_DIR: resultDir } : {}) },
      onLine: () => {},
    })
    const proc = child.process
    let asking = false
    proc.on('message', async message => {
      if (!message || typeof message!=='object' || !('confirm' in message)) return receive(message as Reply)
      const {confirm:answer,title,detail}=message as {confirm:number;title:string;detail:string}
      if (!Number.isSafeInteger(answer) || stopped) return
      let allowed=false
      if (!asking && ready && typeof title==='string' && typeof detail==='string') {
        asking=true
        try {
          check()
          allowed=!!await options.confirm?.('页面请求确认 · '+title.slice(0,160),detail.slice(0,8000))
          check()
        } catch { allowed=false } finally { asking=false }
      }
      if (!stopped && proc.connected) proc.send({answer,allowed},()=>{})
    })
    proc.on('error', () => shutdown('Node.js 后端启动或通信失败。'))
    proc.once('disconnect', () => shutdown('Node.js 后端连接已断开。'))
    proc.once('exit', () => shutdown('Node.js 后端已退出。'))
    await wait(0)
    check()
    if (stopped) throw new Error('后端未能保持运行。')
    ready = true
    return {
      async call(method, input) {
        if (stopped) throw new Error('后端已停止。')
        try { check() } catch { revoke(); throw new Error(revoked) }
        if (typeof method !== 'string' || !method.trim() || method.length > 128) throw new Error('无效的后端方法。')
        if (pending.size >= 32) throw new Error('后端请求过多，请稍后再试。')
        const message = JSON.stringify({ id: ++serial, method, input })
        if (Buffer.byteLength(message) > maxBytes) throw new Error('后端请求超过 1 MB。')
        const result = wait(serial)
        try {
          proc.send(JSON.parse(message), err => { if (err) shutdown('Node.js 后端通信失败。') })
        } catch { shutdown('Node.js 后端通信失败。') }
        return result
      },
      dispose: () => shutdown('后端已停止。', false),
    }
  } catch (error) {
    shutdown('后端启动失败。')
    throw error
  }
}
