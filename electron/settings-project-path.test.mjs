import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { buildSync } from 'esbuild'

const { outputFiles } = buildSync({
  bundle: true, platform: 'node', format: 'esm', write: false,
  stdin: {
    resolveDir: resolve(import.meta.dirname, '..'),
    contents: `export { migrateLegacySeedProjects, LEGACY_SEED_PROJECT_ID } from './src/project-path'
               export { applyWorkspaceCommand, workspaceCommandApplied } from './src/workspace-commands'`,
  },
})
const { migrateLegacySeedProjects, LEGACY_SEED_PROJECT_ID, applyWorkspaceCommand, workspaceCommandApplied } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

function workspace() {
  return {
    workspaceRevision: 1, activeProjectId: '', activeThreadId: '', projects: [], threads: [],
    sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: [] },
    workspaceTabs: [], activeWorkspaceTabId: '', runtimeDefinitions: [], projectHomeViewModes: {},
  }
}

test('adding a folder from settings survives workspace readback even if its path resembles the old demo', () => {
  for (const path of [
    '/work/CodeX-UI-Template/读书会',
    '/work/CodeX-UI-Template',
    '/work/codex-ui-template-notes',
    String.raw`D:\Projects\CODEX-UI-TEMPLATE\笔记`,
  ]) {
    const command = { type: 'project.create', name: '读书会', path }
    const created = applyWorkspaceCommand(workspace(), command, { now: 3, createProjectId: () => 'project-user' })
    assert.ok(created.ok && created.changed)
    const restored = migrateLegacySeedProjects(created.state)
    assert.ok(workspaceCommandApplied(restored, command, created.projectId), path)
    assert.equal(restored.activeProjectId, 'project-user')
    assert.equal(restored.projects[0].path, path)
  }
})

test('only the bundled demo and its own conversations are removed, even after moving it', () => {
  const state = {
    ...workspace(), activeProjectId: 'project-user', activeThreadId: 'real',
    projects: [
      { id: LEGACY_SEED_PROJECT_ID, path: '/moved' },
      { id: 'project-user', path: '/work/CodeX-UI-Template' },
      { id: 'personal-home:default', path: '/work/CodeX-UI-Template/home' },
    ],
    threads: [
      { id: 'sample', projectId: LEGACY_SEED_PROJECT_ID },
      { id: 'real', projectId: 'project-user' },
    ],
  }
  const restored = migrateLegacySeedProjects(state)
  assert.deepEqual(restored.projects, state.projects.slice(1))
  assert.deepEqual(restored.threads, state.threads.slice(1))
  assert.equal(restored.activeThreadId, 'real')
  assert.equal(restored.activeProjectId, 'project-user')
  assert.equal(migrateLegacySeedProjects(restored), restored)
})
