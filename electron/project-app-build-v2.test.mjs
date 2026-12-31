// Real esbuild, offline npm ci with synthetic tarballs and isolated backend processes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import test, { after } from 'node:test'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import { buildProjectAppRuntime } from '../scripts/project-app/build.mjs'

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'agentos-build-v2-')))
after(() => rmSync(temp, { recursive: true, force: true }))
const outfile = join(temp, 'build.mjs')
await build({ stdin: { contents: "export * from './electron/project-app/build-v2';export * from './electron/project-app/backend'", resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'esm', outfile })
const { buildV2, startAppBackend } = await import(pathToFileURL(outfile).href)
await buildProjectAppRuntime(process.cwd()).writeBundle({ dir: temp })
const runtime = join(temp, 'project-app')
const read = f => readFileSync(f, 'utf8')

function fixture(t) {
  const root = mkdtempSync(join(temp, '引用与资源 '))
  const controller = new AbortController()
  t.after(() => controller.abort())
  const options = {
    runtime, cache: join(root, 'cache'), offline: true, signal: controller.signal, check() {},
    manifest: { api: 2, id: 'plot', name: 'Plot', version: '1.0.0', mode: 'web', permissions: [] },
  }
  // The engine restores a fresh snapshot for each build. No user data or preinstalled
  // node_modules are symlinked into it.
  function prepare(files) {
    const directory = mkdtempSync(join(root, 'candidate-'))
    for (const [name, source] of Object.entries(files)) {
      const path = join(directory, name)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, typeof source === 'string' || Buffer.isBuffer(source) ? source : JSON.stringify(source))
    }
    return { ...options, directory }
  }
  const start = (directory, opts) => startAppBackend({ ...options, directory, prepared: true, folders: [],
    dataDirectory: join(root, 'data'), ...opts })
  return { root, prepare, options, start, controller }
}

function offlinePackage(cache, version, react = false) {
  const dir = mkdtempSync(join(temp, 'tarball-'))
  const name = react ? 'react' : 'app-fixture'
  const scripts = { postinstall: 'node -e "require(\'node:fs\').writeFileSync(\'script-ran\',\'yes\')"' }
  if (react) {
    cpSync(join(process.cwd(), 'node_modules/react'), dir, {recursive:true})
    version = JSON.parse(read(join(dir, 'package.json'))).version
  } else {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version, scripts }))
    writeFileSync(join(dir, 'index.js'), 'module.exports = ' + JSON.stringify(version))
  }
  const npm = args => execFileSync(process.platform === 'win32' ? process.execPath : 'npm', [
    ...(process.platform === 'win32' ? [process.env.npm_execpath || join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')] : []),
    ...args, '--offline', '--ignore-scripts', '--no-update-notifier', '--cache=' + join(cache, 'npm-cache'),
  ], { cwd: dir, encoding: 'utf8' })
  const [{ filename, integrity }] = JSON.parse(npm(['pack', '--json']))
  npm(['cache', 'add', join(dir, filename)])
  const dependencies = { [name]: version }
  const pkg = { name: 'plot', version: '1.0.0', dependencies }
  return { pkg, lock: { name: pkg.name, version: pkg.version, lockfileVersion: 3, requires: true,
    packages: { '': pkg, ['node_modules/' + name]: { version, resolved: 'https://registry.npmjs.org/' + name + '/-/' + filename,
      integrity, hasInstallScript: true } } } }
}

test('Web builds assets and CSS, injects only public SDK groups, and propagates host errors', async t => {
  const f = fixture(t)
  const { webRoot } = await buildV2(f.prepare({
    'client/main.ts': 'import "./site.css"; import file from "./icon.svg"; import wasm from "./thing.wasm"; import * as sdk from "@agentos/sdk"; import data from "./data.csv"; globalThis.demo = {file,wasm,sdk,data}',
    'client/site.css': '@font-face { font-family: test; src: url("./test.woff2") } body { color: green; }',
    'client/data.csv':'1,foo', 'client/test.woff2': Buffer.from([1,2]), 'client/icon.svg': '<svg/>', 'client/thing.wasm': Buffer.from([0,97,115,109]),
  }))
  assert.match(read(join(webRoot, 'index.html')), /id="root"/)
  assert.match(read(join(webRoot, 'main.css')), /green/)
  assert.doesNotMatch(read(join(webRoot, 'main.css')), /\.app-chat/)
  assert.equal(readdirSync(join(webRoot, 'assets')).length, 3)
  const calls = []
  const context = { fetch: async (path, init) => {
    calls.push([path, init.method, JSON.parse(init.body)])
    return { ok: true, json: async () => calls.length === 1 ? {ok:true,value:7} : {ok:false,message:'未获得权限'} }
  } }
  runInNewContext(read(join(webRoot, 'main.js')), context)
  assert.equal(context.demo.data, "1,foo")
  const {sdk} = context.demo
  assert.equal(sdk.reading, undefined)
  assert.equal(sdk.writing, undefined)
  assert.equal(await sdk.agent.get('id'), 7)
  await assert.rejects(sdk.tasks.run('test', undefined), /未获得权限/)
  assert.deepEqual(calls, [['/sdk','POST',{method:'agent.get',args:['id']}],['/sdk','POST',{method:'tasks.run',args:['test']}]])
})

test('Web build resolves only restored code/assets and fails closed on stale authorization', async t => {
  const f = fixture(t)
  writeFileSync(join(f.root, 'private.js'), 'export default "not-an-input"')
  for (const files of [
    {'client/main.ts': 'import text from "../../private.js"; console.log(text)'},
    {'client/main.ts': 'import "./bad.css"', 'client/bad.css': 'a { background: url("../../private.js") }'},
    {'client/main.ts': 'import {readFileSync} from "node:fs"; console.log(readFileSync)'},
  ]) await assert.rejects(buildV2(f.prepare(files)), /前端|Web/)
  await assert.rejects(buildV2({...f.prepare({'client/main.ts':'const a = 1'}), check() { throw Error('expired') }}), /expired/)
  f.controller.abort()
  await assert.rejects(buildV2(f.prepare({'client/main.ts':'const b = 1'})))
})

test('Builds CJS/ESM handlers from multiple files; background files above 1 MiB, foreground accepts up to 24 MiB', async t => {
  const f = fixture(t)
  f.options.manifest.mode = 'native'
  f.options.manifest.permissions = ['node']
  for (const type of ['module', 'commonjs']) {
    const {serverDir,webRoot} = await buildV2(f.prepare({
      'server/index.ts': 'import {size} from "./calc"; export default async function (method:string) {return method === "big" ? "x".repeat(size) : method === "limit" ? "x".repeat(1048574) : method === "over" ? "字".repeat(8 * 1024 * 1024) : size}',
      'server/calc.ts': 'export const size = 1048600',
      'server/package.json': { name: 'demo', version: '1.0.0', type },
      'server/package-lock.json': {lockfileVersion:3,packages:{'':{name:'demo',version:'1.0.0'}}},
    }))
    assert.equal(webRoot, undefined)
    const fg = await f.start(serverDir)
    assert.equal(await fg.call('size'), 1048600)
    assert.equal((await fg.call('big')).length, 1048600)
    await assert.rejects(fg.call('over'), /24 MB/)
    fg.dispose()
    const resultDirectory = join(f.root, 'results')
    const bg = await f.start(serverDir, {background:true,resultDirectory})
    assert.equal((await bg.call('limit')).length,1048574)
    const {fileId,size,expiresAt} = await bg.call('big')
    assert.match(fileId,/^\d{13}-[0-9a-f-]{36}$/)
    assert.equal(Number(fileId.slice(0,13)),expiresAt)
    assert.equal(size,1048602)
    assert.ok(expiresAt > Date.now())
    assert.equal(JSON.parse(read(join(resultDirectory,fileId))).length, 1048600)
    bg.dispose()
  }
})

test('Real npm locks do not mix, default-denied scripts, installed cache is independent of runtime edits', async t => {
  const f = fixture(t)
  f.options.manifest.permissions = ['node']
  const handlers = []
  for (const version of ['1.0.0','2.0.0']) {
    const { pkg, lock } = offlinePackage(f.options.cache, version)
    const files = {
      'client/main.ts': 'import version from "app-fixture"; globalThis.version = version',
      'client/package.json': pkg, 'client/package-lock.json': lock,
      'server/index.ts': 'import version from "./calc"; export default () => version',
      'server/calc.ts': 'import version from "app-fixture"; export default version',
      'server/package.json': { ...pkg, type: version === '1.0.0' ? 'commonjs' : 'module' },
      'server/package-lock.json': lock,
    }
    const {webRoot,serverDir} = await buildV2(f.prepare(files))
    const ctx = {}
    runInNewContext(read(join(webRoot,'main.js')),ctx)
    assert.equal(ctx.version,version)
    assert.ok(existsSync(join(serverDir, version === '1.0.0' ? 'app-handler.cjs' : 'app-handler.mjs')))
    handlers.push(await f.start(serverDir))
    assert.equal(existsSync(join(serverDir,'node_modules','app-fixture','script-ran')),false)
    rmSync(join(f.options.cache, 'npm-cache'), {recursive:true, force:true})
    // Offline with no tarball left proves the second build reuses a valid installed copy.
    const second = await buildV2(f.prepare(files))
    writeFileSync(join(second.serverDir,'node_modules/app-fixture/index.js'), 'module.exports = "tampered"')
    const third = await buildV2(f.prepare(files))
    const backend = await f.start(third.serverDir)
    assert.equal(await backend.call('version'),version)
    backend.dispose()
  }
  assert.deepEqual(await Promise.all(handlers.map(h=>h.call('get'))),['1.0.0','2.0.0'])
  handlers.forEach(h=>h.dispose())
})

test('Approval for lifecycle scripts is explicit, and cancellation cannot publish a partial install', async t => {
  const f = fixture(t)
  f.options.manifest.installScripts = true
  const marker = join(f.root,'running')
  const js = 'require("node:fs").writeFileSync('+JSON.stringify(marker)+',"1");setTimeout(()=>{},30000)'
  const files = {
    'client/main.ts':'document.body.textContent = "ok"',
    'client/install.cjs':js,
    'client/package.json':{name:'wait',scripts:{postinstall:'node install.cjs'}},
    'client/package-lock.json':{lockfileVersion:3,packages:{'':{name:'wait',hasInstallScript:true}}},
  }
  const waiting = buildV2(f.prepare(files))
  const rejected = assert.rejects(waiting, /取消|失效|abort/i)
  for(let i=0;i<150&&!existsSync(marker);i++) await delay(25)
  assert.equal(existsSync(marker),true)
  f.controller.abort()
  await rejected
  f.options.signal = new AbortController().signal
  f.options.manifest.installScripts = false
  const {webRoot} = await buildV2(f.prepare(files))
  assert.ok(existsSync(join(webRoot,'index.html')))
})

test('Web @agentos/ui bundles the host component and styles using the app’s pinned React', async t => {
  const f = fixture(t)
  const { pkg, lock } = offlinePackage(f.options.cache, undefined, true)
  const { webRoot } = await buildV2(f.prepare({
    'client/main.tsx':'import {ChatPanel} from "@agentos/ui"; globalThis.panel = ChatPanel',
    'client/package.json':pkg, 'client/package-lock.json':lock,
  }))
  assert.match(read(join(webRoot, 'main.css')), /\.app-chat/)
  const ctx = {}
  runInNewContext(read(join(webRoot,'main.js')),ctx)
  assert.equal(typeof ctx.panel, 'function')
})

test('restoring a granted Web build skips npm and bundling, keeps assets isolated and still builds the backend', async t => {
  const f = fixture(t)
  const { pkg, lock } = offlinePackage(f.options.cache, '1.0.0')
  const stages = []
  f.options.progress = stage => stages.push(stage)
  f.options.webIdentity = 'granted-revision'
  f.options.manifest.permissions = ['node']
  const files = {
    'client/main.ts': 'import version from "app-fixture"; import "./site.css"; import icon from "./img.svg"; globalThis.data = {version, icon}',
    'client/package.json': pkg, 'client/package-lock.json': lock,
    'client/site.css': 'body { color: green }', 'client/img.svg': '<svg/>',
    'server/index.ts': 'export default () => "ok"',
  }
  const first = await buildV2(f.prepare(files))
  assert.deepEqual(stages.splice(0), ['restore', 'install', 'client', 'server'])
  const js = read(join(first.webRoot, 'main.js'))
  writeFileSync(join(first.webRoot, 'main.js'), 'bad')
  for (const name of readdirSync(f.options.cache)) {
    if (name === 'npm-cache' || /^[0-9a-f]{64}$/.test(name)) rmSync(join(f.options.cache, name), { recursive: true })
  }
  const second = f.prepare(files)
  const restored = await buildV2(second)
  assert.deepEqual(stages.splice(0), ['restore', 'server'])
  assert.ok(!existsSync(join(second.directory, 'client/node_modules')))
  assert.notEqual(restored.serverDir, first.serverDir)
  assert.equal(read(join(restored.webRoot, 'main.js')), js)
  assert.match(read(join(restored.webRoot, 'main.css')), /green/)
  const ctx = {}
  runInNewContext(js, ctx)
  assert.equal(ctx.data.version, '1.0.0')
  assert.equal(read(join(restored.webRoot, ctx.data.icon)), '<svg/>')
  await assert.rejects(buildV2({ ...f.prepare(files), webIdentity: 'another-grant' }), /依赖安装失败/)
  assert.deepEqual(stages.splice(0), ['restore', 'install'])
  await assert.rejects(buildV2(f.prepare({ ...files, 'client/package-lock.json': {} })), /锁文件/)
  assert.deepEqual(stages, [])
})

test('changed SDK, corrupt or linked Web output, and install scripts cannot reuse a build', async t => {
  const f = fixture(t)
  const stages = []
  f.options.progress = stage => stages.push(stage)
  f.options.webIdentity = 'project-and-version'
  const files = { 'client/main.ts': 'globalThis.example = "trusted"' }
  const buildPage = async expected => {
    const { webRoot } = await buildV2(f.prepare(files))
    assert.deepEqual(stages.splice(0), expected)
    assert.match(read(join(webRoot, 'main.js')), /trusted/)
  }
  const rebuild = ['restore', 'client']
  await buildPage(rebuild)
  const dir = join(f.options.cache, readdirSync(f.options.cache).find(name => name.startsWith('web-')))
  const script = join(dir, 'files/main.js')
  writeFileSync(script, 'bad')
  await buildPage(rebuild)
  await buildPage(['restore'])
  rmSync(join(dir, 'complete'))
  await buildPage(rebuild)
  if (process.platform !== 'win32') {
    rmSync(script)
    symlinkSync(join(dir, 'files/index.html'), script)
    await buildPage(rebuild)
  }
  const sdk = join(runtime, 'lib/web/sdk.js')
  const original = read(sdk)
  try {
    writeFileSync(sdk, original + '\n// fixture change')
    await buildPage(rebuild)
  } finally { writeFileSync(sdk, original) }
  f.options.manifest.installScripts = true
  await buildPage(['client'])
})

test('Web cache eviction never removes a live view, dependency storage or the current build', async t => {
  const f = fixture(t)
  const stages = []
  f.options.progress = stage => stages.push(stage)
  const build = revision => buildV2({
    ...f.prepare({ 'client/main.ts': 'globalThis.version = ' + revision }),
    webIdentity: 'grant-' + revision,
  })
  const first = await build(1)
  const protectedNames = ['npm-cache', '1'.repeat(64), '.web-staging', 'web-other']
  for (const name of protectedNames) mkdirSync(join(f.options.cache, name))
  for (const revision of [2, 3, 4]) await build(revision)
  const entries = readdirSync(f.options.cache)
  assert.equal(entries.filter(name => /^web-[a-f0-9]{64}$/.test(name)).length, 3)
  for (const name of protectedNames) assert.ok(entries.includes(name))
  assert.match(read(join(first.webRoot, 'main.js')), /version = 1/)
  stages.length = 0
  const last = await build(4)
  assert.deepEqual(stages, ['restore'])
  assert.match(read(join(last.webRoot, 'main.js')), /version = 4/)
})

test('Incomplete cache receipts are rebuilt, and invalid backend locks abort before running client scripts', async t => {
  const f = fixture(t)
  const {pkg,lock} = offlinePackage(f.options.cache,'1.0.0')
  const files = {
    'client/main.ts':'import value from "app-fixture";globalThis.value = value',
    'client/package.json':pkg, 'client/package-lock.json':lock,
  }
  await buildV2(f.prepare(files))
  const entry = readdirSync(f.options.cache).find(item => /^[0-9a-f]{64}$/.test(item))
  rmSync(join(f.options.cache,entry,'complete'))
  const {webRoot} = await buildV2(f.prepare(files))
  const ctx = {}
  runInNewContext(read(join(webRoot,'main.js')), ctx)
  assert.equal(ctx.value,'1.0.0')
  assert.ok(existsSync(join(f.options.cache,entry,'complete')))
  const installation = f.prepare({
    ...files,
    'client/package.json':{...pkg,scripts:{postinstall:'node install.cjs'}},
    'client/install.cjs':'require("node:fs").writeFileSync("ran","1")',
    'server/index.ts':'export default () => true',
    'server/package.json':pkg,
    'server/package-lock.json':{lockfileVersion:3,packages:{'':pkg,'node_modules/app-fixture':{link:true}}},
  })
  installation.manifest.permissions = ['node']
  installation.manifest.installScripts = true
  await assert.rejects(buildV2(installation), /完整性/)
  assert.ok(!existsSync(join(installation.directory,'client/ran')))
})

test('An interrupted download identifies the locked package and can be retried without a cache hit', async t => {
  const f = fixture(t)
  const name = 'app-fixture'
  const seed = join(f.root, 'seed')
  const {pkg, lock} = offlinePackage(seed,'2.0.0')
  const files = {
    'client/main.ts': 'import version from "app-fixture";globalThis.version=version',
    'client/package.json': pkg, 'client/package-lock.json': lock,
  }
  await assert.rejects(buildV2(f.prepare(files)), error => {
    assert.match(error.message, /前端依赖安装失败/)
    assert.ok(error.message.includes(name),error.message)
    assert.doesNotMatch(error.message,/registry\.npmjs\.org|\.tgz/)
    return true
  })
  assert.equal(readdirSync(f.options.cache).some(item => /^[0-9a-f]{64}$/.test(item)), false)
  cpSync(join(seed, 'npm-cache'), join(f.options.cache, 'npm-cache'), {recursive:true})
  const {webRoot} = await buildV2(f.prepare(files))
  const context = {}
  runInNewContext(read(join(webRoot, 'main.js')), context)
  assert.equal(context.version,'2.0.0')
})
