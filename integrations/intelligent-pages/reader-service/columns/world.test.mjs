import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { transformSync } from 'esbuild'
import { Library } from '../library.mjs'
import { createStore } from './world/store.mjs'
import { createData } from './world/data.mjs'
import { worldQueries } from './world.mjs'

function fixture(t, root) {
  const library = new Library(root)
  t.after(() => library.close())
  return createData(createStore(library))
}
// Keep these tests usable under the reader's minimum Node.js 22.13.
const { code } = transformSync(readFileSync(new URL('../../reader-ui/columns/world/chronology.ts', import.meta.url), 'utf8'), {
  loader: 'ts',
  format: 'esm',
})
const { availability, checkMeasurement, validDay, dayEnd, threshold } = await import(
  'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
)

function directory(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'world-test-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
function save(root, name, value) {
  const file = join(root, name)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
}
const lines = (items) => items.map((x) => JSON.stringify(x)).join('\n')

test('partial dates and occurrence windows never become events before their last possible month', () => {
  const { eventRow } = createData(createStore(new Library('')))
  const claims = new Map([
    ['early', { kind: 'intent', day: '2020-02-14', status: 'extracted' }],
    ['report', { kind: 'fact', day: '2021-08', status: 'checked' }],
    ['bad', { kind: 'fact', day: '2019-02-02', status: 'retracted' }],
  ])
  const event = {
    id: 'case',
    occurred_within: { from: '2020-11', until: '2021-06' },
    evidence_refs: [...claims.keys()],
  }
  const e = eventRow(event, claims)
  assert.equal(availability(e, '2020-01'), 'unknown')
  assert.equal(availability(e, '2020-02'), 'announced')
  assert.equal(availability(e, '2021-01'), 'unknown')
  assert.equal(availability(e, '2021-06'), 'later')
  assert.equal(availability(e, '2021-08'), 'known')
  const year = eventRow({ ...event, occurred_at: '2022' }, claims)
  assert.notEqual(availability(year, '2022-11'), 'known')
  assert.equal(availability(year, '2022-12'), 'known')
  assert.equal(eventRow({ ...event, evidence_refs: ['bad', 'early'] }, claims).published, undefined)
  const open = eventRow({ ...event, occurred_within: { from: '2020-09' } }, claims)
  assert.equal(availability(open, '2026-12'), 'unknown')
})
test('the public date accounts for amended text and archive captures, and late or rejected evidence stays out', (t) => {
  const root = directory(t)
  save(root, 'World-State/domains.json', { domains: [], years: { from: 2010, until: 2026 } })
  save(
    root,
    'World-State/registry/sources.jsonl',
    lines([
      { id: 'a', published_at: '2021-01-02', retrieved_at: '2025-01-01' },
      {
        id: 'b',
        locator: { url: 'https://web.archive.org/web/20220205101010/https://example.test/' },
        retrieved_at: '2026-01-01',
      },
      { id: 'c', retrieved_at: '2024-07-05T04:00:00Z' },
    ]),
  )
  save(
    root,
    'World-State/data/claims/c.jsonl',
    lines([
      { id: 'edit', source_ref: 'a', stated_at: '2022-05-04', verification_status: 'checked' },
      { id: 'archive', origin_source_ref: ['a', 'b'], source_ref: 'c', verification_status: 'extracted' },
      { id: 'page', source_ref: 'c', verification_status: 'checked' },
      { id: 'rejected', source_ref: 'a', verification_status: 'rejected' },
    ]),
  )
  const { world, evidence } = fixture(t, root)
  const { dashboard } = world('')
  assert.equal(dashboard.claimCount, 4)
  assert.ok(dashboard.warnings.some((s) => s.includes('指标序列')))
  assert.deepEqual(dashboard.series, [])
  const ids = ['edit', 'archive', 'page', 'rejected', 'archive']
  assert.deepEqual(
    evidence('', ids, '2022-04').map((c) => [c.id, c.day]),
    [['archive', '2022-02-05']],
  )
  assert.deepEqual(
    evidence('', ids, '2022-05').map((c) => c.id),
    ['edit', 'archive'],
  )
  assert.equal(evidence('', ids, '2025-01').at(-1).day, '2024-07-05')
  assert.equal(evidence('', ids).length, 4)
})
test('measurement history carries forward the last best value and respects verification and one-sided bounds', (t) => {
  const root = directory(t)
  save(root, 'Convergence-Ontology/records/_research_updates.json', {
    series: [
      {
        bound: 'lower',
        history: [
          {
            day: '2024-01-01',
            best: 'a',
            first: '2024-01-01',
            evidence: [{ id: 'a', value: 61, status: 'checked' }],
          },
          {
            day: '2024-02-02',
            best: 'a',
            first: '2024-01-01',
            evidence: [{ id: 'b', value: 48, status: 'checked' }],
          },
          {
            day: '2024-03-05',
            best: 'c',
            first: '2024-03-05',
            evidence: [{ id: 'c', value: 83, status: 'extracted' }],
          },
        ],
        notices: [{ public_at: '2024-02' }],
      },
    ],
  })
  const s = fixture(t, root).research('').series[0]
  const check = (at) => checkMeasurement(s, at, '>=', '60')
  assert.equal(check('2023-12-31').latest, undefined)
  assert.deepEqual(check('2024-02-03').latest.refs, ['a', 'b'])
  assert.equal(check('2024-02-03').latest.value, 61)
  assert.equal(check('2024-02-03').first, '2024-01-01')
  assert.equal(check('2024-02-03').notices.length, 0)
  assert.equal(check('2024-02-29').notices.length, 1)
  assert.match(check('2024-03-10').verdict, /待核对/)
  assert.equal(threshold(61, '>=', '99', 'lower'), null)
  assert.equal(threshold(61, '>=', '61', 'lower'), true)
  assert.equal(threshold(61, '<=', '60', 'lower'), false)
  assert.equal(threshold(10, '<=', '10', 'upper'), true)
  assert.equal(threshold(10, '<=', '9', 'upper'), null)
  assert.equal(threshold(10, '>=', '11', 'upper'), false)
  assert.equal(threshold(10, '>=', '', 'lower'), null)
  assert.equal(dayEnd('2024-02'), '2024-02-29')
  assert.equal(validDay('2023-02-29', '2024-03-01'), false)
  assert.equal(validDay('2024-03-02', '2024-03-01'), false)
})
test('paper search uses the linked item and never follows untrusted IDs or escaping symlinks', (t) => {
  const root = directory(t),
    file = join(root, 'reports/v7-library/db/catalog.sqlite')
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec(`
 CREATE TABLE papers(paper_id TEXT,doi TEXT,title TEXT,title_zh TEXT,year INTEGER,file_stem TEXT);
 INSERT INTO papers VALUES ('a','10.1111/one','Test paper','测试论文',2020,'record'),('b','10.1111/two','Unrelated','',2021,'../private'),('c',null,'Symlink','',2022,'escape');
 CREATE TABLE paper_future_items(paper_id,source_kind,source_index,item,evidence_refs_json);
 INSERT INTO paper_future_items VALUES ('a','future_work',1,'研究条件','["q1"]'),('a','future_work',2,'其他条件','[]');
 CREATE TABLE future_capability_links(paper_id,source_kind,source_index,capability_id);
 INSERT INTO future_capability_links VALUES ('a','future_work',1,'voice');`)
  db.close()
  save(root, 'reports/v7-library/records/record.json', { evidence: [{ id: 'q1', quote: '对应原句' }] })
  save(root, 'private.json', { evidence: [{ id: 'private' }] })
  symlinkSync(join(root, 'private.json'), join(root, 'reports/v7-library/records/escape.json'))
  const { papers, paperEvidence } = fixture(t, root)
  assert.equal(papers('', { q: '10.1111/ONE', searchAll: true }).total, 2)
  const result = papers('', { q: '测试论文', searchAll: true, caps: ['voice'] })
  assert.equal(result.total, 1)
  assert.deepEqual(result.items[0].caps, ['voice'])
  assert.deepEqual(result.items[0].refs, ['q1'])
  assert.equal(papers('', { cap: 'voice', q: "' OR 1=1 --" }).total, 0)
  assert.equal(paperEvidence('', 'a')[0].quote, '对应原句')
  for (const key of ['b', 'c', '../private', 'a/../../private'])
    assert.deepEqual(paperEvidence('', key), [])
  const dbReader = new Library(root)
  t.after(() => dbReader.close())
  const dbConn = dbReader.database('reports/v7-library/db/catalog.sqlite')
  assert.throws(() => dbConn.exec('DELETE FROM papers'), /readonly/)
})
test('the knowledge worker exports only the approved methods and handles missing data locally', (t) => {
  const root = directory(t)
  const library = new Library(root)
  t.after(() => library.close())
  const api = worldQueries(library)
  assert.deepEqual(Object.keys(api).sort(), ['dashboard','domain','evidence','papers','paperEvidence','research','updates'].map(k => 'columnWorld.' + k).sort())
  for (const method of ['columnWorld.dashboard', 'columnWorld.research', 'columnWorld.paperEvidence']) {
    const result = api[method]('/etc/passwd')
    assert.ok(result.problem)
    assert.ok(!result.problem.includes(root))
  }
})
