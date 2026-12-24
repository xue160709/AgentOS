import type { AgentContextCatalog, AgentContextSource, ProjectFileSearchItem } from '../../claude-chat-types'
import type { BuiltInSlashCommand, ComposerSuggestion, ComposerTrigger } from './local-types'
import { mentionQuery, type SourceChat } from './composer-references'
import { sourcePath } from '../../project-folder-files'

const MAX_COMPOSER_SUGGESTIONS = 64
type Translate = (path: string, vars?: Record<string, string | number>) => string

const localActions = ['model', 'permissions', 'new', 'status', 'files', 'chats', 'diff', 'btw'] as const
export type ComposerAction = typeof localActions[number]
export function composerAction(text: string): ComposerAction | undefined {
  return localActions.find(action => text.trim().toLowerCase() === '/' + action)
}

function getBuiltInSlashCommands(t: Translate): BuiltInSlashCommand[] {
  return (['compact', 'review', 'plan', ...localActions] as const).map(command => ({
    kind: 'built-in', command, title: '/' + command,
    description: t(`chat.slash${command[0].toUpperCase()}${command.slice(1)}Desc`),
    argumentHint: command === 'compact' ? t('chat.compactHint') : '',
  }))
}

export function getComposerTrigger(value: string, selectionStart: number, selectionEnd: number): ComposerTrigger | null {
  if (selectionStart !== selectionEnd) return null
  const beforeCursor = value.slice(0, selectionStart)
  const currentLineStart = beforeCursor.lastIndexOf('\n') + 1
  const currentLine = beforeCursor.slice(currentLineStart)
  const slashMatch = /^(\s*)\/([\p{L}\p{N}_:.-]*)$/u.exec(currentLine)
  if (slashMatch) {
    const slashOffset = currentLine.indexOf('/')
    return {
      kind: 'slash',
      query: slashMatch[2] ?? '',
      start: currentLineStart + slashOffset,
      end: selectionStart,
    }
  }

  const mentionMatch = /(^|[\s([{（【，。；：、\p{Script=Han}])@((?:(?:chat|conversation|对话|file|文件|agent|助手)[:：][^\n@]*)|[^\s@]*)$/iu.exec(beforeCursor)
  if (!mentionMatch) return null
  return {
    kind: 'mention',
    query: mentionMatch[2] ?? '',
    start: selectionStart - (mentionMatch[2]?.length ?? 0) - 1,
    end: selectionStart,
  }
}

type Commands = { recent?: string[]; native?: string[]; aside?: boolean }

export function commandName(text: string) {
  return /^\/([\w.:-]+)(?:\s|$)/.exec(text.trim())?.[1]?.toLowerCase()
}

export function buildComposerSuggestions(
  trigger: ComposerTrigger | null,
  catalog: AgentContextCatalog | null,
  fileResults: ProjectFileSearchItem[],
  chats: SourceChat[],
  t: Translate,
  commands: Commands = {},
): ComposerSuggestion[] {
  if (!trigger) return []
  if (trigger.kind === 'slash') return buildSlashSuggestions(trigger.query, catalog, t, commands)
  return buildMentionSuggestions(trigger.query, catalog, fileResults, chats, t)
}

function buildSlashSuggestions(
  query: string, catalog: AgentContextCatalog | null, t: Translate, commands: Commands,
): ComposerSuggestion[] {
  const group = /^(skill|more):/i.exec(query)?.[1].toLowerCase()
  const term = normalizeSuggestionQuery(group ? query.slice(group.length + 1) : query)
  const skills = (catalog?.skills ?? []).map((skill): ComposerSuggestion => ({
    id: 'slash-' + skill.path,
    kind: 'slash',
    title: [skill.title, skill.argumentHint].filter(Boolean).join(' '),
    subtitle: [formatContextScope(skill.scope, t), formatContextSource(skill.source), skill.description || skill.relativePath].join(' · '),
    insertText: skill.title + ' ',
    item: skill,
  }))
  const skillNames = new Set(skills.map(skill => commandName(skill.insertText)))
  const builtIns = getBuiltInSlashCommands(t)
    .filter(item => item.command !== 'btw' || commands.aside)
    .filter(item => !['plan', 'review'].includes(item.command) || !skillNames.has(item.command))
    .map((command): ComposerSuggestion => ({
      id: 'slash-built-in-' + command.command,
      kind: 'slash',
      title: [command.title, command.argumentHint].filter(Boolean).join(' '),
      subtitle: command.description,
      insertText: command.title + ' ',
      item: command,
    }))
  const known = new Set([...builtIns, ...skills].map(row => commandName(row.insertText)))
  const native: ComposerSuggestion[] = []
  for (const entry of commands.native ?? []) {
    const command = entry.trim().replace(/^\//, '')
    if (!/^[\p{L}\p{N}_][\p{L}\p{N}_.:-]{0,100}$/u.test(command)
      || known.has(command.toLowerCase()) || (!commands.aside && command.toLowerCase() === 'btw')) continue
    known.add(command.toLowerCase())
    native.push({
      id: 'native-' + command, kind: 'native', title: '/' + command,
      subtitle: t('chat.nativeCommand'), insertText: '/' + command + ' ',
    })
  }
  const all = [...builtIns, ...skills, ...native]
  if (!group && !term) {
    const recent: ComposerSuggestion[] = []
    for (const name of commands.recent ?? []) {
      const match = all.find(row => commandName(row.insertText) === name)
      if (match && recent.length < 2) recent.push({ ...match, subtitle: t('chat.recentCommand') + ' · ' + match.subtitle })
    }
    const used = new Set(recent.map(hit => hit.insertText))
    const top = builtIns.filter(item => !used.has(item.insertText))
    const rows = [...recent, ...top].slice(0, 5)
    if (skills.length) rows.push({
      kind: 'category', id: 'skills', title: t('chat.mySkills'), subtitle: String(skills.length) + ' ›', insertText: '/skill:',
    })
    rows.push({ kind: 'category', id: 'more', title: t('chat.moreCommands'), subtitle: '›', insertText: '/more:' })
    return rows
  }
  const candidates = group === 'skill' ? skills : group === 'more' ? [...builtIns, ...native] : all
  const rank = (item: ComposerSuggestion) => {
    const command = normalizeSuggestionQuery(item.insertText.slice(1))
    return command === term ? 0 : command.startsWith(term) ? 1 : 2
  }
  return candidates
    .filter(item => matchesSuggestion(term, item.title, item.subtitle, item.insertText))
    .sort((a,b) => rank(a) - rank(b))
    .slice(0, MAX_COMPOSER_SUGGESTIONS)
}

function buildMentionSuggestions(
  query: string,
  catalog: AgentContextCatalog | null,
  fileResults: ProjectFileSearchItem[],
  chats: SourceChat[],
  t: (path: string, vars?: Record<string, string | number>) => string,
): ComposerSuggestion[] {
  const { filter, term } = mentionQuery(query)
  const normalizedQuery = normalizeSuggestionQuery(term.replace(/^agent-/, ''))
  const files: ComposerSuggestion[] = fileResults.map((file) => ({
    id: `file-${file.folderId ?? ''}-${file.path}`,
    kind: 'file',
    title: file.type === 'directory' ? `${sourcePath(file)}/` : sourcePath(file),
    subtitle: file.type === 'directory' ? t('chat.mentionFileTypeDir') : t('chat.mentionFileTypeFile'),
    insertText: `${formatFileMention(sourcePath(file), file.type)} `,
    item: file,
  }))

  const agents: ComposerSuggestion[] = (catalog?.agents ?? [])
    .filter(agent => matchesSuggestion(normalizedQuery, agent.name, agent.description, agent.relativePath))
    .map((agent) => ({
    id: `agent-${agent.path}`,
    kind: 'agent',
    title: `@agent-${agent.name}`,
    subtitle: `${formatContextScope(agent.scope, t)} · ${formatContextSource(agent.source)} · ${agent.description || agent.relativePath}`,
    insertText: `@agent-${agent.name} `,
    item: agent,
  }))

  const history: ComposerSuggestion[] = chats.map(item => ({
    id: 'history-' + item.key,
    kind: 'chat',
    title: item.title || t('thread.newThreadTitle'),
    subtitle: [item.current ? t('chat.chatCurrent') : item.threadId ? t('chat.chatOther') : t('chat.chatNative'), item.project, item.tool].filter(Boolean).join(' · '),
    item, insertText: '',
  }))
  if (filter === 'agent') return agents.slice(0, MAX_COMPOSER_SUGGESTIONS)
  if (filter === 'file') return files.slice(0, MAX_COMPOSER_SUGGESTIONS)
  // Reserve space for a cross-project result even when a large local project
  // has many matches. A typed file query should still put its best match first.
  const current = history.filter(hit => hit.kind === 'chat' && hit.item.current)
  const others = history.filter(hit => hit.kind === 'chat' && !hit.item.current)
  const ranked = [...current.slice(0, 2), ...others.slice(0, 1), ...current.slice(2), ...others.slice(1)]
  if (filter === 'chat') return ranked.slice(0, MAX_COMPOSER_SUGGESTIONS)
  if (!term) {
    const categories: ComposerSuggestion[] = ['file', 'chat', ...(agents.length ? ['agent'] : [])].map(kind => ({
      id: kind, kind: 'category', title: t(`chat.mention_${kind}`), subtitle: '@' + kind + ':', insertText: '@' + kind + ':',
    }))
    return [...categories, ...ranked.slice(0, 4)]
  }
  return [...files.slice(0,2), ...ranked.slice(0,3), ...agents.slice(0,1),
    ...files.slice(2), ...ranked.slice(3), ...agents.slice(1)].slice(0, MAX_COMPOSER_SUGGESTIONS)
}

function matchesSuggestion(query: string, ...values: string[]): boolean {
  if (!query) return true
  return values.some((value) => normalizeSuggestionQuery(value).includes(query))
}

function normalizeSuggestionQuery(value: string): string {
  return value.trim().toLowerCase()
}

export function isComposerSuggestionAlreadyApplied(
  value: string,
  trigger: ComposerTrigger,
  suggestion: ComposerSuggestion,
): boolean {
  const currentToken = value.slice(trigger.start, trigger.end).trim()
  const insertedToken = suggestion.insertText.trim()
  return (suggestion.kind === 'slash' || suggestion.kind === 'native' || suggestion.kind === 'agent') && currentToken.length > 0 && currentToken === insertedToken
}

function formatFileMention(relativePath: string, type: ProjectFileSearchItem['type']): string {
  const mentionPath = type === 'directory' ? `${relativePath.replace(/\/+$/u, '')}/` : relativePath
  if (!/[\s"']/u.test(mentionPath)) return `@${mentionPath}`
  return `@"${mentionPath.replace(/"/g, '\\"')}"`
}

function formatContextScope(scope: 'user' | 'project', t: (path: string, vars?: Record<string, string | number>) => string): string {
  return scope === 'user' ? t('chat.scopeUser') : t('chat.scopeProject')
}

function formatContextSource(source: AgentContextSource): string {
  if (source === 'claude') return '.claude'
  return '.agents'
}
