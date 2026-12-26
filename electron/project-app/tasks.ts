import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, opendir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import type { ChatModelPick, ClaudeAgentSettings, CliAgentBackendSettings } from '../../src/claude-chat-types'
import type { AppUiLocale } from '../../src/desktop-types'
import { backendDisplayName, buildAllModelPickRows, resolveEffectiveModelPick, sameModelPick } from '../../src/model-pick'
import { normalizeCommandName, parseMarkdown, splitCommandArguments } from '../agent-context'
import type { TextReply, TextRequest } from '../collaboration/turn'

export interface ProjectAppTaskOptions {
  root: string
  project: string
  locale: AppUiLocale
  settings: () => ClaudeAgentSettings
  backends: () => CliAgentBackendSettings
  defaultPick: () => ChatModelPick | undefined
  preflight: (pick: ChatModelPick) => string | undefined | Promise<string | undefined>
  run: (request: TextRequest) => Promise<TextReply>
  confirm: (title: string, detail: string) => Promise<boolean>
}

type Task = { id: string; state: 'running' | 'completed' | 'failed' | 'cancelled'; text: string }
type Skill = { command: string; description: string; body: string }
const MAX_HISTORY = 32
const MAX_SKILL_BYTES = 48 * 1024
const MAX_REPLY = 24000
const control = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/
class TaskError extends Error {}

// The chat catalog additionally walks ancestors and global profiles. Application
// tasks can only see skills physically inside the bound primary directory.
async function readSkill(file: string, fallback: string): Promise<Skill | undefined> {
  if (await realpath(file) !== file) return
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.nlink !== 1 || info.size > MAX_SKILL_BYTES || await realpath(file) !== file) return
    const actual = await stat(file)
    if (actual.dev !== info.dev || actual.ino !== info.ino) return
    const buffer = Buffer.alloc(info.size + 1)
    const { bytesRead } = await handle.read(buffer)
    if (bytesRead !== info.size) return
    const { frontmatter, body } = parseMarkdown(buffer.toString('utf8', 0, bytesRead))
    const name = typeof frontmatter.name === 'string' ? frontmatter.name.trim() : fallback
    const command = normalizeCommandName(name)
    if (!command || command.length > 100 || !body.trim() || control.test(body)) return
    const description = frontmatter.description || frontmatter.when_to_use
    return { command, body: body.trim(), description: typeof description === 'string' ? description.slice(0, 240) : '' }
  } finally {
    await handle.close()
  }
}

export async function projectSkills(root: string): Promise<Skill[]> {
  const skills = new Map<string, Skill>()
  for (const dir of ['.claude', '.agents']) {
    const base = path.join(root, dir, 'skills')
    if (await realpath(base).catch(() => '') !== base) continue
    const entries = await opendir(base).catch(() => null)
    if (!entries) continue
    let scanned = 0
    for await (const entry of entries) {
      if (++scanned > 256) break
      const nested = entry.isDirectory()
      if (!nested && !(entry.isFile() && /\.md$/i.test(entry.name))) continue
      const file = path.join(base, entry.name, ...(nested ? ['SKILL.md'] : []))
      const skill = await readSkill(file, path.parse(entry.name).name).catch(() => undefined)
      if (skill && !skills.has(skill.command)) skills.set(skill.command, skill)
    }
  }
  return [...skills.values()].sort((a, b) => a.command.localeCompare(b.command))
}

export function expandAppSkill(body: string, text: string, locale: AppUiLocale) {
  // Substitute once. App-supplied values must never become new placeholders.
  const args = splitCommandArguments(text)
  let size = body.length
  return body.replace(/\$ARGUMENTS|\$([1-9]\d*)\b/g, (placeholder, index) => {
    const value = index ? args[Number(index) - 1] ?? placeholder : text
    size += value.length - placeholder.length
    if (size > MAX_SKILL_BYTES) throw new TaskError(locale === 'en' ? 'Expanded skill is too long.' : '技能参数展开后过长。')
    return value
  })
}

/** One object per project app session. Task IDs are never chat thread IDs. */
export class ProjectAppTasks {
  private readonly tasks = new Map<string, Task>()
  private active?: { task: Task; controller: AbortController }
  private disposed = false
  private asking = false
  private scan?: Promise<Skill[]>

  constructor(private readonly options: ProjectAppTaskOptions) {}

  private tr(zh: string, en: string) {
    return this.options.locale === 'en' ? en : zh
  }

  private checkOpen() {
    if (this.disposed) throw new TaskError(this.tr('页面已关闭，任务已失效。', 'The page is closed.'))
  }

  private skills() {
    return this.scan ??= projectSkills(this.options.root).finally(() => { this.scan = undefined })
  }

  private pick() {
    const { settings, defaultPick, backends } = this.options
    const pick = resolveEffectiveModelPick(settings(), defaultPick(), backends())
    if (!pick) throw new TaskError(this.tr('请先在宿主选择可用的项目模型。', 'Choose an available project model first.'))
    return pick
  }

  async call(method: string, args: unknown[]): Promise<unknown> {
    try {
      this.checkOpen()
      if (!Array.isArray(args)) throw new TaskError(this.tr('参数错误。', 'Invalid arguments.'))
      if (method === 'tasks.capabilities' && args.length === 0) {
        const skills = await this.skills()
        this.checkOpen()
        const rows = buildAllModelPickRows(this.options.settings().providers,
          { primary: '', haiku: '', sonnet: '', opus: '' }, '', this.options.backends())
        return {
          skills: skills.map(({ command, description }) => ({ command, description })),
          models: [...new Set(rows.map(row => row.anthropicModelId))],
        }
      }
      if (method === 'tasks.run' && (args.length === 1 || args.length === 2)) return await this.start(args[0], args[1])
      if ((method === 'tasks.get' || method === 'tasks.cancel') && args.length === 1 && typeof args[0] === 'string') {
        const task = this.tasks.get(args[0])
        if (!task) throw new TaskError(this.tr('当前页面没有此任务。', 'Task not found in this page.'))
        if (method === 'tasks.cancel' && this.active?.task === task) this.cancel()
        return { ...task }
      }
      throw new TaskError(this.tr('不支持的任务操作或参数。', 'Invalid task operation or arguments.'))
    } catch (error) {
      // Do not expose provider configuration, filesystem errors or stderr over the SDK.
      if (error instanceof TaskError) throw error
      throw new TaskError(this.tr('任务不可用，请检查项目和模型设置。', 'Task unavailable. Check the project and model settings.'))
    }
  }

  private async start(text: unknown, skill: unknown) {
    if (this.asking || this.active) throw new TaskError(this.tr('请先结束当前任务。', 'Finish the current task first.'))
    if (typeof text !== 'string' || !text.trim() || text.length > 8000 || control.test(text) ||
        (skill !== undefined && (typeof skill !== 'string' || !/^\/?[a-z0-9_-]{1,100}$/.test(skill)))) {
      throw new TaskError(this.tr('请输入 1 至 8000 字的任务与有效的技能名。', 'Enter 1–8000 characters and a valid skill name.'))
    }
    this.asking = true
    try {
      const pick = this.pick()
      const command = typeof skill === 'string' ? skill.replace(/^\//, '') : undefined
      const selected = command && (await this.skills()).find(item => item.command === command)
      this.checkOpen()
      if (command && !selected) throw new TaskError(this.tr('此项目未提供该技能。', 'This project does not provide that skill.'))
      // Confirm the exact snapshot passed to the CLI. Never re-read skill files after consent.
      const prompt = [
        ...(selected ? [this.tr('项目技能', 'Project skill') + ' /' + selected.command, expandAppSkill(selected.body, text.trim(), this.options.locale)] : []),
        this.tr('任务内容', 'Task'), text.trim(),
      ].join('\n\n')
      const detail = [
        backendDisplayName(pick.backendId) + ' · ' + pick.anthropicModel,
        this.tr('下列文字会发送给该模型，结果将返回应用。可能产生费用。此任务不能调用工具。',
          'The text below will be sent to this model and the reply returned to the app. Charges may apply. Tools are disabled.'),
        prompt,
      ].join('\n\n')
      const accepted = await this.options.confirm(this.tr('允许应用发起这次 AI 任务？', 'Allow this AI task?'), detail)
      this.checkOpen()
      if (!accepted) throw new TaskError(this.tr('已拒绝任务请求。', 'Task declined.'))
      const issue = await this.options.preflight(pick)
      this.checkOpen()
      if (issue || !sameModelPick(this.pick(), pick)) throw new TaskError(this.tr(
        '项目模型已变更或暂不可用，请检查设置后重试。', 'Project model changed or unavailable. Check settings and retry.'))
      if (this.tasks.size >= MAX_HISTORY) this.tasks.delete(this.tasks.keys().next().value!)
      const task: Task = { id: randomUUID(), state: 'running', text: '' }
      const controller = new AbortController()
      this.active = { task, controller }
      this.tasks.set(task.id, task)
      void this.execute(task, controller.signal, pick, prompt)
      return { ...task }
    } finally {
      this.asking = false
    }
  }

  private async execute(task: Task, signal: AbortSignal, pick: ChatModelPick, prompt: string) {
    try {
      const reply = await this.options.run({
        pick, project: this.options.project, prompt, signal, locale: this.options.locale,
        preview: text => { if (task.state === 'running') task.text = text.slice(0, MAX_REPLY) },
      })
      if (task.state !== 'running') return
      if (!reply.text.trim()) throw new Error('empty')
      task.text = reply.text.slice(0, MAX_REPLY)
      task.state = 'completed'
    } catch {
      if (task.state !== 'running') return
      task.state = 'failed'
      task.text = this.tr('任务失败，请检查模型设置后重试。', 'Task failed. Check model settings and retry.')
    } finally {
      if (this.active?.task === task) this.active = undefined
    }
  }

  private cancel() {
    const active = this.active
    if (!active) return
    this.active = undefined
    active.task.state = 'cancelled'
    active.task.text = ''
    active.controller.abort()
  }

  dispose() {
    this.disposed = true
    this.cancel()
    this.tasks.clear()
  }
}
