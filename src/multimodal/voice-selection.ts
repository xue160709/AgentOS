import { createSnapshotAnchor } from '@xue160709/omni-ui-core'
import { hasSetReference, ordinalMatches, preferRenderedEntities } from '@xue160709/omni-ui-core/advanced'
import type { InteractionObject, InteractionSnapshot, LocalInteractionRule, ResolvedInteraction } from '@xue160709/omni-ui-react'
import type { ThreadMetadata, WorkspaceProject } from '../components/types'
import { parseVoiceSearch } from './voice-routing'
import { normalizeExternalUrl, spokenName } from './voice-targets'

export type VoiceSelection =
  | { kind: 'resolved'; resolution: ResolvedInteraction }
  | { kind: 'choose'; options: ResolvedInteraction[] }
  | { kind: 'blocked'; reason: 'targetMissing' | 'invalidUrl' | 'emptyText' | 'ambiguousTarget'
      | 'emptySearch' | 'ambiguousSearch' | 'invalidSearchLength' }

export type NavigationMatch = { actionId: string; params?: Record<string, unknown> }
type WorkspaceRows = { projects: readonly WorkspaceProject[]; threads: readonly ThreadMetadata[] }

// A directory entry grants no execution privileges. Only page actions with
// navigation parameters can continue through the normal local dispatcher.
const navigationFields = new Map<string, readonly string[]>([
  ['settings.leave', []], ['settings.open', ['category']], ['app.navigate', ['view']], ['search.open', ['scope']],
  ['agent-status.open', ['refresh']], ['side-panel.open', ['panel', 'open']], ['sidebar.set', ['collapsed']],
])

function isNavigation({ actionId, params = {} }: NavigationMatch) {
  const fields = navigationFields.get(actionId)
  return fields && Object.keys(params).every((key) => fields.includes(key)) &&
    params.category !== 'weixin' && params.view !== 'weixin' && params.refresh !== true
}

// Normalization moves some verbs in front of the name. Match complete
// visible titles before treating “我写” or “的” as optional qualifiers.
export function namedThreadCommand(text: string, snapshot: InteractionSnapshot, rows?: WorkspaceRows) {
  const suffix = /^把(.+?)那(?:一)?条(?:对话)?(放到最前面|放到最上面)$/.exec(text)
  const prefix = /^(收起来|归档|置顶|取消置顶)(.+?)那(?:一)?条(?:对话)?$/.exec(text)
  const phrase = suffix?.[1] ?? prefix?.[2]
  if (!phrase) return
  const named = (label: string) => ['', '我写', '我写的'].some((lead) => phrase === lead + label || phrase === lead + label + '的')
  const matches = snapshot.visibleObjects.filter(({ entity, label, state }) =>
    entity?.type === 'thread' && label && !state?.archived && named(label))
  if (rows?.threads.some(thread => !thread.archivedAt && named(thread.title) &&
      !matches.some(item => item.entity?.id === thread.id))) return { kind: 'ambiguous' as const }
  if (!matches.length) return
  if (matches.length > 1) return { kind: 'ambiguous' as const }
  const [target] = matches
  const name = '「' + target.label + '」对话'
  return { kind: 'named' as const, id: target.id, text: suffix ? '把' + name + suffix[2] : prefix![1] + name }
}

function unavailable(row: InteractionObject) {
  return row.state?.archived || row.state?.disabled || row.state?.enabled === false || row.state?.sensitive
}

// A click may identify a nested button. Only follow SDK parent links to the
// owning thread. A conflicting selection, stale focus or multiple rows stops.
function focusedThread(snapshot: InteractionSnapshot, actionId: string, requireSelection: boolean, rows?: WorkspaceRows) {
  const { semanticFocus, inputFocus, selectedObjectIds } = snapshot.unifiedFocus
  if (selectedObjectIds.length > 1 || (!selectedObjectIds.length && (requireSelection || !semanticFocus))) return
  const now = Date.now()
  for (const focus of [semanticFocus, inputFocus]) {
    if (focus && (!focus.objectId || (focus.expiresAt !== undefined && !(focus.expiresAt > now)) || focus.confidence === 0)) return
  }
  const objects = new Map(snapshot.visibleObjects.map(row => [row.id, row]))
  const candidates = new Set<InteractionObject>()
  for (const id of [semanticFocus?.objectId, inputFocus?.objectId, ...selectedObjectIds]) {
    if (id === undefined) continue
    let row = objects.get(id)
    const visited = new Set<string>()
    while (row?.type === 'raw' && row.parent && !visited.has(row.id)) {
      if (unavailable(row)) return
      visited.add(row.id)
      row = objects.get(row.parent)
    }
    if (row?.entity?.type !== 'thread' || !row.entity.id || unavailable(row) || !row.actions?.includes(actionId)) return
    const threadId = row.entity.id
    const projectId = row.state?.projectId
    if (rows && !rows.threads.some(thread => thread.id === threadId && !thread.archivedAt &&
      (!projectId || thread.projectId === projectId))) return
    candidates.add(row)
  }
  if (candidates.size === 1) return [...candidates][0]
}

export function explicitVoiceSelection(
  text: string,
  snapshot: InteractionSnapshot,
  rules: LocalInteractionRule[],
  requestId: string,
  navigation?: NavigationMatch,
  rows?: WorkspaceRows,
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

  // Never let a navigation hint replace a literal query or its scope.
  const search = parseVoiceSearch(text)
  if (search) {
    if ('error' in search) return { kind: 'blocked', reason: search.error }
    return { kind: 'resolved', resolution: resolve('search.open', page.id, search) }
  }
  if (navigation) {
    return isNavigation(navigation)
      ? { kind: 'resolved', resolution: resolve(navigation.actionId, page.id, navigation.params) }
      : { kind: 'blocked', reason: 'targetMissing' }
  }
  function point(actionId: string, requireSelection: boolean, params?: Record<string, unknown>): VoiceSelection {
    const thread = focusedThread(snapshot, actionId, requireSelection, rows)
    return thread
      ? { kind: 'resolved', resolution: resolve(actionId, thread.id, params) }
      : { kind: 'blocked', reason: 'ambiguousTarget' }
  }
  if (/^(?:归档(?:这个|这条|所选(?:对话)?|选中的(?:对话)?)|archive (?:this|selected)(?: one)?)$/i.test(text)) {
    return point('thread.archive', /所选|选中|selected/i.test(text))
  }

  // The rule engine folds punctuation and spaces. Free text and URL payloads
  // must be extracted from the user's original spelling instead.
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
  // “This thread” has a legacy page alias. When there is any pointing
  // evidence, only its corresponding entity rule may supply the action.
  const focus = snapshot.unifiedFocus
  const hasPointer = !!(focus.selectedObjectIds.length || focus.semanticFocus || focus.inputFocus)
  const pointedAlias = pageRule?.actionId?.startsWith('thread.') && /这个对话$|\bthis (?:thread|chat)$/i.test(text)
  if (pointedAlias && !hasPointer) {
    const activeId = page.state?.activeThreadId
    if (!activeId || (rows && !rows.threads.some(thread => thread.id === activeId && !thread.archivedAt)) ||
        snapshot.visibleObjects.some(row => row.entity?.type === 'thread' && row.entity.id === activeId && unavailable(row))) {
      return { kind: 'blocked', reason: 'targetMissing' }
    }
  }
  if (pageRule?.actionId && !(pointedAlias && hasPointer)) {
    return { kind: 'resolved', resolution: resolve(pageRule.actionId, page.id, pageRule.params) }
  }
  // “项目乙”可能就是项目全名，“进度那张”也可能是另一张卡的名字。
  // 只接受明确的精确命中，同时检查带量词的原名、隐藏的同名项和当前项目。
  const request = conversationalTarget(text)
  if (request) {
    const { type, action, names } = request
    const literalNames = [...new Set(names.map(name => unquote(name.trim())).filter(Boolean))]
    const targets = new Map<string, InteractionObject>()
    for (const name of literalNames) {
      const hidden = hiddenRows(type, snapshot.visibleObjects.filter(row => row.entity?.type === type), rows)
      if (hidden.some(row => spokenName(row.label) === spokenName(name))) return { kind: 'blocked', reason: 'ambiguousTarget' }
      for (const row of visibleMatches(snapshot, type, '「' + name + '」', rows)) targets.set(row.id, row)
    }
    if (targets.size !== 1) return { kind: 'blocked', reason: targets.size ? 'ambiguousTarget' : 'targetMissing' }
    const target = [...targets.values()][0]
    if (unavailable(target)) return { kind: 'blocked', reason: 'targetMissing' }
    if (action === 'side-panel.open') {
      if (page.state?.activeProjectId !== target.entity?.id) return { kind: 'blocked', reason: 'targetMissing' }
      return { kind: 'resolved', resolution: resolve(action, page.id, { panel: 'files', open: true }) }
    }
    if (!target.actions?.includes(action)) return { kind: 'blocked', reason: 'targetMissing' }
    return { kind: 'resolved', resolution: resolve(action, target.id) }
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
      const name = entityText.slice(start.length, entityText.length - end.length).trim()
      if (!name) continue
      if (entityType === 'thread' && unquote(name) === name) {
        const reference = spokenName(name)
        const selected = /^(?:所选的?|选中的|selected)$/.test(reference)
        if (selected || (hasPointer && /^(?:这(?:一)?[条个]|this)$/.test(reference))) {
          return point(rule.actionId, selected, rule.params)
        }
      }
      if (unquote(name) === name && hasSetReference(name)) return { kind: 'blocked', reason: 'ambiguousTarget' }
      const targets = visibleMatches(snapshot, entityType, name, rows)
      if (!targets.length || targets.some((target) => target.state?.sensitive || target.state?.disabled ||
        target.state?.enabled === false || !target.actions?.includes(rule.actionId!))) {
        return { kind: 'blocked', reason: 'targetMissing' }
      }
      if (targets.length > 8) return { kind: 'blocked', reason: 'ambiguousTarget' }
      const options = targets.map((target) => resolve(rule.actionId!, target.id, rule.params))
      return options.length === 1 ? { kind: 'resolved', resolution: options[0] } : { kind: 'choose', options }
    }
  }
  if (pointedAlias) return { kind: 'blocked', reason: 'targetMissing' }
}

function conversationalTarget(text: string) {
  const home = /^(?:带我)?(?:回到?|去|到|打开|切换到)(.+?)的(?:项目)?(?:首页|主页)$/u.exec(text)
  if (home && !/^(?:这个|当前|本)(?:项目)?$/.test(home[1])) {
    return { type: 'project', action: 'project.switch', names: [home[1], home[1].replace(/项目$/, '')] }
  }
  const project = /^(?:切换到|带我去|进入)(项目.+?)去$/u.exec(text)
  if (project) return { type: 'project', action: 'project.switch', names: [project[1], project[1] + '去', project[1].slice(2)] }
  const files = /^(?:让我)?看(?:看|一下)(.+?)(?:里|中)?有哪些文件$/u.exec(text)
  if (files) return { type: 'project', action: 'side-panel.open', names: [files[1], files[1].replace(/项目$/, '')] }
  const thread = /^(打开|进入|切换到|归档)(.+?)([这那]一?[条段个])对话$/u.exec(text)
  if (thread) return { type: 'thread', action: thread[1] === '归档' ? 'thread.archive' : 'thread.switch',
    names: [thread[2], thread[2] + thread[3]] }
  const card = /^(打开|查看|刷新|更新)(.+?)([这那]一?张)(?:任务)?卡片?$/u.exec(text)
  if (card) return { type: 'task-card', action: /刷新|更新/.test(card[1]) ? 'task-card.refresh' : 'task-card.open',
    names: [card[2], card[2] + card[3]] }
}

function unquote(value: string) {
  const pairs: Record<string, string> = { '「': '」', '『': '』', '“': '”', '‘': '’', '"': '"', "'": "'" }
  return value.length >= 2 && pairs[value[0]] === value[value.length - 1] ? value.slice(1, -1) : value
}

// A collapsed preview must not turn a hidden duplicate into a unique hit or
// make the last visible row stand for the end of the full collection.
function hiddenRows(type: string, objects: InteractionObject[], rows?: WorkspaceRows): { label: string; projectId?: string }[] {
  if (!rows) return []
  const visibleIds = new Set(objects.map(item => item.entity?.id))
  if (type === 'thread') return rows.threads.filter(t => !t.archivedAt && !visibleIds.has(t.id))
    .map(t => ({ label: t.title, projectId: t.projectId }))
  if (type === 'project') return rows.projects.filter(p => !visibleIds.has(p.id)).map(p => ({ label: p.name }))
  return []
}

export function visibleMatches(snapshot: InteractionSnapshot, type: string, name: string, rows?: WorkspaceRows): InteractionObject[] {
  const objects = preferRenderedEntities(snapshot.visibleObjects.filter((item) => item.entity?.type === type && !item.state?.archived))
  const literal = unquote(name) !== name
  const local = !literal && /^本页的?(?:第|最后)/u.test(name)
  const key = spokenName(local ? name.replace(/^本页的?/u, '') : name)
  if (!key) return []
  const current = snapshot.page?.state
  const hidden = hiddenRows(type, objects, rows)
  const relative = /^(?:上(?:一)?个|前一个|下(?:一)?个|previous|next|最后一个|last|当前|这个|current|this)$/i
  const ordinal = /^(?:第)?([零一二两三四五六七八九十\d]+)(?:个|张|条)?$/.exec(key)
  const indexes: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 }
  if (!literal && (relative.test(key) || ordinal || Object.prototype.hasOwnProperty.call(indexes, key))) {
    const list = objects.filter((object) => !object.state?.projectId || object.state.projectId === current?.activeProjectId)
      .sort((a, b) => Number(a.state?.index ?? 0) - Number(b.state?.index ?? 0))
    if (!local && hidden.some(row => !row.projectId || row.projectId === current?.activeProjectId) &&
        !/^(?:当前|这个|current|this)$/.test(key)) return []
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
    if (ordinal || Object.prototype.hasOwnProperty.call(indexes, key)) {
      if (!Number.isSafeInteger(position) || position < 0) return []
      return ordinalMatches(list, position + 1)
    }
    return list[position] ? [list[position]] : []
  }
  // A card's slug is a public command alias. Workspace and thread IDs are not.
  const labels = (item: InteractionObject) => [item.label, type === 'task-card' ? item.entity?.id : undefined, ...(item.aliases ?? [])]
    .filter((label): label is string => typeof label === 'string' && !!label && !label.includes('/')).map(spokenName)
  const exact = objects.filter((item) => labels(item).includes(key))
  if (hidden.some(row => exact.length ? spokenName(row.label) === key : spokenName(row.label).includes(key))) return []
  if (literal || exact.length) return exact
  return objects.filter((item) => spokenName(item.label ?? '').includes(key))
}

function ordinalNumber(text: string) {
  if (/^\d+$/.test(text)) return Number(text)
  const digit = (value: string) => '零一二三四五六七八九'.indexOf(value.replace('两', '二'))
  if (/^[一二两三四五六七八九]$/.test(text)) return digit(text)
  const parts = /^([一二两三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(text)
  if (!parts) return NaN
  const [, tens, units] = parts
  return (tens ? digit(tens) : 1) * 10 + (units ? digit(units) : 0)
}
