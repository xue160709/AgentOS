import { useEffect, useState } from 'react'
import type { ProjectChatThreadSnapshot } from '../../project-chat-contract'
import type { WorkspaceProject } from '../types'
import type { ThreadChatStateSink } from '../workspace-session'
import { useThreadChatSelector, type ThreadChatStateStore } from './thread-chat-state-store'

/** Only the selected chat gets this override. The projects list still describes the primary. */
export function chatWindowProject(project: WorkspaceProject, selected?: Pick<ProjectChatThreadSnapshot, 'directoryMissing'>) {
  return typeof selected?.directoryMissing === 'boolean'
    ? { ...project, pathMissing: selected.directoryMissing }
    : project
}

/** Only the main window has the workspace's own cwd. Broker snapshots deliberately omit it. */
export function workspaceThreadSink(store: ThreadChatStateStore): ThreadChatStateSink {
  return {
    replaceScope(scopeId, entries) {
      store.replaceScope(scopeId, entries.map(entry => {
        const cwd = store.peek(entry.threadId)?.cwd
        return cwd ? { ...entry, chatState: { ...entry.chatState, cwd } } : entry
      }))
    },
  }
}

/** A detached folder must not silently redirect an old conversation to the new primary. */
export function threadDirectory(project: WorkspaceProject, cwd?: string): { missing: boolean } | { check: string } {
  if (!project.space || !cwd || cwd === project.path) return { missing: !!project.pathMissing }
  return project.space.folders.some(folder => folder.path === cwd) ? { check: cwd } : { missing: true }
}

async function directoryMissing(path: string): Promise<boolean> {
  try {
    const result = await window.desktop?.validateProjectPaths?.([path])
    return result?.[path] === false
  } catch {
    return true
  }
}

/** The user may reconnect an external disk while another window is active. */
export function watchDirectory(path: string, onChange: (missing: boolean) => void) {
  let sequence = 0
  const check = () => {
    const request = ++sequence
    void directoryMissing(path).then(missing => {
      if (request === sequence) onChange(missing)
    })
  }
  check()
  window.addEventListener('focus', check)
  return () => {
    sequence++
    window.removeEventListener('focus', check)
  }
}

export async function targetThreadDirectoryMissing(project: WorkspaceProject, cwd?: string) {
  const target = threadDirectory(project, cwd)
  return 'check' in target ? directoryMissing(target.check) : target.missing
}

export function useThreadDirectoryMissing(project: WorkspaceProject, threadId?: string) {
  const cwd = useThreadChatSelector(threadId, state => state.cwd)
  const target = threadDirectory(project, cwd)
  const path = 'check' in target ? target.check : undefined
  const [checked, setChecked] = useState<{ path: string; missing: boolean }>()
  useEffect(() => {
    if (path) return watchDirectory(path, missing => setChecked({ path, missing }))
  }, [path, threadId])
  return 'missing' in target ? target.missing : checked?.path !== target.check || checked.missing
}
