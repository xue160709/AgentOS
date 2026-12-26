import { checkedCall, type HostCall } from '../../../host'
import { decodeStructured } from '../../../runtime/structured-wire.js'

export const verdicts = { pass: '通过', error: '有误', insufficient: '证据不足' }
export type Verdict = keyof typeof verdicts
export type Review = { verdict: Verdict; reason: string; time: string }
export type LocalReview = Review & { fingerprint: string }
export type Saved = Record<string, LocalReview>
export type Fact = {
  id: string; statement: string; groups: string[]; lane: string; subject: string; time: string; status: string
  issues: string[]; conditions: string[]; limitations: string[]; ambiguous: boolean; review: Review | null; count: number
}
export type Packet = {
  week: string; id: string; preview: boolean; status: string; start: string; end: string; missing: string[]
  notes: string[]; population: number | null; rows: Fact[]
}
export type Overview = {
  weeks: Pick<Packet, 'week' | 'preview'>[]; packet: Packet | null; error: string
  comparison: { week: string; id: string; rows: { id: string; review: Verdict | null }[] }[]
}
export type FactDetail = {
  fingerprint: string; allowed: Verdict[]; ambiguous: boolean; drifted: boolean; verified: number; total: number
  sources: { path?: string; error?: string; sha256?: string; line: number; endLine: number; excerpt: string
    before: string; after: string; truncated: boolean }[]
}

export const auditId = (packet: Pick<Packet, 'week' | 'id'>, id: string) => [packet.week, packet.id, id].join('.')
export const auditKey = (sourceId: string) => 'reader.audit.v1.' + sourceId
const idPattern = /^\d{4}-W\d\d\.[0-9a-f]{64}\.[0-9a-f]{64}$/
const validHash = (s: unknown) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
const validReview = (x: LocalReview) => x && validHash(x.fingerprint) && typeof x.reason === 'string' &&
  x.reason.length <= 500 && Object.hasOwn(verdicts, x.verdict) && typeof x.time === 'string' && Number.isFinite(Date.parse(x.time))

// 旧版或损坏的数据保持原样，不能在读失败后拿空对象覆盖已有复核。
export async function readReviews(call: HostCall, sourceId: string): Promise<Saved> {
  if (!sourceId) throw Error('未绑定资料来源。')
  const value = await checkedCall(call, 'get', auditKey(sourceId))
  if (value == null) return {}
  if (value.version !== 1 || !value.records || typeof value.records !== 'object' || Array.isArray(value.records) ||
    !Object.keys(value.records).every(k => idPattern.test(k) && validReview(value.records[k]))) {
    throw Error('本地复核记录格式异常，暂时无法保存。')
  }
  return value.records
}

// 保存之前绕过界面查询缓存，重新核对同一周、同一份正式包和证据版本。
export async function saveReview(call: HostCall, sourceId: string, packet: Packet, factId: string,
  detail: FactDetail, previous: LocalReview | undefined, next: Pick<Review, 'reason' | 'verdict'> | null,
  current: () => boolean): Promise<Saved> {
  const id = auditId(packet, factId)
  if (!sourceId || packet.preview || !idPattern.test(id) || !packet.rows.some(r => r.id === factId) || !current()) {
    throw Error('当前记录不可编辑。')
  }
  const records = await readReviews(call, sourceId)
  if ((records[id]?.time || '') !== (previous?.time || '')) throw Error('这条核对记录已有变化，请重新读取后再修改。')
  const updated = { ...records }
  if (next) {
    if (!detail.allowed.includes(next.verdict) || !validHash(detail.fingerprint) ||
        next.reason.length > 500 || (next.verdict !== 'pass' && !next.reason.trim())) throw Error('请核对证据并填写原因。')
    const response = await checkedCall(call, 'readerQuery', { method: 'columnStatus.fact', args: [packet.week,packet.id,factId] })
    const latest = response?.ok && decodeStructured(response.wire) as FactDetail | null
    if (!latest || latest.fingerprint !== detail.fingerprint || !latest.allowed.includes(next.verdict)) {
      throw Error('事实或原件已变化，未保存。请重新读取后再核对。')
    }
    updated[id] = { verdict: next.verdict, reason: next.reason.trim(), fingerprint: detail.fingerprint, time: new Date().toISOString() }
  } else delete updated[id]
  if (!current()) throw Error('当前页面已切换。')
  await checkedCall(call, 'set', auditKey(sourceId), { version: 1, records: updated })
  return updated
}

export function twoWeekRate(comparison: Overview['comparison'], saved: Saved) {
  if (comparison.length !== 2) return '缺少连续两周的正式抽查包。'
  let total = 0, errors = 0
  for (const week of comparison) {
    let reviewed = 0
    for (const row of week.rows) {
      const verdict = saved[auditId(week,row.id)]?.verdict || row.review
      if (verdict === 'pass' || verdict === 'error') {
        reviewed++
        if (verdict === 'error') errors++
      }
    }
    if (!reviewed) return '两周都要有已判定的随机样本，才能计算错误率。'
    total += reviewed
  }
  return '近两周已核随机样本错误率 ' + (100 * errors / total).toFixed(1) + '%（' + errors + ' / ' + total + '）'
}
