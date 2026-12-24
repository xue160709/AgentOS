import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { resolveCliExecutablePath } from '../../../electron/agent-backends/cli-env'
import { captureWal, SnapshotChanged, walPlan, type Snapshot } from './snapshots'

type Folder = { id: string; name: string; path: string; primary: boolean }
type Options = { folders: Folder[]; directory: string; runtime: string; check: () => void }
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
type Target = { id: string; path: string; identity: string }
const maxInput = 256 * 1024
const maxOutput = 24 * 1024 * 1024
const maxConcurrent = 16
const timeout = 20_000
const unavailable = '请选择含阅读站、运行统计或日报的项目文件夹。'
const stopped = '阅读服务已停止，请重新打开页面。'
const changed = '资料目录已变更，请重新加载。'
const nodeRequired = '本地阅读服务需要 Node.js 22.13 或更高版本。'
const invalidRequest = '不支持的阅读请求。'
function unavailableResult(method: string, error = unavailable) {
  const status = { ok: false, error, rootPath: '', rootExists: false, workerReady: false,
    dbExists: false, runsExist: false, reportsExist: false, nodeMissing: error === nodeRequired }
  return method === 'readerQuery' ? { ...status, status: 503, unavailable: true } : status
}
function childEnv(root?: string, snapshot?: string) {
  // Electron augments ProcessEnv with required host-only paths. Never pass
  // those paths (or the rest of process.env) to the external runtime.
  const env = {} as NodeJS.ProcessEnv
  env.NODE_NO_WARNINGS = '1'
  if (process.platform === 'win32' && process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  if (root) env.AGENTOS_READER_ROOT = root
  if (snapshot) env.AGENTOS_READER_SNAPSHOT_ROOT = snapshot
  return env
}

function directoryIdentity(dir: string) {
  try {
    if (!isAbsolute(dir) || resolve(dir) !== dir || dir.includes('*')) return
    const info = lstatSync(dir)
    if (info.isDirectory() && realpathSync.native(dir) === dir) return info.dev + ':' + info.ino
  } catch { /* an unavailable volume is a normal folder state */ }
}

// Probe only fixed markers below a granted root. For a selected subtree we
// never walk up to infer a library or traverse links to adjacent projects.
function marker(root: string, path: string, directory = false) {
  let file = root
  try {
    for (const part of path.split('/')) {
      file = join(file, part)
      if (lstatSync(file).isSymbolicLink()) return false
    }
    const info = lstatSync(file)
    return directory ? info.isDirectory() : info.isFile() && info.nlink === 1
  } catch { return false }
}

function describe({ id, name, primary, path }: Folder) {
  const online = !!directoryIdentity(path)
  const reportsOnly = basename(path) === 'daily-reports'
  const runsOnly = basename(path) === 'runs'
  const reader = online && !reportsOnly && !runsOnly && marker(path, 'learningOS/personal/weread/阅读站.sqlite')
  const calendar = online && !reportsOnly && marker(path, runsOnly ? 'schedule/run-stats.sqlite' : 'runs/schedule/run-stats.sqlite')
  const reports = online && !runsOnly && (reportsOnly || marker(path, 'daily-reports', true))
  return { id, name, primary, available: reader || calendar || reports, reader, calendar, reports }
}

function inside(root: string, file: string) {
  const diff = relative(root, file)
  return diff !== '..' && !diff.startsWith('..' + sep) && !isAbsolute(diff)
}

// AppReleases owns this directory. Even if a project points at the app's own
// data tree, never save a preference inside any granted project directory.
function applicationDirectory(options: Options) {
  const { directory, folders } = options
  if (!directoryIdentity(directory) || folders.some(f => inside(f.path, directory))) throw new Error('应用偏好目录不可用。')
  return directory
}

function loadChoice(options: Options): string | undefined {
  try {
    const file = join(applicationDirectory(options), 'reader-folder.json')
    const info = lstatSync(file)
    if (!info.isFile() || info.nlink !== 1 || info.size > 2048) return
    const id = JSON.parse(readFileSync(file, 'utf8'))
    return options.folders.find(f => f.id === id)?.id
  } catch { return }
}

function saveChoice(options: Options, id: string) {
  const file = join(applicationDirectory(options), 'reader-folder.json')
  const tmp = file + '.' + randomUUID()
  try {
    options.check()
    writeFileSync(tmp, JSON.stringify(id), { flag: 'wx', mode: 0o600 })
    renameSync(tmp, file)
  } catch {
    try { unlinkSync(tmp) } catch { /* never touch the source directory */ }
    throw new Error('无法保存选择，请检查应用数据目录。')
  }
}

async function nodeBinary(options: Options, signal: AbortSignal) {
  try {
    const node = resolveCliExecutablePath('node').path
    if (!node) throw new Error()
    const executable = realpathSync.native(node)
    if (options.folders.some(f => inside(f.path, executable))) throw new Error()
    const { stdout } = await promisify(execFile)(executable, ['--version'], {
      cwd: options.runtime, env: childEnv(), timeout: 4000, maxBuffer: 1024, windowsHide: true, signal,
    })
    const version = /^v(\d+)\.(\d+)\.\d+/.exec(stdout.trim())
    if (!version || +version[1] < 22 || (+version[1] === 22 && +version[2] < 13)) throw new Error()
    return executable
  } catch { throw new Error(signal.aborted ? stopped : nodeRequired) }
}

function startWorker(binary: string, runtime: string, target: Target, check: () => void, snapshot: Snapshot) {
  const script = join(runtime, 'reader-worker.cjs')
  if (!directoryIdentity(runtime) || !lstatSync(script, { throwIfNoEntry: false })?.isFile() ||
      realpathSync.native(script) !== script || inside(target.path, script)) throw new Error('找不到宿主提供的阅读服务。')
  check()
  // A WAL copy may need its own ephemeral SQLite lock files. Never grant
  // write access to the original library, its parent, or general app data.
  const copy = snapshot.directory
  const access = copy ? ['--allow-fs-read=' + copy, '--allow-fs-write=' + copy] : []
  const child = spawn(binary, [
    '--permission', '--allow-fs-read=' + target.path, '--allow-fs-read=' + script, ...access, '--max-old-space-size=256', script,
  ], {
    cwd: runtime, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    env: childEnv(target.path, copy),
  })
  const pending = new Map<number, Pending>()
  let serial = 0, closed = false
  let chunks: Buffer[] = [], bytes = 0
  function stop(reason: string | Error) {
    if (closed) return
    closed = true
    chunks = []
    for (const request of pending.values()) {
      clearTimeout(request.timer)
      request.reject(reason instanceof Error ? reason : new Error(reason))
    }
    pending.clear()
    child.stdin.destroy()
    child.stdout.destroy()
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  const disconnected = () => stop('阅读服务已断开，请重试。')
  child.on('error', disconnected)
  child.once('close', () => { disconnected(); snapshot.dispose() })
  child.stdin.on('error', disconnected)
  child.stdout.on('error', disconnected)
  // Bound the input before parsing, including a worker that never sends a newline.
  child.stdout.on('data', (data: Buffer) => {
    let offset = 0
    while (!closed && offset < data.length) {
      const end = data.indexOf(10, offset)
      const part = data.subarray(offset, end === -1 ? data.length : end)
      bytes += part.length
      if (bytes > maxOutput) return stop('阅读结果过大，请缩小查询范围。')
      chunks.push(part)
      if (end === -1) return
      const line = Buffer.concat(chunks, bytes)
      chunks = []
      bytes = 0
      offset = end + 1
      try {
        check()
        const result = JSON.parse(line.toString('utf8'))
        const request = pending.get(result.id)
        if (!request || typeof result.ok !== 'boolean') return stop('阅读服务应答不匹配。')
        pending.delete(result.id)
        clearTimeout(request.timer)
        if (result.ok) request.resolve(result.value)
        else request.reject(new Error(typeof result.error === 'string' ? result.error.slice(0, 500) : '读取失败。'))
      } catch { stop('阅读服务应答无效或授权已变更。') }
    }
  })
  function request(method: string, args: unknown[]) {
    check()
    if (closed) throw new Error(stopped)
    const id = ++serial
    const line = JSON.stringify({ id, method, args }) + '\n'
    if (Buffer.byteLength(line) > maxInput) throw new Error('阅读请求过大。')
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => stop('阅读请求超时，请重试。'), timeout)
      pending.set(id, { resolve, reject, timer })
      child.stdin.write(line, error => { if (error) disconnected() })
    })
  }
  return { target, request, stop, snapshotKey: snapshot.key, get closed() { return closed } }
}

export function createReaderService(options: Options) {
  const controller = new AbortController()
  let binary: Promise<string> | undefined
  let worker: ReturnType<typeof startWorker> | undefined
  let preparing: Promise<ReturnType<typeof startWorker>> | undefined
  let generation = 0, outstanding = 0
  let selected: string | undefined
  function reset(reason: string) {
    generation++
    preparing = undefined
    worker?.stop(reason)
    worker = undefined
  }
  function dispose() {
    controller.abort()
    reset(stopped)
  }
  function check() {
    if (controller.signal.aborted) throw new Error(stopped)
    try { options.check() } catch (error) { dispose(); throw error }
  }
  async function connect(executable: string, target: Target, active: () => void) {
    active()
    if (preparing) return preparing
    const plan = walPlan(target.path)
    if (worker && !worker.closed && worker.snapshotKey === plan.key) return worker
    worker?.stop(new SnapshotChanged())
    worker = undefined
    // Concurrent batches share the same verified image and the same process.
    const next = captureWal(target.path, plan, () => applicationDirectory(options), active).then(snapshot => {
      try {
        active()
        worker = startWorker(executable, options.runtime, target, active, snapshot)
        return worker
      } catch (error) {
        snapshot.dispose()
        throw error
      }
    })
    preparing = next
    try { return await next } finally { if (preparing === next) preparing = undefined }
  }
  function catalog() {
    const folders = options.folders.map(describe)
    if (selected === undefined) {
      const score = (f: ReturnType<typeof describe>) =>
        4 * (Number(f.reader) + Number(f.calendar) + Number(f.reports)) + 2 * Number(f.reader) + Number(f.primary)
      selected = loadChoice(options) ?? folders.filter(f => f.available).sort((a, b) => score(b) - score(a))[0]?.id
    }
    const selectedId = folders.find(f => f.id === selected && f.available)?.id ?? ''
    return { selectedId, folders }
  }
  async function call(method: string, args: unknown[]): Promise<unknown> {
    check()
    if (!Array.isArray(args)) throw new Error(invalidRequest)
    if (method === 'readerFolders' && !args.length) return catalog()
    if (method === 'readerSelectFolder' && args.length === 1) {
      const choice = catalog().folders.find(f => f.id === args[0] && f.available)
      if (!choice) throw new Error(unavailable)
      saveChoice(options, choice.id)
      selected = choice.id
      reset(changed)
      return catalog()
    }
    const refresh = method === 'syncDailyReports'
    if (method === 'readerQuery' ? args.length !== 1 || !args[0] || typeof args[0] !== 'object' || Array.isArray(args[0])
      : (method !== 'readerStatus' && !refresh) || args.length !== 0) throw new Error(invalidRequest)
    if (outstanding >= maxConcurrent) throw new Error('阅读请求过多，请稍后重试。')
    if (selected === undefined) catalog()
    const folder = options.folders.find(f => f.id === selected)
    const identity = folder && directoryIdentity(folder.path)
    if (!folder || !identity || !describe(folder).available) {
      reset(changed)
      return unavailableResult(method)
    }
    if (worker && worker.target.identity !== identity) reset(changed)
    const target = { id: folder.id, path: folder.path, identity }
    const epoch = generation
    const active = () => {
      check()
      if (epoch !== generation || selected !== target.id || directoryIdentity(target.path) !== identity) throw new Error(changed)
    }
    outstanding++
    try {
      binary ??= nodeBinary(options, controller.signal).catch(error => { binary = undefined; throw error })
      const executable = await binary
      for (let pass = 0; pass < 3; pass++) {
        try {
          const connection = await connect(executable, target, active)
          // Refresh just rereads the current sources; never run git or a project script.
          const value = await connection.request(refresh ? 'readerStatus' : method, args)
          active()
          if (walPlan(target.path).key !== connection.snapshotKey) throw new SnapshotChanged()
          if (!refresh) return value
          const status = value as { ok?: boolean; reportsExist?: boolean; runsExist?: boolean; dbExists?: boolean }
          return status?.ok && (status.reportsExist || status.runsExist || status.dbExists)
            ? { ok: true } : { ok: false, error: unavailable }
        } catch (error) {
          active()
          if (!(error instanceof SnapshotChanged)) throw error
        }
      }
      throw new SnapshotChanged()
    } catch (error) {
      if (error instanceof Error && error.message === nodeRequired) return unavailableResult(method, nodeRequired)
      throw error
    } finally { outstanding-- }
  }
  return { call, dispose }
}
