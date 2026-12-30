import { useEffect, useState } from 'react'
import type { ProjectFileSearchItem } from '../../claude-chat-types'
import type { LibraryMention } from '../../library-contract'
import { isInternalHome } from '../../bot-profiles'
import { projectContent } from '../../project-content'
import type { ThreadMetadata, WorkspaceProject } from '../types'
import type { ChatBridge } from './chat-bridge'
import type { ComposerTrigger } from './local-types'
import { mentionQuery, rankChats, type SourceChat } from './composer-references'
import { threadChatStore } from './thread-chat-state-store'

type Props = {
  trigger: ComposerTrigger | null
  project: WorkspaceProject
  threadId?: string
  threads: ThreadMetadata[]
  projects: WorkspaceProject[]
  bridge?: ChatBridge
  scoped: boolean
  libraryEnabled?: boolean
}
type Results = { files: ProjectFileSearchItem[]; chats: SourceChat[]; library: LibraryMention[]; pending: boolean; libraryError?: boolean }
const empty: Results = { files: [], chats: [], library: [], pending: false }

// Use only the bridge bound to this window for files. App-wide history and the
// native CLI index are capabilities of the main window alone.
export function useComposerMentions({ trigger, project, threadId, threads, projects, bridge, scoped, libraryEnabled }: Props): Results {
  const raw = trigger?.kind === 'mention' ? trigger.query : undefined
  const { filter, term } = mentionQuery(raw ?? '')
  const key = raw === undefined || filter === 'agent' || (filter === 'library' && (!libraryEnabled || scoped))
    ? '' : JSON.stringify([project.id, project.space?.folders, threadId, raw, scoped, libraryEnabled])
  const [result, setResult] = useState<Results & { key: string }>({ ...empty, key: '' })
  const projectId = project.id
  const searchProjectId = project.space ? projectId : undefined
  const rootPath = project.path
  useEffect(() => {
    if (!key) return
    let active = true
    let retry = 0
    const files = !isInternalHome(projectId) && (filter === 'file' || (filter === 'all' && Boolean(term)))
    const chats = filter === 'all' || filter === 'chat'
    const filesSession = files && !bridge ? projectContent.createSearchSession() : undefined
    const desktop = scoped ? undefined : window.desktop
    const visibleProjects = scoped ? projects.filter(item => item.id === projectId) : projects
    const library = libraryEnabled && (filter === 'library' || (filter === 'all' && term)) ? desktop?.library : undefined
    let waiting = Number(files) + Number(chats) + Number(Boolean(library))
    if (!waiting) return
    let latest: Results = { ...empty, pending: true }
    function finish(partial: Partial<Results>) {
      if (!active) return
      latest = { ...latest, ...partial, pending: --waiting > 0 }
      setResult({ ...latest, key })
    }
    function searchFiles() {
      if (bridge) {
        void bridge.searchFiles({ query: term }).then(result => finish({
          files: result?.ok ? result.value.map(item => ({ ...item, path: item.relativePath })) : [],
        })).catch(() => finish({ files: [] }))
      } else {
        filesSession?.search({ projectId: searchProjectId, rootPath, query: term, onResult: result => finish({ files: result.ok ? result.items : [] }) })
      }
    }
    async function searchChats() {
      const matches = term ? await desktop?.searchChatHistory?.('', term, { limit: 100 }).catch(() => undefined) : undefined
      if (!active) return
      const ids = matches?.ok ? new Map<string, string>() : undefined
      if (ids && matches?.ok) {
        for (const hit of matches.items) {
          if (hit.documentKind === 'message' && hit.itemId && hit.role && !ids.has(hit.threadId)) ids.set(hit.threadId,hit.itemId)
        }
      }
      const read = (id: string) => threadChatStore.read(id)
      const app = rankChats(threads, visibleProjects, projectId, threadId, term, [], read, ids)
      finish({ chats: app })
      if (!desktop?.listRecentChats || !desktop.readRecentChat) return
      const index = async (attempt: number) => {
        const page = await desktop.listRecentChats?.({ search: term, period: 'all', limit: 48 }).catch(() => undefined)
        if (!active || !page) return
        const native = rankChats([], [], projectId, threadId, term, page.rows, read)
        if (native.length) {
          latest = { ...latest, chats: [...app, ...native].sort((a,b) => Number(b.current) - Number(a.current) || b.updatedAt - a.updatedAt) }
          setResult({ ...latest, key })
        }
        if (page.loading && attempt < 4) retry = window.setTimeout(() => void index(attempt + 1), 500 * (attempt + 1))
      }
      await index(0)
    }
    const timer = window.setTimeout(() => {
      if (files) searchFiles()
      if (chats) void searchChats()
      if (library) {
        void library.mentions(projectId, term).then(items => finish({ library: items }))
          .catch(() => finish({ libraryError: true }))
      }
    }, term ? 110 : 0)
    return () => {
      active = false
      window.clearTimeout(timer)
      window.clearTimeout(retry)
      filesSession?.dispose()
    }
  }, [key, projectId, searchProjectId, rootPath, threadId, threads, projects, bridge, scoped, libraryEnabled, term, filter])
  return !key ? empty : key === result.key ? result : { ...empty, pending: true }
}
