import { draftSkill } from '../bot-draft-skill'
import { createHash } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { botRef, isInternalHome, isBotId, type BotProfile, type BotRef } from '../../src/bot-profiles'
import type { ChatModelPick } from '../../src/claude-chat-types'
import type { ChatWorkspaceState, WorkspaceThread } from '../../src/components/types'
import { discussionTurns, publicName } from '../../src/discussion-context'
import { redact } from '../../src/discussion-redaction'
import {
  backendDisplayName, buildAllModelPickRows, modelPickFromRow,
  resolveEffectiveModelPick, sameModelPick, sameModelTarget, validateModelPick,
} from '../../src/model-pick'
import type { AppCapability } from '../../src/project-app/contract'
import type {
  AppDiscovery, AppPublicLine, AppRun, AppRunContext, AppRunInput, AppTarget, AppUpdate,
} from '../../src/project-app/extensions'
import type { BotProfileStore } from '../bot-profile-store'
import { groupBots } from '../collaboration/group-bots'
import type { ProjectChatBroker } from '../project-chat-broker'
import { expandAppSkill, projectSkills, type ProjectAppTaskOptions } from './tasks'
import { threadLabel } from './thread-picker'

export type AppChatOptions = Omit<ProjectAppTaskOptions, 'confirm'> & {
  projectId: string
  permissions: readonly AppCapability[]
  broker: () => ProjectChatBroker | null | undefined
  bots: Pick<BotProfileStore, 'list' | 'get'>
  workspace: () => ChatWorkspaceState | null | undefined
  openThread: (projectId: string, threadId: string) => Promise<void>
  allowedThreads?: () => readonly string[]
  chooseThread?: (choices: readonly AppTarget[]) => Promise<string | undefined>
}

type TextTurn = {
  pick: ChatModelPick
  prompt: string
  botInstructions?: string
  bot?: BotRef
  check: () => void
}
const MAX_RESULT = 24_000
const controls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/
class AppChatError extends Error {}

function publicResult(text: string): AppUpdate {
  const value = text.slice(0, MAX_RESULT)
  if (value.trim().startsWith('{') || value.trim().startsWith('[')) {
    try { return { text: value, result: JSON.parse(value) } } catch { /* Preserve plain text. */ }
  }
  return { text: value }
}

function modelName(pick: ChatModelPick) {
  return backendDisplayName(pick.backendId) + ' · ' + pick.anthropicModel
}

function cancelled() {
  return Object.assign(new Error('Cancelled'), { name: 'AbortError' })
}

function isDiscussion(t: WorkspaceThread) {
  return t.chatState.items.some(item => item.type === 'message' && item.group)
}

// Bind consent to the project thread that was actually previewed. This also catches a
// simultaneous native send or edit while a confirmation dialog is still open.
function fingerprint(t: WorkspaceThread) {
  return createHash('sha256').update(JSON.stringify([
    t.id, t.projectId, t.updatedAt, t.title, t.chatState.modelPick, t.chatState.sessionId,
    t.chatState.cwd, t.chatState.items.length, t.chatState.items.at(-1)?.id,
  ])).digest('hex')
}

/** Per-app main-process adapter. The registry owns idempotency and the lifetime of a run. */
export class AppChat {
  private readonly opening = new Map<string, Promise<{ threadId: string }>>()
  private readonly transfers = new Map<string, string>()
  private readonly selected = new Map<string, string>()
  private picking = false

  constructor(private readonly options: AppChatOptions) {}

  private tr(zh: string, en: string) {
    return this.options.locale === 'en' ? en : zh
  }

  private unavailable(): never {
    throw new AppChatError(this.tr('当前项目或对话不可用，请重新选择。', 'Project or chat unavailable. Choose again.'))
  }

  private async safe<T>(work: () => Promise<T>, ctx?: AppRunContext): Promise<T> {
    try {
      return await work()
    } catch (error) {
      if (ctx?.signal.aborted || (error instanceof Error && error.name === 'AbortError')) throw cancelled()
      if (error instanceof AppChatError) throw error
      // Never deliver CLI diagnostics, private Bot configuration or filesystem details to the page.
      throw new AppChatError(this.tr('任务未完成，请检查对话、助手和模型设置。', 'Task failed. Check the chat, Bot and model settings.'))
    }
  }

  private require(permission: AppCapability) {
    if (!this.options.permissions.includes(permission)) {
      throw new AppChatError(this.tr('此应用没有所需权限。', 'The app lacks the required permission.'))
    }
  }

  private project(ctx?: AppRunContext) {
    ctx?.check()
    this.require('agent')
    const state = this.options.workspace()
    const project = state?.projects.find(p => p.id === this.options.projectId)
    if (!state || !project || isInternalHome(project.id) || project.pathMissing || project.path !== this.options.root) this.unavailable()
    return state
  }

  private allowed(t: WorkspaceThread, allowGroup: boolean) {
    if (t.projectId !== this.options.projectId || t.archivedAt || t.purpose || t.creationSource.kind === 'website') return false
    if (isDiscussion(t)) return allowGroup && this.options.permissions.includes('group')
    return !t.bot
  }

  private thread(id: string, allowGroup = false) {
    const t = this.project().threads.find(t => t.id === id && this.allowed(t, allowGroup))
    if (!id || !t) this.unavailable()
    return t
  }

  private broker() {
    return this.options.broker() ?? this.unavailable()
  }

  private models() {
    const o = this.options
    const rows = buildAllModelPickRows(o.settings().providers, { primary:'', haiku:'', sonnet:'', opus:'' }, '', o.backends())
    return rows.map(row => {
      const pick = modelPickFromRow(row)
      const id = createHash('sha256').update(JSON.stringify(pick)).digest('hex').slice(0, 24)
      return { id, name: modelName(pick), pick }
    })
  }

  private pick(input: Pick<AppRunInput, 'modelId'>, thread?: WorkspaceThread, bot?: BotProfile) {
    const o = this.options
    const selected = input.modelId === undefined ? undefined : this.models().find(m => m.id === input.modelId)?.pick
    const fixed = bot?.modelPick ?? thread?.chatState.modelPick
    const result = resolveEffectiveModelPick(o.settings(), fixed ?? selected ?? o.defaultPick(), o.backends())
    if (!result || (input.modelId !== undefined && (!selected || !sameModelTarget(selected, result))) ||
        (thread?.chatState.modelPick && !sameModelPick(thread.chatState.modelPick, result))) {
      throw new AppChatError(this.tr('目标模型不可用或与原对话不符。', 'The selected model is unavailable or differs from this chat.'))
    }
    return result
  }

  private target(t: WorkspaceThread) {
    return { id:t.id, name:threadLabel(redact(t.title)) }
  }

  pickThread(ctx: AppRunContext): Promise<AppTarget | null> {
    return this.safe(async () => {
      const state = this.project(ctx)
      const choose = this.options.chooseThread
      if (!choose || this.picking) this.unavailable()
      const choices = state.threads.filter(t => this.allowed(t, false)).sort((a,b) => b.updatedAt - a.updatedAt)
      const snapshots = new Map(choices.map(t => [t.id, fingerprint(t)]))
      if (!choices.length) return null
      this.picking = true
      try {
        const id = await choose(choices.map(t => this.target(t)))
        this.project(ctx)
        if (id === undefined) return null
        const thread = this.thread(id)
        if (fingerprint(thread) !== snapshots.get(id)) this.unavailable()
        const chosen = this.target(thread)
        this.selected.set(chosen.id, chosen.name)
        return chosen
      } finally {
        this.picking = false
      }
    }, ctx)
  }

  capabilities(): Promise<AppDiscovery> {
    return this.safe(async () => {
      const o = this.options
      this.project()
      const skills = [draftSkill, ...(await projectSkills(o.root)).filter(s => s.command !== draftSkill.command)].map(({ command, description }) => ({ command, description:redact(description) }))
      const state = this.project()
      const known = new Set(o.allowedThreads?.() ?? [])
      const threads = state.threads.filter(t => this.allowed(t, true) &&
        (known.has(t.id) || (this.selected.has(t.id) && this.selected.get(t.id) === this.target(t).name)))
        .map(t => this.target(t))
      const models = this.models().map(({ id, name }) => ({ id, name }))
      const bots = o.bots.list().filter(bot => !bot.archived &&
        (bot.modelPick ? validateModelPick(o.settings(), bot.modelPick, o.backends()) : models.length)).map(botRef)
      const features = ['chat', 'model', 'skill', 'bot']
      const unavailable: AppDiscovery['unavailable'] = []
      if (o.chooseThread) features.push('pickThread')
      else unavailable.push({ name:'pickThread', reason:this.tr('当前宿主不支持选择对话。', 'Chat selection is unavailable.') })
      for (const name of ['history','group','tools'] as const) {
        if (o.permissions.includes(name)) features.push(name)
        else unavailable.push({ name, reason: this.tr('应用未声明此权限。', 'Permission not declared.') })
      }
      for (const [name, entries] of Object.entries({ models, bots, skills, threads })) {
        if (!entries.length) unavailable.push({ name, reason: this.tr('当前没有可用目标。', 'No available target.') })
      }
      return { bots, models, skills, threads, features, unavailable }
    })
  }

  // Only transcript messages, never thinking, tools, files, attachments, profiles or memory.
  private lines(t: WorkspaceThread, max = 48_000): AppPublicLine[] {
    const lines: AppPublicLine[] = []
    const { turns } = discussionTurns(t.chatState.items)
    const group = isDiscussion(t)
    for (let i = turns.length - 1; i >= 0 && max > 0 && lines.length < 100; i--) {
      const m = turns[i].message
      if (group && !m.group) continue
      const speaker = m.role === 'user' ? this.tr('用户', 'User') :
        m.group?.speaker ? publicName(m.group.speaker) : m.bot?.name ?? this.tr('助手', 'Assistant')
      const text = redact(m.content).slice(-max)
      lines.push({ speaker, text, ...(m.group && { kind:m.group.kind }) })
      max -= text.length
    }
    return lines.reverse()
  }

  private async ask(ctx: AppRunContext, title: string, detail: string) {
    this.project(ctx)
    const accepted = await ctx.confirm(title, detail)
    this.project(ctx)
    if (!accepted) throw new AppChatError(this.tr('已拒绝本次请求。', 'Request declined.'))
  }

  history(threadId: string, ctx: AppRunContext): Promise<AppPublicLine[]> {
    return this.safe(async () => {
      this.project(ctx)
      this.require('history')
      const t = this.thread(threadId, true)
      const lines = this.lines(t)
      await this.ask(ctx, this.tr('允许应用读取这次选定的历史记录？', 'Allow the app to read this history?'), [
        t.title, this.tr('仅向应用返回以下已完成的公开消息。', 'Only the completed public messages below will be returned.'),
        ...lines.map(line => line.speaker + ' · ' + line.text),
      ].join('\n\n'))
      this.require('history')
      this.thread(threadId, true)
      return lines // Preserve the approved snapshot, excluding later messages.
    }, ctx)
  }

  open(run: AppRun & { modelId?:string }, ctx: AppRunContext): Promise<{ threadId: string }> {
    const pending = this.opening.get(run.id)
    if (pending) return pending
    const opening = this.safe(async () => {
      this.project(ctx)
      let id = run.threadId ?? this.transfers.get(run.id)
      if (!id) {
        if (!['model','skill'].includes(run.kind) || run.status !== 'completed' || !run.text?.trim()) this.unavailable()
        const text = run.text.slice(0, MAX_RESULT)
        const pick = this.pick(run)
        await this.ask(ctx, this.tr('将本次结果带入新对话？', 'Start a chat with this result?'), [
          modelName(pick), this.tr('仅带入以下内容，不会再次调用模型。', 'Only this result will be copied. No model call will be made.'), text,
        ].join('\n\n'))
        const check = () => {
          this.project(ctx)
          if (!sameModelPick(pick, this.pick(run))) this.unavailable()
        }
        const seed = await this.broker().appendAppText({ projectId:this.options.projectId, text, modelPick:pick, check })
        id = seed.threadId
        this.transfers.set(run.id, id)
        if (this.transfers.size > 256) this.transfers.delete(this.transfers.keys().next().value!)
        ctx.update({ threadId:id })
      }
      this.project(ctx)
      const target = this.thread(id, true)
      if (run.kind === 'group' && !isDiscussion(target)) {
        throw new AppChatError(this.tr('群聊尚未就绪，请稍后重试。', 'The group is not ready yet. Please retry.'))
      }
      await this.options.openThread(this.options.projectId, id)
      return { threadId:id }
    }, ctx).finally(() => this.opening.delete(run.id))
    this.opening.set(run.id, opening)
    return opening
  }

  run(input: AppRunInput, ctx: AppRunContext): Promise<AppUpdate> {
    return this.safe(async () => {
      this.project(ctx)
      const { kind } = input
      const threaded = kind === 'chat' || kind === 'bot'
      if ((!threaded && !['model','skill'].includes(kind)) || typeof input.text !== 'string' ||
          !input.text.trim() || input.text.length > 8000 || controls.test(input.text) ||
          (input.threadId !== undefined && !threaded) || (input.botId !== undefined && kind !== 'bot') ||
          (input.skill !== undefined && kind !== 'skill') ||
          (input.tools !== undefined && typeof input.tools !== 'boolean') || (input.tools && kind !== 'chat')) {
        throw new AppChatError(this.tr('任务内容或目标无效。', 'Invalid task or target.'))
      }
      if (input.tools) this.require('tools')
      const text = input.text.trim()
      const o = this.options
      const thread = input.threadId === undefined ? undefined : this.thread(input.threadId)
      const original = thread && fingerprint(thread)
      const bot = kind === 'bot' && isBotId(input.botId) ? o.bots.get(input.botId) : undefined
      if (kind === 'bot' && (!bot || bot.archived || bot.id !== input.botId)) this.unavailable()
      const pick = this.pick(input, thread, bot)
      const speaker = bot && { ...pick, bot:botRef(bot) }
      const profile = speaker && groupBots(speaker, [], id => o.bots.get(id))
      const check = () => {
        this.project(ctx)
        profile?.check()
        if (input.tools) this.require('tools')
        if (!sameModelPick(pick, this.pick(input, thread, bot))) this.unavailable()
      }
      const guard = (target = thread && this.thread(thread.id)) => {
        check()
        if (thread && (!target || !this.allowed(target, false) || original !== fingerprint(target))) this.unavailable()
      }
      const promptParts: string[] = []
      if (kind === 'skill') {
        const command = input.skill?.replace(/^\//, '')
        const skill = command === draftSkill.command ? draftSkill : command && (await projectSkills(o.root)).find(s => s.command === command)
        if (!skill) throw new AppChatError(this.tr('项目技能不存在或不可用。', 'Project skill unavailable.'))
        promptParts.push('/' + command, expandAppSkill(skill.body, text, o.locale))
      }
      if (thread && !input.tools) {
        const context = this.lines(thread, 12_000)
        if (context.length) promptParts.push(this.tr('原对话的公开上下文', 'Public chat context'), JSON.stringify(context))
      }
      const prompt = [...promptParts, text].join('\n\n')
      guard()
      ctx.update({ status:'approving', progress:this.tr('等待确认', 'Awaiting approval') })
      await this.ask(ctx, this.tr('允许应用发起这次任务？', 'Allow this task?'), [
        [o.project, thread?.title ?? (threaded ? this.tr('新对话', 'New chat') : ''), bot?.name, modelName(pick)].filter(Boolean).join(' · '),
        this.tr('仅将本轮公开结果返回应用，可能产生费用。', 'Only the current public reply goes to the app. Charges may apply.'),
        input.tools ? this.tr('将使用原生项目聊天及其上下文，工具需要另外批准。', 'Use native project chat and context. Tools require separate approval.')
          : this.tr('本次任务禁用工具。', 'Tools are disabled.'),
        prompt,
      ].join('\n\n'))
      guard()
      if (input.tools) {
        await this.ask(ctx, this.tr('允许本轮使用项目工具？', 'Allow project tools for this turn?'), [
          [o.project, thread?.title, modelName(pick)].filter(Boolean).join(' · '),
          this.tr('将按原生聊天权限执行，可能读写项目文件、执行命令或访问网络。', 'Native chat permissions apply. Tools may read or edit files, run commands or use the network.'),
          text,
        ].join('\n\n'))
        guard()
      }
      const issue = await o.preflight(pick)
      guard()
      if (issue) throw new AppChatError(this.tr('模型暂不可用，请检查配置。', 'The model is unavailable. Check its settings.'))
      if (input.tools) return this.nativeTurn(ctx, thread, text, pick, guard)
      return this.textTurn(ctx, {
        pick, prompt, bot:speaker?.bot, botInstructions:speaker && profile?.instructions(speaker), check,
      }, threaded ? { threadId:thread?.id, text, check:guard } : undefined)
    }, ctx)
  }

  private async textTurn(
    ctx: AppRunContext, turn: TextTurn,
    chat?: { text:string; threadId?:string; check:() => void },
  ): Promise<AppUpdate> {
    const o = this.options
    const broker = chat && this.broker()
    const local = new AbortController()
    const stop = () => local.abort()
    ctx.signal.addEventListener('abort', stop, { once:true })
    let started: { threadId:string; requestId:string } | undefined
    let finishing = false
    let preview = ''
    try {
      turn.check()
      if (broker && chat) {
        started = await broker.appendAppText({ ...chat, projectId:o.projectId, modelPick:turn.pick, bot:turn.bot, controller:local })
      }
      turn.check()
      local.signal.throwIfAborted()
      ctx.update({ ...started, status:'running', progress:this.tr('正在生成', 'Generating') })
      const reply = await o.run({
        pick:turn.pick, project:o.project, locale:o.locale, prompt:turn.prompt, signal:local.signal,
        botInstructions:turn.botInstructions,
        preview: value => {
          if (local.signal.aborted || finishing) return
          const text = value.slice(0, MAX_RESULT)
          if (text === preview) return
          if (broker && started && text.startsWith(preview)) {
            broker.publish({ type:'assistant_delta', requestId:started.requestId,
              messageId:'assistant-' + started.requestId, text:text.slice(preview.length) })
          }
          preview = text
          ctx.update({ text })
        },
      })
      turn.check()
      local.signal.throwIfAborted()
      if (!reply.text.trim()) throw new AppChatError(this.tr('模型没有返回文本。', 'The model returned no text.'))
      const text = reply.text.slice(0, MAX_RESULT)
      if (broker && started) {
        finishing = true
        await broker.core.finishProjectText({ type:'result', requestId:started.requestId, result:text, sessionId:'' })
        local.signal.throwIfAborted()
      }
      return { ...started, ...publicResult(text) }
    } catch (error) {
      if (broker && started && !finishing) {
        finishing = true
        const { requestId } = started
        await broker.core.finishProjectText(local.signal.aborted ? { type:'cancelled', requestId } : {
          type:'error', requestId, code:'app-text', message:this.tr('本轮执行失败。', 'This turn failed.'),
        })
      }
      if (local.signal.aborted) throw cancelled()
      throw error
    } finally {
      finishing = true
      ctx.signal.removeEventListener('abort', stop)
    }
  }

  // Tool-enabled requests stay on the native broker, including native permission dialogs.
  // The page sees the request's public progress, never tool inputs, raw outputs or session IDs.
  private async nativeTurn(
    ctx: AppRunContext, thread: WorkspaceThread | undefined, text: string, pick: ChatModelPick,
    guard: (thread?: WorkspaceThread) => void,
  ): Promise<AppUpdate> {
    const broker = this.broker()
    const { projectId } = this.options
    if (!thread) {
      guard()
      const created = await broker.createThread({ projectId, source:'app-command', title:text.slice(0, 64) })
      if (!created.ok) this.unavailable()
      thread = this.thread(created.value.threadId)
      if (thread.chatState.items.length || thread.creationSource.kind !== 'app-command') this.unavailable()
    }
    const threadId = thread.id
    const approved = fingerprint(thread)
    const previousCount = thread.chatState.items.length
    const appGuard = (t: WorkspaceThread) => {
      guard(t)
      if (!this.allowed(t, false) || approved !== fingerprint(t)) this.unavailable()
    }
    appGuard(thread)
    const routeGeneration = broker.routeGenerationOf(projectId)
    const submitted = await broker.submitRun({ projectId, threadId, text, modelPick:pick }, { appGuard })
    if (!submitted.ok) throw new AppChatError(this.tr('对话忙碌或不可用。', 'The conversation is busy or unavailable.'))
    const { requestId } = submitted.value
    let terminal = false
    let previous = ''
    try {
      ctx.update({ status:'running', threadId, requestId })
      for (;;) {
        this.project(ctx)
        const run = broker.core.projectRun(projectId, threadId, requestId)
        if (!run) this.unavailable()
        const items = this.thread(threadId).chatState.items
        const reply = items.find((item, i) => i >= previousCount && item.type === 'message' && item.role === 'assistant' &&
          item.id === (run.messageId ?? 'assistant-' + requestId))
        const draft = reply?.type === 'message' ? reply.content.slice(0, MAX_RESULT) : ''
        if (run.phase === 'succeeded' || run.phase === 'failed' || run.phase === 'cancelled') {
          terminal = true
          if (run.phase === 'cancelled') throw cancelled()
          if (run.phase === 'failed') throw new AppChatError(this.tr('本轮执行失败。', 'This turn failed.'))
          return { threadId, requestId, ...publicResult(run.finalResult || draft) }
        }
        const count = items.filter((item, i) => i >= previousCount && item.type === 'tool' && item.requestId === requestId).length
        const waiting = run.phase === 'waiting_answer' || run.phase === 'waiting_permission'
        const progress = waiting
          ? this.tr('请在原对话确认或回答', 'Open the chat to approve or answer')
          : count ? this.tr('工具调用', 'Tool calls') + ' · ' + count : this.tr('正在生成', 'Generating')
        if (previous !== progress + '\n' + draft) {
          previous = progress + '\n' + draft
          ctx.update({ status:waiting ? 'waiting' : 'running', progress, ...(draft && { text:draft }) })
        }
        await wait(125, undefined, { signal:ctx.signal })
      }
    } finally {
      if (!terminal) await broker.cancelRun({ projectId, threadId, routeGeneration, requestId }).catch(() => undefined)
    }
  }
}
