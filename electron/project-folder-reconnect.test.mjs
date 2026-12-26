import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: {
    contents: `export { ChatWorkspaceStore } from './chat-workspace-store.ts'
      export { prepareProjectSpace } from './project-app/source.ts'
      export { projectDirectories } from './agent-backends/project-directories.ts'
      export { parseWorkspaceCommand, applyWorkspaceCommand } from '../src/workspace-commands.ts'`,
    resolveDir: import.meta.dirname,
  },
  bundle: true, write: false, platform: 'node', format: 'cjs',
})
const mod = { exports: {} }
Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url))
const { ChatWorkspaceStore, prepareProjectSpace, projectDirectories, parseWorkspaceCommand, applyWorkspaceCommand } = mod.exports

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'agentos-reconnect-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const [a,b,c,d] = ['primary','second','new','extra'].map(name => join(root, name))
  for (const folder of [a,b,c,d]) mkdirSync(folder)
  const home = { enabled: true, appId: 'calendar', root: join(root, 'app-source') }
  const folders = [{ id: 'A', name: 'primary', path: a }, { id: 'B', name: 'second', path: b }]
  const project = { id:'p', name:'Example', path:a, space:{ folders, home } }
  const command = { type:'project.configure', name:'Example', paths:[a,c], projectId:'p', home:'use' }
  const thread = (id, cwd, projectId='p') => ({ id, projectId, chatState: {
    cwd, sessionId:'old-session', sessionBackendId:'codex', model:'kept-model', items:[{ id: 'kept-item' }],
  } })
  const threads = [thread('first',a), thread('second',b), thread('legacy'), thread('other',b,'other-project')]
  const state = { projects:[project], threads, workspaceTabs:[], runtimeDefinitions:[] }
  const apply = (input, old = project) => {
    const parsed = parseWorkspaceCommand(input)
    assert.ok(parsed.ok, parsed.message)
    const preparedSpace = prepareProjectSpace(parsed.command, old)
    const result = applyWorkspaceCommand({ ...state, projects:[old] }, parsed.command, { now:2, preparedSpace })
    assert.ok(result.ok, result.message)
    return result.state
  }
  return { a,b,c,d,root,home,project,threads,command,apply }
}

test('relocate an offline secondary and promote it without changing source or moving other chats', t => {
  const { a,b,c,root,home,command,apply,threads } = fixture(t)
  const restored = join(root, 'reconnected')
  renameSync(b, restored)
  const result = apply({ ...command, paths:[restored,a,c], folderIds:['B',null,null] })
  const project = result.projects[0]
  assert.equal(project.path, restored)
  assert.deepEqual(project.space.folders.slice(0,2).map(f=>f.id), ['B','A'])
  assert.deepEqual(project.space.home, home)
  assert.deepEqual(result.threads.map(row=>row.chatState.cwd), [a,restored,a,b])
  for (const {chatState} of result.threads.slice(0,3)) {
    assert.equal(chatState.sessionId, undefined)
    assert.equal(chatState.sessionBackendId, undefined)
    assert.equal(chatState.model, 'kept-model')
    assert.deepEqual(chatState.items, [{id:'kept-item'}])
  }
  assert.deepEqual(result.threads[3], threads[3])
  assert.equal(threads[1].chatState.cwd, b)
})

test('relocating both roots follows identity, including sessions without a previous explicit cwd', t => {
  const { b,c,d,home,command,apply } = fixture(t)
  const result = apply({ ...command, paths:[d,c], folderIds:['B','A'] })
  assert.deepEqual(result.threads.map(row=>row.chatState.cwd), [c,d,c,b])
  assert.deepEqual(result.projects[0].space.home, home)
})

test('remove and add does not give the new folder the old identity or rewrite detached history', t => {
  const { a,b,c,command,apply } = fixture(t)
  const result = apply(command)
  const project = result.projects[0]
  assert.equal(project.space.folders[0].id, 'A')
  assert.notEqual(project.space.folders[1].id, 'B')
  assert.equal(project.space.folders[1].path, c)
  assert.equal(result.threads[1].chatState.cwd, b)
  assert.equal(result.threads[1].chatState.sessionId, undefined)
  assert.deepEqual(apply({ ...command, paths:[b,a] }).threads.map(t=>t.chatState.cwd), [a,b,a,b])
  assert.equal(apply({ ...command, paths:[a,b] }).threads[1].chatState.sessionId, 'old-session')
})

test('a legacy project can explicitly relocate its only folder before IDs are persisted', t => {
  const { a,b,c,project,command,apply } = fixture(t)
  const legacy = { ...project, space:undefined }
  const moved = apply({ ...command, home:'default', paths:[c], folderIds:[project.id] }, legacy)
  assert.notEqual(moved.projects[0].space.folders[0].id, project.id)
  assert.deepEqual(moved.threads.map(row=>row.chatState.cwd), [c,b,c,b])
  const replaced = apply({ ...command, home:'default', paths:[c] }, legacy)
  assert.deepEqual(replaced.threads.map(row=>row.chatState.cwd), [a,b,a,b])
})

test('first-time app creation canonicalizes both explicit and implicit legacy cwd without reusing the old CLI session', async t => {
  const { root,a,b,project,threads,command,apply } = fixture(t)
  const alias = join(root, 'old-project-link')
  symlinkSync(a, alias, 'dir')
  const legacy = { ...project, path:alias, space:undefined }
  threads[0].chatState.cwd = alias
  const result = apply({ ...command, paths:[alias], home:'create' }, legacy)
  const upgraded = result.projects[0]
  assert.equal(upgraded.path, a)
  assert.equal(upgraded.space.home.root, join(a, '.agentos', 'pages', 'home'))
  assert.deepEqual(result.threads.map(row=>row.chatState.cwd), [a,b,a,b])
  for (const index of [0,2]) {
    const thread = result.threads[index]
    assert.equal((await projectDirectories(upgraded, thread))?.cwd, a)
    assert.equal(thread.chatState.sessionId, undefined)
    assert.equal(thread.chatState.sessionBackendId, undefined)
    assert.deepEqual(thread.chatState.items, [{id:'kept-item'}])
  }
  assert.deepEqual(result.threads[3], threads[3])
  assert.equal(threads[0].chatState.cwd, alias)
})

test('a retained legacy alias follows its verified index after promotion while a removed alias remains disconnected', async t => {
  const { root,a,b,c,project,threads,command,apply } = fixture(t)
  const alias = join(root, 'old-project-link')
  symlinkSync(a, alias, 'dir')
  const legacy = { ...project, path:alias, space:undefined }
  threads[0].chatState.cwd = alias
  const kept = apply({ ...command, paths:[c,alias], home:'default' }, legacy)
  assert.equal(kept.projects[0].path, c)
  assert.deepEqual(kept.threads.map(row=>row.chatState.cwd), [a,b,a,b])
  assert.deepEqual(await projectDirectories(kept.projects[0], kept.threads[0]), { cwd:a, additionalDirectories:[c] })
  const removed = apply({ ...command, paths:[c], home:'default' }, legacy)
  assert.deepEqual(removed.threads.map(row=>row.chatState.cwd), [alias,b,alias,b])
  assert.equal(await projectDirectories(removed.projects[0], removed.threads[0]), null)
  assert.equal(removed.threads[0].chatState.sessionId, undefined)
})

test('a fresh workspace store reads relocated identity and chat state from disk', async t => {
  const { c, root, home, command, apply } = fixture(t)
  const state = apply({ ...command, folderIds:[null,'B'] })
  const profile = join(root, 'profile')
  mkdirSync(profile)
  const chat = state.threads.find(row => row.id === 'second')
  const snapshot = {
    ...state,
    sidebarPrefs:{ collapsed:false, collapsedProjectIds:[], projectOrderIds:['p'] },
    projects:state.projects.map(row => ({ ...row, createdAt:1 })),
    threads:[{
      ...chat, title:'Work', createdAt:1, updatedAt:2, creationSource:{ kind:'user' },
      chatState:{ ...chat.chatState, items:[{
        id:'question', type:'message', role:'user', content:'keep this chat', status:'done', createdAt:1,
      }] },
    }],
  }
  await new ChatWorkspaceStore(profile).save(snapshot)
  function checkReload() {
    const loaded = new ChatWorkspaceStore(profile).read()
    assert.equal(loaded.projects[0].space.folders[1].id, 'B')
    assert.equal(loaded.projects[0].space.folders[1].path, c)
    assert.deepEqual(loaded.projects[0].space.home, home)
    assert.equal(loaded.threads[0].chatState.cwd, c)
    assert.equal(loaded.threads[0].chatState.sessionId, undefined)
    assert.equal(loaded.threads[0].chatState.items[0].content, 'keep this chat')
  }
  checkReload()
  if (existsSync(join(profile, 'chat-workspace.sqlite'))) {
    renameSync(join(profile,'chat-workspace.json'), join(profile,'saved.json'))
    checkReload()
  }
})

test('reject malformed, duplicated, cross-project and conflicting folder claims before binding', t => {
  const { a,b,c,d,root,project,command } = fixture(t)
  for (const folderIds of [[], ['B'], ['A','A'], [false,null], [' ',null], [null,'b\u0000'], [undefined,'B'], [null,null], null]) {
    assert.equal(parseWorkspaceCommand({ ...command, folderIds }).ok, false)
  }
  assert.equal(parseWorkspaceCommand({ ...command, projectId:undefined, folderIds:['A',null] }).ok, false)
  const alias = join(root,'alias')
  symlinkSync(b, alias, 'dir')
  for (const [paths, folderIds] of [
    [[a,c],[null,'other-id']], [[c,d],['B','B']], [[b,a],['A','B']],
    [[alias,c],['A',null]], [[c,b],['B',null]], [[c,d],['p',null]],
  ]) {
    assert.throws(() => prepareProjectSpace({ ...command, paths, folderIds }, project), /文件夹/)
  }
})
