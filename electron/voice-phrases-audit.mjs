/**
 * Replay real utterance routing, target resolution, fusion, schema/confirmation
 * and previews. The executor, chat, mic and provider are deliberately offline.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  adaptLegacyIntentResolver, buildActionPayload, buildCommandEnvelope, createConfiguredRuleResolver,
  createInteractionSnapshot, createInteractionTurn, createSnapshotAnchor, dispatchCommand,
  resolveInteractionTurn, ruleResolver, transitionTurn,
} from '@xue160709/omni-ui-core/advanced'
import { createTranslator, importTranspiledTsProject, readJson } from './omni-audit-utils.mjs'
import { auditVoiceCommandBdd } from './voice-command-bdd-audit.mjs'
import { everydayPhrases, bddActions } from './voice-phrases.mjs'

const projects = [{ id: 'p1', name: '项目甲', path: '/fixture/a' }, { id: 'p2', name: '星河', path: '/fixture/b' }]
const threads = ['早会', '日报', '周报', '周报', '销售周报'].map((title, index) => ({
  title, projectId: 'p1', id: 't' + (index + 1),
}))
const skills = ['日报增强', '日报', '周会纪要'].map((title, index) => ({
  title, command: 'run-' + index, path: '/fixture/' + title, scope: 'project', kind: 'skill',
}))
const mcpServers = ['repo-pro', 'repo', 'git-west', 'git-east'].map((name) => ({ name, enabled: true }))
const providers = [
  { id: 'a', name: 'MiniMax', model: 'MiniMax-M2', defaultSonnetModel: 'MiniMax-M3', defaultHaikuModel: 'MiniMax-M3-fast' },
  { id: 'b', name: '星火', model: 'Example-2', defaultSonnetModel: 'Example-3' },
  { id: 'c', name: '新星', model: 'Example-2' },
].map((item) => ({ ...item, hasStoredCredential: true, apiKey: '', authToken: '' }))

function entity(type, id, label, index, projectId) {
  return { id: 'agentos.' + type + '.' + id, type: 'group', role: type === 'task-card' ? 'card' : 'list_item',
    label, entity: { type, id }, state: { index, active: id === 'p1' || id === 't2', projectId } }
}

async function fixture(root) {
  const { buildAgentMcpApprovalVersions, normalizeAgentMcpServers } = await importTranspiledTsProject(root, 'electron/agent-mode-settings-store.ts', ['src/reasoning-effort.ts', 'src/mcp-connections.ts', 'electron/mcp-secrets.ts'])
  const settings = { mcpServers: normalizeAgentMcpServers(mcpServers), mcpServerOverrides: {}, mcpToolPolicies: {} }
  const load = (entry, deps = []) => importTranspiledTsProject(root, 'src/multimodal/' + entry + '.ts',
    deps.map((dep) => 'src/multimodal/' + dep + (dep.endsWith('.mjs') ? '' : '.ts')))
  const { VoiceCommandSession } = await load('voice-session', ['config', 'ai-bridge', 'catalog-routes.mjs', 'workspace-commands', 'voice-selection',
    'voice-routing', 'voice-targets', 'actions', 'voice-result', '../model-pick', '../reasoning-effort', '../shared-models', '../claude-chat-types'])
  const { previewCommand } = await load('voice-preview', ['actions', 'voice-targets', '../model-pick', '../reasoning-effort', '../shared-models', '../claude-chat-types'])
  const { agentOsMultimodalConfig: config } = await load('config', ['actions', 'catalog-routes.mjs'])
  const actions = await load('actions')
  const t = createTranslator(readJson(root, 'src/locales/zh.json'))
  const resolvers = [createConfiguredRuleResolver({ rules: config.rules }), ruleResolver].map(adaptLegacyIntentResolver)

  const actionSpecs = Object.fromEntries(Object.values(actions).filter((spec) => spec.id).map((spec) => [
    spec.id, { ...spec, execute: () => ({ status: 'changed' }) },
  ]))
  const snapshot = createInteractionSnapshot({
    page: { id: 'agentos.page.home', type: 'page', role: 'page', label: '对话', title: '对话',
      state: { activeProjectId: 'p1', activeThreadId: 't2', activeViewId: 'home' } },
    visibleObjects: [
      ...projects.map(({ id, name }, i) => entity('project', id, name, i + 1)),
      ...threads.map(({ id, title, projectId }, i) => entity('thread', id, title, i + 1, projectId)),
      entity('task-card', 'weekly', '进度', 1, 'p1'),
    ],
    actionSpecs, stateVersion: 1,
  })
  async function replay({ id, utterance }) {
    let turn, command, preview, receipt, forwarded
    const api = {
      getSnapshot: () => snapshot,
      recordEvent() {},
      getTurn: () => turn,
      getActiveTurn: () => turn,
      cancelTurn() { turn = undefined },
      async resolveText(text) {
        turn = transitionTurn(createInteractionTurn({
          id, source: 'text', input: { kind: 'text', text, receivedAt: Date.now() }, anchor: createSnapshotAnchor(snapshot),
        }), { type: 'resolution.started', status: 'resolving' })
        const bundle = await resolveInteractionTurn({ turn, snapshot, contextEpoch: snapshot.contextEpoch, resolvers, mode: 'rule-first' })
        // Replay against the public Core fusion result. Electron covers React's real provider.
        const { fusion, turnId, anchor, resolverIds, completedAt } = bundle
        const provenance = { turnId, anchor, resolvedAt: completedAt, source: { modality: 'text', resolverIds, modelGenerated: false } }
        if (fusion.status === 'needs_clarification') turn = { ...turn, clarification: { candidates: fusion.candidates } }
        const decision = fusion.status === 'ready' ? fusion.decision : undefined
        return { snapshot, resolution: {
          status: decision ? 'resolved' : fusion.status, utterance: text, provenance, confidence: decision?.score ?? 0,
          targetId: decision?.targetId, actionId: decision?.actionId, primitiveAction: decision?.primitiveAction, params: decision?.params,
        } }
      },
      async dispatchResolution(resolution) {
        const { actionId, targetId, provenance } = resolution
        const { type, ...params } = buildActionPayload(snapshot, { actionId, targetId, candidate: resolution, utterance })
        command = buildCommandEnvelope({
          commandId: 'cmd-' + id, kind: 'domain', actionId, targetId, params,
          turnId: provenance.turnId, anchor: provenance.anchor, source: provenance.source,
        })
        const dispatch = await dispatchCommand(snapshot, command, { candidate: resolution, utterance })
        const pendingCommand = dispatch.validation?.code === 'confirmation_required' ? command : undefined
        return { resolution, dispatch, validation: dispatch.validation, ok: dispatch.ok, pendingCommand }
      },
    }
    globalThis.window = {
      desktop: {
        async sendVoiceCommandResult(result) { receipt = result },
        async getAgentModeSettings(dir) { return { ok: true, settings, mcpServerVersions: buildAgentMcpApprovalVersions(dir, settings) } },
        async listAgentContext() { return { ok: true, skills } },
        async saveAgentModeSettings() { throw new Error('No real business writes during replay') },
      },
      claudeChat: { async getSettings() { return { settings: { providers }, env: {} } } },
    }
    const session = new VoiceCommandSession(() => ({
      api, t, projects, threads,
      async preview(pending) {
        preview = await previewCommand(pending, projects[0], threads, projects, skills, snapshot, t)
        return preview
      },
      async submitChat(text) { forwarded = text; return true },
    }))
    await session.submit({ id, utterance, mode: 'auto' })
    session.dispose()
    if (!receipt) throw new Error('Missing result for ' + id)
    const { status, message, candidates } = receipt
    let actual = 'error ' + message
    if (forwarded !== undefined) {
      if (forwarded !== utterance.trim()) throw new Error('Changed chat payload for ' + id)
      actual = message === t('multimodal.agentTaskSubmitted') ? 'agent_task' : 'answer'
    } else if (status === 'needs_clarification') {
      const labels = candidates.map((item) => item.label.split(' · ').slice(0, 2).join(' '))
      actual = 'choose ' + labels.length + ' ' + [...new Set(labels)].sort().join('/')
    } else if (status === 'needs_confirmation') {
      actual = '? ' + describeCommand(command, snapshot, preview.target)
    } else if (status === 'success') {
      actual = describeCommand(command, snapshot)
    } else {
      const key = ['negative', 'multiple', 'externalRecipient', 'invalidUrl', 'emptyText', 'ambiguousTarget', 'targetMissing',
        'manualNavigation', 'emptySearch', 'ambiguousSearch', 'invalidSearchLength',
        'unrecognized', 'intentUnavailable'].find((name) => message === t('multimodal.' + name, { url: '' }))
      if (key) actual = '! ' + key
      if (preview?.error && /未找到/.test(message)) actual = '! targetMissing'
    }
    return { actual, status, message }
  }
  return replay
}

function describeCommand(command, snapshot, bound) {
  const { targetId, params: p } = command
  // The corpus describes user-visible effects. Check the separate page/row bindings first.
  const pageActions = {
    'thread.archive.current': 'thread.archive', 'thread.pin.current': 'thread.pin', 'project.pin.current': 'project.pin',
    'task-card.create': 'task-card.open', 'task-card.refreshAll': 'task-card.refresh',
  }
  const actionId = pageActions[command.actionId] ?? command.actionId
  if (pageActions[command.actionId] && targetId !== snapshot.page.id) throw new Error('Wrong page target')
  if (Object.values(pageActions).includes(command.actionId) && targetId === snapshot.page.id) throw new Error('Missing row target')
  const target = snapshot.visibleObjects.find((item) => item.id === targetId)?.entity?.id
  const detail = {
    'app.navigate': p.view, 'thread.new': '', 'settings.open': p.category, 'settings.describe': p.topic,
    'project.switch': p.projectId, 'thread.switch': p.threadId, 'thread.archive': bound?.threadId,
    'project.pin': [target ?? p.projectId, p.pinned].join(' '),
    'thread.pin': [target ?? p.threadId, p.pinned].join(' '),
    'search.open': [p.scope, p.query].filter(Boolean).join(' '), 'sidebar.set': p.collapsed,
    'side-panel.open': [p.panel, p.open].join(' '), 'agent-status.open': p.refresh,
    'task-card.open': p.taskCardId ?? 'new', 'task-card.refresh': p.taskCardId ?? 'all',
    'composer.setText': p.text, 'composer.send': p.text ?? '<draft>',
    'system.openUrl': p.url, 'model.switch': bound?.pick?.providerId + '/' + bound?.pick?.anthropicModel,
    'skill.run': bound?.skill?.title, 'mcp.toggle': [bound?.name, bound?.enabled].join(' '),
  }[actionId]
  return detail === '' ? actionId : actionId + ' ' + detail
}

export async function auditVoicePhrases(root = resolve(import.meta.dirname, '..')) {
  const original = await auditVoiceCommandBdd(root)
  if (original.failed) throw new Error('Original BDD routing regressed: ' + JSON.stringify(original.failures))
  const rows = original.results.map(({ id, utterance, expectedRoute }) => ({
    id: 'B' + id, group: '原始 BDD', utterance, expected: expectedRoute === 'command' ? bddActions[id] : expectedRoute,
  }))
  rows.push(...everydayPhrases.map((row, i) => ({ ...row, id: 'P' + (i + 1) })))
  const seen = new Set()
  const replay = await fixture(root)
  const results = []
  const previous = globalThis.window
  try {
    for (const row of rows) {
      if (!row.expected || seen.has(row.utterance)) throw new Error('Missing expected result or duplicate: ' + row.utterance)
      seen.add(row.utterance)
      const response = await replay(row)
      const ok = row.expected === response.actual
      const category = !ok ? '偏差' : row.gap ? '未实现' : response.actual === 'agent_task' ? '任务转交'
        : response.actual === 'answer' ? '问答转交' : response.actual.startsWith('? ') ? '需要确认'
        : response.actual.startsWith('choose ') ? '候选选择' : response.actual.startsWith('! ') ? '安全拒绝' : '本地动作'
      results.push({ ...row, ...response, category, ok })
    }
  } finally {
    if (previous === undefined) delete globalThis.window
    else globalThis.window = previous
  }
  const totals = {}
  for (const row of results) totals[row.category] = (totals[row.category] ?? 0) + 1
  const failures = results.filter((row) => !row.ok)
  return { total: results.length, original: original.caseCount, expanded: everydayPhrases.length, totals, failed: failures.length, failures, results }
}

function markdown(report) {
  const escape = (v) => v.replaceAll('|', '&#124;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '↵').replaceAll('  ', ' &nbsp;')
  return [
    '# 语音口语逐句重放',
    '',
    '运行 `npm run audit:voice-phrases -- --write-report` 在 test-results/voice-reliability 下重新生成。语料为构造样例，不能推算真实用户成功率。',
    '',
    '固定快照中，项目甲 p1 为当前项目，星河 p2 排第二。对话依次为早会 t1、日报 t2（当前）、两条周报 t3 和 t4、销售周报 t5。进度卡的编号是 weekly。',
    '',
    '每句独立重放。使用真实分流、语义规则、omni-ui 融合、参数校验和确认预览。动作终点和聊天提交使用替身，未访问真实模型、系统或麦克风。未实现项只验证不会误触已有操作，未计作能力覆盖。',
    '',
    '**' + report.total + ' 句**，原始 BDD ' + report.original + ' 句，新增 ' + report.expanded + ' 句。' +
      Object.entries(report.totals).map(([key, n]) => key + ' ' + n).join('，') + '。预期偏差 ' + report.failed + ' 句。',
    '',
    '问号代表等待确认，感叹号代表未派发。agent_task 和 answer 只到聊天投递入口。编号 B 来自原有 BDD，P 为扩展样例。',
    '',
    '| 编号 | 场景 | 用户说法 | 预期 | 实际 | 结果 |',
    '| --- | --- | --- | --- | --- | --- |',
    ...report.results.map(({ id, group, utterance, expected, actual, category, gap }) =>
      '| ' + [id, group, utterance, expected, actual, gap ? category + ' · ' + gap : category].map(escape).join(' | ') + ' |'),
    '',
  ].join('\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await auditVoicePhrases()
  if (process.argv.includes('--write-report')) {
    const file = resolve(import.meta.dirname, '../test-results/voice-reliability/voice-phrases-results.md')
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, markdown(report))
  }
  const { results, ...summary } = report
  console.log(JSON.stringify(process.argv.includes('--json') ? report : summary, null, 2))
  if (report.failed) process.exitCode = 1
}
