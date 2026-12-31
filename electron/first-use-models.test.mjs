import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildSync } from 'esbuild'

const mod = { exports: {} }
const out = buildSync({
  platform: 'node', bundle: true, packages: 'external', write: false, format: 'cjs',
  stdin: {
    resolveDir: process.cwd(),
    contents: [
      'src/model-pick', 'src/chat-permission', 'electron/chat-model-projection', 'electron/chat-preflight',
      'electron/agent-mode-settings-store', 'electron/agent-backend-settings',
    ].map(file => "export * from './" + file + "'").join('\n'),
  },
})
Function('require', 'module', 'exports', out.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports)
const {
  buildAllModelPickRows, validateModelPick, defaultModelPickForSettings, chatModelSelection, projectModelDraft,
  toolSetupTarget, modelSwitchOptions, effectiveChatPermission, projectCliBackends, validateChatSelection,
  createDefaultCliAgentBackendSettings, normalizeCliAgentBackendSettings, withCliInstallationStatus, AgentModeSettingsStore,
} = mod.exports
const global = { providers: [], activeProviderId: '@tool-default', activeAnthropicModel: '' }
const codex = { backendId: 'codex', providerId: 'codex', anthropicModel: 'gpt-5.4' }
const claude = { providerId: '@claude-code', anthropicModel: 'sonnet' }
function tools(...installed) {
  const settings = createDefaultCliAgentBackendSettings()
  for (const [id, row] of Object.entries(settings.backends)) {
    row.installed = row.enabled = installed.includes(id)
  }
  return settings
}
const rows = (cli, providers = []) => buildAllModelPickRows(providers, {}, '', cli)

test('AC-PERSONAL-006 fresh installations participate in discovery while explicit opt-outs survive', () => {
  for (const id of ['codex', 'antigravity', 'deepseek-harness', 'claude-code']) {
    const fresh = normalizeCliAgentBackendSettings({})
    for (const [tool, row] of Object.entries(fresh.backends)) row.installed = tool === id
    assert.equal(fresh.backends[id].enabled, true)
    assert.ok(chatModelSelection(rows(fresh), global, {}).pick)
    const disabled = normalizeCliAgentBackendSettings({ backends: { [id]: { enabled: false, executablePath: '/my/tool' } } })
    assert.equal(disabled.backends[id].enabled, false)
    assert.equal(disabled.backends[id].executablePath, '/my/tool')
  }
})

test('AC-PERSONAL-007 several native tools require a choice unless there is an explicit default', () => {
  const cli = tools('codex', 'claude-code')
  const list = rows(cli)
  assert.equal(chatModelSelection(list, global, {}).pick, undefined)
  assert.equal(defaultModelPickForSettings(global, cli), undefined)
  assert.deepEqual(modelSwitchOptions(list, global).map(r => r.backendId), ['codex', 'claude-code'])
  assert.equal(defaultModelPickForSettings({ ...global, activeProviderId: 'removed' }, cli), undefined)
  assert.deepEqual(chatModelSelection(list, global, { project: claude }).pick, claude)
  assert.deepEqual(chatModelSelection(list, global, { thread: codex, project: claude }).pick, codex)
  assert.deepEqual(chatModelSelection(list, global, { draft: codex, project: claude }).pick, codex)
  assert.deepEqual(chatModelSelection(list, global, { legacy: true, project: claude }), {})
  const seeded = { ...global, activeProviderId: 'default-provider' }
  assert.deepEqual(chatModelSelection(rows(tools('codex')), seeded, {}).pick, codex)
})

test('AC-PERSONAL-006/007 an unverified account remains selectable without displacing confirmed sign-in', () => {
  const cli = tools('codex', 'claude-code')
  cli.backends['claude-code'].nativeAccount = 'unknown'
  cli.backends.codex.nativeAccount = 'signedIn'
  assert.deepEqual(chatModelSelection(rows(cli), global, {}).pick, codex)
  cli.backends.codex.nativeAccount = 'configured'
  assert.equal(chatModelSelection(rows(cli), global, {}).pick, undefined)
  assert.equal(modelSwitchOptions(rows(cli)).length, 2)
  assert.equal(normalizeCliAgentBackendSettings(cli).backends.codex.nativeAccount, undefined)
  assert.equal(projectCliBackends(cli).backends.codex.nativeAccount, 'configured')
})

test('UX-05 an unavailable selection has explicit one-click alternatives with the account and model intact', () => {
  const cli = tools('codex')
  const list = rows(cli)
  for (const source of ['thread', 'project', 'draft']) {
    const result = chatModelSelection(list, global, { [source]: claude })
    assert.deepEqual(result.pick, claude)
    assert.equal(result.row, undefined)
    assert.deepEqual(modelSwitchOptions(list, global).map(row => row.anthropicModelId), ['gpt-5.4'])
  }
  const gone = { ...global, activeProviderId: 'removed-account', activeAnthropicModel: 'gpt-5.4' }
  assert.equal(chatModelSelection(list, gone, {}).row, undefined)
  assert.equal(effectiveChatPermission('plan', { autoReview: 'native' }, codex, false), 'plan')
  assert.equal(effectiveChatPermission('bypassPermissions', { autoReview: 'native' }, codex, true), 'default')
})

test('UX-05 an explicit global model wins over the first advertised model, and a project overrides it', () => {
  const provider = {
    id: 'personal', name: 'Personal', model: 'primary', hasStoredCredential: true,
    sharedModels: ['other', 'primary'].map(id => ({ id, protocols: ['anthropic'], supportsImages: false })),
  }
  const list = rows(tools('codex', 'claude-code'), [provider])
  const configured = { ...global, providers: [provider], activeProviderId: provider.id }
  assert.deepEqual(chatModelSelection(list, configured, {}).pick, { providerId: provider.id, anthropicModel: 'primary' })
  assert.deepEqual(chatModelSelection(list, configured, { project: codex }).pick, codex)
  assert.equal(modelSwitchOptions(list, configured)[0].anthropicModelId, 'primary')
  const override = { ...configured, activeAnthropicModel: 'other' }
  assert.equal(chatModelSelection(list, override, {}).pick.anthropicModel, 'other')
  assert.equal(chatModelSelection(list, { ...configured, activeAnthropicModel: 'removed' }, {}).pick, undefined)
})

test('UX-05 saving, reopening and clearing a model with Agent mode disabled never writes project files', async t => {
  const data = mkdtempSync(join(tmpdir(), 'agentos-first-use-'))
  t.after(() => rmSync(data, { recursive: true, force: true }))
  const project = join(data, 'project')
  mkdirSync(project)
  const store = new AgentModeSettingsStore(data)
  assert.equal((await store.saveSettings(project, { projectModelPick: codex })).ok, true)
  const reopened = new AgentModeSettingsStore(data)
  assert.deepEqual(reopened.getProjectModelPick(project), codex)
  assert.equal((await reopened.resolve(project)).enabled, false)
  assert.equal((await reopened.saveSettings(project, { projectModelPick: undefined })).ok, true)
  assert.equal(store.getProjectModelPick(project), undefined)
  assert.deepEqual(readdirSync(project), [])
})

test('UX-05 changing the primary folder keeps its preference unless the user explicitly selects global', async t => {
  const data = mkdtempSync(join(tmpdir(), 'agentos-model-roots-'))
  t.after(() => rmSync(data, { recursive: true, force: true }))
  const a = join(data, 'A')
  const b = join(data, 'B')
  mkdirSync(a)
  mkdirSync(b)
  const store = new AgentModeSettingsStore(data)
  assert.ok((await store.saveSettings(a, { projectModelPick: codex })).ok)
  assert.ok((await store.saveSettings(b, { projectModelPick: claude })).ok)
  const original = { path: b, pick: claude }
  const untouched = projectModelDraft(a, original, undefined)
  assert.equal(untouched.current, undefined)
  assert.equal(untouched.change, undefined)
  const originalEdit = { path: b, pick: codex }
  assert.equal(projectModelDraft(a, original, originalEdit).change, undefined)
  assert.equal(projectModelDraft(b, original, originalEdit).change.pick, codex)
  assert.equal(projectModelDraft(b, original, original).change, undefined)
  assert.equal(projectModelDraft(a, original, { path: a, pick: claude }).change.pick, claude)
  const cleared = projectModelDraft(a, original, { path: a, pick: undefined })
  assert.ok(cleared.current)
  assert.deepEqual(cleared.change, { pick: undefined })
  assert.deepEqual(store.getProjectModelPick(a), codex)
  assert.ok((await store.saveSettings(a, { projectModelPick: cleared.change.pick })).ok)
  assert.equal(store.getProjectModelPick(a), undefined)
  assert.deepEqual(store.getProjectModelPick(b), claude)
  assert.deepEqual(readdirSync(a), [])
  assert.deepEqual(readdirSync(b), [])
})

test('UX-05 first creation and an unread folder distinguish keep from an explicit global default', () => {
  const path = '/new'
  for (const saved of [undefined, { path, failed: true }]) {
    assert.equal(projectModelDraft(path, saved, undefined).current, undefined)
    assert.equal(projectModelDraft(path, saved, undefined).change, undefined)
    assert.deepEqual(projectModelDraft(path, saved, { path, pick: undefined }).change, { pick: undefined })
    assert.deepEqual(projectModelDraft(path, saved, { path, pick: codex }).change, { pick: codex })
  }
  assert.equal(projectModelDraft(path, { path }, { path, pick: undefined }).change, undefined)
})

test('AC-PERSONAL-009 an invalid location offers repair without publishing the local path', t => {
  const temp = mkdtempSync(join(tmpdir(), 'agentos-path-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const cli = tools()
  for (const [id, row] of Object.entries(cli.backends)) row.executablePath = join(temp, 'missing-' + id)
  cli.backends.codex.enabled = true
  const inspected = withCliInstallationStatus(cli)
  const projected = projectCliBackends(inspected)
  assert.equal(projected.backends.codex.nativeIssue, 'path')
  assert.equal(projected.backends.codex.installed, false)
  assert.equal(toolSetupTarget(projected), 'codex')
  assert.equal(JSON.stringify(projected).includes(temp), false)
  assert.match(validateChatSelection({ modelPick: codex }, global, inspected), /指定位置/)
  assert.equal(normalizeCliAgentBackendSettings(inspected).backends.codex.nativeIssue, undefined)
})

test('UX-06 uninstalled, disabled, signed-out, disconnected and connected tools expose the right next step', () => {
  const cli = tools()
  assert.deepEqual(rows(cli), [])
  cli.backends.codex.installed = true
  assert.equal(toolSetupTarget(cli), 'codex')
  assert.deepEqual(rows(cli), [])
  cli.backends.codex.enabled = true
  for (const issue of ['login', 'connection', 'executable']) {
    cli.backends.codex.nativeIssue = issue
    assert.deepEqual(rows(cli), [])
    assert.equal(toolSetupTarget(cli), 'codex')
    assert.equal(validateModelPick(global, codex, cli), undefined)
    assert.equal(defaultModelPickForSettings(global, cli), undefined)
    assert.equal(projectCliBackends(cli).backends.codex.nativeIssue, issue)
    assert.equal(normalizeCliAgentBackendSettings(cli).backends.codex.nativeIssue, undefined)
  }
  cli.backends.codex.nativeIssue = 'private-value'
  assert.equal(projectCliBackends(cli).backends.codex.nativeIssue, undefined)
  delete cli.backends.codex.nativeIssue
  assert.deepEqual(validateModelPick(global, codex, cli), codex)
  assert.deepEqual(defaultModelPickForSettings(global, cli), codex)
  assert.ok(rows(cli).length > 0)
})

test('UX-06 a native login issue does not disable an independent compatible personal account or select it automatically', () => {
  const cli = tools('codex', 'claude-code')
  cli.backends.codex.nativeIssue = 'login'
  cli.backends['claude-code'].nativeIssue = 'login'
  const account = {
    id: 'my-account', name: 'My account', hasStoredCredential: true,
    sharedModels: [{ id: 'paid', protocols: ['responses'], supportsImages: false }],
  }
  const list = rows(cli, [account])
  assert.equal(list.length, 1)
  assert.equal(list[0].providerId, account.id)
  assert.equal(chatModelSelection(list, global, {}).row, undefined)
  assert.equal(defaultModelPickForSettings(global, cli), undefined)
  assert.equal(validateModelPick(global, claude, cli), undefined)
})

test('UX-06 submission rechecks a stale native choice and leaves separately authorized accounts usable', () => {
  const cli = tools('codex')
  for (const [issue, message] of [['checking', /检查登录状态/], ['login', /登录 Codex/], ['connection', /连接失败/]]) {
    cli.backends.codex.nativeIssue = issue
    assert.match(validateChatSelection({ modelPick: codex }, global, cli), message)
  }
  cli.backends.codex.nativeIssue = 'login'
  const account = { id: 'personal', hasStoredCredential: true,
    sharedModels: [{ id: codex.anthropicModel, protocols: ['responses'], supportsImages: false }] }
  const pick = { ...codex, providerId: account.id }
  assert.equal(validateChatSelection({ modelPick: pick }, { ...global, providers: [account] }, cli), undefined)
})
