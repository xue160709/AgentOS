import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'agentos-services-')))
after(() => rmSync(root, { recursive: true, force: true }))
const outfile = join(root, 'bundle.mjs')
await build({
  stdin: {
    contents: `export * from './electron/project-app/services.ts'
      export * from './electron/project-app/service-command.ts'`,
    resolveDir: process.cwd(),
  },
  outfile, platform: 'node', format: 'esm', bundle: true,
})
const { AppServices, pythonDiagnostic } = await import(pathToFileURL(outfile).href)

function fixture(t, plans) {
  const directory = mkdtempSync(join(root, '资料 '))
  const cache = mkdtempSync(join(root, '缓存 '))
  let active = true
  const check = () => { if (!active) throw Error('已撤权') }
  const app = new AppServices({ directory, cache, plans, check })
  t.after(() => app.dispose())
  const progress = []
  const ctl = new AbortController()
  const run = (serviceId, input, method, text = '') => app.run(
    { kind: 'service', key: 'test', serviceId, input, method, text },
    { signal: ctl.signal, check, update: event => progress.push(event.progress), confirm: async () => true },
  )
  return {
    app, directory, cache, progress, run,
    revoke() { active = false }, cancel() { ctl.abort() },
    file(id, name, contents) {
      const dir = join(directory, 'services', id)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, name), contents)
    },
  }
}
const cli = (script, id = 'local', port) => ({ id, kind: 'cli', entry: 'node', args: ['-e', script], port })
async function listener(handler) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  return { server, port, url: `http://127.0.0.1:${port}`, close: () => new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  }) }
}

test('Unknown service, invalid method, missing binary and unpinned requirements fail before execution', async t => {
  const f = fixture(t, [
    { id: 'python', kind: 'python', entry: 'worker.py', requirements: 'requirements.txt' },
    { id: 'missing', kind: 'cli', entry: 'missing-agentos-fixture-tool-240' },
    { id: 'external', kind: 'http', url: 'http://127.0.0.1:9333/' },
  ])
  f.file('python', 'worker.py', 'raise SystemExit("must not run")')
  f.file('python', 'requirements.txt', 'anything>=1.0')
  await assert.rejects(f.run('other'), /未声明|未授权/)
  await assert.rejects(f.run('python'), /锁定|固定|requirements/)
  f.file('python', 'requirements.txt', '# comment\n\n--invalid-option==1')
  await assert.rejects(f.run('python'), /第 3 行.*锁定/)
  await assert.rejects(f.run('missing'), /找不到|未找到/)
  await assert.rejects(f.run('external', null, '//other'), /路径/)
  await assert.rejects(f.app.read('../private'), /文件|结果/)
  f.revoke()
  await assert.rejects(f.run('missing'), /撤权/)
})

test('Do not connect to or kill the occupant of a declared managed port', async t => {
  let calls = 0
  const busy = await listener((_, res) => { calls++; res.end('unrelated') })
  t.after(busy.close)
  const f = fixture(t, [cli('process.exit(1)', 'local', busy.port)])
  await assert.rejects(f.run('local', { private: 1 }), /占用/)
  f.app.dispose()
  assert.equal(calls, 0)
  assert.equal(await (await fetch(busy.url)).text(), 'unrelated')
})

test('Refuse redirects from loopback; preserve the external service after stopping', async t => {
  const calls = []
  const api = await listener((req, res) => {
    calls.push([req.url, req.method])
    if (req.url === '/jump') { res.writeHead(302, { location: '/forbidden' }); res.end(); return }
    if (req.method === 'GET') { res.end('ready'); return }
    req.pipe(res)
  })
  t.after(api.close)
  const f = fixture(t, [{ id: 'external', kind: 'http', url: api.url, health: '/health' }])
  await assert.rejects(f.run('external', null, '/jump'), /302|重定向/)
  assert.ok(!calls.some(([url]) => url === '/forbidden'))
  assert.deepEqual((await f.run('external', { sum: 23 }, '/calc')).result, { sum: 23 })
  assert.equal(calls.at(-1)[1], 'POST')
  f.app.dispose()
  assert.equal(await (await fetch(api.url)).text(), 'ready')
})

test('Run a real CLI on stdin with an allowlisted environment; do not print sensitive stderr', async t => {
  const f = fixture(t, [
    cli("const data = require('node:fs').readFileSync(0, 'utf8'); console.log(JSON.stringify({data,secret:process.env.APP_TEST_SECRET}))"),
    cli("console.error('PASSWORD=should_never_escape');process.exit(23)", 'broken'),
  ])
  const previous = process.env.APP_TEST_SECRET
  process.env.APP_TEST_SECRET = 'should_not_appear'
  try {
    const result = await f.run('local', undefined, undefined, '中文\ntext')
    assert.deepEqual(result.result, { data: '中文\ntext' })
    assert.ok(f.progress.length)
    await assert.rejects(f.run('broken'), error => !error.message.includes('should_never_escape') && /23/.test(error.message))
  } finally {
    if (previous === undefined) delete process.env.APP_TEST_SECRET
    else process.env.APP_TEST_SECRET = previous
  }
})

test('Python uses a per-service virtual environment and reuses its complete installation', async t => {
  const f = fixture(t, ['aaa', 'bbb'].map(id => ({ id, kind: 'python', entry: 'worker.py', requirements: 'requirements.txt' })))
  for (const id of ['aaa','bbb']) {
    f.file(id, 'worker.py', 'import json, sys\nx=json.load(sys.stdin)\nprint(json.dumps(dict(total=sum(x),prefix=sys.prefix,venv=sys.prefix!=sys.base_prefix)))')
    f.file(id, 'requirements.txt', '# Standard library only\n')
  }
  const [a, b] = await Promise.all([f.run('aaa', [4, 5]), f.run('bbb', [0, 1])])
  assert.equal(a.result.venv, true)
  assert.equal(a.result.total, 9)
  assert.notEqual(a.result.prefix, b.result.prefix)
  assert.equal((await f.run('aaa', [1,2])).result.prefix, a.result.prefix)
})

test('Use all explicitly locked wheels in an isolated Python environment', async t => {
  // A venv includes the exact pip wheel shipped with ensurepip. No package download is required.
  const version = execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-I', '-m', 'ensurepip', '--version'], { encoding: 'utf8' }).trim().split(' ')[1]
  const f = fixture(t, [{ id: 'worker', kind: 'python', entry: 'main.py', requirements: 'requirements.txt' }])
  f.file('worker', 'main.py', 'import pip,json; print(json.dumps(dict(version=pip.__version__)))')
  f.file('worker', 'requirements.txt', 'pip==' + version)
  assert.equal((await f.run('worker')).result.version, version)
  assert.ok(f.progress.some(p => p.includes('安装 Python')))
})

test('Managed server responds only after healthy; stop it on dispose and recover on retry', async t => {
  const reserve = await listener()
  const { port, url } = reserve
  await reserve.close()
  const f = fixture(t, [cli(`
    const http = require('node:http')
    const fs = require('node:fs')
    if(!fs.existsSync('attempt')){ fs.writeFileSync('attempt','1'); process.exit(12) }
    http.createServer((req,res) => {
      if(req.url==='/health') return res.end('ok')
      req.pipe(res)
    }).listen(Number(process.env.AGENTOS_PORT),'127.0.0.1')
  `, 'server', port)])
  await assert.rejects(f.run('server', { count: 2 }, '/request'), /12|退出/)
  assert.deepEqual((await f.run('server', { count: 3 }, '/request')).result, { count: 3 })
  assert.deepEqual((await f.run('server', { count: 4 }, '/request')).result, { count: 4 })
  f.app.dispose()
  await wait(250)
  await assert.rejects(fetch(url))
})

test('Cancelling or revoking a running CLI stops later work', async t => {
  for (const action of ['cancel', 'revoke', 'dispose']) {
    const mark = join(root, 'attempt-' + action)
    const f = fixture(t, [cli(`require('node:fs').writeFileSync(${JSON.stringify(mark)},'started');setTimeout(()=>require('node:fs').writeFileSync(${JSON.stringify(mark + '-late')},'late'),750)`)])
    const task = f.run('local')
    for (let i = 0; i < 50 && !existsSync(mark); i++) await wait(20)
    assert.ok(existsSync(mark))
    if (action === 'dispose') f.app.dispose()
    else f[action]()
    await assert.rejects(task)
    await wait(800)
    assert.ok(!existsSync(mark + '-late'))
  }
})

test('Large results are chunked, scoped to one app, expire, and stop being readable after revocation', async t => {
  const duration = process.env.AGENTOS_LONG_SERVICE_TEST === '1' ? 31_000 : 0
  const f = fixture(t, [cli(`setTimeout(() => process.stdout.write(Buffer.alloc(1024*1024+3, 65)), ${duration})`)])
  const start = Date.now()
  const { fileId, size, expiresAt } = (await f.run('local')).result
  assert.ok(Date.now() - start >= duration)
  assert.equal(size, 1024 * 1024 + 3)
  assert.ok(expiresAt > Date.now())
  assert.deepEqual(await f.app.read(fileId, size - 3, 5), { base64: 'QUFB', size })
  await assert.rejects(f.app.read(fileId, -1, 20))
  await assert.rejects(f.app.read(fileId, 0, 1024 * 1024))
  await assert.rejects(fixture(t, []).app.read(fileId))
  const before = Date.now
  try {
    Date.now = () => expiresAt + 500
    await assert.rejects(f.app.read(fileId), /过期/)
  } finally { Date.now = before }
  f.revoke()
  await assert.rejects(f.app.read(fileId), /撤权/)
})

test('A different process responding between the port check and startup receives no business content', async t => {
  const reserve = await listener()
  const { port } = reserve
  await reserve.close()
  const f = fixture(t, [cli("require('fs').writeFileSync('started','1');setInterval(()=>{},1000)", 'own', port)])
  const task = f.run('own', { private: 1 }, '/private')
  for (let i = 0; i < 100 && !existsSync(join(f.directory, 'started')); i++) await wait(10)
  assert.ok(existsSync(join(f.directory, 'started')))
  const calls = []
  const server = createServer((req, res) => { calls.push(req.url); res.end('ok') })
  t.after(() => { server.close(); server.closeAllConnections() })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  await assert.rejects(task, /持有|归属/)
  assert.ok(!calls.includes('/private'))
})

test('Diagnose missing imports on a real Python subprocess without disclosing stderr or sources', async t => {
  const f = fixture(t, [{ id: 'parse', kind: 'python', entry: 'script.py' }])
  f.file('parse', 'script.py', `
import sys
print("SECRET=never_show", file=sys.stderr)
print("X"*50000, file=sys.stderr)
import missing_agentos_module
`)
  await assert.rejects(f.run('parse'), error => {
    assert.match(error.message, /missing_agentos_module/)
    assert.doesNotMatch(error.message, /never_show|SECRET|script\.py|Traceback|\//)
    assert.ok(error.message.length < 220)
    return true
  })
  f.file('parse', 'script.py', `
import sys
print("ModuleNotFoundError: No module named 'SECRET_ENV_VAR'", file=sys.stderr)
sys.exit(42)
`)
  await assert.rejects(f.run('parse'), error => !error.message.includes('SECRET_ENV_VAR') && /42/.test(error.message))
})

test('A managed Python HTTP service also identifies missing imports without returning file paths', async t => {
  const reserve = await listener()
  const { port } = reserve
  await reserve.close()
  const f = fixture(t, [{ id: 'worker', kind: 'python', entry: 'worker.py', port }])
  f.file('worker', 'worker.py', 'from missing_http_adapter import Dashboard')
  await assert.rejects(f.run('worker'), error => /missing_http_adapter/.test(error.message) && !error.message.includes('worker.py'))
})

test('Pip diagnostics only name declared packages, classify common failures and bound log retention', () => {
  const lock = 'alpha_core==1.0\nbeta==1.2+local.private'
  const issue = (stage, log) => {
    const d = pythonDiagnostic(stage, lock)
    d.capture('stderr', 'https://user:never_show@host/a?api_key=secret\n')
    d.capture(stage === 'check' ? 'stdout' : 'stderr', log.slice(0, 21))
    d.capture(stage === 'check' ? 'stdout' : 'stderr', log.slice(21))
    const result = d.hint()
    assert.ok(result.length < 200)
    assert.doesNotMatch(result, /private|https:|never_show|api_key|SECRET_ENV_VAR|token|\/Users/)
    return result
  }
  assert.match(issue('install', 'ERROR: No matching distribution found for alpha-core==1.0'), /alpha_core.*wheel/)
  assert.match(issue('install', 'ERROR: Could not find a version that satisfies the requirement beta==1.2+local.private (from versions: none)'), /beta.*wheel/)
  assert.match(issue('install', 'ERROR: THESE PACKAGES DO NOT MATCH THE HASHES FROM THE REQUIREMENTS FILE.\n    beta==1.2+local.private from https://user:never_show@host/file'), /哈希|校验/)
  assert.match(issue('check', 'alpha-core 1.0 requires SECRET_ENV_VAR, which is not installed.'), /alpha_core.*依赖/)
  assert.match(issue('check', 'beta 1.2 has requirement alpha>=2, but you have alpha 1.'), /beta.*冲突/)
  assert.match(issue('install', 'WARNING: Retrying (NewConnectionError)\nERROR: No matching distribution found for beta'), /网络|连接/)
  assert.doesNotMatch(issue('install', 'ERROR: No matching distribution found for alpha_core==1.0\n' + 'X'.repeat(50000)), /alpha_core/)
  assert.doesNotMatch(issue('install', 'ERROR: No matching distribution found for SECRET_ENV_VAR==1.0'), /SECRET/)
})
