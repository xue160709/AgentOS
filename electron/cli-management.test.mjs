import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { setImmediate as tick } from 'node:timers/promises'
import test from 'node:test'
import { buildSync } from 'esbuild'

const mod = { exports: {} }
const out = buildSync({
  platform: 'node',
  bundle: true,
  write: false,
  packages: 'external',
  format: 'cjs',
  stdin: {
    resolveDir: process.cwd(),
    contents:
      ['manager', 'usage', 'installation', 'releases']
        .map((s) => "export * from './electron/cli-tools/" + s + "'")
        .join('\n') +
      "\nexport * from './electron/agent-backend-settings'\nexport * from './electron/agent-backends/cli-env'",
  },
})
Function('require', 'exports', 'module', out.outputFiles[0].text)(createRequire(import.meta.url), mod.exports, mod)
const {
  CliToolManager,
  cliUsage,
  ToolError,
  locate,
  localVersion,
  getRelease,
  installRelease,
  createDefaultCliAgentBackendSettings,
  cliInvocation,
} = mod.exports
const ids = ['claude-code', 'codex', 'deepseek-harness', 'antigravity']
const signal = () => AbortSignal.timeout(8000)
function home(t) {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'cli-test-')))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}
function fakeFetch(t, fn) {
  const old = globalThis.fetch
  globalThis.fetch = fn
  t.after(() => {
    globalThis.fetch = old
  })
}
function fixture(t, data = home(t), runtime = {}) {
  const state = {
    config: createDefaultCliAgentBackendSettings(),
    events: [],
    versions: {},
    calls: [],
    opened: [],
    commits: [],
    catalog: 0,
    files: {},
  }
  for (const id of ids)
    state.files[id] = { id, origin: 'managed', path: '/fixture/' + id, identity: id, version: '1.0.0' }
  const store = {
    load: () => structuredClone(state.config),
    save: (s) => {
      state.commits.push(s)
      state.config = s
      return s
    },
  }
  const manager = new CliToolManager({
    data,
    store,
    emit: (s) => state.events.push(s),
    open: async (url) => {
      state.opened.push(url)
    },
    catalogChanged: () => state.catalog++,
    runtime: {
      locate: (id, path) =>
        state.files[id] && (!path || state.files[id].path === path)
          ? { ...state.files[id] }
          : { id, origin: 'missing' },
      localVersion: async (path) => Object.values(state.files).find((row) => row.path === path)?.version,
      getRelease: async (id) => {
        state.calls.push(id)
        return { version: state.versions[id] ?? '1.1.0' }
      },
      installRelease: async ({ installation: { id }, release, commit, signal, progress }) => {
        progress('verifying')
        signal.throwIfAborted()
        const path = '/fixture/' + id
        state.files[id] = { id, origin: 'managed', version: release.version, path, identity: 'new-' + id }
        await commit(path)
      },
      ...runtime,
    },
  })
  t.after(() => manager.dispose())
  return Object.assign(state, {
    manager,
    run: async (action, id) => {
      await manager.command(true, { action, id })
      await manager.settled()
    },
    row: (id) => state.events.at(-1).tools[id],
  })
}

test('AC-CLI-005 only scoped commands can cross IPC, and failed processes never publish stderr or keys', async (t) => {
  const f = fixture(t, home(t), {
    getRelease: async () => {
      throw new Error('secret-credential')
    },
  })
  for (const req of [
    null,
    1,
    [],
    {},
    'install',
    { action: 'install' },
    { action: 'website', id: '__proto__' },
    { action: 'exec', id: 'codex' },
    { action: 'login', id: 'unknown' },
    { action: 'update', id: 'codex', url: 'https://example.com' },
    { action: 'install', id: 'codex', args: ['--force'] },
  ])
    await assert.rejects(f.manager.command(true, req))
  await assert.rejects(f.manager.command(false, { action: 'install', id: 'codex' }))
  assert.equal(f.events.length, 0)
  await f.run('website', 'codex')
  await f.run('releaseNotes', 'claude-code')
  assert.deepEqual(
    f.opened.map((url) => new URL(url).hostname),
    ['developers.openai.com', 'github.com'],
  )
  await f.run('check')
  assert.equal(f.row('codex').problem, 'failed')
  assert.ok(!JSON.stringify(f.events).includes('secret-credential'))
  assert.equal(f.commits.length, 0)
})

test('AC-CLI-003 daily cache expires after 24 hours, refresh is explicit, missing tools do not fetch', async (t) => {
  let now = 1000
  const data = home(t)
  const f = fixture(t, data, { now: () => now })
  f.versions.codex = '1.0.0'
  delete f.files.antigravity
  f.manager.start()
  await f.manager.settled()
  assert.deepEqual(f.calls.sort(), ids.slice(0, 3).sort())
  assert.equal(f.row('codex').updateAvailable, false)
  assert.equal(f.row('claude-code').updateAvailable, true)
  assert.equal(f.row('antigravity').origin, 'missing')
  await f.manager.dispose()
  const second = fixture(t, data, { now: () => now })
  delete second.files.antigravity
  now += 86400000 - 1
  second.manager.start()
  await second.run('inspect')
  assert.equal(second.calls.length, 0)
  await second.run('check', 'codex')
  assert.equal(second.row('codex').latest, '1.1.0')
  now++
  await second.run('inspect')
  assert.deepEqual(second.calls.sort(), ids.slice(0, 3).sort())
  assert.equal(second.commits.length, 0)
  assert.ok(!readFileSync(join(data, 'cli-release-checks.json'), 'utf8').includes('/fixture/'))
})

test('AC-CLI-002 all four install and enable only on verified success, without clobbering other rows', async (t) => {
  const f = fixture(t)
  f.files = {}
  for (const id of ids) f.config.backends[id].enabled = false
  await f.run('inspect')
  for (const id of ids) {
    assert.equal(f.row(id).origin, 'missing')
    await f.run('install', id)
    assert.equal(f.row(id).notice, 'installed')
    assert.equal(f.row(id).version, '1.1.0')
    assert.equal(f.config.backends[id].enabled, true)
    assert.equal(f.config.backends[id].executablePath, '/fixture/' + id)
    await f.run('install', id)
    assert.equal(f.row(id).problem, 'changed')
  }
  assert.equal(f.commits.length, 4)
  assert.ok(ids.every((id) => f.config.backends[id].enabled))
  assert.ok(f.events.every((s, i) => s.sequence === i + 1))
})

test('AC-CLI-004 update waits for every user, keeps old task running and deduplicates commands', async (t) => {
  const f = fixture(t)
  const id = 'codex'
  await f.run('inspect', id)
  const a = Promise.withResolvers(),
    b = Promise.withResolvers()
  const one = cliUsage.use(id, () => a.promise)
  const two = cliUsage.use(id, () => b.promise)
  t.after(() => {
    a.resolve()
    b.resolve()
  })
  for (let i = 0; i < 3; i++) await f.manager.command(true, { action: 'update', id })
  assert.equal(f.row(id).phase, 'waiting')
  await assert.rejects(cliUsage.use(id, async () => {}))
  await cliUsage.use('antigravity', async () => {})
  a.resolve()
  await one
  assert.equal(f.row(id).phase, 'waiting')
  assert.equal(f.files[id].version, '1.0.0')
  f.config.backends.antigravity.enabled = true
  b.resolve()
  await two
  await f.manager.settled()
  assert.equal(f.files[id].version, '1.1.0')
  assert.equal(f.row(id).notice, 'updated')
  assert.equal(f.config.backends.antigravity.enabled, true)
  assert.equal(f.config.backends.codex.enabled, false)
  assert.deepEqual(f.calls, [id, id])
  assert.equal(cliUsage.locked(id), false)
})

test('AC-CLI-004 cancelled wait releases lock and does not swallow progress of another tool', async (t) => {
  const f = fixture(t)
  await f.run('inspect')
  const gate = Promise.withResolvers()
  const active = cliUsage.use('claude-code', () => gate.promise)
  t.after(() => gate.resolve())
  await f.manager.command(true, { id: 'claude-code', action: 'update' })
  await f.manager.command(true, { id: 'codex', action: 'update' })
  await f.run('cancel', 'claude-code')
  assert.equal(f.row('claude-code').notice, 'cancelled')
  assert.equal(f.row('codex').notice, 'updated')
  assert.equal(cliUsage.locked('claude-code'), false)
  gate.resolve()
  await active
  assert.equal(f.files['claude-code'].version, '1.0.0')
})

test('AC-CLI-001/004 replacement of the same executable path after inspection invalidates update consent', async (t) => {
  const f = fixture(t)
  await f.run('inspect', 'codex')
  f.files.codex.identity = 'other-inode-at-same-path'
  await f.run('update', 'codex')
  assert.equal(f.row('codex').problem, 'changed')
  assert.equal(f.files.codex.version, '1.0.0')
  assert.equal(f.commits.length, 0)
  f.files.codex.origin = 'manual'
  await f.run('inspect', 'codex')
  await f.run('update', 'codex')
  assert.equal(f.row('codex').problem, 'unsupported')
  assert.equal(f.files.codex.version, '1.0.0')
})

test('AC-CLI-001 path change while inspecting cannot restore stale availability', async (t) => {
  const gate = Promise.withResolvers()
  const f = fixture(t, home(t), { localVersion: () => gate.promise })
  await f.manager.command(true, { action: 'inspect', id: 'codex' })
  await tick()
  f.config.backends.codex.executablePath = '/gone'
  await f.manager.command(true, { action: 'inspect', id: 'codex' })
  gate.resolve('1.0.0')
  await f.manager.settled()
  assert.equal(f.row('codex').origin, 'missing')
  assert.equal(f.row('codex').path, undefined)
  assert.equal(f.calls.length, 0)
})

test('AC-CLI-005 verify platform, version, vendor, redirect, and digest before install', async (t) => {
  let answer
  fakeFetch(t, async (url) => {
    assert.equal(url.protocol, 'https:')
    return typeof answer === 'function' ? answer(url) : Response.json(answer)
  })
  const get = (id, origin = 'managed') => getRelease(id, origin, signal(), 'darwin', 'arm64')
  for (const item of [
    { version: '1.0.0', url: 'https://example.com/x.tar.gz' },
    { version: '1.0.0; bad', url: 'https://example.com/' },
  ]) {
    answer = item
    await assert.rejects(get('antigravity'), ToolError)
  }
  answer = { name: 'other', version: '1.0.0' }
  await assert.rejects(get('deepseek-harness'), ToolError)
  answer = () => new Response('1.0.0; bad')
  await assert.rejects(get('claude-code'), ToolError)
  answer = () => Response.redirect('https://untrusted.example.com', 302)
  await assert.rejects(get('codex'), ToolError)
  answer = { tag_name: 'rust-v1.0.0', assets: [{ name: 'codex-aarch64-apple-darwin.tar.gz', digest: 'invalid' }] }
  await assert.rejects(get('codex'), ToolError)
  await assert.rejects(getRelease('codex', 'managed', signal(), 'aix', 'ppc'), ToolError)
  answer = { version: '1.3.0' }
  assert.equal((await get('codex', 'brew')).version, '1.3.0')
})

function script(version) {
  return '#!/bin/sh\n[ "$1" = "--version" ] || exit 18\nprintf "fixture ' + version + '\\n"\n'
}
function registry(t) {
  const row = { version: '1.0.0' }
  fakeFetch(t, async (url, { redirect }) => {
    assert.equal(redirect, 'manual')
    assert.equal(url.host, 'downloads.claude.ai')
    return new Response(row.data ?? script(row.version))
  })
  row.release = () => ({
    version: row.version,
    artifact: {
      url: 'https://downloads.claude.ai/fixture',
      algorithm: 'sha256',
      digest: createHash('sha256').update(script(row.version)).digest('hex'),
    },
  })
  return row
}
function writeExecutable(path, version) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, script(version), { mode: 0o700 })
}

test(
  'AC-CLI-002/004 verified download, bad digest, changed release, failed settings and retry retain the old installation',
  { skip: process.platform === 'win32' },
  async (t) => {
    const base = home(t),
      vendor = registry(t),
      id = 'claude-code'
    const bin = join(base, '.local', 'bin', 'claude')
    const current = () => locate(id, bin, base)
    const phases = []
    const install = (commit = async () => {}, changes = {}) =>
      installRelease({
        installation: current(),
        home: base,
        release: vendor.release(),
        current,
        signal: signal(),
        progress: (p) => phases.push(p),
        commit,
        ...changes,
      })
    await assert.rejects(
      install(async () => {
        throw new Error('save failed')
      }),
      /save failed/,
    )
    assert.equal(existsSync(bin), false)
    await install(async (path) => assert.equal(path, bin))
    assert.ok(phases.includes('downloading') && phases.includes('installing') && phases.includes('verifying'))
    assert.equal(current().origin, 'managed')
    const old = current().identity
    vendor.version = '2.0.0'
    vendor.data = 'corrupt'
    await assert.rejects(install(), /integrity/)
    assert.equal(current().identity, old)
    delete vendor.data
    await assert.rejects(install(undefined, { release: { ...vendor.release(), version: '3.0.0' } }), /version/)
    await assert.rejects(install(undefined, { current: () => ({ ...current(), identity: 'changed' }) }), /changed/)
    await assert.rejects(
      install(async () => {
        throw new Error('disk full')
      }),
      /disk full/,
    )
    assert.equal(current().identity, old)
    assert.equal(await localVersion(bin, signal(), base), '1.0.0')
    const controller = new AbortController()
    await assert.rejects(
      install(undefined, {
        signal: controller.signal,
        progress: (phase) => {
          if (phase === 'verifying') controller.abort()
        },
      }),
    )
    assert.equal(current().identity, old)
    await install()
    assert.equal(await localVersion(bin, signal(), base), '2.0.0')
    rmSync(realpathSync(bin))
    assert.equal(current().origin, 'missing')
    await install()
    assert.equal(await localVersion(bin, signal(), base), '2.0.0')
    rmSync(bin)
    await install()
    assert.equal(await localVersion(bin, signal(), base), '2.0.0')
    assert.equal(
      readdirSync(join(base, '.local', 'share', 'agentos', 'cli', id)).filter((p) => p.startsWith('.stage-'))
        .length,
      0,
    )
  },
)

test(
  'AC-CLI-004 native updates preserve the vendor entry, including rollback for both file and symlink',
  { skip: process.platform === 'win32' },
  async (t) => {
    const base = home(t),
      vendor = registry(t)
    for (const id of ['claude-code', 'antigravity']) {
      const bin = join(base, '.local', 'bin', id === 'claude-code' ? 'claude' : 'agy')
      const old = id === 'claude-code' ? join(base, '.local/share/claude/versions/1.0.0') : bin
      writeExecutable(old, '1.0.0')
      mkdirSync(dirname(bin), { recursive: true })
      if (bin !== old) symlinkSync(old, bin)
      const current = () => locate(id, bin, base)
      assert.equal(current().origin, 'native')
      vendor.version = '2.0.0'
      const install = (commit) =>
        installRelease({
          installation: current(),
          home: base,
          release: vendor.release(),
          signal: signal(),
          current,
          commit,
          progress() {},
        })
      await assert.rejects(
        install(async () => {
          throw new Error('failed')
        }),
        /failed/,
      )
      assert.equal(realpathSync(bin), old)
      assert.equal(await localVersion(bin, signal(), base), '1.0.0')
      await install(async () => {})
      assert.equal(current().origin, 'native')
      if (id === 'claude-code') assert.equal(realpathSync(bin), join(dirname(old), '2.0.0'))
      assert.equal(await localVersion(bin, signal(), base), '2.0.0')
    }
  },
)

test(
  'AC-CLI-001/003 multiple copies, custom path priority, npm package identity and private Node selection',
  { skip: process.platform === 'win32' },
  async (t) => {
    const base = home(t),
      first = join(base, 'bin/codex'),
      other = join(base, 'custom/bin/codex')
    writeExecutable(first, '1.0.0')
    writeExecutable(other, '2.0.0')
    const env = { PATH: dirname(first) + ':' + dirname(other) }
    assert.equal(locate('codex', '', base, env).path, first)
    assert.equal(locate('codex', other, base, env).path, other)
    assert.equal(locate('codex', join(base, 'gone'), base, env).origin, 'missing')
    const pkg = join(base, 'lib/node_modules/@deepseek-ai/dsh')
    const bin = join(base, 'bin/dsh')
    const real = join(pkg, 'lib/bin.js')
    writeExecutable(real, '0.2.2-rc.5')
    symlinkSync(real, bin)
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'unverified', bin: { dsh: 'lib/bin.js' } }))
    assert.equal(locate('deepseek-harness', bin, base).origin, 'manual')
    writeFileSync(
      join(pkg, 'package.json'),
      JSON.stringify({ name: '@deepseek-ai/dsh', bin: { dsh: 'lib/bin.js' } }),
    )
    assert.equal(locate('deepseek-harness', bin, base).origin, 'npm')
    const node = join(base, 'runtime/bin/node')
    writeExecutable(node, '24.23.0')
    assert.deepEqual(cliInvocation(bin, ['--version']), { command: node, args: [real, '--version'] })
  },
)
