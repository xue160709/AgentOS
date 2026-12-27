import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  memoryOperations,
  type ClientName,
  type MemoryConnection,
  type MemoryMatches,
  type MemoryRoot,
  type MemorySnapshot,
} from '../src/memory-contract'

const clients: ClientName[] = ['codex', 'claude', 'agy', 'dsh']
const marker = 'agentos-memory'
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const executable = (name: string) => name + (process.platform === 'win32' ? '.exe' : '')
export type Install = { cli: string; desktop: string; skill: string; home: string; bank: string }

export function memoryPaths(root: string, packaged: boolean, home = os.homedir(), personalRoot = path.join(home,'.agentos')): Install {
  const dir = packaged ? path.join(root, 'memory') : path.join(root, 'native', 'memory')
  const bin = packaged ? dir : path.join(dir, 'target', 'debug')
  return {
    cli: path.join(bin, executable('agentos-memory')),
    desktop: path.join(bin, executable('agentos-memory-desktop')),
    skill: packaged ? path.join(dir, 'skill') : path.join(dir, 'target/userbank-core/skill'),
    home,
    bank: path.join(personalRoot,'memory'),
  }
}

// Only fixed package paths are executable. Never resolve commands from a project or PATH.
function invoke(
  paths: Install,
  file: string,
  args: string[],
  data: unknown,
  cwd: string,
  timeout: number,
  nonce?: string,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const env: NodeJS.Dict<string> = {
      HOME: paths.home,
      USERPROFILE: paths.home,
      AGENTOS_MEMORY_HOME: paths.bank,
      ...(nonce ? { AGENTOS_MEMORY_IPC: nonce } : {}),
    }
    for (const name of ['SystemRoot', 'TMPDIR', 'TEMP', 'TMP', 'LOCALAPPDATA', 'APPDATA'])
      if (process.env[name]) env[name] = process.env[name]
    const proc = spawn(file, args, {
      cwd,
      windowsHide: true,
      env: env as NodeJS.ProcessEnv,
      shell: false,
      stdio: 'pipe',
    })
    let done = false,
      size = 0
    const buffers: Buffer[] = []
    const fail = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      proc.kill()
      reject(Error('记忆程序不可用或响应超时，请检查安装后重试'))
    }
    const timer = setTimeout(fail, timeout)
    proc.once('error', fail)
    proc.stderr.resume()
    proc.stdin.on('error', fail)
    proc.stdout.on('data', (b: Buffer) => {
      size += b.length
      if (size > 48 * 1024 * 1024) fail()
      else buffers.push(b)
    })
    proc.once('close', (code) => {
      if (done) return
      if (code !== 0) return fail()
      clearTimeout(timer)
      try {
        const output: unknown = JSON.parse(Buffer.concat(buffers).toString('utf8'))
        done = true
        resolve(output)
      } catch {
        fail()
      }
    })
    proc.stdin.end(JSON.stringify(data))
  })
}

function quote(p: string) {
  if (!path.isAbsolute(p) || /[\r\n\0]/.test(p)) throw Error('程序路径无效')
  if (process.platform === 'win32') {
    if (/["%!\x60$]/.test(p)) throw Error('此程序路径无法安全安装 Hook')
    return '"' + p + '"'
  }
  return "'" + p.replaceAll("'", "'\\''") + "'"
}
export function memoryCommand(paths: Install) {
  const cli = quote(paths.cli)
  if (paths.bank === path.join(paths.home,'.agentos','memory')) return cli
  const bank = quote(paths.bank)
  return process.platform === 'win32'
    ? 'set "AGENTOS_MEMORY_HOME=' + bank.slice(1,-1) + '" && ' + cli
    : 'AGENTOS_MEMORY_HOME=' + bank + ' ' + cli
}
function destinations(paths: Install, name: ClientName) {
  const home = paths.home
  const custom = home === os.homedir()
  const claude = (custom && process.env.CLAUDE_CONFIG_DIR) || path.join(home, '.claude')
  const codex = (custom && process.env.CODEX_HOME) || path.join(home, '.codex')
  const agy = path.join(home, '.gemini', 'config')
  const cli = memoryCommand(paths)
  if (name === 'dsh') {
    // DSH discovers skills by directory. No Claude-style settings file or hooks.
    const dir = path.join((custom && process.env.DSH_HOME) || path.join(home, '.dsh'), 'skills', marker)
    return { dir, file: path.join(dir, 'SKILL.md'), command: cli + ' memory overview --scope personal', events: [] }
  }
  return {
    file:
      name === 'claude' ? path.join(claude, 'settings.json') : path.join(name === 'agy' ? agy : codex, 'hooks.json'),
    dir: path.join(name === 'claude' ? claude : name === 'agy' ? agy : path.join(home, '.agents'), 'skills', marker),
    command: cli + ' memory hook ' + name,
    events: ['SessionStart', name === 'agy' ? 'PreInvocation' : 'UserPromptSubmit', 'Stop'],
  }
}
async function guardParents(file: string, root: string) {
  const rel = path.relative(root, file)
  if (rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel)) throw Error('配置位置超出已选目录')
  let dir = root
  for (const part of path.dirname(rel).split(path.sep)) {
    dir = path.join(dir, part)
    try {
      if (!(await fs.lstat(dir)).isDirectory()) throw Error('配置目录包含链接或非常规文件，原件未修改')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') break
      throw e
    }
  }
}
async function read(file: string) {
  try {
    const m = await fs.lstat(file)
    if (!m.isFile() || m.size > 4 * 1024 * 1024) throw Error('配置为链接或非常规文件，已保留原件')
    return await fs.readFile(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}
async function replaceFile(file: string, before: string | undefined, after: string | undefined) {
  if (before === after) return
  const dir = path.dirname(file)
  await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  if ((await fs.lstat(dir)).isSymbolicLink() || (await read(file)) !== before) throw Error('检测到外部修改，已停止更新')
  if (after === undefined) {
    await fs.unlink(file)
    return
  }
  const temp = path.join(dir, '.agentos-' + randomUUID())
  try {
    await fs.writeFile(temp, after, { mode: 0o600, flag: 'wx' })
    if ((await read(file)) !== before) throw Error('配置已变化，请刷新')
    await fs.rename(temp, file)
  } finally {
    await fs.unlink(temp).catch(() => {})
  }
}
function parse(raw: string | undefined) {
  const doc: unknown = JSON.parse(raw ?? '{}')
  if (!object(doc)) throw Error('客户端配置无效，原件未修改')
  return doc
}
function hookConfig(
  doc: Record<string, unknown>,
  spec: ReturnType<typeof destinations>,
  client: ClientName,
  enable: boolean,
  previous?: string,
) {
  const item = { type: 'command', command: spec.command, timeout: 3 }
  const key = client === 'agy' ? marker : 'hooks'
  const hooks = doc[key] ?? {}
  if (!object(hooks)) throw Error('存在同名自定义配置')
  for (const event of spec.events) {
    const existing = hooks[event] ?? []
    if (!Array.isArray(existing)) throw Error('请先核对已有 Hook 配置')
    const wanted = client === 'agy' ? item : { hooks: [item] }
    const previousItem = { ...item, command: previous }
    const prior = client === 'agy' ? previousItem : { hooks: [previousItem] }
    const lines = existing.filter(
      (line) =>
        JSON.stringify(line) !== JSON.stringify(wanted) &&
        (!previous || JSON.stringify(line) !== JSON.stringify(prior)),
    )
    if (lines.some((line) => JSON.stringify(line).includes(' memory hook ' + client)))
      throw Error('已有不同版本的交接 Hook，已保留原配置')
    if (client === 'agy' && lines.length) throw Error('已有同名自定义 Hook')
    if (enable) lines.push(wanted)
    if (lines.length) hooks[event] = lines
    else delete hooks[event]
  }
  if (Object.keys(hooks).length) doc[key] = hooks
  else delete doc[key]
  return doc
}

// An installation receipt is limited to our command and our file digests. It
// never captures the surrounding settings (which can contain credentials).
const digest = (text: string) => createHash('sha256').update(text).digest('hex')
const skillFiles = ['SKILL.md', 'references/organize.md']
async function inspect(paths: Install, name: ClientName) {
  const spec = destinations(paths, name)
  if (!path.isAbsolute(spec.file) || !path.isAbsolute(spec.dir)) throw Error('客户端目录不是绝对路径')
  const receipt = path.join(paths.bank, 'clients', name + '.json')
  const settingsRoot = path.relative(paths.home, spec.file).startsWith('..')
    ? path.dirname(path.dirname(spec.file))
    : paths.home
  const skillRoot = path.relative(paths.home, spec.dir).startsWith('..') ? settingsRoot : paths.home
  await guardParents(receipt, path.dirname(paths.bank))
  await guardParents(spec.file, settingsRoot)
  const original = name === 'dsh' ? undefined : await read(spec.file)
  const raw = await read(receipt)
  const prior = parse(raw)
  const previous = typeof prior.command === 'string' && prior.target === digest(spec.file) ? prior.command : undefined
  const doc = parse(original)
  const files = await Promise.all(
    skillFiles.map(async (target) => {
      const file = path.join(spec.dir, target)
      await guardParents(file, skillRoot)
      const old = await read(file)
      const source = (await fs.readFile(path.join(paths.skill, target), 'utf8')).replaceAll('{{CLI}}', () =>
        memoryCommand(paths),
      )
      const owned =
        old !== undefined &&
        (old === source || (previous && object(prior.files) && prior.files[target] === digest(old)))
      return { target, file, old, source, owned }
    }),
  )
  const hooks = doc[name === 'agy' ? marker : 'hooks']
  const installed = name === 'dsh' ? !!previous && files.every(f => f.old !== undefined) :
    object(hooks) &&
    spec.events.every((e) => {
      const rows = hooks[e]
      return (
        Array.isArray(rows) &&
        rows.some(
          (row) =>
            object(row) &&
            (row.command === spec.command ||
              (Array.isArray(row.hooks) && row.hooks.some((h) => object(h) && h.command === spec.command))),
        )
      )
    })
  const disabled = doc.disableAllHooks === true || (object(hooks) && hooks.enabled === false)
  const manual =
    !previous &&
    (files.some((file) => file.old !== undefined) ||
      (object(hooks) && spec.events.some((e) => JSON.stringify(hooks[e] ?? []).includes(JSON.stringify(spec.command)))))
  return { spec, files, original, raw, doc, previous, receipt, installed, disabled, manual }
}

export async function connection(paths: Install, name: ClientName): Promise<MemoryConnection> {
  const base = { name, command: destinations(paths, name).command, configured: false, skill: false }
  try {
    const { spec, files, doc, previous, installed, disabled, manual } = await inspect(paths, name)
    if (manual) return { ...base, conflict: true }
    hookConfig(doc, spec, name, true, previous)
    const skill = files.every((f) => f.old === f.source)
    const repair = !!previous && (previous !== spec.command || !installed || !skill)
    return {
      ...base,
      configured: installed,
      skill,
      disabled,
      repair,
      conflict: files.some((f) => f.old !== undefined && !f.owned),
    }
  } catch {
    return { ...base, conflict: true }
  }
}

export async function connect(paths: Install, name: ClientName, enable: boolean) {
  if (!clients.includes(name) || typeof enable !== 'boolean') throw Error('接入参数无效')
  if (enable) await fs.access(paths.cli, fs.constants.X_OK)
  const { spec, files, doc, original, previous, receipt, raw, manual } = await inspect(paths, name)
  // Identical hook snippets may have been installed manually. Without a
  // receipt for this configuration, disconnection must leave them untouched.
  if (!enable && !previous) return connection(paths, name)
  if (manual) throw Error('检测到手动配置，已保留原件')
  const next = hookConfig(doc, spec, name, enable, previous)
  const changes: [string, string | undefined, string | undefined][] = []
  for (const { file, old, source, owned } of files) {
    if (old !== undefined && !owned) {
      if (enable) throw Error('检测到已修改的 Skill，不覆盖自定义内容')
      continue
    }
    changes.push([file, old, enable ? source : undefined])
  }
  const receiptData = {
    command: spec.command,
    target: digest(spec.file),
    files: Object.fromEntries(files.map((f) => [f.target, digest(f.source)])),
  }
  // Remove a file only if it was originally absent and is now empty.
  const created = raw === undefined ? original === undefined : parse(raw).created === true
  const nextSettings =
    !enable && created && !Object.keys(next).length ? undefined : JSON.stringify(next, null, 2) + '\n'
  changes.push([receipt, raw, enable ? JSON.stringify({ ...receiptData, created }) : undefined])
  if (name !== 'dsh') changes.push([spec.file, original, nextSettings])
  const written: typeof changes = []
  try {
    for (const change of changes) {
      await replaceFile(...change)
      written.push(change)
    }
  } catch (error) {
    for (const [file, old, next] of written.reverse()) await replaceFile(file, next, old).catch(() => {})
    throw error
  }
  return connection(paths, name)
}

export type MemoryTurn = {
  cwd: string
  thread: string
  request: string
  backend: string
  prompt?: string
  result?: string
  projectId: string
}
export class MemoryService {
  private pending = Promise.resolve()
  constructor(
    private paths: Install,
    private projects: () => MemoryRoot[],
    private reveal: (file: string) => void,
  ) {}
  // Initialize before reading grants or opt-outs, even if the first action is a chat.
  private ready?: Promise<void>
  private prepare() {
    return this.ready ??= (async () => {
      const p = this.paths
      await guardParents(path.join(p.bank, 'agentos.json'), path.dirname(p.bank))
      if (p.bank===path.join(p.home,'.agentos','memory') &&
          await read(path.join(path.dirname(p.bank), '.memory-initialized')) === undefined &&
          await read(path.join(p.home, '.userbank', 'agentos.json')) !== undefined) {
        await invoke(p, p.cli, ['memory', 'init'], {}, p.home, 15000)
      }
    })().catch(error => {
      this.ready = undefined
      throw error
    })
  }
  private modeFile(thread: string) {
    if (!thread.trim() || thread.length > 500) throw Error('对话编号无效')
    return path.join(this.paths.bank, 'no-memory', createHash('sha256').update(thread).digest('hex'))
  }
  async isolated(thread: string): Promise<boolean> {
    // A missing marker is the normal fast path. Read errors fail closed for memory.
    try {
      await this.prepare()
      return (await read(this.modeFile(thread))) !== undefined
    } catch {
      return true
    }
  }
  // Project grants outlive the app and are also consumed by standalone
  // processes. Revoke before dropping any previously trusted directory.
  async detachProject(id: string) {
    await this.prepare()
    const raw = await read(path.join(this.paths.bank, 'agentos.json'))
    if (!raw) return
    const grants = parse(raw).projects
    if (!Array.isArray(grants) || !grants.some((row) => object(row) && row.id === id)) return
    await this.action('memory_access', { id, enabled: false })
  }
  async assistantRecall(query:string, ids:string[]) {
    if (process.env.AGENTOS_MEMORY_DISABLED || !query.trim()) return []
    await this.prepare()
    const raw = await read(path.join(this.paths.bank, 'agentos.json'))
    if (!raw) return []
    const grants = parse(raw)
    const selected = ids.filter(id=>Array.isArray(grants.projects) && grants.projects.some(p=>object(p) && p.id===id))
    const search = async (source:'personal'|'project',projectIds:string[]) => {
      const keywords = query.replace(/^(?:请|帮我|查看|搜索|我的|记忆|查询|[：:\s])+/,'').trim() || query
      const result = await this.action('memory_search',{source,projectIds,query:keywords.slice(0,512),sharedOnly:true}) as MemoryMatches & {sharedOnly?:boolean}
      if (!result.sharedOnly) return []
      return result.items.slice(0,6).map(({title,snippet,scopeId})=>({title,snippet:snippet.slice(0,360),scopeId}))
    }
    return (await Promise.all([
      grants.personal===true ? search('personal',[]) : [],
      selected.length ? search('project',selected) : [],
    ])).flat()
  }

  async turn(t: MemoryTurn): Promise<string> {
    const p = this.paths
    if (process.env.AGENTOS_MEMORY_DISABLED || (await this.isolated(t.thread))) return ''
    // Empty workspaces and users who never enabled memory pay no subprocess cost.
    try {
      const grant = parse(await read(path.join(p.bank, 'agentos.json')))
      const projectEnabled =
        Array.isArray(grant.projects) && grant.projects.some((item) => object(item) && item.id === t.projectId)
      // Cheap prefilter only. Rust matches the whole question and verifies every shared revision.
      const profile = !!t.prompt && t.prompt.length <= 120 &&
        /我是谁|我叫什么|我的(?:身份|个人信息|个人画像|用户画像|画像|职业|写作风格|偏好|目标|需求|关注方向|读者|受众|记忆)|你对我|你记得我|你知道我的|who am i|what do you know about me|my (?:profile|preferences|goals|writing style)/i.test(t.prompt)
      const wantsGuide =
        t.prompt &&
        /记住|记下来|纠正.{0,6}记忆|忘记|忘掉|遗忘|(?:整理|查询|查看|修改|更新|列出|查看|搜索|有哪些).{0,8}记忆|记忆.{0,8}(?:内容|有哪些|整理)|\b(?:remember|forget|recall|(?:list|organize|search|update) (?:my )?memories)\b/i.test(
          t.prompt,
        ) &&
        !/(?:不|别|无|跳过|禁用|关闭).{0,6}(?:记住|记忆|记录)|独立(?:审查|评审|验收)|隐私模式|不留痕|\b(?:without|don.t|do not|no) (?:use )?(?:remember|memory)\b|independent (?:review|audit|verification)/i.test(
          t.prompt,
        )
      if (!projectEnabled && !profile && !wantsGuide) return ''
      // Rust checks the canonical working directory and project id together. Display paths
      // can differ from their physical forms (for example /var and /private/var on macOS).
      const active = this.projects().find((item) => item.id === t.projectId)
      if (!active || ![active.root, ...active.additional].includes(t.cwd)) return ''
      const data = projectEnabled || profile
        ? await invoke(
            p,
            p.cli,
            ['memory', 'hook', 'agentos'],
            {
              hook_event_name: t.prompt !== undefined ? 'UserPromptSubmit' : 'Stop',
              session_id: t.thread,
              turn_id: t.request,
              prompt: t.prompt,
              last_assistant_message: t.result,
              cwd: t.cwd,
              backend: t.backend,
              project_id: t.projectId,
            },
            t.cwd,
            1500,
          )
        : null
      const context = object(data) && object(data.hookSpecificOutput) && data.hookSpecificOutput.additionalContext
      if (typeof context === 'string' && context.startsWith('AgentOS 已通过记忆 CLI')) return context
      const sections = typeof context === 'string' ? [context] : []
      if (wantsGuide) {
        sections.push(grant.personal === true ? '个人记忆允许直接写入，遗忘须本人确认。' : '个人记忆未授权直接写入，只可提出建议。')
        const guide = await read(path.join(p.skill, 'SKILL.md'))
        if (guide)
          sections.push(guide.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').replaceAll('{{CLI}}', () => memoryCommand(p)))
        if (/整理.{0,8}记忆|记忆.{0,8}整理|organize (?:my )?memories/i.test(t.prompt ?? '')) {
          const details = await read(path.join(p.skill, 'references', 'organize.md'))
          if (details) sections.push(details)
        }
      }
      return sections.join('\n\n')
    } catch {
      return ''
    }
  }
  async action(op: string, raw: unknown) {
    if (!memoryOperations.some((k) => k === op) || !object(raw) || JSON.stringify(raw).length > 1024 * 1024)
      throw Error('记忆请求无效')
    await this.prepare()
    const paths = this.paths
    if (op === 'memory_isolate_thread') {
      if (typeof raw.thread !== 'string') throw Error('请选择对话')
      const file = this.modeFile(raw.thread)
      await guardParents(file, path.dirname(paths.bank))
      await replaceFile(file, await read(file), 'off\n')
      return true
    }
    if (op === 'memory_connect') {
      const request = this.pending.then(() => connect(paths, raw.name as ClientName, raw.enabled as boolean))
      this.pending = request.then(
        () => {},
        () => {},
      )
      return request
    }
    const projects = this.projects()
    let input = raw
    if (op === 'memory_search') {
      // 只接受来源和项目 ID，目录由当前工作区重建。个人搜索必须显式选择，不从空项目列表回退。
      const { source, query, projectIds, recentDays, includeArchived } = raw
      if ((source !== 'personal' && source !== 'project') ||
          typeof query !== 'string' || !query.trim() || query.length > 2048 ||
          !Array.isArray(projectIds) || projectIds.some(id => typeof id !== 'string' || !id) ||
          (source === 'personal' && projectIds.length) ||
          (recentDays !== undefined && recentDays !== 7 && recentDays !== 30) ||
          (includeArchived !== undefined && typeof includeArchived !== 'boolean')) throw Error('记忆搜索范围无效')
      const selected = projects.filter(p => projectIds.includes(p.id))
      if (source === 'project' && (!selected.length || !(await read(path.join(paths.bank, 'agentos.json'))))) {
        return { items: [], partial: false, connected: false } satisfies MemoryMatches
      }
      input = { source, query: query.trim(), projects: selected, sharedOnly:raw.sharedOnly===true, includeArchived: !!includeArchived,
        since: recentDays ? Date.now() - recentDays * 86_400_000 : 0 }
    }
    if (op === 'memory_access') {
      if (typeof raw.id !== 'string' || typeof raw.enabled !== 'boolean') throw Error('授权请求无效')
      const project = projects.find((item) => item.id === raw.id)
      if (raw.enabled && raw.id && !project) throw Error('此项目不在当前工作区')
      input = { ...(project ?? {}), id: raw.id, enabled: raw.enabled }
    }
    const nonce = randomUUID()
    const result = await invoke(
      paths,
      paths.desktop,
      [],
      { nonce, action: op, input },
      paths.home,
      op === 'memory_source' ? 9000 : 15000,
      nonce,
    )
    if (!object(result) || result.ok !== true)
      throw Error(object(result) && typeof result.error === 'string' ? result.error : '操作未完成')
    if (op === 'memory_reveal') {
      if (typeof result.data !== 'string' || !path.isAbsolute(result.data)) throw Error('路径不可用')
      this.reveal(result.data)
      return true
    }
    if (op === 'memory_snapshot') {
      const snapshot = result.data as MemorySnapshot
      snapshot.projects = projects
      snapshot.connections = await Promise.all(clients.map((name) => connection(paths, name)))
      return snapshot
    }
    return result.data
  }
}

/** Only AgentOS's own renderer can call desktop management operations. */
export function dispatchMemory(
  service: MemoryService | undefined,
  main: import('electron').BrowserWindow | null | undefined,
  entry: string,
  event: import('electron').IpcMainInvokeEvent,
  action: unknown,
  input: unknown,
) {
  const frame = event.senderFrame
  if (
    !main ||
    main.isDestroyed() ||
    event.sender !== main.webContents ||
    !frame ||
    frame !== main.webContents.mainFrame ||
    typeof action !== 'string' ||
    !service
  )
    throw Error('仅允许主窗口管理记忆')
  const url = new URL(frame.url)
  const expected = new URL(entry)
  if (url.protocol !== expected.protocol || url.host !== expected.host || url.pathname !== expected.pathname)
    throw Error('记忆请求来源无效')
  return service.action(action, input)
}
