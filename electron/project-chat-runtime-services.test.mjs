import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const testDir = dirname(fileURLToPath(import.meta.url))
function load(modulePath, cache = new Map()) {
  const file = resolve(modulePath); const cached = cache.get(file); if (cached) return cached.exports
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }, fileName: file })
  const module = { exports: {} }; cache.set(file, module)
  Function('exports', 'module', 'require', outputText)(module.exports, module, (specifier) => specifier.startsWith('.') && existsSync(resolve(dirname(file), `${specifier}.ts`)) ? load(resolve(dirname(file), `${specifier}.ts`), cache) : require(specifier))
  return module.exports
}
function workspace(path = '/project') { return { workspaceRevision: 0, projects: [{ id: 'p', name: 'Project', path, createdAt: 1, updatedAt: 1 }], threads: [{ id: 't', projectId: 'p', title: 'T', createdAt: 1, updatedAt: 1, creationSource: { kind: 'user' }, chatState: { model: 'Claude', sessionId: 'durable-session', modelPick: { providerId: 'p1', anthropicModel: 'm1' }, items: [] } }] } }
function settings() { return { settings: { configSource: 'settings', activeProviderId: 'p1', activeAnthropicModel: 'active', providers: [{ id: 'p1', name: 'Provider', model: 'm', modelSupportsImages: true, defaultHaikuModel: 'h', defaultHaikuSupportsImages: false, defaultOpusModel: 'o', defaultOpusSupportsImages: false, defaultSonnetModel: 's', defaultSonnetSupportsImages: true, apiKey: 'credential-sentinel', authToken: 'token', baseUrl: 'https://secret', apiKeyUrl: 'https://key', authMode: 'apiKey' }] }, env: { hasApiKey: true, hasAuthToken: true, baseUrl: 'env-secret', model: 'env-model', supportsImages: true, defaultHaikuModel: '', defaultOpusModel: '', defaultSonnetModel: '' } } }

test('runner adapter delegates exactly and reset only calls newThread', async () => {
  const { createProjectChatBrokerRunnerAdapter } = load(resolve(testDir, './project-chat-runtime-services.ts'))
  const calls = []; const failure = new Error('reject')
  const runner = { submit: (x) => { calls.push(['submit', x]); return { requestId: 'r' } }, cancel: async (x) => { calls.push(['cancel', x]); throw failure }, answerPermissionRequest: async (x) => { calls.push(['answer', x]) }, newThread: async (x) => { calls.push(['new', x]) }, rewindFiles: async (x) => { calls.push(['rewind', x]); return { ok: true, changeSetId: x.changeSetId } }, getStatus: async () => ({}) }
  const adapter = createProjectChatBrokerRunnerAdapter(runner)
  assert.deepEqual(await adapter.submit({ text: 'x' }), { requestId: 'r' }); await assert.rejects(adapter.cancel('r'), failure); await adapter.answerPermissionRequest({ permissionRequestId: 'p', behavior: 'allow' }); await adapter.resetThread('thread'); await assert.deepEqual(await adapter.rewindFiles({ checkpointId: 'checkpoint', threadId: 'thread', sessionId: 'durable' }), { ok: true, changeSetId: undefined })
  assert.deepEqual(calls.map(([name]) => name), ['submit', 'cancel', 'answer', 'new', 'rewind']); assert.equal(calls[3][1], 'thread'); assert.deepEqual(calls[4][1], { checkpointId: 'checkpoint', threadId: 'thread', sessionId: 'durable' })
})

test('scoped services fresh-read durable state and never return settings/status secrets', async () => {
  const { createProjectChatScopedReadCollaborator } = load(resolve(testDir, './project-chat-runtime-services.ts'))
  let state = workspace(); let settingReads = 0; const calls = []
  const service = createProjectChatScopedReadCollaborator({ workspace: { read: () => state }, settings: { getSnapshot: () => { settingReads += 1; return settings() } }, runner: { getStatus: async (payload) => { calls.push(['status', payload]); return { threadId: 't', active: false, reportedModel: 'm', permissionMode: 'auto', tools: ['tool'], skills: [], slashCommands: [], agents: [], cwd: '/secret', sessionId: 'secret', baseUrl: 'secret', endpointHost: 'secret', apiKeySource: 'secret', configSource: 'env', authentication: 'api-key', route: 'custom-gateway' } } }, discoverAgentContext: async (root) => { calls.push(['context', root]); return { skills: [{ kind: 'skill', name: 's', command: '/s', title: 'S', description: 'D', argumentHint: '', relativePath: 'skills/s.md', scope: 'project', source: 'claude', native: false, path: '/secret', instruction: 'secret' }], agents: [] } }, searchProjectFiles: async (root) => { calls.push(['search', root]); return { ok: true, rootPath: root, items: [{ label: 'a', relativePath: 'src/a.ts', type: 'file', path: '/secret' }] } }, pickAttachments: async () => ({ attachments: [], skipped: [] }), readAttachments: async () => ({ attachments: [], skipped: [] }), realpath: async (x) => x })
  const one = await service.getModelCatalog(); const two = await service.getModelCatalog(); assert.equal(settingReads, 2); assert.equal(JSON.stringify([one, two]).includes('secret'), false); assert.equal(JSON.stringify(one).includes('credential-sentinel'), false)
  await service.getAgentContext('p'); state.projects[0].path = '/next'; await service.searchProjectFiles({ projectId: 'p', query: 'a' }); const status = await service.getThreadStatus({ projectId: 'p', threadId: 't' })
  assert.deepEqual(calls.filter(([name]) => name === 'context' || name === 'search').map(([, value]) => value), ['/project', '/next']); assert.deepEqual(calls.find(([name]) => name === 'status')[1], { threadId: 't', cwd: '/next', refresh: false, sessionId: 'durable-session', modelPick: { providerId: 'p1', anthropicModel: 'm1' } }); assert.equal(JSON.stringify(status).includes('secret'), false)
  state.projects[0].pathMissing = true; await assert.rejects(service.getAgentContext('p')); assert.equal(calls.filter(([name]) => name === 'context').length, 1)
})

test('project and runtime catalogs reflect added and removed models and exclude providers without credentials', async () => {
  const { createProjectChatScopedReadCollaborator, createRuntimeChatScopedReadCollaborator } = load(resolve(testDir, './project-chat-runtime-services.ts'))
  const snapshot = settings()
  const options = { workspace: { read: () => workspace() }, settings: { getSnapshot: () => snapshot }, runner: {}, discoverAgentContext: async () => ({}), searchProjectFiles: async () => ({}), pickAttachments: async () => ({}), readAttachments: async () => ({}), realpath: async (x) => x, runtimeWorkspace: { read: () => ({}) }, resolveScope: () => null }
  const services = [createProjectChatScopedReadCollaborator(options), createRuntimeChatScopedReadCollaborator(options)]
  for (const service of services) assert.equal((await service.getModelCatalog()).providers[0].model, 'm')
  snapshot.settings.providers[0].model = 'new-model'
  snapshot.settings.providers[0].defaultHaikuModel = ''
  snapshot.settings.providers.push({ ...snapshot.settings.providers[0], id: 'empty', apiKey: '', authToken: '' })
  // The settings store redacts secrets before returning its public snapshot.
  Object.assign(snapshot.settings.providers[0], { apiKey: '', authToken: '', hasStoredCredential: true })
  for (const service of services) {
    const catalog = await service.getModelCatalog()
    assert.equal(catalog.providers.length, 1)
    assert.equal('hasStoredCredential' in catalog.providers[0], false)
    assert.equal('apiKey' in catalog.providers[0], false)
    assert.equal(catalog.providers[0].model, 'new-model')
    assert.equal(catalog.providers[0].defaultHaikuModel, '')
    assert.equal(JSON.stringify(catalog).includes('credential-sentinel'), false)
  }
})

test('attachment reads canonicalize candidates before reader and turn escapes into generic skips', async () => {
  const { createProjectChatScopedReadCollaborator } = load(resolve(testDir, './project-chat-runtime-services.ts'))
  const realpaths = []; const read = []; const service = createProjectChatScopedReadCollaborator({ workspace: { read: () => workspace('/root') }, settings: { getSnapshot: settings }, runner: { getStatus: async () => ({}) }, discoverAgentContext: async () => ({}), searchProjectFiles: async () => ({ ok: true, rootPath: '/root', items: [] }), pickAttachments: async () => ({ attachments: [], skipped: [] }), readAttachments: async (paths, allowImages) => { read.push([paths, allowImages]); return { attachments: [{ id: 'ok', kind: 'text', name: 'ok.md', mimeType: 'text/markdown', size: 999, text: 'ok', path: '/root/ok.md' }], skipped: [{ name: '/secret', path: '/secret', reason: 'secret' }] } }, realpath: async (input) => { realpaths.push(input); return input === '/root' ? '/real/root' : input.endsWith('ok.md') ? '/real/root/ok.md' : input.endsWith('escape.md') ? '/outside/escape.md' : Promise.reject(new Error('missing')) } })
  const result = await service.readProjectAttachments({ projectId: 'p', relativePaths: ['dir\\ok.md', 'escape.md', 'missing.md'], allowImages: true })
  assert.deepEqual(realpaths, ['/root', '/real/root/dir/ok.md', '/real/root/escape.md', '/real/root/missing.md']); assert.deepEqual(read, [[['/real/root/ok.md'], true]]); assert.equal(JSON.stringify(result).includes('/outside'), false); assert.equal(result.skipped.length, 3)
  await assert.rejects(service.readProjectAttachments({ projectId: 'p', relativePaths: ['/abs'], allowImages: false })); await assert.rejects(service.readProjectAttachments({ projectId: 'p', relativePaths: Array.from({ length: 9 }, () => 'x') }))
})

test('folder-qualified search, preview, tree and attachments use the same current project binding', async t => {
  const cache = new Map()
  const content = load(resolve(testDir, './project-content.ts'), cache)
  const { createProjectChatScopedReadCollaborator } = load(resolve(testDir, './project-chat-runtime-services.ts'), cache)
  const { projectFolderHandle } = load(resolve(testDir, '../src/project-folder-files.ts'), cache)
  const { buildComposerSuggestions } = load(resolve(testDir, '../src/components/chat/composer-suggestions.ts'), cache)
  const base = await realpath(await mkdtemp(resolve(tmpdir(), 'agentos-folder-search-')))
  t.after(() => rm(base, { recursive: true, force: true }))
  const rootA = resolve(base, 'a/src')
  const rootB = resolve(base, 'b/src')
  const outside = resolve(base, 'other')
  const a = { id: 'a-folder', name: 'src', path: rootA }
  const b = { id: 'b-folder', name: 'src', path: rootB }
  for (const [root, body] of [[rootA, 'first'], [rootB, 'second'], [outside, 'unrelated']]) {
    await mkdir(resolve(root, 'docs'), { recursive: true })
    await writeFile(resolve(root, 'docs/note.md'), body)
  }
  await symlink(outside, resolve(rootB, 'external-dir'), 'dir')
  await symlink(resolve(outside, 'docs/note.md'), resolve(rootB, 'external-note.md'), 'file')
  const state = workspace(rootA)
  const project = state.projects[0]
  project.space = { folders: [a, b] }
  state.threads[0].chatState.cwd = rootA
  const statuses = []
  const reads = []
  const service = createProjectChatScopedReadCollaborator({
    workspace: { read: () => state }, realpath,
    runner: { getStatus: async input => { statuses.push(input.cwd); return { threadId: 't', active: false } } },
    searchProjectFiles: content.searchProjectFiles,
    readAttachments: async paths => {
      reads.push(...paths)
      return { attachments: [{ text: await readFile(paths[0], 'utf8') }], skipped: [] }
    },
  })
  content.configureProjectContentEvents(() => {}, (pid, id) => pid === 'p' && project.space.folders.find(root => root.id === id)?.path)
  const search = query => service.searchProjectFiles({ projectId: 'p', query })
  const attach = (folderId, file = 'docs/note.md') => service.readProjectAttachments({ projectId: 'p', folderId, relativePaths: [file] })
  const status = () => service.getThreadStatus({ projectId: 'p', threadId: 't' })
  const handle = projectFolderHandle('p', b.id)
  const preview = (file = 'docs/note.md') => content.readProjectFilePreview(handle, file)
  const hits = await search('note.md')
  assert.deepEqual(hits.map(item => [item.folderId, item.folderLabel, item.relativePath]), [
    [a.id, 'src (1)', 'docs/note.md'], [b.id, 'src (2)', 'docs/note.md'],
  ])
  assert.equal(JSON.stringify(hits).includes(base), false)
  const suggestions = buildComposerSuggestions({ kind: 'mention', query: 'file:note' }, null, hits.map(hit => ({ ...hit, path: hit.relativePath })), [], x => x)
  assert.deepEqual(suggestions.map(item => item.title), ['src (1)/docs/note.md', 'src (2)/docs/note.md'])
  assert.notEqual(suggestions[0].id, suggestions[1].id)
  assert.deepEqual((await search('src (2)/note.md')).map(item => item.folderId), [b.id])
  assert.equal((await attach(b.id)).attachments[0].text, 'second')
  assert.equal((await preview()).content, 'second')
  assert.equal((await preview('external-note.md')).ok, false)
  assert.equal((await preview('external-dir/docs/note.md')).ok, false)
  assert.deepEqual((await content.readProjectFileTree(handle)).nodes.map(node => node.name), ['docs'])
  assert.equal((await attach(b.id, 'external-note.md')).attachments.length, 0)
  assert.deepEqual(reads, [resolve(rootB, 'docs/note.md')])
  await assert.rejects(attach('foreign-id'))
  project.space.folders = [b, a]
  project.path = rootB
  assert.deepEqual((await search('note.md')).map(item => item.folderLabel), ['src (2)', 'src (1)'])
  assert.equal((await attach(a.id)).attachments[0].text, 'first')
  await status()
  assert.deepEqual(statuses, [rootA])
  await rename(rootA, rootA + '-offline')
  assert.deepEqual((await search('note.md')).map(item => item.folderId), [b.id])
  await assert.rejects(attach(a.id))
  await symlink(outside, rootA, 'dir')
  assert.deepEqual((await search('note.md')).map(item => item.folderId), [b.id])
  await assert.rejects(attach(a.id))
  await assert.rejects(status())
  project.space.folders = [b]
  await assert.rejects(status())
  await assert.rejects(attach(a.id))
  project.space.folders = [a]
  project.path = rootA
  assert.equal((await preview()).ok, false)
  assert.equal((await content.readProjectFileTree(handle)).ok, false)
  assert.equal((await content.watchProjectFiles(handle)).ok, false)
  await assert.rejects(attach(b.id))
})

test('removed folders cannot complete in-flight searches or reference reads', async () => {
  const { createProjectChatScopedReadCollaborator } = load(resolve(testDir, './project-chat-runtime-services.ts'))
  const state = workspace('/a')
  const a = { id: 'a', path: '/a', name: 'A' }
  const b = { id: 'b', path: '/b', name: 'B' }
  const space = state.projects[0].space = { folders: [a, b] }
  const service = createProjectChatScopedReadCollaborator({
    workspace: { read: () => state }, realpath: async value => value,
    searchProjectFiles: async root => {
      if (root === '/b') space.folders = [a]
      return { ok: true, items: [{ label: 'note', relativePath: 'note', type: 'file' }] }
    },
    readAttachments: async () => { space.folders = [a]; return { attachments: [{ text: 'stale' }], skipped: [] } },
  })
  await assert.rejects(service.searchProjectFiles({ projectId: 'p', query: '' }), /project-folders-changed/)
  space.folders = [a, b]
  await assert.rejects(service.readProjectAttachments({ projectId: 'p', folderId: 'b', relativePaths: ['note'] }), /project-folders-changed/)
})

test('Runtime scoped services fresh-resolve Project cwd versus Workspace root and fence cross-scope threads', async () => {
  const { createRuntimeChatScopedReadCollaborator } = load(resolve(testDir, './project-chat-runtime-services.ts'))
  const scopes = {
    'project:p': { runtimeScopeId: 'project:p', runtimeDefinitionId: 'rd-p', runtimeOwner: { kind: 'project', projectId: 'p' }, cwd: '/project', runtimeRoot: '/project/.agentos', routeGeneration: 1, developmentGeneration: 1 },
    'workspace:w': { runtimeScopeId: 'workspace:w', runtimeDefinitionId: 'w', runtimeOwner: { kind: 'workspace' }, cwd: '/runtime', runtimeRoot: '/runtime', routeGeneration: 1, developmentGeneration: 1 },
  }
  const runtimeWorkspace = { schemaVersion: 1, runtimeThreadRevision: 1, runtimeDevelopmentThreads: [{ id: 'rt', purpose: 'runtime-development', runtimeScopeId: 'workspace:w', runtimeDefinitionId: 'w', runtimeOwner: { kind: 'workspace' }, title: 'Runtime', createdAt: 1, updatedAt: 1, creationSource: { kind: 'user' }, chatState: { model: 'Claude', sessionId: 'session', items: [] } }] }
  const calls = []
  const service = createRuntimeChatScopedReadCollaborator({ runtimeWorkspace: { read: () => runtimeWorkspace }, resolveScope: (id) => scopes[id] ?? null, settings: { getSnapshot: settings }, runner: { getStatus: async (payload) => { calls.push(['status', payload]); return { threadId: payload.threadId, active: false, reportedModel: 'm', permissionMode: 'auto', tools: [], skills: [], slashCommands: [], agents: [] } } }, discoverAgentContext: async (root) => { calls.push(['context', root]); return { skills: [], agents: [] } }, searchProjectFiles: async (root) => { calls.push(['search', root]); return { ok: true, items: [] } }, pickAttachments: async () => ({ attachments: [], skipped: [] }), readAttachments: async () => ({ attachments: [], skipped: [] }), realpath: async (input) => input })
  await service.getAgentContext('project:p'); await service.searchFiles('workspace:w', { query: 'x' }); await service.getThreadStatus('workspace:w', { threadId: 'rt' })
  assert.deepEqual(calls.filter(([name]) => name === 'context' || name === 'search'), [['context', '/project'], ['search', '/runtime']])
  assert.equal(calls.find(([name]) => name === 'status')[1].cwd, '/runtime')
  await assert.rejects(service.getThreadStatus('project:p', { threadId: 'rt' }), /thread-unavailable/)
  await assert.rejects(service.getAgentContext('workspace:missing'), /runtime-scope-unavailable/)
})

test('AC-SAVE-003: scoped catalogs refresh project defaults without changing global or workspace defaults', async () => {
  const { createProjectChatScopedReadCollaborator, createRuntimeChatScopedReadCollaborator } = load(resolve(testDir, './project-chat-runtime-services.ts'))
  let current = { providerId: 'p1', anthropicModel: 'm' }
  const options = {
    workspace: { read: () => workspace('/project') },
    settings: { getSnapshot: settings },
    readProjectDefault: root => { assert.equal(root, '/project'); return current },
    resolveScope: id => ({ runtimeScopeId: id, cwd: '/project', runtimeOwner: { kind: id } }),
  }
  const project = createProjectChatScopedReadCollaborator(options)
  const runtime = createRuntimeChatScopedReadCollaborator(options)
  for (const pick of [current, { backendId: 'codex', providerId: 'codex', anthropicModel: 'test-model' }, undefined]) {
    current = pick
    for (const result of [await project.getModelCatalog('p'), await runtime.getModelCatalog('project')]) {
      assert.deepEqual(result.projectDefaultModelPick, pick)
      assert.equal(result.activeAnthropicModel, 'active')
      assert.ok(!JSON.stringify(result).includes('/project'))
    }
    assert.equal((await project.getModelCatalog()).projectDefaultModelPick, undefined)
    assert.equal((await project.getModelCatalog('missing')).projectDefaultModelPick, undefined)
    assert.equal((await runtime.getModelCatalog('workspace')).projectDefaultModelPick, undefined)
  }
})

test('AC-PAPP-006: editing an app exposes the host builder only, without ancestor or global skill discovery', async () => {
  const { createRuntimeChatScopedReadCollaborator } = load(resolve(testDir,'./project-chat-runtime-services.ts'))
  const cwd = '/tmp/example/.agentos'
  const scope = { runtimeScopeId:'project:p', runtimeOwner:{kind:'project', projectId:'p'}, projectAppId:'book', cwd, runtimeRoot:cwd }
  const api = createRuntimeChatScopedReadCollaborator({
    resolveScope: () => scope, discoverAgentContext: async () => { throw new Error('unexpected ambient context') },
  })
  const visible = await api.getAgentContext('project:p')
  assert.deepEqual(visible.skills.map(s => s.command), ['agentos-app-builder'])
  assert.equal(visible.skills[0].relativePath, '.agents/skills/agentos-app-builder/SKILL.md')
  assert.deepEqual(visible.agents, [])
  assert.equal(JSON.stringify(visible).includes(cwd), false)
})


test('AC-PAPP-003 real slash and @agent suggestions follow the thread rather than a switched primary folder', async t => {
  const { build } = await import('esbuild')
  const { pathToFileURL } = await import('node:url')
  const temp = await realpath(await mkdtemp(resolve(tmpdir(), 'agentos-project-context-')))
  const home = process.env.AGENTOS_HOME
  process.env.AGENTOS_HOME = resolve(temp,'empty-profile')
  t.after(()=>{ if (home===undefined) delete process.env.AGENTOS_HOME
    else process.env.AGENTOS_HOME=home })
  const originalHome = process.env.HOME
  t.after(async () => {
    if (originalHome === undefined) delete process.env.HOME
    else process.env.HOME = originalHome
    await rm(temp, { recursive: true, force: true })
  })
  process.env.HOME = resolve(temp, 'isolated-home')
  const file = resolve(temp, 'context.mjs')
  await build({ entryPoints: [resolve(testDir, 'agent-context.ts')], outfile: file, bundle: true, platform: 'node', format: 'esm', packages: 'external', logLevel: 'silent' })
  const { discoverAgentContext } = await import(pathToFileURL(file).href)
  const { createProjectChatScopedReadCollaborator } = load(resolve(testDir, './project-chat-runtime-services.ts'))
  const { requestComposerAgentContext } = load(resolve(testDir, '../src/components/chat/chat-bridge.ts'))
  const { buildComposerSuggestions } = load(resolve(testDir, '../src/components/chat/composer-suggestions.ts'))
  const folders = ['papp-alpha', 'papp-bravo'].map(name => ({ name, path: resolve(temp, name), id: name }))
  const [a, b] = folders
  const inherited = resolve(temp, '.agents', 'skills', 'shared-shortcut')
  await mkdir(inherited, { recursive: true })
  await writeFile(resolve(inherited, 'SKILL.md'), '---\nname: shared-shortcut\ndescription: inherited\n---\nCommon shortcut')
  for (const folder of folders) {
    const root = resolve(folder.path, '.claude')
    await mkdir(resolve(root, 'skills', folder.name), { recursive: true })
    await mkdir(resolve(root, 'agents'), { recursive: true })
    const body = '---\nname: ' + folder.name + '\ndescription: Local test\n---\nA local project command.'
    await writeFile(resolve(root, 'skills', folder.name, 'SKILL.md'), body)
    await writeFile(resolve(root, 'agents', folder.name + '.md'), body)
  }
  const state = workspace(a.path)
  const project = state.projects[0]
  project.space = { folders }
  state.threads[0].chatState.cwd = a.path
  const scans = []
  const service = createProjectChatScopedReadCollaborator({
    workspace: { read: () => state }, realpath,
    discoverAgentContext: async cwd => { scans.push(cwd); return discoverAgentContext(cwd) },
  })
  async function verify(threadId, expected) {
    const response = await service.getAgentContext('p', threadId)
    assert.equal(JSON.stringify(response).includes(temp), false)
    assert.equal(response.skills.find(s => s.command === 'shared-shortcut').relativePath, 'ancestor-1/.agents/skills/shared-shortcut/SKILL.md')
    assert.equal(response.skills.find(s => s.command === 'a2ui-project-home-panel').relativePath, 'bundled/.agents/skills/a2ui-project-home-panel/SKILL.md')
    assert.equal(response.skills.some(s => s.relativePath.split('/').includes('..')), false)
    const catalog = await new Promise(receive => requestComposerAgentContext({
      getAgentContext: async () => ({ ok: true, value: response }),
    }, threadId, undefined, receive))
    const suggest = (kind, query) => buildComposerSuggestions({ kind, query }, catalog, [], [], s => s).map(s => s.title)
    assert.deepEqual(suggest('slash','skill:papp-'), ['/' + expected.name])
    assert.deepEqual(suggest('mention','agent:papp-'), ['@agent-' + expected.name])
    assert.equal(scans.at(-1), expected.path)
  }
  await verify('t', a)
  project.path = b.path
  project.space.folders = [b, a]
  state.threads.push({ ...state.threads[0], id: 'next', chatState: { items: [], cwd: b.path } })
  await verify('t', a)
  await verify('next', b)
  await verify(undefined, b)
  project.pathMissing = true
  await verify('t', a)
  project.pathMissing = false
  const count = scans.length
  state.threads.push({ ...state.threads[0], id: 'other', projectId: 'foreign' })
  await assert.rejects(service.getAgentContext('p', 'other'), /thread-unavailable/)
  await assert.rejects(service.getAgentContext('p', 'missing'), /thread-unavailable/)
  await rename(a.path, a.path + '-offline')
  await assert.rejects(service.getAgentContext('p', 't'))
  await symlink(b.path, a.path, 'dir')
  await assert.rejects(service.getAgentContext('p', 't'))
  project.space.folders = [b]
  await assert.rejects(service.getAgentContext('p', 't'), /project-folder-unavailable/)
  assert.equal(scans.length, count)
})

test('AC-PAPP-003 late catalog and native status replies are dropped after revocation or a thread move', async () => {
  const { createProjectChatScopedReadCollaborator } = load(resolve(testDir, './project-chat-runtime-services.ts'))
  for (const method of ['context','status','stale-native']) {
    const state = workspace('/new')
    const project = state.projects[0]
    project.space = { folders: [{ id: 'b', path: '/new' },{ id: 'a', path: '/old' }] }
    state.threads[0].chatState.cwd = '/old'
    let begin, complete
    const started = new Promise(resolve => { begin = resolve })
    const reply = new Promise(resolve => { complete = resolve })
    const service = createProjectChatScopedReadCollaborator({
      workspace: { read: () => state },
      realpath: async value => value,
      discoverAgentContext: async path => { begin(path); return reply },
      runner: { getStatus: async ({cwd}) => { begin(cwd); return reply } },
    })
    const pending = method === 'context'
      ? service.getAgentContext('p', 't') : service.getThreadStatus({ projectId: 'p', threadId: 't' })
    assert.equal(await started, '/old')
    if (method === 'context') project.space.folders.pop()
    else if (method === 'status') state.threads[0].chatState.cwd = '/new'
    complete({ threadId: 't', cwd: '/new', skills: [], agents: [] })
    await assert.rejects(pending, method === 'stale-native' ? /thread-status-mismatch/ : /project-folder/)
  }
})

test('slash menu keeps shared commands ahead of recents and explains side chat in an empty main window', () => {
  const { buildComposerSuggestions } = load(resolve(testDir, '../src/components/chat/composer-suggestions.ts'))
  const catalog = { skills: ['goal', 'btw', 'fixture'].map(name => ({ title: '/' + name, path: name })) }
  const lookup = (query, aside) => buildComposerSuggestions({ kind: 'slash', query }, catalog, [], [], key => key, {
    aside, recent: ['btw', 'goal', 'new', 'fixture'], native: ['goal', '/GOAL', 'btw'],
  })
  const rows = lookup('', 'needs-thread')
  assert.deepEqual(rows.slice(0, 4).map(row => row.insertText), ['/goal ', '/btw ', '/new ', '/fixture '])
  assert.equal(rows[1].subtitle, 'chat.asideUnavailable')
  assert.equal(lookup('goal', true).length, 1)
  assert.equal(lookup('btw', false).length, 0)
  assert.equal(lookup('btw', true)[0].subtitle, 'chat.slashBtwDesc')
  assert.equal(lookup('', false)[0].insertText, '/goal ')
})

test('composer lists commands and references available in the current chat', () => {
  const { buildComposerSuggestions } = load(resolve(testDir, '../src/components/chat/composer-suggestions.ts'))
  const suggest = (kind, query, options) => buildComposerSuggestions({ kind, query }, null, [], [], key => key,
    { native: ['/new', 'files'], ...options })
  const standalone = { projectFiles: false, newChatTarget: 'unavailable' }
  const privateChat = { projectFiles: false, newChatTarget: 'private' }
  assert.equal(suggest('slash', 'new', standalone).length, 0)
  assert.equal(suggest('slash', 'files', privateChat).length, 0)
  assert.equal(suggest('slash', 'new', privateChat)[0].subtitle, 'chat.slashNewPrivateDesc')
  assert.equal(suggest('slash', 'new', { newChatTarget: 'branch' })[0].subtitle, 'chat.slashBranchDesc')
  assert.equal(suggest('mention', '', privateChat).some(row => row.id === 'file'), false)
  assert.equal(suggest('mention', '', standalone).some(row => row.id === 'chat'), true)
  assert.equal(suggest('mention', '', {}).some(row => row.id === 'file'), true)
})
