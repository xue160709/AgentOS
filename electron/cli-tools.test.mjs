import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { buildSync } from 'esbuild'
import test from 'node:test'

function load(file) {
  const out = buildSync({
    entryPoints: [file],
    platform: 'node',
    packages: 'external',
    bundle: true,
    write: false,
    format: 'cjs',
  })
  const mod = { exports: {} }
  Function(
    'module',
    'exports',
    'require',
    out.outputFiles[0].text,
  )(mod, mod.exports, createRequire(import.meta.url))
  return mod.exports
}
const ids = ['claude-code', 'codex', 'deepseek-harness', 'antigravity']
const dir = (t) => {
  const d = mkdtempSync(join(tmpdir(), 'agentos-tool-'))
  t.after(() => rmSync(d, { recursive: true, force: true }))
  return d
}
test('AC-CLI-007 no Claude runtime dependency, platform package or unpack rule', () => {
  for (const file of [
    'package.json',
    'package-lock.json',
    'electron-builder.json5',
    'vite.config.ts',
    'electron/main.ts',
    'electron/agent-backends/claude-code/adapter.ts',
  ]) {
    assert.equal(readFileSync(file, 'utf8').includes('claude-' + 'agent-sdk'), false, file)
  }
})
test('AC-CLI-001/006 legacy settings migrate and missing paths or all-off block every model', (t) => {
  const root = dir(t)
  const { AgentBackendSettingsStore, withCliInstallationStatus } = load('electron/agent-backend-settings.ts')
  const { buildAllModelPickRows, validateModelPick, defaultModelPickForSettings } = load('src/model-pick.ts')
  const store = new AgentBackendSettingsStore(root)
  const s = store.save({ backends: { codex: { enabled: true, models: ['x'], defaultModel: 'x' } } })
  assert.deepEqual(Object.keys(s.backends).sort(), ids.slice().sort())
  assert.ok(s.backends['claude-code'].enabled)
  const settings = { providers: [], activeProviderId: '@tool-default', activeAnthropicModel: '' }
  const row = { providerId: '@claude-code', anthropicModel: 'sonnet' }
  for (const id of ids) Object.assign(s.backends[id], { enabled: true, executablePath: join(root, id) })
  const empty = withCliInstallationStatus(s)
  for (const id of ids) assert.equal(empty.backends[id].installed, false)
  assert.equal(buildAllModelPickRows([], {}, '', empty).length, 0)
  assert.equal(validateModelPick(settings, row, empty), undefined)
  assert.equal(defaultModelPickForSettings(settings, empty), undefined)
  for (const id of ids) {
    writeFileSync(join(root, id), '#!/bin/sh\necho 2.0.0\n', { mode: 0o700 })
    s.backends[id].enabled = false
  }
  const off = withCliInstallationStatus(store.save(s))
  for (const id of ids) assert.ok(off.backends[id].installed)
  const reloaded = new AgentBackendSettingsStore(root).load()
  assert.equal(defaultModelPickForSettings(settings, reloaded), undefined)
  assert.equal(buildAllModelPickRows([], {}, '', reloaded).length, 0)
  assert.equal(validateModelPick(settings, row, reloaded), undefined)
})

test('AC-CCR-001/002 use one protocol for chat and probe and never send a prompt before a successful handshake',
  { skip: process.platform === 'win32' }, async (t) => {
    const directory = dir(t)
    const executable = join(directory, 'claude')
    const capture = join(directory, 'events.jsonl')
    writeFileSync(executable, '#!/usr/bin/env node\n' + `
      const fs = require('node:fs')
      const log = value => fs.appendFileSync(${JSON.stringify(capture)}, JSON.stringify(value) + '\\n')
      const args = process.argv.slice(2)
      if (args.includes('--version')) { console.log('2.0.0 (Claude Code)'); process.exit(0) }
      log({ args })
      const rl = require('node:readline').createInterface({input:process.stdin})
      rl.on('line', line => {
        log(JSON.parse(line))
        process.stderr.write("error: unknown option '--forward-subagent-text' DO_NOT_ECHO\\n")
        process.exit(1)
      })
    `, { mode: 0o700 })
    const { ClaudeCliSession } = load('electron/agent-backends/claude-code/session.ts')
    const { testCliBackendAvailability } = load('electron/agent-backend-settings.ts')
    const message = /模型与工具.*更新.*新版/
    const result = await testCliBackendAvailability({ backendId: 'claude-code', executablePath: executable })
    assert.equal(result.available, false)
    assert.equal(result.handshake, 'failed')
    assert.equal(result.executablePath, executable)
    assert.match(result.reason, message)
    assert.doesNotMatch(result.reason, /DO_NOT_ECHO/)
    const session = new ClaudeCliSession({
      executable, cwd: directory, env: {PATH: process.env.PATH}, signal: AbortSignal.timeout(5000), resume: 'existing',
      additionalDirectories: ['/attached one', '/attached two'],
    })
    try {
      await assert.rejects(session.send('PRIVATE_INPUT', () => assert.fail('unexpected output')), error => {
        assert.match(error.message, message)
        assert.doesNotMatch(error.message, /DO_NOT_ECHO/)
        return true
      })
    } finally { await session.close() }
    const events = readFileSync(capture, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    const launches = events.filter(value => value.args)
    assert.equal(launches.length, 2)
    assert.equal(events.filter(value => value.request?.subtype === 'initialize').length, 2)
    for(const {args} of launches) {
      assert.ok(args.includes('--forward-subagent-text'))
      assert.ok(!args.includes('--help'))
    }
    assert.ok(launches[0].args.includes('--no-session-persistence'))
    assert.ok(launches[1].args.includes('--resume'))
    assert.equal(launches[0].args.includes('--add-dir'), false)
    const offset = launches[1].args.indexOf('--add-dir')
    assert.deepEqual(launches[1].args.slice(offset, offset + 3), ['--add-dir', '/attached one', '/attached two'])
    assert.doesNotMatch(JSON.stringify(events), /PRIVATE_INPUT/)
  })

test('AC-CCR-001 context usage comes from the CLI, with no application-side token estimate', () => {
  const { ContextEstimate } = load('electron/agent-backends/claude-code/protocol.ts')
  assert.equal(ContextEstimate, undefined)
  const adapter = readFileSync('electron/agent-backends/claude-code/adapter.ts','utf8')
  assert.match(adapter, /response\.getContextUsage\(\)/)
  assert.doesNotMatch(adapter,/response\.estimate|supportsSubagentText/)
})
