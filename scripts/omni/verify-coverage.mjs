// Runs each fixture from scratch. Do not count a declaration, an unbound
// interaction or a successful dry run as a voice activation.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { collectEvidence, prepareAudit } from './audit.mjs'

process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const folder = 'test-results/omni04/independent/'
const run = 'coverage-' + Date.now()
const evidence = folder + run + '.json'
const initial = prepareAudit()
const samples = []
const reports = {}
const counts = { regression: 79, workspace: 10, decisions: 5, panels: 6, developer: 1 }
let production
for (const [group, expected] of Object.entries(counts)) {
  const label = run + '-' + group
  const option = group === 'regression' ? '--regression' : '--conditional=' + group
  execFileSync(process.execPath, ['scripts/omni/verify-independent.mjs', '--label=' + label, option], { stdio: 'inherit' })
  const file = folder + label + '.json'
  const result = JSON.parse(readFileSync(file))
  const { manifest, stable, complete, exitCode } = result
  assert.ok(complete && stable && exitCode === 0 && manifest.background)
  assert.equal(result.auditRevision, initial.revision)
  assert.equal(manifest.renderer, group === 'developer' ? 'dev' : 'production')
  assert.equal(result.samples.length, expected, group)
  assert.ok(result.samples.every(s => s.passed && s.inputKind === 'simulated-transcript'))
  if (group === 'regression') production = manifest
  else assert.equal(result.group, group)
  for (const key of ['source', 'skill', 'sdk', 'lock', 'verifier', 'fixture', 'runner']) {
    assert.equal(manifest.hashes[key], production.hashes[key], 'Changed during replay: ' + key)
  }
  if (manifest.renderer === 'production') assert.equal(manifest.hashes.artifacts, production.hashes.artifacts)
  reports[group] = { file, renderer: manifest.renderer, count: result.samples.length }
  samples.push(...result.samples)
}
assert.equal(new Set(samples.map(s => s.id)).size, samples.length, 'Duplicate scenario ID')
const combined = { auditRevision: initial.revision, complete: true, stable: true, exitCode: 0, reports, samples }
const receipts = collectEvidence(combined, initial, evidence)
const required = Object.keys(initial.modes).filter(id => ['direct', 'context', 'confirm'].includes(initial.modes[id]))
assert.deepEqual(receipts.filter(r => r.passed).map(r => r.feature).sort(), required.sort(), 'Incomplete action coverage')
writeFileSync(evidence, JSON.stringify(combined, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
const audit = prepareAudit({ evidence })
assert.deepEqual(prepareAudit({ evidence, check: true }), audit)
assert.equal(audit.summary.allFeatures.byStatus.verified, required.length)
console.log(JSON.stringify({ evidence, reports, revision: audit.revision, report: audit.reportPath,
  samples: samples.length, features: audit.summary.allFeatures }, null, 2))
