import assert from 'node:assert/strict'
import { exec, execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { buildSync } from 'esbuild'

const require = createRequire(import.meta.url)
const root = path.resolve(import.meta.dirname, '..')
const mod = {exports:{}}
const bundle = buildSync({ entryPoints:[path.join(import.meta.dirname, 'library/cli.ts')], platform:'node', bundle:true, format:'cjs', write:false })
Function('require', 'module', 'exports', bundle.outputFiles[0].text)(require, mod, mod.exports)
const { openLibraryCli, parseLibraryCommand } = mod.exports
const command = (turn, args) => promisify(exec)(turn.command + ' ' + args, {
  timeout: 6000,
  cwd: os.tmpdir(),
  ...(process.platform === 'win32' ? { shell:'powershell.exe' } : {}),
}).then(({stdout}) => JSON.parse(stdout))

async function open(t, dispatch = async c => c) {
  const controller = new AbortController()
  const turn = await openLibraryCli({ signal:controller.signal, dispatch })
  t.after(turn.close)
  return {...turn, controller}
}
const failed = error => /资料库/.test(error.stderr ?? '') && !/secret-data|\/private\/|EPERM|ENOENT/.test(error.stderr)
const socketTest = process.platform === 'win32' ? test.skip : test

test('dynamic tool input is normalized and rejects paths, extra capabilities and invalid ranges', () => {
  assert.deepEqual(parseLibraryCommand({op:'search', query:'  首次  '}), {op:'search', query:'首次'})
  assert.deepEqual(parseLibraryCommand({op:'read', id:'a', start:2, end:3}), {op:'read', id:'a', start:2, end:3})
  for (const raw of [null, {}, [], {op:'info', id:'/docs'}, {op:'list', path:'/tmp'},
    {op:'read', id:'a', end:3}, {op:'read', id:'a', start:'1'}, {op:'read', id:'a', start:0},
    {op:'search',query:'bad\nquery'}, {op:'read',id:'a', access:'all'}, {op:'write'}]) {
    assert.equal(parseLibraryCommand(raw), undefined)
  }
})
test('shell prefix calls only the four read operations with plain JSON on stdout', async t => {
  const turn = await open(t)
  assert.deepEqual(await command(turn,'list'), {op:'list'})
  assert.deepEqual(await command(turn, "search '原文 研究' my-group"), {op:'search', query:'原文 研究', groupId:'my-group'})
  assert.deepEqual(await command(turn, 'info file_9'), {op:'info', id:'file_9'})
  assert.deepEqual(await command(turn, 'read file_9 2 7'), {op:'read', id:'file_9', start:2, end:7})
  assert.deepEqual(await command(turn, 'read file_9 3'), {op:'read', id:'file_9', start:3})
  assert.deepEqual(await command(turn, 'read file_9'), {op:'read', id:'file_9'})
})
test('rejects invalid arity, ids, empty/long searches and incorrect positions before dispatch', async t => {
  let calls = 0
  const turn = await open(t, async () => ++calls)
  for (const args of ['list more', 'write id', 'search ""', 'search ' + '文'.repeat(513), 'search text ../id',
    'info /something', 'read doc 0', 'read doc 5 4', 'read doc 1.5', 'read id 9007199254740993', 'read id 1 2 3']) {
    await assert.rejects(command(turn, args), failed)
  }
  assert.equal(calls,0)
})
test('simultaneous turns are independent, closed and pre-aborted turns reject commands', async t => {
  const a = await open(t, async () => 'A')
  const b = await open(t, async () => 'B')
  assert.notEqual(a.command,b.command)
  a.close()
  a.close()
  await assert.rejects(command(a,'list'), failed)
  assert.equal(await command(b,'list'),'B')
  b.controller.abort()
  await assert.rejects(command(b,'list'), failed)
  await assert.rejects(openLibraryCli({signal:b.controller.signal, dispatch:async()=>null}), /资料库/)
})
test('cancellation closes an in-flight dispatch and drops late private data', async t => {
  let release, notify
  const started = new Promise(resolve => { notify = resolve })
  const delayed = new Promise(resolve => { release = resolve })
  const turn = await open(t, async () => { notify(); return delayed })
  const task = assert.rejects(command(turn,'read doc'), failed)
  await started
  turn.controller.abort()
  release('secret-data')
  await task
})
test('backend failure and oversized payloads never echo diagnostics, file names or partial output', async t => {
  const turn = await open(t, async c => {
    if (c.op === 'info') throw Error('/private/tmp/secret-data')
    return 'secret-data'.repeat(30000)
  })
  await assert.rejects(command(turn,'info f'), failed)
  await assert.rejects(command(turn,'list'), failed)
})
socketTest('private socket rejects invalid credentials, malformed JSON and oversized frames', async t => {
  let calls = 0
  const turn = await open(t, async () => ++calls)
  const folder = turn.command.match(/'([^']+)'$/)[1]
  const ticket = JSON.parse(await fs.readFile(path.join(folder, 'ticket'), 'utf8'))
  assert.equal((await fs.stat(folder)).mode & 0o077,0)
  assert.equal((await fs.stat(path.join(folder,'ticket'))).mode & 0o077,0)
  assert.equal(turn.command.includes(ticket.token), false)
  const send = bytes => new Promise((resolve,reject) => {
    let output = ''
    const socket = net.connect(ticket.endpoint, () => socket.write(bytes))
    socket.setTimeout(2000,()=>socket.destroy(Error('no response')))
    socket.on('data',b=>output+=b)
    socket.on('error',e=>['EPIPE','ECONNRESET'].includes(e.code) ? resolve('') : reject(e))
    socket.once('close',()=>resolve(output))
  })
  for (const body of ['bad\n', JSON.stringify({token:'0'.repeat(ticket.token.length),args:['list']})+'\n',
    JSON.stringify({token:ticket.token, args:[{}]})+'\n', 'x'.repeat(20000)+'\n']) {
    const output = await send(body)
    assert.doesNotMatch(output, /secret-data|"ok":true/)
  }
  assert.equal(calls,0)
  assert.equal(await command(turn, 'list'),1)
  const valid = JSON.stringify({ token:ticket.token, args:['list'] }) + '\n'
  for (let n = 2; n <= 32; n++) assert.deepEqual(JSON.parse(await send(valid)), { ok:true, data:n })
  assert.deepEqual(JSON.parse(await send(valid)), {ok:false})
  assert.equal(calls, 32)
  turn.close()
  await assert.rejects(fs.stat(path.join(folder,'ticket')), {code:'ENOENT'})
})
socketTest('packaged client runs on bundled Electron with quoted paths and no system node', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "library's client "))
  t.after(()=>fs.rm(dir, {recursive:true, force:true}))
  const entry = require('../electron-builder.config.cjs').extraResources.find(e=>e.to === 'library/lookup.cjs')
  assert.ok(entry)
  const helper = path.join(dir, 'scripts', 'library', 'lookup.cjs')
  await fs.mkdir(path.dirname(helper), {recursive:true})
  await fs.copyFile(path.resolve(root,entry.from),helper)
  const previous = process.env.APP_ROOT
  process.env.APP_ROOT = dir
  let turn
  try { turn = await open(t) }
  finally { if (!previous) delete process.env.APP_ROOT; else process.env.APP_ROOT = previous }
  assert.deepEqual(await command(turn, 'info doc'), {op:'info',id:'doc'})
  const folder = turn.command.match(/'([^']+)'$/)[1]
  const {stdout} = await promisify(execFile)(require('electron'), [helper, folder, 'search','hello world'], {
    timeout:5000, cwd:dir, env:{ELECTRON_RUN_AS_NODE:'1', PATH:''},
  })
  assert.deepEqual(JSON.parse(stdout), {op:'search',query:'hello world'})
})

socketTest('host exit removes credentials without an explicit per-turn close', async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['-e',
    bundle.outputFiles[0].text + "\nmodule.exports.openLibraryCli({signal:new AbortController().signal,dispatch:async()=>null}).then(t=>console.log(t.command.match(/'([^']+)'$/)[1]))",
  ], {cwd:root, timeout:4000})
  assert.match(stdout.trim(), /aglib-[a-zA-Z0-9]+$/)
  await assert.rejects(fs.stat(stdout.trim()), {code:'ENOENT'})
})
