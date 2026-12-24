import { internalRoute } from '../../../writing/routes'
import { labels } from '../../shared/catalog.js'
import { hciDoi } from '../../../hci/routes'
import { citationUrl } from '../../../hci/citations'

export type Target = {
  space: 'read' | 'entity' | 'question' | 'claim' | 'mission' | 'discovery' | 'finding' | 'paper'
  id: string
  version?: number
  day?: string
  title?: string
  kind?: string
  hash?: string
}
export type Pin = Target & {
  title: string
  day: string
  kind: string
  hash: string
  group?: string
  excerpt?: string
  url?: string
}
export type Passage = { label: string; text: string; by?: string; chapter?: string }
export type Resolution = {
  status: 'ok' | 'moved' | 'missing' | 'changed' | 'ambiguous'
  pin?: Pin
  passages?: Passage[]
}
export type Match = {
  pin: Pin
  reason: string
  group: 'source' | 'record' | 'web' | 'words' | 'excerpt'
  preview?: string
}
export type Related = Resolution & { known?: Match[]; candidates?: Match[] }
export type DocumentInfo = { id: string; name: string }
export type Use = { pin: Pin; doc: DocumentInfo; marker?: string; quote?: string; day: string }
export type Publication = {
  id: string
  doc: DocumentInfo
  revision: string
  platform: string
  day: string
  state: 'published' | 'draft' | 'pushed'
  sources: Pin[]
  views?: number
  interactions?: number
  account?: string
}
export type Relation = { from: Pin; to: Pin; note: string }
export type Shelf = { materials: Pin[]; relations: Relation[]; uses: Use[]; posts: Publication[] }

const kinds: Record<string, string> = {
  ...labels,
  entity: '关注档案 · 当前资料',
  discovery: '主动问题',
  finding: '新发现',
  claim: '研究判断',
  question: '待查问题',
  mission: '研究任务',
  paper: 'HCI 论文',
}
export function kindOf(pin: Pin) {
  return [
    kinds[pin.kind] || '资料',
    pin.version && '第 ' + pin.version + ' 版',
    ['quote', 'entity'].includes(pin.kind) && pin.group,
  ]
    .filter(Boolean)
    .join(' · ')
}
export const refKey = (r: Target) => [r.space, r.id, r.version, r.space === 'finding' ? r.day : ''].join('|')
export const pinKey = (r: Pin) => refKey(r) + '|' + r.hash
export const samePin = (a: Pin, b: Pin) => a.hash === b.hash && refKey(a) === refKey(b)
export const readTarget = (id: string): Target => ({ space: 'read', id })
export const missingLabels = {
  changed: '原条目已修改，需复核',
  missing: '当前库未找到原条目',
  ambiguous: '有多个相同版本，需复核',
}

export function pathOf(pin: Pin) {
  if (pin.url && internalRoute(pin.url)) return pin.url
  const id = encodeURIComponent(pin.id)
  switch (pin.space) {
    case 'paper':
      return citationUrl(pin.id) ? hciDoi(pin.id) : ''
    case 'entity':
      return '/attention/entity/' + id
    case 'read':
      return '/read/' + id
    case 'discovery':
      return '/discovery/' + id + '?v=' + pin.version
    case 'claim':
      return '/research/judgment-' + id + '?v=' + pin.version
    case 'question':
      return '/research/' + id
    case 'mission':
      return '/research/mission-' + id
    case 'finding':
      return '/novelty?day=' + pin.day + '#finding-' + pin.day + '-' + id
  }
}
export function localDate(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}
