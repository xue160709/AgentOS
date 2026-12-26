import { decodeStructured } from '../../agentos/runtime/structured-wire.js'
import type { Pin, Resolution } from '../../agentos/ui/links/types'
import type { HostCall } from '../../bridge'
import { citationText, citationUrl } from '../../hci/citations'
import { internalRoute } from '../routes'
import { openMarkdown } from './blocks/markdown'

export type QueuedCitation = { id: string; recordId?: string; title: string; text: string; url: string; source?: string; sourceHash?: string }
type Detail = {
  id: string; title: string; lead?: string; md?: string; linkHash?: string
  blocks?: { title?: string; body?: string; quote?: string }[]
}
type Entry = { id: string; title: string; text: string; report: string }
const plain = (value: string) => value.trim().replace(/\s+/gu, ' ')
export function containsExcerpt(source: string, text: string) {
  if (!source || !text.trim()) return false
  const wanted = plain(text)
  if (plain(source).includes(wanted)) return true
  // A selection in the reader contains visible words, without the surrounding Markdown delimiters.
  if (source.length > 512 * 1024) return false
  const { doc } = openMarkdown(source)
  return plain(doc.textBetween(0, doc.content.size, ' ')).includes(wanted)
}

async function read<T>(session: HostCall, method: string, ...args: unknown[]) {
  const response = await session('readerQuery', { method, args })
  if (!response?.ok) throw Error('未能访问当前项目的阅读资料。')
  return decodeStructured(response.wire) as T
}

type Paper = {
  doi: string; en?: string; name: string; year?: number; venue?: string
  authors?: string[]; people?: { name: string }[]
}

// 先核对待引用中可见的题录，再用完整作者列表核对来源版本，避免同 DOI 的多条记录被误用。
async function verifyPaper(item: QueuedCitation, url: URL, id: string, session: HostCall): Promise<Pin> {
  const mismatch = () => Error('论文题录已变、DOI 不唯一或未找到原文，请回到论文页核对。')
  const doi = id.slice(6).toLowerCase()
  if (!citationUrl(doi) || url.pathname !== '/hci' || url.searchParams.get('tab') !== 'papers' ||
      url.searchParams.getAll('doi').length !== 1 || url.searchParams.get('doi')?.toLowerCase() !== doi ||
      item.source?.toLowerCase() !== doi) throw mismatch()
  const { data } = await read<{ data?: { total: number; d?: Paper } }>(
    session, 'columnHci.browse', { tab: 'papers', doi },
  )
  const d = data?.d
  if (data?.total !== 1 || !d || d.doi?.toLowerCase() !== doi) throw mismatch()
  const title = d.en || d.name
  const authors = d.authors?.length ? d.authors : (d.people ?? []).map(p => p.name)
  const venue = d.venue || ''
  const year = d.year || 0
  if (!title || plain(title) !== plain(item.title) ||
      plain(citationText({ doi, title, authors, venue, year })) !== plain(item.text)) throw mismatch()
  const [result] = await read<Resolution[]>(session, 'links.resolve', [
    { space: 'paper', id: doi, title, day: String(year), venue, authors },
  ])
  const pin = result?.pin
  if (result?.status !== 'ok' || !pin?.hash || pin.space !== 'paper' || pin.id !== doi ||
      pin.title !== title || pin.day !== String(year)) throw mismatch()
  return { ...pin, url: item.url }
}

// A queue id identifies an excerpt, never the original article. A reused record id or a
// resolved bookmark alone is insufficient proof of a quote in another project's library.
export async function verifyCitation(item: QueuedCitation, session: HostCall): Promise<Pin | undefined> {
  if (!internalRoute(item.url)) throw Error('资料链接无效，请回到阅读页重新选择。')
  const url = new URL(item.url, 'https://reader.invalid')
  const id = item.recordId || decodeURIComponent(url.pathname.match(/^\/read\/([^/]+)$/)?.[1] || '')
  const mismatch = () => Error('当前资料库中未找到匹配的原文和摘录。')
  if (!id || !item.text.trim()) throw mismatch()

  if (id.startsWith('paper:')) return verifyPaper(item, url, id, session)

  if (id.startsWith('local:')) {
    const issue = id.slice(6)
    if (!issue || url.pathname !== '/library/report' || url.searchParams.get('view') !== 'local' ||
        url.searchParams.get('issue') !== issue) throw mismatch()
    const local = await read<{ selected?: string; md?: string }>(session, 'data.localReports', '', issue)
    if (!local || local.selected !== issue || !local.md || !containsExcerpt(local.md, item.text)) throw mismatch()
    const title = local.md.match(/^# (.+)$/m)?.[1] || issue.replace(/\.md$/i, '')
    if (plain(title) !== plain(item.title)) throw mismatch()
    // An unindexed original has no persistent catalog pin. Its actual URL is retained in the document.
    return undefined
  }

  const selectedDay = /^B-(\d{4}-\d{2}-\d{2})-\d+$/.exec(id)?.[1]
  let articleId = id
  if (selectedDay && url.pathname === '/research/' + id) {
    const entries = await read<Entry[]>(session, 'research.dailyEntries', selectedDay)
    const entry = entries?.find(row => row.id === id)
    if (!entry?.report || plain(entry.title) !== plain(item.title) || !containsExcerpt(entry.text, item.text))
      throw mismatch()
    articleId = entry.report
  } else if (decodeURIComponent(url.pathname) !== '/read/' + id) throw mismatch()

  const detail = await read<Detail | null>(session, 'data.detail', articleId)
  if (!detail || detail.id !== articleId || (articleId === id && plain(detail.title) !== plain(item.title))) throw mismatch()
  const source = detail.md || [detail.title, detail.lead, ...(detail.blocks || []).map(block =>
    [block.title, block.body, block.quote].filter(Boolean).join('\n'))].filter(Boolean).join('\n\n')
  if (item.sourceHash && item.sourceHash !== detail.linkHash) throw mismatch()
  // “送到写作”核对本版索引摘要，正文选段仍须在原文中逐字核对。
  const matchesBody = containsExcerpt(source, item.text)
  if (!matchesBody && !item.sourceHash) throw mismatch()
  if (/^record-\d+$/.test(articleId) && !detail.linkHash) return undefined
  if (!detail.linkHash) throw mismatch()
  const [result] = await read<Resolution[]>(session, 'links.resolve', [
    { space: 'read', id: articleId, hash: detail.linkHash },
  ])
  const pin = result?.pin
  if (result?.status !== 'ok' || !pin || pin.space !== 'read' || pin.id !== articleId ||
      plain(pin.title) !== plain(detail.title) || pin.hash !== detail.linkHash) throw mismatch()
  if (!matchesBody && (!pin.excerpt || plain(pin.excerpt) !== plain(item.text))) throw mismatch()
  return { ...pin, url: item.url }
}
