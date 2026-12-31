import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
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
      ['manager', 'usage', 'installation', 'releases', 'git']
        .map((s) => "export * from './electron/cli-tools/" + s + "'")
        .join('\n') +
      "\nexport * from './electron/agent-backend-settings'\nexport * from './electron/agent-backends/cli-env'",
  },
})
Function(
  'require',
  'exports',
  'module',
  out.outputFiles[0].text,
)(createRequire(import.meta.url), mod.exports, mod)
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
      inspectGit: async () => ({ phase: 'idle' }),
      readAccount: async () => 'unknown',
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
  f.config.backends.codex.enabled = false
  f.config.backends.antigravity.enabled = false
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
  answer = {
    tag_name: 'rust-v1.0.0',
    assets: [{ name: 'codex-aarch64-apple-darwin.tar.gz', digest: 'invalid' }],
  }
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
    await assert.rejects(
      install(undefined, { release: { ...vendor.release(), version: '3.0.0' } }),
      /version/,
    )
    await assert.rejects(
      install(undefined, { current: () => ({ ...current(), identity: 'changed' }) }),
      /changed/,
    )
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
      if (id === 'antigravity') {
        assert.equal(current().origin, 'manual')
        await assert.rejects(
          installRelease({
            installation: current(),
            home: base,
            release: vendor.release(),
            signal: signal(),
            current,
            commit: async () => {},
            progress() {},
          }),
          /unsupported/,
        )
        assert.equal(readFileSync(bin, 'utf8'), script('1.0.0'))
        const compile = (version, dest) =>
          execFileSync('cc', ['-x', 'c', '-o', dest, '-'], {
            input:
              '#include <stdio.h>\n#include <string.h>\nint main(int argc,char**argv){puts(argc>1 && !strcmp(argv[1],"--help")?"Usage of agy: --model update Update CLI":"' +
              version +
              '");}\n',
          })
        compile('1.0.0', bin)
        compile('2.0.0', join(base, 'new-agy'))
        vendor.data = readFileSync(join(base, 'new-agy'))
        const release = vendor.release
        vendor.release = () => {
          const item = release()
          item.artifact.digest = createHash('sha256').update(vendor.data).digest('hex')
          return item
        }
      }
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
    writeFileSync(
      join(pkg, 'package.json'),
      JSON.stringify({ name: 'unverified', bin: { dsh: 'lib/bin.js' } }),
    )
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

test(
  'AC-CD-001/002 four tools: real paths, broken copies, required Claude flag and explicit selection',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { discoverCopies, resolveCliExecutablePath, recommendExecutable } = mod.exports
    for (const [i, binary] of ['claude', 'codex', 'dsh', 'agy'].entries()) {
      const base = home(t)
      const first = join(base, 'first', binary),
        good = join(base, '.nvm/versions/node/v24.0.0/bin', binary)
      const shim = join(base, 'Library/pnpm', binary),
        broken = join(base, '.bun/bin', binary)
      writeExecutable(first, i === 0 ? '99.0.0' : '2.9.0')
      writeExecutable(good, '2.10.0')
      if (!i)
        writeFileSync(
          good,
          '#!/bin/sh\nif [ "$1" = "--help" ]; then echo --forward-subagent-text; else echo 2.10.0; fi\n',
        )
      mkdirSync(dirname(shim), { recursive: true })
      symlinkSync(good, shim)
      writeExecutable(broken, 'corrupt')
      const env = { PATH: dirname(first) }
      const copies = await discoverCopies(ids[i], first, signal(), base, env)
      assert.equal(copies.filter((c) => c.version === '2.10.0').length, 1)
      assert.equal(copies.find((c) => c.recommended)?.path, shim)
      assert.equal(copies.find((c) => c.path === shim)?.origin, 'pnpm')
      assert.equal(copies.find((c) => c.origin === 'bun')?.version, undefined)
      if (!i) assert.equal(copies.find((c) => c.path === first).incompatible, true)
      assert.equal(resolveCliExecutablePath(binary, '', { homeDir: base, env }).path, shim)
      assert.equal(locate(ids[i], first, base, env).path, first)
      assert.equal(locate(ids[i], first + 'gone', base, env).origin, 'missing')
      recommendExecutable(binary)
    }
  },
)

test(
  'AC-CD-003 original Bun installation is verified and updated in place; arbitrary shim cannot authorize writes',
  { skip: process.platform === 'win32' },
  async (t) => {
    const base = home(t),
      bin = join(base, '.bun/bin/codex'),
      manager = join(base, '.bun/bin/bun')
    const root = join(base, '.bun/install/global/node_modules/@openai/codex'),
      real = join(root, 'bin/codex.js')
    writeExecutable(real, '1.0.0')
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: '@openai/codex', bin: { codex: 'bin/codex.js' } }),
    )
    mkdirSync(dirname(bin), { recursive: true })
    symlinkSync(real, bin)
    writeFileSync(
      manager,
      '#!/bin/sh\n[ "$*" = "add -g @openai/codex@2.0.0 --ignore-scripts" ] || exit 2\nprintf "#!/bin/sh\\necho 2.0.0\\n" > "$BUN_INSTALL/install/global/node_modules/@openai/codex/bin/codex.js"\n',
      { mode: 0o700 },
    )
    const current = () => locate('codex', bin, base, { PATH: dirname(manager) })
    assert.equal(current().manager, manager)
    await installRelease({
      installation: current(),
      release: { version: '2.0.0', npm: '@openai/codex' },
      home: base,
      signal: signal(),
      current,
      progress() {},
      commit: async (path) => assert.equal(path, bin),
    })
    assert.equal(await localVersion(bin, signal(), base), '2.0.0')
    writeFileSync(join(root, 'package.json'), '{}')
    assert.equal(current().manager, undefined)
  },
)

test('AC-CD-004/005 pinned mirror requires consent after network failure and cannot replace another installation', async (t) => {
  const { mirrorRelease, mirrorNode, pinnedDshLock } = mod.exports
  for (const id of ids.slice(0, 3)) {
    const f = fixture(t, home(t), {
      getRelease: async () => {
        throw new ToolError('network')
      },
    })
    delete f.files[id]
    await f.run('mirrorInstall', id)
    assert.equal(f.commits.length, 0)
    await f.run('install', id)
    assert.equal(f.row(id).problem, 'network')
    assert.equal(f.row(id).mirrorVersion, mirrorRelease(id, 'missing').version)
    await f.run('mirrorInstall', id)
    assert.equal(f.commits.length, 1)
    assert.equal(f.row(id).mirrorVersion, undefined)
    assert.equal(f.row(id).latest, undefined)
    assert.equal(mirrorRelease(id, 'brew'), undefined)
    assert.equal(mirrorRelease(id, 'npm'), undefined)
  }
  const f = fixture(t, home(t), {
    getRelease: async () => {
      throw new ToolError('network')
    },
  })
  f.files.codex.version = '0.0.1'
  await f.run('check', 'codex')
  assert.ok(f.row('codex').mirrorVersion)
  f.files.codex.identity = 'changed'
  await f.run('mirrorUpdate', 'codex')
  assert.equal(f.row('codex').problem, 'changed')
  assert.equal(mirrorRelease('antigravity', 'missing'), undefined)
  const dsh = mirrorRelease('deepseek-harness', 'missing')
  assert.equal(mirrorNode(dsh.engine).archive.digest.length, 64)
  assert.ok(
    Object.entries(pinnedDshLock().packages).every(([path, p]) => !path || p.integrity.startsWith('sha512-')),
  )
})

test('AC-CD-005 no mirror on integrity failures, no insecure redirects or injected sources', async (t) => {
  const f = fixture(t, home(t), {
    getRelease: async () => {
      throw new ToolError('integrity')
    },
  })
  await f.run('check', 'codex')
  assert.equal(f.row('codex').mirrorVersion, undefined)
  await assert.rejects(
    f.manager.command(true, { id: 'codex', action: 'mirrorInstall', url: 'https://other.test' }),
  )
  fakeFetch(t, async () => Response.redirect('https://wrong.test/pkg', 302))
  await assert.rejects(
    mod.exports.download(
      mod.exports.mirrorRelease('codex', 'missing').artifact,
      join(home(t), 'file'),
      signal(),
      () => {},
    ),
    /integrity/,
  )
})

test('AC-CD-001 prefer a working stable CLI over a preview bundled with another application', () => {
  const stable = { path: '/usr/local/bin/codex', origin: 'npm', version: '0.177.3' }
  const preview = { path: '/Example.app/Contents/MacOS/codex', origin: 'app', version: '0.180.0-alpha.5.1' }
  assert.equal(mod.exports.recommendedCopy([preview, stable]), stable)
  assert.equal(mod.exports.recommendedCopy([preview]), preview)
})

test('AC-AUTH-001/002 account responses stay distinct from failed or unsupported status commands', () => {
  const { parseAccount: parse } = mod.exports
  assert.equal(parse('codex', 0, '', 'Warning: PATH\nLogged in using ChatGPT'), 'chatgpt')
  assert.equal(parse('codex', 0, '', 'Logged in using an API key - sk-test-hidden'), 'apiKey')
  assert.equal(parse('codex', 1, '', 'Not logged in'), 'signedOut')
  assert.equal(parse('codex', 2, '', 'Not logged in'), 'unknown')
  assert.equal(parse('claude-code', 0, '{"loggedIn":true,"authMethod":"api_key"}', ''), 'apiKey')
  assert.equal(parse('claude-code', 0, '{"loggedIn":true,"authMethod":"oauth_token"}', ''), 'token')
  assert.equal(parse('claude-code', 1, '{"loggedIn":false,"authMethod":"none"}', ''), 'signedOut')
  assert.equal(parse('claude-code', 1, 'invalid', ''), 'unknown')
  assert.equal(parse('antigravity', 0, 'Signed in as demo@example.invalid (Google OAuth).', ''), 'signedIn')
  assert.equal(parse('antigravity', 1, '', "Error: not signed in; run 'agy login' to sign in"), 'signedOut')
  assert.equal(
    parse('antigravity', 1, '', 'Error: could not verify saved credentials: network error'),
    'unknown',
  )
  assert.equal(parse('antigravity', 1, '', 'Error: session expired'), 'expired')
})

test('AC-AUTH-002/004 login exit is insufficient, independent of version server or handshake status', async (t) => {
  let account = 'signedOut',
    connected = true,
    logins = 0
  const f = fixture(t, home(t), {
    readAccount: async () => account,
    login: async () => {
      logins++
    },
    getRelease: async () => {
      throw new ToolError('network')
    },
    testCliBackendAvailability: async () => ({ handshake: connected ? 'passed' : 'failed' }),
  })
  f.config.backends.codex.enabled = true
  await f.run('inspect', 'codex')
  await f.run('account', 'codex')
  assert.equal(f.row('codex').problem, 'network')
  assert.equal(f.row('codex').account, 'signedOut')
  assert.equal(f.row('codex').connected, true)
  await f.run('login', 'codex')
  assert.equal(logins, 1)
  assert.equal(f.row('codex').problem, 'login')
  assert.notEqual(f.row('codex').notice, 'signedIn')
  account = 'chatgpt'
  connected = false
  await f.run('login', 'codex')
  assert.equal(logins, 1)
  assert.equal(f.row('codex').connected, false)
  assert.equal(f.row('codex').account, 'chatgpt')
})

test('AC-AUTH-003 stale account result cannot overwrite a new executable', async (t) => {
  let finish
  const pending = new Promise((resolve) => {
    finish = resolve
  })
  const f = fixture(t, home(t), {
    readAccount: async (file) => (file.path === '/replacement' ? 'apiKey' : pending),
    testCliBackendAvailability: async () => ({ handshake: 'passed', reason: 'secret-credential' }),
  })
  f.config.backends.codex.enabled = true
  await f.run('inspect', 'codex')
  const first = f.manager.command(true, { id: 'codex', action: 'account' })
  await tick()
  f.config.backends.codex.executablePath = '/replacement'
  Object.assign(f.files.codex, { path: '/replacement', identity: 'new' })
  await f.run('inspect', 'codex')
  await f.run('account', 'codex')
  finish('signedOut')
  await first
  assert.equal(f.row('codex').account, 'apiKey')
  assert.ok(!JSON.stringify(f.events).includes('secret-credential'))
})

test('UX-06 initial login inspection never starts a chat or exposes stale status across paths', async (t) => {
  let account = 'signedOut'
  let probes = 0
  const f = fixture(t, home(t), {
    readAccount: async () => account,
    testCliBackendAvailability: async () => { probes++; return { handshake: 'passed' } },
  })
  f.config.backends.codex.enabled = true
  f.manager.start()
  await f.manager.settled()
  assert.equal(probes, 0)
  assert.equal(f.manager.nativeModelIssue('codex', '/fixture/codex'), 'login')
  assert.equal(f.manager.nativeModelIssue('codex', '/replacement'), undefined)
  const prior = f.catalog
  account = 'chatgpt'
  await f.run('account', 'codex')
  assert.equal(f.manager.nativeModelIssue('codex', '/fixture/codex'), undefined)
  assert.ok(f.catalog > prior)
  assert.equal(probes, 1)
  assert.equal(f.commits.length, 0)
})

test('AC-PERSONAL-006/009 discovery replaces a stale path and checks the new login without a request', async t => {
  const gate = Promise.withResolvers()
  let probes = 0
  const observed = []
  const f = fixture(t, home(t), {
    discoverCopies: async id => {
      if (id === 'codex') Object.assign(f.files.codex, { path: '/preferred', identity: 'selected' })
      return []
    },
    readAccount: async file => {
      if (file.id !== 'codex') return 'unknown'
      observed.push(file.path)
      return file.path === '/preferred' ? 'chatgpt' : gate.promise
    },
    testCliBackendAvailability: async () => { probes++; return { handshake: 'passed' } },
  })
  f.manager.start()
  await f.manager.settled()
  gate.resolve('signedOut')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(observed, ['/fixture/codex', '/preferred'])
  assert.equal(f.manager.nativeModelIssue('codex', '/preferred'), undefined)
  assert.equal(f.manager.nativeAccount('codex', '/preferred'), 'signedIn')
  assert.equal(f.manager.nativeAccount('codex', '/fixture/codex'), undefined)
  assert.equal(f.manager.nativeAccount('antigravity', '/fixture/antigravity'), 'unknown')
  f.config.backends.codex.enabled = false
  f.manager.refreshAccount('codex')
  assert.equal(f.manager.nativeAccount('codex', '/preferred'), undefined)
  assert.equal(probes, 0)
  assert.equal(f.commits.length, 0)
})

test('AC-PERSONAL-008 no Node or npm: approved DSH install stages a private runtime and rolls back a failed save',
  { skip: process.platform === 'win32' }, async t => {
    const base = home(t), id = 'deepseek-harness', dest = join(base, '.local/bin/dsh')
    // Hide host Node and npm from this isolated copy of the installer. Never
    // write outside the temporary home or invoke an actual package registry.
    const req = createRequire(import.meta.url)
    const fs = req('node:fs')
    const isolated = { exports: {} }
    const local = {
      ...fs,
      statSync(file, ...args) {
        if (typeof file === 'string' && /\/(?:node|npm|dsh)$/.test(file) && !file.startsWith(base + '/')) {
          throw Object.assign(Error('not installed'), { code: 'ENOENT' })
        }
        return fs.statSync(file, ...args)
      },
    }
    Function('require', 'exports', 'module', out.outputFiles[0].text)(
      key => key === 'node:fs' ? local : req(key), isolated.exports, isolated)
    const tools = isolated.exports
    for (const binary of ['node', 'npm']) assert.equal(tools.resolveCliExecutablePath(binary, '', { homeDir: base }).found, false)
    const runtime = 'node-v24.23.0-' + process.platform + '-' + process.arch
    const node = join(base, runtime, 'bin/node')
    const npm = join(base, runtime, 'lib/node_modules/npm/bin/npm-cli.js')
    mkdirSync(dirname(node), { recursive: true })
    mkdirSync(dirname(npm), { recursive: true })
    writeFileSync(npm, 'fixture')
    writeFileSync(node, [
      '#!/bin/sh', 'set -eu',
      'case "$1" in',
      '  */npm-cli.js)',
      '    [ "$2" = install ] && [ "$4" = --prefix ] && [ "$5" = "$PWD" ] || exit 2',
      '    case "$*" in *"@deepseek-ai/dsh@1.0.0 --ignore-scripts"*) ;; *) exit 3 ;; esac',
      '    mkdir -p bin lib/node_modules/@deepseek-ai/dsh/lib',
      '    touch lib/node_modules/@deepseek-ai/dsh/lib/bin.js',
      '    chmod 700 lib/node_modules/@deepseek-ai/dsh/lib/bin.js',
      '    ln -s ../lib/node_modules/@deepseek-ai/dsh/lib/bin.js bin/dsh ;;',
      '  */lib/bin.js) [ "$2" = --version ] && echo 1.0.0 ;;',
      '  *) exit 4 ;;', 'esac', '',
    ].join('\n'), { mode: 0o700 })
    const archive = execFileSync('/usr/bin/tar', ['-czf', '-', '-C', base, runtime])
    const digest = createHash('sha256').update(archive).digest('hex')
    const urls = []
    fakeFetch(t, async url => {
      urls.push(url.href)
      assert.equal(url.host, 'nodejs.org')
      if (url.pathname.endsWith('index.json')) return Response.json([{ version: 'v24.23.0', lts: true }])
      if (url.pathname.endsWith('SHASUMS256.txt')) return new Response(digest + '  ' + runtime + '.tar.gz')
      assert.ok(url.pathname.endsWith(runtime + '.tar.gz'))
      return new Response(archive)
    })
    const current = () => tools.locate(id, dest, base)
    const install = commit => tools.installRelease({ home: base, installation: current(), current,
      release: { version: '1.0.0', npm: '@deepseek-ai/dsh', engine: '>=22' },
      signal: AbortSignal.timeout(30000), progress() {}, commit })
    assert.equal(urls.length, 0)
    await assert.rejects(install(async () => { throw Error('save-failed') }), /save-failed/)
    assert.equal(existsSync(dest), false)
    await install(async path => assert.equal(path, dest))
    const launch = tools.cliInvocation(dest, ['--version'])
    assert.equal(launch.command, join(base, '.local/share/agentos/cli', id, 'current/runtime/bin/node'))
    assert.equal(await tools.localVersion(dest, signal(), base), '1.0.0')
    assert.deepEqual(readdirSync(join(base, '.local/bin')), ['dsh'])
    assert.equal(urls.length, 6)
  })

test('AC-PERSONAL-006 broken binaries and incompatible copies cannot become defaults, offline releases do not block chat', async t => {
  let broken = true, incompatible = false
  const f = fixture(t, home(t), {
    readAccount: async () => 'chatgpt',
    localVersion: async () => { if (broken) throw new Error('missing runtime'); return '1.0.0' },
    discoverCopies: async id => [{ path: '/fixture/' + id, origin: 'managed', incompatible }],
    getRelease: async () => { throw new Error('offline') },
  })
  const issue = () => f.manager.nativeModelIssue('codex', '/fixture/codex')
  await f.run('inspect', 'codex')
  assert.equal(issue(), 'executable')
  broken = false
  incompatible = true
  await f.run('inspect', 'codex')
  assert.equal(issue(), 'executable')
  incompatible = false
  await f.run('inspect', 'codex')
  assert.equal(issue(), undefined)
  assert.equal(f.row('codex').problem, 'failed')
  assert.equal(f.commits.length, 0)
})

test('AC-PERSONAL-009 a CLI installed externally is inspected before use and removal clears its account', async t => {
  const observed = []
  const f = fixture(t, home(t), {
    readAccount: async file => { observed.push(file.path); return 'signedOut' },
  })
  const copy = f.files.codex
  delete f.files.codex
  await f.run('inspect', 'codex')
  f.files.codex = copy
  await f.run('inspect', 'codex')
  assert.equal(f.manager.nativeModelIssue('codex', copy.path), 'login')
  delete f.files.codex
  await f.run('inspect', 'codex')
  assert.equal(f.manager.nativeModelIssue('codex', copy.path), undefined)
  assert.deepEqual(observed, [copy.path])
  assert.equal(f.commits.length, 0)
})

test('AC-PERSONAL-009 completing an approved install refreshes login even with no settings reader', async t => {
  const f = fixture(t, home(t), { readAccount: async () => 'signedOut' })
  delete f.files.codex
  f.config.backends.codex.enabled = false
  await f.run('inspect', 'codex')
  await f.run('install', 'codex')
  assert.equal(f.row('codex').notice, 'installed')
  assert.equal(f.manager.nativeModelIssue('codex', '/fixture/codex'), 'login')
})

test('AC-AUTH-005 visible cached and live Codex models reach the public menu without writing the catalogue', (t) => {
  const base = home(t),
    prev = process.env.CODEX_HOME
  process.env.CODEX_HOME = base
  t.after(() => {
    if (prev === undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME = prev
  })
  const path = join(base, 'codex')
  writeExecutable(path, '1.0.0')
  const settings = createDefaultCliAgentBackendSettings()
  Object.assign(settings.backends.codex, {
    enabled: true,
    executablePath: path,
    defaultModel: 'pinned',
    models: ['pinned'],
  })
  writeFileSync(
    join(base, 'models_cache.json'),
    JSON.stringify({
      models: [
        { slug: 'new-model', visibility: 'list', supported_reasoning_levels: [{ effort: 'high' }] },
        { slug: 'hidden', visibility: 'hide' },
        { slug: 'sk-test-secret', visibility: 'list' },
      ],
    }),
  )
  const { withCliInstallationStatus, updateDiscoveredModels, normalizeCliAgentBackendSettings } = mod.exports
  const local = withCliInstallationStatus(settings)
  assert.deepEqual(local.backends.codex.discoveredModels, ['new-model'])
  assert.deepEqual(local.backends.codex.reasoningEfforts['new-model'], ['high'])
  updateDiscoveredModels('codex', path, ['one', 'two', 'two'])
  const live = withCliInstallationStatus(settings)
  assert.deepEqual(live.backends.codex.discoveredModels, ['one', 'two'])
  assert.deepEqual(normalizeCliAgentBackendSettings(live).backends.codex.models, ['pinned'])
  assert.equal(normalizeCliAgentBackendSettings(live).backends.codex.discoveredModels, undefined)
  updateDiscoveredModels('codex', path)
})

test('shared Git checks locally, deduplicates installs and never registers a model backend', async t => {
  const data = home(t)
  const dir = join(data, 'shared-git', 'bin')
  let installs = 0
  t.after(() => mod.exports.setSharedGitDirectory())
  const f = fixture(t, data, {
    inspectGit: (root, signal) => mod.exports.inspectGit(root, signal, ''),
    installGit: async () => {
      installs++
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'git'), '#!/bin/sh\necho "git version 2.52.0"\n', { mode: 0o755 })
      return { phase: 'idle', path: join(dir, 'git'), version: '2.52.0', managed: true }
    },
  })
  await assert.rejects(f.manager.command(false, { action: 'installGit' }))
  await assert.rejects(f.manager.command(true, { action: 'installGit', id: 'codex' }))
  await assert.rejects(f.manager.command(true, { action: 'installGit', url: 'other' }))
  await f.run('inspectGit')
  assert.equal(f.events.at(-1).git.path, undefined)
  await Promise.all([f.run('installGit'), f.run('installGit')])
  assert.equal(installs, 1)
  assert.equal(f.events.at(-1).tools.git, undefined)
  assert.equal(f.commits.length, 0)
  if (process.platform === 'win32') return
  await f.run('installGit')
  assert.equal(installs, 1)
  assert.equal(f.events.at(-1).git.version, '2.52.0')
  const original = process.env.PATH
  for (const id of ids) {
    const env = mod.exports.buildCliExecutableEnv({ PATH: '/fixture/' + id })
    assert.equal(execFileSync('git', ['--version'], { env, encoding: 'utf8' }).trim(), 'git version 2.52.0')
    assert.ok(env.PATH.startsWith('/fixture/' + id + ':'))
  }
  assert.equal(process.env.PATH, original)
  const system = await mod.exports.inspectGit(data, signal(), dir)
  assert.equal(system.managed, false)
})

test('shared Git cancellation and corrupt download leave a retryable empty installation', async t => {
  const data = home(t)
  const f = fixture(t, data, {
    installGit: async (_root, signal, publish) => {
      publish({ phase: 'downloading' })
      await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    },
  })
  await f.manager.command(true, { action: 'installGit' })
  await tick()
  await f.run('cancelGit')
  assert.deepEqual(f.events.at(-1).git, { phase: 'idle', problem: undefined })
  fakeFetch(t, async (_url, init) => {
    assert.equal(init.headers.accept, 'application/octet-stream')
    return new Response('invalid archive')
  })
  const retry = fixture(t, data)
  await retry.run('installGit')
  assert.equal(retry.events.at(-1).git.problem, 'integrity')
  assert.deepEqual(readdirSync(data), [])
})

if (process.env.AGENTOS_TEST_GIT_ARCHIVE) test('portable Git installs, survives restart and creates a worktree', async t => {
  const data = home(t)
  t.after(() => mod.exports.setSharedGitDirectory())
  fakeFetch(t, async () => new Response(readFileSync(process.env.AGENTOS_TEST_GIT_ARCHIVE)))
  const options = { inspectGit: (root, signal) => mod.exports.inspectGit(root, signal, '') }
  const f = fixture(t, data, options)
  await f.run('installGit')
  const installed = f.events.at(-1).git
  assert.ok(installed.managed, JSON.stringify(installed))
  await f.manager.dispose()
  mod.exports.setSharedGitDirectory()
  const next = fixture(t, data, options)
  await next.run('inspectGit')
  assert.deepEqual(next.events.at(-1).git, installed)
  const env = mod.exports.buildCliExecutableEnv({ PATH: '', HOME: data, GIT_CONFIG_NOSYSTEM: '1' })
  const git = (...args) => execFileSync('git', args, { cwd: data, env, encoding: 'utf8' })
  assert.ok(git('--version').includes(installed.version))
  if (process.platform !== 'win32') assert.ok(existsSync(join(git('--exec-path').trim(), 'git-remote-https')))
  git('init', '-q', 'repo')
  assert.ok(existsSync(join(data, 'repo', '.git', 'description')))
  git('-C', 'repo', '-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'base', '--allow-empty')
  git('-C', 'repo', 'worktree', 'add', '-q', '--detach', '../second', 'HEAD')
  assert.equal(git('-C', 'repo', 'rev-parse', 'HEAD'), git('-C', 'second', 'rev-parse', 'HEAD'))
  git('-C', 'repo', 'worktree', 'remove', '../second')
  assert.equal(existsSync(join(data, 'second')), false)
})
