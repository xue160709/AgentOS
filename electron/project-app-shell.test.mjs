import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// The same router is consumed by both the shell and the chat renderer.
const { outputFiles } = await build({
  stdin: { contents: `
    export * from '../src/components/project-surface'
    export { WorkspaceSession, applyProjectChatSnapshot } from '../src/components/workspace-session'
    export { ThreadChatStateStore, adoptWorkspaceChatStates } from '../src/components/chat/thread-chat-state-store'
    export { chatWindowProject, targetThreadDirectoryMissing, workspaceThreadSink, watchDirectory } from '../src/components/chat/thread-directory'
    export { ProjectSettingsDialog } from '../src/components/ProjectSettingsDialog'
    export { I18nProvider } from '../src/i18n/i18n'
    export { parseWorkspaceCommand, applyWorkspaceCommand } from '../src/workspace-commands'
  `, resolveDir: import.meta.dirname },
  format: 'cjs', platform: 'node', packages: 'external', bundle: true, write: false,
  jsx: 'automatic', loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}', 'localStorage': 'testLocale' },
  banner: { js: "const testLocale = { getItem: () => 'zh' }" }, logOverride: { 'duplicate-object-key': 'silent' },
})
const mod = { exports: {} }
Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url))
const { projectSurface, moveProjectFolder, WorkspaceSession, applyProjectChatSnapshot,
  ThreadChatStateStore, adoptWorkspaceChatStates, chatWindowProject, targetThreadDirectoryMissing, workspaceThreadSink, watchDirectory,
  ProjectSettingsDialog, I18nProvider, parseWorkspaceCommand, applyWorkspaceCommand } = mod.exports

const folders = [{ id: 'one', path: '/first', name: 'First' }, { id: 'two', path: '/second', name: 'Second' }]
const home = { appId: 'sample', root: '/first/.agentos', enabled: true }
const project = { id: 'p', path: '/first', name: 'Project', space: { folders, home } }
const legacy = { id: 'legacy', path: '/legacy', name: 'Legacy' }
const state = {
  projects: [project, legacy], threads: [], workspaceRevision: 1,
  activeProjectId: project.id, activeThreadId: '', workspaceTabs: [], runtimeDefinitions: [],
  sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: [] },
}
const session = new WorkspaceSession({ load: async () => state, save: async () => {} })
const surface = data => {
  const active = session.active(data)
  return projectSurface(active.project, active.thread, Boolean(active.thread?.chatState?.items.length))
}

test('project home, empty + thread, history and restart use the selected navigation target', () => {
  const chat = session.addThread(state, { id: 'chat', projectId: 'p', title: 'New', chatState: { model: '', items: [] } })
  assert.equal(surface(state), 'app')
  assert.equal(surface(chat), 'chat')
  assert.equal(surface(session.restore(structuredClone(chat))), 'chat')
  const backHome = session.selectProject(chat, 'p')
  assert.equal(surface(backHome), 'app')
  assert.equal(surface(session.restore(structuredClone(backHome))), 'app')
  assert.equal(surface(session.selectThread(backHome, 'chat')), 'chat')
  assert.equal(surface(session.selectProject(chat, legacy.id)), 'overview')
  assert.equal(projectSurface(legacy, {}, false), 'overview')
  assert.equal(projectSurface(legacy, {}, true), 'chat')
  assert.equal(projectSurface(legacy, { purpose: 'home-plugin-card-customization' }, false), 'chat')
})

test('a broker refresh preserves the app binding and a zero-message thread is selectable', () => {
  const next = applyProjectChatSnapshot(state, {
    projectId: 'p', project: { name: project.name }, workspaceRevision: 2,
    threads: [{ id: 'chat', projectId: 'p', title: 'New', chatState: { model: '', items: [] } }],
  })
  assert.deepEqual(next.projects[0].space, project.space)
  assert.equal(surface(next), 'app')
  assert.equal(surface(session.selectThread(next, 'chat')), 'chat')
})

test('a disconnected app remains selectable for repair instead of displaying a different project', () => {
  const missing = { ...state, projects: [{ ...project, pathMissing: true }, legacy] }
  assert.equal(session.active(missing).project.id, project.id)
  assert.equal(surface(missing), 'app')
  const old = { ...state, activeProjectId: legacy.id, projects: [project, { ...legacy, pathMissing: true }] }
  assert.equal(session.active(old).project.id, project.id)
})

test('the shell retains an old chat cwd through redacted snapshots and checks it independently of the primary', async t => {
  const store = new ThreadChatStateStore()
  const primaryOffline = { ...project, path: '/second', pathMissing: true, space: { ...project.space, folders: [...folders].reverse() } }
  const previous = adoptWorkspaceChatStates({
    ...state, projects: [primaryOffline],
    threads: [{ id: 'old', projectId: 'p', chatState: { cwd: '/first', sessionId: 'private', model: 'old', items: [] } }],
  }, store)
  const snapshot = {
    projectId: 'p', project: { name: project.name, pathMissing: true }, workspaceRevision: 2,
    threads: ['old', 'new'].map(id => ({ id, projectId: 'p', chatState: { model: 'new', items: [] } })),
  }
  const next = applyProjectChatSnapshot(previous, snapshot, { store: workspaceThreadSink(store) })
  assert.equal(store.read('old').cwd, '/first')
  assert.equal(store.read('old').model, 'new')
  assert.equal(store.read('old').sessionId, undefined)
  assert.equal(store.read('new').cwd, undefined)
  assert.equal(snapshot.threads[0].chatState.cwd, undefined)
  assert.equal(next.projects[0].pathMissing, true)

  const checked = []
  let connected = true
  globalThis.window = { desktop: { validateProjectPaths: async ([path]) => {
    checked.push(path)
    return { [path]: connected }
  } } }
  t.after(() => { delete globalThis.window })
  assert.equal(await targetThreadDirectoryMissing(next.projects[0], store.read('old').cwd), false)
  assert.equal(await targetThreadDirectoryMissing(next.projects[0], store.read('new').cwd), true)
  assert.equal(await targetThreadDirectoryMissing(next.projects[0], '/second'), true)
  assert.equal(await targetThreadDirectoryMissing(next.projects[0], '/unlinked'), true)
  connected = false
  assert.equal(await targetThreadDirectoryMissing({ ...primaryOffline, pathMissing: false }, '/first'), true)
  assert.equal(await targetThreadDirectoryMissing(legacy, '/first'), false)
  assert.deepEqual(checked, ['/first', '/first'])
})

test('a stale disk check cannot overwrite a reconnect or a different conversation', async t => {
  const requests = []
  const events = new EventTarget()
  globalThis.window = Object.assign(events, { desktop: {
    validateProjectPaths: () => new Promise(resolve => requests.push(resolve)),
  } })
  t.after(() => { delete globalThis.window })
  const missing = []
  const stop = watchDirectory('/first', value => missing.push(value))
  events.dispatchEvent(new Event('focus'))
  requests[1]({ '/first': true })
  requests[0]({ '/first': false })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(missing, [false])
  events.dispatchEvent(new Event('focus'))
  stop()
  requests[2]({ '/first': false })
  events.dispatchEvent(new Event('focus'))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(requests.length, 3)
  assert.deepEqual(missing, [false])
})

test('the scoped window uses the selected chat flag and keeps primary checks for a new chat', async () => {
  const windowProject = { id: 'p', name: 'Project', path: '', pathMissing: true }
  const active = chatWindowProject(windowProject, { directoryMissing: false })
  assert.equal(await targetThreadDirectoryMissing(active), false)
  assert.equal(active.path, '')
  assert.equal(windowProject.pathMissing, true)
  assert.equal(chatWindowProject(windowProject), windowProject)
  assert.equal(chatWindowProject(windowProject, {}), windowProject)
  assert.equal(chatWindowProject(windowProject, { directoryMissing: 'false' }), windowProject)
  const online = { ...windowProject, pathMissing: false }
  assert.equal(await targetThreadDirectoryMissing(chatWindowProject(online, { directoryMissing: true })), true)
  assert.equal(online.pathMissing, false)
})

test('switching primary preserves app source, existing thread cwd and restores the default home on request', () => {
  const previous = session.addThread(state, { id: 'chat', projectId: 'p', title: 'New', chatState: { model: '', items: [] } })
  const original = folders.map(f => f.path)
  const paths = moveProjectFolder(original, 1, 0)
  assert.deepEqual(original, ['/first', '/second'])
  assert.deepEqual(paths, ['/second', '/first'])
  assert.equal(moveProjectFolder(paths, 0, -1), paths)
  const command = parseWorkspaceCommand({ type: 'project.configure', projectId: project.id, name: project.name, paths, home: 'use' })
  assert.equal(command.ok, true)
  const context = { now: 10, preparedSpace: { folders: [...folders].reverse(), home } }
  const result = applyWorkspaceCommand(previous, command.command, context)
  assert.equal(result.state.projects[0].path, paths[0])
  assert.equal(result.state.projects[0].space.home.root, home.root)
  assert.equal(result.state.threads[0].chatState.cwd, '/first')
  assert.equal(surface(result.state), 'app')
  const disabled = applyWorkspaceCommand(result.state, { ...command.command, home: 'default' }, {
    ...context, preparedSpace: { ...context.preparedSpace, home: { ...home, enabled: false } },
  })
  assert.equal(surface(disabled.state), 'overview')
  assert.equal(disabled.state.projects[0].space.home.root, home.root)
})

test('the settings form distinguishes creation, development, local import and recovery', () => {
  const render = props => renderToStaticMarkup(createElement(I18nProvider, null, createElement(ProjectSettingsDialog, props)))
  const fresh = render({ canDevelop: true })
  assert.match(fresh, /value="default" selected/)
  assert.match(fresh, /value="create"/)
  assert.match(fresh, /value="import"/)
  assert.match(fresh, /disabled=""[^>]*data-testid="project-save"/)
  assert.doesNotMatch(fresh, /value="detach"/)
  const create = render({ project: legacy, develop: true, canDevelop: true })
  assert.match(create, /value="create" selected/)
  assert.match(create, /保存并开发/)
  assert.match(create, /\.agentos\/pages\/home/)
  assert.match(create, /已有应用时会复用/)
  const editing = render({ project, canDevelop: true })
  assert.match(editing, /value="use" selected/)
  assert.match(editing, /value="detach"/)
  assert.match(editing, /\/first\/\.agentos/)
  assert.match(editing, /打开成功后生效/)
  for (const action of ['primary', 'unlink', 'relocate', 'stop', 'revoke', 'rollback', 'update']) {
    assert.ok(editing.includes('data-testid="project-' + action + '"'), action)
  }
})
