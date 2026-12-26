import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Library } from '../../library.mjs'
import { ontologyQueries } from '../ontology.mjs'
import { worldQueries } from '../world.mjs'
import { createOntologyFixture, current, legacy } from './fixture.mjs'

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'reading-links-')))
  const { root, reader } = createOntologyFixture(base)
  const atlas = join(base, 'atlas')
  const sql = (file, text) => {
    mkdirSync(dirname(file), { recursive: true })
    const db = new DatabaseSync(file)
    try { db.exec(text) } finally { db.close() }
  }
  sql(join(root, 'Core-Ontology/dist/ontology_unified.sqlite'), `
    CREATE VIEW canonical_nodes AS SELECT namespace,id,label,status FROM ontology_nodes;
    CREATE TABLE hardware_forms(slug, hardware_id, form, category, flow_json);
    INSERT INTO hardware_forms VALUES('recorder','duplicate','录音机','听觉','{}');
    CREATE TABLE hardware_parts(slug,slot_id,part_name,position);
    INSERT INTO hardware_parts VALUES('recorder','recorder/mic','话筒',1);
    CREATE TABLE hardware_part_types(slot_id,component_id,is_primary);
    CREATE TABLE hardware_sources(slot_id,title,url,locator);
    CREATE TABLE hardware_pain_links(slot_id,prompt,action,file_stem);
    CREATE TABLE hardware_examples(slot_id,file_stem,relation,note);
    INSERT INTO hardware_pain_links VALUES('recorder/mic','声音太小','检查录入','local-stem');
    INSERT INTO hardware_examples VALUES('recorder/mic','local-stem','设备使用','相关说明'),
      ('recorder/mic','10.1111_unverified','未收录的文件名','不猜测 DOI');`)
  sql(join(root, 'reports/v7-library/db/catalog.sqlite'), `
    CREATE TABLE papers(paper_id,doi,title,title_zh,year,file_stem,core_takeaway);
    INSERT INTO papers VALUES ('p1','10.1111/Voice','voice','','2020','local-stem','收音'),
      ('p2','10.1111/ambiguous','voice2','','2021','another','歧义'),
      ('p3','10.1111/reused','voice3','','2022','a','重复1'),
      ('p4','10.1111/reused','voice4','','2023','b','重复2');
    CREATE TABLE ontology_links(paper_id,ontology,node_id);
    INSERT INTO ontology_links VALUES('p1','org','duplicate'),('p2','org','duplicate'),
      ('p3','org','duplicate'), ('p4','org','duplicate');`)
  sql(join(atlas, 'data/atlas.sqlite'), `
    CREATE TABLE topics(id,family,label,n);
    INSERT INTO topics VALUES('${current}','tech','性能',5),('duplicate','tech','不能消歧',90);
    CREATE TABLE papers(id,doi);
    INSERT INTO papers VALUES('1','10.1111/voice'),('2','10.1111/ambiguous'),
      ('3','10.1111/AMBIGUOUS'),('4','10.1111/reused');`)
  sql(join(reader, 'learningOS/personal/weread/阅读站.sqlite'), `
    INSERT INTO source VALUES ('hidden','a.md'),('../forged','a.md');
    INSERT INTO item VALUES ('hidden','不可见的版次','report','2026-03-04','{"filename":"EN/abc.md"}'),
      ('../forged','非法编号','report','2026-03-04','{}');`)
  const gaps = join(reader, 'worldOS/ontology-gaps/keys.json')
  mkdirSync(dirname(gaps), { recursive: true })
  writeFileSync(gaps, JSON.stringify({ draft: { view: 'tech', name: '待确认', status: 'open', neighbors: [legacy] } }))
  const sources = { knowledge: new Library(root), reader: new Library(reader), atlas: new Library(atlas) }
  t.after(() => {
    for (const lib of Object.values(sources)) lib.close()
    rmSync(base, { recursive: true, force: true })
  })
  const host = { forSource: key => sources[key] ?? null }
  const queries = { ...ontologyQueries(host), ...worldQueries(host) }
  return (method, ...args) => {
    const response = queries['column' + method](...args)
    assert.equal(response.problem, undefined, method + ': ' + response.problem)
    return response.data
  }
}

test('authorized sources link concepts to exact HCI topics and distinguish event participants', t => {
  const ask = fixture(t)
  const matches = ask('Ontology.catalog', { hci: true })
  assert.equal(matches.total, 1)
  assert.deepEqual(matches.items.map(n => [n.id, n.hci, n.usage]), [[current, 5, 2]])
  assert.equal(ask('Ontology.catalog', { used: true }).total, 2)
  assert.equal(ask('Ontology.concept', 'tech', legacy).related[0].relation, '下级概念')
  const model = ask('Ontology.concept', 'tech', 'duplicate')
  const org = ask('Ontology.concept', 'org', 'duplicate')
  assert.deepEqual(model.domains, [{ id: 'voice', label: '语音' }])
  assert.equal(model.events[0].participant, false)
  assert.equal(org.events[0].participant, true)
  assert.equal(org.domains.length, 0)
  assert.ok(model.warnings.some(text => text.includes('研究机会')))
  assert.equal(ask('World.dashboard').domains[0].technologies[0].name, '模型')
  assert.equal(ask('Ontology.activity', { domain: 'voice', current: true }).total, 1)
  assert.equal(ask('Ontology.activity', { event: 'event' }).total, 0)
})

test('reading statements preserve version, month and both path and digest', t => {
  const ask = fixture(t)
  const records = ask('Ontology.activity', { namespace: 'tech', id: current })
  assert.deepEqual(records.items.map(row => row.links.map(link => link.id)), [['same'], []])
  assert.deepEqual(records.items[0].quotes, ['原句'])
  assert.ok(!('path' in records.items[0]) && !('sha' in records.items[0]))
  assert.deepEqual(records.histogram, [{ month: '2026-03', n: 1 }, { month: '2025-01', n: 1 }])
  assert.equal(ask('Ontology.activity', { namespace: 'tech', id: legacy, current: true }).total, 1)
  assert.equal(ask('Ontology.activity', { namespace: 'tech', id: 'duplicate' }).total, 0)
  assert.deepEqual(ask('Ontology.article', 'same').map(n => n.namespace + ':' + n.id).sort(),
    ['org:duplicate', 'tech:' + current])
  for (const id of ['same-hash', 'stale', 'absent', 'hidden', '../forged']) assert.deepEqual(ask('Ontology.article', id), [])
  assert.equal(ask('Ontology.gaps')[0].refs[0].id, current)
})

test('hardware links and paper lists only offer HCI when both DOI catalogs resolve unambiguously', t => {
  const ask = fixture(t)
  const { items } = ask('World.papers', { namespace: 'org', node: 'duplicate' })
  assert.deepEqual(items.filter(row => row.hci).map(row => row.id), ['p1'])
  const part = ask('Ontology.hardware', { slug: 'recorder' }).parts[0]
  assert.equal(part.papers[0].doi, '10.1111/Voice')
  assert.equal(part.papers[0].hci, true)
  assert.equal(part.issues[0].doi, '10.1111/Voice')
  assert.ok(!part.papers[1].doi && !part.papers[1].hci)
})

test('unlinked projects cannot fall back to their own similarly named files', () => {
  const touched = []
  const host = {
    forSource: () => null,
    json: name => { touched.push(name); return { domains: [] } },
    database: name => { touched.push(name); return null },
  }
  const queries = { ...worldQueries(host), ...ontologyQueries(host) }
  for (const method of ['World.dashboard', 'Ontology.catalog', 'Ontology.activity', 'Ontology.article']) {
    const response = queries['column' + method]('same')
    assert.ok(response.problem)
    assert.ok(!response.data)
  }
  assert.deepEqual(touched, [])
})

test('a new month selection sees a committed tag change and never reads a stale WAL copy', t => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ontology-wal-')))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const { root, reader } = createOntologyFixture(base)
  const path = 'worldOS/library/library.sqlite'
  const source = join(reader, path)
  const writer = new DatabaseSync(source)
  const snapshot = name => {
    const images = join(base, name)
    mkdirSync(dirname(join(images, path)), { recursive: true })
    const stamps = ['', '-wal'].map(suffix => {
      copyFileSync(source + suffix, join(images, path) + suffix)
      const info = statSync(source + suffix)
      return [info.dev, info.ino, info.size, info.ctimeMs, info.mtimeMs]
    })
    writeFileSync(join(images, 'source.json'), JSON.stringify({ [path]: stamps }))
    return images
  }
  const activity = (images, month) => {
    const lib = new Library(root, undefined, reader, images)
    try {
      return ontologyQueries(lib)['columnOntology.activity']({ namespace: 'tech', id: current, month })
    } finally {
      lib.close()
    }
  }
  try {
    writer.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; UPDATE statements SET current=1 WHERE id='s2'")
    const first = snapshot('first')
    assert.equal(activity(first).data.total, 2)
    writer.exec("DELETE FROM statement_tags WHERE statement_id='s2'")
    const before = readFileSync(source + '-shm')
    assert.ok(activity(first, '2025-01').problem)
    assert.equal(activity(snapshot('second'), '2025-01').data.total, 0)
    assert.deepEqual(readFileSync(source + '-shm'), before)
  } finally {
    writer.close()
  }
})
