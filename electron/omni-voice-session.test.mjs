import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { buildCatalog } from '../scripts/omni/catalog.mjs'
import { publicDeclarations } from '../scripts/omni/catalog-data.mjs'
import { createOmniDiscovery } from './omni-discovery.mjs'
import { manualControls, manualRoutes, navigationRoutes } from '../src/multimodal/catalog-routes.mjs'
import {
  buildActionPayload, buildCommandEnvelope, createConfirmationGrant, createInteractionSnapshot, dispatchCommand,
} from '@xue160709/omni-ui-core/advanced'
import { importTranspiledTsProject } from './omni-audit-utils.mjs'

const root = resolve(import.meta.dirname, '..')
const { VoiceCommandSession } = await importTranspiledTsProject(root, 'src/multimodal/voice-session.ts',
  ['config', 'ai-bridge', 'actions', 'workspace-commands', 'voice-selection', 'voice-routing', 'voice-targets', 'voice-result',
    '../model-pick', '../reasoning-effort', '../shared-models', '../claude-chat-types'].map(name => 'src/multimodal/' + name + '.ts')
    .concat('src/multimodal/catalog-routes.mjs'))
const actions = await importTranspiledTsProject(root, 'src/multimodal/actions.ts')
const library = { actionId: 'app.navigate', params: { view: 'library' } }

// Real renderer session, configured actions and Core dispatch. The directory,
// IPC endpoints and business writes use isolated fixtures.
function fixture(t, lookup = () => library, activeViewId = 'home') {
  const writes = [], receipts = [], lookups = [], chats = [], fallbacks = []
  const previous = globalThis.window
  let turn, revision = 1, scope = 'original', backend = 'fixture', cssChanged = false
  let focus = { selectedObjectIds: [] }
  globalThis.window = { desktop: { async sendVoiceCommandResult(result) { receipts.push(result) } } }
  const threads = ['日报', '早会', '周报'].map((title, i) => ({ title, id: 'thread-' + i, projectId: 'p' }))
  const actionSpecs = Object.fromEntries(Object.values(actions).filter(a => a.id).map(a => [a.id, {
    ...a, execute(params) { writes.push({ actionId: a.id, params }); return { status: 'changed' } },
  }]))
  const source = createInteractionSnapshot({
    page: { id: 'root', type: 'page', role: 'page', title: '首页', state: {
      activeProjectId: 'p', activeViewId, activeThreadId: threads[0].id,
    } },
    visibleObjects: threads.map(({ title, id, projectId }, i) => ({
      id: 'row-' + i, type: 'group', role: 'list_item', label: title, entity: { type: 'thread', id },
      state: { index: i + 1, projectId, disabled: i === 1 },
    })), stateVersion: 1, actionSpecs,
  })
  const api = {
    getSnapshot() { return { ...source, voiceRevision: revision, unifiedFocus: { ...source.unifiedFocus, ...focus } } },
    getTurn() { return turn },
    getActiveTurn() { return turn },
    cancelTurn() { turn = undefined },
    recordEvent() {
      // A CSS focus/hover change doesn't produce a DOM mutation. Like the SDK,
      // invalidate the cached visible control set at the next input event.
      if (cssChanged) revision++
      cssChanged = false
    },
    async resolveText(text) { fallbacks.push(text); return { resolution: { status: 'unsupported' }, snapshot: this.getSnapshot() } },
    async dispatchResolution(resolution) {
      const { actionId, targetId, provenance, utterance } = resolution
      const snapshot = this.getSnapshot()
      const { type, ...params } = buildActionPayload(snapshot, { actionId, targetId, candidate: resolution, utterance })
      const command = buildCommandEnvelope({ commandId: 'command-' + provenance.turnId, kind: 'domain', actionId,
        targetId, params, turnId: provenance.turnId, anchor: provenance.anchor, source: provenance.source })
      const dispatch = await dispatchCommand(snapshot, command, { candidate: resolution, utterance })
      if (dispatch.validation?.code === 'confirmation_required') turn = { id: command.turnId, pendingCommand: command }
      return { resolution, dispatch, ok: dispatch.ok, pendingCommand: turn?.pendingCommand }
    },
    async confirmTurn(turnId, options) {
      assert.equal(turnId, turn.id)
      assert.equal(options.confirmedBy, 'gui')
      assert.ok(options.expiresAt > Date.now())
      const command = turn.pendingCommand
      turn = undefined
      const confirmation = createConfirmationGrant(command, { confirmedBy: 'gui' })
      return dispatchCommand(this.getSnapshot(), command, { confirmation })
    },
  }
  const session = new VoiceCommandSession(() => ({
    api, contextToken: scope, liveBackend: () => backend, t: key => key,
    projects: [{ id: 'p', name: '示例项目' }], threads,
    async submitChat(text) { chats.push(text); return true },
    async resolveNavigation(text, input) { lookups.push({ text, ...input }); return lookup(text, input) },
    async preview(command) { return { key: JSON.stringify(command.params), message: '确认归档？' } },
  }))
  t.after(() => {
    session.dispose()
    if (previous === undefined) delete globalThis.window
    else globalThis.window = previous
  })
  let sequence = 0
  async function submit(utterance, options) {
    await session.submit({ id: 'id-' + ++sequence, source: 'voice-window', mode: 'command', utterance, ...options })
    return receipts.at(-1)
  }
  return {
    writes, receipts, lookups, chats, fallbacks, session, submit,
    invalidateView() { revision++ },
    revealControls() { cssChanged = true },
    replaceContext() { scope = 'replaced' },
    replaceBackend() { backend = 'other' },
    select(selectedObjectIds, objectId) { focus = { selectedObjectIds, semanticFocus: objectId ? { objectId } : undefined } },
    hideDuplicate() { threads.push({ title: '日报', id: 'hidden', projectId: 'p' }) },
    changePendingTarget() { turn.pendingCommand = { ...turn.pendingCommand, targetId: 'row-2' } },
  }
}

test('AC-05: capture includes newly revealed controls and still rejects changes after recording starts', async t => {
  const host = fixture(t)
  host.revealControls()
  assert.ok(host.session.capture('before'))
  assert.equal((await host.submit('打开资料库', { captureId: 'before' })).status, 'success')
  assert.equal(host.writes.length, 1)
  assert.ok(host.session.capture('during'))
  host.revealControls()
  const expired = await host.submit('打开资料库', { captureId: 'during' })
  assert.equal(expired.status, 'failed')
  assert.equal(expired.message, 'multimodal.voiceOriginExpired')
  assert.equal(host.writes.length, 1)
})

test('AC-03/04: only navigation reaches the directory and only the approved command is dispatched', async t => {
  const host = fixture(t)
  assert.equal((await host.submit('带我去资料库')).status, 'success')
  assert.equal(host.lookups.length, 1)
  assert.equal(host.lookups[0].requestId, 'id-1')
  assert.equal(host.lookups[0].recorded, false)
  assert.equal(host.writes[0].actionId, 'app.navigate')
  assert.equal(host.writes[0].params.view, 'library')
  for (const text of ['先别打开设置', '打开设置然后发送消息', '搜索支持哪些范围', '发送是什么意思', '把日报放在第二位']) {
    assert.equal((await host.submit(text)).status, 'unsupported', text)
  }
  assert.equal(host.writes.length, 1)
  assert.equal((await host.submit('在文件里搜索「打开设置」')).status, 'success')
  assert.equal(host.writes[1].actionId, 'search.open')
  assert.equal(host.writes[1].params.query, '打开设置')
  assert.equal(host.writes[1].params.scope, 'files')
  assert.equal((await host.submit('输入「打开设置」')).status, 'success')
  assert.equal(host.writes[2].actionId, 'composer.setText')
  assert.equal(host.writes[2].params.text, '打开设置')
  assert.equal((await host.submit('打开设置', { mode: 'chat' })).status, 'success')
  assert.deepEqual(host.chats, ['打开设置'])
  // The question was allowed to look up a description, never an action.
  assert.deepEqual(host.lookups.map(call => call.utterance), ['带我去资料库', '搜索支持哪些范围'])
  assert.equal(host.writes.length, 3)
})

test('AC-03: descriptions are inert, never replayed as navigation or user content', async t => {
  const host = fixture(t, () => ({ purpose: '查看资料分组和文档。' }))
  const answer = await host.submit('资料库页面有什么用？')
  assert.equal(answer.status, 'success')
  assert.equal(answer.message, '查看资料分组和文档。')
  assert.equal((await host.submit('打开资料库')).status, 'unsupported')
  assert.equal(host.writes.length, 0)
  assert.deepEqual(host.chats, [])
})

function directoryFixture(t, activeViewId) {
  const directory = mkdtempSync(resolve(tmpdir(), 'agentos-omni-session-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  buildCatalog(directory)
  const host = createOmniDiscovery(directory)
  return fixture(t, async (_, input) => {
    const match = await host.resolve(input.utterance, input.recorded)
    if (match === null) return 'blocked'
    if (typeof match !== 'string') return match
    const route = navigationRoutes.find(item => item.id === match)
    return { actionId: route.action, params: { ...route.params } }
  }, activeViewId)
}

test('AC-03: every public capability can be explained without issuing a command or a search', async t => {
  const host = directoryFixture(t)
  for (const feature of publicDeclarations().filter(row => row.kind === 'Capability')) {
    const question = feature.label + '有什么用？'
    const result = await host.submit(question, { mode: 'auto' })
    assert.equal(result.message, feature.detailRows[0].purpose, question)
    assert.equal(result.status, 'success')
  }
  assert.match((await host.submit('全局搜索支持哪些范围')).message, /可搜索对话/)
  assert.deepEqual([host.fallbacks, host.writes, host.chats], [[], [], []])
  for (const input of ['全局搜索：支持哪些范围', '在记忆里搜索「全局搜索支持哪些范围」']) {
    assert.equal((await host.submit(input)).status, 'success')
  }
  assert.deepEqual(host.writes.map(item => item.params.query), ['支持哪些范围', '全局搜索支持哪些范围'])
})

test('AC-03: settings returns are local page commands, including typed and Live input', async t => {
  const host = fixture(t, () => undefined, 'settings')
  for (const text of ['返回应用。', '返回到应用', '回到应用', '退出设置', '关闭设置', 'Back to app']) {
    const result = await host.submit(text, { mode: 'auto' })
    assert.equal(result.status, 'success', text)
    assert.equal(host.writes.at(-1).actionId, 'settings.leave')
  }
  host.session.captureLive('live-return')
  assert.equal((await host.submit('返回应用。', { live: true, captureId: 'live-return' })).status, 'success')
  assert.equal(host.writes.length, 7)
  assert.deepEqual([host.chats, host.fallbacks], [[], []])
  for (const text of ['先别返回应用', '不要关闭设置', '如何返回应用', '返回应用然后删除对话']) {
    await host.submit(text)
    assert.equal(host.writes.length, 7, text)
  }
  await host.submit('返回应用', { mode: 'chat' })
  assert.deepEqual(host.chats, ['返回应用'])
  assert.equal(host.writes.length, 7)
})

test('AC-03: returning from outside settings never changes the current page or starts a model', async t => {
  const host = directoryFixture(t, 'home')
  const result = await host.submit('返回应用。', { mode: 'auto' })
  assert.equal(result.status, 'unsupported')
  assert.equal(result.message, 'multimodal.navigationUnavailable')
  assert.deepEqual([host.writes, host.fallbacks, host.chats], [[], [], []])
})

for (const view of ['home', 'settings']) {
  test('AC-03: each reviewed bilingual navigation name dispatches once from ' + view, async t => {
    const host = directoryFixture(t, view)
    for (const route of navigationRoutes) {
      if ((route.action === 'settings.leave') !== (view === 'settings')) continue
      for (const term of [route.label, ...route.aliases]) {
        const prefix = ['sidebar.set', 'settings.leave'].includes(route.action) ? '' : /\p{Script=Han}/u.test(term) ? '打开' : 'open '
        const before = host.writes.length
        const result = await host.submit(prefix + term, { mode: 'auto' })
        assert.equal(result.status, 'success', term)
        assert.equal(host.writes.length, before + 1, term)
        assert.equal(host.writes.at(-1).actionId, route.action, term)
        assert.deepEqual({ ...host.writes.at(-1).params }, { type: route.action, ...route.params }, term)
      }
    }
    assert.deepEqual(host.fallbacks, [])
    assert.deepEqual(host.chats, [])
  })
}

test('AC-03/04: manual-only pages, literal fragments and repeated names never become auto tasks', async t => {
  const host = directoryFixture(t)
  for (const text of ['打开微信设置页面', '打开微信聊天窗口', '打开“资料库”页面', '打开资料裤资料裤页面',
    '打开资料裤，资料裤页面', '打开“资料库”这个页面', '请带我去「资料库」的界面', 'open “library” page']) {
    assert.equal((await host.submit(text, { mode: 'auto' })).status, 'unsupported', text)
  }
  assert.deepEqual([host.fallbacks, host.writes, host.chats], [[], [], []])
  for (const text of ['可以带我去记忆中心吗', '能不能帮我打开资料库吗？', '请你调出搜索框好吗']) {
    assert.equal((await host.submit(text, { mode: 'auto' })).status, 'success', text)
  }
  assert.deepEqual(host.writes.map(item => item.params.view ?? item.params.scope), ['memory', 'library', 'all'])
  assert.deepEqual(host.chats, [])
})

test('AC-04: manual entries stay local after normalization even without a directory, preserving explicit payloads', async t => {
  const host = fixture(t, () => undefined)
  const items = [...manualRoutes.map(item => item.label), ...Object.values(manualControls)]
  for (const mode of ['command', 'auto']) {
    for (const text of [...items.map(label => '打开' + label), '把微信设置打开', '打开微信设置页面？',
      '帮我打开微信设置好不好', '打开微信设置的页面', '把微信聊天打开', '切换到微信聊天窗口', '新建群聊']) {
      const result = await host.submit(text, { mode })
      assert.equal(result.status, 'unsupported', text)
      assert.equal(result.message, 'multimodal.manualNavigation', text)
    }
  }
  assert.deepEqual([host.lookups, host.fallbacks, host.writes, host.chats], [[], [], [], []])
  for (const text of ['输入「打开微信设置」', '在记忆里搜索「打开微信设置」']) {
    assert.equal((await host.submit(text, { mode: 'auto' })).status, 'success', text)
  }
  assert.deepEqual(host.writes.map(r => r.params.text ?? r.params.query), ['打开微信设置', '打开微信设置'])
  for (const [utterance, mode] of [['打开微信设置', 'chat'], ['打开微信', 'auto']]) {
    assert.equal((await host.submit(utterance, { mode })).status, 'success')
  }
  assert.deepEqual(host.chats, ['打开微信设置', '打开微信'])
})

test('AC-04: do not send unresolved quoted or repeated navigation fragments to the model', async t => {
  const host = fixture(t, () => undefined)
  for (const text of ['打开“资料裤”', '进入「网站连接」', '打开资料裤资料裤', 'go to library library']) {
    assert.equal((await host.submit(text)).status, 'unsupported', text)
  }
  assert.deepEqual(host.fallbacks, [])
  assert.deepEqual(host.writes, [])
  assert.deepEqual(host.chats, [])
  assert.equal((await host.submit('打开「日报」对话')).status, 'success')
  assert.equal(host.writes.length, 1)
})

test('AC-03/04: blocked and overreaching directory results cannot fall through to a local command', async t => {
  let result
  const host = fixture(t, () => result)
  for (result of ['blocked', { actionId: 'thread.new' }, { actionId: 'composer.send', params: { text: 'draft' } },
    { actionId: 'search.open', params: { query: 'injected' } }, { actionId: 'settings.open', params: { category: 'weixin' } },
    { actionId: 'agent-status.open', params: { refresh: true } }]) {
    assert.equal((await host.submit('打开设置')).status, 'unsupported')
  }
  assert.equal(host.writes.length, 0)
  result = undefined
  assert.equal((await host.submit('打开设置')).status, 'success')
  assert.equal(host.writes[0].actionId, 'settings.open')
})

test('AC-05: a stale or duplicate final cannot replace a newer capture or execute twice', async t => {
  const host = fixture(t)
  assert.ok(host.session.capture('old'))
  assert.ok(host.session.capture('new'))
  assert.equal((await host.submit('打开资料库', { captureId: 'old' })).status, 'failed')
  assert.equal((await host.submit('打开资料库', { captureId: 'new' })).status, 'success')
  assert.equal((await host.submit('打开资料库', { captureId: 'new' })).status, 'failed')
  assert.equal(host.lookups.length, 1)
  assert.equal(host.lookups[0].recorded, true)
  assert.equal(host.writes.length, 1)
})

for (const change of ['replaceContext', 'invalidateView', 'replaceBackend', 'cancel']) {
  test('AC-05: delayed directory response is discarded on ' + change, async t => {
    const deferred = Promise.withResolvers()
    const host = fixture(t, () => deferred.promise)
    const live = change === 'replaceBackend'
    if (live) assert.ok(host.session.captureLive('capture'))
    else if (change === 'invalidateView') assert.ok(host.session.capture('capture'))
    const operation = host.submit('打开资料库', { live, captureId: live || change === 'invalidateView' ? 'capture' : undefined })
    assert.equal(host.lookups.length, 1)
    if (change === 'cancel') await host.session.respond({ id: 'id-1', action: 'cancel' })
    else host[change]()
    deferred.resolve(library)
    assert.equal((await operation).status, 'failed')
    assert.equal(host.receipts.length, 1)
    assert.equal(host.writes.length + host.chats.length, 0)
  })
}

test('AC-05: disabled and malformed ordinals cannot be reinterpreted as another item', async t => {
  const host = fixture(t, () => undefined)
  for (const phrase of ['打开第二条对话', '打开第十十条对话', '打开第二十二十条对话', '打开第零条对话',
    '打开thread-0对话', '打开「第三条」对话', '打开「周」对话']) {
    assert.equal((await host.submit(phrase)).status, 'unsupported', phrase)
  }
  assert.equal(host.writes.length, 0)
  assert.equal((await host.submit('打开第三条对话')).status, 'success')
  assert.equal(host.writes[0].params.threadId, 'thread-2')
})

test('AC-05: hidden rows prevent a false unique match and an incorrect last row', async t => {
  const host = fixture(t, () => undefined)
  host.hideDuplicate()
  for (const text of ['打开日报对话', '归档日报对话', '打开最后一个对话', '打开第一条对话']) {
    assert.equal((await host.submit(text)).status, 'unsupported', text)
  }
  assert.equal(host.writes.length, 0)
  assert.equal((await host.submit('打开周报对话')).status, 'success')
  assert.equal(host.writes[0].params.threadId, 'thread-2')
  assert.equal((await host.submit('打开本页第一条对话')).status, 'success')
  assert.equal(host.writes[1].params.threadId, 'thread-0')
})

test('AC-05: “归档这个” requires one focus or selection and expires when the selection changes', async t => {
  const host = fixture(t)
  for (const [selected, focus] of [[[]], [['row-0', 'row-2']], [['row-0'], 'row-2'], [['row-1']], [['missing']]]) {
    host.select(selected, focus)
    assert.equal((await host.submit('归档这个')).status, 'unsupported')
  }
  host.select(['row-2'])
  const previous = await host.submit('归档这个')
  assert.equal(previous.status, 'needs_confirmation')
  host.select(['row-0'])
  await host.session.respond({ id: previous.id, action: 'confirm' })
  assert.equal(host.receipts.at(-1).status, 'failed')
  assert.equal(host.writes.length, 0)
  host.select([], 'row-2')
  assert.equal((await host.submit('归档所选')).status, 'unsupported')
  const next = await host.submit('归档这个')
  assert.equal(next.status, 'needs_confirmation')
  await host.session.respond({ id: next.id, action: 'confirm' })
  assert.equal(host.receipts.at(-1).status, 'success')
  assert.equal(host.writes.length, 1)
  assert.equal(host.writes[0].params.threadId, 'thread-2')
})

test('AC-05: re-read the pending command before approval, cancel and replay write nothing', async t => {
  const host = fixture(t)
  const confirm = id => host.session.respond({ id, action: 'confirm', step: 0 })
  const staged = async () => {
    const result = await host.submit('归档日报对话')
    assert.equal(result.status, 'needs_confirmation')
    return result.id
  }
  const changed = await staged()
  host.changePendingTarget()
  await confirm(changed)
  assert.equal(host.receipts.at(-1).status, 'failed')
  const cancelled = await staged()
  await host.session.respond({ id: cancelled, action: 'cancel' })
  await confirm(cancelled)
  assert.equal(host.writes.length, 0)
  const valid = await staged()
  await Promise.all([confirm(valid), confirm(valid)])
  assert.equal(host.receipts.at(-1).status, 'success')
  assert.equal(host.writes.length, 1)
  assert.equal(host.writes[0].params.threadId, 'thread-0')
})

test('AC-05: adding a thread noun keeps the single pointed row through confirmation and direct pinning', async t => {
  const host = fixture(t, () => undefined)
  for (const [selected, focus] of [[['row-2'], 'row-2'], [['row-2']], [[], 'row-2']]) {
    host.select(selected, focus)
    for (const text of ['归档这个', '归档这个对话', '归档这条对话', '把这一个会话归档', 'archive this thread', '关闭这条聊天']) {
      const before = host.writes.length
      const pending = await host.submit(text)
      assert.equal(pending.status, 'needs_confirmation', text)
      assert.equal(host.writes.length, before)
      await host.session.respond({ id: pending.id, action: 'confirm' })
      assert.equal(host.receipts.at(-1).status, 'success', text)
      assert.equal(host.writes.length, before + 1)
      assert.equal(host.writes.at(-1).actionId, 'thread.archive', text)
      assert.equal(host.writes.at(-1).params.threadId, 'thread-2', text)
    }
    for (const [text, pinned] of [['置顶这个对话', true], ['取消置顶这条会话', false], ['把这个对话取消置顶', false],
      ['pin this thread', true], ['unpin this chat', false], ['取消这个对话置顶', false]]) {
      const before = host.writes.length
      assert.equal((await host.submit(text)).status, 'success', text)
      assert.equal(host.writes.length, before + 1)
      assert.equal(host.writes.at(-1).actionId, 'thread.pin', text)
      assert.deepEqual(host.writes.at(-1).params, { type: 'thread.pin', threadId: 'thread-2', pinned }, text)
    }
  }
  assert.deepEqual(host.fallbacks, [])
})

test('AC-05: a stale, disabled, multiple or conflicting pointer cannot fall back to the active thread', async t => {
  const host = fixture(t, () => undefined)
  for (const [selected, focus] of [[['row-2'], 'row-0'], [['row-1']], [['missing']], [['row-2', 'row-0']], [[], 'missing'], [[], 'row-1']]) {
    host.select(selected, focus)
    for (const text of ['归档这条对话', 'archive this thread', '置顶这个对话', '把这条会话取消置顶', 'pin this chat', 'unpin this thread']) {
      assert.equal((await host.submit(text)).status, 'unsupported', text)
    }
  }
  host.select(['row-2'])
  assert.ok(host.session.capture('record'))
  host.select([])
  assert.equal((await host.submit('置顶这个对话', { captureId: 'record' })).status, 'failed')
  host.select([], 'row-2')
  assert.ok(host.session.capture('focus'))
  host.select([], 'row-0')
  assert.equal((await host.submit('置顶这个对话', { captureId: 'focus' })).status, 'failed')
  host.select(['row-2'])
  const pending = await host.submit('归档这个对话')
  assert.equal(pending.status, 'needs_confirmation')
  host.select(['row-0'])
  await host.session.respond({ id: pending.id, action: 'confirm' })
  assert.equal(host.receipts.at(-1).status, 'failed')
  assert.deepEqual(host.writes, [])
  assert.deepEqual(host.fallbacks, [])
})

test('AC-05: current keeps its literal meaning, and a noun may use the active thread only without a pointer', async t => {
  const host = fixture(t, () => undefined)
  host.select(['row-2'], 'row-2')
  for (const text of ['置顶当前对话', 'unpin current thread', '置顶「日报」对话']) {
    assert.equal((await host.submit(text)).status, 'success', text)
    assert.equal(host.writes.at(-1).params.threadId, 'thread-0')
  }
  host.select([])
  for (const text of ['置顶这条对话', 'pin this thread', '把这个对话取消置顶']) {
    assert.equal((await host.submit(text)).status, 'success', text)
    assert.equal(host.writes.at(-1).params.threadId, 'thread-0')
  }
  for (const text of ['归档这个', '归档所选对话', '归档选中的对话']) {
    assert.equal((await host.submit(text)).status, 'unsupported', text)
  }
  assert.equal(host.writes.length, 6)
})

test('AC-05: an explicitly named thread cannot be reinterpreted as a pronoun', async t => {
  const host = fixture(t, () => undefined)
  host.select(['row-2'], 'row-2')
  for (const text of ['归档「这个」对话', '归档名叫这个的对话', '置顶叫当前的对话', '取消置顶名叫这条的会话']) {
    assert.equal((await host.submit(text)).status, 'unsupported', text)
  }
  assert.equal(host.writes.length, 0)
  assert.equal((await host.submit('置顶名叫日报的对话')).status, 'success')
  assert.equal(host.writes.length, 1)
  assert.equal(host.writes[0].params.threadId, 'thread-0')
  assert.deepEqual(host.fallbacks, [])
})
