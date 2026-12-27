import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'

const root = mkdtempSync(join(tmpdir(), 'agentos-backend-test-'))
after(() => rmSync(root, { recursive: true, force: true }))
const outfile = join(root, 'backend.mjs')
await build({ entryPoints: ['electron/project-app/backend.ts'], outfile, bundle: true, platform: 'node', format: 'esm' })
const { startAppBackend } = await import(pathToFileURL(outfile).href)

function fixture(t, source = 'exports.default = async () => "loaded"') {
  const directory = mkdtempSync(join(root, 'server 中文 '))
  const dataDirectory = join(directory, 'data')
  const folders = [{ id: 'main', name: '案例', path: directory }]
  const controller = new AbortController()
  const stopped = []
  const options = { directory, dataDirectory, folders, offline: true, signal: controller.signal, check() {}, onStop: error => stopped.push(error) }
  const write = (file, content) => writeFileSync(join(directory, file), typeof content === 'string' ? content : JSON.stringify(content))
  write('index.cjs', source)
  t.after(() => controller.abort())
  return { options, controller, directory, dataDirectory, stopped, write }
}

async function eventually(check) {
  for (let i = 0; i < 150; ++i) {
    if (check()) return
    await delay(20)
  }
  assert.fail('expected condition within 3s')
}
function gone(pid) {
  try { process.kill(pid, 0); return false } catch (error) { return error.code === 'ESRCH' }
}

test('D4 authorization is checked before installation and checked again before code runs', async t => {
  const { options, controller, directory, write } = fixture(t, 'require("node:fs").writeFileSync("executed","yes")')
  write('package.json', { name: 'test' })
  write('package-lock.json', { lockfileVersion: 3, packages: { '': {} } })
  await assert.rejects(startAppBackend({ ...options, check() { throw new Error('denied') } }), /denied/)
  assert.equal(existsSync(join(directory, 'npm-cache')), false)
  controller.abort()
  await assert.rejects(startAppBackend(options), /授权/)
  assert.equal(existsSync(join(directory, 'executed')), false)
  const second = fixture(t, 'require("node:fs").writeFileSync("executed","yes")')
  let checks = 0
  await assert.rejects(startAppBackend({ ...second.options, check() { if (++checks === 2) throw new Error('expired') } }), /expired/)
  assert.equal(existsSync(join(second.directory, 'executed')), false)
})

test('D4 rejects unmatched, unpinned, linked, and superseded manifests before invoking npm', async t => {
  const { options, write, directory } = fixture(t)
  write('package.json', { name: 'test' })
  await assert.rejects(startAppBackend(options), /package-lock/)
  write('package-lock.json', { lockfileVersion: 1 })
  await assert.rejects(startAppBackend(options), /锁文件/)
  for (const entry of [
    { link: true, resolved: '../package' },
    { resolved: 'https://registry.npmjs.org/test/-/test-1.0.tgz' },
    { resolved: 'git+ssh://git@example.invalid/test', integrity: 'sha512-AA==' },
  ]) {
    write('package-lock.json', { lockfileVersion: 3, packages: { '': {}, 'node_modules/test': entry } })
    await assert.rejects(startAppBackend(options), /完整性/)
  }
  write('package-lock.json', { lockfileVersion: 3, packages: { '': {} } })
  write('package.json', { dependencies: { missing: '1.0.0' } })
  await assert.rejects(startAppBackend(options), /清单与锁文件/)
  write('package.json', { name: 'test' })
  write('npm-shrinkwrap.json', {})
  await assert.rejects(startAppBackend(options), /额外/)
  assert.equal(existsSync(join(directory, 'npm-cache')), false)
})

test('D4 real npm ci loads a locked dependency without network or install scripts on first start and restart', async t => {
  const { options, directory, write } = fixture(t, 'exports.default = require("agentos-locked-example")')
  const pkg = { name: 'offline-fixture', version: '1.0.0' }
  const command = `node -e "require('node:fs').writeFileSync('script-ran','yes')"`
  const scripts = { preinstall: command, install: command, postinstall: command, prepare: command }
  const name = 'agentos-locked-example'
  const version = '1.0.0'
  const dependencies = { [name]: version }
  const source = join(directory, 'package')
  mkdirSync(source)
  write('package/package.json', { name, version, scripts })
  write('package/index.js', 'module.exports = () => "loaded"')
  // 只打包此测试创建的本地模块。预填隔离缓存，真实 npm ci 必须通过 --offline 和 SRI。
  const npm = (...args) => {
    const windows = process.platform === 'win32'
    const npmCli = process.env.npm_execpath || join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
    return execFileSync(windows ? process.execPath : 'npm', [
      ...(windows ? [npmCli] : []), ...args, '--offline', '--ignore-scripts', '--no-update-notifier', '--cache=' + join(directory, 'npm-cache'),
    ], { cwd: source, encoding: 'utf8' })
  }
  const [{ filename, integrity }] = JSON.parse(npm('pack', '--json'))
  npm('cache', 'add', join(source, filename))
  write('package.json', { ...pkg, scripts, dependencies })
  write('package-lock.json', {
    ...pkg, lockfileVersion: 3, requires: true,
    packages: {
      '': { ...pkg, hasInstallScript: true, dependencies },
      ['node_modules/' + name]: { version, resolved: 'https://registry.npmjs.org/' + name + '/-/' + filename, integrity, hasInstallScript: true },
    },
  })
  for (let i = 0; i < 2; ++i) {
    const backend = await startAppBackend(options)
    assert.equal(await backend.call('loaded'), 'loaded')
    assert.equal(existsSync(join(directory, 'node_modules', name, 'script-ran')), false)
    backend.dispose()
  }
  assert.equal(existsSync(join(directory, 'script-ran')), false)
  assert.equal(existsSync(join(directory, 'npm-cache')), true)
})

test('IPC isolates instance data, concurrent calls and environment; rejects oversized inputs and results', async t => {
  const { options, dataDirectory, stopped } = fixture(t, `
    exports.default = async (method, arg) => {
      if (method === 'inspect') return { folders: JSON.parse(process.env.AGENTOS_FOLDERS), dir: process.env.AGENTOS_DATA_DIR,
        test: process.env.AGENTOS_TEST_KEY, config: process.env.npm_config_project_token }
      if (method === 'error') throw new Error('TOKEN=private-test-value')
      if (method === 'large') return '字'.repeat(500000)
      if (method === 'boundary') return 'x'.repeat(24 * 1024 * 1024 - 2 + arg)
      if (method === 'wait') { await new Promise(resolve => setTimeout(resolve, arg.wait)); return arg.value }
      if (method === 'write') require('node:fs').writeFileSync(require('node:path').join(process.env.AGENTOS_DATA_DIR, 'state'), arg)
    }`)
  const old = process.env
  process.env = { ...old, AGENTOS_TEST_KEY: 'do-not-leak', npm_config_project_token: 'private' }
  t.after(() => { process.env = old })
  const backend = await startAppBackend(options)
  assert.deepEqual(await backend.call('inspect'), { folders: options.folders, dir: dataDirectory })
  assert.deepEqual(await Promise.all([backend.call('wait', { wait: 50, value: 1 }), backend.call('wait', { wait: 1, value: 2 })]), [1,2])
  await assert.rejects(backend.call('error'), err => /redacted/.test(err.message) && !err.message.includes('private-test-value'))
  assert.equal((await backend.call('large')).length, 500000)
  // Two quotes are part of the serialized JSON byte count.
  assert.equal((await backend.call('boundary', 0)).length, 24 * 1024 * 1024 - 2)
  await assert.rejects(backend.call('boundary', 1), /24 MB/)
  await assert.rejects(backend.call('write', '字'.repeat(500000)), /1 MB/)
  await assert.rejects(backend.call(' '), /方法/)
  assert.equal(await backend.call('write', 'ok'), null)
  assert.equal(readFileSync(join(dataDirectory, 'state'), 'utf8'), 'ok')
  backend.dispose()
  backend.dispose()
  await assert.rejects(backend.call('inspect'), /停止/)
  assert.deepEqual(stopped, [])
})

test('invalid releases fail before ready; a later crash rejects callers and only notifies the host once', async t => {
  const { options, write, stopped } = fixture(t, 'exports.default = 12')
  await assert.rejects(startAppBackend(options), /处理函数/)
  write('index.cjs', 'require("missing-backend-fixture")')
  await assert.rejects(startAppBackend(options), /missing-backend-fixture/)
  assert.deepEqual(stopped, [])
  write('index.cjs', 'exports.default = () => process.exit(7)')
  const backend = await startAppBackend(options)
  await assert.rejects(backend.call('crash'), /退出|断开/)
  await assert.rejects(backend.call('retry'), /停止/)
  assert.equal(stopped.length, 1)
})

test('revocation aborts an unresponsive startup before the backend handle is returned', async t => {
  const { options, directory, controller } = fixture(t, `
    require('node:fs').writeFileSync('pid', String(process.pid))
    while (true) {}
  `)
  const start = startAppBackend(options)
  const pidFile = join(directory, 'pid')
  await eventually(() => existsSync(pidFile))
  const pid = Number(readFileSync(pidFile, 'utf8'))
  assert.ok(pid > 1)
  controller.abort()
  await assert.rejects(start, /授权/)
  await eventually(() => gone(pid))
})

test('revocation releases pending requests and terminates the entire supervised group', async t => {
  const { options, stopped, controller } = fixture(t, `
    exports.default = method => {
      if (method === 'spawn') {
        const child = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 12000)'], { stdio: 'ignore' })
        return [process.pid, child.pid]
      }
      return new Promise(() => {})
    }`)
  const backend = await startAppBackend(options)
  const pids = await backend.call('spawn')
  assert.equal(pids.length, 2)
  assert.ok(pids.every(pid => pid > 1 && !gone(pid)))
  const pending = backend.call('never')
  controller.abort()
  await assert.rejects(pending, /授权/)
  await eventually(() => pids.every(gone))
  assert.equal(stopped.length, 1)
})

test('checks approval again after launch even without an explicit cancellation signal', async t => {
  const { options, stopped } = fixture(t, 'exports.default = () => process.pid')
  let allowed = true
  const backend = await startAppBackend({ ...options, signal: undefined, check() { if (!allowed) throw new Error('denied') } })
  const pid = await backend.call('pid')
  allowed = false
  await eventually(() => gone(pid))
  await assert.rejects(backend.call('after-revoke'), /停止/)
  assert.equal(stopped.length, 1)
})
