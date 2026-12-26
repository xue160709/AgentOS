import { checkedCall, type HostCall } from '../../host'
import { decodeStructured } from '../../runtime/structured-wire.js'
import { route } from '../../shared/catalog.js'
import type { LocalDecision, DecisionInput } from '../research/decision-controls'

export const lanes = [
  ['inbox', '推荐给我'], ['pool', '全部待选'], ['selected', '已选中'],
  ['prep', '素材准备'], ['done', '已写完'], ['declined', '不写'],
] as const
export type Lane = typeof lanes[number][0]
export const pitchKinds = ['topic', 'innovation', 'story', 'new', 'fresh', 'old', 'angle']
export const voteKinds = ['headline', 'opening', 'proof'] as const
export type Kind = 'pitch' | 'interest' | typeof voteKinds[number]
export type Action = DecisionInput['action']
type Vote = { action: Action; reason: string; version: string | number }
export interface Evidence { key: string; title: string; url: string }
export interface Excerpt { key: string; label: string; text: string }
export type Pitch = {
  id: string; title: string; grp: string; day: string; kind: string; lead: string
  revision: number | string; fingerprint: string; ask?: string; guest?: string; code?: string
  source: Partial<Record<Kind, Vote>>; packetDay: string; packet?: Partial<Record<Field, string>>
  originals: Evidence[]; leads: Evidence[]; excerpts: Excerpt[]; unresolved: number
}
export type PitchList = {
  available: boolean; state: Lane; rows: Pitch[]; counts: Record<Lane, number>
  groups: { grp: string; n: number }[]; page: number; pages: number; count: number
  day: string; group: string; q: string
}

export const fields = [
  ['claim','想回答的问题'], ['counter','反例和边界'], ['gap','还缺哪些证据'],
  ['guest','可以问谁'], ['next','下一步核实'],
] as const
type Field = typeof fields[number][0]
export type Notes = Record<Field, string> & { selected: string[] }
export type Prep = Notes & { id: string; stamp: string; fingerprint: string; at: string }
type PrepData = { version: 1; notes: Prep[] }
const digest = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
export const prepSchema = {
  prefix: 'reader.pitches.v1.',
  parse(raw: unknown): PrepData {
    if (raw == null) return { version: 1, notes: [] }
    const data = raw as PrepData
    const ids = new Set<string>()
    if (data.version !== 1 || !Array.isArray(data.notes) || !data.notes.every(n => {
      if (!n || typeof n.id !== 'string' || !n.id || ids.has(n.id)) return false
      ids.add(n.id)
      return typeof n.stamp === 'string' && !!n.stamp && typeof n.at === 'string' &&
        digest(n.fingerprint) && fields.every(([key]) => typeof n[key] === 'string') &&
        Array.isArray(n.selected) && n.selected.every(digest)
    })) throw Error('本地备料格式异常，已暂停写入以保护原记录。')
    return data
  },
}

// 跨页写入前，公共存储会重读最新记录。只更新正在编辑的题，不覆盖其他页面刚改过的内容。
export function replacePrep(data: PrepData, id: string, expected: string | undefined, next?: Prep): PrepData {
  const current = data.notes.find(note => note.id === id)
  if (current?.stamp !== expected) throw Error('另一页面已修改这份备料。请重新读取后再编辑。')
  if (next && next.id !== id) throw Error('选题已切换，请重新打开备料。')
  const others = data.notes.filter(note => note.id !== id)
  return prepSchema.parse({ version: 1, notes: next ? [next, ...others] : others })
}

export function pitchOverlay(records: LocalDecision[], notes: Prep[]) {
  const latest = new Map<string, Action>()
  for (const row of records) {
    if (row.kind === 'pitch' && !latest.has(row.id) && ['yes','no','done','reset'].includes(row.action)) {
      latest.set(row.id, row.action)
    }
  }
  // 只把分栏所需的标识交给本机只读查询。备注和投票理由留在 AgentOS。
  return { local: [...latest], localPrep: notes.map(n => n.id) }
}

export function voteVersion(row: Pitch, kind: Kind) {
  if (kind === 'pitch' || kind === 'interest') return undefined
  return String(row.revision === '' ? row.fingerprint : row.revision)
}

export function decisionState(row: Pitch, records: LocalDecision[], kind: Kind) {
  const version = voteVersion(row, kind)
  const matches = records.filter(record => record.kind === kind && record.id === row.id)
  const current = matches.find(record => version === undefined || String(record.version) === version)
  const source = row.source[kind]
  const sameVersion = source && (version === undefined || String(source.version) === version)
  const applied = current ?? (sameVersion ? source : undefined)
  const older = version && !applied && (matches[0] || source)
  return {
    version, source: sameVersion ? source : undefined, current, applied,
    chosen: applied?.action === 'reset' ? undefined : applied,
    older: older && older.action !== 'reset' ? older : undefined,
  }
}

export function notesFor(row: Pitch, note?: Prep): Notes {
  const allowed = new Set([...row.excerpts, ...row.originals, ...row.leads].map(entry => entry.key))
  const selected = note?.fingerprint === row.fingerprint ? note.selected.filter(key => allowed.has(key)) : []
  return {
    claim: note?.claim || '', counter: note?.counter || '', gap: note?.gap || '',
    guest: note?.guest || '', next: note?.next || '', selected,
  }
}
export function hasContent(draft: Notes) {
  return draft.selected.length > 0 || fields.some(([key]) => draft[key].trim())
}

function bullets(values: Partial<Notes>) {
  return fields.flatMap(([key, name]) => values[key]?.trim() ? ['- ' + name + '　' + values[key]?.trim()] : [])
}

export function prepMarkdown(row: Pitch, note?: Prep) {
  const lines = [
    '# ' + row.title,
    [row.grp, row.day].filter(Boolean).join(' · '),
    '[回到选题原文](' + route(row.id) + ')',
    row.ask || row.lead,
  ]
  if (row.packet) lines.push('## 来源已有备料' + (row.packetDay ? ' · ' + row.packetDay : ''), ...bullets(row.packet))
  if (note) {
    lines.push('## 我的备料 · 仅保存在 AgentOS', ...bullets(note))
    if (note.fingerprint !== row.fingerprint) lines.push('原文已更新，旧版勾选的材料未带入。')
  }
  const selected = new Set(notesFor(row, note).selected)
  const excerpts = row.excerpts.filter(entry => selected.has(entry.key))
  if (excerpts.length) lines.push('## 选自当前原文', ...excerpts.map(entry =>
    '### ' + entry.label + '\n\n> ' + entry.text.replace(/\n/g, '\n> ')))
  for (const [title, rows] of [['随题原件', row.originals], ['补查线索 · 尚未核实', row.leads]] as const) {
    if (rows.length) lines.push('## ' + title, ...rows.map(entry =>
      '- ' + (selected.has(entry.key) ? '已选　' : '') + '[' + entry.title.replace(/[[\]\\]/g, '\\$&') + '](' + entry.url + ')'))
  }
  if (row.unresolved) lines.push('另有 ' + row.unresolved + ' 条记录缺少可核对的原件。')
  return lines.filter(Boolean).join('\n\n')
}

// 送往写作或判断前绕过页面缓存重查，避免版本更新后把旧页面的判断写到新稿。
export async function checkPitch(call: HostCall, row: Pitch) {
  const result = await checkedCall(call, 'readerQuery', { method: 'columnPitches.item', args: [row.id] })
  if (!result?.ok) throw Error('未能核对选题原文，请重试。')
  const current = decodeStructured(result.wire) as Pitch | null
  if (!current || current.id !== row.id || current.title !== row.title || current.fingerprint !== row.fingerprint) {
    throw Error('选题原文已变化，请重新读取后再操作。')
  }
  return current
}

// 私人判断和整份备料都不能作为可核对的原文引文。
export async function sendExcerpt(call: HostCall, row: Pitch, requested: Excerpt) {
  const current = await checkPitch(call, row)
  const excerpt = current.excerpts.find(e => e.key === requested.key && e.text === requested.text)
  if (!excerpt) throw Error('选题原文已变化，请重新打开后再选择摘录。')
  const approved = await checkedCall(call, 'cite', {
    id: row.id, title: row.title, url: route(row.id), text: excerpt.text,
    source: [current.grp, current.day, excerpt.label].filter(Boolean).join(' · '),
  })
  if (approved !== true) throw Error('未加入写作待引用。')
}
