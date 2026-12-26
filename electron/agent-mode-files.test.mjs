import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { buildSync } from 'esbuild'

const require = createRequire(import.meta.url)
const module = { exports: {} }
const { outputFiles } = buildSync({
  stdin: { contents: "export * from './agent-mode-files'; export * from './agent-mode-settings-store'", resolveDir: import.meta.dirname },
  bundle: true, platform: 'node', format: 'cjs', write: false,
})
Function('exports', 'module', 'require', outputFiles[0].text)(module.exports, module, require)
const { AgentModeFileService, AgentModeSettingsStore } = module.exports

test('preview labels cover every dynamic file state, preservation reason and failure in both languages', () => {
  for (const locale of ['zh', 'en']) {
    const labels = require('../src/locales/' + locale + '.json').workspace.modeFiles
    for (const key of ['create', 'append', 'keep', 'remove', 'restore', 'edited', 'nonempty', 'missing', 'unsafe',
      'done', 'failed', 'pending', 'partial']) assert.ok(labels[key]?.trim(), locale + ' ' + key)
    for (const code of ['project', 'stale', 'unsafe', 'read', 'write', 'settings']) {
      assert.ok(labels.error[code]?.trim(), locale + ' ' + code)
    }
  }
})

async function fixture(t, locale = 'zh') {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-mode-'))
  t.after(() => fs.rm(home, { recursive: true, force: true }))
  const root = path.join(home, 'project')
  await fs.mkdir(root)
  const settings = new AgentModeSettingsStore(path.join(home, 'userData'))
  const project = { id: 'demo', path: root }
  const open = () => new AgentModeFileService(settings, id => id === project.id ? project.path : undefined)
  let service = open()
  const run = (command, id = project.id) => service.run(id, command, locale)
  const preview = (intent = 'enable') => run({ type: 'preview', intent })
  const confirm = plan => run({ type: 'confirm', token: plan.token })
  const read = name => fs.readFile(path.join(root, name), 'utf8')
  const put = (name, text) => fs.writeFile(path.join(root, name), text)
  return { home, root, settings, project, run, preview, confirm, read, put, restart() { service = open() } }
}

test('preview creates nothing, cancel revokes the token, confirmation applies exactly the preview once', async t => {
  const { root, home, run, preview, confirm, read } = await fixture(t)
  const canceled = await preview()
  assert.equal(canceled.ok, true)
  assert.deepEqual(await fs.readdir(home), ['project'])
  assert.deepEqual(await fs.readdir(root), [])
  await run({ type: 'cancel', token: canceled.token })
  assert.equal((await confirm(canceled)).ok, false)
  assert.deepEqual(await fs.readdir(root), [])
  const plan = await preview()
  assert.equal(plan.files.length, 7)
  assert.equal(plan.files.filter(f => f.directory).length, 2)
  assert.ok(plan.files.every(f => f.action === 'create'))
  const [first, second] = await Promise.all([confirm(plan), confirm(plan)])
  assert.equal(first.ok, true)
  assert.equal(second.ok, false)
  assert.deepEqual((await fs.readdir(root, { recursive: true })).sort(), plan.files.map(f => f.relativePath).sort())
  for (const f of plan.files.filter(f => !f.directory)) assert.equal(await read(f.relativePath), f.diff)
  assert.equal((await confirm(await preview('undo'))).ok, true)
  assert.deepEqual(await fs.readdir(root), [])
})

test('only generated lines cross IPC, restart preserves ownership, undo restores original bytes and protects edits', async t => {
  const { root, preview, confirm, restart, read, put } = await fixture(t, 'en')
  const before = '\uFEFFprivate instructions \t\r\n\r\n'
  await put('CLAUDE.md', before)
  await put('AGENTS.md', 'custom\n')
  await put('SOUL.md', 'manual notes')
  const plan = await preview()
  assert.equal(plan.files.filter(f => f.action === 'append').length, 2)
  assert.ok(!JSON.stringify(plan).includes('private instructions'))
  assert.equal((await confirm(plan)).ok, true)
  assert.equal(await read('CLAUDE.md'), before + plan.files.find(f => f.relativePath === 'CLAUDE.md').diff)
  const edited = await read('AGENTS.md') + 'user edit'
  await put('AGENTS.md', edited)
  await put('memory/daily/unrelated.md', 'mine')
  restart()
  const undo = await preview('undo')
  assert.ok(!JSON.stringify(undo).includes('private instructions'))
  assert.equal(undo.files.find(f => f.relativePath === 'AGENTS.md').action, 'keep')
  assert.equal(undo.files.find(f => f.relativePath === 'memory').action, 'keep')
  assert.equal((await confirm(undo)).ok, true)
  assert.equal(await read('CLAUDE.md'), before)
  assert.equal(await read('AGENTS.md'), edited)
  assert.equal(await read('SOUL.md'), 'manual notes')
  assert.equal(await read('memory/daily/unrelated.md'), 'mine')
  assert.deepEqual((await fs.readdir(root)).sort(), ['AGENTS.md', 'CLAUDE.md', 'SOUL.md', 'memory'])
})

test('turn off only keeps memory, repeated activation is idempotent and cannot revoke a previous activation', async t => {
  const { run, preview, confirm, read } = await fixture(t)
  assert.equal((await confirm(await preview())).ok, true)
  const original = await read('AGENTS.md')
  assert.equal((await run({ type: 'disable' })).ok, true)
  assert.ok(await read('MEMORY.md'))
  const again = await preview()
  assert.ok(again.files.every(f => f.action === 'keep'))
  assert.equal((await confirm(again)).ok, true)
  assert.equal(await read('AGENTS.md'), original)
  const undo = await preview('undo')
  assert.ok(undo.files.every(f => f.action === 'keep'))
  assert.equal((await confirm(undo)).ok, true)
  assert.equal(await read('AGENTS.md'), original)
})

test('stale previews, changed roots, unknown projects and injected renderer paths cannot write', async t => {
  const { home, root, project, run, preview, confirm, put, read } = await fixture(t)
  assert.equal((await run({ type: 'preview', intent: 'enable' }, home)).ok, false)
  const plan = await preview()
  await put('AGENTS.md', 'late')
  assert.equal((await confirm(plan)).ok, false)
  assert.deepEqual(await fs.readdir(root), ['AGENTS.md'])
  const replaced = await preview()
  project.path = home
  assert.equal((await confirm(replaced)).ok, false)
  project.path = root
  const legal = await preview()
  const result = await run({ type: 'confirm', token: legal.token, files: [{relativePath: '../outside'}] })
  assert.equal(result.ok, true)
  assert.deepEqual((await fs.readdir(home)).sort(), ['project', 'userData'])
  const undo = await preview('undo')
  await put('AGENTS.md', 'edited while preview open')
  assert.equal((await confirm(undo)).ok, false)
  assert.equal(await read('AGENTS.md'), 'edited while preview open')
  assert.ok(await read('CLAUDE.md'))
})

test('links are never followed and a replacement with identical bytes is left alone', async t => {
  const { home, root, preview, confirm, read, put } = await fixture(t)
  const outside = path.join(home, 'outside')
  await fs.writeFile(outside, 'outside')
  await fs.symlink(outside, path.join(root, 'AGENTS.md'))
  assert.equal((await preview()).ok, false)
  assert.equal(await fs.readFile(outside, 'utf8'), 'outside')
  await fs.unlink(path.join(root, 'AGENTS.md'))
  await fs.symlink(home, path.join(root, 'memory'))
  assert.equal((await preview()).ok, false)
  await fs.unlink(path.join(root, 'memory'))
  await fs.link(outside, path.join(root, 'CLAUDE.md'))
  assert.equal((await preview()).ok, false)
  await fs.unlink(path.join(root, 'CLAUDE.md'))
  assert.equal((await confirm(await preview())).ok, true)
  const content = await read('SOUL.md')
  await fs.rename(path.join(root, 'SOUL.md'), path.join(home, 'old'))
  await put('SOUL.md', content)
  assert.equal((await confirm(await preview('undo'))).ok, true)
  assert.equal(await read('SOUL.md'), content)
})

test('partial write failure reports actual completed and pending paths, retry keeps ownership', async t => {
  const { root, preview, confirm, restart } = await fixture(t)
  const plan = await preview()
  const realOpen = fs.open
  const fake = t.mock.method(fs, 'open', async (file, flags, ...args) => {
    if (file === path.join(root, 'SOUL.md')) throw Object.assign(new Error('full'), {code:'ENOSPC'})
    return realOpen.call(fs, file, flags, ...args)
  })
  const result = await confirm(plan)
  fake.mock.restore()
  assert.equal(result.ok, false)
  assert.deepEqual(result.files.filter(f => f.result === 'done').map(f => f.relativePath).sort(), (await fs.readdir(root)).sort())
  assert.equal(result.files.find(f => f.result === 'failed').relativePath, 'SOUL.md')
  assert.ok(result.files.some(f => f.result === 'pending'))
  restart()
  assert.equal((await confirm(await preview())).ok, true)
  assert.equal((await confirm(await preview('undo'))).ok, true)
  assert.deepEqual(await fs.readdir(root), [])
})

test('pre-existing TODO, manual memory index and legacy daily notes are never claimed', async t => {
  const { root, put, read, settings, preview, confirm } = await fixture(t)
  const { rootPath } = await settings.saveState(root, { todoEnabled: true })
  assert.equal(rootPath, root)
  const date = new Date()
  const day = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
  await fs.mkdir(path.join(root, 'memory'))
  await put('TODO.md', 'manual todo')
  await put('memory.md', 'manual memory')
  await put('AGENTS.md', 'original')
  await put('memory/' + day + '.md', 'legacy')
  const plan = await preview()
  assert.equal(plan.files.find(f => f.relativePath === 'TODO.md').action, 'keep')
  assert.equal(plan.files.find(f => f.relativePath === 'memory/' + day + '.md').action, 'keep')
  assert.equal(plan.files.find(f => f.relativePath.toLowerCase() === 'memory.md').action, 'keep')
  assert.ok(!plan.files.some(f => f.relativePath === 'memory/daily/' + day + '.md'))
  assert.equal((await confirm(plan)).ok, true)
  assert.match(await read('AGENTS.md'), /AgentOS TODO Mode: start/)
  assert.equal((await confirm(await preview('undo'))).ok, true)
  assert.equal(await read('AGENTS.md'), 'original')
  assert.equal(await read('TODO.md'), 'manual todo')
  assert.equal(await read('memory.md'), 'manual memory')
  assert.equal(await read('memory/' + day + '.md'), 'legacy')
  assert.deepEqual(await fs.readdir(path.join(root, 'memory')), [day + '.md'])
})

test('settings failure stays recoverable without claiming activation; unrelated saves do not inject ownership', async t => {
  const { root, settings, preview, confirm, restart } = await fixture(t)
  const mock = t.mock.method(settings, 'saveModeState', () => { throw Error('synthetic-disk-full') })
  const result = await confirm(await preview())
  mock.mock.restore()
  assert.equal(result.ok, false)
  assert.equal(result.code, 'settings')
  assert.ok(result.files.every(f => f.result === 'done'))
  assert.equal(settings.readModeState(root).enabled, false)
  assert.equal((await confirm(await preview('undo'))).ok, true)
  assert.deepEqual(await fs.readdir(root), [])
  assert.equal((await confirm(await preview())).ok, true)
  await settings.saveSettings(root, { user: 'fixture', enabled: false, scaffold: { rootKey:'fake', entries:[] } })
  restart()
  assert.equal(settings.readModeState(root).enabled, true)
  assert.equal((await confirm(await preview('undo'))).ok, true)
  assert.deepEqual(await fs.readdir(root), [])
})

test('an edited directory alias before undo never removes files outside the project', async t => {
  const { home, root, preview, confirm } = await fixture(t)
  assert.equal((await confirm(await preview())).ok, true)
  const moved = path.join(home, 'moved')
  await fs.rename(path.join(root, 'memory'), moved)
  await fs.symlink(moved, path.join(root, 'memory'))
  const undo = await preview('undo')
  assert.ok(undo.files.filter(f => f.relativePath.startsWith('memory/')).every(f => f.reason === 'unsafe'))
  assert.equal((await confirm(undo)).ok, true)
  assert.equal((await fs.readdir(path.join(moved,'daily'))).length, 1)
  assert.ok((await fs.lstat(path.join(root, 'memory'))).isSymbolicLink())
})

test('legacy mode without a receipt cannot delete even apparently generated files', async t => {
  const { root, settings, preview, confirm, put, read } = await fixture(t)
  await settings.saveState(root, {enabled:true})
  await put('AGENTS.md', '<!-- AgentOS Agent Mode: start -->\nmanual\n<!-- AgentOS Agent Mode: end -->')
  const undo = await preview('undo')
  assert.equal(undo.files.length, 0)
  assert.equal((await confirm(undo)).ok, true)
  assert.match(await read('AGENTS.md'), /manual/)
})

test('a stale, superseded, or expired token cannot apply any writes', async t => {
  const { root, preview, confirm, run } = await fixture(t)
  const first = await preview()
  const second = await preview()
  assert.equal((await confirm(first)).code, 'stale')
  assert.equal((await run({ type:'confirm', token:'bogus' })).code, 'stale')
  const now = Date.now()
  const fake = t.mock.method(Date, 'now', () => now + 11 * 60 * 1000)
  assert.equal((await confirm(second)).code, 'stale')
  fake.mock.restore()
  assert.deepEqual(await fs.readdir(root), [])
})

test('a damaged append receipt never turns a user-owned file into a removal', async t => {
  const { home, put, read, preview, confirm, restart } = await fixture(t)
  await put('AGENTS.md', 'manual')
  assert.equal((await confirm(await preview())).ok, true)
  const before = await read('AGENTS.md')
  const settings = path.join(home, 'userData', 'agent-mode-settings.json')
  const data = JSON.parse(await fs.readFile(settings, 'utf8'))
  const record = Object.values(data.projects)[0].scaffold.entries.find(f => f.relativePath === 'AGENTS.md')
  delete record.originalBytes
  await fs.writeFile(settings, JSON.stringify(data))
  restart()
  const plan = await preview('undo')
  assert.equal(plan.files.find(f => f.relativePath === 'AGENTS.md').reason, 'unsafe')
  assert.equal((await confirm(plan)).ok, true)
  assert.equal(await read('AGENTS.md'), before)
})
