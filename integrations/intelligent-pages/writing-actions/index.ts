export type { ArticleRef, IllustrationInput, IllustrationJob, WritingActionOptions } from './types'
export { takePublishingConfig, type PublishingConfig } from './config'

import path from 'node:path'
import { ActionError, controls, protectedName, record, SETTING } from './config'
import { digest } from './media'
import { transport } from './transport'
import type { ArticleRef, IllustrationJob, SourceArticle, WritingActionOptions } from './types'
import { CATEGORIES, prepareArticle, sendArticle, siteLabel } from './website'
import { prepareDraft, sendDraft } from './wechat'

const isHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const terminal = (job: IllustrationJob) => ['succeeded', 'failed', 'cancelled'].includes(job.phase)
const unavailable = '当前项目未接入配图服务。请先设置写作项目的可用模型和 md-infographic 技能。'
const protectedSource = '只能为可编辑的本地稿件执行此操作。请先另存到「我的草稿」。'
const changed = '文章版本已变化，请重新载入并保存后再试。'

function validateJob(job: IllustrationJob, previous?: IllustrationJob): IllustrationJob {
  if (!job || !['submitting', 'running', 'waiting_permission', 'waiting_answer', 'succeeded', 'failed', 'cancelled'].includes(job.phase) ||
      ![job.threadId, job.requestId, job.projectId].every(value => typeof value === 'string' && value.length > 0 && value.length <= 256) ||
      (previous && (previous.threadId !== job.threadId || previous.requestId !== job.requestId || previous.projectId !== job.projectId))) {
    throw new ActionError('无法核对配图任务，请在项目对话中确认任务状态。')
  }
  const { threadId, projectId, requestId, phase, summary } = job
  return { threadId, projectId, requestId, phase, ...(typeof summary === 'string' ? { summary: summary.slice(0, 12000) } : {}) }
}

export function createWritingActions(options: WritingActionOptions) {
  const published = options.publishing ?? { accounts: [] }
  const abort = new AbortController()
  const check = () => {
    if (abort.signal.aborted || protectedName(options.directory)) throw new ActionError('写作页面已关闭或操作不可用。')
    options.check()
  }
  const request = transport(check, abort.signal, options.send ?? fetch)
  const jobs = new Map<string, IllustrationJob>()
  const drafts = new Map<string, string>()
  const dates = new Map<string, Date>()
  let busy = false

  function model(silent = false) {
    if (!options.illustrate || !options.progress || !options.modelLabel) return ''
    try {
      const label = options.modelLabel().trim()
      return label.length <= 256 && !controls.test(label) ? label : ''
    } catch (error) {
      if (!silent && error instanceof ActionError) throw error
      return ''
    }
  }

  async function resolve(ref: ArticleRef) {
    check()
    const article = await options.resolveArticle(ref)
    check()
    if (article.readonly !== false || !path.isAbsolute(article.path) || protectedName(article.path) ||
        controls.test(article.path) || /[\r\n]/.test(article.path) || !/\.(?:md|markdown|mdx)$/i.test(article.path)) {
      throw new ActionError(protectedSource)
    }
    if (digest('article\0' + article.path) !== ref.id || digest(article.text) !== ref.revision) throw new ActionError(changed)
    if (!article.text.trim() || controls.test(article.text)) throw new ActionError('请检查文章正文是否为空或含有控制字符。')
    return article
  }

  async function approve(ref: ArticleRef, article: SourceArticle, title: string, detail: string) {
    check()
    const allow = await options.confirm(title, '文章 ' + article.path + '\n版本 ' + ref.revision.slice(0, 12) + '\n\n' + detail)
    check()
    if (!allow) throw new ActionError('已取消。')
    await resolve(ref)
  }

  async function progress(id: string) {
    const job = jobs.get(id)
    if (!job) return null
    if (terminal(job)) return { ...job }
    if (!options.progress) throw new ActionError(unavailable)
    const next = validateJob(await options.progress({ ...job }), job)
    check()
    if (jobs.get(id) === job) jobs.set(id, next)
    return { ...jobs.get(id)! }
  }

  async function action(method: string, args: unknown[]) {
    const raw = args[0]
    if (!record(raw) || !isHash(raw.id) || !isHash(raw.revision)) throw new ActionError('请先选择并保存文章。')
    const ref = { id: raw.id, revision: raw.revision }
    const article = await resolve(ref)
    if (method === 'draft' && args.length === 1) {
      const draft = prepareDraft(raw, published.accounts)
      const key = ref.id + ref.revision + draft.key
      const saved = drafts.get(key)
      if (saved) return saved
      await approve(ref, article, '允许上传到公众号草稿箱？', draft.detail)
      const mediaId = await sendDraft(draft, request)
      check()
      if (drafts.size >= 128) drafts.delete(drafts.keys().next().value!)
      drafts.set(key, mediaId)
      return mediaId
    }
    if (method === 'publish' && args.length === 2) {
      if (!published.website) throw new ActionError('请先在宿主显式配置官网仓库、分支和令牌。')
      // Retries of an undated article should still address the reviewed file, even after a minute rolls over.
      const key = ref.id + ref.revision
      const fallback = dates.get(key) ?? new Date()
      const candidate = await prepareArticle(ref, article, args[1], published.website, options.resolveImage, check, fallback)
      await approve(ref, article, '允许检查目标分支并提交这篇文章？', candidate.detail)
      if (dates.size >= 128) dates.delete(dates.keys().next().value!)
      dates.set(key, fallback)
      const result = await sendArticle(candidate, request, async overwrite => {
        if (overwrite) await approve(ref, article, '官网已有不同内容的同名文章，允许覆盖？', candidate.detail)
        else await resolve(ref)
      })
      check()
      return result
    }
    if (method === 'illustrate' && args.length === 2) {
      const instructions = args[1]
      if (typeof instructions !== 'string' || instructions.length > 1000 || controls.test(instructions)) throw new ActionError('配图要求最多 1,000 字。')
      if (!/\.md$/i.test(article.path) || article.text.length > 64000) throw new ActionError('请选择已保存且正文不超过 64,000 字的 .md 文章配图。')
      const existing = await progress(ref.id)
      if (existing && !terminal(existing)) return existing
      const destination = model()
      if (!destination || !options.illustrate) throw new ActionError(unavailable)
      await approve(ref, article, '允许发起文章配图任务？', [
        '写作项目对话 · ' + destination + ' · md-infographic',
        '将使用以下文章与要求生成配图，新增图片并修改这篇稿件。模型调用可能收费，工具操作沿用宿主审批。',
        '要求 ' + (instructions.trim() || '按技能默认设置配图'), '', article.text,
      ].join('\n'))
      if (model() !== destination) throw new ActionError('配图模型已变化，请重新确认。')
      const job = validateJob(await options.illustrate({
        ...ref, path: article.path, text: article.text, instructions: instructions.trim(),
      }, abort.signal))
      check()
      jobs.set(ref.id, job)
      return { ...job }
    }
    throw new ActionError('不支持的写作操作或参数。')
  }

  return {
    async call(method: string, args: unknown[]): Promise<unknown> {
      try {
        check()
        if (!Array.isArray(args)) throw new ActionError('写作请求参数错误。')
        if (method === 'capabilities' && args.length === 0) {
          return {
            accounts: published.accounts.map(({ id, name }) => ({ id, name })),
            categories: [...CATEGORIES], website: published.website ? siteLabel(published.website) : undefined,
            illustration: !!model(true),
            setup: published.error || '请在启动 AgentOS 前通过 ' + SETTING + ' 显式配置后重启。凭据仅在宿主使用。',
          }
        }
        if (method === 'progress' && args.length === 1 && isHash(args[0])) return await progress(args[0])
        if (!['draft', 'publish', 'illustrate'].includes(method)) throw new ActionError('不支持的写作请求。')
        if (busy) throw new ActionError('请等待当前写作操作完成。')
        busy = true
        try { return await action(method, args) } finally { busy = false }
      } catch (error) {
        if (error instanceof ActionError) throw error
        throw new ActionError('无法完成写作操作，请核对已保存版本、宿主配置及目标端记录。')
      }
    },
    dispose() {
      abort.abort()
      jobs.clear()
      drafts.clear()
      dates.clear()
    },
  }
}
