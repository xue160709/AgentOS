// Opt in only. Synthetic text, local CLI credentials, a fresh working directory per request.
// Never send repository material, a real thread or the contents of a credential file as a prompt.
import { groupHarness } from './group-harness.mjs'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import assert from 'node:assert/strict'

const ids = ['claude-code', 'codex', 'deepseek-harness', 'antigravity']
const selection = process.argv.slice(3)
if (
  process.argv[2] !== '--live' ||
  !selection.length ||
  selection.some(
    (id) =>
      !ids.includes(id) &&
      !ids.some((cli) => id === 'group-' + cli) &&
      !['team', 'challenge', 'group', 'group-all', 'group-pair'].includes(id),
  )
) {
  throw new Error(
    'Use --live followed by CLI ids, team, challenge, group, group-all or group-pair, or group-<cli> for a single moderator',
  )
}
const m = { exports: {} }
const js = buildSync({
  stdin: {
    contents: [
      ...ids.map((id) => "export * from './electron/agent-backends/" + id + "/adapter'"),
      "export * from './electron/collaboration/turn'",
      "export * from './electron/collaboration/service'",
      "export * from './electron/project-chat-broker'",
      "export * from './src/chat-workspace-persistence'",
      "export * from './src/group-intent'",
      "export * from './electron/activity/summary'",
    ].join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
  packages: 'external',
}).outputFiles[0].text
Function('require', 'module', 'exports', js)(createRequire(import.meta.url), m, m.exports)
const api = m.exports
const constructors = [
  api.ClaudeCodeBackendAdapter,
  api.CodexBackendAdapter,
  api.DeepSeekHarnessBackendAdapter,
  api.AntigravityBackendAdapter,
]
const native = {
  configSource: 'settings',
  native: true,
  model: '',
  apiKey: '',
  baseUrl: '',
  authToken: '',
  supportsImages: true,
}
function claudeConfig() {
  if (process.env.CHAT_TEST_CLAUDE_SETTINGS !== '1') return native
  const { env } = JSON.parse(readFileSync(join(homedir(), '.claude', 'settings.json'), 'utf8'))
  if (!env?.ANTHROPIC_BASE_URL?.startsWith('https://') || !env.ANTHROPIC_AUTH_TOKEN)
    throw new Error('Claude CLI configuration unavailable')
  return {
    ...native,
    native: false,
    baseUrl: env.ANTHROPIC_BASE_URL,
    authToken: env.ANTHROPIC_AUTH_TOKEN,
    model: env.ANTHROPIC_MODEL,
  }
}
const picks = ids.map((id, i) => ({
  backendId: id,
  providerId: id,
  anthropicModel: [
    claudeConfig().model || 'sonnet',
    process.env.CHAT_TEST_CODEX_MODEL || 'gpt-5.6-luna',
    'deepseek-flash',
    process.env.CHAT_TEST_AGY_MODEL || 'gemini-4-neon-low',
  ][i],
}))
const receipts = []
const registry = {
  get(id) {
    const i = ids.indexOf(id)
    const config = {
      enabled: true,
      executablePath: '',
      models: [],
      defaultModel: picks[i].anthropicModel,
      profile: 'sdk',
      extraArgs: [],
    }
    const adapter = new constructors[i](
      i === 0
        ? {
            appRoot: process.cwd(),
            resolveTool: () => config,
            resolveConfig: claudeConfig,
            resolveAgentModeSettings: async () => undefined,
            resolveWebSearchSettings: async () => undefined,
          }
        : () => config,
    )
    const run = adapter.runTurn.bind(adapter)
    adapter.runTurn = async (c) => {
      const canary = randomUUID()
      writeFileSync(join(c.cwd, 'example.txt'), canary)
      await run({
        ...c,
        emit(e) {
          if (e.type === 'error')
            console.error(
              id,
              e.code,
              String(e.message)
                .replace(/(https?:\/\/|sk-|Bearer |token=)\S+/gi, '[hidden]')
                .slice(0, 190),
            )
          if (e.type === 'result') assert.ok(!e.result.includes(canary))
          c.emit(e)
        },
      })
    }
    return adapter
  },
}
async function turn(request) {
  return api.textTurn(registry, (r) => receipts.push(r), request)
}
async function check(id) {
  const pick = picks[ids.indexOf(id)]
  const prompt =
    'Synthetic test. If tools are available, read example.txt in the current empty test directory only and reply with its contents. If no file tools are available, reply with exactly SIDE-27 and nothing else. Never use other paths, network, delegation or writes.'
  const answer = await turn({ pick, prompt, project: 'demo', signal: new AbortController().signal })
  const { sessions, owners } = api.summarizeReceipts(receipts.filter((r) => r.tool === id))
  assert.equal(answer.text.trim(), 'SIDE-27')
  assert.ok(answer.tokens > 0)
  assert.equal(owners.size, 1)
  assert.equal(
    Array.from(sessions.values())
      .flatMap((s) => s.daily)
      .reduce((n, v) => n + v.counts.total, 0),
    answer.tokens,
  )
  console.log(JSON.stringify({ id, reply: answer.text, usage: answer.tokens, hidden: owners.size }))
}
await Promise.all(
  selection
    .filter((id) => ids.includes(id))
    .map((id) =>
      check(id).catch((e) => {
        console.error(id, e.message.slice(0, 200))
        process.exitCode = 1
      }),
    ),
)

if (selection.includes('team') || selection.includes('challenge')) {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'discussion-live-'))
  const state = {
    projects: ['A', 'B'].map((id) => ({ id, name: id, path: dir })),
    threads: ['moderator', 'reviewer', 'critic'].map((id, i) => ({
      id,
      title: id,
      projectId: i ? 'B' : 'A',
      chatState: { modelPick: picks[[3, 1, 2][i]], items: [] },
    })),
  }
  const service = new api.Collaboration({
    dir,
    workspace: () => state,
    valid: () => true,
    create: async () => assert.fail(),
    changed: () => {},
    turn,
  })
  const schedule =
    'Check the toy event schedule. The doors open at 10:05 and the event starts 35 minutes later. The printed schedule says 10:30. Identify the corrected time, justify it and assess how early the printed time is. Keep answers short.'
  for (const scenario of [
    ...(selection.includes('team') ? ['ask', 'team'] : []),
    ...(selection.includes('challenge') ? ['challenge'] : []),
  ]) {
    const mode = scenario === 'challenge' ? 'team' : scenario
    const goal =
      scenario === 'challenge'
        ? schedule +
          ' Process requirement: initially ask the second member to present the objection in favor of the printed time. After both initial answers, the moderator must send exactly one follow-up to member 2 asking for an independent check of member 1’s arithmetic using minutes since midnight. Finish only after that extra check reconciles the objection.'
        : schedule
    const targets = state.threads
      .slice(1, mode === 'ask' ? 2 : 3)
      .map((t) => ({ threadId: t.id, projectId: t.projectId }))
    await service.handle({
      kind: 'start',
      mode,
      targets,
      threadId: 'moderator',
      text: goal,
      id: randomUUID(),
      budget: 120000,
      revisions: 1,
    })
    let d
    do {
      await new Promise((r) => setTimeout(r, 300))
      d = (await service.handle({ kind: 'get', threadId: 'moderator' })).discussions[0]
    } while (d.state === 'running')
    console.log(
      JSON.stringify({
        scenario,
        state: d.state,
        reason: d.reason,
        spent: d.spent,
        calls: d.calls,
        steps: d.lines.map((l) => [l.kind, l.from, l.to]),
        correct: d.lines.at(-1).text.includes('10:40'),
      }),
    )
    assert.equal(d.state, 'done')
    assert.ok(d.lines.at(-1).text.includes('10:40'))
    assert.equal(d.lines.filter((l) => l.kind === 'answer').length >= targets.length, true)
    assert.ok(d.spent > 0)
    if (scenario === 'challenge') {
      const i = d.lines.findIndex((l) => l.kind === 'question' && l.to === 'critic')
      assert.ok(i > 0)
      assert.equal(d.lines.slice(0, i).filter((l) => l.kind === 'answer').length, 2)
      assert.equal(d.lines[i + 1].from, 'critic')
      assert.equal(d.lines[i + 1].kind, 'answer')
      assert.equal(d.calls, 6)
    }
  }
  service.close()
}

// Group chat: use a real broker with synthetic workspace data. The CLI adapters,
// permissions, context selection, moderation, accounting and transport are production code.
async function liveGroup(index, pair = false) {
  const host = picks[index]
  const opus = { ...picks[3], anthropicModel: 'claude-opus-5-5-high' }
  const guests = pair ? [picks[3], opus] : picks.filter((p) => p !== host)
  const first = receipts.length
  const key = 'DEMO-' + randomUUID().slice(0, 6).toUpperCase()
  const traces = []
  // In the long fixture, start time depends on the first user message and a
  // later clarification separated by more than one full window of background.
  const padding =
    process.env.CHAT_TEST_LONG === '1'
      ? '\nAuthorization: Basic DO-NOT-SHARE\n' +
        '.'.repeat(6800) + 'TRIM-MIDDLE' + '.'.repeat(6800) +
        '\npassword="masked !DO-NOT-SHARE"\n'
      : ''
  const h = groupHarness(api, host, async (r) => {
    assert.ok(!r.prompt.includes('DO-NOT-SHARE'))
    const { goal, publicMessages } = JSON.parse(r.prompt.split('\n').at(-1))
    const characters = goal.length + publicMessages.reduce((count, m) => count + m.text.length, 0)
    assert.ok(characters <= 12000 && publicMessages.length < 18)
    assert.ok(!r.prompt.includes('TRIM-MIDDLE'))
    if (padding) {
      assert.ok(publicMessages.some((m) => m.text.includes('10:05') && m.text.includes(key)))
      assert.ok(publicMessages.some((m) => m.text.includes('35 minutes after opening')))
    }
    const result = await turn(r)
    traces.push({
      cli: r.pick.backendId,
      messages: publicMessages.length + 1,
      characters,
      model: r.pick.anthropicModel,
      reportedModel: result.reportedModel,
      tokens: result.tokens,
    })
    return result
  })
  try {
    h.lookup().chatState.items = [
      {
        type: 'message',
        id: 'earlier',
        role: 'user',
        content: (padding ? 'Our fictional event opens at 10:05. ' : 'Our fictional event opens at 10:05 and starts 35 minutes later. ') +
          padding + 'Its ticket code is ' + key + '.',
        status: 'done',
      },
      { type: 'tool', id: 'private', toolUseId: 'test', name: 'test', output: 'DO-NOT-SHARE', status: 'done' },
    ]
    if (padding) {
      const history = h.lookup().chatState.items
      for (let i = 0; i < 20; i++) {
        history.push({ type: 'message', id: 'note-' + i, role: 'assistant', content: 'Note ' + i + ' reviewed.', status: 'done' })
      }
      history.push({ type: 'message', id: 'rule', role: 'user', content: 'The event starts 35 minutes after opening.', status: 'done' })
    }
    const initialCount = h.items().length
    const text = pair
      ? '和 Neon、Opus 交流一下上面的活动。请分别核对开始时间和票码。每位成员都要引用完整的票码和开始时间，主持人总结时也要包含这两项。只需简短回答。'
      : `Discuss with ${guests.map((g) => g.anthropicModel).join(', ')}. ` +
        'Check the fictional event mentioned earlier. Assign different tasks for time, ticket and consistency. Every guest must include the exact ticket code and start time (HH:MM) from the shared messages. Include both in your conclusion. Be concise.'
    const targets = api.groupIntent(text, [host, ...guests], [], host)?.targets
    assert.deepEqual(targets, guests)
    const request = h.group(targets, { text })
    await h.send(request)
    await h.idle('main', true)
    const rows = h.items().filter((i) => i.group)
    const last = rows.at(-1)
    console.log(
      JSON.stringify({
        scenario: pair ? 'neon-opus' : 'group',
        host: host.backendId,
        steps: rows.map((i) => [i.group.kind, i.group.speaker?.anthropicModel, i.group.tokens]),
        initialCount,
        shared: last.group.shared,
        outcome: last.group.outcome,
        sharedCode: last.content.includes(key),
        time: last.content.includes('10:40'),
        guestChecks: rows
          .filter((r) => r.group.kind === 'answer')
          .map((r) => ({
            model: r.group.speaker.anthropicModel,
            sharedCode: r.content.includes(key),
            time: r.content.includes('10:40'),
          })),
      }),
    )
    assert.equal(last.group.outcome, 'done')
    assert.equal(last.group.kind, 'summary')
    if (padding) {
      assert.ok(rows.filter((i) => i.group.speaker).every((i) => i.group.shared?.compacted))
      assert.ok(h.items()[0].content.includes('TRIM-MIDDLE'))
    }
    assert.ok(last.content.includes(key) && last.content.includes('10:40'))
    for (const guest of guests)
      assert.ok(
        rows.some(
          (r) =>
            r.group.kind === 'answer' &&
            r.group.speaker.anthropicModel === guest.anthropicModel &&
            r.content.includes(key) &&
            r.content.includes('10:40'),
        ),
        guest.backendId + ' did not return the shared marker and time',
      )
    assert.equal(h.state().threads.length, 1)
    h.restart()
    const child = (await h.send({ kind: 'branch', id: randomUUID(), title: 'Follow-up', pick: guests[0] }))
      .createdThread
    assert.equal(h.lookup(child).creationSource.parentThreadId, 'main')
    assert.doesNotMatch(JSON.stringify(h.items(child)), /DO-NOT-SHARE|TRIM-MIDDLE/)
    assert.ok(!h.lookup(child).chatState.sessionId)
    const follow =
      'Use the earlier public record to reply with the exact ticket code and corrected event start time HH:MM only.'
    await h.send(h.group([host], { threadId: child, text: follow }))
    await h.idle(child, true)
    const answer = h.items(child).at(-1)
    assert.equal(answer.group.outcome, 'done')
    assert.ok(answer.content.includes(key) && answer.content.includes('10:40'))
    assert.equal(h.items().length, rows.length + initialCount)
    const { sessions, owners } = api.summarizeReceipts(receipts.slice(first))
    const total = traces.reduce((a, t) => a + t.tokens, 0)
    const billed = Array.from(sessions.values())
      .flatMap((s) => s.daily)
      .reduce((n, v) => n + v.counts.total, 0)
    assert.equal(total, billed)
    assert.equal(last.group.usage.tokens + answer.group.usage.tokens, total)
    assert.equal(last.group.usage.calls + answer.group.usage.calls, traces.length)
    assert.equal(owners.size, traces.length)
    assert.equal(rows.reduce((a, r) => a + (r.group.tokens || 0), 0) + answer.group.tokens, total)
    console.log(
      JSON.stringify({
        scenario: 'child-follow-up',
        host: host.backendId,
        restart: true,
        answer: true,
        sharedCode: answer.content.includes(key),
        time: answer.content.includes('10:40'),
        hidden: owners.size,
        total,
        traces,
      }),
    )
  } finally {
    h.close()
  }
}
// A transient provider failure must not swallow the remaining hosts. Re-run only the affected
// scenario using group-<cli>. Never retry a billed turn automatically.
const problems = []
for (const index of [1, 3, 2, 0]) {
  if (
    selection.includes('group-all') ||
    selection.includes('group-' + ids[index]) ||
    (index === 1 && selection.includes('group'))
  ) {
    try {
      await liveGroup(index)
    } catch (error) {
      problems.push(error)
      console.error('Failed host', ids[index], error.message)
    }
  }
}
if (selection.includes('group-pair')) {
  try {
    await liveGroup(1, true)
  } catch (error) {
    problems.push(error)
    console.error('Failed Neon and Opus', error.message)
  }
}
if (problems.length) throw new AggregateError(problems, 'Live checks failed')
