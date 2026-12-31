/**
 * App-level search modal for project files, message history, chats, tasks, and skills.
 */

import { one, sameName, useVoiceState, useWorkspaceVoice, voiceEdit, voiceNumber, voicePlan } from '../multimodal/workspace-voice'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import type { AgentContextSlashItem, AgentKnowledgeSearchItem, ChatHistorySearchItem, ProjectFileSearchItem } from '../claude-chat-types'
import { conversationSource } from './bots/navigation'
import { useLabels } from './collaboration/labels'
import { workspaceDestination } from './sidebar-navigation'
import { isInternalHome } from '../bot-profiles'
import type { MemoryTarget } from '../memory-contract'
import { useBots } from './bots/BotWorkspace'
import { useCopy } from './memory/common'
import { useMemoryLookup, type MemorySource } from './memory/useMemoryLookup'
import { IconInline } from '../icon-inline'
import { useI18n } from '../i18n/i18n'
import { fileDirectoryScope, fileProjectKey, searchFileProjects, type FileDirectoryScope, type FileSearchPage, type ScopedFileItem } from './app-file-search'
import { sourcePath } from '../project-folder-files'
import { workspaceMedia } from '../workspace-media'
import { threadChatStore } from './chat/thread-chat-state-store'
import '../styles/app-search.css'
import type {
  AppSearchHighlightRange,
  AppSearchResult,
  AppSearchResultKind,
  AppSearchScope,
  ProjectSkillRunRequest,
  ThreadRunState,
  WorkspaceProject,
  ThreadMetadata,
} from './types'

const MAX_SECTION_RESULTS = 8
const FILE_SEARCH_DEBOUNCE_MS = 90
const MESSAGE_SEARCH_DEBOUNCE_MS = 120

type AppSearchModalProps = {
  activeProject: WorkspaceProject
  projects: WorkspaceProject[]
  threads: ThreadMetadata[]
  projectSkills: AgentContextSlashItem[]
  threadRunStates: Record<string, ThreadRunState>
  initialScope: AppSearchScope
  scopeRevision?: number
  initialQuery?: string
  onClose: () => void
  onOpenFile: (item: ProjectFileSearchItem, projectId?: string, findQuery?: string) => void
  onOpenMemory: (target: MemoryTarget) => void
  onRunProjectSkill: (projectId: string, skill: ProjectSkillRunRequest) => void
  onAskKnowledge: (item: AgentKnowledgeSearchItem) => void
  onInsertKnowledgeContext: (item: AgentKnowledgeSearchItem) => void
  onSelectMessage: (threadId: string, itemId?: string) => void
  onSelectThread: (threadId: string) => void
  onOpenRuntimeDevelopmentThread?: (threadId: string) => Promise<boolean>
  onOpenProjectInterface?: () => void
  onOpenSideChat?: () => void
}

type SearchHit =
  | (AppSearchResult & { kind: 'memory'; note: MemoryTarget })
  | (AppSearchResult & { kind: 'command'; destination: 'btw' | 'runtime' })
  | (AppSearchResult & {
      kind: 'directory' | 'file'
      file: ProjectFileSearchItem
    })
  | (AppSearchResult & {
      kind: 'chat' | 'task'
      thread: ThreadMetadata
    })
  | (AppSearchResult & {
      kind: 'message'
      message: ChatHistorySearchItem
    })
  | (AppSearchResult & {
      kind: 'agent' | 'command' | 'home-plugin' | 'memory'
      knowledge: AgentKnowledgeSearchItem
    })
  | (AppSearchResult & {
      kind: 'skill'
      knowledge: AgentKnowledgeSearchItem
    })
  | (AppSearchResult & {
      kind: 'task'
      knowledge: AgentKnowledgeSearchItem
    })
  | (AppSearchResult & {
      kind: 'skill'
      skill: AgentContextSlashItem
    })

type SearchSection = {
  key: AppSearchResultKind | 'files-loading' | 'messages-loading' | 'memory-status'
  title: string
  items: SearchHit[]
  state?: 'empty' | 'error' | 'loading'
  message?: string
}

type TextMatch = {
  score: number
  ranges: Array<[number, number]>
}

type SearchProjectScope = 'all' | 'current'
type SearchRecentFilter = '30d' | '7d' | 'all'

export function AppSearchModal({
  activeProject,
  projects,
  threads,
  projectSkills,
  threadRunStates,
  initialScope,
  scopeRevision,
  initialQuery = '',
  onClose,
  onOpenFile,
  onOpenMemory,
  onRunProjectSkill,
  onAskKnowledge,
  onInsertKnowledgeContext,
  onSelectMessage,
  onSelectThread,
  onOpenRuntimeDevelopmentThread,
  onOpenProjectInterface,
  onOpenSideChat,
}: AppSearchModalProps) {
  const { locale, t } = useI18n()
  const { tr, label } = useCopy()
  const bots = useBots()
  const [selectedSource, setSource] = useState<MemorySource>('project')
  const actionLabel = useLabels()
  const [scope, setScope] = useState<AppSearchScope>(initialScope)
  const [query, setQuery] = useState(initialQuery)
  const [filePage, setFilePage] = useState<FileSearchPage & { key: string }>()
  const [fileRetry, setFileRetry] = useState(0)
  const [findRequest, setFindRequest] = useState<{
    term: string
    from: AppSearchScope
    folders: Array<{ directory: FileDirectoryScope; previousQuery: string }>
  }>()
  const [messageItems, setMessageItems] = useState<ChatHistorySearchItem[]>([])
  const [messageLoading, setMessageLoading] = useState(false)
  const [messageError, setMessageError] = useState('')
  const [knowledgeItems, setKnowledgeItems] = useState<AgentKnowledgeSearchItem[]>([])
  const [knowledgeKey, setKnowledgeKey] = useState('')
  const [knowledgeLoading, setKnowledgeLoading] = useState(false)
  const [knowledgeError, setKnowledgeError] = useState('')
  const [includeArchived, setIncludeArchived] = useState(false)
  const [projectScope, setProjectScope] = useState<SearchProjectScope>('current')
  const [recentFilter, setRecentFilter] = useState<SearchRecentFilter>('all')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const trimmedQuery = query.trim()
  const memorySource = scope === 'memory' ? selectedSource : 'project'
  const memoryScopeLabel = memorySource === 'personal' ? tr('个人笔记', 'Personal notes')
    : memorySource === 'bot' ? tr('指定 Bot 的记忆', 'A specific bot’s memory') : ''
  const fileScope = scope === 'all' || scope === 'files'
  const shouldSearchFiles = fileScope && (trimmedQuery.length > 0 || Boolean(findRequest))
  const shouldSearchMessages = (scope === 'all' || scope === 'messages') && trimmedQuery.length > 0
  const shouldSearchKnowledge =
    (scope === 'all' || (scope === 'memory' && memorySource === 'project') || scope === 'skills' || scope === 'tasks') && trimmedQuery.length > 0
  const targetProjects = useMemo(() => (projectScope === 'all' ? projects : [activeProject]), [activeProject, projectScope, projects])
  const targetProjectKey = useMemo(() => targetProjects.map((project) => `${project.id}:${project.path}`).join('\n'), [targetProjects])
  const currentFolder = findRequest?.folders[findRequest.folders.length - 1]
  const directory = currentFolder?.directory
  const scopeLabel = directory?.label ?? (memoryScopeLabel || (projectScope === 'all' ? t('search.projectScope.all') : activeProject.name))
  const placeholder = t(scope === 'files' ? 'search.filePlaceholder' : 'search.placeholder', { project: scopeLabel })
  // 按项目绑定与查询词验证结果，切换范围的首帧也不能操作上一轮的命中。
  const fileRequestKey = shouldSearchFiles
    ? JSON.stringify([projectScope, targetProjects.map(p => [p.name, fileProjectKey(p)]), directory, trimmedQuery, fileRetry])
    : ''
  const visibleFiles = filePage?.key === fileRequestKey ? filePage : undefined
  const fileLoading = shouldSearchFiles && !visibleFiles
  const fileError = visibleFiles?.incomplete.length
    ? t('search.incompleteFiles', { projects: visibleFiles.incomplete.join(locale === 'zh' ? '、' : ', ') })
    : ''
  const recentDays = recentFilter === '7d' ? 7 : recentFilter === '30d' ? 30 : undefined
  const currentKnowledgeKey = JSON.stringify([scope, targetProjectKey, trimmedQuery, recentDays])
  const lookup = useMemoryLookup(memorySource, targetProjects,
    scope === 'memory' || scope === 'all' ? trimmedQuery : '', includeArchived, recentDays)

  // An explicit request can repeat the original scope after a manual tab switch.
  // Keep any typed query when the new request only names a scope.
  useEffect(() => {
    setScope(initialScope)
    setFindRequest(undefined)
  }, [initialScope, scopeRevision])

  useEffect(() => {
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
  }, [])

  const leaveFilePicker = () => {
    if (!findRequest) return
    setQuery(findRequest.term)
    setScope(findRequest.from)
    setFindRequest(undefined)
    inputRef.current?.focus()
  }

  const backFromFilePicker = () => {
    if (!findRequest || !currentFolder) return leaveFilePicker()
    setQuery(currentFolder.previousQuery)
    setFindRequest({ ...findRequest, folders: findRequest.folders.slice(0, -1) })
    inputRef.current?.focus()
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || document.querySelector('.workspace-file-menu')) return
      event.preventDefault()
      event.stopPropagation()
      if (findRequest) backFromFilePicker()
      else onClose()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [findRequest, onClose])

  useEffect(() => {
    setFilePage(undefined)
    if (!fileRequestKey) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void searchFileProjects(targetProjects, trimmedQuery, controller.signal, undefined, directory).then(page => {
        if (page && !controller.signal.aborted) setFilePage({ ...page, key: fileRequestKey })
      })
    }, FILE_SEARCH_DEBOUNCE_MS)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [fileRequestKey])

  useEffect(() => {
    if (!shouldSearchMessages) {
      setMessageItems([])
      setMessageLoading(false)
      setMessageError('')
      return
    }

    const searchChatHistory = window.desktop?.searchChatHistory
    if (!searchChatHistory) {
      setMessageItems([])
      setMessageLoading(false)
      setMessageError(t('search.messageSearchUnavailable'))
      return
    }

    let cancelled = false
    setMessageLoading(true)
    setMessageError('')

    const timer = window.setTimeout(() => {
      searchChatHistory(projectScope === 'all' ? '' : activeProject.id, trimmedQuery, { includeArchived, limit: MAX_SECTION_RESULTS * 3 })
        .then((result) => {
          if (cancelled) return
          setMessageItems(result.ok ? result.items : [])
          setMessageError(result.ok ? '' : result.message)
        })
        .catch((error) => {
          if (cancelled) return
          setMessageItems([])
          setMessageError(error instanceof Error ? error.message : t('search.messageSearchFailed'))
        })
        .finally(() => {
          if (!cancelled) setMessageLoading(false)
        })
    }, MESSAGE_SEARCH_DEBOUNCE_MS)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [activeProject.id, includeArchived, projectScope, shouldSearchMessages, t, trimmedQuery])

  useEffect(() => {
    if (!shouldSearchKnowledge) {
      setKnowledgeItems([])
      setKnowledgeLoading(false)
      setKnowledgeError('')
      return
    }

    const searchAgentKnowledge = window.desktop?.searchAgentKnowledge
    if (!searchAgentKnowledge) {
      setKnowledgeItems([])
      setKnowledgeLoading(false)
      setKnowledgeError(t('search.knowledgeSearchUnavailable'))
      return
    }

    let cancelled = false
    setKnowledgeItems([])
    setKnowledgeLoading(true)
    setKnowledgeError('')

    const kinds =
      scope === 'memory'
        ? (['memory'] as const)
        : scope === 'skills'
          ? (['skill', 'command', 'agent'] as const)
          : scope === 'tasks'
            ? (['task', 'home-plugin'] as const)
            : undefined

    const timer = window.setTimeout(() => {
      searchAgentKnowledge(
        targetProjects.filter(p => !p.pathMissing && !isInternalHome(p.id))
          .map((project) => ({ id: project.id, name: project.name, path: project.path })),
        trimmedQuery,
        { kinds: kinds ? [...kinds] : undefined, limit: MAX_SECTION_RESULTS * 4, recentDays },
      )
        .then((result) => {
          if (cancelled) return
          setKnowledgeKey(currentKnowledgeKey)
          setKnowledgeItems(result.ok ? result.items : [])
          setKnowledgeError(result.ok ? '' : result.message)
        })
        .catch((error) => {
          if (cancelled) return
          setKnowledgeItems([])
          setKnowledgeError(error instanceof Error ? error.message : t('search.knowledgeSearchFailed'))
        })
        .finally(() => {
          if (!cancelled) setKnowledgeLoading(false)
        })
    }, MESSAGE_SEARCH_DEBOUNCE_MS)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [recentDays, scope, shouldSearchKnowledge, t, targetProjectKey, targetProjects, trimmedQuery])

  const threadHits = useMemo(
    () => buildThreadHits({ activeProject, includeArchived, locale, projectScope, projects, query: trimmedQuery, recentDays, t, threadRunStates, threads }),
    [activeProject, includeArchived, locale, projectScope, projects, recentDays, trimmedQuery, t, threadRunStates, threads],
  )
  const skillHits = useMemo(
    () => buildSkillHits({ activeProject, projectSkills, query: trimmedQuery, t }),
    [activeProject, projectSkills, trimmedQuery, t],
  )
  const fileHits = useMemo(
    () => buildFileHits(visibleFiles?.items ?? [], trimmedQuery, Boolean(findRequest)),
    [visibleFiles, trimmedQuery, findRequest],
  )
  const messageHits = useMemo(
    () => buildMessageHits({ activeProject, locale, messageItems, threads, projectScope, query: trimmedQuery, recentDays, t }),
    [activeProject, locale, messageItems, threads, projectScope, recentDays, trimmedQuery, t],
  )
  const knowledgeHits = useMemo(
    () => knowledgeKey === currentKnowledgeKey && shouldSearchKnowledge
      ? buildKnowledgeHits({ activeProject, knowledgeItems, locale, projectScope, query: trimmedQuery, t })
      : [],
    [activeProject, currentKnowledgeKey, knowledgeItems, knowledgeKey, locale, projectScope, shouldSearchKnowledge, trimmedQuery, t],
  )

  const memoryHits = useMemo((): SearchHit[] => {
    const hits: SearchHit[] = []
    if (memorySource === 'bot') return hits
    const seen = new Set<string>()
    for (const note of lookup.matches.items) {
      const project = targetProjects.find(p => p.id === note.scopeId && !p.pathMissing && !isInternalHome(p.id))
      if (memorySource === 'personal' ? !!note.scopeId : !project) continue
      const title = note.title
      const subtitle = [project?.name || label('bank'), label(note.kind), note.archived && label('archived'),
        formatRelativeTime(note.updatedAt, locale, t), compactText(note.snippet, 140)].filter(Boolean).join(' · ')
      const titleMatch = scoreText(title, trimmedQuery)
      const subtitleMatch = scoreText(subtitle, trimmedQuery)
      hits.push({
        id: `bank:${note.scopeId ?? ''}:${note.id}`, kind: 'memory', projectId: note.scopeId ?? '',
        title, subtitle, updatedAt: note.updatedAt, score: titleMatch.score + subtitleMatch.score * 0.3,
        highlights: buildHighlights(titleMatch, subtitleMatch),
        note: { id: note.id, scopeId: note.scopeId, archived: note.archived },
      })
      if (project) seen.add(`${project.id}/memory/entries/${note.id}.md`)
    }
    // 项目共享记录可能同时出现在文件和长期记忆中，优先打开原记录。
    if (memorySource === 'project' && shouldSearchKnowledge) {
      for (const hit of knowledgeHits) {
        if (hit.kind !== 'memory' || !('knowledge' in hit)) continue
        if (!seen.has(`${hit.projectId}/${hit.knowledge.relativePath}`)) hits.push(hit)
      }
    }
    return hits
  }, [knowledgeHits, label, locale, lookup.matches, memorySource, shouldSearchKnowledge, t, targetProjects, trimmedQuery])
  const memoryError = [
    shouldSearchKnowledge && knowledgeError,
    lookup.failed && tr('长期记忆读取失败。请在记忆页重试。', 'Could not read long-term memory. Retry on the Memory page.'),
    lookup.matches.partial && tr('部分长期记忆未载入。', 'Some long-term entries could not be loaded.'),
  ].filter(Boolean).join(' ')
  const memoryHint = memorySource === 'bot'
    ? bots
      ? tr('未搜索 Bot 私有记忆。请在独立管理页选择 Bot 和项目。', 'Bot memories were not searched. Choose a bot and project in the manager.')
      : tr('未搜索 Bot 私有记忆。请从主窗口打开 Bot 管理。', 'Bot memories were not searched. Open Bot manager in the main window.')
    : memorySource === 'personal'
      ? (trimmedQuery ? tr('个人笔记中没有匹配结果', 'No matching personal notes') : tr('输入标题、正文或标签', 'Enter a title, text or label'))
      : trimmedQuery ? t('search.noMemoryResults') : t('search.typeForMemory')

  const contentSections = useMemo(
    () =>
      buildSections({
        fileError,
        fileHits,
        fileLoading,
        messageError,
        messageHits,
        messageLoading,
        memoryError,
        memoryHint,
        memoryHits,
        memoryTitle: memoryScopeLabel || t('search.section.memory'),
        knowledgeHits,
        memoryLoading: lookup.loading || (shouldSearchKnowledge && knowledgeLoading),
        query: trimmedQuery || directory?.prefix || '',
        scope,
        scopeLabel,
        skillHits,
        t,
        threadHits,
      }),
    [
      fileError,
      fileHits,
      fileLoading,
      memoryError,
      memoryHint,
      memoryHits,
      memoryScopeLabel,
      lookup.loading,
      shouldSearchKnowledge,
      knowledgeHits,
      knowledgeLoading,
      messageError,
      messageHits,
      messageLoading,
      directory,
      scope,
      scopeLabel,
      skillHits,
      t,
      threadHits,
      trimmedQuery,
    ],
  )

  const destination = workspaceDestination(trimmedQuery, scope, !!onOpenSideChat, !!onOpenProjectInterface)
  const sideChatTitle = actionLabel('btw')
  const sections = useMemo<SearchSection[]>(() => {
    if (!destination) return contentSections
    const shortcut: SearchHit = {
      id: 'navigate-' + destination, kind: 'command', destination, score: 1, projectId: activeProject.id,
      title: destination === 'btw' ? sideChatTitle : t('runtime.projectRuntime'),
      subtitle: activeProject.name + ' · ' + (destination === 'btw' ? '/btw' : 'Runtime'),
    }
    return [{ key: 'command', title: t('search.navigation'), items: [shortcut] }, ...contentSections]
  }, [activeProject.id, activeProject.name, contentSections, destination, sideChatTitle, t])
  const flatHits = useMemo(() => sections.flatMap((section) => section.items), [sections])
  const activeHit = flatHits[activeIndex] ?? null

  useEffect(() => {
    setActiveIndex(flatHits.length > 0 ? 0 : -1)
  }, [flatHits.length, scope, projectScope, directory, trimmedQuery])

  useEffect(() => {
    if (activeIndex < 0) return
    const node = listRef.current?.querySelector<HTMLElement>(`[data-search-index="${activeIndex}"]`)
    node?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  const selectHit = (hit: SearchHit | null) => {
    if (!hit) return
    if ('note' in hit) {
      onOpenMemory(hit.note)
      onClose()
      return
    }
    if ('destination' in hit) {
      if (hit.destination !== destination || hit.projectId !== activeProject.id) return
      onClose()
      if (hit.destination === 'btw') onOpenSideChat?.()
      else onOpenProjectInterface?.()
      return
    }
    if (hit.kind === 'file' || hit.kind === 'directory') {
      if (findRequest && hit.kind === 'directory') {
        const owner = targetProjects.find(project => project.id === hit.projectId)
        if (!owner) return
        const entry = { directory: fileDirectoryScope(owner, hit.file), previousQuery: query }
        setFindRequest({ ...findRequest, folders: [...findRequest.folders, entry] })
        setQuery('')
        inputRef.current?.focus()
        return
      }
      onOpenFile(hit.file, hit.projectId, findRequest?.term)
      onClose()
      return
    }
    if ((hit.kind === 'chat' || hit.kind === 'task') && 'thread' in hit) {
      onSelectThread(hit.thread.id)
      onClose()
      return
    }
    if (hit.kind === 'message') {
      if (hit.message.metadata.scopeKind === 'runtime-development') {
        void onOpenRuntimeDevelopmentThread?.(hit.message.threadId)?.catch(() => false)
        onClose()
        return
      }
      onSelectMessage(hit.message.threadId, hit.message.itemId)
      onClose()
      return
    }
    if ('knowledge' in hit) {
      if (hit.kind === 'memory' && hit.knowledge.path) {
        onOpenFile({
          label: hit.knowledge.relativePath?.split('/').pop() || hit.knowledge.title,
          path: hit.knowledge.path,
          relativePath: hit.knowledge.relativePath ?? hit.knowledge.path,
          type: 'file',
        }, hit.projectId)
        onClose()
        return
      }
      if ((hit.kind === 'skill' || hit.kind === 'command') && hit.knowledge.command && hit.knowledge.path) {
        onRunProjectSkill(hit.knowledge.projectId, {
          title: hit.knowledge.title,
          command: hit.knowledge.command,
          description: hit.knowledge.snippet || hit.knowledge.subtitle,
          path: hit.knowledge.path,
          relativePath: hit.knowledge.relativePath ?? hit.knowledge.path,
        })
        onClose()
        return
      }
      if ((hit.kind === 'task' || hit.kind === 'home-plugin') && hit.knowledge.threadId) {
        onSelectThread(hit.knowledge.threadId)
        onClose()
        return
      }
      if (hit.kind === 'agent') {
        onInsertKnowledgeContext(hit.knowledge)
        onClose()
        return
      }
      onAskKnowledge(hit.knowledge)
      onClose()
      return
    }
    if (hit.kind === 'skill') {
      onRunProjectSkill(activeProject.id, {
        title: hit.skill.title,
        command: hit.skill.command,
        description: hit.skill.description,
        path: hit.skill.path,
        relativePath: hit.skill.relativePath,
      })
      onClose()
    }
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (flatHits.length > 0) setActiveIndex((current) => (current < 0 ? 0 : (current + 1) % flatHits.length))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (flatHits.length > 0) setActiveIndex((current) => (current < 0 ? flatHits.length - 1 : (current - 1 + flatHits.length) % flatHits.length))
      return
    }
    if (event.key === 'Home') {
      event.preventDefault()
      if (flatHits.length > 0) setActiveIndex(0)
      return
    }
    if (event.key === 'End') {
      event.preventDefault()
      if (flatHits.length > 0) setActiveIndex(flatHits.length - 1)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      selectHit(activeHit)
    }
  }

  const pickSearchFile = () => {
    setFindRequest({ term: trimmedQuery, from: scope, folders: [] })
    setScope('files')
    setQuery('')
    inputRef.current?.focus()
  }
  const searchView = useVoiceState({ scope, query, projectScope, includeArchived, findRequest, directory,
    recentFilter, fileRetry, visibleFiles, fileError, fileLoading, messageLoading, knowledgeLoading })
  const sameQuery = (term?: string) => !term || term === trimmedQuery
  useWorkspaceVoice([scope, trimmedQuery, targetProjectKey, recentFilter, includeArchived, directory, findRequest?.term,
    flatHits.map(hit => [hit.id, hit.path])], {
    allProjects: ([term]) => memorySource === 'project' && sameQuery(term) &&
      voiceEdit([scope, trimmedQuery], () => {
        if (findRequest && directory) setFindRequest({ ...findRequest, folders: [] })
        setProjectScope('all')
      }, () => searchView.current.projectScope === 'all' && !searchView.current.directory && searchView.current.query === query),
    includeArchived: ([term, taskRecord]) => memorySource !== 'bot' && (!taskRecord || scope === 'tasks') && sameQuery(term) &&
      voiceEdit([scope, trimmedQuery], () => setIncludeArchived(true), () => searchView.current.includeArchived && searchView.current.query === query),
    recentTasks: ([days, term]) => {
      const n = voiceNumber(days)
      const range = n === 7 ? '7d' : n === 30 ? '30d' : undefined
      if (!range || findRequest) return
      return voiceEdit([range, term], () => { setScope('tasks'); setQuery(term); setRecentFilter(range) },
        () => searchView.current.scope === 'tasks' && searchView.current.query === term && searchView.current.recentFilter === range)
    },
    searchHit: ([n]) => {
      const hit = flatHits[voiceNumber(n) - 1]
      if (messageLoading || !hit || hit.kind !== 'message' || !hit.message.itemId || hit.message.metadata.scopeKind === 'runtime-development') return
      const itemId = hit.message.itemId
      return voiceEdit([hit.id, hit.message.threadId, itemId], () => selectHit(hit), () =>
        Array.from(document.querySelectorAll<HTMLElement>('.is-search-highlight')).some(node => node.dataset.transcriptItemId === itemId))
    },
    searchDev: ([name]) => {
      if (messageLoading || !onOpenRuntimeDevelopmentThread) return
      const hit = one(flatHits, h => h.kind === 'message' && h.message.metadata.scopeKind === 'runtime-development' && sameName(h.title, name))
      if (hit?.kind !== 'message') return
      return voicePlan([hit.id, hit.message.threadId], async () => {
        const ok = await onOpenRuntimeDevelopmentThread(hit.message.threadId)
        if (ok) onClose()
        return ok
      }, hit.title)
    },
    pickSearchFile: ([term]) => fileScope && !findRequest && sameQuery(term) && voiceEdit(term, pickSearchFile,
      () => searchView.current.findRequest?.term === term && searchView.current.query === '' && !searchView.current.fileLoading),
    pickDirectory: ([name]) => {
      if (!findRequest || fileLoading) return
      const hit = one(flatHits, h => h.kind === 'directory' && (sameName(h.file.label, name) || sameName(h.file.relativePath, name)))
      if (hit?.kind !== 'directory') return
      return voiceEdit(hit.id, () => selectHit(hit), () => searchView.current.directory !== directory &&
        searchView.current.findRequest?.term === findRequest.term && !searchView.current.fileLoading)
    },
    repeatSearch: ([term]) => fileScope && !fileLoading && sameQuery(term) && voiceEdit(fileRequestKey,
      () => setFileRetry(n => n + 1), () => searchView.current.fileRetry > fileRetry && !!searchView.current.visibleFiles &&
        !searchView.current.fileError && searchView.current.query === query && searchView.current.projectScope === projectScope),
  }, inputRef)

  let runningIndex = 0

  return (
    <div className="app-search-overlay" onMouseDown={(event) => event.currentTarget === event.target && onClose()}>
      <section className="app-search-panel" role="dialog" aria-modal="true" aria-labelledby="app-search-title" data-search-scope={scope} onMouseDown={(event) => event.stopPropagation()}>
        <h2 className="sr-only" id="app-search-title">
          {placeholder}
        </h2>
        <header className="app-search-header">
          <div className="app-search-input-shell">
            <IconInline name="search" className="app-search-input-icon" />
            <label className="sr-only" htmlFor="app-search-input">
              {placeholder}
            </label>
            <input
              ref={inputRef}
              id="app-search-input"
              type="search"
              value={query}
              placeholder={placeholder}
              data-mm-label={placeholder}
              data-mm-aliases={t('search.open')}
              data-mm-sensitive={scope === 'memory' || undefined}
              data-mm-exposure={scope === 'memory' ? undefined : 'value'}
              aria-controls="app-search-results"
              aria-activedescendant={activeHit ? `app-search-result-${activeIndex}` : undefined}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={handleKeyDown}
            />
            <button
              type="button"
              className="btn btn-toolbar app-search-close"
              aria-label={t('search.close')}
              data-mm-label={t('search.close')}
              onClick={onClose}
            >
              <IconInline name="x" />
            </button>
          </div>
          <nav className="app-search-scopes" aria-label={t('search.scopeAria')}>
            {(['all', 'files', 'messages', 'memory', 'chats', 'skills', 'tasks'] as const).map((item) => (
              <button
                key={item}
                type="button"
                className={`app-search-scope${scope === item ? ' is-active' : ''}`}
                aria-pressed={scope === item}
                data-mm-label={t(`search.scope.${item}`)}
                data-mm-aliases={t('search.scopeAria')}
                onClick={() => {
                  if (findRequest && item !== 'files') leaveFilePicker()
                  setScope(item)
                }}
              >
                {t(`search.scope.${item}`)}
              </button>
            ))}
          </nav>
          <div className="app-search-options" aria-label={t('search.filtersAria')}>
            {scope === 'memory' && <label className="app-search-select">
              <span>{tr('来源', 'Source')}</span>
              <select value={memorySource} data-testid="search-memory-source"
                data-mm-label={tr('记忆来源', 'Memory source')}
                onChange={event => setSource(event.currentTarget.value as MemorySource)}>
                <option value="project">{tr('项目记忆', 'Project memory')}</option>
                <option value="personal">{tr('个人笔记', 'Personal notes')}</option>
                <option value="bot">{tr('指定 Bot', 'Specific bot')}</option>
              </select>
            </label>}
            {memorySource === 'project' && <label className="app-search-select">
              <span>{t('search.projectScope.label')}</span>
              <select
                value={directory ? 'directory' : projectScope}
                title={directory?.label}
                data-mm-label={t('search.projectScope.label')}
                data-mm-aliases={t('search.filtersAria')}
                data-mm-exposure="value"
                onChange={(event) => {
                  if (findRequest && directory) setFindRequest({ ...findRequest, folders: [] })
                  setProjectScope(event.currentTarget.value as SearchProjectScope)
                }}
              >
                {directory && <option value="directory" disabled>{directory.label}</option>}
                <option value="current">{t('search.projectScope.current')} · {activeProject.name}</option>
                <option value="all">{t('search.projectScope.all')}</option>
              </select>
            </label>}
            {memorySource !== 'bot' && <>
            <label className="app-search-select">
              <span>{t('search.recent.label')}</span>
              <select
                value={recentFilter}
                data-mm-label={t('search.recent.label')}
                data-mm-aliases={t('search.filtersAria')}
                data-mm-exposure="value"
                onChange={(event) => setRecentFilter(event.currentTarget.value as SearchRecentFilter)}
              >
                <option value="all">{t('search.recent.all')}</option>
                <option value="7d">{t('search.recent.7d')}</option>
                <option value="30d">{t('search.recent.30d')}</option>
              </select>
            </label>
            <label className="app-search-option">
              <input
                type="checkbox"
                checked={includeArchived}
                data-mm-label={t('search.includeArchived')}
                data-mm-aliases={t('search.filtersAria')}
                data-mm-exposure="value"
                onChange={(event) => setIncludeArchived(event.currentTarget.checked)}
              />
              <span>{t('search.includeArchived')}</span>
            </label>
            </>}
            {scope === 'memory' && bots && <button className="btn btn-ghost btn-compact" type="button"
              data-mm-label={tr('查找 Bot 记忆', 'Find bot memories')} data-testid="search-bot-memory"
              onClick={() => {
                bots.open({ initialTab: 'memory', memoryQuery: trimmedQuery })
                onClose()
              }}>
              {tr('查找 Bot 记忆', 'Find bot memories')}
            </button>}
          </div>
          {fileScope && (
            <div className="app-search-file-hint">
              {findRequest ? (
                <>
                  <span title={findRequest.term}>{findRequest.term ? t('search.chooseFileFor', { query: findRequest.term }) : t('search.chooseFile')}</span>
                  <button type="button" className="btn btn-ghost" data-mm-label={t('search.backToResults')} onClick={backFromFilePicker}>{t('search.backToResults')}</button>
                </>
              ) : (
                <>
                  <span>{t('search.fileLimits')}</span>
                  <button type="button" className="btn btn-ghost" data-mm-label={t('search.findInFile')} onClick={pickSearchFile}>{t('search.findInFile')}</button>
                </>
              )}
            </div>
          )}
          {scope === 'memory' && memorySource !== 'bot' && <small className="app-search-memory-range">
            {memorySource === 'personal'
              ? tr('仅查本机个人长期记忆，未搜索项目和 Bot。', 'Only your personal notes on this device. Projects and bots are excluded.')
              : trimmedQuery && !lookup.loading && !lookup.failed && !lookup.matches.connected
                ? tr('仅查项目记忆文件。未接入项目长期记忆，未搜索个人笔记和 Bot。', 'Only project memory files were searched. No connected long-term entries. Personal notes and bots are excluded.')
                : tr('查项目记忆文件和已接入的长期记忆，未搜索个人笔记和 Bot。', 'Project memory files and connected long-term entries only. Personal notes and bots are excluded.')}
          </small>}
        </header>

        <div ref={listRef} className="app-search-results" id="app-search-results" role="listbox" aria-label={t('search.resultsAria')}>
          {sections.length === 0 ? (
            <div className="app-search-empty" role="status">
              {t(trimmedQuery ? 'search.noResults' : 'search.empty', { project: scopeLabel })}
            </div>
          ) : (
            sections.map((section) => {
              const retry = section.key === 'file' && fileError ? (
                <button type="button" className="btn btn-ghost" data-mm-label={t('search.retryFiles')} onClick={() => setFileRetry(value => value + 1)}>{t('search.retryFiles')}</button>
              ) : null
              if (section.items.length === 0) {
                return (
                  <section className="app-search-section" key={section.key}>
                    <h2>{section.title}</h2>
                    <div className={`app-search-empty${section.state === 'error' ? ' is-error' : ''}`} role={section.state === 'error' ? 'alert' : 'status'}>
                      {section.message}
                      {retry}
                    </div>
                  </section>
                )
              }

              return (
                <section className="app-search-section" key={section.key}>
                  <h2>{section.title}</h2>
                  {section.message && <div className="app-search-empty" role="status">{section.message}{retry}</div>}
                  <div className="app-search-section-list">
                    {section.items.map((hit) => {
                      const index = runningIndex
                      runningIndex += 1
                      const isActive = index === activeIndex
                      return (
                        <button
                          key={hit.id}
                          type="button"
                          id={`app-search-result-${index}`}
                          data-search-index={index}
                          data-workspace-path={'file' in hit && hit.projectId === activeProject.id ? hit.file.path : undefined}
                          data-workspace-folder={'file' in hit ? hit.file.folderId : undefined}
                          data-directory={hit.kind === 'directory' || undefined}
                          data-mm-sensitive={'note' in hit || undefined}
                          data-mm-label={'note' in hit ? tr('查看原记录', 'View original') : hit.title}
                          data-mm-aliases={'note' in hit ? undefined : [hit.subtitle, actionLabelForHit(hit, t)].filter(Boolean).join('|')}
                          role="option"
                          aria-selected={isActive}
                          className={`app-search-result${isActive ? ' is-active' : ''}`}
                          onMouseEnter={() => setActiveIndex(index)}
                          onClick={() => selectHit(hit)}
                        >
                          <span className={`app-search-result-icon is-${hit.kind}`}>
                            <IconInline name={iconForHit(hit)} />
                          </span>
                          <span className="app-search-result-copy">
                            <span className="app-search-result-title">{highlightText(hit.title, hit.highlights, 'title')}</span>
                            {hit.subtitle ? (
                              <span className="app-search-result-subtitle" title={hit.subtitle}>{highlightText(hit.subtitle, hit.highlights, 'subtitle')}</span>
                            ) : null}
                          </span>
                          <span className="app-search-result-action">{actionLabelForHit(hit, t)}</span>
                        </button>
                      )
                    })}
                  </div>
                </section>
              )
            })
          )}
        </div>
      </section>
    </div>
  )
}

function buildSections({
  fileError,
  fileHits,
  fileLoading,
  memoryError,
  memoryHint,
  memoryHits,
  memoryTitle,
  knowledgeHits,
  memoryLoading,
  messageError,
  messageHits,
  messageLoading,
  query,
  scope,
  scopeLabel,
  skillHits,
  t,
  threadHits,
}: {
  fileError: string
  fileHits: SearchHit[]
  fileLoading: boolean
  memoryError: string
  memoryHint: string
  memoryHits: SearchHit[]
  memoryTitle: string
  knowledgeHits: SearchHit[]
  memoryLoading: boolean
  messageError: string
  messageHits: SearchHit[]
  messageLoading: boolean
  query: string
  scope: AppSearchScope
  scopeLabel: string
  skillHits: SearchHit[]
  t: (path: string, vars?: Record<string, string | number>) => string
  threadHits: SearchHit[]
}): SearchSection[] {
  const sections: SearchSection[] = []
  const chatHits = threadHits.filter((hit) => hit.kind === 'chat')
  const taskHits = threadHits.filter((hit) => hit.kind === 'task')
  const knowledgeSkillHits = knowledgeHits.filter((hit) => hit.kind === 'skill' || hit.kind === 'command' || hit.kind === 'agent')
  const knowledgeTaskHits = knowledgeHits.filter((hit) => hit.kind === 'task' || hit.kind === 'home-plugin')

  if (scope === 'all' || scope === 'files') {
    if (fileLoading) {
      sections.push({ key: 'files-loading', title: t('search.section.files'), items: [], state: 'loading', message: t('search.loading') })
    } else if (fileHits.length > 0) {
      sections.push({ key: 'file', title: t('search.section.files'), items: scope === 'files' ? fileHits : fileHits.slice(0, MAX_SECTION_RESULTS), message: fileError })
    } else if (fileError) {
      sections.push({ key: 'file', title: t('search.section.files'), items: [], state: 'error', message: fileError })
    } else if (scope === 'files') {
      sections.push({
        key: 'file',
        title: t('search.section.files'),
        items: [],
        state: 'empty',
        message: t(query ? 'search.noFileResults' : 'search.typeForFiles', { project: scopeLabel }),
      })
    }
  }

  if (scope === 'all' || scope === 'messages') {
    if (messageError) {
      sections.push({ key: 'message', title: t('search.section.messages'), items: [], state: 'error', message: messageError })
    } else if (messageLoading) {
      sections.push({ key: 'messages-loading', title: t('search.section.messages'), items: [], state: 'loading', message: t('search.loading') })
    } else if (messageHits.length > 0) {
      sections.push({ key: 'message', title: t('search.section.messages'), items: messageHits.slice(0, MAX_SECTION_RESULTS) })
    } else if (scope === 'messages') {
      sections.push({
        key: 'message',
        title: t('search.section.messages'),
        items: [],
        state: 'empty',
        message: query ? t('search.noMessageResults') : t('search.typeForMessages'),
      })
    }
  }

  if (scope === 'all' || scope === 'memory') {
    if (memoryHits.length > 0) {
      sections.push({ key: 'memory', title: memoryTitle, items: scope === 'memory' ? memoryHits : memoryHits.slice(0, MAX_SECTION_RESULTS) })
    }
    if (memoryError || memoryLoading) {
      sections.push({ key: 'memory-status', title: memoryHits.length ? '' : memoryTitle, items: [],
        state: memoryError ? 'error' : 'loading', message: memoryError || t('search.loading') })
    } else if (scope === 'memory' && !memoryHits.length) {
      sections.push({ key: 'memory', title: memoryTitle, items: [], state: 'empty', message: memoryHint })
    }
  }

  if (scope === 'all' || scope === 'chats') {
    if (chatHits.length > 0) sections.push({ key: 'chat', title: t('search.section.chats'), items: chatHits.slice(0, MAX_SECTION_RESULTS) })
    else if (scope === 'chats') sections.push({ key: 'chat', title: t('search.section.chats'), items: [], state: 'empty', message: t('search.noChatResults') })
  }

  if (scope === 'all' || scope === 'tasks') {
    const combinedTaskHits = [...taskHits, ...knowledgeTaskHits].sort(compareHits)
    if (combinedTaskHits.length > 0) sections.push({ key: 'task', title: t('search.section.tasks'), items: combinedTaskHits.slice(0, MAX_SECTION_RESULTS) })
    else if (scope === 'tasks') sections.push({ key: 'task', title: t('search.section.tasks'), items: [], state: 'empty', message: t('search.noTaskResults') })
  }

  if (scope === 'all' || scope === 'skills') {
    const combinedSkillHits = [...skillHits, ...knowledgeSkillHits].sort(compareHits)
    if (combinedSkillHits.length > 0) sections.push({ key: 'skill', title: t('search.section.skills'), items: combinedSkillHits.slice(0, MAX_SECTION_RESULTS) })
    else if (scope === 'skills') sections.push({ key: 'skill', title: t('search.section.skills'), items: [], state: 'empty', message: t('search.noSkillResults') })
  }

  return sections
}

function buildFileHits(fileItems: ScopedFileItem[], query: string, pickingText: boolean): SearchHit[] {
  return fileItems
    .filter(({ file }) => !pickingText || file.type === 'directory' || (!workspaceMedia(file.path) && !/\.(png|jpe?g|gif|webp)$/i.test(file.path)))
    .map(({ file, projectId, projectName, rank }): SearchHit => {
      const title = file.type === 'directory' ? `${file.label}/` : file.label
      const prefix = projectName + ' · '
      const titleMatch = scoreText(title, query)
      const subtitleMatch = scoreText(sourcePath(file), query)
      subtitleMatch.ranges = subtitleMatch.ranges.map(([start, end]) => [start + prefix.length, end + prefix.length])
      return {
        id: JSON.stringify(['file', projectId, file.folderId, file.relativePath]),
        kind: file.type,
        projectId,
        title,
        subtitle: prefix + sourcePath(file),
        path: file.path,
        score: titleMatch.score * 1.4 + subtitleMatch.score + Math.max(0, 24 - rank),
        highlights: buildHighlights(titleMatch, subtitleMatch),
        file,
      }
    })
    .sort(compareHits)
}

function buildThreadHits({
  activeProject,
  includeArchived,
  locale,
  projectScope,
  projects,
  query,
  recentDays,
  t,
  threadRunStates,
  threads,
}: {
  activeProject: WorkspaceProject
  includeArchived: boolean
  locale: string
  projectScope: SearchProjectScope
  projects: WorkspaceProject[]
  query: string
  recentDays: number | undefined
  t: (path: string, vars?: Record<string, string | number>) => string
  threadRunStates: Record<string, ThreadRunState>
  threads: ThreadMetadata[]
}): SearchHit[] {
  return threads
    .filter((thread) => (projectScope === 'all' || thread.projectId === activeProject.id) && (includeArchived || !thread.archivedAt))
    .filter((thread) => !recentDays || thread.updatedAt >= Date.now() - recentDays * 86_400_000)
    .flatMap((thread): SearchHit[] => {
      const threadProject = conversationSource(thread,projects,locale)
      const firstPrompt = firstUserPrompt(thread)
      const purpose = threadPurposeLabel(thread, t)
      const titleMatch = scoreText(thread.title, query)
      const fields = [
        scoreText(firstPrompt, query),
        scoreText(thread.skillTitle ?? '', query),
        scoreText(thread.skillCommand ?? '', query),
        scoreText(purpose, query),
        scoreText(threadProject.name, query),
        scoreText(threadProject.path, query),
      ]
      const bestSecondary = fields.reduce((best, item) => (item.score > best.score ? item : best), { score: 0, ranges: [] })
      if (query && titleMatch.score === 0 && bestSecondary.score === 0) return []

      const isTask = thread.purpose === 'task-run'
      const running = Boolean(threadRunStates[thread.id])
      const subtitleParts = [
        projectScope === 'all' && thread.projectId !== activeProject.id ? threadProject.name : '',
        purpose,
        thread.archivedAt ? t('search.archived') : '',
        running ? t('search.running') : '',
        firstPrompt,
        formatDate(thread.updatedAt, locale),
      ].filter(Boolean)
      const score =
        (query ? titleMatch.score * 1.6 + bestSecondary.score : 40) +
        (thread.pinnedAt ? 80 : 0) +
        (running ? 25 : 0) +
        recencyScore(thread.updatedAt) -
        (thread.archivedAt ? 80 : 0)

      return [
        {
          id: `${isTask ? 'task' : 'chat'}:${thread.id}`,
          kind: isTask ? 'task' : 'chat',
          projectId: thread.projectId,
          title: thread.title,
          subtitle: subtitleParts.join(' · '),
          threadId: thread.id,
          score,
          updatedAt: thread.updatedAt,
          highlights: buildHighlights(titleMatch, bestSecondary),
          thread,
        },
      ]
    })
    .sort(compareHits)
}

function buildMessageHits({
  activeProject,
  locale,
  messageItems,
  threads,
  projectScope,
  query,
  recentDays,
  t,
}: {
  activeProject: WorkspaceProject
  locale: string
  messageItems: ChatHistorySearchItem[]
  threads: ThreadMetadata[]
  projectScope: SearchProjectScope
  query: string
  recentDays: number | undefined
  t: (path: string, vars?: Record<string, string | number>) => string
}): SearchHit[] {
  const owners = new Map(threads.filter(row=>isInternalHome(row.projectId)).map(row=>[row.id, conversationSource(row,[],locale).name]))
  return messageItems
    .filter((item) => projectScope === 'all' || item.projectId === activeProject.id)
    .filter((item) => !recentDays || item.updatedAt >= Date.now() - recentDays * 86_400_000)
    .map((item): SearchHit => {
      const label = messageDocumentLabel(item, t)
      const dateLabel = formatRelativeTime(item.updatedAt, locale, t)
      const archived = item.archivedAt ? t('search.archived') : ''
      const snippet = compactText(item.snippet || item.body, 180)
      const subtitle = [owners.get(item.threadId), label, archived, dateLabel, snippet].filter(Boolean).join(' · ')
      const titleMatch = scoreText(item.threadTitle || item.title, query)
      const subtitleMatch = scoreText(subtitle, query)
      return {
        id: item.id,
        kind: 'message',
        projectId: item.projectId,
        title: item.threadTitle || item.title || t('search.message'),
        subtitle,
        path: item.itemId ? `thread:${item.threadId}#${item.itemId}` : `thread:${item.threadId}`,
        threadId: item.threadId,
        score: item.score + titleMatch.score * 0.2 + subtitleMatch.score * 0.4,
        updatedAt: item.updatedAt,
        highlights: buildHighlights(titleMatch, subtitleMatch),
        message: item,
      }
    })
    .sort(compareHits)
}

function buildKnowledgeHits({
  activeProject,
  knowledgeItems,
  locale,
  projectScope,
  query,
  t,
}: {
  activeProject: WorkspaceProject
  knowledgeItems: AgentKnowledgeSearchItem[]
  locale: string
  projectScope: SearchProjectScope
  query: string
  t: (path: string, vars?: Record<string, string | number>) => string
}): SearchHit[] {
  return knowledgeItems
    .filter((item) => projectScope === 'all' || item.projectId === activeProject.id)
    .map((item): SearchHit => {
      const kindLabel = knowledgeKindLabel(item, t)
      const projectLabel = projectScope === 'all' && item.projectId !== activeProject.id ? item.projectName : ''
      const dateLabel = item.updatedAt ? formatRelativeTime(item.updatedAt, locale, t) : ''
      const snippet = compactText(item.snippet || item.body, 180)
      const subtitle = [kindLabel, projectLabel, item.subtitle, dateLabel, snippet].filter(Boolean).join(' · ')
      const titleMatch = scoreText(item.title, query)
      const subtitleMatch = scoreText(subtitle, query)
      return {
        id: item.id,
        kind: item.kind,
        projectId: item.projectId,
        title: item.title,
        subtitle,
        path: item.path,
        threadId: item.threadId,
        score: item.score + titleMatch.score * 0.2 + subtitleMatch.score * 0.3,
        updatedAt: item.updatedAt,
        highlights: buildHighlights(titleMatch, subtitleMatch),
        knowledge: item,
      } as SearchHit
    })
    .sort(compareHits)
}

function buildSkillHits({
  activeProject,
  projectSkills,
  query,
  t,
}: {
  activeProject: WorkspaceProject
  projectSkills: AgentContextSlashItem[]
  query: string
  t: (path: string, vars?: Record<string, string | number>) => string
}): SearchHit[] {
  return projectSkills
    .flatMap((skill): SearchHit[] => {
      const titleMatch = scoreText(skill.title, query)
      const secondaryMatches = [
        scoreText(skill.description, query),
        scoreText(skill.command, query),
        scoreText(skill.relativePath, query),
      ]
      const bestSecondary = secondaryMatches.reduce((best, item) => (item.score > best.score ? item : best), { score: 0, ranges: [] })
      if (query && titleMatch.score === 0 && bestSecondary.score === 0) return []
      return [
        {
          id: `skill:${skill.path}`,
          kind: 'skill',
          projectId: activeProject.id,
          title: skill.title,
          subtitle: skill.description || skill.relativePath || t('search.skill'),
          path: skill.path,
          score: (query ? titleMatch.score * 1.5 + bestSecondary.score : 35) + (skill.scope === 'project' ? 12 : 0),
          highlights: buildHighlights(titleMatch, bestSecondary),
          skill,
        },
      ]
    })
    .sort(compareHits)
}

function scoreText(value: string | undefined, query: string): TextMatch {
  const source = value ?? ''
  const normalizedSource = normalizeSearchText(source)
  const normalizedQuery = normalizeSearchText(query)
  if (!normalizedQuery) return { score: source.trim() ? 1 : 0, ranges: [] }
  if (!normalizedSource) return { score: 0, ranges: [] }
  if (normalizedSource === normalizedQuery) return { score: 320, ranges: [[0, source.length]] }
  const index = normalizedSource.indexOf(normalizedQuery)
  if (index >= 0) {
    const starts = index === 0
    return { score: (starts ? 240 : 160) - Math.min(index, 80), ranges: [[index, index + normalizedQuery.length]] }
  }
  const fuzzy = fuzzyScore(normalizedSource, normalizedQuery)
  return { score: fuzzy, ranges: [] }
}

function fuzzyScore(value: string, query: string): number {
  let lastIndex = -1
  let score = 0
  for (const char of query) {
    const index = value.indexOf(char, lastIndex + 1)
    if (index < 0) return 0
    score += index === lastIndex + 1 ? 16 : 8
    if (index === 0 || '/-_ .'.includes(value[index - 1] ?? '')) score += 8
    lastIndex = index
  }
  return Math.max(0, score - value.length / 8)
}

function compareHits(a: SearchHit, b: SearchHit): number {
  return b.score - a.score || (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.title.localeCompare(b.title)
}

function recencyScore(updatedAt: number): number {
  if (!Number.isFinite(updatedAt)) return 0
  const ageDays = Math.max(0, Date.now() - updatedAt) / 86_400_000
  return Math.max(0, 40 - ageDays)
}

function firstUserPrompt(thread: ThreadMetadata): string {
  const item = threadChatStore.read(thread.id).items.find((item) => item.type === 'message' && item.role === 'user')
  if (!item || item.type !== 'message') return ''
  return compactText(item.content, 120)
}

function compactText(value: string, maxLength: number): string {
  const compact = value.replace(/\s+/g, ' ').trim()
  if (compact.length <= maxLength) return compact
  return `${compact.slice(0, maxLength - 1).trimEnd()}…`
}

function threadPurposeLabel(thread: ThreadMetadata, t: (path: string) => string): string {
  if (thread.purpose === 'home-plugin-customization') return t('search.purpose.homePlugin')
  if (thread.purpose === 'home-plugin-card-customization') return t('search.purpose.homePluginCard')
  if (thread.purpose === 'task-run') return t('search.purpose.task')
  if (thread.purpose === 'skill-run') return thread.skillTitle || t('search.purpose.skill')
  return t('search.purpose.chat')
}

function messageDocumentLabel(item: ChatHistorySearchItem, t: (path: string) => string): string {
  if (item.documentKind === 'thread') return t('search.messageKind.thread')
  if (item.documentKind === 'tool') return t('search.messageKind.tool')
  if (item.documentKind === 'activity') return t('search.messageKind.activity')
  if (item.role === 'user') return t('search.messageKind.user')
  if (item.role === 'assistant') return t('search.messageKind.assistant')
  return t('search.message')
}

function knowledgeKindLabel(item: AgentKnowledgeSearchItem, t: (path: string) => string): string {
  return t(`search.knowledgeKind.${item.kind}`)
}

function actionLabelForHit(hit: SearchHit, t: (path: string) => string): string {
  if ('note' in hit) return t('search.action.openMemory')
  if ('destination' in hit) return t('search.action.openChat')
  if (hit.kind === 'file') return t('search.action.openFile')
  if (hit.kind === 'directory') return t('search.action.openDirectory')
  if (hit.kind === 'message') return hit.message.metadata.scopeKind === 'runtime-development' ? t('search.action.openRuntime') : t('search.action.openMessage')
  if ('knowledge' in hit) {
    if (hit.kind === 'memory') return t('search.action.openMemory')
    if (hit.kind === 'skill' || hit.kind === 'command') return t('search.action.runSkill')
    if ((hit.kind === 'task' || hit.kind === 'home-plugin') && hit.knowledge.threadId) return t('search.action.continueThread')
    if (hit.kind === 'agent') return t('search.action.addContext')
    return t('search.action.askAgent')
  }
  if (hit.kind === 'skill') return t('search.action.runSkill')
  return t('search.action.openChat')
}

function iconForHit(hit: SearchHit): 'checklist' | 'file' | 'folder' | 'message' | 'play' | 'search' {
  if ('destination' in hit) return hit.destination === 'btw' ? 'message' : 'folder'
  if (hit.kind === 'directory') return 'folder'
  if (hit.kind === 'file') return 'file'
  if (hit.kind === 'memory') return 'file'
  if (hit.kind === 'agent' || hit.kind === 'command' || hit.kind === 'home-plugin') return 'search'
  if (hit.kind === 'skill') return 'play'
  if (hit.kind === 'task') return 'checklist'
  return 'message'
}

function buildHighlights(titleMatch: TextMatch, subtitleMatch: TextMatch): AppSearchHighlightRange[] {
  const highlights: AppSearchHighlightRange[] = []
  if (titleMatch.ranges.length > 0) highlights.push({ field: 'title', ranges: titleMatch.ranges })
  if (subtitleMatch.ranges.length > 0) highlights.push({ field: 'subtitle', ranges: subtitleMatch.ranges })
  return highlights
}

function highlightText(text: string, highlights: AppSearchHighlightRange[] | undefined, field: AppSearchHighlightRange['field']): ReactNode {
  const ranges = highlights?.find((item) => item.field === field)?.ranges ?? []
  if (ranges.length === 0) return text
  const sorted = [...ranges].sort((a, b) => a[0] - b[0])
  const nodes: ReactNode[] = []
  let cursor = 0
  sorted.forEach(([start, end], index) => {
    const safeStart = Math.max(cursor, Math.min(text.length, start))
    const safeEnd = Math.max(safeStart, Math.min(text.length, end))
    if (safeStart > cursor) nodes.push(text.slice(cursor, safeStart))
    if (safeEnd > safeStart) nodes.push(<mark key={`${field}-${index}`}>{text.slice(safeStart, safeEnd)}</mark>)
    cursor = safeEnd
  })
  if (cursor < text.length) nodes.push(text.slice(cursor))
  return nodes
}

function normalizeSearchText(value: string): string {
  return value.trim().toLowerCase().replace(/\\/g, '/')
}

function formatDate(value: number, locale: string): string {
  if (!Number.isFinite(value)) return ''
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
    month: 'short',
    day: 'numeric',
  }).format(new Date(value))
}

function formatRelativeTime(value: number, locale: string, t: (path: string, vars?: Record<string, string | number>) => string): string {
  if (!Number.isFinite(value) || value <= 0) return ''
  const deltaMs = value - Date.now()
  const absMs = Math.abs(deltaMs)
  const rtf = new Intl.RelativeTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', { numeric: 'auto' })
  if (absMs < 60_000) return t('search.justNow')
  if (absMs < 3_600_000) return rtf.format(Math.round(deltaMs / 60_000), 'minute')
  if (absMs < 86_400_000) return rtf.format(Math.round(deltaMs / 3_600_000), 'hour')
  if (absMs < 30 * 86_400_000) return rtf.format(Math.round(deltaMs / 86_400_000), 'day')
  return formatDate(value, locale)
}
