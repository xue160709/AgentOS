import { metric, validPublicationDay } from '../../agentos/ui/links/feedback'
import { pinKey, type DocumentInfo, type Publication } from '../../agentos/ui/links/types'

type Input = { day: string; platform: string; account: string; views: string; interactions: string }
type RecordInput = Omit<Publication, 'sources'>

// 空字段不写入本地 JSON，只有用户明确输入的零才计为零。
export function publicationRecord(fields: Input, doc: DocumentInfo, revision: string,
  editing?: Publication, basis?: Publication): RecordInput {
  if (!validPublicationDay(fields.day)) throw Error('请填写不晚于今天的实际发布日期。')
  const views = metric(fields.views)
  const interactions = metric(fields.interactions)
  const original = editing || basis
  return {
    id: editing?.id ?? crypto.randomUUID(),
    doc: original?.doc ?? doc,
    revision: original?.revision ?? revision,
    state: 'published',
    platform: fields.platform,
    day: fields.day,
    account: fields.account.trim(),
    ...(views == null ? {} : { views }),
    ...(interactions == null ? {} : { interactions }),
  }
}

export function publicationUnchanged(posts: Publication[], prior: Publication) {
  const saved = posts.find(p => p.id === prior.id)
  return !!saved && saved.doc.id === prior.doc.id && saved.revision === prior.revision &&
    saved.state === prior.state && saved.day === prior.day && saved.platform === prior.platform &&
    saved.account === prior.account && saved.views === prior.views && saved.interactions === prior.interactions &&
    saved.sources.length === prior.sources.length &&
    saved.sources.every((p, i) => pinKey(p) === pinKey(prior.sources[i]))
}

// 用户填表时另一栏目可能已更新记录。检查排队写入时取回的最新书桌，避免把已撤销的记录补回去。
export function publicationProblem(posts: Publication[], record: RecordInput, editing?: Publication, basis?: Publication) {
  const prior = editing ?? basis
  if (prior && !publicationUnchanged(posts, prior)) return '原记录已变化，请取消编辑后重新选择。'
  if (posts.some(r => r.doc.id === record.doc.id && r.state === 'published' && r.id !== editing?.id &&
      r.day === record.day && r.platform === record.platform && (r.account || '').trim() === record.account)) {
    return '这篇文章已有同平台、同账号、同日的记录，请编辑原记录。'
  }
  return ''
}
