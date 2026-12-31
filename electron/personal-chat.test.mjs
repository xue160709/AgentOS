import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, symlinkSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildSync } from 'esbuild'

const mod = { exports: {} }
const out = buildSync({
  platform: 'node', bundle: true, packages: 'external', write: false, format: 'cjs',
  stdin: {
    resolveDir: process.cwd(),
    contents: [
      'src/bot-profiles', 'src/components/workspace-session', 'src/workspace-commands', 'src/chat-workspace-persistence',
      'electron/bot-boundaries', 'electron/personal-chat', 'electron/chat-connection-test',
      'electron/agent-home-paths', 'electron/project-chat-broker', 'electron/collaboration/turn',
    ].map(file => "export * from './" + file + "'").join('\n'),
  },
})
Function('require', 'module', 'exports', out.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports)
const {
  PERSONAL_HOME_ID: id, isInternalHome, ensurePersonalChat, matchesPersonalHome,
  botSessionOwner, guardLegacyBotAccess, restoreWorkspaceSessionState, orderedWorkspaceProjectIds,
} = mod.exports

const empty = () => ({ activeProjectId: '', activeThreadId: '', projects: [], threads: [], activeWorkspaceTabId: '' })
function fixture(t, state = empty()) {
  const root = mkdtempSync(join(tmpdir(), 'agentos-personal-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let writes = 0
  const store = { read: () => state, save: next => { writes++; state = next; return next } }
  return { root, store, writes: () => writes }
}

test('AC-PERSONAL-001/005 one main-owned workspace, no synthetic conversation or visible project', async t => {
  const { root, store, writes } = fixture(t)
  await ensurePersonalChat(store, root)
  const state = await ensurePersonalChat(store, root)
  assert.equal(writes(), 1)
  assert.equal(state.projects.length, 1)
  assert.equal(state.threads.length, 0)
  assert.ok(isInternalHome(id))
  assert.equal(restoreWorkspaceSessionState(state).activeProjectId, id)
  assert.deepEqual(orderedWorkspaceProjectIds(state.projects, [id]), [])
  assert.ok(matchesPersonalHome(state.projects[0], root))
})

test('AC-PERSONAL-003/005 personal chat neither replaces a migrated project nor borrows its history', async t => {
  const legacy = { ...empty(), projects: [{ id: 'p', path: '/user' }], activeProjectId: 'p',
    threads: [{ id: 'old', projectId: 'p', chatState: {} }], activeThreadId: 'old' }
  const { store, root } = fixture(t, legacy)
  const state = await ensurePersonalChat(store, root)
  assert.equal(restoreWorkspaceSessionState(state).activeThreadId, 'old')
  const personal = restoreWorkspaceSessionState({ ...state, activeProjectId: id, activeThreadId: '' })
  assert.equal(personal.activeProjectId, id)
  assert.equal(personal.activeThreadId, '')
  assert.deepEqual(orderedWorkspaceProjectIds(state.projects, []), ['p'])
})

test('AC-PERSONAL-005 failed import cannot mask the original local project; retry imports before creating a home', async t => {
  const { root, store, writes } = fixture(t, null)
  await assert.rejects(ensurePersonalChat(store, root), /workspace-unavailable/)
  assert.equal(writes(), 0)
  const existing = { ...empty(), projects: [{ id: 'old', name: 'Old', path: '/old', createdAt: 11, updatedAt: 11 }],
    activeProjectId: 'old', workspaceRevision: 5 }
  const previous = { window: globalThis.window, localStorage: globalThis.localStorage }
  t.after(() => Object.assign(globalThis, previous))
  globalThis.localStorage = { getItem: key => key === mod.exports.CHAT_WORKSPACE_STORAGE_KEY ? JSON.stringify(existing) : null }
  let blocked = true, prepared = 0
  globalThis.window = {
    projectChat: {}, desktop: {
      getChatWorkspace: async () => store.read(),
      saveChatWorkspace: async state => {
        if (blocked) throw Error('disk unavailable')
        return store.save(state)
      },
      preparePersonalChat: async () => {
        prepared++
        assert.equal(store.read().projects[0].id, 'old')
        return ensurePersonalChat(store, root)
      },
    },
  }
  const fallback = await mod.exports.loadMainChatWorkspace()
  assert.deepEqual(fallback.projects.map(p => p.id), ['old'])
  assert.equal(prepared, 0)
  assert.equal(writes(), 0)
  blocked = false
  const restored = await mod.exports.loadMainChatWorkspace()
  assert.deepEqual(restored.projects.map(p => p.id), ['old', id])
  assert.equal(restored.activeProjectId, 'old')
  assert.equal(prepared, 1)
  globalThis.window.desktop.legacyChat = true
  assert.deepEqual((await mod.exports.loadMainChatWorkspace()).projects.map(p => p.id), ['old'])
  assert.equal(store.read().projects.length, 2)
})

test('AC-PERSONAL-004 refuse substituted locations and prevent legacy session takeover', async t => {
  const { root, store } = fixture(t)
  const state = await ensurePersonalChat(store, root)
  const home = state.projects[0]
  const thread = { projectId: id, id: 'personal', chatState: { sessionId: 'private' } }
  state.threads = [thread]
  assert.deepEqual(botSessionOwner(state, 'private'), { threadId: 'personal', stamp: id })
  assert.throws(() => guardLegacyBotAccess(root, state, { sessionId: 'private' }))
  assert.equal(matchesPersonalHome({ ...home, space: { folders: [] } }, root), false)
  assert.equal(matchesPersonalHome({ ...home, path: root }, root), false)
  rmSync(home.path, { recursive: true })
  mkdirSync(join(root, 'redirect'))
  symlinkSync(join(root, 'redirect'), home.path, 'dir')
  assert.equal(matchesPersonalHome(home, root), false)
  await assert.rejects(ensurePersonalChat(store, root))
})

const pick = { backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-5.4' }
test('AC-PERSONAL-010 native confirmation precedes one isolated, fixed, tool-free turn', async () => {
  const { createConnectionTest, textTurn } = mod.exports
  const testConnection = createConnectionTest()
  let confirms = 0, turns = 0, cwd, reset = 0
  const phases = []
  const cli = {
    id: 'codex', isEnabled: () => true, resetThread: async () => { reset++ },
    runTurn: async request => {
      turns++
      cwd = request.cwd
      phases.push('turn')
      assert.equal(request.textOnly, true)
      assert.equal(request.prompt, 'Reply only with OK.')
      assert.deepEqual(request.modelPick, pick)
      assert.deepEqual(Object.keys(request.payload).sort(), ['modelPick', 'text', 'threadId'])
      assert.equal((await request.requestPermission()).behavior, 'deny')
      assert.equal((await request.checkRuntimeMutation()).allowed, false)
      assert.equal(request.sessionId, undefined)
      assert.deepEqual(request.agents, {})
      request.emit({ type: 'result', result: 'OK' })
    },
  }
  const services = {
    resolve: () => ({ label: 'Tool account', identity: 'original' }),
    confirm: async label => {
      assert.equal(label, 'Codex · Tool account · gpt-5.4')
      phases.push('confirm')
      return ++confirms > 1
    },
    prepare: async () => { phases.push('prepare') },
    turn: request => textTurn({ get: () => cli }, () => {}, request),
  }
  const untrusted = { ...pick, text: 'never forward', cwd: '/private', sessionId: 'do-not-use', tools: true }
  assert.equal(await testConnection(untrusted, services), 'cancelled')
  assert.equal(turns, 0)
  assert.equal(await testConnection(untrusted, services), 'replied')
  assert.deepEqual(phases, ['confirm', 'confirm', 'prepare', 'turn'])
  assert.equal(turns, 1)
  assert.equal(reset, 1)
  assert.equal(existsSync(cwd), false)
})

test('AC-PERSONAL-010 target change, duplicate click, no reply and failures never send to a fallback', async () => {
  const testConnection = mod.exports.createConnectionTest()
  let identity = 'original', attempts = 0
  const gate = Promise.withResolvers()
  const services = {
    resolve: () => ({ label: 'Tool account', identity }),
    confirm: async () => gate.promise,
    prepare: async () => {},
    turn: async () => { attempts++; throw Error('private diagnostic must stay in Main') },
  }
  assert.equal(await testConnection({ ...pick, backendId: 'other' }, services), 'changed')
  const first = testConnection(pick, services)
  assert.equal(await testConnection(pick, services), 'busy')
  identity = 'new'
  gate.resolve(true)
  assert.equal(await first, 'changed')
  assert.equal(attempts, 0)
  assert.equal(await testConnection(pick, { ...services, prepare: async () => { identity = 'swapped' } }), 'changed')
  assert.equal(attempts, 0)
  assert.equal(await testConnection(pick, services), 'failed')
  assert.equal(attempts, 1)
  assert.equal(await testConnection(pick, { ...services, turn: async () => ({ text: ' ' }) }), 'failed')
})

test('AC-PERSONAL-004 broker confines the personal turn, refuses project roles and rejects a substituted cwd', async t => {
  const { ProjectChatBroker, selectAgentHome } = mod.exports
  const { root, store } = fixture(t)
  selectAgentHome(root, join(root, 'legacy'))
  const state = await ensurePersonalChat(store, root)
  const personal = state.projects[0]
  state.projects.push({ id: 'real', path: '/selected-project', name: 'Selected project' })
  const submitted = []
  const broker = new ProjectChatBroker({
    store, runner: { resetThread: async () => {}, submit: payload => { submitted.push(payload); return { requestId: 'q1' } } },
    broadcast() {}, onProjectRunStarting() { throw Error('personal chat must not start a project runtime') },
    readProjectDefault() { throw Error('personal chat must not inherit a project model') },
  })
  const input = { projectId: id, title: 'Personal', source: 'user' }
  for (const spoof of [{ source: 'app-command' }, { purpose: 'home-plugin-card-customization' }, { skill: { path: '/other' } }]) {
    assert.equal((await broker.createThread({ ...input, ...spoof })).ok, false)
  }
  const created = await broker.createThread(input)
  assert.equal(created.ok, true)
  const threadId = created.value.threadId
  const thread = store.read().threads.find(t => t.id === threadId)
  const message = { projectId: id, threadId, text: 'test', modelPick: pick }
  const main = { mainWindow: true, projectRuntimePrompt: true }
  assert.equal((await broker.submitRun(message, { mainWindow: false })).ok, false)
  await assert.rejects(broker.bindBot({ projectId: id, threadId, botId: 'test' }))
  thread.chatState.cwd = '/selected-project'
  assert.equal((await broker.submitRun(message, main)).error.code, 'project-path-missing')
  thread.chatState.cwd = personal.path
  assert.equal(submitted.length, 0)
  const accepted = await broker.submitRun({ ...message, cwd: '/selected-project', additionalDirectories: ['/selected-project'] }, main)
  assert.equal(accepted.ok, true, JSON.stringify(accepted))
  assert.equal(submitted.length, 1)
  const request = submitted[0]
  assert.equal(request.cwd, personal.path)
  assert.deepEqual(request.additionalDirectories, [])
  assert.equal(request.privateAudience, true)
  assert.equal(request.projectRuntimePrompt, false)
  assert.equal(request.libraryRefs, undefined)
  assert.deepEqual(Object.getOwnPropertySymbols(request).map(s => s.description), ['personal-turn'])
})
