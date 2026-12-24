import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { seedReader } from './index.mjs'

const book = 'learningOS/personal/weread/阅读站.sqlite'
const calendar = 'runs/schedule/run-stats.sqlite'
const digest = value => createHash('sha256').update(value).digest('hex')
const readJson = path => JSON.parse(readFileSync(path, 'utf8'))

function temporary(t) {
  const parent = mkdtempSync(join(dirname(fileURLToPath(import.meta.url)), '.fixture-test-'))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  return join(parent, '阅读样本')
}

function rows(file, sql) {
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false })
  try { return db.prepare(sql).all() } finally { db.close() }
}

test('跨月 30 天、八项日历指标与四栏日报的晨检和补交记录一致', t => {
  const root = temporary(t)
  seedReader(root)
  const days = rows(join(root, calendar), 'SELECT day,data FROM daily ORDER BY day')
  assert.equal(days.length, 30)
  assert.equal(days[0].day, '2026-11-25')
  assert.equal(days.at(-1).day, '2026-12-24')
  for (const { day, data } of days) {
    const run = JSON.parse(data)
    assert.equal(run.seen, true)
    for (const key of ['failures', 'deferred', 'minutes', 'materials', 'calls', 'tokens', 'cost']) {
      assert.ok(Number.isFinite(run[key]), day + ' ' + key)
    }
    assert.equal(run.tokens, run.input + run.output)
    const checked = day !== '2026-12-05'
    const missing = day === '2026-12-21'
    const deferred = day === '2026-12-13'
    assert.equal(run.existing.length, missing ? 3 : 4)
    assert.equal(run.existing.includes('技术日报'), !missing)
    const receipt = join(root, 'runs/schedule/deadline-' + day + '.json')
    assert.equal(existsSync(receipt), checked)
    if (checked) {
      const expected = missing ? ['技术日报'] : deferred ? ['产品日报'] : []
      assert.deepEqual(readJson(receipt).missing, expected)
      assert.deepEqual(Object.keys(run.reports).filter(name => !run.reports[name].ok), expected)
    }
  }
})

test('五个栏目逐篇比对索引、Markdown 与发布回执，缺报日不生成技术日报或对应主线依赖', t => {
  const root = temporary(t)
  const { ids, last } = seedReader(root)
  const reports = rows(join(root, book), "SELECT id,day,grp,payload FROM item WHERE kind='report'")
  assert.equal(reports.length, 149)
  assert.deepEqual([...new Set(reports.map(row => row.grp))].sort(), ['情报日报', '需求痛点日报', '技术日报', '产品日报', '今日主线'].sort())
  const missing = '2026-12-21'
  assert.equal(reports.filter(row => row.day === missing).length, 4)
  assert.equal(ids[missing].tech, undefined)
  assert.equal(existsSync(join(root, 'daily-reports/技术日报', missing + '.md')), false)
  assert.equal(existsSync(join(root, 'runs/delivery', missing, 'sources/tech.json')), false)
  assert.match(readFileSync(join(root, 'daily-reports/今日主线', last + '.md'), 'utf8'), /^# 上次读到哪里了/m)
  for (const { day, grp, id, payload } of reports) {
    const key = Object.keys(ids[day]).find(k => ids[day][k] === id)
    const row = JSON.parse(payload)
    assert.equal(row.filename, grp + '/' + day + '.md')
    const text = readFileSync(join(root, 'daily-reports', row.filename), 'utf8')
    assert.equal(row.md, text)
    const receipt = join(root, 'runs/delivery', day)
    const { published } = readJson(join(receipt, 'sources', key + '.json'))
    const source = readJson(join(receipt, 'manifest.json')).sources[key]
    assert.equal(source.checked, true)
    assert.equal(source.version, published.version.slice(0, 12))
    assert.equal(source.content_version, published.content_version)
    assert.equal(published.inputs.report_md_sha, digest(text))
    if (key === 'threads') {
      assert.equal(Object.hasOwn(published.inputs.dep_reports, 'tech'), day !== missing)
      assert.equal(Object.keys(published.inputs.dep_reports).length, day === missing ? 3 : 4)
    }
  }
})

test('缺少临时库时只读打开失败，重新准备不能覆盖数据库或手动修改的原稿', t => {
  const root = temporary(t)
  seedReader(root)
  const original = join(root, 'daily-reports/今日主线/2026-12-24.md')
  writeFileSync(original, '保留这份手动修改')
  const hash = digest(readFileSync(join(root, book)))
  assert.throws(() => seedReader(root), /已有阅读数据/)
  assert.equal(readFileSync(original, 'utf8'), '保留这份手动修改')
  assert.equal(digest(readFileSync(join(root, book))), hash)
  for (const relative of [calendar, book]) {
    const path = join(root, relative)
    rmSync(path)
    assert.throws(() => rows(path, 'SELECT 1'), { code: 'ERR_SQLITE_ERROR' })
    assert.equal(existsSync(path), false)
    assert.throws(() => seedReader(root), /已有阅读数据/)
    assert.equal(existsSync(path), false)
  }
})

test('情报正文和回执固定第 1 版，判断索引、问题进展分别显示后续状态', t => {
  const root = temporary(t)
  const { last } = seedReader(root)
  const data = relative => readJson(join(root, relative))
  const projection = 'daily-reports/情报日报/' + last + '.json'
  const { published } = data('runs/delivery/' + last + '/sources/brief.json')
  assert.equal(digest(readFileSync(join(root, projection))), published.inputs.projection_sha)
  const { report, items } = data(projection)
  const body = readFileSync(join(root, report), 'utf8')
  assert.equal(digest(body), published.inputs.report_md_sha)
  assert.match(body, /^### 上次读到哪里了〔B-2026-12-24-1〕$/m)
  assert.match(body, /记录里有 37 次初筛调用/)
  const [entry] = items
  assert.equal(entry.id, 'B-2026-12-24-1')
  assert.deepEqual(entry.links.judgments, [{ id: 'reading-resume', version: 1 }])
  assert.deepEqual(entry.links.pending, ['q-20261224-1'])
  const [pin] = entry.links.judgments
  const versions = 'cortexOS/judgments/' + pin.id + '/versions/'
  const first = data(versions + '00000001.json')
  const latest = data(versions + '00000002.json')
  assert.equal(first.version, pin.version)
  assert.equal(first.record.headline, '重新打开时回到上次的文稿')
  assert.equal(latest.base_version, first.version)
  assert.equal(latest.record.headline, '恢复阅读还要定位到原段落')
  const { headline, statement, lifecycle } = latest.record
  assert.deepEqual(data('cortexOS/index.json').judgments, [{ id: pin.id, version: 2, headline, statement, lifecycle }])
  assert.ok(first.saved_at < published.verified_at && published.verified_at < latest.saved_at)
  const question = data('cortexOS/pending/' + entry.links.pending[0] + '.json')
  assert.equal(question.question, '原文改版后，怎么找回上次读到的那一段？')
  assert.deepEqual(question.origin, { path: report, entry: entry.id })
  assert.deepEqual(question.judgment, pin)
  assert.deepEqual(question.events.map(event => event.status), ['open', 'partial'])
  assert.ok(question.events[0].at < published.verified_at && question.events[1].at > latest.saved_at)
  assert.equal(question.events[1].remaining, question.remaining)
  assert.equal(question.status, question.events[1].status)
  assert.ok(!body.includes(headline) && !body.includes(question.events[1].note))
  assert.deepEqual(data('daily-reports/情报日报/2026-12-23.json').items[0].links, { judgments: [], pending: [] })
})

test('已有追踪记录时完整保留原文件，并在写入其他目录前停止', t => {
  const root = temporary(t)
  mkdirSync(join(root, 'cortexOS'), { recursive: true })
  const existing = join(root, 'cortexOS/index.json')
  writeFileSync(existing, '既有判断索引')
  assert.throws(() => seedReader(root), /已有阅读数据/)
  assert.equal(readFileSync(existing, 'utf8'), '既有判断索引')
  for (const name of ['learningOS', 'runs', 'daily-reports']) assert.equal(existsSync(join(root, name)), false)
})
