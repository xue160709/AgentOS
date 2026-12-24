// Opt in only. Synthetic text, local CLI credentials, a fresh working directory per request.
// Never send repository material, a real thread or the contents of a credential file as a prompt.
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
  selection.some((id) => !ids.includes(id) && !['team', 'challenge'].includes(id))
) {
  throw new Error('Use --live followed by CLI ids, team or challenge')
}
const m = { exports: {} }
const js = buildSync({
  stdin: {
    contents: [
      ...ids.map((id) => "export * from './electron/agent-backends/" + id + "/adapter'"),
      "export * from './electron/collaboration/turn'",
      "export * from './electron/collaboration/service'",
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
    'sonnet',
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
