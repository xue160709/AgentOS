import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const testDir = dirname(fileURLToPath(import.meta.url))

function loadChatWorkspaceStore() {
  return loadTsModule(resolve(testDir, './chat-workspace-store.ts'))
}

function loadTsModule(modulePath, cache = new Map()) {
  const resolvedPath = resolve(modulePath)
  const cached = cache.get(resolvedPath)
  if (cached) return cached.exports

  const source = readFileSync(resolvedPath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: resolvedPath,
  })
  const module = { exports: {} }
  cache.set(resolvedPath, module)
  const localRequire = (specifier) => {
    if (specifier.startsWith('.')) {
      const candidate = resolve(dirname(resolvedPath), `${specifier}.ts`)
      if (existsSync(candidate)) return loadTsModule(candidate, cache)
    }
    return createRequire(resolvedPath)(specifier)
  }
  Function('exports', 'module', 'require', outputText)(module.exports, module, localRequire)
  return module.exports
}

async function withTempUserData(callback) {
  const userDataPath = await mkdtemp(join(tmpdir(), 'agentos-chat-workspace-'))
  try {
    return await callback(userDataPath)
  } finally {
    await rm(userDataPath, { recursive: true, force: true })
  }
}

function hasSqlite() {
  try {
    execFileSync('sqlite3', ['-version'], { stdio: ['ignore', 'ignore', 'ignore'] })
    return true
  } catch {
    return false
  }
}

function createWorkspaceState({ activeThreadId = 'thread-old', threads = [createThread('thread-old', 100)] } = {}) {
  return {
    activeProjectId: 'project-1',
    activeThreadId,
    projects: [
      {
        id: 'project-1',
        name: 'Project',
        path: '/project',
        createdAt: 1,
        updatedAt: Math.max(...threads.map((thread) => thread.updatedAt)),
      },
    ],
    threads,
    sidebarPrefs: {
      collapsed: false,
      collapsedProjectIds: [],
      projectOrderIds: ['project-1'],
    },
  }
}

function createThread(id, updatedAt) {
  return {
    id,
    projectId: 'project-1',
    title: id === 'thread-new' ? 'New persisted chat' : 'Old chat',
    createdAt: updatedAt,
    updatedAt,
    creationSource: id === 'thread-new' ? { kind: 'app-command' } : { kind: 'user' },
    chatState: {
      model: 'Claude Agent',
      items: [
        {
          type: 'message',
          id: `message-${id}`,
          role: 'user',
          content: id === 'thread-new' ? 'new content that must survive restart' : 'old content',
          status: 'done',
          createdAt: updatedAt,
          completedAt: updatedAt,
        },
      ],
    },
  }
}

test('Chat Workspace Store normalizes legacy source and round-trips creation source', async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()
  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath)
    await store.save(createWorkspaceState({ threads: [createThread('thread-new', 100), { ...createThread('thread-old', 90), creationSource: { kind: 'website', bindingId: 'binding-1', receivedAt: 88 } }] }))
    const restored = store.read()
    assert.deepEqual(restored.threads.map((thread) => thread.creationSource), [
      { kind: 'app-command' }, { kind: 'website', bindingId: 'binding-1', receivedAt: 88 },
    ])
  })
})

test('Chat Workspace Store restores creation_source_json without JSON and normalizes null or invalid SQLite values', { skip: !hasSqlite() }, async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()
  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath)
    await store.save(createWorkspaceState({
      threads: [{ ...createThread('thread-old', 90), creationSource: { kind: 'website', bindingId: 'binding-sqlite', receivedAt: 88 } }],
    }))
    await rm(join(userDataPath, 'chat-workspace.json'))

    const restored = new ChatWorkspaceStore(userDataPath).read()
    assert.deepEqual(restored.threads[0].creationSource, { kind: 'website', bindingId: 'binding-sqlite', receivedAt: 88 })

    const dbPath = join(userDataPath, 'chat-workspace.sqlite')
    execFileSync('sqlite3', [dbPath, 'UPDATE threads SET creation_source_json = NULL;'])
    const legacy = new ChatWorkspaceStore(userDataPath).read()
    assert.deepEqual(legacy.threads[0].creationSource, { kind: 'user' })

    execFileSync('sqlite3', [dbPath, "UPDATE threads SET creation_source_json = '{invalid';"])
    const invalid = new ChatWorkspaceStore(userDataPath).read()
    assert.deepEqual(invalid.threads[0].creationSource, { kind: 'user' })
  })
})

test('Chat Workspace Store prefers newer JSON snapshot when SQLite index is stale', { skip: !hasSqlite() }, async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()

  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath)
    await store.save(createWorkspaceState())

    const freshState = createWorkspaceState({
      activeThreadId: 'thread-new',
      threads: [createThread('thread-new', 500), createThread('thread-old', 100)],
    })
    await writeFile(
      join(userDataPath, 'chat-workspace.json'),
      `${JSON.stringify({ ...freshState, savedAt: Date.now() + 10_000 }, null, 2)}\n`,
      'utf8',
    )

    const restored = store.read()
    assert.ok(restored)
    assert.equal(restored.activeThreadId, 'thread-new')
    assert.deepEqual(restored.threads.map((thread) => thread.id), ['thread-new', 'thread-old'])
    assert.equal(restored.threads[0].chatState.items[0].content, 'new content that must survive restart')
  })
})

test('Chat Workspace Store uses workspace revision before savedAt when both snapshots have revisions', { skip: !hasSqlite() }, async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()

  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath)
    await store.save({ ...createWorkspaceState(), workspaceRevision: 7 })

    const olderRevisionJson = createWorkspaceState({
      activeThreadId: 'thread-new',
      threads: [createThread('thread-new', 500), createThread('thread-old', 100)],
    })
    await writeFile(
      join(userDataPath, 'chat-workspace.json'),
      `${JSON.stringify({ ...olderRevisionJson, workspaceRevision: 6, savedAt: Date.now() + 60_000 }, null, 2)}\n`,
      'utf8',
    )

    const restored = store.read()
    assert.ok(restored)
    assert.equal(restored.workspaceRevision, 7)
    assert.equal(restored.activeThreadId, 'thread-old')
  })
})

test('Chat Workspace Store readback preserves neutral Workspace Tab create, open, close, and rename', { skip: !hasSqlite() }, async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()

  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath)
    const definition = {
      id: 'runtime-1',
      name: 'Demo',
      rootPath: '/demo',
      canonicalRoot: '/demo',
      packageManager: 'npm',
      devCommand: { executable: 'npm', args: ['run', 'dev'] },
      trustStatus: 'trusted',
      autoStart: true,
      createdAt: 1,
      updatedAt: 1,
    }
    const first = {
      ...createWorkspaceState(),
      workspaceRevision: 10,
      workspaceSchemaVersion: 3,
      runtimeDefinitions: [definition],
      workspaceTabs: [
        { id: 'tab-a', runtimeDefinitionId: definition.id, projectId: 'project-1', title: 'A', createdAt: 1, updatedAt: 1 },
        { id: 'tab-b', runtimeDefinitionId: definition.id, title: 'B', createdAt: 2, updatedAt: 2 },
      ],
      activeWorkspaceTabId: 'tab-a',
      // Compatibility aliases must never override the neutral fields on a new write.
      localAppDefinitions: [],
      localAppTabs: [],
      activeLocalAppTabId: '',
    }
    await store.save(first)

    const created = store.read()
    assert.ok(created)
    assert.deepEqual(created.runtimeDefinitions.map((item) => item.id), [definition.id])
    assert.deepEqual(created.runtimeDefinitions[0].owner, { kind: 'workspace' })
    assert.deepEqual(created.workspaceTabs.map((tab) => tab.id), ['tab-a', 'tab-b'])
    assert.equal(created.workspaceTabs[0].projectId, 'project-1')
    assert.equal(created.activeWorkspaceTabId, 'tab-a')

    await store.save({
      ...first,
      workspaceRevision: 11,
      activeWorkspaceTabId: 'tab-b',
    })
    const opened = store.read()
    assert.ok(opened)
    assert.equal(opened.activeWorkspaceTabId, 'tab-b')

    await store.save({
      ...first,
      workspaceRevision: 12,
      workspaceTabs: [first.workspaceTabs[1]],
      activeWorkspaceTabId: 'tab-b',
    })

    const closed = store.read()
    assert.ok(closed)
    assert.deepEqual(closed.workspaceTabs.map((tab) => tab.id), ['tab-b'])
    assert.equal(closed.activeWorkspaceTabId, 'tab-b')

    await store.save({
      ...first,
      workspaceRevision: 13,
      workspaceTabs: [{ ...first.workspaceTabs[1], title: 'Renamed' }],
      activeWorkspaceTabId: 'tab-b',
    })
    const renamed = store.read()
    assert.ok(renamed)
    assert.equal(renamed.workspaceTabs[0].title, 'Renamed')
    assert.equal(renamed.activeWorkspaceTabId, 'tab-b')
    assert.equal(renamed.workspaceRevision, 13)
  })
})

test('Chat Workspace Store preserves project Runtime owner while removing a project-owned Workspace Tab reference', async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()
  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath)
    const projectRuntime = {
      id: 'project-runtime', owner: { kind: 'project', projectId: 'project-1' }, name: 'Project Runtime', rootPath: '/project/.agentos', canonicalRoot: '/project/.agentos',
      packageManager: 'npm', devCommand: { executable: 'npm', args: ['run', 'dev'] }, trustStatus: 'trusted', autoStart: false, createdAt: 1, updatedAt: 1,
    }
    await store.save({
      ...createWorkspaceState(), workspaceRevision: 1, runtimeDefinitions: [projectRuntime],
      workspaceTabs: [{ id: 'invalid-project-tab', runtimeDefinitionId: projectRuntime.id, title: 'Invalid', createdAt: 1, updatedAt: 1 }],
    })
    const restored = store.read()
    assert.ok(restored)
    assert.deepEqual(restored.runtimeDefinitions[0].owner, { kind: 'project', projectId: 'project-1' })
    assert.deepEqual(restored.workspaceTabs, [])
  })
})

test('Chat Workspace Store keeps an explicit serve override and rejects an unknown one', async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()
  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath)
    const base = {
      owner: { kind: 'workspace' }, name: 'Runtime', rootPath: '/runtime', canonicalRoot: '/runtime',
      packageManager: 'npm', devCommand: { executable: 'npm', args: ['run', 'dev'] }, trustStatus: 'trusted', autoStart: false, createdAt: 1, updatedAt: 1,
    }
    await store.save({
      ...createWorkspaceState(),
      workspaceRevision: 1,
      runtimeDefinitions: [
        { ...base, id: 'keep-running', serveOverride: 'server' },
        { ...base, id: 'saved-preview', serveOverride: 'artifact' },
        { ...base, id: 'unknown-choice', serveOverride: 'development' },
        { ...base, id: 'automatic' },
      ],
    })
    const restored = store.read()
    assert.ok(restored)
    const override = (id) => restored.runtimeDefinitions.find((item) => item.id === id)?.serveOverride
    assert.equal(override('keep-running'), 'server')
    assert.equal(override('saved-preview'), 'artifact')
    assert.equal(override('unknown-choice'), undefined)
    assert.equal(override('automatic'), undefined)
  })
})

test('Chat Workspace Store does not resurrect stale SQLite rows after an empty workspace save', { skip: !hasSqlite() }, async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()

  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath)
    await store.save(createWorkspaceState())
    await store.save({
      workspaceRevision: 20,
      activeProjectId: '',
      activeThreadId: '',
      projects: [],
      threads: [],
      sidebarPrefs: {
        projectsCleared: true,
        collapsed: false,
        collapsedProjectIds: [],
        projectOrderIds: [],
      },
    })

    const restored = store.read()
    assert.ok(restored)
    assert.equal(restored.workspaceRevision, 20)
    await rm(join(userDataPath, 'chat-workspace.json'))
    const fromDatabase = new ChatWorkspaceStore(userDataPath).read()
    assert.equal(fromDatabase.workspaceRevision, 20)
    assert.equal(restored.sidebarPrefs.projectsCleared, true)
    assert.equal(fromDatabase.sidebarPrefs.projectsCleared, true)
    assert.deepEqual(fromDatabase.projects, [])
    assert.deepEqual(restored.projects, [])
    assert.deepEqual(restored.threads, [])
  })
})

test('Chat Workspace Store history search index remains substitutable for chat search', async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()

  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath)
    await store.save(createWorkspaceState({
      activeThreadId: 'thread-new',
      threads: [createThread('thread-new', 500), createThread('thread-old', 100)],
    }))

    const result = store.searchChatHistory('', 'survive restart', { limit: 8 })
    assert.equal(result.ok, true)
    assert.equal(result.items[0]?.threadId, 'thread-new')
  })
})

test('Chat Workspace Store round-trips a local-app-only snapshot through JSON and SQLite metadata', { skip: !hasSqlite() }, async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()

  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath)
    const state = {
      workspaceRevision: 3,
      activeProjectId: '',
      activeThreadId: '',
      projects: [],
      threads: [],
      sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: [] },
      localAppDefinitions: [{
        id: 'local-only', name: 'Fixture', rootPath: '/fixture', canonicalRoot: '/fixture',
        packageManager: 'npm', devCommand: { executable: 'npm', args: ['run', 'dev'] },
        trustStatus: 'trusted', autoStart: true, createdAt: 10, updatedAt: 20,
      }],
      localAppTabs: [{ id: 'local-tab', localAppId: 'local-only', title: 'Fixture', createdAt: 10, updatedAt: 20 }],
      activeLocalAppTabId: 'local-tab',
      workspaceSchemaVersion: 2,
      snapshotComplete: true,
    }
    await store.save(state)
    const restored = store.read()
    assert.ok(restored)
    assert.equal(restored.projects.length, 0)
    assert.equal(restored.localAppDefinitions[0].id, 'local-only')
    assert.equal(restored.localAppTabs[0].id, 'local-tab')
    assert.equal(restored.activeLocalAppTabId, 'local-tab')
  })
})

test('Chat Workspace Store falls back to JSON when SQLite save fails', async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()

  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath)
    store.saveDatabaseIndex = () => false
    const saved = await store.save(createWorkspaceState())
    assert.equal(store.read().activeThreadId, saved.activeThreadId)
  })
})

test('Chat Workspace Store falls back to SQLite when JSON atomic replace fails', { skip: !hasSqlite() }, async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()

  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath)
    store.saveJsonSnapshot = async () => false
    const saved = await store.save(createWorkspaceState())
    assert.equal(store.read().activeThreadId, saved.activeThreadId)
  })
})

test('Chat Workspace Store rejects only when both snapshot media fail', async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()

  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath)
    store.saveDatabaseIndex = () => false
    store.saveJsonSnapshot = async () => false
    await assert.rejects(() => store.save(createWorkspaceState()), /workspace-save-failed/)
  })
})

test('shared rollout reader preserves the valid prefix of an ordinary Project Thread', { skip: !hasSqlite() }, async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()
  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath)
    await store.save(createWorkspaceState())
    const dbPath = join(userDataPath, 'chat-workspace.sqlite')
    const rolloutPath = execFileSync('sqlite3', [dbPath, "SELECT rollout_path FROM threads WHERE id = 'thread-old';"], { encoding: 'utf8' }).trim()
    await writeFile(rolloutPath, `${readFileSync(rolloutPath, 'utf8')}{invalid-json\n`, 'utf8')
    await rm(join(userDataPath, 'chat-workspace.json'))

    const restored = new ChatWorkspaceStore(userDataPath).read()
    assert.equal(restored.threads[0].chatState.items[0].content, 'old content')
  })
})

test('streaming stages in memory, survives reads, and flushes the newest delta', async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()
  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath, { durableFlushDelayMs: 60_000 })
    const workspacePath = join(userDataPath, 'chat-workspace.json')

    // One committed baseline: what a crash mid-stream must fall back to.
    await store.save(createWorkspaceState({ threads: [createThread('thread-old', 100)] }))
    const committedRaw = readFileSync(workspacePath, 'utf8')

    const stageDelta = (length) => {
      const thread = createThread('thread-old', 100 + length)
      thread.chatState.items = [
        ...thread.chatState.items,
        { type: 'message', id: 'assistant-1', role: 'assistant', content: 'x'.repeat(length), status: 'streaming', createdAt: 100 },
      ]
      store.stage(createWorkspaceState({ threads: [thread] }))
    }
    for (let index = 1; index <= 6; index += 1) stageDelta(index)

    assert.equal(readFileSync(workspacePath, 'utf8'), committedRaw, 'staged deltas must not touch disk')
    assert.equal(store.hasPendingDurableWrite(), true)

    // Broadcasts and snapshot reads run on this path while a run streams: a read
    // must not roll the transcript back to the last durable commit, nor retire
    // the staged write that the next fold builds on.
    const observed = store.read()
    const item = observed.threads[0].chatState.items.find((entry) => entry.id === 'assistant-1')
    assert.equal(item.content.length, 6, 'a read during streaming must still see the staged delta')
    assert.equal(store.hasPendingDurableWrite(), true, 'reading must not retire the staged write')

    await store.flushPending()
    assert.equal(store.hasPendingDurableWrite(), false)

    const reopened = new ChatWorkspaceStore(userDataPath).read()
    const persisted = reopened.threads[0].chatState.items.find((entry) => entry.id === 'assistant-1')
    assert.equal(persisted.content.length, 6, 'flush must persist the newest staged delta')
  })
})

test('a staged write is retired by its deadline, and an explicit save supersedes it', async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()
  await withTempUserData(async (userDataPath) => {
    const store = new ChatWorkspaceStore(userDataPath, { durableFlushDelayMs: 10 })

    // Nothing staged: flushing is a no-op and writes no snapshot.
    await store.flushPending()
    assert.equal(existsSync(join(userDataPath, 'chat-workspace.json')), false)

    // The scheduled timer commits without an explicit flush.
    store.stage(createWorkspaceState({ threads: [createThread('thread-old', 100)] }))
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.equal(store.hasPendingDurableWrite(), false, 'the deadline must retire the staged write on its own')
    await store.flushPending()

    // A later explicit save carries the staged mutations and replaces them.
    store.stage(createWorkspaceState({ threads: [createThread('thread-old', 200)] }))
    await store.save(createWorkspaceState({ threads: [createThread('thread-new', 400)] }))
    assert.equal(store.hasPendingDurableWrite(), false, 'save must retire the staged write')

    const restored = new ChatWorkspaceStore(userDataPath).read()
    assert.deepEqual(restored.threads.map((thread) => thread.id), ['thread-new'])
  })
})

test('AC-CHAT-005 cold start interrupts orphaned steps without affecting hot reads or completed siblings', async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()
  await withTempUserData(async (path) => {
    const store = new ChatWorkspaceStore(path)
    const thread = createThread('thread-old', 100)
    const tool = { type:'tool', id:'tool:r:1', requestId:'r', toolUseId:'1', name:'Read', inputPreview:'a', status:'running' }
    const thinking = { type:'thinking', id:'thinking:r:t', requestId:'r', thinkingId:'t', title:'Think', content:'partial', status:'running' }
    const child = { type:'subagent', id:'agent:r:1', requestId:'r', agentKey:'1', status:'running', steps:[tool,thinking] }
    thread.chatState.items.push(tool, thinking, child, { ...child, id:'agent:r:2', agentKey:'2', status:'done', steps:[], result:'report' },
      { type:'message', id:'assistant-r', role:'assistant', status:'streaming', content:'partial reply' })
    store.stage(createWorkspaceState({ threads:[thread] }))
    await store.flushPending()
    assert.equal(store.read().threads[0].chatState.items.at(-1).status, 'streaming')
    const next = new ChatWorkspaceStore(path)
    for (const state of [next.read(), next.read()]) {
      const items = state.threads[0].chatState.items
      assert.deepEqual(items.map(i=>i.status), ['done','cancelled','cancelled','cancelled','done','cancelled'])
      assert.deepEqual(items[3].steps.map(i=>i.status), ['cancelled','cancelled'])
      assert.equal(items[3].steps[1].content,'partial')
      assert.equal(items[4].result,'report')
      assert.equal(items[5].content,'partial reply')
    }
  })
})

const botRef = { id: 'planner', name: '林舟' }
const previousBot = { id: 'reviewer', name: '旧称' }
const botHome = { id: 'bot-home:planner', name: '林舟', path: '/private/bots/planner/work', createdAt: 1, updatedAt: 100 }

function botWorkspace() {
  const chat = createThread('chat', 100)
  chat.bot = {
    active: botRef, participants: [previousBot, botRef], sessionStamp: 'private-stamp',
    previousModelPick: { backendId: 'codex', providerId: 'native', anthropicModel: 'gpt-model' },
  }
  chat.chatState = {
    ...chat.chatState, cwd: '/project', sessionId: 'project-handle', sessionBackendId: 'codex',
    items: [
      { ...chat.chatState.items[0], bot: previousBot },
      { type: 'message', id: 'reply', role: 'assistant', bot: previousBot, content: '以往建议', status: 'done' },
      { type: 'message', id: 'new', role: 'user', bot: botRef, content: '改进建议', status: 'done' },
      { type: 'message', id: 'pending', role: 'assistant', bot: botRef, content: '', status: 'streaming' },
    ],
  }
  const direct = createThread('direct', 200)
  direct.projectId = botHome.id
  direct.bot = { active: botRef, participants: [botRef], sessionStamp: 'direct-stamp' }
  Object.assign(direct.chatState, { cwd: botHome.path, sessionId: 'private-handle', sessionBackendId: 'claude-code' })
  Object.assign(direct.chatState.items[0], { bot: botRef, content: 'independent conversation' })
  const state = createWorkspaceState({ activeThreadId: chat.id, threads: [chat, direct, createThread('legacy', 90)] })
  state.projects.push({ ...botHome })
  return state
}

test('AC-BOT-003/004/009 restart preserves the sole project thread, authors, private chat and CLI identities', async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()
  const { publicBotWorkspace, validatedWorkspaceMirror } = loadTsModule(resolve(testDir, './workspace-mirror-policy.ts'))
  await withTempUserData(async dir => {
    const state = botWorkspace()
    const expected = structuredClone(state)
    const [chat, direct] = state.threads
    chat.bot.active = { ...chat.bot.active, memory: 'unsafe-memory' }
    chat.bot.previousModelPick.accessToken = 'unsafe-token'
    chat.chatState.items[0].bot = { ...previousBot, instructions: 'unsafe-instructions' }
    const store = new ChatWorkspaceStore(dir)
    await store.save(state)
    const json = readFileSync(join(dir, 'chat-workspace.json'), 'utf8')
    assert.doesNotMatch(json, /unsafe-/)
    const restart = new ChatWorkspaceStore(dir).read()
    assert.deepEqual(restart.threads.find(t => t.id === 'chat').bot, expected.threads[0].bot)
    assert.equal(restart.threads.find(t => t.id === 'chat').chatState.items.at(-1).status, 'cancelled')
    assert.equal(restart.threads.find(t => t.id === 'legacy').bot, undefined)
    const projection = publicBotWorkspace(restart)
    assert.doesNotMatch(JSON.stringify(projection), /private-stamp|direct-stamp|private-handle|project-handle/)
    const checked = validatedWorkspaceMirror(projection, restart)
    assert.deepEqual(checked.threads.find(t => t.id === 'chat').bot, expected.threads[0].bot)
    assert.equal(checked.threads.find(t => t.id === 'direct').chatState.sessionId, 'private-handle')
    const archived = checked.threads.find(t => t.id === 'chat')
    archived.archivedAt = 300
    archived.bot = { participants: archived.bot.participants }
    archived.chatState.sessionId = undefined
    archived.chatState.sessionBackendId = undefined
    await store.save(checked)
    if (hasSqlite()) {
      const db = join(dir, 'chat-workspace.sqlite')
      const rollout = execFileSync('sqlite3', [db, "SELECT rollout_path FROM threads WHERE id = 'chat';"], { encoding: 'utf8' }).trim()
      assert.ok(rollout.startsWith(join(dir, 'chat-sessions')))
      const text = readFileSync(rollout, 'utf8')
      assert.doesNotMatch(text, /unsafe-/)
      assert.deepEqual(JSON.parse(text.split('\n')[0]).payload.bot, archived.bot)
      await rm(join(dir, 'chat-workspace.json'))
    }
    const cold = new ChatWorkspaceStore(dir)
    const recovered = cold.read()
    assert.equal(recovered.threads.length, 3)
    const original = recovered.threads.find(t => t.id === 'chat')
    assert.equal(original.archivedAt, 300)
    assert.deepEqual(original.bot, archived.bot)
    assert.deepEqual(original.chatState.items.map(item => item.bot), [previousBot, previousBot, botRef, botRef])
    const restoredPrivate = recovered.threads.find(t => t.id === direct.id)
    assert.deepEqual(restoredPrivate.bot, direct.bot)
    assert.equal(restoredPrivate.chatState.sessionId, 'private-handle')
    assert.equal(restoredPrivate.chatState.sessionBackendId, 'claude-code')
    assert.equal(cold.searchChatHistory(botHome.id, 'independent conversation').items[0]?.threadId, direct.id)
  })
})

test('AC-BOT-009 existing SQLite workspaces gain nullable bot metadata without losing legacy sessions', { skip: !hasSqlite() }, async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()
  await withTempUserData(async dir => {
    const old = createWorkspaceState()
    old.threads[0].chatState.sessionId = 'ordinary'
    await new ChatWorkspaceStore(dir).save(old)
    const db = join(dir, 'chat-workspace.sqlite')
    execFileSync('sqlite3', [db, 'ALTER TABLE threads DROP COLUMN bot_json;'])
    await rm(join(dir, 'chat-workspace.json'))
    const recovered = new ChatWorkspaceStore(dir).read()
    assert.equal(recovered.threads[0].chatState.sessionId, 'ordinary')
    assert.equal(recovered.threads[0].bot, undefined)
    assert.match(execFileSync('sqlite3', [db, 'PRAGMA table_info(threads);'], { encoding: 'utf8' }), /bot_json/)
  })
})

test('AC-BOT-007 mirror rejects forged homes, bindings, contributions, session handles and cross-project moves', () => {
  const { validatedWorkspaceMirror } = loadTsModule(resolve(testDir, './workspace-mirror-policy.ts'))
  const state = botWorkspace()
  assert.throws(() => validatedWorkspaceMirror(state, null))
  for (const mutate of [
    s => { s.projects[1].path = '/other' },
    s => { s.projects.push({ ...s.projects[1], path: '/other' }) },
    s => { s.projects.pop() },
    s => { s.threads[0].bot.active = previousBot },
    s => { s.threads[0].bot.participants.pop() },
    s => { s.threads[0].bot.sessionStamp = 'spoof' },
    s => { delete s.threads[0].bot },
    s => { s.threads[0].chatState.items[1].bot.name = '篡改' },
    s => { s.threads[0].chatState.items[3].content = 'forged' },
    s => { s.threads[0].chatState.items.pop() },
    s => { s.threads[0].chatState.sessionId = 'foreign-handle' },
    s => { s.threads[0].chatState.cwd = '/other' },
    s => { s.threads[1].projectId = 'project-1' },
    s => { s.threads[2].projectId = botHome.id },
    s => { s.threads[2].chatState.sessionId = 'private-handle' },
    s => { s.threads[2].chatState.sessionId = 'retired-private-handle' },
    s => { s.threads[2].chatState.items[0].bot = botRef },
    s => { s.threads[2].bot = { participants: [botRef] } },
  ]) {
    const proposed = structuredClone(state)
    mutate(proposed)
    assert.throws(() => validatedWorkspaceMirror(proposed, state), String(mutate))
  }
  const projection = structuredClone(state)
  for (const thread of projection.threads.filter(t => t.bot)) {
    delete thread.bot.sessionStamp
    delete thread.chatState.sessionId
    delete thread.chatState.sessionBackendId
    delete thread.chatState.cwd
  }
  projection.activeProjectId = botHome.id
  projection.activeThreadId = 'direct'
  const trusted = validatedWorkspaceMirror(projection, state)
  assert.equal(trusted.activeThreadId, 'direct')
  assert.equal(trusted.threads[1].chatState.cwd, botHome.path)
  assert.equal(trusted.threads[0].chatState.sessionId, 'project-handle')
  assert.equal(trusted.threads[1].bot.sessionStamp, 'direct-stamp')
})

test('AC-BOT-004/009 broker projection updates identity even on deferred deltas and restores only actual private chats', () => {
  const { applyProjectChatSnapshot, WorkspaceSession } = loadTsModule(resolve(testDir, '../src/components/workspace-session.ts'))
  const state = botWorkspace()
  const session = new WorkspaceSession({ now: () => 400 })
  state.projects.reverse()
  state.workspaceRevision = 1
  const selected = session.selectThread(state, 'direct')
  assert.equal(session.restore(selected).activeThreadId, 'direct')
  assert.equal(session.archiveThread(selected, 'direct').activeProjectId, 'project-1')
  assert.equal(session.restore({ ...selected, activeThreadId: '' }).activeProjectId, 'project-1')
  const stale = structuredClone(selected)
  stale.threads.find(t => t.id === 'direct').archivedAt = 400
  assert.equal(session.restore(stale).activeThreadId, '')
  const projectThreads = state.threads.filter(t => t.projectId === 'project-1')
  const updated = applyProjectChatSnapshot(state, {
    projectId: 'project-1', project: state.projects[1], workspaceRevision: 2,
    threads: [{ ...projectThreads[0], bot: { participants: [previousBot, botRef] } }, projectThreads[1]],
  }, { deferTimestampOnlyUpdates: true })
  assert.notEqual(updated, state)
  const chat = updated.threads.find(t => t.id === 'chat')
  assert.deepEqual(chat.bot, { participants: [previousBot, botRef] })
  assert.deepEqual(chat.chatState.items[1].bot, previousBot)
})

test('workspace browser mirror is limited to ordinary chats in the isolated legacy window', t => {
  const prior = ['window','localStorage'].map(name => [name,Object.getOwnPropertyDescriptor(globalThis,name)])
  t.after(() => {
    for (const [name,descriptor] of prior) {
      if (descriptor) Object.defineProperty(globalThis,name,descriptor)
      else delete globalThis[name]
    }
  })
  const saved = new Map()
  const desktop = { workspaceNamespace:'alternate', getChatWorkspace:async()=>null, legacyChat:false }
  Object.defineProperty(globalThis,'window',{configurable:true,value:{desktop,projectChat:{}}})
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:saved})
  saved.setItem = saved.set.bind(saved)
  const {persistChatWorkspaceStateToLocalStorage:persist} = loadTsModule(resolve(testDir,'../src/chat-workspace-persistence.ts'))
  persist(createWorkspaceState())
  assert.equal(saved.size,0)
  desktop.legacyChat = true
  persist(botWorkspace())
  assert.equal(saved.size,0)
  persist(createWorkspaceState())
  assert.deepEqual([...saved.keys()],['CodeX-UI-Template-chat-workspace-v1:alternate'])
})

test('AC-BOT-007/009 a newer renderer cache cannot erase Main identities or install private homes on a fresh workspace', async (t) => {
  const { loadChatWorkspaceState } = loadTsModule(resolve(testDir, '../src/chat-workspace-persistence.ts'))
  const saved = []
  let main = { ...botWorkspace(), workspaceRevision: 5 }
  let cached = { ...createWorkspaceState(), workspaceRevision: 50 }
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow)
    else delete globalThis.window
    if (oldStorage) Object.defineProperty(globalThis, 'localStorage', oldStorage)
    else delete globalThis.localStorage
  })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => JSON.stringify(cached) } })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { desktop: {
    getChatWorkspace: async () => main, saveChatWorkspace: async state => { saved.push(state) },
  } } })
  const restored = await loadChatWorkspaceState()
  assert.equal(restored.threads.find(t => t.id === 'chat').bot.active.id, 'planner')
  assert.equal(saved.length, 0)
  main = null
  cached = botWorkspace()
  const migrated = await loadChatWorkspaceState()
  assert.deepEqual(migrated.projects.map(p => p.id), ['project-1'])
  assert.deepEqual(migrated.threads.map(t => t.id), ['legacy'])
  assert.ok(saved.length)
  assert.doesNotMatch(JSON.stringify(saved), /private-stamp|private-handle|bot-home:/)
})

test('AC-BOT-007/009 rollout metadata cannot resume another identity even with corrupted SQLite bot metadata', { skip: !hasSqlite() }, async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()
  await withTempUserData(async dir => {
    await new ChatWorkspaceStore(dir).save(botWorkspace())
    const db = join(dir, 'chat-workspace.sqlite')
    const sql = statement => execFileSync('sqlite3', [db, statement], { encoding: 'utf8' }).trim()
    const rollout = sql("SELECT rollout_path FROM threads WHERE id = 'chat';")
    const original = readFileSync(rollout, 'utf8')
    assert.doesNotMatch(original, /private-stamp|project-handle/)
    const events = original.trim().split('\n').map(line => JSON.parse(line))
    Object.assign(events[1].payload, { cwd: '/other', sessionId: 'other', sessionBackendId: 'claude-code' })
    await writeFile(rollout, events.map(event => JSON.stringify(event)).join('\n') + '\n')
    await rm(join(dir, 'chat-workspace.json'))
    const restored = () => new ChatWorkspaceStore(dir).read().threads.find(t => t.id === 'chat')
    const chat = restored()
    assert.equal(chat.chatState.sessionId, 'project-handle')
    assert.equal(chat.chatState.sessionBackendId, 'codex')
    assert.equal(chat.chatState.cwd, '/project')
    sql("UPDATE threads SET bot_json = '{invalid' WHERE id = 'chat';")
    const invalid = restored()
    assert.equal(invalid.chatState.sessionId, undefined)
    assert.equal(invalid.chatState.sessionBackendId, undefined)
    assert.deepEqual(invalid.chatState.items[0].bot, previousBot)
  })
})

test('AC-BOT-007 private work directories cannot be rebound through ordinary projects, tasks or mirrors', () => {
  const { validatedWorkspaceMirror } = loadTsModule(resolve(testDir, './workspace-mirror-policy.ts'))
  const { WorkspaceSession } = loadTsModule(resolve(testDir, '../src/components/workspace-session.ts'))
  const state = botWorkspace()
  for (const mutate of [
    s => { s.projects.push({ ...botHome, id: 'duplicate', path: botHome.path + '/.' }) },
    s => { s.threads[2].chatState.cwd = botHome.path },
    s => { s.threads[2].chatState.cwd = botHome.path + '/subfolder' },
  ]) {
    const proposed = structuredClone(state)
    mutate(proposed)
    assert.throws(() => validatedWorkspaceMirror(proposed, state), String(mutate))
  }
  const session = new WorkspaceSession({})
  const attempt = session.ensureTaskRunThread(state, {
    projectPath: botHome.path, slug: 'task', title: 'task', thread: { id: 'direct', projectId: botHome.id },
  })
  assert.equal(attempt, state)
})


test('AC-BOT-007 a Bot only present in a group role still protects the thread from public CLI handles', () => {
  const { publicBotWorkspace } = loadTsModule(resolve(testDir, './workspace-mirror-policy.ts'))
  const model = { providerId: 'native', anthropicModel: 'gpt-model' }
  const state = createWorkspaceState()
  const chat = state.threads[0].chatState
  chat.sessionId = 'ordinary-cli'
  chat.items[0].group = { kind: 'request', round: 'one', host: model, members: [model], through: 0 }
  assert.equal(publicBotWorkspace(state).threads[0].chatState.sessionId, 'ordinary-cli')
  chat.items[0].group.members = [{ ...model, bot: botRef }]
  assert.equal(publicBotWorkspace(state).threads[0].chatState.sessionId, undefined)
  assert.equal(chat.sessionId, 'ordinary-cli')
})

test('project pages preserve legacy site identities, titles, trust, threads and home choices across restarts', async () => {
  const { migrateProjectWebPages } = loadTsModule(resolve(testDir, './project-web-migration.ts'))
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()
  await withTempUserData(async dir => {
    const store = new ChatWorkspaceStore(dir)
    const site = (id, rootPath) => ({ id, rootPath, name: id, trustStatus: 'trusted', createdAt: 1, updatedAt: 2 })
    await store.save({
      ...createWorkspaceState(), activeThreadId: '', activeWorkspaceTabId: 'page',
      runtimeDefinitions: [site('linked', '/project'), site('site', join(dir, 'missing')), { ...site('closed', dir), trustStatus: 'revoked' }],
      workspaceTabs: [{ id: 'page', title: 'My page', runtimeDefinitionId: 'site' },
        { id: 'other', title: 'Linked', runtimeDefinitionId: 'linked' }],
      projectHomeViewModes: { 'project-1': 'runtime' },
    })
    await migrateProjectWebPages(store, dir)
    const state = new ChatWorkspaceStore(dir).read()
    assert.equal(state.projects.length, 3)
    assert.equal(state.workspaceTabs.length, 3)
    assert.equal(state.threads[0].id, 'thread-old')
    assert.equal(state.workspaceTabs.find(p => p.id === 'other').projectId, 'project-1')
    assert.equal(state.projectHomeViewModes['project-1'], 'runtime')
    assert.equal(state.projectHomeViewModes[state.activeProjectId], 'web:page')
    assert.equal(state.projects.find(p => p.id === state.activeProjectId).name, 'My page')
    assert.equal(state.runtimeDefinitions.find(d => d.id === 'closed').trustStatus, 'revoked')
    assert.equal(state.workspaceTabs.find(p => p.id === 'page').runtimeDefinitionId, 'site')
    await migrateProjectWebPages(new ChatWorkspaceStore(dir), dir)
    assert.deepEqual(new ChatWorkspaceStore(dir).read(), state)
    if (hasSqlite()) {
      await rm(join(dir, 'chat-workspace.json'))
      const sql = new ChatWorkspaceStore(dir).read()
      assert.deepEqual(sql.workspaceTabs, state.workspaceTabs)
      assert.deepEqual(sql.projectHomeViewModes, state.projectHomeViewModes)
    }
  })
})

test('恢复身份损坏的助手只保留可见历史，摘要、会话和撤回操作一起失效', () => {
  const { normalizeChatWorkspaceState } = loadTsModule(resolve(testDir, '../src/chat-workspace-persistence.ts'))
  const general = { participants:[previousBot] }
  for (const bot of [{}, {...general,active:''}, {...general,sessionStamp:'lost'}, {...general,active:botRef},
    {...general,active:botRef,sessionStamp:' '}, general]) {
    const original = botWorkspace()
    const thread = original.threads[0]
    thread.bot = bot
    thread.chatState.items.push({type:'context_compaction',id:'handoff-secret',summary:'PRIVATE',status:'done'},
      {type:'file_diff',id:'diff',changeSetId:'change',checkpointId:'OLD',rewindable:true,files:[]})
    const chat = normalizeChatWorkspaceState(original).threads.find(t => t.id === 'chat').chatState
    const valid = bot === general
    assert.equal(chat.items[1].content, '以往建议')
    assert.equal(chat.sessionId, valid ? 'project-handle' : undefined)
    assert.equal(chat.items.at(-2).summary, valid ? 'PRIVATE' : undefined)
    assert.equal(chat.items.at(-1).checkpointId, valid ? 'OLD' : undefined)
    assert.equal(chat.items.at(-1).rewindable, valid)
  }
})

test('双介质写失败不会改写上一次 SQLite 引用，成功后才替换，未修改的线程复用原文件', {skip:!hasSqlite()}, async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()
  await withTempUserData(async dir => {
    const store = new ChatWorkspaceStore(dir)
    const state = rev => {
      const a = createThread('thread-old',100)
      a.chatState.items[0].content = '正文'+rev
      a.chatState.sessionId = 'session'+rev
      return {...createWorkspaceState({threads:[a,createThread('b',200)]}),workspaceRevision:rev}
    }
    const sql = statement => execFileSync('sqlite3',[join(dir,'chat-workspace.sqlite'),statement],{encoding:'utf8'}).trim()
    const paths = () => sql('SELECT rollout_path FROM threads ORDER BY id;').split('\n')
    await store.save(state(1))
    const [unchanged,old] = paths()
    const before = readFileSync(old,'utf8')
    const other = new ChatWorkspaceStore(dir)
    other.saveDatabaseIndex = () => false
    other.saveJsonSnapshot = async () => false
    await assert.rejects(other.save(state(2)), /workspace-save-failed/)
    assert.equal(readFileSync(old,'utf8'),before)
    await rm(join(dir,'chat-workspace.json'))
    const restored = new ChatWorkspaceStore(dir).read()
    const chat = restored.threads.find(t => t.id === 'thread-old').chatState
    assert.equal(restored.workspaceRevision,1)
    assert.equal(chat.sessionId,'session1')
    assert.equal(chat.items[0].content,'正文1')
    await store.save(state(3))
    const [same,replaced] = paths()
    assert.equal(same,unchanged)
    assert.notEqual(replaced,old)
    assert.ok(!existsSync(old) && existsSync(replaced) && existsSync(same))
  })
})

test('项目暂存写入中断后，新窗口仍可见前缀，下一次提交包含完整文本', async () => {
  const { ChatWorkspaceStore } = loadChatWorkspaceStore()
  await withTempUserData(async dir => {
    const store = new ChatWorkspaceStore(dir,{durableFlushDelayMs:60_000})
    store.sqliteAvailable = false
    await store.save({...createWorkspaceState(),workspaceRevision:1})
    const partial = createWorkspaceState()
    partial.threads[0].chatState.items[0].content = '前半'
    store.stage({...partial,workspaceRevision:2})
    const save = store.saveJsonSnapshot.bind(store)
    store.saveJsonSnapshot = async () => false
    await assert.rejects(store.flushPending(),/workspace-save-failed/)
    assert.equal(store.hasPendingDurableWrite(),true)
    assert.equal(store.read().threads[0].chatState.items[0].content,'前半')
    const edited = structuredClone(store.current())
    edited.threads[0].chatState.items[0].content = '未提交编辑'
    await assert.rejects(store.save(edited),/workspace-save-failed/)
    assert.equal(store.read().threads[0].chatState.items[0].content,'前半')
    store.saveJsonSnapshot = save
    const final = structuredClone(store.read())
    final.threads[0].chatState.items[0].content += '后半'
    await store.save({...final,workspaceRevision:3})
    assert.equal(store.hasPendingDurableWrite(),false)
    assert.equal(new ChatWorkspaceStore(dir).read().threads[0].chatState.items[0].content,'前半后半')
  })
})

test('项目的正文目录不可写时仍可用独立 JSON 恢复，Bot 的任务列表也能单从 SQLite 恢复',async () => {
  const {ChatWorkspaceStore} = loadChatWorkspaceStore()
  await withTempUserData(async dir => {
    await writeFile(join(dir,'chat-sessions'),'unavailable')
    const store = new ChatWorkspaceStore(dir)
    await store.save(createWorkspaceState())
    assert.equal(new ChatWorkspaceStore(dir).read().activeThreadId,'thread-old')
  })
  if (!hasSqlite()) return
  await withTempUserData(async dir => {
    const state = botWorkspace()
    state.threads[0].chatState.tasks = {requestId:'req',updatedAt:2,items:[{id:'1',subject:'任务',status:'in_progress',activeForm:'正在整理'}]}
    await new ChatWorkspaceStore(dir).save(state)
    await rm(join(dir,'chat-workspace.json'))
    const chat = new ChatWorkspaceStore(dir).read().threads.find(t=>t.id === 'chat').chatState
    assert.equal(chat.tasks.items[0].subject,'任务')
    assert.equal(chat.tasks.items[0].status,'pending')
    assert.equal(chat.tasks.items[0].activeForm,undefined)
    assert.equal(chat.sessionId,'project-handle')
  })
})

test('SQLite 事务中途报错应回滚整批修改，保留上次可恢复索引', {skip:!hasSqlite()},async () => {
  const {ChatWorkspaceStore} = loadChatWorkspaceStore()
  await withTempUserData(async dir => {
    const store = new ChatWorkspaceStore(dir)
    const sql = statement => execFileSync('sqlite3',[join(dir,'chat-workspace.sqlite'),statement],{encoding:'utf8'}).trim()
    await store.save({...createWorkspaceState(),workspaceRevision:1})
    sql("CREATE TRIGGER fail_thread BEFORE INSERT ON threads BEGIN SELECT RAISE(ABORT,'test'); END;")
    store.saveJsonSnapshot = async () => false
    await assert.rejects(store.save({...createWorkspaceState(),workspaceRevision:2}))
    assert.equal(sql('SELECT workspace_revision FROM workspace_meta'),'1')
    assert.equal(sql('SELECT count(*) FROM threads'),'1')
  })
})

test('分块逐次暂存和写盘后，重开仍是正确的阶段说明与最终答复', async () => {
  const {ChatWorkspaceStore}=loadChatWorkspaceStore()
  const {foldChatRunEvent}=loadTsModule(resolve(testDir,'../src/project-chat-reducer.ts'))
  for (const finalBlockId of ['a','b']) await withTempUserData(async dir=>{
    const store=new ChatWorkspaceStore(dir,{durableFlushDelayMs:60000})
    const context={assistantMessageId:'assistant-r',now:200,requestStartedAt:100}
    let state=await store.save({...createWorkspaceState(),workspaceRevision:1})
    const fold=event=>{
      const thread=state.threads[0]
      const chatState=foldChatRunEvent(thread.chatState,{requestId:'r',...event},context)
      return {...state,workspaceRevision:state.workspaceRevision+1,threads:[{...thread,chatState}]}
    }
    for(const [blockId,text] of [['a','准备'],['b','结论'],['a','补充']]) {
      state=store.stage(fold({type:'assistant_delta',messageId:'assistant-r',blockId,text}))
      await store.flushPending()
      state=store.read()
    }
    const result=finalBlockId==='a'?'准备补充':'结论'
    await store.save(fold({type:'result',result,sessionId:'s',finalBlockId}))
    const check=()=>{
      const items=new ChatWorkspaceStore(dir).read().threads[0].chatState.items
      assert.deepEqual(items.slice(1).map(item=>[item.type,item.content]),[
        ['commentary',finalBlockId==='a'?'结论':'准备补充'],['message',result],
      ])
      assert.equal(items.at(-1).status,'done')
    }
    check()
    if (hasSqlite()) {
      await rm(join(dir,'chat-workspace.json'))
      check()
    }
  })
})
