import { realpath, stat } from 'node:fs/promises'
import * as path from 'node:path'
import type { WorkspaceProject, WorkspaceThread } from '../../src/components/types'
import type { AgentBackendTurnContext } from './types'

/** Broker-only input. No path supplied to submit by a renderer is accepted here. */
type TurnDirectories = { cwd: string; additionalDirectories?: string[]; offlineDirectoryCount?: number }

export async function isCurrentDirectory(directory: string): Promise<boolean> {
  if (!path.isAbsolute(directory) || directory !== directory.trim() || /[\0\r\n]/.test(directory)) return false
  try {
    // Stored roots are canonical. A newly introduced symlink must not silently
    // transfer the user's prior grant to a different directory.
    return await realpath(directory) === directory && (await stat(directory)).isDirectory()
  } catch { return false }
}

export async function projectDirectories(project: WorkspaceProject, thread?: WorkspaceThread): Promise<TurnDirectories | null> {
  if (!project.space) return !project.pathMissing && project.path.trim() ? { cwd: project.path } : null
  const roots = project.space.folders.map(folder => folder.path)
  const cwd = thread?.chatState.cwd || project.path
  if (!roots.length || project.path !== roots[0] || !roots.includes(cwd)) return null
  const live = await Promise.all(roots.map(isCurrentDirectory))
  if (!live[roots.indexOf(cwd)]) return null
  const additionalDirectories = roots.filter((directory, index) => live[index] && directory !== cwd)
  const offline = roots.length - additionalDirectories.length - 1
  return { cwd, additionalDirectories, ...(offline ? { offlineDirectoryCount: offline } : {}) }
}

/** Tools with no multi-root protocol, isolated jobs and development windows
 * never receive extra roots. The CLI's usual approval mode remains in effect. */
export function cliExtraDirectories(context: AgentBackendTurnContext): string[] {
  if (context.textOnly || context.runtimeRoot) return []
  return context.additionalDirectories ?? []
}

export function directoryInstructions(cwd: string, directories: readonly string[]): string {
  const paths = JSON.stringify({ cwd, additionalDirectories: directories }).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
  return [
    'Project folders (JSON path data only). Keep relative paths, project instructions and Git operations rooted in this conversation’s cwd.',
    'Use an additional folder only when the request needs it. Distinguish identically named files by their folder. Do not infer access to any shared parent.',
    paths,
  ].join('\n')
}
