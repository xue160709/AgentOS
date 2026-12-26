// Opt-in parity check, adapted from IntelligentOS-APP/worldState/tests/verify-sources.mjs (MIT).
// Only an explicit canonical knowledge root is accepted. HTML is a test oracle,
// never part of the reader data path. Does not open a browser or run source code.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import { Library } from '../../library.mjs'
import { ontologyQueries } from '../ontology.mjs'
import { createStore } from './store.mjs'
import { createData } from './data.mjs'

const library = new Library(process.argv[2])
const html = library.bytes('World-State/views/时光机.html', 32 * 1024 * 1024)?.toString('utf8')
assert.ok(html, '请显式传入包含时光机参考快照的授权知识库绝对路径')
const template = html.match(/<script id="data" type="application\/json">([\s\S]+?)<\/script>/)
assert.ok(template, 'Time machine reference snapshot unavailable')
const ref = JSON.parse(template[1])
const { code } = transformSync(readFileSync(new URL('../../../reader-ui/columns/world/chronology.ts', import.meta.url), 'utf8'), {
  loader: 'ts',
  format: 'esm',
})
const { availability } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
const data = createData(createStore(library))
const { dashboard: d, claims, judgments } = data.world('')
const r = data.research('')
const core = library.database('Core-Ontology/dist/ontology_unified.sqlite')
const nodes = new Set(core.prepare("SELECT namespace||':'||id AS ref FROM ontology_nodes").all().map(row => row.ref))
const bridges = core.prepare('SELECT from_ref,to_ref FROM cross_bridges').all()
const queries = ontologyQueries(library)
const hardware = request => {
  const result = queries['columnOntology.hardware'](request)
  assert.equal(result.problem, undefined)
  return result.data
}
assert.deepEqual([...d.warnings, ...r.warnings], [])
assert.equal(r.asOf, ref.today, 'Rebuild source reports at the same date before cross-checking')
assert.equal(d.events.length, ref.events.length + ref.periods.length)
assert.equal(r.series.length, ref.caps.length)
const months = Array.from({ length: ref.last + 1 }, (_, i) =>
  new Date(Date.UTC(ref.first, i, 1)).toISOString().slice(0, 7),
)
for (const [i, month] of months.entries()) {
  const visible = ref.events.filter((e) => e.p != null && e.r <= i && e.p <= i).length
  const announced = ref.events.filter((e) => e.a != null && e.a <= i && e.b > i).length
  const periods = ref.periods.filter((e) => e.s <= i).length
  assert.equal(
    d.events.filter((e) => !e.period && availability(e, month) === 'known').length,
    visible,
    month + ' known events',
  )
  assert.equal(
    d.events.filter((e) => !e.period && availability(e, month) === 'announced').length,
    announced,
    month + ' announcements',
  )
  assert.equal(
    d.events.filter((e) => e.period && availability(e, month) === 'known').length,
    periods,
    month + ' periods',
  )
}
for (const cap of ref.caps) {
  const series = r.series.filter((s) => s.name === cap.c && s.test === cap.pr && s.metricName === cap.m)
  assert.equal(series.length, 1, cap.pr)
  for (const [i, month] of months.entries()) {
    const values = cap.x.filter((x) => x[0] <= i).map((x) => x[1])
    const expected = values.length ? (cap.lo ? Math.min(...values) : Math.max(...values)) : undefined
    assert.equal(
      series[0].history.filter((h) => h.day.slice(0, 7) <= month).at(-1)?.value,
      expected,
      month + ' ' + cap.pr,
    )
  }
}
console.log(
  'Public history matches through',
  ref.today,
  '·',
  months.length,
  'months ·',
  months.length * ref.caps.length,
  'protocol-months',
)
const events = new Set(d.events.map((e) => e.id)),
  series = new Set(d.series.map((s) => s.id))
const indicators = new Set(d.definitions.map((d) => d.id))
for (const [id, j] of judgments) {
  for (const entry of [
    ...j.years,
    ...j.periods,
    ...j.current_status,
    ...(j.technical_observations || []),
    ...j.announce_to_deliver,
  ]) {
    for (const event of [...(entry.events || []), entry.announce, entry.deliver].filter(Boolean)) {
      assert.ok(events.has(event) || events.has('ws.event.' + id + '.' + event), id + ' ' + event)
    }
    for (const s of entry.series || [])
      assert.ok(series.has(s.id) || series.has(s.id.replace(/\.\d{4}_\d{2}_\d{2}$/, '')), s.id)
    for (const key of entry.claims || []) assert.ok(claims.has(key), key)
  }
}
for (const e of d.events) for (const id of e.claims) assert.ok(claims.has(id), id)
for (const s of d.series) {
  for (const p of s.points) assert.ok(claims.has(p.claim), p.claim)
  if (s.subject.startsWith('ws.ind.')) assert.ok(indicators.has(s.subject), s.id)
}
for (const s of r.series) {
  assert.ok(series.has(s.id), s.id)
  assert.ok(nodes.has('tech:' + s.cap), s.cap)
}
for (const change of r.context) assert.ok(events.has(change.event) || series.has(change.series), change.title)
for (const item of r.gaps) assert.ok(nodes.has('tech:' + item.id), item.id)
for (const item of r.requirements) assert.ok(nodes.has('convergence:' + item.id), item.id)
for (const edge of bridges) {
  for (const key of [edge.from_ref, edge.to_ref])
    assert.ok(key.startsWith('ws:') ? indicators.has(key.slice(3)) : nodes.has(key), key)
}
let parts = 0
const forms = hardware({})
for (let i = 0; i < forms.total; i += 36)
  for (const form of hardware({ start: i }).items) {
    const detail = hardware({ slug: form.slug })
    assert.ok(nodes.has('tech:' + form.id), form.id)
    parts += detail.parts.length
    for (const step of detail.flow?.steps || [])
      assert.ok(
        detail.parts.some((p) => p.id === form.slug + '/' + step.part),
        form.slug,
      )
  }
assert.equal(library.recordsChanged(), false)
library.close()
console.log(
  'Resolved links across',
  d.domains.length,
  'domains,',
  series.size,
  'series,',
  events.size,
  'events and periods,',
  bridges.length,
  'bridges,',
  forms.total,
  'devices and',
  parts,
  'parts',
)
