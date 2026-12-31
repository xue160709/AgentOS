import { lstatSync } from 'node:fs'
import path from 'node:path'
import { isPersonalHome, PERSONAL_HOME_ID } from '../src/bot-profiles'
import type { WorkspaceProject } from '../src/components/types'
import { withNextWorkspaceRevision } from '../src/workspace-snapshot-resolution'
import { agentHome, privateDirectory } from './agent-home-paths'
import type { ChatWorkspaceStore } from './chat-workspace-store'

function personalFolders(root: string) {
  const parent = path.join(root, 'personal')
  return [root, parent, path.join(parent, 'workspace')]
}

// No renderer-provided path, linked folder or substituted directory may become
// the working directory. Re-check on each use, including after a restart.
export function matchesPersonalHome(project: Pick<WorkspaceProject, 'id' | 'path' | 'space'>, root = agentHome()) {
  const folders = personalFolders(root)
  return isPersonalHome(project.id) && !project.space && project.path === folders[2] &&
    folders.every(dir => lstatSync(dir, { throwIfNoEntry: false })?.isDirectory())
}

// Called inside the same queue as project commands, after importing legacy data.
// Opening the composer does not create a thread, select a model or start a CLI.
export async function ensurePersonalChat(store: Pick<ChatWorkspaceStore, 'read' | 'save'>, root = agentHome()) {
  const state = store.read()
  // A fresh workspace is seeded by the normal loader first. Creating an
  // empty one here could mask a legacy project whose import failed.
  if (!state) throw Error('workspace-unavailable')
  const homes = state.projects.filter(project => isPersonalHome(project.id))
  const folders = personalFolders(root)
  for (const dir of folders) privateDirectory(dir)
  if (homes.length) {
    if (homes.length !== 1 || !matchesPersonalHome(homes[0], root)) throw Error('personal-workspace-unavailable')
    return state
  }
  const now = Date.now()
  const project = { id: PERSONAL_HOME_ID, name: '个人对话', path: folders[2], createdAt: now, updatedAt: now }
  return store.save(withNextWorkspaceRevision({ ...state, projects: [...state.projects, project] }, state.workspaceRevision))
}
