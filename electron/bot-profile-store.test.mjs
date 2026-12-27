import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'

const mod = { exports: {} }
const js = buildSync({
  entryPoints: ['./electron/bot-profile-store.ts'], bundle: true, platform: 'node',
  packages: 'external', write: false, format: 'cjs',
}).outputFiles[0].text
Function('require', 'module', 'exports', js)(createRequire(import.meta.url), mod, mod.exports)
const { BotProfileStore } = mod.exports
const pick = { backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-example' }
const draft = { name: '小满', role: '研究', instructions: '先找反例', modelPick: pick }

function fixture(t) {
  const user = mkdtempSync(join(tmpdir(), 'bot-store-'))
  t.after(() => rmSync(user, { recursive: true, force: true }))
  const store = new BotProfileStore(user)
  const projects = ['alpha', 'beta'].map(id => ({ id, name: id, path: mkdtempSync(join(user, id)) }))
  const workspace = { projects, threads: [] }
  const command = input => store.handle(input, workspace)
  const { savedId: id } = command({ kind: 'save', draft })
  const file = join(user, 'bots', id, 'agent.json')
  return { user, store, workspace, projects, command, id, file }
}

test('AC-BOT-001/009: stable identity, fixed CLI, atomic file and isolated working directory survive restart', t => {
  const { user, store, id, file, command } = fixture(t)
  assert.deepEqual(new BotProfileStore(user).get(id), { ...draft, id, revision: 1 })
  assert.deepEqual(readdirSync(join(user, 'bots', id)).sort(), ['AGENTS.md','agent.json','memory','skills','workspace'])
  assert.equal(readFileSync(join(user,'bots',id,'AGENTS.md'),'utf8'),draft.instructions)
  const cwd = store.workspacePath(id)
  assert.deepEqual(readdirSync(cwd), [])
  assert.equal(cwd, new BotProfileStore(user).workspacePath(id))
  assert.notEqual(cwd, join(user, 'bots', id))
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
  const edit = { kind: 'save', id, revision: 1, draft: { ...draft, name: '访谈分析', modelPick: undefined } }
  command(edit)
  assert.equal(store.get(id).modelPick, undefined)
  assert.equal(store.get(id).name, '访谈分析')
  assert.throws(() => command(edit), /changed/i)
  command({ kind: 'archive', id, revision: 2, archived: true })
  assert.equal(command({ kind: 'list' }).profiles[0].archived, true)
  assert.throws(() => store.context(id, { id: 'alpha' }), /unavailable/i)
  assert.throws(() => store.workspacePath(id), /unavailable/i)
  command({ kind: 'archive', id, revision: 3, archived: false })
  assert.equal(store.workspacePath(id), cwd)
})

test('AC-BOT-002/007: revision, strict input, model and credential checks preserve previous values', t => {
  const { command, file, id } = fixture(t)
  const original = readFileSync(file, 'utf8')
  for (const input of [
    { kind: 'list', path: 'any' }, { kind: 'save', draft }, { kind: 'save', id, draft },
    { kind: 'save', revision: 2, draft }, { kind: 'memories', id: '../not-ours' },
    { kind: 'archive', id, archived: true, revision: '1' },
    ...[{ name: ' ' }, { name: 'a\nb' }, { name: '@everyone' }, { role: '' },
      { name: 'a'.repeat(41) }, { instructions: 'b'.repeat(8001) },
      { modelPick: { ...pick, backendId: 'missing' } }, { modelPick: { ...pick, apiKey: 'secret' } },
      { modelPick: { ...pick, reasoningEffort: 'bogus' } }, { path: 'foo' }, { sessionId: 'private' },
      { credentials: {} }].map(fields => ({ kind: 'save', id, revision: 1, draft: { ...draft, ...fields } })),
  ]) assert.throws(() => command(input))
  assert.equal(readFileSync(file, 'utf8'), original)
})

test('AC-BOT-006: private, global and project memory are distinct, editable and forgettable', t => {
  const { store, command, projects: [alpha, beta], workspace, id, user } = fixture(t)
  const { savedId: other } = command({ kind: 'save', draft: { ...draft, name: '小禾' } })
  const privateProject = { id: 'bot-home:' + id, path: store.workspacePath(id) }
  workspace.projects.push(privateProject)
  const original = store.context(id, alpha)
  assert.match(original.instructions, /小满.*研究/s)
  assert.match(original.instructions, /先找反例/)
  assert.equal(original.memory, '')
  workspace.threads.push({ id: 'thread-1', projectId: alpha.id, bot: { participants: [{ id, name: draft.name }] } })
  const save = { kind: 'remember', id, revision: 1, text: '只在项目甲', projectId: alpha.id, sourceThreadId: 'thread-1' }
  for (const changed of [
    { projectId: 'missing' }, { projectId: privateProject.id }, { projectId: beta.id },
    { sourceThreadId: 'missing' }, { id: other }, { text: ' ' }, { text: 'x'.repeat(2001) },
  ]) assert.throws(() => command({ ...save, ...changed }))
  const [{ id: memoryId }] = command(save).memories
  command({ kind: 'remember', id, revision: 2, text: '我的偏好' })
  assert.match(new BotProfileStore(user).context(id, alpha).memory, /只在项目甲/)
  assert.notEqual(original.stamp, store.context(id, alpha).stamp)
  for (const project of [privateProject, beta, { ...alpha, path: beta.path }]) {
    assert.doesNotMatch(store.context(id, project).memory, /只在项目甲/)
    assert.match(store.context(id, project).memory, /我的偏好/)
  }
  assert.equal(store.context(other, alpha).memory, '')
  assert.equal(JSON.stringify(command({ kind: 'list' })).includes('我的偏好'), false)
  assert.equal(command({ kind: 'memories', id: other }).memories.length, 0)
  assert.throws(() => command({ kind: 'forget', id: other, revision: 1, memoryId }))
  command({ ...save, memoryId, revision: 3, text: '修订' })
  assert.match(store.context(id, alpha).memory, /修订/)
  const [entry] = command({ kind: 'forget', id, revision: 4, memoryId }).memories
  assert.equal(entry.text, '我的偏好')
  assert.doesNotMatch(store.context(id, alpha).memory, /修订/)
  assert.equal(workspace.threads.length, 1)
  const { savedId: copy } = command({ kind: 'save', draft: { ...draft, name: '复制' } })
  assert.equal(store.context(copy, alpha).memory, '')
})

test('UX-13: the chosen bot and project determine management results, including source links and write replies', t => {
  const { command, id, projects: [a, b], workspace } = fixture(t)
  const other = command({ kind: 'save', draft: { ...draft, name: '小岚' } }).savedId
  workspace.threads.push({ id: 'source-a', projectId: a.id, bot: { participants: [{ id, name: draft.name }] } })
  const secret = '每周五确认投影线'
  const read = (view, bot = id) => command({ kind: 'memories', id: bot, view }).memories
  command({ kind: 'remember', id, revision: 1, text: secret, projectId: a.id, sourceThreadId: 'source-a' })
  const saved = command({ kind: 'remember', id, revision: 2, text: '仅通用', view: 'general' })
  assert.deepEqual(saved.memories.map(x => x.text), ['仅通用'])
  assert.deepEqual(read('general').map(x => x.text), ['仅通用'])
  assert.deepEqual(read('project:alpha').map(x => [x.text, x.sourceThreadId]), [[secret, 'source-a']])
  assert.deepEqual(read('project:beta'), [])
  assert.deepEqual(read('project:alpha', other), [])
  assert.deepEqual(read('paused'), [])
  assert.throws(() => read('all'))
  a.path = b.path
  assert.deepEqual(read('project:alpha'), [])
  assert.equal(read('paused')[0].scopeUnavailable, true)
})

test('UX-13: add capacity belongs to the bot and scoped views disclose only a boolean', t => {
  const { command, id } = fixture(t)
  const view = 'project:beta'
  const add = revision => command({
    kind: 'remember', id, view, revision,
    projectId: revision <= 50 ? 'alpha' : 'beta',
    text: (revision <= 50 ? 'alpha-private-content-' : 'beta-note-') + revision,
  })
  for (let revision = 1; revision < 100; revision++) add(revision)
  const read = () => command({ kind: 'memories', id, view })
  const available = read()
  const last = add(100)
  const full = read()
  assert.equal(full.memories.length, 50)
  assert.equal(full.canAddMemory, false)
  assert.equal(available.canAddMemory, true)
  assert.equal(last.canAddMemory, false)
  assert.deepEqual(Object.keys(full).sort(), ['canAddMemory', 'memories', 'profiles'])
  assert.equal(command({ kind: 'memories', id, view: 'general' }).canAddMemory, false)
  assert.throws(() => add(101))
  const memoryId = full.memories[0].id
  const edited = command({ kind: 'remember', id, view, revision: 101, projectId: 'beta', memoryId, text: 'edited' })
  assert.equal(edited.canAddMemory, false)
  assert.equal(edited.memories[0].text, 'edited')
  const removed = command({ kind: 'forget', id, view, revision: 102, memoryId })
  assert.equal(removed.canAddMemory, true)
  assert.equal(removed.memories.length, 49)
  assert.equal(add(103).canAddMemory, false)
  for (const result of [available, last, full, edited, removed]) {
    assert.doesNotMatch(JSON.stringify(result), /alpha-private-content|alpha/)
  }
})

test('AC-BOT-007: invalid files and symlinks fail closed; unrelated Bots remain accessible', t => {
  const { store, command, id, file, user } = fixture(t)
  const other = command({ kind: 'save', draft: { ...draft, name: 'other' } }).savedId
  writeFileSync(file, '{"version":99}')
  assert.throws(() => store.get(id))
  assert.throws(() => command({ kind: 'save', id, revision: 1, draft }))
  assert.equal(readFileSync(file, 'utf8'), '{"version":99}')
  assert.equal(store.get(other).name, 'other')
  assert.ok(store.list().some(p => p.id === other))
  const outside = join(user, 'outside')
  mkdirSync(outside)
  const danger = join(outside, 'agent.json')
  writeFileSync(danger, 'untouched')
  rmSync(file)
  symlinkSync(danger, file)
  assert.throws(() => store.get(id))
  const alias = randomUUID()
  symlinkSync(outside, join(user, 'bots', alias), 'junction')
  assert.throws(() => store.get(alias))
  rmSync(join(user,'bots',other,'workspace'),{recursive:true})
  symlinkSync(outside, join(user,'bots',other,'workspace'), 'junction')
  assert.throws(() => store.workspacePath(other))
  assert.throws(() => store.workspacePath('../evil'))
  assert.equal(readFileSync(danger, 'utf8'), 'untouched')
})

test('AC-BOT-006/007: bounded context never includes over-budget or foreign notes and memory writes are versioned', t => {
  const { store, id, projects: [alpha], command } = fixture(t)
  const before = store.context(id, alpha)
  command({ kind: 'remember', id, revision: 1, text: 'older note'.repeat(20) })
  for (let i = 2; i <= 5; i++) command({ kind: 'remember', id, revision: i, text: String(i).repeat(1990) })
  const after = store.context(id, alpha)
  assert.notEqual(before.stamp, after.stamp)
  assert.ok(after.memory.length <= 8000)
  assert.ok(after.memory.includes('5'.repeat(1990)))
  assert.ok(after.memory.includes('2'.repeat(1990)))
  assert.ok(!after.memory.includes('older note'))
  assert.equal(command({ kind: 'memories', id }).memories.length, 5)
  assert.throws(() => command({ kind: 'remember', id, revision: 3, text: 'stale' }), /changed/i)
  assert.throws(() => command({ kind: 'remember', id, revision: 6, text: 'stale', scopeKey: 'unsafe' }))
  assert.throws(() => store.context(id, { id: 'bot-home:' + randomUUID(), path: alpha.path }), /unavailable/i)
  command({ kind: 'archive', id, revision: 6, archived: true })
  assert.throws(() => command({ kind: 'remember', id, revision: 7, text: 'not writable' }))
  assert.equal(command({ kind: 'memories', id }).memories.length, 5)
})

test('AC-BOT-007: a substituted project root and a copied profile file cannot redirect a Bot', t => {
  const { store, id, user, projects: [alpha, beta], command, file } = fixture(t)
  const link = join(user, 'linked-project')
  symlinkSync(alpha.path, link, 'junction')
  const project = { ...alpha, path: link }
  store.handle({ kind: 'remember', id, revision: 1, projectId: project.id, text: 'only in alpha' }, { projects: [project], threads: [] })
  assert.match(store.context(id, project).memory, /only in alpha/)
  rmSync(link)
  symlinkSync(beta.path, link, 'junction')
  assert.equal(store.context(id, project).memory, '')
  const relocated = {projects:[project], threads:[]}
  const [paused] = store.handle({kind:'memories',id}, relocated).memories
  assert.equal(paused.scopeUnavailable, true)
  const edit = {kind:'remember',id,revision:2,memoryId:paused.id,projectId:project.id,text:'edited'}
  assert.throws(()=>store.handle(edit,relocated),/scope/)
  assert.equal(store.context(id,project).memory,'')
  store.handle({...edit,allowScopeChange:true},relocated)
  assert.match(store.context(id,project).memory,/edited/)
  assert.equal(store.context(id,alpha).memory,'')
  const second = command({ kind: 'save', draft: { ...draft, name: 'Second' } }).savedId
  writeFileSync(join(user, 'bots', second, 'agent.json'), readFileSync(file))
  assert.throws(() => store.get(second))
  assert.throws(() => command({ kind: 'memories', id: second }))
  assert.deepEqual(store.list().map(bot => bot.id), [id])
})

test('重复检查助手时不共享可变引用，外部替换、损坏、删除立即生效', t => {
  const { store, id, file, user } = fixture(t)
  const copy = store.get(id)
  copy.name = '临时修改'
  copy.modelPick.anthropicModel = '临时模型'
  assert.deepEqual(store.get(id), { ...draft, id, revision:1 })
  const other = new BotProfileStore(user)
  other.handle({kind:'save', id, revision:1, draft:{...draft,name:'小禾'}}, {projects:[],threads:[]})
  assert.equal(store.get(id).name, '小禾')
  const raw = JSON.parse(readFileSync(file,'utf8'))
  raw.profile.name = '小思'
  writeFileSync(file, JSON.stringify(raw))
  assert.equal(store.get(id).name, '小思')
  writeFileSync(file,'{')
  assert.throws(() => store.get(id))
  rmSync(file)
  assert.equal(store.get(id), undefined)
})
