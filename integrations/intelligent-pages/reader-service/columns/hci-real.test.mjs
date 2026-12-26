// Opt-in read-only parity check for the installed IntelligentOS V8.3 snapshot.
// Supply all four roots explicitly. Never infer a sibling or modify source files.
import test from 'node:test'
import assert from 'node:assert/strict'
import { Library } from '../library.mjs'
import { hciQueries, ontologyMatches } from './hci.mjs'
import { observations } from './hci-observations.mjs'

const { AGENTOS_HCI_ATLAS_ROOT: atlas, AGENTOS_HCI_ROOT: knowledge,
  AGENTOS_READER_ROOT: reader, AGENTOS_HCI_SITE_ROOT: site } = process.env

test('real HCI V8.3 atlas, catalog, questions, source annotations and world conditions agree', {
  skip: ![atlas, knowledge, reader, site].every(Boolean) && 'Supply all four HCI roots to check the local snapshot.',
}, (t) => {
  const open = () => new Library(atlas, undefined, undefined, undefined, {
    knowledge: { root: knowledge }, reader: { root: reader }, site: { root: site },
  })
  const host = open()
  t.after(() => host.close())
  const before = host.status().libraryRevision
  const methods = hciQueries(host)
  const ask = (name, ...args) => {
    const result = methods['columnHci.' + name](...args)
    assert.equal(result.problem, undefined, name + ': ' + result.problem)
    assert.deepEqual(result.data?.warnings || [], [])
    return result.data
  }
  const db = host.forSource('atlas').database('data/atlas.sqlite')
  const siteDb = host.forSource('site').database('db/hci_questions.db')
  const book = host.forSource('reader').book()
  const map = ontologyMatches(host)
  assert.equal(map.byTopic.size, 375)
  const source = observations(host, db)
  assert.equal(source.direct.size, 298)
  assert.equal(source.items.filter((row) => row.disputed).length, 282)
  assert.equal(source.items.filter((row) => row.variant).length, 15)
  const full = ask('needs')
  assert.deepEqual(
    [full.total, full.papers, full.firstHand, full.unverified, full.needs, full.pains, full.roles],
    [37602, 16217, 23479, 0, 125, 249, 204],
  )
  for (const [evidence, n] of Object.entries({ observed: 8557, reported: 14922, cited: 3118, asserted: 11005 })) {
    assert.equal(ask('needs', { evidence }).total, n)
  }
  const overview = ask('browse')
  assert.equal(overview.total, 16222)
  assert.equal(overview.rows.length, 26)
  const vr = 'hw.glasses_head_worn_devices.vr_headset'
  const concept = ask('concept', map.byTopic.get(vr).namespace, vr)
  assert.equal(concept.summary.n, 344)
  assert.equal(concept.summary.counts.n, 706)
  assert.equal(ask('needs', { topic: vr }).total, 706)
  for (const need of concept.summary.top) assert.equal(ask('needs', { topic: vr, need: need.id }).total, need.n)
  const doi = '10.1145/3746059.3747722'
  const pid = '10.1145_3746059.3747722'
  const study = ask('studies', { id: 'need-proof' })
  assert.equal(study.top[0].item.pid, pid)
  assert.equal(study.top[0].item.number, 'P3')
  assert.equal(study.top[0].sameSection, true)
  assert.equal(study.top[0].locator, '§8.4')
  assert.ok(study.top[0].limitation.includes('通知 API'))
  assert.ok(study.top[0].refs.some((r) => r.id === 'need.autonomy.control'))
  assert.ok(study.related.length)
  const reality = ask('reality', { pid, number: 'P3' })
  for (const id of ['need-proof', 'opp-late-receipt', 'topic-B3']) assert.ok(reality.some((row) => row.item.id === id))
  const paper = ask('browse', { tab: 'papers', doi }).d
  assert.equal(paper.evidence.prompt_version, 'hci-paper-read-v8.3')
  const conditions = ask('conditions', doi)
  assert.ok(conditions.caps.some((cap) => cap.id === 'tcap.agent.computer_use' && cap.measurements > 0))
  const keys = new Set(siteDb.prepare(
    'SELECT database_file,paper_id,paper_year,paper_title FROM papers JOIN questions USING(paper_ref_id) WHERE paper_id IS NOT NULL',
  ).all().map((p) => JSON.stringify([p.database_file, p.paper_id, p.paper_year, p.paper_title])))
  const match = db.prepare('SELECT id,origin,legacy,year,en FROM papers').all()
    .find((p) => keys.has(JSON.stringify([p.origin + '.db', p.legacy, p.year, p.en])))
  assert.ok(match)
  assert.ok(ask('browse', { tab: 'papers', focus: match.id }).d.site.length)
  const retrieval = { candidates: 0, concepts: 0, manual: 0 }
  const topics = book.prepare("SELECT id FROM item WHERE kind='need'").all()
  for (const { id } of topics) {
    const result = ask('studies', { id })
    const kind = result.top.length ? 'candidates' : result.concepts.length ? 'concepts' : 'manual'
    retrieval[kind]++
    assert.equal(new Set(result.top.map((hit) => hit.item.pid)).size, result.top.length)
    assert.ok(result.top.every((hit) => hit.shared.length || hit.matched.length >= 2))
  }
  assert.equal(Object.values(retrieval).reduce((a, b) => a + b, 0), topics.length)
  t.diagnostic(JSON.stringify({ topics: topics.length, retrieval, conditions: conditions.items, reality: reality.length }))
  // 第二批可读取相同索引，但下批撤销知识库后不能残留已经核对过的分级和本体标注。
  const next = open()
  const standalone = new Library(atlas)
  try {
    assert.equal(hciQueries(next)['columnHci.needs']({ evidence: 'firstHand' }).data.total, 23479)
    const partial = hciQueries(standalone)['columnHci.needs']({ pid, number: 'P3' }).data
    assert.equal(partial.rows[0].evidence, 'atlas')
    assert.equal(partial.firstHand, 0)
    assert.deepEqual(partial.rows[0].refs, [])
  } finally {
    standalone.close()
    next.close()
  }
  assert.equal(host.status().libraryRevision, before)
  assert.equal(host.recordsChanged(), false)
})
