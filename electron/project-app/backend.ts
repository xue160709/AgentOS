import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ProjectFolder } from '../../src/project-app/contract'
import { resolveCliExecutablePath } from '../agent-backends/cli-env'
import { RuntimeChildProcess, redactRuntimeLine, terminateProcessTree } from '../local-app-runtime/child-process'
import { LOCAL_APP_RUNTIME_DEFAULTS } from '../local-app-runtime/defaults'

type Options = {
  directory: string
  dataDirectory: string
  folders: ProjectFolder[]
  check: () => void
  signal?: AbortSignal
  offline?: boolean
  onStop?: (message: string) => void
}

type Backend = {
  call(method: string, input?: unknown): Promise<unknown>
  dispose(): void
}

const maxBytes = 1024 * 1024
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
function start() {
  let handle
  try {
    handle = require('./index.cjs').default
    if (typeof handle !== 'function') throw new Error('server/index.ts 需要默认导出处理函数。')
  } catch (e) {
    process.send({ id: 0, error: errorText(e) })
    return
  }
  process.on('message', async ({ id, method, input }) => {
    try {
      const value = await handle(method, input)
      const result = JSON.stringify(value === undefined ? null : value)
      if (Buffer.byteLength(result) > ${maxBytes}) throw new Error('后端返回的数据超过 1 MB。')
      process.send({ id, result })
    } catch (e) {
      if (process.connected) process.send({ id, error: errorText(e) })
    }
  })
  process.send({ id: 0, result: 'null' })
}
start()
`

function checkFile(file: string) {
  if (!existsSync(file) || !lstatSync(file).isFile()) throw new Error('缺少可信后端文件，请重新构建应用。')
}

// 仅允许 npm 按已确认的锁文件安装。拒绝工作区链接、Git、文件型依赖及来源不明确的条目。
function validateLock(directory: string) {
  const manifest = join(directory, 'package.json')
  const lockFile = join(directory, 'package-lock.json')
  if (!existsSync(manifest) && !existsSync(lockFile)) return false
  if (!existsSync(manifest) || !existsSync(lockFile)) throw new Error('请同时提供 server/package.json 和 package-lock.json。')
  checkFile(manifest)
  checkFile(lockFile)
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'))
  const lock = JSON.parse(readFileSync(lockFile, 'utf8'))
  if (pkg.workspaces || ![2, 3].includes(lock.lockfileVersion) || !lock.packages?.['']) {
    throw new Error('请使用独立的 npm 项目和第 2 或 3 版锁文件。')
  }
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const [name, spec] of Object.entries(pkg[field] ?? {})) {
      if (typeof spec !== 'string' || /[:/\\]/.test(spec) || spec !== lock.packages[''][field]?.[name] ||
        (field === 'dependencies' && !lock.packages['node_modules/' + name])) {
        throw new Error('后端依赖清单与锁文件不符，请使用已锁定的 npm 版本。')
      }
    }
  }
  for (const [name, entry] of Object.entries<Record<string, unknown>>(lock.packages)) {
    if (!name) continue
    const url = typeof entry?.resolved === 'string' && URL.canParse(entry.resolved) ? new URL(entry.resolved) : null
    if (!/^node_modules\//.test(name) || name.includes('..') || name.includes('\\') || entry?.link ||
      url?.origin !== 'https://registry.npmjs.org' || url.username || url.password ||
      typeof entry.integrity !== 'string' || !/^sha(256|384|512)-[\w+/]+=*$/.test(entry.integrity)) {
      throw new Error('依赖须锁定到 npm 官方源的 HTTPS 包并包含完整性校验。')
    }
  }
  return true
}

async function install(options: Options, node: string, signal: AbortSignal) {
  const { directory } = options
  const npm = resolveCliExecutablePath('npm').path
  if (!npm) throw new Error('未找到 npm，无法安装后端依赖。')
  const cli = process.platform === 'win32' && npm.toLowerCase().endsWith('.cmd')
    ? join(dirname(npm), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    : realpathSync(npm)
  checkFile(cli)
  for (const name of ['.npmrc', 'empty.npmrc', 'empty-global.npmrc', 'npm-shrinkwrap.json']) {
    if (existsSync(join(directory, name))) throw new Error('后端安装目录存在额外的 npm 配置，请重新构建应用。')
  }
  options.check()
  signal.throwIfAborted()
  const child = RuntimeChildProcess.run({
    executable: node,
    args: [cli, 'ci', '--ignore-scripts', '--no-audit', '--no-fund', '--no-update-notifier',
      '--no-bin-links', '--omit=dev', options.offline ? '--offline' : '--prefer-offline',
      '--fetch-retries=1', '--registry=https://registry.npmjs.org'],
    cwd: directory,
    env: {
      npm_config_userconfig: join(directory, 'empty.npmrc'),
      npm_config_globalconfig: join(directory, 'empty-global.npmrc'),
      // 每次启动使用独立的执行目录，仅包内容缓存按应用复用，同样由锁文件核验。
      npm_config_cache: join(dirname(options.dataDirectory), 'npm-cache'),
    },
    // 持续消费输出，避免 npm 阻塞，也不将其配置、下载地址或凭据传给前端。
    onLine: () => {},
  })
  const result = await child.awaitExit({ timeoutMs: LOCAL_APP_RUNTIME_DEFAULTS.prepareTimeoutMs, signal })
  if (result.aborted) throw new Error(revoked)
  if (result.timedOut) throw new Error('后端依赖安装超时。')
  if (result.code !== 0) throw new Error('后端依赖安装失败，请检查 npm、网络和依赖锁是否一致。')
}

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
  checkFile(join(directory, 'index.cjs'))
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
    const timer = setTimeout(() => shutdown(id ? '后端请求超时，已停止运行。' : '后端启动超时。'), id ? callMs : startupMs)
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
      if (typeof reply.result !== 'string' || Buffer.byteLength(reply.result) > maxBytes) throw new Error('无效的后端响应。')
      request.resolve(JSON.parse(reply.result))
    } catch (error) { request.reject(error instanceof Error ? error : new Error('后端响应失败。')) }
  }
  try {
    if (validateLock(directory)) await install(options, node, controller.signal)
    await mkdir(dataDirectory, { recursive: true })
    check()
    if (stopped) throw new Error(revoked)
    child = RuntimeChildProcess.run({
      executable: node, args: ['--input-type=commonjs', '-e', bootstrap], cwd: directory, ipc: true,
      env: { AGENTOS_DATA_DIR: dataDirectory, AGENTOS_FOLDERS: JSON.stringify(folders) },
      onLine: () => {},
    })
    const proc = child.process
    proc.on('message', receive)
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
