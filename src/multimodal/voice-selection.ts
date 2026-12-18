import { createSnapshotAnchor } from '@xue160709/omni-ui-core'
import type { InteractionObject, InteractionSnapshot, LocalInteractionRule, ResolvedInteraction } from '@xue160709/omni-ui-react'
import { parseVoiceSearch } from './voice-routing'
import { normalizeExternalUrl, spokenName } from './voice-targets'

export type VoiceSelection =
  | { kind: 'resolved'; resolution: ResolvedInteraction }
  | { kind: 'choose'; options: ResolvedInteraction[] }
  | { kind: 'blocked'; reason: 'targetMissing' | 'invalidUrl' | 'emptyText' | 'ambiguousTarget' }

// Normalization moves some verbs in front of the name. Match complete
// visible titles before treating “我写” or “的” as optional qualifiers.
export function namedThreadCommand(text: string, snapshot: InteractionSnapshot) {
  const suffix = /^把(.+?)那(?:一)?条(?:对话)?(放到最前面|放到最上面)$/.exec(text)
  const prefix = /^(收起来|归档|置顶|取消置顶)(.+?)那(?:一)?条(?:对话)?$/.exec(text)
  const phrase = suffix?.[1] ?? prefix?.[2]
  if (!phrase) return
  const matches = snapshot.visibleObjects.filter(({ entity, label, state }) =>
    entity?.type === 'thread' && label && !state?.archived &&
    ['', '我写', '我写的'].some((lead) => phrase === lead + label || phrase === lead + label + '的'))
  if (!matches.length) return
  if (matches.length > 1) return { kind: 'ambiguous' as const }
  const [target] = matches
  const name = '「' + target.label + '」对话'
  return { kind: 'named' as const, id: target.id, text: suffix ? '把' + name + suffix[2] : prefix![1] + name }
}

export function explicitVoiceSelection(
  text: string,
  snapshot: InteractionSnapshot,
  rules: LocalInteractionRule[],
  requestId: string,
): VoiceSelection | undefined {
  const page = snapshot.page
  if (!page) return { kind: 'blocked', reason: 'targetMissing' }
  const anchor = createSnapshotAnchor(snapshot)
  function resolve(actionId: string, targetId: string, params: Record<string, unknown> = {}): ResolvedInteraction {
    return {
      status: 'resolved', utterance: text, confidence: 1, actionId, targetId, params,
      provenance: {
        turnId: 'voice_' + requestId, anchor, resolvedAt: Date.now(),
        source: { modality: 'voice', resolverIds: ['agentos-explicit'], modelGenerated: false },
      },
    }
  }

  // The rule engine folds punctuation and spaces. Free text and URL payloads
  // must be extracted from the user's original spelling instead.
  const search = parseVoiceSearch(text)
  if (search) {
    const query = unquote(search.query).trim()
    if (!query) return { kind: 'blocked', reason: 'emptyText' }
    return { kind: 'resolved', resolution: resolve('search.open', page.id, { ...search, query }) }
  }
  const composer = text.match(/^(发送消息|提交消息|发送|把输入框设为|在输入框输入|输入|send message\b|submit message\b|send\b|type\b|write\b|set composer to\b)([\s\S]*)$/i)
  if (composer) {
    const send = /^(发送|提交|send|submit)/i.test(composer[1])
    const raw = composer[2].trim().replace(/^[：:]\s*/, '')
    const content = unquote(raw).trim()
    if (!content && (!send || composer[2].trim())) return { kind: 'blocked', reason: 'emptyText' }
    return { kind: 'resolved', resolution: resolve(send ? 'composer.send' : 'composer.setText', page.id, content ? { text: content } : {}) }
  }
  const address = text.match(/^(?:打开|访问|进入|open\s+|visit\s+|go to\s+)\s*(.+)$/i)?.[1]
  if (address && /^(?:[a-z][\w+.-]*:|\/\/|[^\s/]+\.[a-z\d-]{2,}(?:[/:?#]|$))/i.test(address)) {
    const target = normalizeExternalUrl(address)
    return target
      ? { kind: 'resolved', resolution: resolve('system.openUrl', page.id, { url: target.href }) }
      : { kind: 'blocked', reason: 'invalidUrl' }
  }

  // Use the same patterns as omni-ui. Resolve all equally strong matches before
  // its first-match fallback can silently select one of two identical labels.
  const lower = text.toLowerCase()
  // An exact, parameter-free pattern already determines the page action.
  // A similarly named raw button must not turn it into an extra choice.
  const pageRule = rules.find((rule) => rule.target === 'page.current' &&
    rule.patterns.some((p) => !p.includes('{') && p.toLowerCase() === lower))
  if (pageRule?.actionId) {
    return { kind: 'resolved', resolution: resolve(pageRule.actionId, page.id, pageRule.params) }
  }
  const typeFirst = text.match(/^(打开|切换到|进入|置顶|取消置顶|归档|关闭)(项目|对话|会话|聊天)\s*[:：]?\s*(.+)$/)
  const entityText = typeFirst && !/(项目|对话|会话|聊天)$/.test(text)
    ? typeFirst[1] + typeFirst[3] + (typeFirst[2] === '项目' ? '项目' : '对话')
    : text
  const entityLower = entityText.toLowerCase()
  for (const rule of rules) {
    if (typeof rule.target !== 'object' || rule.target.kind !== 'entity' || !rule.actionId) continue
    const { entityType, slot } = rule.target
    for (const pattern of rule.patterns) {
      const [start, end] = pattern.toLowerCase().split('{' + slot + '}')
      if (end === undefined || !entityLower.startsWith(start) || !entityLower.endsWith(end)) continue
      const name = unquote(entityText.slice(start.length, entityText.length - end.length).trim())
      if (!name) continue
      const targets = visibleMatches(snapshot, entityType, name)
      if (!targets.length) return { kind: 'blocked', reason: 'targetMissing' }
      if (targets.length > 8) return { kind: 'blocked', reason: 'ambiguousTarget' }
      const options = targets.map((target) => resolve(rule.actionId!, target.id, rule.params))
      return options.length === 1 ? { kind: 'resolved', resolution: options[0] } : { kind: 'choose', options }
    }
  }
}

function unquote(value: string) {
  const pairs: Record<string, string> = { '「': '」', '『': '』', '“': '”', '‘': '’', '"': '"', "'": "'" }
  return value.length >= 2 && pairs[value[0]] === value[value.length - 1] ? value.slice(1, -1) : value
}

export function visibleMatches(snapshot: InteractionSnapshot, type: string, name: string): InteractionObject[] {
  const objects = snapshot.visibleObjects.filter((item) => item.entity?.type === type && !item.state?.archived)
  const key = spokenName(name)
  if (!key) return []
  const current = snapshot.page?.state
  const relative = /^(?:上(?:一)?个|前一个|下(?:一)?个|previous|next|最后一个|last|当前|这个|current|this)$/i
  const ordinal = /^(?:第)?([零一二两三四五六七八九十\d]+)(?:个|张|条)?$/.exec(key)
  const indexes: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 }
  if (relative.test(key) || ordinal || Object.prototype.hasOwnProperty.call(indexes, key)) {
    const list = objects.filter((object) => !object.state?.projectId || object.state.projectId === current?.activeProjectId)
      .sort((a, b) => Number(a.state?.index ?? 0) - Number(b.state?.index ?? 0))
    const activeId = type === 'thread' ? current?.activeThreadId : type === 'project' ? current?.activeProjectId : undefined
    const activeIndex = list.findIndex((item) => activeId ? item.entity?.id === activeId : item.state?.active === true)
    let position: number
    if (ordinal) position = ordinalNumber(ordinal[1]) - 1
    else if (Object.prototype.hasOwnProperty.call(indexes, key)) position = indexes[key] - 1
    else if (/最后|last/.test(key)) position = list.length - 1
    else {
      if (activeIndex < 0) return []
      position = activeIndex + (/^(上|前|previous)/.test(key) ? -1 : /^(下|next)/.test(key) ? 1 : 0)
    }
    // A missing first visible item must not shift the ordinal to the next row.
    if (type !== 'task-card' && (ordinal || Object.prototype.hasOwnProperty.call(indexes, key))) {
      return list.filter((item, i) => Number(item.state?.index ?? i + 1) === position + 1)
    }
    return list[position] ? [list[position]] : []
  }
  const labels = (item: InteractionObject) => [item.label, item.entity?.id, ...(item.aliases ?? [])]
    .filter((label): label is string => typeof label === 'string' && !!label && !label.includes('/')).map(spokenName)
  const exact = objects.filter((item) => labels(item).includes(key))
  if (exact.length) return exact
  return objects.filter((item) => spokenName(item.label ?? '').includes(key))
}

function ordinalNumber(text: string) {
  if (/^\d+$/.test(text)) return Number(text)
  const digit = (value: string) => '零一二三四五六七八九'.indexOf(value.replace('两', '二'))
  if (!text.includes('十')) return digit(text)
  const [tens, units] = text.split('十')
  return (tens ? digit(tens) : 1) * 10 + (units ? digit(units) : 0)
}
