// Validate either the exact packaged Resources directory or a clean offline source build.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fixture, root } from '../native/memory/tests/fixture.mjs'
import check from './check-memory-binary.cjs'
import core from './userbank-core.cjs'

const scratch = mkdtempSync(path.join(tmpdir(), 'memory-package-'))
const ext = process.platform === 'win32' ? '.exe' : ''
const names = ['userbank-memory', 'agentos-memory-desktop'].map((n) => n + ext)
const binary = (file) => check.checkMemoryBinary(file, process.platform, process.arch)
function onlySource() {
  const project = path.join(scratch, 'source')
  const resources = path.join(scratch, 'resources')
  const bundle = path.join(resources, 'memory')
  mkdirSync(bundle, { recursive: true })
  for (const file of [
    'scripts/build-memory.mjs',
    'scripts/check-memory-binary.cjs',
    'scripts/userbank-core.cjs',
    'native/memory/Cargo.toml',
    'native/memory/Cargo.lock',
    'native/memory/src',
    'native/memory/userbank.lock.json',
  ]) {
    cpSync(path.join(root, file), path.join(project, file), { recursive: true })
  }
  const env = { ...process.env, CARGO_NET_OFFLINE: 'true', USERBANK_CORE_DIR: path.join(scratch, 'upstream') }
  delete env.CARGO_TARGET_DIR
  const checkFailure = (reason) => {
    const attempt = spawnSync(process.execPath, ['scripts/build-memory.mjs'], { cwd: project, env, encoding: 'utf8' })
    assert.notEqual(attempt.status, 0)
    assert.match(attempt.stderr, reason)
  }
  checkFailure(/UserBank CLI source missing/)
  const source = core.verify()
  const cli = path.join(env.USERBANK_CORE_DIR, 'cli')
  for (const [file, data] of source.files) {
    mkdirSync(path.dirname(path.join(cli, file)), { recursive: true })
    writeFileSync(path.join(cli, file), data)
  }
  const skill = 'skill/SKILL.md'
  writeFileSync(path.join(cli, skill), 'unreviewed edit')
  checkFailure(/content mismatch/)
  writeFileSync(path.join(cli, skill), source.files.get(skill))
  const out = spawnSync(process.execPath, ['scripts/build-memory.mjs'], {
    cwd: project,
    env,
    stdio: 'inherit',
    timeout: 300000,
  })
  assert.equal(out.status, 0, 'Standalone Cargo build failed')
  cpSync(path.join(project, 'native/memory/target/userbank-core/skill'), path.join(bundle, 'skill'), {
    recursive: true,
  })
  cpSync(path.join(project, 'native/memory/target/userbank-core/LICENSE'), path.join(bundle, 'LICENSE'))
  for (const n of names) cpSync(path.join(project, 'native/memory/target/release', n), path.join(bundle, n))
  rmSync(env.USERBANK_CORE_DIR, { recursive: true })
  rmSync(project, { recursive: true })
  return resources
}
try {
  const resources = process.argv[2] ? path.resolve(process.argv[2]) : onlySource()
  const bundle = path.join(resources, 'memory')
  const expected = [...names, 'skill', 'LICENSE'].sort()
  assert.deepEqual(readdirSync(bundle).sort(), expected)
  for (const name of names) {
    const file = path.join(bundle, name)
    binary(file)
    assert.throws(() => check.checkMemoryBinary(file, process.platform, process.arch === 'arm64' ? 'x64' : 'arm64'))
    if (
      process.platform === 'darwin' &&
      !process.env.AGENTOS_MEMORY_PRE_SIGN &&
      (process.arch === 'arm64' || process.argv[2])
    ) {
      const sign = spawnSync('/usr/bin/codesign', ['--verify', '--strict', file], { encoding: 'utf8' })
      assert.equal(sign.status, 0, sign.stderr)
    }
  }
  const missing = path.join(scratch, 'missing')
  assert.throws(() => binary(missing))
  writeFileSync(missing, 'bad executable', { mode: 0o700 })
  assert.throws(() => binary(missing))
  const upstream = core.verify()
  const version = spawnSync(path.join(bundle, names[0]), ['--version'], { encoding: 'utf8' })
  assert.equal(version.stdout.trim(), 'userbank-memory ' + upstream.version)
  assert.equal(readFileSync(path.join(bundle, 'LICENSE'), 'utf8'), upstream.files.get('LICENSE'))
  for (const ref of ['SKILL.md', 'references/organize.md']) {
    assert.deepEqual(readFileSync(path.join(bundle, 'skill', ref)), Buffer.from(upstream.files.get('skill/' + ref)))
  }
  const f = fixture(undefined, resources, scratch)
  // Deliberately remove PATH. Rust, Node, old UserBank and Electron are unavailable to the CLI.
  f.env.PATH = ''
  const first = await f.snap()
  assert.equal(first.cards.length, 0)
  await f.enable()
  await f.enable('A')
  for (const client of ['codex', 'claude', 'agy']) {
    const state = await f.connect(client)
    assert.ok(state.configured && state.skill && state.command.includes(f.paths.cli))
  }
  const entry = f.cli(['write'], {
    scope: 'project',
    kind: 'decision',
    request_id: 'pkg',
    title: 'Package smoke',
    body: 'Offline export',
  })
  assert.equal(f.cli(['read', entry.id, '--scope', 'project']).body, 'Offline export')
  assert.equal((await f.snap()).cards.find((c) => c.id === entry.id).body, 'Offline export')
  const event = { cwd: f.project, session_id: 'standalone' }
  f.cli(['hook', 'codex'], { ...event, hook_event_name: 'UserPromptSubmit', prompt: '实现重试' })
  f.cli(['hook', 'codex'], { ...event, hook_event_name: 'Stop', last_assistant_message: '已完成失败重试。测试通过。' })
  const next = f.cli(['hook', 'claude'], { ...event, hook_event_name: 'UserPromptSubmit', prompt: '继续' })
  assert.match(next.hookSpecificOutput.additionalContext, /失败重试/)
  assert.equal(f.cli(['overview', '--scope', 'project']).total, 1)
  assert.equal(f.cli(['overview']).total, 0)
  console.log(
    'PASS',
    process.argv[2] ? 'packaged resources' : 'clean offline two-repository build, missing and changed source rejected',
    process.arch,
    'two executables, skill, access, cross-client exchange with empty PATH',
  )
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
