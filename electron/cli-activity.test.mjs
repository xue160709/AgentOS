import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { mkdtempSync, realpathSync, rmSync, readFileSync, appendFileSync, symlinkSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import fixture from '../scripts/activity-fixtures.cjs'
const mod = { exports: {} }
const bundle = buildSync({
  stdin: {
    contents: ['usage', 'summary', 'sources', 'catalog', 'transcript', 'service', 'files', 'identity']
      .map((m) => "export * from './electron/activity/" + m + "'")
      .join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
})
Function('require', 'module', 'exports', bundle.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports)
const { normalizeTokens, collapseSamples } = mod.exports
test('inclusive and exclusive caches, missing counts, monotonic totals', () => {
  // 现场三次 PLANNER_RESPONSE 合并后必须与 ACP turnUsage 一致。
  const agy = [
    [17525, 1224, 0],
    [3926, 560, 15167],
    [20666, 667, 0],
  ]
  assert.equal(
    agy.reduce(
      (sum, [input_tokens, output_tokens, cache_read_tokens]) =>
        sum + normalizeTokens('antigravity', { input_tokens, output_tokens, cache_read_tokens }).total,
      0,
    ),
    59735,
  )
  assert.equal(
    normalizeTokens('antigravity', {
      inputTokens: 15538,
      outputTokens: 875,
      cacheReadTokens: 11452,
      totalTokens: 16413,
    }).total,
    16413,
  )
  assert.equal(
    normalizeTokens('deepseek-harness', { inputTokens: 4023, outputTokens: 336, cacheReadTokens: 8448 }).total,
    12807,
  )
  assert.equal(
    normalizeTokens('claude-code', {
      input_tokens: 1,
      output_tokens: 2,
      cache_read_input_tokens: 3,
      cache_creation_input_tokens: 4,
    }).total,
    10,
  )
  assert.equal(
    normalizeTokens('codex', {
      inputTokens: 30,
      outputTokens: 8,
      reasoningOutputTokens: 3,
      cachedInputTokens: 10,
      totalTokens: 38,
    }).total,
    38,
  )
  assert.equal(normalizeTokens('codex', {}), undefined)
  const snap = (total) => ({ session: 'a', model: 'm', key: 'total', cumulative: true, counts: { total } })
  assert.deepEqual(
    collapseSamples([snap(10), snap(20), snap(20)]).map((x) => x.counts.total),
    [20],
  )
})

const {
  ActivityCatalog,
  activityHomes,
  summarizeReceipts,
  summarizePeriod,
  combineSessions,
  workspaceRows,
  ActivityService,
  readSource,
  recentQuery,
} = mod.exports
function temp(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'activity-check-')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return home
}
test('UX-19 application exit stops the recent index once, refuses late reads and preserves late usage', async t => {
  const home = temp(t)
  const script = join(home, 'delayed.cjs')
  appendFileSync(script, 'require("node:worker_threads").parentPort.on("message", () => {})')
  const service = new ActivityService(home, home, script, () => [])
  t.after(() => service.close())
  const pending = assert.rejects(service.list({}), /activity unavailable/)
  const stop = service.close()
  assert.equal(service.close(), stop)
  await Promise.all([stop, pending])
  await assert.rejects(service.list({}), /activity unavailable/)
  const receipt = { session: 'fixture', model: 'offline', counts: { total: 1 } }
  service.record(receipt)
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'token-receipts.jsonl'), 'utf8')), receipt)
})
async function catalogFor(t) {
  const home = temp(t)
  const now = Date.now()
  // Keep all four dated fixtures on the same local day, including at midnight.
  const records = fixture.createFixture(home, Math.max(now, new Date().setHours(0, 0, 45, 0)))
  const catalog = new ActivityCatalog(activityHomes(home, {}), home)
  await catalog.scan()
  return { home, records, catalog }
}
test('AC-REC-1/2 four real layouts, only main conversations in Recent, one child with output and tools inside each parent', async (t) => {
  const { catalog, records } = await catalogFor(t)
  const { rows, loading, unavailable } = catalog.list({}, [])
  assert.equal(loading, false)
  assert.deepEqual(unavailable, [])
  assert.deepEqual(
    rows.map((r) => r.title),
    fixture.titles,
  )
  assert.equal(catalog.list({ limit: 2 }, []).more, true)
  assert.deepEqual(catalog.list({ sort: 'oldest', limit: 1 }, []).rows, rows.slice(-1))
  const ascending = ['antigravity', 'claude-code', 'codex', 'deepseek-harness']
  assert.deepEqual(catalog.list({ sort: 'cliAsc' }, []).rows.map(r => r.tool), ascending)
  assert.deepEqual(catalog.list({ sort: 'cliDesc', group: 'cli', limit: 1 }, []).rows.map(r => r.group), ascending.reverse())
  for (const q of [{ group: 'bad' }, { sort: 1 }, { sort: ['oldest'] }]) assert.throws(() => recentQuery(q))
  const today = new Date().setHours(12, 0, 0, 0)
  const local = [0, 0, 1, 6, 7, 20].map((days, i) => {
    const date = new Date(today)
    return { ...rows[0], key: 'test'+i, title: 'local-only', updatedAt: date.setDate(date.getDate()-days) + i }
  })
  const page = catalog.list({ search: 'local-only', group: 'time', sort: 'oldest', limit: 1 }, local)
  assert.equal(page.more, true)
  assert.deepEqual(page.rows.map(r => [r.group, r.key]), [
    ['older','test5'], ['lastWeek','test3'], ['yesterday','test2'], ['today','test0'],
  ])
  assert.deepEqual(
    catalog.list({ search: '报告' }, []).rows.map((r) => r.title),
    [fixture.titles[2]],
  )
  for (const row of rows) {
    const record = records.find((r) => r.receipt.tool === row.tool)
    assert.ok(record)
    assert.deepEqual(catalog.list({ tool: row.tool }, []).rows, [row])
    assert.match(row.key, /^[\da-f]{64}$/)
    assert.equal(JSON.stringify(row).includes('sessions/'), false)
    const chat = await catalog.read(row.key, [])
    assert.deepEqual(chat, await catalog.read(row.key, []))
    assert.equal(chat.incomplete, false)
    const main = chat.items.filter((x) => x.type === 'message')
    assert.deepEqual(
      main.map((m) => m.content),
      [row.title, 'MAIN AQUA-47'],
    )
    assert.equal(chat.items.filter((x) => x.type === 'subagent').length, 1)
    const agent = chat.items.find((x) => x.type === 'subagent')
    assert.equal(agent.status, 'done')
    assert.equal(agent.result, 'CHILD MINT-83')
    assert.equal(agent.steps.find((x) => x.type === 'tool').output, 'MINT-83')
    assert.equal(agent.requestId, main.at(-1).id.slice('assistant-'.length))
    assert.equal(JSON.stringify(chat).includes('secret-to-hide'), false)
    assert.equal(chat.total.total, record.total)
    assert.equal(chat.messages[main.at(-1).id].total, record.total)
  }
})
test('AC-REC-1 linked, archived and dedicated-window conversations cannot surface as external records', async (t) => {
  const { catalog, records } = await catalogFor(t)
  const native = catalog.list({}, []).rows
  const threads = records.map(({ receipt: r, time, title }, i) => ({
    id: r.threadId,
    title,
    updatedAt: time,
    projectId: 'project',
    archivedAt: i === 1 ? 1 : undefined,
    chatState: {
      sessionId: r.session,
      sessionBackendId: r.tool,
      model: r.model,
      items: [{ type: 'message', role: 'assistant', id: r.assistantId, content: 'MAIN AQUA-47' }],
    },
  }))
  const rows = workspaceRows(
    { projects: [{ id: 'project', name: 'P' }], threads: threads.slice(0, 3) },
    threads.slice(3),
    'thread-0',
  )
  assert.deepEqual(
    catalog.list({}, rows).rows.map((x) => x.threadId),
    ['thread-0', 'thread-2'],
  )
  for (const item of native) assert.equal(await catalog.read(item.key, rows), null)
  const restored = await catalog.thread(rows[0])
  const reply = records[0].receipt.assistantId
  assert.equal(restored.total.total, records[0].total)
  assert.equal(restored.agents[reply].length, 1)
  assert.equal(restored.agents[reply][0].result, 'CHILD MINT-83')
  assert.equal(restored.agents[reply][0].requestId, records[0].receipt.requestId)
  assert.equal(threads[0].chatState.items.length, 1)
  assert.deepEqual(await catalog.thread({ ...rows[0], signatures: ['different'] }), { messages: {} })
  assert.equal((await catalog.thread({ ...rows[0], withAgents: [reply] })).agents, undefined)
  assert.deepEqual(await catalog.thread(rows[1]), { messages: {} })
  catalog.record(records[0].receipt)
  assert.equal(
    catalog.list({}, []).rows.some((r) => r.tool === 'claude-code'),
    false,
  )
  assert.equal(await catalog.read(native[0].key, []), null)
})
test('AC-REC-3 totals match per-tool sums, cache restart and duplicate receipt replay; Claude receipt includes child', async (t) => {
  const { catalog, home, records } = await catalogFor(t)
  const expected = records.reduce((n, r) => n + r.total, 0)
  await catalog.measure()
  for (const { receipt: r } of records) {
    catalog.record(r)
    catalog.record(r)
    const summary = await catalog.thread({ threadId: r.threadId, assistants: [r.assistantId] })
    assert.equal(summary.total.total, records.find((x) => x.receipt === r).total)
  }
  for (const period of ['today', 'week', 'month', 'all']) {
    const usage = catalog.overview(period)
    assert.equal(usage.total.total, expected)
    for (const record of records) assert.equal(usage.tools[record.receipt.tool].total, record.total)
    assert.equal(
      usage.days.reduce((n, d) => n + d.total, 0),
      expected,
    )
    assert.equal(
      usage.projects.reduce((n, d) => n + d.counts.total, 0),
      expected,
    )
  }
  const cache = readFileSync(join(home, 'local-activity-v2.json'), 'utf8')
  assert.doesNotMatch(cache, /AQUA-47|MINT-83|整理项目需求|secret-to-hide|\/sessions\//)
  const newCatalog = new ActivityCatalog(activityHomes(home, {}), home)
  await newCatalog.measure()
  assert.equal(newCatalog.overview('all').total.total, expected)
})
test('AC-REC-3 first resumed cumulative counter is not current consumption, per-turn deltas and unknown values stay separate', () => {
  const at = new Date(2026, 11, 20, 12).getTime()
  const receipt = (i, total, resumed) => ({
    tool: 'codex',
    session: 'main',
    threadId: 't',
    assistantId: 'a' + i,
    requestId: '' + i,
    project: 'p',
    time: at + i,
    resumed,
    samples: [{ session: 'main', key: 'total', cumulative: true, model: 'm', counts: { total } }],
  })
  const rows = [receipt(1, 101, true), receipt(2, 150, true), receipt(3, 166, true)]
  const { sessions, messages } = summarizeReceipts([...rows, ...rows])
  assert.deepEqual(
    [...messages.get('t')],
    [
      ['a2', { total: 49 }],
      ['a3', { total: 16 }],
    ],
  )
  const unknown = { tool: 'antigravity', project: 'p', time: at, daily: [] }
  const day = summarizePeriod([...sessions.values(), unknown], 'today', at + 200)
  assert.equal(day.unknown, 1)
  assert.equal(day.tools.antigravity, undefined)
  assert.equal(day.total.total, 65)
  assert.equal(day.undated, 101)
  assert.equal(summarizePeriod(sessions.values(), 'all', at + 200).total.total, 166)
  assert.equal(summarizePeriod(sessions.values(), 'today', at + 86400000).total, undefined)
  const full = combineSessions(
    sessions,
    new Map([
      [
        'codex:main',
        {
          tool: 'codex',
          project: 'p',
          time: at,
          daily: [
            { time: at - 86400000, counts: { total: 101 } },
            { time: at, counts: { total: 65 } },
          ],
        },
      ],
    ]),
  )
  assert.equal(summarizePeriod(full.values(), 'all', at + 200).total.total, 166)
})
test('AC-REC-4 invalid requests, traversal and symlinks are denied; a broken file or source does not hide other tools', async (t) => {
  const { home, catalog } = await catalogFor(t)
  const service = new ActivityService(home, home, 'unused', () => [])
  assert.throws(() => service.read('../path'))
  assert.throws(() => service.overview('tomorrow'))
  for (const q of [
    { tool: 'other' },
    { limit: 1.1 },
    { period: 'yesterday' },
    { search: 'x'.repeat(161) },
    { file: '/etc/passwd' },
  ]) {
    assert.throws(() => recentQuery(q))
  }
  assert.deepEqual(service.thread('private'), { messages: {} })
  const file = fixture.location(home, 'claude-code', 'main-0')
  appendFileSync(file, 'broken {\n')
  const [row] = catalog.list({ tool: 'claude-code' }, []).rows
  const before = await catalog.read(row.key, [])
  assert.equal(before.incomplete, true)
  assert.equal(before.items.at(-1).content, 'MAIN AQUA-47')
  unlinkSync(file)
  symlinkSync(fixture.location(home, 'deepseek-harness', 'main-2'), file)
  await assert.rejects(catalog.read(row.key, []))
  unlinkSync(join(home, '.codex', 'state_5.sqlite'))
  const fresh = new ActivityCatalog(activityHomes(home, {}), home)
  await fresh.scan()
  assert.ok(fresh.list({}, []).unavailable.includes('codex'))
  assert.deepEqual(
    fresh.list({}, []).rows.map((x) => x.tool),
    ['deepseek-harness', 'antigravity'],
  )
})

test('AC-REC-2 agy preserves the confirmed subagent message when a later step only announces delivery', () => {
  const { TranscriptReader } = mod.exports
  const reader = new TranscriptReader({ tool: 'antigravity', parent: 'p', time: Date.now() }, true)
  reader.accept({
    type: 'PLANNER_RESPONSE',
    source: 'MODEL',
    step_index: 3,
    tool_calls: [{ name: 'send_message', args: { Recipient: '"p"', Message: '"MINT-83"' } }],
  })
  reader.accept({ type: 'GENERIC', source: 'MODEL', step_index: 4, status: 'DONE', content: 'OK' })
  reader.accept({ type: 'PLANNER_RESPONSE', source: 'MODEL', step_index: 5, content: 'Sent.' })
  assert.equal(reader.turns[0].answer, 'MINT-83')
  assert.equal(reader.turns[0].steps.at(-1).content, 'Sent.')
})

test('AC-REC-3 native fork skips inherited tokens, including counter reset and ambiguous ancestry', () => {
  const { TranscriptReader } = mod.exports
  const time = Date.now() - 20000
  for (const [first, after] of [
    [500, 530],
    [500, 30],
    [500, undefined],
  ]) {
    const reader = new TranscriptReader({ tool: 'codex', id: 'fork', time, start: time, model: 'model' }, true)
    const event = (timestamp, payload) => reader.accept({ timestamp, type: 'event_msg', payload })
    const snapshot = (at, total_tokens) =>
      event(at, { type: 'token_count', info: { total_token_usage: { total_tokens } } })
    reader.accept({ timestamp: time, type: 'session_meta', payload: { id: 'fork', forked_from_id: 'parent' } })
    event(time - 1000, { type: 'task_started', turn_id: 'earlier' })
    snapshot(time - 600, first)
    if (after !== undefined) {
      event(time + 1000, { type: 'task_started', turn_id: 'owned' })
      snapshot(time + 2000, after)
      snapshot(time + 3000, after)
    }
    assert.equal(
      [...reader.daily.values()].reduce((n, d) => n + d.counts.total, 0),
      after === undefined ? 0 : 30,
    )
  }
})

test('AC-REC-3 valid partial details do not become complete totals or zero', () => {
  const time = Date.now()
  const daily = [
    { time, counts: { total: 30, input: 20, output: 10, read: 5 } },
    { time, counts: { total: 200 } },
  ]
  const result = summarizePeriod([{ tool: 'codex', time, daily }], 'today')
  assert.deepEqual(result.tools.codex, { total: 230 })
  assert.deepEqual(result.known.codex, { input: 20, output: 10, read: 5 })
  assert.equal(result.known.codex.reasoning, undefined)
})

test('AC-REC-4 recent-only, expanded index and idle restart all resolve the same root with one child', async (t) => {
  const home = temp(t)
  fixture.createFixture(home)
  const create = () => new ActivityCatalog(activityHomes(home, {}), home)
  const c = create()
  await c.scan(false, false)
  const first = c.list({ tool: 'codex' }, []).rows
  assert.equal(first.length, 1)
  await c.scan()
  assert.deepEqual(c.list({ tool: 'codex' }, []).rows, first)
  const child = await create().read(first[0].key, [])
  assert.equal(child.items.filter((m) => m.type === 'subagent').length, 1)
  assert.equal(await create().read('9'.repeat(64), []), null)
})

test('AC-REC-3 Codex database fallback keeps the parent total when only child token events remain', async (t) => {
  const { catalog, records, home } = await catalogFor(t)
  const file = fixture.location(home, 'codex', 'main-1')
  const content = readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => !line.includes('"token_count"'))
    .join('\n')
  fixture.write(file, content)
  const [row] = catalog.list({ tool: 'codex' }, []).rows
  const chat = await catalog.read(row.key, [])
  assert.equal(chat.total.total, records[1].total)
  assert.equal(Object.values(chat.messages)[0].total, records[1].total)
  await catalog.measure()
  assert.equal(catalog.overview('all').tools.codex.total, records[1].total)
})

test('usage cache restores before discovery, reuses unchanged logs and replaces changed sessions', async (t) => {
  const { catalog, home } = await catalogFor(t)
  await catalog.measure()
  const expected = catalog.overview('all').total.total
  const reboot = new ActivityCatalog(activityHomes(home, {}), home)
  await reboot.load(join(home, 'token-receipts.jsonl'))
  const first = reboot.overview('week')
  assert.equal(first.loading, true)
  await reboot.measure()
  assert.equal(first.total?.total, expected)
  const fs = createRequire(import.meta.url)('node:fs/promises')
  const open = t.mock.method(fs, 'open')
  const write = t.mock.method(fs, 'writeFile')
  const refresh = async () => {
    const previous = reboot.overview('all', true)
    await reboot.measure()
    return previous.total.total
  }
  assert.equal(await refresh(), expected)
  for (const p of ['all', 'week', 'today', 'month']) assert.equal(reboot.overview(p).total.total, expected)
  assert.equal(open.mock.callCount(), 0)
  assert.equal(write.mock.callCount(), 0)
  const file = join(home, '.claude/projects/demo/main-0.jsonl')
  appendFileSync(
    file,
    JSON.stringify({ type: 'assistant', message: { id: 'more', usage: { input_tokens: 7, output_tokens: 2 } } }) + '\n',
  )
  assert.equal(await refresh(), expected)
  assert.deepEqual([...new Set(open.mock.calls.map((c) => c.arguments[0]))], [file])
  assert.equal(await refresh(), expected + 9)
  unlinkSync(file)
  await refresh()
  assert.equal(reboot.overview('all').tools['claude-code'], undefined)
})

test('usage index refresh skips unchanged SQLite indexes and notices a changed database', async (t) => {
  const { catalog, home } = await catalogFor(t)
  await catalog.measure()
  const cp = createRequire(import.meta.url)('node:child_process')
  const exec = t.mock.method(cp.ChildProcess.prototype, 'spawn')
  await catalog.scan(true)
  assert.equal(exec.mock.callCount(), 0)
  cp.execFileSync('sqlite3', [
    join(home, '.codex/state_5.sqlite'),
    "UPDATE threads SET title='updated' WHERE id='main-1'",
  ])
  exec.mock.resetCalls()
  await catalog.scan(true)
  assert.equal(catalog.list({ tool: 'codex' }, []).rows[0].title, 'updated')
  assert.ok(exec.mock.callCount() > 0)
})

test('corrupt cache rebuilds and a new session is counted once on concurrent refresh', async (t) => {
  const { home } = await catalogFor(t)
  fixture.write(join(home, 'local-activity-v2.json'), '{')
  const catalog = new ActivityCatalog(activityHomes(home, {}), home)
  await catalog.load(join(home, 'token-receipts.jsonl'))
  await catalog.measure()
  const before = catalog.overview('all').total.total
  const file = join(home, '.claude/projects/demo/new.jsonl')
  fixture.write(
    file,
    JSON.stringify({ type: 'assistant', message: { id: 'new', usage: { input_tokens: 8, output_tokens: 5 } } }) + '\n',
  )
  for (const period of ['week', 'month', 'all']) assert.equal(catalog.overview(period, true).total.total, before)
  await catalog.measure()
  assert.equal(catalog.overview('all').total.total, before + 13)
  assert.equal(catalog.overview('week').total.total, before + 13)
})

test('legacy byte and millisecond cache upgrades without parsing unchanged transcripts', async (t) => {
  const { catalog, home } = await catalogFor(t)
  await catalog.measure()
  const path = join(home, 'local-activity-v2.json')
  const { zone, data } = JSON.parse(readFileSync(path, 'utf8'))
  for (const [, entry] of data) {
    const [size, time] = entry.stamp.split(':')
    entry.stamp = size + ':' + Math.floor(Number(time))
  }
  fixture.write(path, JSON.stringify({ zone, data }))
  const restart = new ActivityCatalog(activityHomes(home, {}), home)
  await restart.scan()
  const open = t.mock.method(createRequire(import.meta.url)('node:fs/promises'), 'open')
  await restart.measure()
  assert.equal(open.mock.callCount(), 0)
  assert.equal(restart.overview('all').total.total, catalog.overview('all').total.total)
  assert.ok(JSON.parse(readFileSync(path, 'utf8')).data.every(([, entry]) => entry.stamp.split(':').length === 4))
})

test('first scan shows a deduplicated subtotal before the last file and keeps the final total on refresh', async (t) => {
  const { catalog, records, home } = await catalogFor(t)
  const fs = createRequire(import.meta.url)('node:fs/promises')
  const original = fs.open
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const slow = fixture.location(home, 'antigravity', 'child-3', 'main-3')
  t.mock.method(fs, 'open', async (file, ...args) => {
    if (file === slow) await gate
    return original(file, ...args)
  })
  const expected = records.reduce((sum, r) => sum + r.total, 0)
  catalog.record(records[0].receipt)
  const pending = catalog.measure()
  try {
    let result
    for (let i = 0; i < 200; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5))
      result = catalog.overview('week')
      if (result.progress && result.progress.complete === result.progress.total - 1) break
    }
    assert.equal(result.loading, true)
    assert.equal(result.tools['claude-code'].total, records[0].total)
    assert.equal(result.total.total, expected - records[3].receipt.samples[1].counts.total)
    assert.equal(result.preview, 'partial')
    assert.equal(catalog.overview('week').total.total, result.total.total)
    assert.equal(catalog.overview('all').total.total, result.total.total)
    assert.equal(catalog.overview('week').total.total, result.total.total)
  } finally {
    release()
    await pending
  }
  assert.equal(catalog.overview('week').total.total, expected)
  assert.equal(catalog.overview('week').preview, undefined)
  const refresh = catalog.overview('week', true)
  assert.equal(refresh.preview, 'previous')
  assert.equal(refresh.total.total, expected)
  await catalog.measure()
})

test('paginated Codex counters exclude parent history on both paths and retain a same-thread continuation', async (t) => {
  const root = temp(t)
  for (const [id, meta, expected] of [
    ['fork', { forked_from_id: 'parent', history_base: { thread_id: 'fork' } }, 87],
    ['child', { history_base: { thread_id: 'parent' } }, 87],
    ['self', { history_base: { thread_id: 'self' } }, 10087],
    ['root', {}, 10087],
  ]) {
    const time = Date.now()
    const source = { tool: 'codex', id, time, start: time, model: 'sample', root, file: join(root, id + '.jsonl') }
    const usage = (total, last) => ({
      type: 'event_msg',
      timestamp: time,
      payload: {
        type: 'token_count',
        info: {
          total_token_usage: { total_tokens: total },
          last_token_usage: { total_tokens: last },
        },
      },
    })
    const events = [
      { type: 'session_meta', payload: { id, history_mode: 'paginated', timestamp: time, ...meta } },
      { type: 'event_msg', timestamp: time, payload: { type: 'task_started', thread_id: id } },
      usage(10077, 77),
      usage(10077, 77),
      usage(10087, 10),
    ]
    fixture.write(source.file, events.map((e) => JSON.stringify(e)).join('\n') + '\n')
    assert.equal(10087 - (await mod.exports.codexBaseline(source)), expected)
    const reader = await readSource(source, false)
    assert.equal([...reader.daily.values()][0].counts.total, expected)
  }
})

test('older paginated user threads cache only their own usage and skip repeat header reads', async (t) => {
  const home = temp(t)
  const time = new Date().setHours(12, 0, 0, 0)
  const codex = Array.from({ length: 129 }, (_, i) => ({
    id: 'index-' + i,
    file: fixture.location(home, 'codex', 'index-' + i),
    time: time - i * 1000,
    project: home,
    title: 'indexed',
    model: 'sample',
    counts: { total: i === 128 ? 200077 : 1 },
  }))
  fixture.makeIndexes(home, { codex, antigravity: [] })
  const cp = createRequire(import.meta.url)('node:child_process')
  cp.execFileSync('sqlite3', [
    join(home, '.codex/state_5.sqlite'),
    "ALTER TABLE threads ADD COLUMN history_mode TEXT DEFAULT 'paginated'",
  ])
  for (const [i, row] of codex.entries()) {
    fixture.write(
      row.file,
      [
        {
          type: 'session_meta',
          payload: { id: row.id, history_mode: 'paginated', ...(i === 128 ? { forked_from_id: 'parent' } : {}) },
        },
        { type: 'event_msg', timestamp: row.time, payload: { type: 'task_started', thread_id: row.id } },
        {
          type: 'event_msg',
          timestamp: row.time,
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: { total_tokens: row.counts.total },
              last_token_usage: { total_tokens: i === 128 ? 77 : 1 },
            },
          },
        },
      ]
        .map((v) => JSON.stringify(v))
        .join('\n') + '\n',
    )
  }
  const measure = async () => {
    const catalog = new ActivityCatalog(activityHomes(home, {}), home)
    await catalog.measure()
    assert.equal(catalog.overview('all').total.total, 205)
  }
  await measure()
  const open = t.mock.method(createRequire(import.meta.url)('node:fs/promises'), 'open')
  await measure()
  assert.equal(open.mock.callCount(), 0)
})

test('embedded parent metadata cannot replace the child baseline or turn boundary', async (t) => {
  const root = temp(t)
  const time = Date.now()
  const source = { tool: 'codex', id: 'child', root, file: join(root, 'nested.jsonl'), time, start: time }
  const usage = (at, n) => ({
    type: 'event_msg', timestamp: at, payload: { type: 'token_count', info: { total_token_usage: { total_tokens: n } } },
  })
  const events = [
    { type: 'session_meta', payload: { id: 'child', timestamp: time, forked_from_id: 'parent' } },
    { type: 'session_meta', payload: { id: 'parent', timestamp: time - 2000 } },
    { type: 'event_msg', timestamp: time - 1000, payload: { type: 'task_started' } },
    usage(time - 500, 900),
    { type: 'event_msg', timestamp: time + 1, payload: { type: 'task_started' } },
    usage(time + 20, 932),
  ]
  fixture.write(source.file, events.map(v => JSON.stringify(v)).join('\n') + '\n')
  assert.equal(await mod.exports.codexBaseline(source), 900)
  assert.equal([...(await readSource(source, false)).daily.values()][0].counts.total, 32)
})

test('late counters do not double-count the same usage on receipts and native continuation', () => {
  const time = Date.now() - 1000
  const values = [100, 70, 100, 130]
  const rows = values.map((total, i) => ({
    tool:'codex', session:'sid', requestId:'r'+i, threadId:'t', assistantId:'a'+i, model:'m',
    project:'p', resumed:i > 0, time:time+i,
    samples:[{session:'sid', key:'total', model:'m', counts:{total}, cumulative:true}],
  }))
  const {sessions, messages} = summarizeReceipts(rows)
  assert.equal(summarizePeriod(sessions.values(), 'all').total.total,130)
  assert.equal(sessions.get('codex:sid').partial, true)
  assert.deepEqual([...messages.get('t')],[['a0',{total:100}],['a3',{total:30}]])
  const resumed = summarizeReceipts(rows.map(row=>({...row,resumed:true})))
  assert.equal(summarizePeriod(resumed.sessions.values(), 'all').total.total,130)
  assert.deepEqual([...resumed.messages.get('t')],[['a3',{total:30}]])
  const reader = new mod.exports.TranscriptReader({tool:'codex',id:'sid',title:'',project:'p',model:'m',time}, true)
  for (const total_tokens of values) reader.accept({type:'event_msg',timestamp:time,
    payload:{type:'token_count',info:{total_token_usage:{total_tokens}}}})
  assert.equal([...reader.daily.values()].reduce((n,day)=>n+day.counts.total,0),130)
  assert.equal(reader.incomplete,true)
})

test('quit lets an in-flight activity read settle within a short grace period without accepting new work', async t => {
  const home = temp(t)
  const script = join(home, 'respond.cjs')
  appendFileSync(script, 'const port=require("node:worker_threads").parentPort;port.on("message", ({id})=>setTimeout(()=>port.postMessage({id,value:"done"}),20))')
  const service = new ActivityService(home,home,script,()=>[])
  t.after(()=>service.close())
  const pending = service.list({})
  const closed = service.close(1200)
  await assert.rejects(service.list({}), /activity unavailable/)
  assert.equal(await pending, 'done')
  assert.equal(await closed, 1)
  assert.equal(service.close(), closed)
})
