import type { LibraryRef } from '../../src/library-contract'
import type { WorkspaceThread } from '../../src/components/types'
import type { ProjectChatRunContext } from '../project-chat-broker'
import { safeConsoleWarn } from '../safe-console'

// Main mints this marker after checking the caller and the persisted thread.
// A renderer cannot send a Symbol through IPC. Never pass it to the CLI.
export const libraryTurnKey = Symbol('library-turn')
export type LibraryTurnPayload = { [libraryTurnKey]?: true }

export type LibraryImage = { id: string; name: string; url: string }
export type LibraryDispatch = (command: import('./command').LibraryCommand) => Promise<unknown>

export type LibraryTurn = (input: {
  supportsImages?: boolean
  backend: string
  projectId: string
  cwd: string
  thread: string
  request: string
  prompt: string
  refs?: LibraryRef[]
  signal: AbortSignal
  /** File names and versioned library anchors for successful reads, without paths or body text. */
  onSources?: (titles: string[]) => void
}) => Promise<{ context: string; sources: string[]; images?: LibraryImage[]; close?: () => void; dispatch?: LibraryDispatch } | undefined>

export function parseLibraryRefs(raw: unknown): LibraryRef[] | null {
  if (!Array.isArray(raw) || raw.length > 8) return null
  const refs: LibraryRef[] = []
  for (const ref of raw) {
    if (!ref || typeof ref !== 'object' || Array.isArray(ref)
      || Object.keys(ref).some(key => key !== 'id' && key !== 'kind')
      || (ref.kind !== 'group' && ref.kind !== 'document')
      || typeof ref.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(ref.id)
      || refs.some(item => item.kind === ref.kind && item.id === ref.id)) return null
    refs.push({ kind: ref.kind, id: ref.id })
  }
  return refs
}

export function declinesLibrary(prompt: string): boolean {
  return /(?:不要|不用|无需|禁止|跳过|忽略|别|关闭|禁用|不(?:使用|引用|需|查|看|读|搜|访问|从|参考|借助|调用|检索|依赖|用到))[^，。！？\n]{0,12}(?:资料库|知识库)/.test(prompt)
    || /(?:资料库|知识库)(?:这次|本次|本轮|暂时|先|就|暂|\s){0,5}(?:不要|不用|不查|禁用|跳过|关闭|别用)/.test(prompt)
    || /\b(?:no|without|disable|skip|ignore|do not|don['’]t)\s+(?:(?:use|using|consult|consulting|search|searching|read|reading|access|accessing|refer|referring|to|the|my|our|local|reference|document|knowledge)\s+){0,5}(?:library|knowledge base)\b/i.test(prompt)
}

export function allowsLibrary(
  context: ProjectChatRunContext, thread: WorkspaceThread, privateAudience: boolean, text: string,
): boolean {
  const source = thread.creationSource
  return context.mainWindow === true && !context.appGuard && !context.projectRuntimePrompt
    && source?.kind === 'user' && !source.parentThreadId && !source.originThreadId
    && !thread.bot && !thread.purpose && !privateAudience && !thread.archivedAt
    && !text.trimStart().startsWith('/') && !declinesLibrary(text)
}


// Keep the grant alive for the adapter's own retry, but retire it before a
// terminal event becomes observable. Slow callbacks must not revive old UI.
export function libraryScope(signal: AbortSignal, report: (labels: string[]) => void) {
  let images: LibraryImage[] = []
  let ended = false
  let release: (() => void) | undefined
  let dispatch: LibraryDispatch | undefined
  const labels = new Set<string>()
  const onSources = (titles: string[]) => {
    if (ended || signal.aborted) return
    const previous = labels.size
    for (const title of titles) {
      if (labels.size >= 24) break
      const label = title.replace(/[\r\n\t]/g, ' ').trim().slice(0, 280)
      if (label) labels.add(label)
    }
    if (labels.size !== previous) report([...labels])
  }
  const close = () => {
    ended = true
    images = []
    signal.removeEventListener('abort', close)
    const dispose = release
    release = undefined
    dispatch = undefined
    try { dispose?.() } catch { safeConsoleWarn('[AgentRunner] unable to close library turn') }
  }
  return {
    close,
    get images() { return images },
    get dispatch() { return dispatch },
    async open(turn: LibraryTurn, input: Omit<Parameters<LibraryTurn>[0], 'signal' | 'onSources'>) {
      const grant = await turn({ ...input, signal, onSources })
      release = grant?.close
      if (ended || signal.aborted || !grant?.context.trim()) {
        close()
        return
      }
      signal.addEventListener('abort', close, { once: true })
      const lookup = grant.dispatch
      if (lookup) dispatch = async command => {
        if (ended || signal.aborted) throw new Error('Library access expired')
        const result = await lookup(command)
        if (ended || signal.aborted) throw new Error('Library access expired')
        return result
      }
      images = grant.images ?? []
      onSources(grant.sources)
      return grant.context
    },
  }
}
