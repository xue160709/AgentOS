import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { importTranspiledTsProject } from './omni-audit-utils.mjs'

const root = resolve(import.meta.dirname, '..')
const { createAssistantRequest, bridgeOptions } = await importTranspiledTsProject(
  root, 'src/multimodal/ai-bridge.ts', ['src/multimodal/actions.ts'],
)
const { mapBridgeReceipt, mapSubmitResult } = await importTranspiledTsProject(root, 'src/multimodal/voice-result.ts')
const t = (key) => key
function fixture() {
  const context = {
    turnId: 'private-turn', utterance: '请把周报放在前面',
    page: { id: 'private-page', title: '/Users/private-name', state: { activeViewId: 'home', draft: 'private-draft' } },
    focus: { semanticTargetId: 'private-b', inputTargetId: 'private-input', selectedTargetIds: [], recentTargetIds: ['private-a'] },
    targets: [
      { id: 'private-page', role: 'page', actions: ['system.openApp', 'system.openUrl', 'mcp.toggle', 'composer.send', 'composer.setText', 'thread.pin.current', 'primitive.press'] },
      ...['日报', '周报'].map((label, index) => ({
        id: index ? 'private-b' : 'private-a', role: 'list_item', label, aliases: ['/Volumes/private-alias'],
        state: { active: !index, index: index + 1, text: 'private-draft', attachments: ['private-file'] },
        actions: ['thread.pin', 'thread.archive'],
      })),
    ],
    actions: ['system.openApp', 'system.openUrl', 'mcp.toggle', 'composer.send', 'composer.setText', 'thread.pin', 'thread.archive', 'thread.pin.current', 'primitive.press']
      .map((id) => ({ id, title: id, risk: 'low', requiresConfirmation: false })),
    omittedTargetCount: 0,
  }
  const request = createAssistantRequest(context)
  const { context: shown } = JSON.parse(request.prompt)
  const [page, a, b] = shown.targets.map((target) => target.id)
  return { request, shown, page, a, b, read: (value) => request.parse(JSON.stringify(value)) }
}

test('AC-OMNI-003: only the allowed view of the current bridge turn leaves the renderer', () => {
  const { request, shown, b } = fixture()
  assert.doesNotMatch(request.prompt, /private-|aliases|attachments|snapshot|primitive\.press|thread\.pin\.current/)
  assert.equal(shown.focus.semanticTargetId, b)
  assert.equal(shown.focus.inputTargetId, undefined)
  assert.equal(shown.targets[2].label, '周报')
  assert.ok(bridgeOptions.allowedActionIds.includes('thread.pin'))
  assert.ok(!bridgeOptions.allowedActionIds.includes('thread.pin.current'))
})

test('AC-OMNI-004: only exposed pairs and typed user parameters are accepted', () => {
  const { request, read, page, a, b } = fixture()
  const good = { action: 'thread.pin', target: b, params: { pinned: true }, confidence: 0.7 }
  assert.deepEqual(read(good), [{ action: 'thread.pin', target: 'private-b', params: { pinned: true } }])
  for (const invalid of [
    { confidence: 0.69 }, { confidence: 1.1 }, { confidence: '1' }, { confidence: undefined },
    { target: page }, { target: 'private-b' }, { target: 'unknown' }, { action: 'thread.pin.current' },
    { action: 'primitive.press' }, { params: { pinned: 'false' } }, { params: { pinned: true, threadId: 'a' } },
    { params: { pinned: true, confirmed: true } }, { confirm: true }, { params: [] }, { targets: [a, b] },
    { action: 'mcp.toggle', target: page, params: { enabled: 1, serverName: 'repo' } },
    { action: 'settings.open', target: page, params: {} },
    { action: 'composer.send', target: page, params: {} },
    { action: 'composer.send', target: page, params: { text: '周报' } },
    { action: 'composer.setText', target: page, params: { text: 'assistant generated' } },
  ]) assert.deepEqual(read({ ...good, ...invalid }), [], JSON.stringify(invalid))
  for (const raw of ['not json', 'null', '[]', '{}', '{"__proto__":{}}', ' '.repeat(20000) + JSON.stringify(good)]) {
    assert.deepEqual(request.parse(raw), [])
  }
  for (const [action, params] of [['system.openApp', { appName: 'Safari' }], ['system.openUrl', { url: 'https://example.org/' }]]) {
    assert.deepEqual(read({ action, target: page, params, confidence: 1 }), [{ action, target: 'private-page', params }])
    assert.deepEqual(read({ action, target: b, params, confidence: 1 }), [])
  }
})

test('AC-OMNI-005: a named pointer must be unambiguous after spoken-word normalization', async () => {
  const { namedThreadCommand } = await importTranspiledTsProject(root, 'src/multimodal/voice-selection.ts', [
    'src/multimodal/voice-routing.ts', 'src/multimodal/voice-targets.ts', 'src/model-pick.ts', 'src/reasoning-effort.ts', 'src/shared-models.ts', 'src/claude-chat-types.ts',
  ])
  const { normalizeVoiceCommand } = await importTranspiledTsProject(root, 'src/multimodal/voice-routing.ts')
  const named = (text, titles = ['周报', '早会']) => namedThreadCommand(normalizeVoiceCommand(text), {
    visibleObjects: titles.map((label, i) => ({ id: 'row' + i, label, entity: { type: 'thread' } })),
  })
  const pin = '请把我写周报的那条放到最前面'
  assert.deepEqual(named(pin), { kind: 'named', id: 'row0', text: '把「周报」对话放到最前面' })
  assert.deepEqual(named('请把周报那条收起来'), { kind: 'named', id: 'row0', text: '收起来「周报」对话' })
  for (const titles of [['周报', '周报'], ['我写周报', '周报'], ['我写周报的', '周报']]) {
    assert.equal(named(pin, titles).kind, 'ambiguous')
  }
  for (const text of ['把那条收起来', '把早会和周报那条收起来', '不要把周报那条收起来', '把第二条放到最前面']) {
    assert.equal(named(text), undefined)
  }
})

test('AC-OMNI-006: candidate sets are bounded and atomic', () => {
  const { read, page, a, b } = fixture()
  const proposal = { action: 'thread.archive', confidence: 1, targets: [a, b] }
  assert.deepEqual(read(proposal).map((item) => item.target), ['private-a', 'private-b'])
  for (const targets of [[], [a], [a, a], [a, page], [a, 'missing'], [a, b, a, b, a, b]]) {
    assert.deepEqual(read({ ...proposal, targets }), [])
  }
})

test('AC-OMNI-002/005: a loading home panel can update without redirecting a named task card', async () => {
  const { buildCommandEnvelope, createInteractionSnapshot, createSnapshotAnchor, dispatchCommand } =
    await import('@xue160709/omni-ui-core/advanced')
  const { taskCardOpenAction, taskCardRefreshAction } = await importTranspiledTsProject(root, 'src/multimodal/actions.ts')
  for (const action of [taskCardOpenAction, taskCardRefreshAction]) {
    let writes = 0
    const spec = { ...action, execute: () => { writes++; return { status: 'changed' } } }
    const snapshot = (version, change = {}) => createInteractionSnapshot({
      page: { id: 'home', type: 'page', role: 'page', title: '首页', state: { activeViewId: 'home', activeProjectId: 'p1' } },
      visibleObjects: [{
        id: 'card', type: 'group', role: 'card', label: '进度', entity: { type: 'task-card', id: 'weekly' },
        state: { slug: 'weekly', kind: 'data', projectId: 'p1', index: 1, ...change },
      }],
      stateVersion: version, actionSpecs: { [spec.id]: spec },
    })
    const makeCommand = () => buildCommandEnvelope({
      commandId: 'card-' + action.id, turnId: 'turn', actionId: action.id, kind: 'domain', targetId: 'card',
      source: { modality: 'voice', resolverIds: ['agentos-explicit'], modelGenerated: false },
      anchor: createSnapshotAnchor(snapshot(1)), params: { taskCardId: 'weekly' },
    })
    assert.equal((await dispatchCommand(snapshot(2), makeCommand())).status, 'committed')
    for (const change of [{ projectId: 'p2' }, { index: 2 }, { slug: 'other' }, { disabled: true }]) {
      assert.equal((await dispatchCommand(snapshot(2, change), makeCommand())).ok, false)
    }
    assert.equal(writes, 1)
  }
})

test('AC-OMNI-008: pending, uncertain and failed execution never look successful', () => {
  for (const status of ['committed', 'noop', 'unverified', 'pending', 'cancelled', 'failed', 'rejected']) {
    const expected = status === 'committed' || status === 'noop' ? 'success' : 'failed'
    const receipt = { ok: true, status, reason: 'private-error' }
    const bridge = mapBridgeReceipt(receipt, t)
    const local = mapSubmitResult({ ok: true, resolution: { status: 'resolved' }, dispatch: receipt }, {}, t)
    assert.equal(bridge.status, expected, status)
    assert.equal(local.status, expected, status)
    assert.doesNotMatch(bridge.message, /private-error/)
    if (status === 'pending' || status === 'unverified') {
      assert.equal(bridge.message, 'multimodal.checkOutcome')
      assert.equal(local.message, bridge.message)
    }
  }
  assert.equal(mapBridgeReceipt({ ok: false, status: 'committed' }, t).status, 'failed')
})

test('AC-OMNI3-006: only visible confirmation fields are allowed, and the actual bound target is verified privately', async (ctx) => {
  const { previewCommand } = await importTranspiledTsProject(root, 'src/multimodal/voice-preview.ts', [
    'src/multimodal/actions.ts', 'src/multimodal/voice-targets.ts', 'src/model-pick.ts', 'src/reasoning-effort.ts', 'src/shared-models.ts', 'src/claude-chat-types.ts',
  ])
  const project = { id: 'private-project', name: '项目甲', path: '/private/fixture' }
  const threads = ['private-first', 'private-second'].map(id => ({ id, projectId: project.id, title: '周报' }))
  const snapshot = { visibleObjects: [{ id: 'first', entity: { type: 'thread', id: threads[0].id }, state: { index: 3 } }] }
  const describe = (actionId, params, targetId = 'first') =>
    previewCommand({ kind: 'domain', actionId, targetId, params }, project, threads, [project], [], snapshot,
      (key, vars) => JSON.stringify([key, vars]))
  const threadId = threads[0].id
  const archive = await describe('thread.archive', { threadId })
  assert.match(archive.message, /周报 · #3/)
  assert.doesNotMatch(archive.message, /private|threadId/)
  assert.ok((await describe('thread.archive', { threadId: threads[1].id })).error)
  assert.ok((await describe('thread.archive', { threadId, notify: true })).error)
  delete snapshot.visibleObjects[0].state.index
  assert.ok((await describe('thread.archive', { threadId })).error)
  const original = globalThis.window
  ctx.after(() => { if (original === undefined) delete globalThis.window; else globalThis.window = original })
  const { buildAgentMcpApprovalVersions } = await importTranspiledTsProject(root, 'electron/agent-mode-settings-store.ts', ['src/reasoning-effort.ts', 'src/mcp-connections.ts', 'electron/mcp-secrets.ts'])
  const server = { name: 'repo-pro', command: '/private/repo', args: ['--fixed'], enabled: false, cwd: '', url: '',
    env: { WORKSPACE: 'secret-env' }, headers: { Authorization: 'secret-header' } }
  const settings = { mcpServers: [server], mcpServerOverrides: {}, mcpToolPolicies: {} }
  let reads = 0
  globalThis.window = { desktop: {
    getAgentModeSettings: async (dir) => {
      reads++
      return { ok: true, settings, mcpServerVersions: buildAgentMcpApprovalVersions(dir, settings) }
    },
    saveAgentModeSettings: () => { throw new Error('preview must not write') },
  } }
  const params = { serverName: 'repo', enabled: true }
  assert.ok((await describe('mcp.toggle', { ...params, privateFlag: true })).error)
  assert.equal(reads, 0)
  const start = await describe('mcp.toggle', params)
  assert.match(start.message, /confirmEnable.*repo-pro.*项目甲/)
  assert.doesNotMatch(start.message, /private|fixed|secret/)
  assert.doesNotMatch(start.key, /private\/repo|fixed|secret-env|secret-header/)
  assert.notEqual(start.key, (await describe('mcp.toggle', { ...params, serverName: 'repo-pro' })).key)
  assert.notEqual(start.key, (await describe('mcp.toggle', params, 'another')).key)
  server.args.push('--changed')
  assert.notEqual(start.key, (await describe('mcp.toggle', params)).key)
  assert.match((await describe('mcp.toggle', { ...params, enabled: false })).message, /confirmDisable.*repo-pro/)
  globalThis.window.desktop.getAgentModeSettings = async () => ({ ok: true, settings })
  assert.ok((await describe('mcp.toggle', params)).error)
  assert.deepEqual(bridgeOptions.confirmationKeys, {
    'model.switch': ['modelName'], 'skill.run': ['skillName'], 'mcp.toggle': ['serverName', 'enabled'],
  })
})
