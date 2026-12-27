import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { isInternalHome } from '../src/bot-profiles'
import type { ChatWorkspaceState } from '../src/components/types'
import { withNextWorkspaceRevision, workspaceRevisionOf } from '../src/workspace-snapshot-resolution'
import type { ChatWorkspaceStore } from './chat-workspace-store'

// Keep runtime IDs, preview IDs and trust unchanged. Editor history and drafts
// are keyed by that identity, not by the new sidebar entry.
export async function projectWebPages(state: ChatWorkspaceState): Promise<ChatWorkspaceState> {
  const definitions = state.runtimeDefinitions.filter(d => d.owner.kind === 'workspace')
  if (!definitions.length || (state.workspaceSchemaVersion ?? 3) >= 4) return state
  if (state.snapshotComplete === false) throw new Error('Cannot migrate an incomplete project snapshot')
  const projects = [...state.projects]
  const tabs = state.workspaceTabs.map(t => ({ ...t }))
  const modes = { ...state.projectHomeViewModes }
  const order = [...state.sidebarPrefs.projectOrderIds]
  const canonical = (p: string) => fs.realpath(p).catch(() => path.resolve(p))
  const roots = new Map(await Promise.all(projects.filter(p => !isInternalHome(p.id)).map(async p => [p.id, await canonical(p.path)] as const)))
  for (const d of definitions) {
    const root = await canonical(d.rootPath)
    const pages = tabs.filter(t => t.runtimeDefinitionId === d.id)
    // A closed tab still has a saved site. Recover it without background startup.
    if (!pages.length) {
      const page = { id: randomUUID(), runtimeDefinitionId: d.id, title: d.name, createdAt: d.createdAt, updatedAt: d.updatedAt }
      tabs.push(page)
      pages.push(page)
    }
    const matches = projects.filter(p => roots.get(p.id) === root)
    let project = matches.find(p => pages.some(t => t.projectId === p.id)) ?? (matches.length === 1 ? matches[0] : undefined)
    if (!project) {
      project = { id: randomUUID(), name: pages[0].title, path: root, createdAt: d.createdAt, updatedAt: d.updatedAt }
      projects.push(project)
      roots.set(project.id, root)
      order.push(project.id)
      modes[project.id] = `web:${pages[0].id}`
    }
    for (const page of pages) page.projectId = project.id
  }
  const active = tabs.find(t => t.id === state.activeWorkspaceTabId)
  return withNextWorkspaceRevision({
    ...state, projects, workspaceTabs: tabs, localAppTabs: tabs, projectHomeViewModes: modes,
    sidebarPrefs: { ...state.sidebarPrefs, projectOrderIds: order },
    activeProjectId: active?.projectId ?? (state.activeProjectId || projects[0].id),
    activeThreadId: active ? '' : state.activeThreadId,
    workspaceSchemaVersion: 4,
  }, workspaceRevisionOf(state))
}

export async function migrateProjectWebPages(store: ChatWorkspaceStore, directory: string) {
  const before = store.read()
  if (!before) return
  const next = await projectWebPages(before)
  if (next === before) return
  await fs.writeFile(path.join(directory, `before-project-pages-${randomUUID()}.json`), JSON.stringify(before), { flag: 'wx', mode: 0o600 })
  await store.save(next)
  const saved = store.read()
  if (!saved || saved.workspaceSchemaVersion !== 4 || next.workspaceTabs.some(t =>
    !saved.projects.some(p => p.id === t.projectId) ||
    !saved.workspaceTabs.some(page => page.id === t.id && page.projectId === t.projectId && page.runtimeDefinitionId === t.runtimeDefinitionId)
  )) throw new Error('Project page migration readback failed')
}
