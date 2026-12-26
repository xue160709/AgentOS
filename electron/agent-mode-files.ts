/**
 * Agent Mode 脚手架：检测缺失文件、生成 CLAUDE/AGENT 与上下文模板。
 * Agent Mode scaffolding: detect gaps, generate CLAUDE/AGENT and supporting templates.
 */

import { createHash, randomUUID } from 'node:crypto'
import { constants, type BigIntStats } from 'node:fs'
import fs from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import os from 'node:os'
import path from 'node:path'
import type {
  AgentModeFileChange,
  AgentModeFilesResult,
  AgentModeStatusResult,
  AppUiLocale,
} from '../src/desktop-types'
import type { AgentModeSettingsStore } from './agent-mode-settings-store'
import { electronAgentCatalog } from './ui-locale'

const REQUIRED_CONTEXT_FILES = ['SOUL.md', 'MEMORY.md'] as const
const CLAUDE_INSTRUCTION_FILE = 'CLAUDE.md'
const INSTRUCTION_FILE = 'AGENTS.md'
const CLAUDE_CONTEXT_MARKER_START = '<!-- AgentOS Claude Context: start -->'
const CLAUDE_CONTEXT_MARKER_END = '<!-- AgentOS Claude Context: end -->'
const AGENT_MODE_MARKER_START = '<!-- AgentOS Agent Mode: start -->'
const AGENT_MODE_MARKER_END = '<!-- AgentOS Agent Mode: end -->'
const TODO_MODE_MARKER_START = '<!-- AgentOS TODO Mode: start -->'
const TODO_MODE_MARKER_END = '<!-- AgentOS TODO Mode: end -->'

/** 扫描 Agent Mode 所需文件是否齐全 / Report Agent Mode readiness for a workspace root */
export async function getAgentModeStatus(
  rootPath: string,
  settingsStore: AgentModeSettingsStore,
  locale: AppUiLocale,
): Promise<AgentModeStatusResult> {
  const msgs = electronAgentCatalog(locale).messages
  const root = resolveWorkspacePath(rootPath)
  try {
    const stat = await fs.stat(root)
    if (!stat.isDirectory()) {
      return { ok: false, rootPath: root, message: msgs.notDirectory }
    }

    const settings = settingsStore.readModeState(root)
    const instructionFile = INSTRUCTION_FILE
    const missingFiles: string[] = []
    if (!(await exists(path.join(root, CLAUDE_INSTRUCTION_FILE)))) missingFiles.push(CLAUDE_INSTRUCTION_FILE)
    if (!(await exists(path.join(root, instructionFile)))) missingFiles.push(instructionFile)
    for (const fileName of REQUIRED_CONTEXT_FILES) {
      if (!(await exists(path.join(root, fileName))) && !(fileName === 'MEMORY.md' && await exists(path.join(root, 'memory.md')))) missingFiles.push(fileName)
    }
    if (!(await exists(path.join(root, 'memory')))) missingFiles.push('memory/')

    return {
      ok: true,
      rootPath: root,
      enabled: settings.enabled,
      todoEnabled: settings.todoEnabled,
      instructionFile,
      missingFiles,
    }
  } catch (error) {
    return {
      ok: false,
      rootPath: root,
      message: error instanceof Error ? error.message : msgs.readStatusFailed,
    }
  }
}

function wrappedAgentModeBlock(locale: AppUiLocale): string {
  const { agentMode, memoryRules } = electronAgentCatalog(locale).blocks
  const body = [...agentMode, '', ...memoryRules].join('\n')
  return `${AGENT_MODE_MARKER_START}\n${body}\n${AGENT_MODE_MARKER_END}`
}

function wrappedClaudeContextBlock(locale: AppUiLocale): string {
  const body = electronAgentCatalog(locale).blocks.claudeContext.join('\n')
  return `${CLAUDE_CONTEXT_MARKER_START}\n${body}\n${CLAUDE_CONTEXT_MARKER_END}`
}

function wrappedTodoModeBlock(locale: AppUiLocale): string {
  const body = electronAgentCatalog(locale).blocks.todoMode.join('\n')
  return `${TODO_MODE_MARKER_START}\n${body}\n${TODO_MODE_MARKER_END}`
}

function defaultClaudeTemplate(locale: AppUiLocale): string {
  const title = locale === 'en' ? '# CLAUDE.md - AgentOS Bridge' : '# CLAUDE.md - AgentOS 桥接指令'
  return `${title}\n\n${wrappedClaudeContextBlock(locale)}\n`
}

function defaultAgentsTemplate(fileName: string, locale: AppUiLocale): string {
  const d = electronAgentCatalog(locale).defaults
  return `# ${fileName} - ${d.workspaceTitleSuffix}

${d.agentsLead}

${wrappedAgentModeBlock(locale)}
`
}

function contextFileTemplate(fileName: (typeof REQUIRED_CONTEXT_FILES)[number], locale: AppUiLocale): string {
  const b = electronAgentCatalog(locale).blocks
  if (fileName === 'SOUL.md') return b.soul.join('\n')
  return b.memory.join('\n')
}

function dailyMemoryTemplate(locale: AppUiLocale, date: string): string {
  const d = electronAgentCatalog(locale).defaults
  return `# ${date}

${d.dailySessionHeading}

${d.dailyInitializedBullet}
`
}

function todoFileTemplate(locale: AppUiLocale): string {
  return electronAgentCatalog(locale).blocks.todoFile.join('\n')
}

function formatLocalDate(date: Date): string {
  const year = date.getFullYear()
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')
  return `${year}-${month}-${day}`
}

function resolveWorkspacePath(rawPath: string): string {
  const trimmed = rawPath.trim()
  if (trimmed.startsWith('~/')) return path.resolve(path.join(os.homedir(), trimmed.slice(2)))
  return path.resolve(trimmed)
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.stat(filePath)
    return true
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') return false
    throw error
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === 'object' && error !== null && 'code' in error
}

type ErrorCode = Extract<AgentModeFilesResult, { ok: false }>['code']
class PlanError extends Error {
  constructor(readonly code: ErrorCode, readonly relativePath?: string) { super(code) }
}

// 不备份项目原文。仅凭本次生成后的文件身份、版本、摘要和追加前的字节数撤回。
type Owned = {
  relativePath: string
  operation: 'create' | 'append'
  stamp: string
  digest?: string
  originalBytes?: number
}
export type AgentModeReceipt = { rootKey: string; entries: Owned[] }
type ModeState = ReturnType<AgentModeSettingsStore['readModeState']>
type Step = { row: AgentModeFileChange; stamp: string; originalBytes?: number; digest?: string }
type Plan = {
  projectId: string; root: string; rootKey: string; intent: 'enable' | 'undo'
  locale: AppUiLocale; day: string; state: ModeState; steps: Step[]
}
type Entry = { stamp: string; content?: Buffer }

const directoryNames = new Set(['memory', 'memory/daily'])
const fileNames = new Set(['AGENTS.md', 'CLAUDE.md', 'SOUL.md', 'MEMORY.md', 'memory.md', 'TODO.md'])
const dailyName = /^memory\/daily\/\d{4}-\d{2}-\d{2}\.md$/
const maxInstructionBytes = 8 * 1024 * 1024
const noFollow = constants.O_NOFOLLOW ?? 0
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex')

function version(stat: BigIntStats) {
  const id = [stat.dev, stat.ino, stat.birthtimeNs].join(':')
  return stat.isDirectory() ? id : [id, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
}

async function rootIdentity(root: string) {
  const stat = await fs.lstat(root, { bigint: true })
  if (!stat.isDirectory()) throw new PlanError('project')
  return JSON.stringify([await fs.realpath(root), version(stat)])
}

// 每次操作都检查叶节点和上层目录。来自旧凭据的路径也只能指向模板白名单。
async function inspect(root: string, name: string, read = false): Promise<Entry> {
  const directory = directoryNames.has(name)
  if (!directory && !fileNames.has(name) && !dailyName.test(name)) throw new PlanError('unsafe')
  const target = path.join(root, name)
  try {
    for (const parent of directoryNames) {
      if (name.startsWith(parent + '/') && !(await fs.lstat(path.join(root, parent))).isDirectory()) {
        throw new PlanError('unsafe', parent)
      }
    }
    const stat = await fs.lstat(target, { bigint: true })
    if (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1n) throw new PlanError('unsafe', name)
    const stamp = version(stat)
    if (!read || directory) return { stamp }
    if (stat.size > maxInstructionBytes) throw new PlanError('unsafe', name)
    const file = await fs.open(target, constants.O_RDONLY | noFollow)
    try {
      if (version(await file.stat({ bigint: true })) !== stamp) throw new PlanError('stale', name)
      const content = await file.readFile()
      if (version(await file.stat({ bigint: true })) !== stamp) throw new PlanError('stale', name)
      return { stamp, content }
    } finally { await file.close() }
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') return { stamp: '' }
    if (error instanceof PlanError) throw error
    throw new PlanError('read', name)
  }
}

async function enableSteps(root: string, locale: AppUiLocale, todo: boolean, day: string) {
  const steps: Step[] = []
  const add = async (name: string, template?: string) => {
    const directory = directoryNames.has(name)
    const instruction = name === CLAUDE_INSTRUCTION_FILE || name === INSTRUCTION_FILE
    const { stamp, content } = await inspect(root, name, instruction)
    const row: AgentModeFileChange = { relativePath: name, directory, action: stamp ? 'keep' : 'create' }
    if (!stamp && template !== undefined) row.diff = template
    if (content) {
      const original = content.toString('utf8')
      if (original.includes('\0') || !content.equals(Buffer.from(original))) throw new PlanError('unsafe', name)
      const blocks: string[] = []
      if (name === CLAUDE_INSTRUCTION_FILE && !original.includes(CLAUDE_CONTEXT_MARKER_START)) blocks.push(wrappedClaudeContextBlock(locale))
      if (name === INSTRUCTION_FILE) {
        if (!original.includes(AGENT_MODE_MARKER_START)) blocks.push(wrappedAgentModeBlock(locale))
        if (todo && !original.includes(TODO_MODE_MARKER_START)) blocks.push(wrappedTodoModeBlock(locale))
      }
      if (blocks.length) {
        row.action = 'append'
        row.diff = (original.endsWith('\n') ? '\n' : '\n\n') + blocks.join('\n\n') + '\n'
      }
    }
    if (row.diff && (content?.length ?? 0) + Buffer.byteLength(row.diff) > maxInstructionBytes) throw new PlanError('unsafe', name)
    steps.push({ row, stamp, digest: content ? hash(content) : undefined })
  }
  await add(CLAUDE_INSTRUCTION_FILE, defaultClaudeTemplate(locale))
  await add(INSTRUCTION_FILE, defaultAgentsTemplate(INSTRUCTION_FILE, locale) + (todo ? '\n' + wrappedTodoModeBlock(locale) + '\n' : ''))
  await add('SOUL.md', contextFileTemplate('SOUL.md', locale))
  const index = !(await inspect(root, 'MEMORY.md')).stamp && (await inspect(root, 'memory.md')).stamp ? 'memory.md' : 'MEMORY.md'
  await add(index, contextFileTemplate('MEMORY.md', locale))
  await add('memory')
  await add('memory/daily')
  // 老版日记保留原位，不在新目录重复生成同一天。
  const legacy = `memory/${day}.md`
  const oldNote = await fs.lstat(path.join(root, legacy), { bigint: true }).catch(error => {
    if (isNodeError(error) && error.code === 'ENOENT') return undefined
    throw new PlanError('read', legacy)
  })
  if (oldNote) {
    steps.push({ stamp: version(oldNote), row: { relativePath: legacy, directory: false, action: 'keep' } })
  } else {
    await add(`memory/daily/${day}.md`, dailyMemoryTemplate(locale, day))
  }
  if (todo) await add('TODO.md', todoFileTemplate(locale))
  return steps
}

async function undoSteps(root: string, receipt?: AgentModeReceipt) {
  const steps: Step[] = []
  const removals = new Set<string>()
  // 先列出文件，再由内向外判断目录是否会变空。永远不递归删除。
  const owned = [...(receipt?.entries ?? [])].sort((a, b) => Number(directoryNames.has(a.relativePath)) - Number(directoryNames.has(b.relativePath)) || b.relativePath.length - a.relativePath.length)
  for (const saved of owned) {
    const name = saved.relativePath
    const row: AgentModeFileChange = { relativePath: name, directory: directoryNames.has(name), action: 'keep' }
    let current: Entry
    try {
      current = await inspect(root, name, !row.directory)
    } catch (error) {
      if (!(error instanceof PlanError && error.relativePath)) throw error
      steps.push({ stamp: '', row: { ...row, reason: 'unsafe' } })
      continue
    }
    const { stamp, content } = current
    if (!stamp) row.reason = 'missing'
    else if (stamp !== saved.stamp) row.reason = 'edited'
    // 缺失的截断位置绝不能把「追加」误认成「新建」。
    else if (saved.operation === 'append' ? (
      !content || saved.originalBytes === undefined || !Number.isSafeInteger(saved.originalBytes) ||
      saved.originalBytes < 0 || saved.originalBytes >= content.length ||
      (name !== INSTRUCTION_FILE && name !== CLAUDE_INSTRUCTION_FILE)
    ) : saved.operation !== 'create' || saved.originalBytes !== undefined) row.reason = 'unsafe'
    else if (row.directory) {
      const children = await fs.readdir(path.join(root, name))
      if (children.some(child => !removals.has(name + '/' + child))) row.reason = 'nonempty'
      else row.action = 'remove'
    } else if (!content || hash(content) !== saved.digest) row.reason = 'edited'
    else {
      row.action = saved.operation === 'append' ? 'restore' : 'remove'
      row.diff = content.subarray(saved.originalBytes ?? 0).toString('utf8')
    }
    if (row.action === 'remove') removals.add(name)
    steps.push({ row, stamp, originalBytes: saved.originalBytes, digest: saved.digest })
  }
  return steps
}

async function mutate(plan: Plan, step: Step): Promise<Owned | undefined> {
  const { root } = plan
  const { relativePath: name, action, directory, diff } = step.row
  const target = path.join(root, name)
  if (await rootIdentity(root) !== plan.rootKey) throw new PlanError('stale', name)
  const current = await inspect(root, name, !directory && action !== 'create')
  if (current.stamp !== step.stamp || (step.digest && (!current.content || hash(current.content) !== step.digest))) {
    throw new PlanError('stale', name)
  }
  if (action === 'remove') {
    if (directory) await fs.rmdir(target)
    else await fs.unlink(target)
    return
  }
  if (directory) {
    await fs.mkdir(target)
    return { relativePath: name, operation: 'create', stamp: (await inspect(root, name)).stamp }
  }
  // 排他创建，不截断已有文件。追加与撤回使用同一打开的文件描述符再次核对身份。
  const flags = action === 'create' ? constants.O_CREAT | constants.O_EXCL : action === 'append' ? constants.O_APPEND : 0
  const file = await fs.open(target, constants.O_WRONLY | noFollow | flags)
  try {
    const before = await file.stat({ bigint: true })
    if (action !== 'create' && (version(before) !== current.stamp || before.nlink !== 1n)) throw new PlanError('stale', name)
    if (action === 'restore') {
      await file.truncate(step.originalBytes!)
      return
    }
    const bytes = Buffer.from(diff!)
    await file.writeFile(bytes)
    const stamp = version(await file.stat({ bigint: true }))
    const expected = hash(current.content ? Buffer.concat([current.content, bytes]) : bytes)
    const after = await inspect(root, name, true)
    if (stamp !== after.stamp || !after.content || hash(after.content) !== expected) throw new PlanError('stale', name)
    return { relativePath: name, operation: action === 'append' ? 'append' : 'create', stamp, digest: expected, originalBytes: current.content?.length }
  } finally { await file.close() }
}

function rows(steps: Step[]) {
  return steps.map(step => ({ ...step.row }))
}

/** Only the main process resolves project roots, owns plans and records successful changes. */
export class AgentModeFileService {
  private preview?: { token: string; expires: number; plan: Plan }
  // 磁盘满导致设置保存失败时，仍允许当前进程内重试或撤回已完成的步骤。
  private unsaved = new Map<string, AgentModeReceipt>()

  constructor(
    private readonly store: Pick<AgentModeSettingsStore, 'readModeState' | 'saveModeState'>,
    private readonly projectRoot: (id: string) => string | undefined,
  ) {}

  private async plan(projectId: string, root: string, intent: Plan['intent'], locale: AppUiLocale, day: string): Promise<Plan> {
    const rootKey = await rootIdentity(root)
    const state = this.store.readModeState(root)
    state.receipt = this.unsaved.get(root) ?? state.receipt
    if (state.receipt?.rootKey !== rootKey || !Array.isArray(state.receipt.entries)) state.receipt = undefined
    const steps = intent === 'enable' ? await enableSteps(root, locale, state.todoEnabled, day) : await undoSteps(root, state.receipt)
    return { projectId, root, rootKey, intent, locale, day, state, steps }
  }

  async run(id: unknown, raw: unknown, locale: AppUiLocale): Promise<AgentModeFilesResult> {
    const command = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    const root = typeof id === 'string' && this.projectRoot(id)
    if (!root || !path.isAbsolute(root) || typeof id !== 'string') return { ok: false, code: 'project', files: [] }
    try {
      if (command.type === 'cancel') {
        if (this.preview?.plan.projectId === id && this.preview.token === command.token) this.preview = undefined
        return { ok: true, type: 'canceled' }
      }
      if (command.type === 'disable') {
        this.preview = undefined
        const state = this.store.readModeState(root)
        try { this.store.saveModeState(root, false) }
        catch { return { ok: false, code: 'settings', files: [] } }
        this.unsaved.delete(root)
        return { ok: true, type: 'applied', enabled: false, todoEnabled: state.todoEnabled, files: [] }
      }
      if (command.type === 'preview' && (command.intent === 'enable' || command.intent === 'undo')) {
        this.preview = undefined
        const plan = await this.plan(id, root, command.intent, locale, formatLocalDate(new Date()))
        const token = randomUUID()
        this.preview = { token, expires: Date.now() + 10 * 60_000, plan }
        return { ok: true, type: 'preview', token, rootPath: root, files: rows(plan.steps), pendingUndo: !plan.state.enabled && !!plan.state.receipt?.entries.length }
      }
      // 一次性凭据先消费、再等待 I/O。确认只接受原计划，不采信前端传入的路径、差异或备份。
      const pending = this.preview
      if (command.type !== 'confirm' || !pending || command.token !== pending.token || pending.plan.projectId !== id) {
        throw new PlanError('stale')
      }
      this.preview = undefined
      const { plan } = pending
      if (pending.expires < Date.now() || root !== plan.root ||
          !isDeepStrictEqual(plan, await this.plan(id, root, plan.intent, plan.locale, plan.day))) throw new PlanError('stale')
      return await this.apply(plan)
    } catch (error) {
      return { ok: false, code: error instanceof PlanError ? error.code : 'read', path: error instanceof PlanError ? error.relativePath : undefined, files: [] }
    }
  }

  private async apply(plan: Plan): Promise<AgentModeFilesResult> {
    const { steps, root, rootKey, state } = plan
    const files = rows(steps)
    const owned = new Map(state.receipt?.entries.map(entry => [entry.relativePath, entry]))
    let failure: ErrorCode | undefined
    for (const [i, step] of steps.entries()) {
      const row = files[i]
      if (row.action === 'keep') continue
      if (failure) { row.result = 'pending'; continue }
      try {
        const entry = await mutate(plan, step)
        if (entry) owned.set(row.relativePath, entry)
        else owned.delete(row.relativePath)
        row.result = 'done'
      } catch (error) {
        failure = error instanceof PlanError ? error.code : 'write'
        row.result = 'failed'
        // 短写或重读失败不能冒充成功，也不能在没有完整凭据时删除半成品。
        if (failure === 'write') {
          const after = await inspect(root, row.relativePath).catch(() => undefined)
          if (!after || after.stamp !== step.stamp) row.result = 'partial'
        }
      }
    }
    const enabled = failure ? state.enabled : plan.intent === 'enable'
    const receipt = { rootKey, entries: [...owned.values()] }
    try {
      this.store.saveModeState(root, enabled, enabled || failure ? receipt : undefined)
      this.unsaved.delete(root)
    } catch {
      this.unsaved.set(root, receipt)
      failure = 'settings'
    }
    return failure
      ? { ok: false, code: failure, files, pendingUndo: receipt.entries.length > 0 }
      : { ok: true, type: 'applied', enabled, todoEnabled: state.todoEnabled, files }
  }
}
