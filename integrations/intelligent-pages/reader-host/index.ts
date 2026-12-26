import { hasExtraSource, readerDatabases, type SourceRole } from '../reader-service/extra-sources.mjs'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { resolveCliExecutablePath } from '../../../electron/agent-backends/cli-env'
import { captureWal, SnapshotChanged, walPlan, type Snapshot } from './snapshots'

import { directoryIdentity, inside, marker, slots, sourceCatalog, type Folder, type Slot, type Target } from './grants'
type Options = { projectId?: string; folders: Folder[]; preferredSource?: SourceRole; directory: string; runtime: string; check: () => void }
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
const maxInput = 256 * 1024
const maxOutput = 24 * 1024 * 1024
const maxConcurrent = 16
const timeout = 20_000
const unavailable = '请选择已授权的阅读站、运行统计、日报、HCI 知识库、论文图谱或站点资料。'
const stopped = '阅读服务已停止，请重新打开页面。'
const changed = '资料目录已变更，请重新加载。'
const nodeRequired = '本地阅读服务需要 Node.js 22.13 或更高版本。'
const invalidRequest = '不支持的阅读请求。'
function unavailableResult(method: string, error = unavailable) {
  const status = { ok: false, error, rootPath: '', rootExists: false, workerReady: false,
    dbExists: false, runsExist: false, reportsExist: false, nodeMissing: error === nodeRequired }
  return method === 'readerQuery' ? { ...status, status: 503, unavailable: true } : status
}
function childEnv(target?: Target, images?: Images) {
  // Electron augments ProcessEnv with required host-only paths. Never pass
  // those paths (or the rest of process.env) to the external runtime.
  const env = {} as NodeJS.ProcessEnv
  env.NODE_NO_WARNINGS = '1'
  if (process.platform === 'win32' && process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  if (!target || !images) return env
  env.AGENTOS_READER_ROOT = target.path
  // Node's permission trie can deny stat(".../new-hci") when it also
  // grants ".../new-hci-website", while allowing all canonical descendants.
  // Supply only those roots' stat metadata, never permission on the parent.
  const roots = [...slots(target).values()]
  const prefixStats = roots.filter(a => roots.some(b => a !== b && b.path.startsWith(a.path))).map(grant => {
    if (directoryIdentity(grant.path) !== grant.identity) throw new Error(changed)
    const { dev,ino,size,ctimeMs,mtimeMs } = lstatSync(grant.path)
    return [grant.path,{ dev,ino,size,ctimeMs,mtimeMs }]
  })
  if (prefixStats.length) env.AGENTOS_READER_PREFIX_STATS = JSON.stringify(prefixStats)
  const main = images.copies.get('main')?.directory
  const agent = images.copies.get('agent')?.directory
  if (main) env.AGENTOS_READER_SNAPSHOT_ROOT = main
  if (target.agent) env.AGENTOS_READER_AGENT_ROOT = target.agent.path
  if (agent) env.AGENTOS_READER_AGENT_SNAPSHOT_ROOT = agent
  if (target.sources) {
    const sources = Object.entries(target.sources).map(([role,grant]) =>
      [role, grant ? { root:grant.path, snapshotRoot:images.copies.get(role as SourceRole)?.directory } : null])
    env.AGENTOS_READER_SOURCES = JSON.stringify(Object.fromEntries(sources))
  }
  return env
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

function startWorker(binary: string, options: Options, target: Target, check: () => void, snapshot: Images) {
  const { runtime } = options
  const script = join(runtime,'reader-worker.cjs')
  if (!directoryIdentity(runtime) || !lstatSync(script,{ throwIfNoEntry:false })?.isFile() ||
      realpathSync.native(script) !== script || options.folders.some(f => inside(f.path,script))) {
    throw new Error('找不到宿主提供的阅读服务。')
  }
  check()
  const access = [...slots(target).values()].map(grant => '--allow-fs-read=' + grant.path)
  // Only a host-created, disposable WAL image can receive SQLite lock files.
  for (const { directory } of snapshot.copies.values()) {
    if (directory) access.push('--allow-fs-read=' + directory,'--allow-fs-write=' + directory)
  }
  const child = spawn(binary, [
    '--permission', '--allow-fs-read=' + script, ...access, '--max-old-space-size=256', script,
  ], {
    cwd: runtime, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: childEnv(target,snapshot),
  })
  const pending = new Map<number, Pending>()
  let serial = 0, closed = false
  let closedReason: Error | undefined
  let chunks: Buffer[] = [], bytes = 0
  function stop(reason: string | Error) {
    if (closed) return
    closed = true
    closedReason = reason instanceof Error ? reason : new Error(reason)
    chunks = []
    for (const request of pending.values()) {
      clearTimeout(request.timer)
      request.reject(closedReason)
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
        if (result.ok && Object.hasOwn(result, 'snapshots')) request.reject(new MoreSnapshots(result.snapshots))
        else if (result.ok) request.resolve(result.value)
        else request.reject(new Error(typeof result.error === 'string' ? result.error.slice(0, 500) : '读取失败。'))
      } catch { stop('阅读服务应答无效或授权已变更。') }
    }
  })
  function request(method: string, args: unknown[]) {
    check()
    if (closed) throw closedReason ?? new Error(stopped)
    const id = ++serial
    const line = JSON.stringify({ id, method, args }) + '\n'
    if (Buffer.byteLength(line) > maxInput) throw new Error('阅读请求过大。')
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => stop('阅读请求超时，请重试。'), timeout)
      pending.set(id, { resolve, reject, timer })
      child.stdin.write(line, error => { if (error) disconnected() })
    })
  }
  return { request, stop, requested:snapshot.requested, snapshotKey:snapshot.key, get closed() { return closed } }
}

class ExpandedSnapshot extends Error {}
class MoreSnapshots extends Error {
  constructor(readonly needed: unknown) { super('缺少本地只读副本。') }
}
type Images = {
  key: string
  requested: ReadonlySet<string>
  copies: Map<Slot,Snapshot>
  dispose(): void
}

// The private worker can only request known database indexes in granted
// slots. All file names and source paths come from host-controlled lists.
function addRequests(target: Target, wanted: Set<string>, needed: unknown) {
  const roots = slots(target)
  if (!Array.isArray(needed) || !needed.length || needed.length > readerDatabases.length * roots.size) throw new Error(invalidRequest)
  for (const token of needed) {
    const match = typeof token === 'string' && /^([a-z]+):(0|[1-9][0-9]?)$/.exec(token)
    if (!match || !roots.has(match[1] as Slot) || !readerDatabases[Number(match[2])]) throw new Error(invalidRequest)
    wanted.add(token)
  }
}

function combinedPlan(target: Target, requested: ReadonlySet<string>) {
  const plans = [...slots(target)].map(([slot,grant]) => {
    const indexes = readerDatabases.flatMap((_,i) => requested.has(slot + ':' + i) ? [i] : [])
    return { slot, grant, plan:walPlan(grant.path,slot === 'agent',indexes) }
  })
  return { plans, requested, key:JSON.stringify(plans.map(({ slot,plan }) => [slot,plan.key])) }
}

async function captureSources(target: Target, batch: ReturnType<typeof combinedPlan>, dir: () => string, active: () => void): Promise<Images> {
  const copies = new Map<Slot,Snapshot>()
  const dispose = () => {
    for (const image of copies.values()) image.dispose()
    copies.clear()
  }
  try {
    for (const { slot,grant,plan } of batch.plans) {
      if (plan.pairs.length) copies.set(slot,await captureWal(grant.path,plan,dir,active))
    }
    active()
    if (combinedPlan(target,batch.requested).key !== batch.key) throw new SnapshotChanged()
    return { key:batch.key, requested:batch.requested, copies, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}

export function createReaderService(options: Options) {
  const grants = sourceCatalog(options)
  const controller = new AbortController()
  const wanted = new Set<string>()
  let binary: Promise<string> | undefined
  let worker: ReturnType<typeof startWorker> | undefined
  let preparing: Promise<ReturnType<typeof startWorker>> | undefined
  let generation = 0, outstanding = 0
  let selected: string | undefined
  let binding: string | undefined
  function reset(reason: string) {
    generation++
    binding = undefined
    wanted.clear()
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
    const stale = worker && combinedPlan(target,worker.requested).key !== worker.snapshotKey
    if (worker && stale) {
      // A changed image might not be needed by the next query. Let the
      // worker ask for it again instead of cloning a large unused source.
      for (const token of worker.requested) wanted.delete(token)
    }
    const plan = combinedPlan(target,new Set(wanted))
    if (worker && !worker.closed && worker.snapshotKey === plan.key) return worker
    worker?.stop(stale ? new SnapshotChanged() : new ExpandedSnapshot())
    worker = undefined
    // Concurrent batches share the same verified image and the same process.
    const next = captureSources(target,plan,() => applicationDirectory(options),active).then(snapshot => {
      try {
        active()
        worker = startWorker(executable,options,target,active,snapshot)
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
    const result = grants.list(selected ?? loadChoice(options))
    if (selected === undefined && result.selectedId) selected = result.selectedId
    const target = result.selectedId ? grants.target(selected) : undefined
    if (binding && binding !== JSON.stringify(target)) reset(changed)
    // Only restore a preview after rechecking the actual directory identities.
    const previewScope = target && createHash('sha256')
      .update(JSON.stringify([options.directory, options.projectId, target])).digest('hex')
    return { ...result, previewScope }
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
    const target = grants.target(selected)
    if (!target) {
      reset(changed)
      return unavailableResult(method)
    }
    const signature = JSON.stringify(target)
    if (binding && binding !== signature) reset(changed)
    binding = signature
    const epoch = generation
    const active = () => {
      check()
      if (epoch !== generation) throw new Error(changed)
      if (signature !== JSON.stringify(grants.target(selected))) {
        reset(changed)
        throw new Error(changed)
      }
    }
    outstanding++
    try {
      binary ??= nodeBinary(options,controller.signal).catch(error => { binary = undefined; throw error })
      const executable = await binary
      // Only real source changes consume the three normal retries. Several
      // whitelisted WALs can be discovered successively in a single batch.
      const limit = slots(target).size * readerDatabases.length + 3
      for (let round = 0, changes = 0; round < limit && changes < 3; round++) {
        try {
          const connection = await connect(executable,target,active)
          const value = await connection.request(refresh ? 'readerStatus' : method,args)
          active()
          if (combinedPlan(target,connection.requested).key !== connection.snapshotKey) throw new SnapshotChanged()
          if (!refresh) return value
          const status = value as { ok?: boolean; reportsExist?: boolean; runsExist?: boolean; dbExists?: boolean }
          return status?.ok && (status.reportsExist || status.runsExist || status.dbExists || hasExtraSource(target.path,marker))
            ? { ok:true } : { ok:false, error:unavailable }
        } catch (error) {
          active()
          if (error instanceof MoreSnapshots) addRequests(target,wanted,error.needed)
          else if (error instanceof ExpandedSnapshot) continue
          else if (error instanceof SnapshotChanged) changes++
          else throw error
        }
      }
      throw new SnapshotChanged()
    } catch (error) {
      if (error instanceof Error && error.message === nodeRequired) return unavailableResult(method,nodeRequired)
      throw error
    } finally { outstanding-- }
  }
  return { call, dispose }
}
