import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { buildSync } from 'esbuild'
const require = createRequire(import.meta.url)
function load(entry) {
  const mod = { exports: {} }
  const code = buildSync({
    entryPoints: [entry],
    platform: 'node',
    format: 'cjs',
    bundle: true,
    packages: 'external',
    write: false,
  }).outputFiles[0].text
  Function('module', 'exports', 'require', code)(mod, mod.exports, require)
  return mod.exports
}
const { AgentModeSettingsStore, buildAgentMcpServerConfigSignature } = load('electron/agent-mode-settings-store.ts')
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-connections-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const file = join(dir, 'agent-mode-settings.json')
  const values = new Map()
  const vault = {
    isEncryptionAvailable: () => true,
    encryptString(s) {
      const id = String(values.size)
      values.set(id, s)
      return Buffer.from(id)
    },
    decryptString(buf) {
      const value = values.get(buf.toString())
      assert.ok(value)
      return value
    },
  }
  const open = () => new AgentModeSettingsStore(dir, vault)
  return { open, store: open(), dir, file, vault, a: join(dir, 'a'), b: join(dir, 'b') }
}
const remote = (fields = {}) => ({
  name: 'docs',
  enabled: true,
  transport: 'http',
  url: 'https://docs.example/mcp',
  headers: {},
  command: '',
  env: {},
  args: [],
  cwd: '',
  alwaysLoad: false,
  ...fields,
})
test('MCP selected roots, global off, rename and recreation never transfer stale permissions', async (t) => {
  const { store, open, a, b } = fixture(t)
  const save = async (servers) => {
    const r = await store.saveGlobalMcpSettings({ mcpServers: servers })
    assert.equal(r.ok, true, r.message)
    return r.settings.mcpServers[0]
  }
  const server = await save([remote({ projectPaths: [a] })])
  assert.equal((await store.resolve(a)).mcpServers[0].enabled, true)
  assert.equal((await open().resolve(b)).mcpServers[0].enabled, false)
  await store.saveSettings(a, {
    mcpToolPolicies: { mcp__docs__read: 'allow' },
    mcpServerOverrides: { docs: { enabled: false } },
  })
  const renamed = await save([{ ...server, name: 'new-docs' }])
  const result = await open().resolve(a)
  assert.equal(result.mcpServers[0].enabled, false)
  assert.deepEqual(result.mcpToolPolicies, { 'mcp__new-docs__read': 'allow' })
  await save([{ ...renamed, enabled: false }])
  assert.equal((await store.resolve(a)).mcpServers.length, 0)
  await save([])
  const again = await save([remote({ name: 'new-docs', projectPaths: [a, b] })])
  assert.notEqual(again.id, server.id)
  assert.equal((await store.resolve(b)).mcpServers[0].enabled, true)
  assert.deepEqual((await store.resolve(a)).mcpToolPolicies, {})
})
test('MCP credentials stay out of settings, renderer and cache, including legacy migration', async (t) => {
  const { open, store, a, file, vault } = fixture(t)
  const secret = 'private-test-value'
  writeFileSync(
    file,
    JSON.stringify({
      globalMcpServers: [
        remote({ headers: { Authorization: 'Bearer ' + secret }, args: [secret], env: { KEY: secret } }),
      ],
      globalMcpServerProbeCache: {
        docs: { status: 'connected', serverName: 'docs', checkedAt: 'old', configSignature: secret, tools: [] },
      },
      projects: {},
    }),
  )
  const r = await store.getGlobalMcpSettings()
  assert.equal(r.ok, true, r.message)
  const [view] = r.settings.mcpServers
  for (const text of [
    JSON.stringify(r),
    JSON.stringify(await store.getResult(a)),
    readFileSync(file, 'utf8'),
    buildAgentMcpServerConfigSignature(view),
  ])
    assert.equal(text.includes(secret), false)
  assert.equal((await open().resolveForRuntime(a)).mcpServers[0].headers.Authorization, 'Bearer ' + secret)
  assert.equal((await store.saveGlobalMcpSettings({ mcpServers: [{ ...view, name: 'renamed' }] })).ok, true)
  assert.equal((await open().resolveForRuntime(a)).mcpServers[0].headers.Authorization, 'Bearer ' + secret)
  const changed = await store.saveGlobalMcpSettings({
    mcpServers: [{ ...view, name: 'renamed', url: 'https://other.example/mcp' }],
  })
  assert.equal(changed.ok, false)
  const before = readFileSync(file, 'utf8')
  vault.isEncryptionAvailable = () => false
  assert.equal(
    (await store.saveGlobalMcpSettings({ mcpServers: [remote({ headers: { Authorization: secret } })] })).ok,
    false,
  )
  assert.equal(readFileSync(file, 'utf8'), before)
})
test('MCP test snapshots use a non-reversible configuration digest and a changed config invalidates it', async (t) => {
  const { store } = fixture(t)
  const server = (await store.saveGlobalMcpSettings({ mcpServers: [remote()] })).settings.mcpServers[0]
  const snapshot = {
    status: 'connected',
    serverName: 'docs',
    checkedAt: new Date().toISOString(),
    configSignature: buildAgentMcpServerConfigSignature(server),
    tools: [],
  }
  assert.match(snapshot.configSignature, /^[a-f0-9]{64}$/)
  await store.saveGlobalMcpSettings({ mcpServers: [{ ...server, url: 'https://other.example/' }] })
  assert.deepEqual((await store.saveGlobalMcpProbeSnapshot(snapshot)).settings.mcpServerProbeCache, {})
})
const {
  importMcp,
  mcpName,
  mcpStatus,
  mcpConnectionView,
  enabledFor,
  mcpRisk,
  validMcpUrl,
  canRememberMcpTool,
  MCP_PRESETS,
} = load('src/mcp-connections.ts')
const { validMcpPayload } = load('electron/mcp-service.ts')
test('MCP import is a local allowlist preview, never imports identity, trust, scope or policy', () => {
  const json = JSON.stringify({
    mcpServers: {
      'My Docs': {
        url: 'https://example.org/mcp',
        type: 'streamable-http',
        id: 'forged',
        signedIn: true,
        enabled: true,
        projectPaths: ['/other'],
        headers: { Authorization: 'Bearer token' },
      },
      legacy: { type: 'sse', url: 'http://localhost:8918/events' },
      cli: { command: 'node', args: ['demo'], cwd: '/a', env: { X: '1' } },
    },
  })
  const items = importMcp(json, '/test')
  assert.deepEqual(
    items.map((s) => [s.name, s.transport]),
    [
      ['My-Docs', 'http'],
      ['legacy', 'sse'],
      ['cli', 'stdio'],
    ],
  )
  for (const item of items) {
    assert.equal(item.id, undefined)
    assert.equal(item.signedIn, undefined)
    assert.deepEqual(item.projectPaths, ['/test'])
    assert.ok(!enabledFor(item, '/other'))
  }
  assert.equal(mcpName('My Docs', items), 'My-Docs-2')
  assert.ok(validMcpPayload({ mcpServers: items, revision: 'v1' }))
  for (const invalid of ['agentos-web', '__proto__', 'a__x', 'constructor', 'a b']) {
    assert.ok(!validMcpPayload({ mcpServers: [{ ...items[0], name: invalid }], revision: 'v1' }))
  }
  for (const invalid of [
    'https://${HOST}/mcp',
    'https://user@service.org',
    'http://example.org',
    'javascript:noop',
    'file:///tmp/tool',
    'https://tool.example/#token',
  ])
    assert.equal(validMcpUrl(invalid), false)
  for (const invalid of [
    '{}',
    'not JSON',
    '{"x":{"url":"https://example.org/mcp","command":"node"}}',
    '{"x":{"command":"node","args":"text"}}',
    '{"x":{"command":"node","args":["${input:secret}"]}}',
    '{"__proto__":{"command":"program"}}',
  ])
    assert.throws(() => importMcp(invalid, '/test'))
})
test('MCP current connection follows the active turn and never inherits a previous green light', () => {
  const server = remote({ configSignature: 'rev' })
  const probe = {
    serverName: 'docs',
    configSignature: 'rev',
    status: 'connected',
    checkedAt: '2026-12-26T08:00:00Z',
    tools: Array.from({ length: 38 }, (_, i) => ({ name: 'tool' + i })),
  }
  const runtime = { name: 'docs', configSignature: 'rev', status: 'connected', toolCount: 5 }
  const view = (active, entry, history = probe) =>
    mcpConnectionView(server, '/a', history, { active, backendId: 'claude-code', mcpServers: entry ? [entry] : [] })
  assert.equal(mcpStatus(server, true, probe, runtime, true, false).status, 'tested')
  assert.equal(mcpStatus(server, true, probe, runtime, true, true).status, 'connected')
  assert.equal(mcpStatus(server, true, probe, undefined, true, true).status, 'unreported')
  assert.equal(mcpStatus(server, true, { ...probe, serverName: 'other' }, undefined, true).status, 'untested')
  assert.equal(view(false, undefined).kind, 'idle')
  assert.equal(view(false, runtime).kind, 'idle')
  assert.equal(view(false, runtime).probe.tools.length, 38)
  assert.equal(view(true, runtime).kind, 'connected')
  assert.equal(view(true, runtime).currentCount, 5)
  assert.equal(view(true, { ...runtime, toolCount: 0 }).currentCount, 0)
  assert.equal(view(true, { ...runtime, toolCount: undefined }).currentCount, undefined)
  assert.equal(view(true, { ...runtime, status: 'pending' }).kind, 'connecting')
  assert.equal(view(false, { ...runtime, status: 'pending' }).kind, 'idle')
  assert.equal(view(true, { ...runtime, status: 'failed' }).kind, 'liveFailed')
  assert.equal(view(false, { ...runtime, status: 'failed' }).kind, 'lastFailed')
  assert.equal(view(true, { ...runtime, status: 'needs-auth' }).kind, 'auth')
  for (const invalid of [
    undefined,
    { ...runtime, configSignature: 'old' },
    { ...runtime, name: 'other' },
    { ...runtime, configSignature: undefined },
  ]) {
    assert.equal(view(true, invalid).kind, 'notLoaded')
  }
  assert.equal(view(false, undefined, { ...probe, configSignature: 'old' }).probe, undefined)
  assert.equal(view(false, undefined, { ...probe, serverName: 'old' }).probe, undefined)
  assert.equal(view(true, runtime, { ...probe, status: 'failed' }).kind, 'connected')
  assert.equal(view(true, undefined, { ...probe, status: 'failed' }).kind, 'notLoaded')
  assert.equal(view(false, undefined, { ...probe, status: 'pending' }).kind, 'idle')
  assert.equal(mcpConnectionView(server, '/a', { ...probe, status: 'failed' }, null).kind, 'unknown')
  assert.equal(view(false, undefined, { ...probe, status: 'failed' }).kind, 'testFailed')
  assert.equal(view(false, undefined, { ...probe, status: 'needs-auth' }).kind, 'auth')
  assert.equal(view(false, undefined, { ...probe, tools: [] }).kind, 'empty')
})

test('MCP availability and manual test history stay independent across scope and model changes', () => {
  const server = remote({ configSignature: 'rev', projectPaths: ['/a'] })
  const probe = { serverName: 'docs', configSignature: 'rev', status: 'connected', tools: [{ name: 'lookup' }] }
  const live = {
    active: true,
    backendId: 'claude-code',
    mcpServers: [{ name: 'docs', configSignature: 'rev', status: 'connected' }],
  }
  const view = (s, root = '/a', status = live) => mcpConnectionView(s, root, probe, status)
  assert.equal(view(server, '/b').kind, 'outside')
  assert.equal(view(server, '').kind, 'noProject')
  assert.equal(view({ ...server, enabled: false }).kind, 'disabled')
  assert.equal(view({ ...server, requiresLogin: true }).kind, 'auth')
  assert.equal(view({ ...server, url: 'bad' }).kind, 'repair')
  assert.equal(view(server, '/a', null).kind, 'unknown')
  assert.equal(view(server, '/a', { active: false, health: 'unconfigured' }).kind, 'noModel')
  const unsupported = view(server, '/a', { ...live, backendId: 'codex', capabilities: { mcpServers: false } })
  assert.equal(unsupported.kind, 'unsupported')
  assert.equal(unsupported.probe, probe)
  assert.equal(view(server, '/b').probe, probe)
  assert.equal(mcpConnectionView(server, '/a', undefined, { active: false }).kind, 'idle')
})

test('MCP a matching cached test cannot disguise live failures, no support, or different config', () => {
  const server = remote({ configSignature: 'version' })
  const probe = {
    serverName: 'docs',
    configSignature: 'version',
    status: 'connected',
    tools: [{ name: 'delete_file' }],
  }
  const runtime = { name: 'docs', status: 'failed', configSignature: 'version' }
  assert.equal(mcpStatus(server, true, probe, runtime, true).status, 'failed')
  assert.equal(mcpStatus(server, true, probe, undefined, true).status, 'tested')
  assert.equal(mcpStatus(server, true, probe, runtime, false).status, 'unsupported')
  assert.equal(mcpStatus(server, false, probe, runtime, true).status, 'disabled')
  assert.equal(mcpStatus({ ...server, configSignature: 'changed' }, true, probe, runtime, true).status, 'untested')
  assert.equal(mcpRisk({ name: 'delete_file', annotations: { readOnly: true } }), 'delete')
  assert.equal(mcpRisk({ name: 'publish_note', annotations: { readOnly: true } }), 'send')
  assert.equal(mcpRisk({ name: 'mystery' }), 'unknown')
  assert.ok(!canRememberMcpTool(server, 'read_file'))
  for (const preset of MCP_PRESETS.filter((p) => p.demo)) {
    assert.ok(canRememberMcpTool({ ...server, url: preset.url }, preset.demo.name))
    assert.ok(
      !canRememberMcpTool({ ...server, url: preset.url, headers: { Authorization: 'token' } }, preset.demo.name),
    )
    assert.ok(!canRememberMcpTool({ ...server, url: preset.url, signedIn: true }, preset.demo.name))
  }
})
test('MCP stale writes, changed launch arguments, dropped grants and disallowed projects stay isolated', async (t) => {
  const { store, a, b } = fixture(t)
  const local = remote({
    transport: 'stdio',
    url: '',
    command: 'npx',
    args: ['-y', '@trusted/tool'],
    env: { API_KEY: 'hidden-test' },
  })
  const saved = await store.saveGlobalMcpSettings({ mcpServers: [local, remote({ name: 'oauth', projectPaths: [a] })] })
  const [view, login] = saved.settings.mcpServers
  const hijack = await store.saveGlobalMcpSettings({ mcpServers: [{ ...view, args: ['-y', '@other/tool'] }, login] })
  assert.equal(hijack.ok, false)
  const signed = store.setMcpGrant(login, { tokens: { access_token: 'test-value' } })
  assert.ok(signed.signedIn)
  assert.equal((await store.saveGlobalMcpSettings(saved.settings)).ok, false)
  const [_, unselected] = (await store.resolveForRuntime(b)).mcpServers
  assert.equal(unselected.enabled, false)
  store.setMcpGrant(signed, undefined)
  assert.throws(() => store.setMcpGrant(signed, { new: true }, true))
  assert.ok(!(await store.resolve(a)).mcpServers.some((s) => s.name === 'oauth'))
})
test('MCP an unavailable vault never erases legacy config or blocks unrelated project reads', async (t) => {
  const { file, a, store, vault } = fixture(t)
  const data = JSON.stringify({
    globalMcpServers: [remote({ headers: { Authorization: 'Bearer not-for-renderer' } })],
    projects: { [a]: { user: 'a', enabled: true } },
  })
  writeFileSync(file, data)
  vault.isEncryptionAvailable = () => false
  const read = await store.getResult(a)
  assert.equal(read.ok, true)
  assert.equal(read.settings.user, 'a')
  assert.equal(read.settings.mcpServers.length, 0)
  assert.equal((await store.getGlobalMcpSettings()).ok, false)
  assert.equal((await store.saveSettings(a, { user: 'other' })).ok, false)
  assert.equal(readFileSync(file, 'utf8'), data)
})

test('MCP long public hostnames keep their template while signed paths and query strings are protected', async (t) => {
  const { store, file } = fixture(t)
  const items = MCP_PRESETS.map((p) => remote({ name: p.key, url: p.url }))
  const signed = remote({ url: 'https://docs.example/mcp?key=private-secret' })
  const result = await store.saveGlobalMcpSettings({ mcpServers: [...items, signed] })
  assert.equal(result.ok, true)
  assert.deepEqual(
    result.settings.mcpServers.slice(0, -1).map((s) => s.url),
    items.map((s) => s.url),
  )
  assert.ok(!JSON.stringify(result).includes('private-secret'))
  assert.ok(!readFileSync(file, 'utf8').includes('private-secret'))
  assert.equal(store.getMcpConnection(result.settings.mcpServers.at(-1)).url, signed.url)
})
test('MCP a changed source drops extra project grants and implicit credential transfers but keeps denials', async (t) => {
  const { store, a, b } = fixture(t)
  const c = join(a, 'other')
  const view = (await store.saveGlobalMcpSettings({ mcpServers: [remote({ projectPaths: [a] })] })).settings
    .mcpServers[0]
  await store.saveSettings(b, {
    mcpServerOverrides: { docs: { enabled: true } },
    mcpToolPolicies: { mcp__docs__read: 'allow', mcp__docs__delete: 'deny' },
  })
  await store.saveSettings(c, { mcpServerOverrides: { docs: { enabled: false } } })
  const changed = await store.saveGlobalMcpSettings({ mcpServers: [{ ...view, url: 'https://other.example/mcp' }] })
  assert.equal(changed.ok, true)
  const next = await store.resolve(b)
  assert.equal(next.mcpServers[0].enabled, false)
  assert.deepEqual(next.mcpToolPolicies, { mcp__docs__delete: 'deny' })
  assert.equal((await store.resolve(c)).mcpServerOverrides.docs.enabled, false)
  const token = (
    await store.saveGlobalMcpSettings({
      mcpServers: [{ ...changed.settings.mcpServers[0], headers: { Authorization: 'Bearer ${TOKEN}' } }],
    })
  ).settings.mcpServers[0]
  assert.equal(
    (await store.saveGlobalMcpSettings({ mcpServers: [{ ...token, url: 'https://unrelated.example/mcp' }] })).ok,
    false,
  )
  assert.equal(
    (
      await store.saveGlobalMcpSettings({
        mcpServers: [{ ...token, url: 'https://unrelated.example/mcp', headers: {} }],
      })
    ).ok,
    true,
  )
})
test('MCP a hidden server keeps its off switch when visible tools change, stale project writes fail closed', async (t) => {
  const { store, a } = fixture(t)
  const { settings } = await store.saveGlobalMcpSettings({ mcpServers: [remote(), remote({ name: 'other' })] })
  await store.saveSettings(a, { mcpServerOverrides: { docs: { enabled: false } } })
  const old = await store.resolve(a)
  const [docs, other] = settings.mcpServers
  await store.saveGlobalMcpSettings({ mcpServers: [{ ...docs, enabled: false }, other] })
  const hidden = await store.resolve(a)
  assert.deepEqual(
    hidden.mcpServers.map((s) => s.name),
    ['other'],
  )
  await store.saveSettings(a, {
    mcpServerOverrides: { other: { enabled: true } },
    mcpToolPolicies: { mcp__other__list: 'deny' },
  })
  await store.saveGlobalMcpSettings({ mcpServers: [docs, other] })
  assert.equal((await store.resolve(a)).mcpServers[0].enabled, false)
  assert.ok(old.mcpRevision)
  assert.equal(
    (
      await store.saveSettings(a, {
        expectedMcpRevision: old.mcpRevision,
        mcpServerOverrides: { docs: { enabled: true } },
      })
    ).code,
    'mcp_changed',
  )
  assert.equal((await store.resolve(a)).mcpServers[0].enabled, false)
})
test('MCP conflicting legacy services migrate once with distinct IDs, scopes, secrets and policies', async (t) => {
  const { store, open, file, a, b } = fixture(t)
  writeFileSync(
    file,
    JSON.stringify({
      projects: {
        [a]: {
          mcpServers: [remote({ url: 'https://a.example/mcp', headers: { Key: 'secret-1' } })],
          mcpToolPolicies: { mcp__docs__read: 'allow' },
        },
        [b]: {
          mcpServers: [remote({ url: 'https://b.example/mcp', headers: { Key: 'secret-2' } })],
          mcpToolPolicies: { mcp__docs__read: 'deny' },
        },
      },
    }),
  )
  const first = await store.getGlobalMcpSettings()
  const second = await open().getGlobalMcpSettings()
  assert.deepEqual(first, second)
  assert.equal(first.settings.mcpServers.length, 2)
  assert.notEqual(first.settings.mcpServers[0].id, first.settings.mcpServers[1].id)
  for (const [root, sub, key, policy] of [
    [a, 'a', 'secret-1', 'allow'],
    [b, 'b', 'secret-2', 'deny'],
  ]) {
    const r = await open().resolveForRuntime(root)
    const active = r.mcpServers.filter((s) => s.enabled)
    assert.equal(active.length, 1)
    assert.equal(active[0].url, 'https://' + sub + '.example/mcp')
    assert.equal(active[0].headers.Key, key)
    assert.equal(r.mcpToolPolicies['mcp__' + active[0].name + '__read'], policy)
  }
  assert.doesNotMatch(readFileSync(file, 'utf8'), /secret-[12]/)
})
const { McpService } = load('electron/mcp-service.ts')
test('MCP incompatible old names pause without locking unrelated saves or applying a modified old record', async (t) => {
  const { file, store, a } = fixture(t)
  const old = [
    remote({ name: 'legacy__one' }),
    remote({ name: 'legacy__two' }),
    remote({ name: 'old-http', url: 'http://private.example/mcp' }),
  ]
  writeFileSync(
    file,
    JSON.stringify({
      globalMcpServers: old,
      projects: { [a]: { mcpToolPolicies: { mcp__legacy__one__read: 'deny' } } },
    }),
  )
  const service = new McpService(store, async () => assert.fail('unexpected login'))
  let view = (await store.getGlobalMcpSettings()).settings
  assert.equal(view.mcpServers.length, 3)
  assert.ok(view.mcpServers.every((s) => !s.enabled))
  assert.equal((await store.resolve(a)).mcpServers.length, 0)
  const add = await service.save({ ...view, mcpServers: [...view.mcpServers, remote()] })
  assert.equal(add.ok, true, add.message)
  view = add.settings
  const invalid = await service.save({
    ...view,
    mcpServers: view.mcpServers.map((s, i) => (i === 1 ? { ...s, enabled: true } : s)),
  })
  assert.equal(invalid.ok, false)
  const edit = await service.save({
    ...view,
    mcpServers: view.mcpServers.map((s, i) => (i === 0 ? { ...s, name: 'one', enabled: true } : s)),
  })
  assert.equal(edit.ok, true, edit.message)
  assert.equal((await store.resolve(a)).mcpToolPolicies.mcp__one__read, 'deny')
  assert.equal(
    (
      await service.save({
        ...edit.settings,
        mcpServers: edit.settings.mcpServers.filter((s) => s.name !== 'legacy__two'),
      })
    ).ok,
    true,
  )
})
test('MCP fixed examples show human-readable fields and keep arbitrary links out', () => {
  const { exampleItems } = load('electron/mcp-example.ts')
  const learn = exampleItems('learn', '# 文本提取器\n摘录\n## 如何激活\n按快捷键选择要复制的区域。')[0]
  assert.equal(learn.detail, '按快捷键选择要复制的区域。')
  assert.equal(new URL(learn.url).hostname, 'learn.microsoft.com')
  for (const address of [
    'https://www.example.org/',
    'file:///mockfile',
    'https://developers.cloudflare.com/path?key=example',
    'https://other@developers.cloudflare.com/',
  ]) {
    const result = exampleItems('cloudflare', '<result><title>Guide</title><url>' + address + '</url></result>')[0]
    assert.equal(result.url, undefined)
    assert.equal(result.title, 'Guide')
  }
  assert.throws(
    () => exampleItems('aws', '{"error":"private-response"}'),
    (e) => e.issue === 'protocol' && !e.message.includes('private-response'),
  )
})
test('MCP signing into a new account drops extra project grants and preserves stops while renewing the same account does not', async (t) => {
  const { store, a, b } = fixture(t)
  const c = join(b, 'other')
  const s = (await store.saveGlobalMcpSettings({ mcpServers: [remote({ requiresLogin: true, projectPaths: [a] })] }))
    .settings.mcpServers[0]
  const auth = store.setMcpGrant(s, { key: 'fixture' })
  await store.saveSettings(b, {
    mcpServerOverrides: { docs: { enabled: true } },
    mcpToolPolicies: { mcp__docs__list: 'allow' },
  })
  await store.saveSettings(c, {
    mcpServerOverrides: { docs: { enabled: false } },
    mcpToolPolicies: { mcp__docs__remove: 'deny' },
  })
  store.setMcpGrant(auth, { key: 'renewed' }, true)
  assert.equal((await store.resolve(b)).mcpServers[0].enabled, true)
  store.setMcpGrant(auth, { key: 'new' })
  assert.equal((await store.resolve(a)).mcpServers[0].enabled, true)
  assert.equal((await store.resolve(b)).mcpServers[0].enabled, false)
  assert.deepEqual((await store.resolve(b)).mcpToolPolicies, {})
  assert.equal((await store.resolve(c)).mcpServerOverrides.docs.enabled, false)
  assert.equal((await store.resolve(c)).mcpToolPolicies.mcp__docs__remove, 'deny')
})
test('MCP a malformed older URL cannot block migration or appear in plain settings', async (t) => {
  const { file, store } = fixture(t)
  writeFileSync(
    file,
    JSON.stringify({
      globalMcpServers: [remote({ url: 'broken url?secret=no-echo' }), remote({ name: 'valid' })],
      projects: {},
    }),
  )
  const result = await store.getGlobalMcpSettings()
  assert.ok(result.ok, result.message)
  assert.equal(result.settings.mcpServers[0].enabled, false)
  assert.equal(result.settings.mcpServers[1].enabled, true)
  assert.doesNotMatch(readFileSync(file, 'utf8'), /no-echo/)
  assert.doesNotMatch(JSON.stringify(result), /no-echo/)
})
