// Offline after scripts/verify-chat-protocols.mjs --live. Only replay this script's
// dedicated synthetic sessions. No personal conversation is written to the fixture.
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { readFileSync, mkdtempSync, realpathSync, utimesSync, statSync, existsSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import assert from 'node:assert/strict'
import fixture from './activity-fixtures.cjs'

const inputs = process.argv.slice(2)
assert.ok(inputs.length, 'Supply one or more temporary protocol-test directories')
const dirs = inputs.map((path) => {
  const dir = realpathSync(path)
  assert.equal(dirname(dir), realpathSync(tmpdir()))
  assert.match(basename(dir), /^agentos-protocol-[\w-]+$/)
  return dir
})
const mod = { exports: {} }
const src = ['sources', 'transcript', 'catalog', 'summary']
  .map((m) => "export * from './electron/activity/" + m + "'")
  .join('\n')
const code = buildSync({
  stdin: { contents: src, resolveDir: process.cwd() },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
})
Function('require', 'module', 'exports', code.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports)
const api = mod.exports
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'agentos-activity-replay-')))
const home = join(dir, 'home')
const catalog = new api.ActivityCatalog(api.activityHomes(homedir(), process.env), dir)
await catalog.scan()
const data = { codex: [], antigravity: [] },
  records = [],
  summary = []
console.log('Isolated replay directory:', dir)
for (const [i, tool] of fixture.ids.entries()) {
  const sourceDir = dirs.find((d) => {
    try {
      return statSync(join(d, tool + '.json')).isFile()
    } catch {
      return false
    }
  })
  assert.ok(sourceDir, tool)
  assert.equal(readFileSync(join(sourceDir, tool, 'child.txt'), 'utf8').trim(), 'MINT-83')
  const { receipt, report, restored } = JSON.parse(readFileSync(join(sourceDir, tool + '.json'), 'utf8'))
  assert.equal(receipt.tool, tool)
  assert.ok(
    report.read && report.main && report.childDone && report.childReply && report.childTool && report.roundTrip,
    tool,
  )
  const top = catalog.sources.get(tool + ':' + receipt.session)
  assert.ok(top && !top.hidden && !top.parent, tool + ' root')
  assert.equal(top.children?.length, 1, tool + ' active child')
  const native = await api.readNative(top)
  const child = native.items.find((x) => x.type === 'subagent')
  assert.ok(child?.result?.includes('MINT-83'), tool + ' nested reply')
  assert.ok(
    child.steps.some((x) => x.type === 'tool' && x.output?.includes('MINT-83')),
    tool + ' nested tool',
  )
  assert.ok(
    native.items.some((x) => x.role === 'assistant' && x.content.includes('AQUA-47') && !x.content.includes('MINT-83')),
    tool + ' main',
  )
  assert.equal(native.incomplete, false)
  const followupFile = join(sourceDir, tool + '-second.json')
  const second = existsSync(followupFile) ? JSON.parse(readFileSync(followupFile, 'utf8')) : undefined
  let total = report.usage
  const assistants = [receipt.assistantId]
  if (second) {
    assert.ok(
      second.pass && second.resumed && second.session === receipt.session && second.threadId === receipt.threadId,
      tool + ' resumed',
    )
    assert.equal(second.samples.length, 1)
    const [delta] = second.samples
    const first = receipt.samples.find((s) => s.session === receipt.session && s.key === delta.key)
    total += delta.counts.total - (delta.cumulative ? first.counts.total : 0)
    assert.ok(total > report.usage)
    assert.equal(
      native.items
        .filter((x) => x.role === 'assistant')
        .at(-1)
        .content.trim(),
      'OK-27',
    )
    assert.deepEqual(
      Object.values(native.messages).map((m) => m.total),
      [report.usage, total - report.usage],
      tool + ' per turn',
    )
    assistants.push(second.assistantId)
  }
  assert.equal(native.total.total, total, tool + ' ledger and native')
  assert.equal(native.items.filter((x) => x.role === 'user').length, second ? 2 : 1, tool + ' user')
  const visible = new Set(catalog.list({ tool, limit: 100000 }, []).rows.map((r) => catalog.visible.get(r.key)?.id))
  assert.equal(visible.has(top.id), true)
  assert.equal(visible.has(top.children[0].id), false)
  // Copy only the enumerated, synthetic parent/child pair into a new restricted CLI home.
  for (const s of [top, ...top.children]) {
    const file =
      fixture.location(home, tool, s.id, s.parent) +
      (s.file.endsWith('.zstd') ? '.zstd' : s.file.endsWith('.zst') ? '.zst' : '')
    assert.equal(realpathSync(s.file), s.file)
    fixture.write(file, readFileSync(s.file))
    utimesSync(file, s.time / 1000, s.time / 1000)
    if (data[tool])
      data[tool].push({
        id: s.id,
        title: s.title,
        model: s.model,
        file,
        time: s.time,
        start: s.start,
        parent: s.parent,
        project: s.project,
        counts: s.counts,
        role: s.role,
      })
  }
  catalog.record(receipt)
  if (second) catalog.record(second)
  const t = await catalog.thread({ threadId: receipt.threadId, assistants, nativeKey: api.sourceKey(top) })
  assert.equal(t.total.total, total)
  assert.deepEqual(
    Object.values(t.messages).map((m) => m.total),
    Object.values(native.messages).map((m) => m.total),
  )
  records.push({ receipt, second, title: top.title, time: top.time, total, items: restored })
  summary.push({
    tool,
    effort: report.effort,
    nextEffort: second?.effort,
    usage: report.usage,
    total,
    actual: top.model || receipt.model,
    main: true,
    child: 1,
    standaloneChild: 0,
  })
}
fixture.makeIndexes(home, data)
const isolated = new api.ActivityCatalog(api.activityHomes(home, {}), dir)
await isolated.scan()
const page = isolated.list({}, [])
assert.equal(page.rows.length, 4)
for (const record of records) {
  const { receipt: r, total } = record
  const row = page.rows.find((s) => s.tool === r.tool)
  assert.equal((await isolated.read(row.key, [])).total.total, total)
  assert.equal(row.title, record.title)
  isolated.record(r)
  if (record.second) isolated.record(record.second)
}
assert.equal(isolated.list({}, []).rows.length, 0)
await isolated.measure()
for (const period of ['week', 'all']) {
  const counts = isolated.overview(period)
  for (const record of records) assert.equal(counts.tools[record.receipt.tool]?.total, record.total)
  assert.equal(
    counts.total.total,
    records.reduce((n, r) => n + r.total, 0),
  )
}
fixture.write(join(dir, 'records.json'), JSON.stringify(records))
fixture.write(join(dir, 'summary.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify(summary))
