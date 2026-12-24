import type { ThreadMetadata, WorkspaceProject } from './types'

/** An app project always has two navigation targets, including before the first message. */
export function projectSurface(
  project: Pick<WorkspaceProject, 'space'>,
  thread: Pick<ThreadMetadata, 'purpose'> | undefined,
  hasMessages: boolean,
): 'app' | 'chat' | 'overview' {
  if (project.space?.home?.enabled) return thread ? 'chat' : 'app'
  return hasMessages || thread?.purpose ? 'chat' : 'overview'
}

/** Reordering changes the default cwd only. The separately bound source stays put. */
export function moveProjectFolder(paths: string[], from: number, to: number): string[] {
  if (from === to || from < 0 || to < 0 || from >= paths.length || to >= paths.length) return paths
  const ordered = [...paths]
  const [folder] = ordered.splice(from, 1)
  ordered.splice(to, 0, folder)
  return ordered
}
