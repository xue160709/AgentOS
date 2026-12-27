import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync, symlinkSync, mkdirSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { fixture } from './fixture.mjs'

const content = { kind: 'decision', title: 'Export', body: 'Offline first', project: 'Data' }
test('UX-13: explicit owner search isolates personal notes, selected project IDs and archived entries', async (t) => {
  const { act, enable, change, projects, cli } = fixture(t)
  const content = { kind: 'note', title: '通知格式', body: '周五 确认投影线' + '。'.repeat(250) + '正文末尾', project: '' }
  await enable('A')
  await enable('B')
  const personal = await change('create', {}, { content })
  const projectA = await change('create', { scopeId: 'A' }, { content })
  const projectB = await change('create', { scopeId: 'B' }, { content, shared: true })
  const search = (source, projectIds = [], more = {}) =>
    act('memory_search', { source, query: '通知格式', projectIds, ...more })
  const ids = async (...args) => (await search(...args)).items.map((item) => item.id).sort()
  const local = await search('personal')
  assert.deepEqual(local.items.map((item) => item.id), [personal.id])
  assert.ok(!JSON.stringify(local).includes('正文末尾'))
  assert.equal(local.items[0].body, undefined)
  assert.deepEqual(await ids('personal', [], { query: '投影线 周五' }), [personal.id])
  assert.equal(cli(['search', '通知格式']).total, 0)
  assert.deepEqual(await ids('project', ['A']), [projectA.id])
  assert.deepEqual(await ids('project', ['B']), [projectB.id])
  assert.deepEqual(await ids('project', ['A', 'B']), [projectA.id, projectB.id].sort())
  assert.deepEqual(await ids('project', []), [])
  assert.deepEqual(await ids('project', ['missing']), [])
  await assert.rejects(search('bot', ['A']))
  await assert.rejects(search('personal', ['A']))
  await assert.rejects(search('personal', [], { query: '  ' }))
  await change('archive', personal)
  assert.deepEqual(await ids('personal'), [])
  assert.deepEqual(await ids('personal', [], { includeArchived: true }), [personal.id])
  projects[0].root = projects[1].root
  assert.deepEqual(await ids('project', ['A']), [])
  await enable('B', false)
  assert.deepEqual(await ids('project', ['B']), [])
})

test('A02-08: only the sealed version is shared, restore and reversion are private', async (t) => {
  const { change, snap, act, cli, paths, revealed } = fixture(t)
  assert.equal((await snap()).cards.length, 0)
  const original = await change('create', {}, { content })
  assert.equal(original.status, 'private')
  assert.equal(cli(['overview']).total, 0)
  const shared = await change('edit', original, { content, shared: true, pinned: true })
  assert.equal(cli(['context']).items[0].id, shared.id)
  const versions = await act('memory_history', { id: shared.id })
  assert.deepEqual(
    versions.map((n) => n.revision),
    [original.revision],
  )
  await act('memory_reveal', { id: shared.id })
  assert.equal(revealed[0], path.join(paths.bank, 'memories', shared.id + '.md'))
  await assert.rejects(act('memory_reveal', { id: '../../x' }))
  const choices = await Promise.allSettled(
    ['A', 'B'].map((body) => change('edit', shared, { content: { ...content, body }, shared: true })),
  )
  assert.equal(choices.filter((c) => c.status === 'fulfilled').length, 1)
  const version = choices.find((c) => c.status === 'fulfilled').value
  const reverted = await change('revert', version, { version: shared.revision })
  assert.equal(reverted.body, content.body)
  assert.equal(reverted.status, 'private')
  assert.equal(cli(['search']).total, 0)
  const publicAgain = await change('edit', reverted, { content, shared: true })
  const archive = await change('archive', publicAgain)
  assert.equal((await change('restore', archive)).status, 'private')
  await assert.rejects(change('create', {}, { content: { ...content, body: 'x'.repeat(65537) } }))
  const large = await change('create', {}, { content: { ...content, body: 'x'.repeat(65536) }, shared: true })
  const f = path.join(paths.bank, 'memories', large.id + '.md')
  writeFileSync(f, readFileSync(f, 'utf8').replace('Export', 'Changed by hand'))
  assert.equal(cli(['search']).total, 0)
  assert.equal((await snap()).cards.find((c) => c.id === large.id).status, 'private')
  writeFileSync(f, 'incomplete')
  assert.ok((await snap()).warnings.length)
  cli(['read', large.id], undefined, undefined, false)
  assert.equal((await snap()).cards.length, 1)
})
test('A04/08/15/16: old suggestions, dedup, review only on desktop and stale target', async (t) => {
  const { cli, act, change, snap, paths, env, project } = fixture(t)
  const suggest = (body, ok = true) => cli(['propose'], body, project, ok, { AGENTOS_MEMORY_CLIENT: 'codex' })
  const find = async (n) => (await snap()).cards.find((c) => c.id === n.id)
  const pending = suggest({ action: 'add', ...content })
  assert.equal(pending.id, suggest({ action: 'add', ...content }).id)
  assert.equal(cli(['search']).total, 0)
  assert.equal((await find(pending)).author, 'codex')
  const refused = await change('reject', await find(pending))
  const candidate = await change('restore', refused)
  assert.equal(candidate.status, 'pending')
  const approved = await change('approve', candidate, { shared: true, pinned: true, content })
  assert.equal(cli(['prime', 'Data']).total, 1)
  assert.equal(cli(['search', 'first', 'export', '--kind', 'decision', '--pinned', '--project', 'data']).total, 1)
  assert.equal(cli(['goals']).total, 0)
  const ref = { target: approved.id, base: approved.revision }
  for (const bad of [
    { action: 'edit', ...ref },
    { action: 'forget', ...ref },
    { action: 'edit', ...ref, body: 'ok', author: 'user' },
    { action: 'add', ...content, body: 'api_key=abcdefg' },
  ])
    suggest(bad, false)
  const edit = suggest({ action: 'edit', ...ref, body: 'Allowed' })
  const stale = suggest({ action: 'forget', ...ref, reason: 'Superseded' })
  assert.equal(cli(['read', approved.id]).body, content.body)
  const latest = await change('approve', await find(edit), {
    shared: true,
    content: { ...content, body: 'Revised on review' },
  })
  await assert.rejects(change('approve', await find(stale)))
  const forget = suggest({ action: 'forget', ...ref, base: latest.revision, reason: 'User decided' })
  const done = await change('approve', await find(forget))
  assert.equal(done.status, 'archived')
  assert.equal(cli(['search']).total, 0)
  await assert.rejects(act('memory_approve'))
  for (const cmd of ['memory_change', 'memory_snapshot', 'legacy_local', 'sql', 'approve'])
    cli([cmd], {}, project, false)
  const res = spawnSync(paths.desktop, [], { env, cwd: project, input: '{}', encoding: 'utf8' })
  assert.equal(JSON.parse(res.stdout).ok, false)
})
test('A13/14: all eight historical tables, query limits, stale versions and deletion', async (t) => {
  const { act, paths, cli } = fixture(t)
  const call = (op, fields = {}) => act('legacy_local', { request: { op, ...fields } })
  const query = (sql) => call('query', { sql })
  const initial = await call('snapshot')
  assert.equal(Object.keys(initial).length, 8)
  assert.equal(existsSync(path.join(paths.bank, 'legacy', 'profile_data.db')), false)
  for (const table of Object.keys(initial)) {
    await call('add', { table, content: 'Legacy ' + table, keywords: ['local'] })
    const [old] = (await call('snapshot'))[table]
    assert.deepEqual(old.keywords, ['local'])
    const ref = { table, id: old.id, revision: old.revision }
    await call('edit', { ...ref, content: 'Only here', keywords: ['updated'] })
    await assert.rejects(call('delete', ref))
    const next = (await call('snapshot'))[table][0]
    assert.equal(next.content, 'Only here')
    assert.equal((await query('SELECT COUNT(*) AS n FROM ' + table)).data[0].n, 1)
    await call('delete', { ...ref, revision: next.revision })
    assert.equal((await call('snapshot'))[table].length, 0)
  }
  assert.equal(cli(['overview']).total, 0)
  assert.equal((await query("SELECT 'a;b' AS ok;")).data[0].ok, 'a;b')
  for (const sql of [
    'SELECT 1; SELECT 2',
    'DELETE FROM memory',
    'PRAGMA database_list',
    "ATTACH DATABASE ':memory:' AS x",
    'SELECT * FROM sqlite_master',
  ])
    await assert.rejects(query(sql))
  await assert.rejects(call('edit', { table: 'other', content: 'no' }))
})
test('A10/12: opt-in local sources, stale requests fail and excerpts stay local', async (t) => {
  const { act, snap, put, cli, read, change } = fixture(t)
  put('.codex/memories/MEMORY.md', '# Task Group: Example\none\n# Task Group: Sample\ntwo')
  put('.codex/memories/other.md', 'not visible')
  const prior = await snap()
  assert.equal(prior.sources.codex, false)
  await act('memory_sources', { sources: { ...prior.sources, codex: true } })
  const next = await snap()
  const request = { revision: next.source_revision, key: 'codex' }
  const imported = await act('memory_source', request)
  assert.equal(imported.cards.length, 2)
  assert.equal(cli(['overview']).total, 0)
  await change('create', {}, { content: { ...content, body: imported.cards[0].body } })
  await act('memory_sources', { sources: prior.sources })
  await assert.rejects(act('memory_source', request))
  assert.equal((await snap()).cards[0].status, 'private')
  assert.match(read('.codex/memories/MEMORY.md'), /Sample/)
})
test('M04, AC-W05: actual service and independent CLI converge, revoke detaches project and drops work', async (t) => {
  const { act, enable, cli, snap, service, project, other, extra, paths, change } = fixture(t)
  const a = { cwd: project, projectId: 'A', backend: 'codex', thread: 'thread', request: 'request' }
  const result = '已完成数据导出，测试通过。下一步核对 CSV。'
  const host = async (turn, fields = {}) => service.turn({ ...a, ...turn, ...fields })
  await host({ prompt: '实施' })
  await host({ result })
  assert.equal(existsSync(paths.bank), false)
  await enable('A')
  await enable('B')
  await assert.rejects(enable('unknown'))
  await host({ prompt: '实施' })
  await host({ result })
  const ask = (id, cwd = project) =>
    cli(['hook', 'claude'], { cwd, session_id: id, hook_event_name: 'UserPromptSubmit', prompt: '继续' }, cwd)
  assert.deepEqual(ask('unrelated', other), {})
  assert.match(JSON.stringify(ask('ordinary', extra)), /CSV/)
  cli(
    ['hook', 'claude'],
    { cwd: extra, session_id: 'ordinary', hook_event_name: 'Stop', last_assistant_message: '已完成第二轮测试。' },
    extra,
  )
  assert.match(await host({ request: 'r2', prompt: '继续' }), /第二轮/)
  assert.equal(await host({ request: 'r3', prompt: '继续' }), '')
  assert.equal(await host({ request: 'r4', prompt: '继续', cwd: other, thread: 'fake' }), '')
  const x = await snap()
  assert.equal(x.cards.filter((c) => c.source === 'work').length, 1)
  assert.equal(await act('memory_feed'), x.stamp)
  const n = await change('create', { scopeId: 'A' }, { content, shared: true })
  assert.equal(cli(['read', n.id, '--scope', 'project'], undefined, extra).body, content.body)
  assert.equal(cli(['overview', '--scope', 'project'], undefined, other).total, 0)
  const local = await change('create', { scopeId: 'A' }, { content: { ...content, title: 'Private' } })
  assert.ok(!existsSync(path.join(project, 'memory', 'entries', local.id + '.md')))
  await enable('A', false)
  assert.deepEqual(ask('revoked'), {})
  cli(['read', n.id, '--scope', 'project'], undefined, project, false)
  await enable('A')
  assert.deepEqual(ask('again'), {})
  assert.equal(
    (await snap()).cards.some((n) => n.source === 'work'),
    false,
  )
})
test('C01/03: non-destructive per-client install; refuse custom files and redirections', async (t) => {
  const { put, connect, read, project, paths, env, home, snap, enable, change } = fixture(t)
  put(
    '.claude/settings.json',
    JSON.stringify({ editor: 'keep', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo keep' }] }] } }),
  )
  for (const [client, file] of [
    ['claude', '.claude/settings.json'],
    ['codex', '.codex/hooks.json'],
    ['agy', '.gemini/config/hooks.json'],
  ]) {
    const state = await connect(client)
    assert.ok(state.configured && state.skill)
    const first = read(file)
    await connect(client)
    assert.equal(read(file), first)
    assert.ok(first.includes(paths.cli.replaceAll('\\', '\\\\')))
    const cfg = JSON.parse(first)
    const cmd =
      client === 'agy' ? cfg['agentos-memory'].SessionStart[0].command : cfg.hooks.SessionStart[0].hooks[0].command
    const payload =
      client === 'agy'
        ? { hookEventName: 'SessionStart', conversationId: 'bootstrap', rootConversationId: 'bootstrap' }
        : { hook_event_name: 'SessionStart', session_id: 'bootstrap', source: 'startup' }
    const p = spawnSync(cmd, {
      cwd: project,
      env,
      input: JSON.stringify({ ...payload, cwd: project }),
      shell: true,
      encoding: 'utf8',
    })
    assert.equal(p.status, 0, p.stderr)
    assert.match(p.stdout, /agentos-memory/)
  }
  await connect('claude', false)
  assert.deepEqual(JSON.parse(read('.claude/settings.json')), {
    editor: 'keep',
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo keep' }] }] },
  })
  assert.ok((await snap()).connections.find((c) => c.name === 'codex').configured)
  put('.claude/skills/agentos-memory/SKILL.md', 'custom')
  await assert.rejects(connect('claude'))
  assert.equal(read('.claude/skills/agentos-memory/SKILL.md'), 'custom')
  put('.codex/hooks.json', 'not valid')
  await assert.rejects(connect('codex'))
  if (process.platform !== 'win32') {
    const shadow = path.join(home, 'shadow')
    mkdirSync(shadow)
    symlinkSync(shadow, path.join(project, 'memory'))
    await enable('A')
    await assert.rejects(change('create', { scopeId: 'A' }, { content, shared: true }))
    assert.deepEqual(readdirSync(shadow), [])
  }
})

test('M05: rebuildable SQLite search has no authority over Markdown or withdrawal', async (t) => {
  const { paths, change, cli } = fixture(t)
  const n = await change(
    'create',
    {},
    { content: { ...content, body: '新版支持离线导出 Hello "world".' }, shared: true },
  )
  await change('create', {}, { content: { ...content, body: '离线导出 private-test-content' } })
  const cache = path.join(paths.bank, 'agentos-search.sqlite3')
  const check = () =>
    assert.deepEqual(
      cli(['search', '支持离线', '"world"']).items.map((c) => c.id),
      [n.id],
    )
  check()
  assert.ok(existsSync(cache))
  assert.ok(!readFileSync(cache).includes(Buffer.from('private-test-content')))
  assert.ok(!readFileSync(cache).includes(Buffer.from('新版支持离线导出')))
  assert.equal(cli(['search', '导出']).total, 1)
  assert.equal(cli(['search', 'nothing']).total, 0)
  writeFileSync(cache, 'invalid')
  check()
  assert.equal(readFileSync(cache).subarray(0, 15).toString(), 'SQLite format 3')
  const md = path.join(paths.bank, 'memories', n.id + '.md')
  const saved = readFileSync(md)
  writeFileSync(md, Buffer.concat([saved, Buffer.from('external edit')]))
  assert.equal(cli(['search', '支持离线']).total, 0)
  writeFileSync(md, saved)
  check()
  await change('archive', n)
  assert.equal(existsSync(cache), false)
  assert.equal(cli(['search', '支持离线']).total, 0)
})
test('A11: Dream v1 flags, registry exclusions, relationships, and changing authorized roots', async (t) => {
  const { act, home, put, snap, cli } = fixture(t)
  function entry(id, status, extra = '') {
    put(
      'vault/tasks/' + id + '.md',
      '---\nid: ' +
        id +
        '\ntype: task\ntitle: 测试事项\nstatus: ' +
        status +
        '\n' +
        extra +
        '---\nPrivate source ' +
        id,
    )
  }
  put('vault/manifestation.vault.json', '{"schemaVersion":1}')
  entry('primary', 'doing', 'links: ["done","done","hidden","secret"]\n')
  entry('done', 'done')
  entry('cancel', 'cancelled')
  entry('hidden', 'doing', 'archived: true\n')
  entry('secret', 'doing', 'ai_share: false\n')
  entry('apple', 'doing')
  put('vault/.planner/apple_reminders.json', '{"links":{"apple":{"origin":"apple"}}}')
  await act('memory_sources', { sources: { dream: path.join(home, 'vault') } })
  const request = { key: 'dream', revision: (await snap()).source_revision }
  const before = await act('memory_source', request)
  const primary = before.cards.find((c) => c.id === 'dream:primary')
  assert.match(primary.referenceKey, /^dream:primary@v1-[a-f0-9]{64}$/)
  assert.deepEqual(before.cards.map((c) => c.id).sort(), ['dream:cancel', 'dream:done', 'dream:primary'])
  assert.deepEqual(before.cards.find((c) => c.id === 'dream:primary').links, ['dream:done'])
  assert.equal(cli(['search', 'Private source']).total, 0)
  put('another/manifestation.vault.json', '{"schema_version":1}')
  put('another/tasks/primary.md', '---\nid: primary\ntype: task\ntitle: 另一库\nstatus: doing\n---\nAnother')
  await act('memory_sources', { sources: { dream: path.join(home, 'another') } })
  await assert.rejects(act('memory_source', request))
  const after = await act('memory_source', { ...request, revision: (await snap()).source_revision })
  assert.notEqual(after.cards[0].referenceKey, before.cards.find((c) => c.id === 'dream:primary').referenceKey)
  assert.notEqual(after.cards[0].evidence, primary.evidence)
  assert.ok(!after.cards[0].referenceAliases?.includes('dream:primary'))
})

test('M01: explicit date migration backs up, preserves conflicts, retries safely and ignores symlinks', async (t) => {
  const { project, home, enable, paths, act, snap } = fixture(t)
  const dir = path.join(project, 'memory')
  mkdirSync(path.join(dir, 'daily'), { recursive: true })
  const daily = (name, s) => writeFileSync(path.join(dir, name + '.md'), s)
  daily('2026-02-12', 'unique')
  daily('2026-02-13', 'conflict')
  daily('2026-02-14', 'same')
  daily('2026-02-31', 'invalid date')
  daily('daily/2026-02-13', 'new')
  daily('daily/2026-02-14', 'same')
  if (process.platform !== 'win32') {
    const elsewhere = path.join(home, 'personal.md')
    writeFileSync(elsewhere, 'unrelated')
    symlinkSync(elsewhere, path.join(dir, '2026-02-15.md'))
  }
  await enable('A')
  assert.equal((await snap()).legacyDaily.A, 3)
  const move = () => act('memory_migrate_daily', { scopeId: 'A' })
  assert.equal(await move(), 3)
  assert.equal(await move(), 0)
  assert.equal(readFileSync(path.join(dir, 'daily/2026-02-13.md'), 'utf8'), 'new')
  assert.ok(existsSync(path.join(dir, '2026-02-31.md')))
  assert.equal(readdirSync(path.join(dir, 'daily')).length, 4)
  const roots = path.join(paths.bank, 'projects')
  const backup = path.join(roots, readdirSync(roots)[0], 'daily-backup')
  assert.deepEqual(
    readdirSync(backup)
      .map((n) => readFileSync(path.join(backup, n), 'utf8'))
      .sort(),
    ['conflict', 'same', 'unique'],
  )
  daily('2026-02-13', 'conflict')
  assert.equal(await move(), 1)
  assert.equal(readdirSync(path.join(dir, 'daily')).length, 4)
})
test('M06: no-memory conversation stays isolated after restart without storing its name or prompt', async (t) => {
  const { service, paths, act, projects, home } = fixture(t)
  await act('memory_snapshot')
  assert.equal(await service.isolated('only-this-thread'), false)
  await act('memory_isolate_thread', { thread: 'only-this-thread' })
  const fresh = new service.constructor(
    paths,
    () => projects,
    () => {},
  )
  assert.equal(await fresh.isolated('only-this-thread'), true)
  assert.equal(await fresh.isolated('another'), false)
  assert.doesNotMatch(readdirSync(path.join(home, '.agentos/memory/no-memory')).join(''), /only-this-thread/)
})

test('A20: moving the packaged CLI repairs only owned entries, custom skills and hooks survive', async (t) => {
  const { home, paths, put, read, connect, service, projects } = fixture(t)
  const { copyFileSync } = await import('node:fs')
  const conf = {
    editor: 'unrelated',
    hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo keep' }] }] },
  }
  put('.claude/settings.json', JSON.stringify(conf))
  await connect('claude')
  const moved = { ...paths, cli: path.join(home, 'New App', path.basename(paths.cli)) }
  mkdirSync(path.dirname(moved.cli))
  copyFileSync(paths.cli, moved.cli)
  const updated = new service.constructor(
    moved,
    () => projects,
    () => {},
  )
  const snap = async () => (await updated.action('memory_snapshot', {})).connections.find((c) => c.name === 'claude')
  assert.equal((await snap()).repair, true)
  const state = await updated.action('memory_connect', { name: 'claude', enabled: true })
  assert.equal(state.repair, false)
  assert.equal(state.configured, true)
  const hooks = read('.claude/settings.json')
  assert.ok(hooks.includes('New App'))
  assert.ok(!hooks.includes('target/debug'))
  assert.ok(hooks.includes('echo keep'))
  const skill = '.claude/skills/agentos-memory/SKILL.md'
  put(skill, read(skill) + '\nCustom')
  assert.ok((await snap()).conflict)
  await assert.rejects(updated.action('memory_connect', { name: 'claude', enabled: true }))
  await updated.action('memory_connect', { name: 'claude', enabled: false })
  assert.deepEqual(JSON.parse(read('.claude/settings.json')), conf)
  assert.ok(read(skill).includes('Custom'))
  if (process.platform !== 'win32') {
    const shadow = path.join(home, 'unrelated')
    mkdirSync(shadow)
    symlinkSync(shadow, path.join(home, '.agents'))
    await assert.rejects(connect('codex'))
    assert.deepEqual(readdirSync(shadow), [])
    assert.equal(existsSync(path.join(home, '.codex/hooks.json')), false)
  }
})

test('M06: isolated host excludes old daily notes, user settings and native memory skills but keeps project rules', async (t) => {
  const { home, project } = fixture(t)
  const { buildSync } = await import('esbuild')
  const today = new Date()
  const day =
    [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join(
      '-',
    ) + '.md'
  const samples = {
    'MEMORY.md': 'SYNTHETIC_PROJECT_SECRET',
    'AGENTS.md':
      'KEEP_POLICY\n<!-- AgentOS Agent Mode: start -->\nSYNTHETIC_AUTO_RULE\n<!-- AgentOS Agent Mode: end -->',
    ['memory/daily/' + day]: 'SYNTHETIC_DAILY_SECRET',
    '.agents/skills/userbank/SKILL.md': '---\nname: userbank\ndescription: SYNTHETIC_USERBANK\n---\ntext',
    '.agents/skills/agentos-memory/SKILL.md': '---\nname: agentos-memory\ndescription: SYNTHETIC_SKILL\n---\ntext',
  }
  for (const [file, body] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(project, file)), { recursive: true })
    writeFileSync(path.join(project, file), body)
  }
  const runner = path.join(home, 'context.cjs')
  buildSync({
    entryPoints: [path.resolve(import.meta.dirname, '../../../electron/agent-context.ts')],
    outfile: runner,
    define: { 'import.meta.url': JSON.stringify(pathToFileURL(runner).href) },
    bundle: true,
    platform: 'node',
    target: 'node20',
  })
  const run = (skip) => {
    const test = spawnSync(
      process.execPath,
      [
        '-e',
        "require(process.argv[1]).buildRuntimeContext(process.cwd(),{enabled:true,user:'SYNTHETIC_USER',identity:'SYNTHETIC_IDENTITY'},'zh',false,process.argv[2]==='true').then(c=>console.log(c.appendSystemPrompt))",
        runner,
        String(skip),
      ],
      {
        cwd: project,
        env: { HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot, PATH: process.env.PATH },
        encoding: 'utf8',
      },
    )
    assert.equal(test.status, 0, test.stderr)
    return test.stdout
  }
  const standard = run(false)
  for (const tag of [
    'SYNTHETIC_DAILY_SECRET',
    'SYNTHETIC_PROJECT_SECRET',
    'SYNTHETIC_USER',
    'SYNTHETIC_SKILL',
    'SYNTHETIC_IDENTITY',
    'SYNTHETIC_USERBANK',
  ])
    assert.ok(standard.includes(tag), tag)
  const isolated = run(true)
  assert.doesNotMatch(isolated, /SYNTHETIC_/)
  assert.match(isolated, /KEEP_POLICY/)

  // Existing projects can contain the exact pre-0.5 paragraph as well as manual instructions.
  const stock = [
    [
      '### 记忆约定',
      '',
      '- 每日笔记放在 `memory/YYYY-MM-DD.md`。',
      '- 长期记忆放在 `MEMORY.md`。',
      '- 在完成一次具体工作后，把变更、结论、涉及的文件及未结案项记入当日日记。',
      '- 对未来会话仍重要的偏好、事实或决策同步沉淀进 `MEMORY.md`。',
      '- 除非用户明确要求记住，否则不要保存密钥。',
    ].join('\n'),
    [
      '### Memory discipline',
      '',
      '- Daily notes live in `memory/YYYY-MM-DD.md`.',
      '- Long-term memory lives in `MEMORY.md`.',
      '- After completing work, append what changed, decisions made, touched files, and open loops to today’s daily note.',
      '- Promote durable preferences, facts, and decisions into `MEMORY.md` when they should carry across sessions.',
      '- Do not store secrets unless the user explicitly asks you to remember them.',
    ].join('\n'),
  ]
  const file = path.join(project, 'AGENTS.md')
  for (const paragraph of stock) {
    const body = [
      'KEEP_BEFORE',
      '<!-- AgentOS Agent Mode: start -->',
      'KEEP_WITHIN',
      paragraph,
      '<!-- AgentOS Agent Mode: end -->',
      'KEEP_AFTER',
    ].join('\n').replaceAll('\n', '\r\n')
    writeFileSync(file, body)
    const active = run(false)
    assert.match(active, /KEEP_BEFORE[\s\S]+KEEP_WITHIN[\s\S]+agentos-memory[\s\S]+KEEP_AFTER/)
    assert.doesNotMatch(active, /在完成一次具体工作后|After completing work, append/)
    assert.equal(readFileSync(file, 'utf8'), body)
    const custom = body.replace('YYYY-MM-DD', 'CLIENT-YYYY-MM-DD')
    writeFileSync(file, custom)
    assert.match(run(false), /CLIENT-YYYY-MM-DD/)
    assert.equal(readFileSync(file, 'utf8'), custom)
    const noMemory = run(true)
    assert.match(noMemory, /KEEP_BEFORE[\s\S]+KEEP_AFTER/)
    assert.doesNotMatch(noMemory, /KEEP_WITHIN|CLIENT-YYYY-MM-DD|SYNTHETIC_/)
  }
})
test('A19: host offers the bundled Skill on demand without installing it globally', async (t) => {
  const { enable, service, paths, project, act } = fixture(t)
  const ask = (prompt) =>
    service.turn({ cwd: project, thread: 'host', backend: 'codex', request: 'turn', projectId: 'A', prompt })
  assert.match(await ask('帮我记住离线导出'), /未授权直接写入，只可提出建议/)
  await enable('A')
  assert.equal(await ask('写几个单元测试'), '')
  const guide = await ask('请记住，项目需离线导出')
  assert.ok(guide.includes(paths.cli))
  assert.match(guide, /memory write/)
  assert.doesNotMatch(guide, /同文同范围|\{\{CLI\}\}/)
  assert.match(await ask('整理记忆'), /同文同范围/)
  assert.equal(await ask('这次不要记住'), '')
  await act('memory_isolate_thread', { thread: 'host' })
  assert.equal(await ask('请记住这个偏好'), '')
})
test('M01: protected index sections are validated before publishing and external edits change the page feed', async (t) => {
  const { enable, cli, project, act, snap } = fixture(t)
  await enable('A')
  const index = path.join(project, 'memory.md')
  const invalid = '# My memory\n<!-- AgentOS memory index -->\nI own this\n'
  writeFileSync(index, invalid)
  const input = { scope: 'project', request_id: 'same-token', ...content }
  cli(['write'], input, project, false)
  assert.equal(readFileSync(index, 'utf8'), invalid)
  assert.equal(cli(['overview', '--scope', 'project']).total, 0)
  writeFileSync(index, '# Keep this\n')
  const note = cli(['write'], input)
  assert.equal(cli(['write'], input).id, note.id)
  assert.match(readFileSync(index, 'utf8'), /^# Keep this\n<!-- AgentOS memory index -->/)
  const doc = path.join(project, 'memory/entries', note.id + '.md')
  const before = await act('memory_feed')
  writeFileSync(doc, readFileSync(doc, 'utf8').replace('Offline first', 'External edit invalidates the seal'))
  assert.notEqual(await act('memory_feed'), before)
  assert.equal((await snap()).cards.find((c) => c.id === note.id).status, 'private')
  assert.equal(cli(['overview', '--scope', 'project']).total, 0)
})

test('M05-06: optional usage records retain no queries or note text, expire and remain separate from revocations', async (t) => {
  const { act, cli, change, paths, snap } = fixture(t)
  const note = await change(
    'create',
    {},
    { content: { ...content, title: 'Sample-A', body: 'unique text only in the note' }, shared: true },
  )
  const file = path.join(paths.bank, 'agentos-usage.json')
  cli(['read', note.id])
  assert.equal(existsSync(file), false)
  await assert.rejects(act('memory_retention', { days: 2000 }))
  await act('memory_retention', { days: 7 })
  assert.equal((await snap()).access.usage_days, 7)
  cli(['search', 'unique text'])
  cli(['read', note.id], undefined, undefined, true, { AGENTOS_MEMORY_CLIENT: 'codex' })
  const raw = readFileSync(file, 'utf8')
  assert.doesNotMatch(raw, /Sample-A|unique text/)
  assert.ok(!raw.includes(note.id))
  const read = () => act('memory_usage', { id: note.id })
  const events = await read()
  assert.deepEqual(
    events.map((e) => e.operation),
    ['read', 'search'],
  )
  assert.equal(events[0].client, 'codex')
  const saved = JSON.parse(raw)
  saved[0].at -= 86400 * 7
  writeFileSync(file, JSON.stringify(saved))
  assert.equal((await read()).length, 1)
  const archived = await change('archive', note)
  assert.equal((await read())[0].current, false)
  await act('memory_retention', { days: 0 })
  assert.equal(existsSync(file), false)
  assert.equal(cli(['search']).total, 0)
  assert.equal((await change('delete', archived)).status, 'deleted')
  await assert.rejects(read())
})

test('M04: a project removal revokes both the main and additional paths without granting a new root', async (t) => {
  const { paths, enable, cli, service, project, other, extra, projects, act } = fixture(t)
  await service.detachProject('A')
  assert.ok(!existsSync(paths.bank))
  await enable('A')
  const note = cli(['write'], { ...content, scope: 'project', request_id: 'grant-a' })
  assert.equal(cli(['read', note.id, '--scope', 'project'], undefined, extra).body, content.body)
  await service.detachProject('A')
  projects[0].root = other
  for (const folder of [project, extra, other]) cli(['overview', '--scope', 'project'], undefined, folder, false)
  assert.equal((await act('memory_snapshot')).access.projects.length, 0)
  assert.ok(existsSync(path.join(project, 'memory', 'entries', note.id + '.md')))
})

test('M02/04: reconnecting the same folder requires a fresh project revision without changing the file', async (t) => {
  const { enable, cli, project } = fixture(t)
  await enable('A')
  const data = { scope: 'project', request_id: 'before', ...content }
  const first = cli(['write'], data)
  const file = path.join(project, 'memory/entries', first.id + '.md')
  const bytes = readFileSync(file)
  assert.equal(cli(['overview', '--scope', 'project']).items[0].revision, first.revision)
  await enable('A', false)
  await enable('A')
  const read = cli(['read', first.id, '--scope', 'project'])
  assert.notEqual(read.revision, first.revision)
  assert.equal(read.revision, cli(['search', 'offline', '--scope', 'project']).items[0].revision)
  cli(['write'], data, project, false)
  const update = { ...data, id: first.id, base: first.revision, request_id: 'older', body: 'Changed' }
  cli(['update'], update, project, false)
  assert.deepEqual(readFileSync(file), bytes)
  assert.equal(cli(['update'], { ...update, request_id: 'fresh', base: read.revision }).status, 'updated')
})

test('A21: a failed second connection is reversible without restoring withdrawn data or losing new suggestions', async (t) => {
  const { change, connect, put, read, cli, snap, home } = fixture(t)
  const original = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo original' }] }] }, other: 'keep' }
  put('.codex/hooks.json', JSON.stringify(original))
  put('.claude/settings.json', '{invalid from user')
  const card = await change('create', {}, { content, shared: true })
  const proof = read('.agentos/memory/confirmed/' + card.id)
  const oldFile = read('.agentos/memory/memories/' + card.id + '.md')
  assert.equal((await connect('codex')).configured, true)
  const suggestion = cli(['propose'], { action: 'add', title: 'Pending work', body: 'Synthetic addition' })
  await change('archive', card)
  await assert.rejects(connect('claude'))
  await connect('codex', false)
  assert.deepEqual(JSON.parse(read('.codex/hooks.json')), original)
  assert.equal(read('.claude/settings.json'), '{invalid from user')
  assert.equal(existsSync(path.join(home, '.gemini/config/hooks.json')), false)
  assert.equal(existsSync(path.join(home, '.agents/skills/agentos-memory/SKILL.md')), false)
  assert.equal((await snap()).cards.find((x) => x.id === suggestion.id).status, 'pending')
  put('.agentos/memory/memories/' + card.id + '.md', oldFile)
  put('.agentos/memory/confirmed/' + card.id, proof)
  assert.equal(cli(['overview']).total, 0)
  assert.equal(cli(['search', 'Offline']).total, 0)
  assert.equal((await snap()).cards.find((x) => x.id === suggestion.id).status, 'pending')
})

test('C01: disconnecting an unowned client is a no-op, including exact manual snippets and missing settings', async (t) => {
  const { connect, put, read, home } = fixture(t)
  await connect('claude', false)
  assert.equal(existsSync(path.join(home, '.claude/settings.json')), false)
  await connect('codex')
  const config = read('.codex/hooks.json')
  const skill = read('.agents/skills/agentos-memory/SKILL.md')
  await connect('codex', false)
  put('.codex/hooks.json', config)
  put('.agents/skills/agentos-memory/SKILL.md', skill)
  await connect('codex', false)
  assert.equal(read('.codex/hooks.json'), config)
  assert.equal(read('.agents/skills/agentos-memory/SKILL.md'), skill)
})

test('A10/12: both agy locations share one newest-150 cap and Codex headings stay distinct', async (t) => {
  const { put, snap, act, cli, home, revealed, read } = fixture(t)
  const { utimesSync } = await import('node:fs')
  for (let i = 0; i < 152; i++) {
    const folder = i % 2 ? 'antigravity-cli' : 'antigravity'
    const file = '.gemini/' + folder + '/brain/session' + i + '/plan.md'
    put(file, 'Item ' + i)
    utimesSync(path.join(home, file), new Date(2020, 0, 1), new Date(2020, 0, 1, 0, 0, i))
  }
  put('.gemini/antigravity-cli/brain/session149/nested/unexpected.md', 'should not read')
  put('.gemini/antigravity-cli/brain/session149/chat.jsonl', 'hidden')
  put(
    '.codex/memories/MEMORY.md',
    '# Group one\nA\n## subsection\n~~~\n# Fenced header\n~~~\n# Task Group: Group two\nB\n# 第三组\n测试',
  )
  put('.codex/memories/extensions/ad_hoc/notes/local.md', 'Local addition')
  put('.codex/memories/rollout_summaries/ignored.jsonl', 'not a note')
  put('.claude/projects/abc/memory/TOPIC.md', 'allowed')
  put('.claude/projects/abc/dialog.md', 'not a memory')
  assert.equal((await snap()).sources.agy, false)
  await act('memory_sources', { sources: { codex: true, agy: true, claude: true } })
  const revision = (await snap()).source_revision
  const batch = async (key) => (await act('memory_source', { key, revision })).cards
  const items = await batch('agy')
  assert.equal(items.length, 150)
  assert.equal(items[0].body, 'Item 151')
  assert.equal(items[149].body, 'Item 2')
  assert.equal(items[0].project, 'session151')
  assert.equal(new Set(items.map((c) => c.id)).size, 150)
  await act('memory_reveal', { id: items[0].id })
  assert.equal(revealed[0], path.join(home, '.gemini/antigravity-cli/brain/session151/plan.md'))
  assert.equal(read('.gemini/antigravity-cli/brain/session151/plan.md'), 'Item 151')
  const index = await batch('codex')
  assert.deepEqual(
    index.map((c) => c.title),
    ['Group one', 'Group two', '第三组', 'local'],
  )
  assert.match(index[0].body, /# Fenced header/)
  assert.deepEqual(
    (await batch('claude')).map((c) => c.body),
    ['allowed'],
  )
  assert.equal(cli(['overview']).total, 0)
})

test('A13: externally configured old SQLite survives moves, rejects a missing target and remains private', async (t) => {
  const { act, put, paths, home, cli } = fixture(t)
  const { renameSync } = await import('node:fs')
  const call = (op, fields = {}) => act('legacy_local', { request: { op, ...fields } })
  await call('add', { table: 'preference', content: 'Synthetic record', keywords: ['existing'] })
  const dir = path.join(home, 'external')
  mkdirSync(dir)
  const dest = path.join(dir, 'profile.db')
  renameSync(path.join(paths.bank, 'legacy/profile_data.db'), dest)
  const config = (filename) =>
    put('.agentos/memory/legacy/config.json', JSON.stringify({ database: { path: dir, filename } }))
  config('profile.db')
  const [item] = (await call('snapshot')).preference
  assert.equal(item.content, 'Synthetic record')
  await call('edit', {
    table: 'preference',
    id: item.id,
    revision: item.revision,
    content: 'Visible locally',
    keywords: [],
  })
  assert.equal((await call('snapshot')).preference[0].content, 'Visible locally')
  assert.equal(cli(['overview']).total, 0)
  config('missing.db')
  await assert.rejects(call('snapshot'))
  await assert.rejects(call('add', { table: 'preference', content: 'no fallback' }))
  assert.equal(existsSync(path.join(dir, 'missing.db')), false)
  assert.equal(existsSync(path.join(paths.bank, 'legacy/profile_data.db')), false)
  config('../profile.db')
  await assert.rejects(call('snapshot'))
})

test('A12: select named profile files before reading and store independent private copies', async (t) => {
  const { act, snap, put, home, change, cli } = fixture(t)
  put('context/README.md', '# Directory')
  put('context/目标.md', 'Goal')
  put('context/me.md', '# My profile')
  put('context/big.md', 'x'.repeat(1024 * 1024 + 1))
  put('context/products/me.md', 'Product information')
  put('other.md', 'Private file')
  await act('memory_sources', { sources: { context: path.join(home, 'context') } })
  const query = { key: 'context', revision: (await snap()).source_revision }
  const select = (files) => act('memory_source', { ...query, files })
  const { cards, warnings } = await select(['me.md'])
  assert.deepEqual(
    cards.map((x) => x.body),
    ['# My profile'],
  )
  assert.deepEqual(warnings, [])
  assert.deepEqual((await select([])).cards, [])
  await assert.rejects(select(['../other.md']))
  await assert.rejects(select(['products/me.md']))
  const source = cards[0]
  const note = await change(
    'create',
    {},
    {
      content: { kind: 'identity', title: 'Profile', body: source.body },
      links: [source.evidence + ':' + source.revision],
    },
  )
  assert.equal(note.status, 'private')
  put('context/me.md', 'Updated profile')
  assert.notEqual((await select(['me.md'])).cards[0].revision, source.revision)
  await act('memory_sources', { sources: {} })
  assert.equal((await snap()).cards[0].body, source.body)
  assert.equal(cli(['overview']).total, 0)
})

test('M01/M06: Agent Mode drafts do not ask agents to persist every turn or duplicate CLI memory', async (t) => {
  const { home, project, other } = fixture(t)
  const { buildSync } = await import('esbuild')
  const runner = path.join(home, 'templates.cjs')
  buildSync({
    entryPoints: [path.resolve(import.meta.dirname, '../../../electron/agent-mode-files.ts')],
    outfile: runner,
    bundle: true,
    platform: 'node',
    target: 'node20',
  })
  const { createRequire } = await import('node:module')
  const { AgentModeFileService } = createRequire(import.meta.url)(runner)
  const settings = { readModeState: () => ({ enabled: true, todoEnabled: false }), saveModeState() {} }
  const ensureAgentModeFiles = async (root, store, locale) => {
    const service = new AgentModeFileService(store, () => root)
    const preview = await service.run('fixture', { type: 'preview', intent: 'enable' }, locale)
    assert.equal(preview.ok, true)
    return service.run('fixture', { type: 'confirm', token: preview.token }, locale)
  }
  for (const [locale, cwd] of [['zh', project], ['en', other]]) {
    const manual = '# User project\nKeep this policy and the manual notes.\n'
    writeFileSync(path.join(cwd, 'AGENTS.md'), manual)
    writeFileSync(path.join(cwd, 'memory.md'), 'Existing handwritten index\n')
    const read = (p) => readFileSync(path.join(cwd, p), 'utf8')
    assert.equal((await ensureAgentModeFiles(cwd, settings, locale)).ok, true)
    const current = read('AGENTS.md')
    assert.ok(current.startsWith(manual))
    assert.match(current, /agentos-memory/)
    assert.match(current, /memory\/daily\/YYYY-MM-DD\.md/)
    assert.match(current, /无记忆|memory-free/)
    assert.doesNotMatch(current, /在完成一次具体工作后|After completing work, append|Promote durable|除非用户明确要求记住|secrets unless/)
    assert.match(read('CLAUDE.md'), /无记忆|memory-free/)
    assert.equal(read('memory.md'), 'Existing handwritten index\n')
    assert.equal((await ensureAgentModeFiles(cwd, settings, locale)).ok, true)
    assert.equal(read('AGENTS.md'), current)
  }
})

test('personal recall works across backends and unbound projects with writes off, never reads a private revision', async t => {
  const { service, project, change, cli, act, enable, snap, connect, home } = fixture(t)
  const ask = (prompt, backend = 'claude-code') => service.turn({cwd:project,thread:backend,backend,request:'one',projectId:'A',prompt})
  const identity = { ...content, kind:'identity', body:'SYNTHETIC_PERSON' }
  const original = await change('create', {}, {content:identity})
  assert.doesNotMatch(await ask('我是谁'), /SYNTHETIC_PERSON/)
  const shared = await change('edit', original, {content:identity, shared:true})
  await change('create', {}, {content:{...content,kind:'goal',body:'OTHER_GOAL'},shared:true})
  for (const backend of ['claude-code','deepseek-harness','codex','antigravity']) {
    const result = await ask('我是谁？', backend)
    assert.match(result,/SYNTHETIC_PERSON/)
    assert.doesNotMatch(result,/OTHER_GOAL/)
  }
  assert.match(await ask('我的目标是什么'),/OTHER_GOAL/)
  assert.equal(await ask('把“我是谁”译成英文'), '')
  assert.equal(await ask('不要使用记忆，我是谁'), '')
  assert.equal((await snap()).access.personal,false)
  cli(['write'],{...content,scope:'personal',request_id:'blocked'},project,false)
  await act('memory_isolate_thread',{thread:'codex'})
  assert.equal(await ask('我是谁','codex'),'')
  await change('edit',shared,{content:identity,shared:false})
  assert.doesNotMatch(await ask('who am I?'),/SYNTHETIC_PERSON/)
  await enable('A')
  const p = await change('create',{scopeId:'A'},{content,shared:true})
  const ref = cli(['read',p.id,'--scope','project'])
  const req = {scope:'project',id:p.id,base:ref.revision,request_id:'remove',reason:'please remove'}
  const receipt = cli(['forget'],req)
  const proposal = (await snap()).cards.find(c=>c.id===receipt.id)
  assert.equal(proposal.status,'pending')
  assert.equal((await change('approve',proposal)).status,'archived')
  assert.equal(cli(['overview','--scope','project']).total,0)
  cli(['forget'],req,project,false)
  assert.equal((await connect('dsh')).configured,true)
  assert.ok(existsSync(path.join(home,'.dsh/skills/agentos-memory/SKILL.md')))
  assert.equal(existsSync(path.join(home,'.dsh/hooks.json')),false)
  assert.equal((await connect('dsh',false)).configured,false)
})

test('AgentOS moves forward once, preserving seals and thread opt-outs without merging the old bank', async t => {
  const {home, paths, change, enable, act, cli, read} = fixture(t)
  const note = await change('create', {}, {content, shared:true})
  await enable()
  await act('memory_isolate_thread', {thread:'private'})
  const {renameSync, unlinkSync, rmSync} = await import('node:fs')
  const old = path.join(home,'.userbank')
  renameSync(paths.bank, old)
  unlinkSync(path.join(home,'.agentos/.memory-initialized'))
  const { MemoryService } = (await import(pathToFileURL(path.join(home, 'service.cjs')).href)).default
  const fresh = new MemoryService(paths, () => [], () => {})
  assert.equal(await fresh.isolated('private'), true)
  assert.equal(cli(['overview']).total, 1)
  assert.equal(read('.agentos/memory/memories/'+note.id+'.md'), read('.userbank/memories/'+note.id+'.md'))
  assert.equal(read('.agentos/memory/agentos.json'),read('.userbank/agentos.json'))
  rmSync(paths.bank, {recursive:true})
  assert.equal(cli(['overview']).total,0)
  assert.ok(existsSync(old))
})

test('migration rejects links without creating a partial bank', {skip:process.platform==='win32'}, t => {
  const {home,paths,put,cli} = fixture(t)
  put('.userbank/agentos.json','{}')
  put('.userbank/write.lock','')
  symlinkSync(home,path.join(home,'.userbank/memories'))
  assert.match(cli(['init'],undefined,undefined,false), /链接/)
  assert.equal(existsSync(paths.bank),false)
})

test('AC-WX-13: assistant recall returns only confirmed shared revisions for authorized roots', async t=>{
  const {service,enable,change,projects}=fixture(t)
  await enable()
  await enable('A')
  const content={kind:'note',title:'微信记录',body:'公开约定',project:''}
  await change('create',{},{content,shared:true})
  await change('create',{scopeId:'A'},{content:{...content,body:'项目约定'},shared:true})
  await change('create',{scopeId:'A'},{content:{...content,body:'仅本人'},shared:false})
  const read=()=>service.assistantRecall('我的记忆 微信记录',['A','B'])
  assert.deepEqual((await read()).map(r=>r.snippet).sort(),['公开约定','项目约定'].sort())
  await enable('',false)
  assert.deepEqual((await read()).map(r=>r.snippet),['项目约定'])
  projects[0].root=projects[1].root
  assert.deepEqual(await read(),[])
})
