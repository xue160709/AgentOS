import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { audit } from '../../.agents/skills/omniui/scripts/audit.mjs'
import { scan } from '../../.agents/skills/omniui/scripts/scan.mjs'
import { collectEvidence, prepareAudit } from './audit.mjs'
import { reviewSources } from './audit-review.mjs'

const sample = {
  id: 'spoken-1', feature: 'settings.general', binding: 'frozen',
  via: 'voice-final', inputKind: 'simulated-transcript', assertion: '目标分类已显示且只打开一次',
  activationCount: 1, targetVerified: true, passed: true, utterance: 'private text',
}
const run = { revision: 'r1', bindings: { 'settings.general': 'frozen' } }
const receipts = (...samples) => collectEvidence({ auditRevision: 'r1', samples }, run, 'after.json')

test('a voice receipt is bound before the run and never contains the transcript or click-only samples', () => {
  assert.deepEqual(receipts({ ...sample, via: 'click' }, { id: 'answer' }), [])
  const result = receipts(sample)
  assert.equal(result.length, 1)
  assert.equal(result[0].passed, true)
  assert.equal(result[0].binding, 'frozen')
  assert.doesNotMatch(JSON.stringify(result), /private text/)
  assert.throws(() => collectEvidence({ auditRevision: 'r0', samples: [sample] }, run, 'after.json'), /revision/)
  assert.throws(() => collectEvidence({ auditRevision: 'r1', stable: false, samples: [sample] }, run, 'after.json'), /unstable/)
  assert.throws(() => receipts({ ...sample, binding: 'previous' }), /binding/)
  assert.throws(() => receipts({ ...sample, feature: 'missing' }), /binding/)
  assert.throws(() => receipts(sample, sample), /duplicate/)
})

test('the same target must succeed in every attempt, with exactly one observed activation', () => {
  for (const change of [{ passed: false }, { activationCount: 2 }, { targetVerified: false }]) {
    const result = receipts(sample, { ...sample, id: 'spoken-2', ...change })
    assert.equal(result.length, 1)
    assert.equal(result[0].passed, false)
    assert.match(result[0].receipt, /spoken-1/)
    assert.match(result[0].receipt, /spoken-2/)
  }
  assert.throws(() => receipts({ ...sample, inputKind: 'typed' }), /inputKind/)
})

test('a discovery link cannot be verified as an action, and a confirmation requires its own receipt', () => {
  const byMode = (mode, receipt) => collectEvidence({ auditRevision: 'r1', samples: [receipt] },
    { ...run, modes: { 'settings.general': mode } }, 'after.json')
  assert.throws(() => byMode('discover', sample), /Not a voice action/)
  assert.equal(byMode('confirm', sample)[0].passed, false)
  assert.equal(byMode('confirm', { ...sample, confirmationVerified: true })[0].passed, true)
})

test('an unknown button cannot inherit a feature or exclusion from a file or label', () => {
  const unknown = {
    key: 'control-other', category: 'control', tag: 'button', kind: 'Control',
    handler: 'onOpenLibrary', path: '../../../src/components/AppShellSidebar.tsx', sourceHash: 'new-effect',
  }
  const { rules, pending } = reviewSources([unknown], [])
  assert.deepEqual(rules, [])
  assert.deepEqual(pending.flatMap(group => group.keys), [unknown.key])
})

test('an action cannot silently become standalone if a reviewed source or route disappears', () => {
  const registry = [{ id: 'library', page: '/library', destination: true }]
  const { pending } = reviewSources([], registry)
  assert.ok(pending.some(p => p.group === 'missing-control' && p.feature === 'library'))
  assert.ok(pending.some(p => p.group === 'missing-route' && p.feature === 'library'))
})

test('the official checker detects stale sources, stale evidence and report drift', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'agentos-omni-audit-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const src = join(dir, 'src')
  const inventory = join(dir, 'inventory.json')
  const adapter = join(dir, 'adapter.json')
  const report = join(dir, 'report.json')
  mkdirSync(src)
  writeFileSync(join(src, 'App.tsx'), '<button id="open">Open</button><input type="password"/>')
  scan(src, inventory)
  const config = { version: 1, registry: [{
    id: 'settings.general', label: 'Settings', action: 'settings.open', mode: 'direct',
    controlIds: ['open'], reviewed: true, basis: 'isolated test',
  }] }
  const generate = (options) => {
    writeFileSync(adapter, JSON.stringify(options))
    return audit(inventory, adapter, report)
  }
  assert.equal(generate(config).summary.voiceDirect, 0)
  const frozen = JSON.parse(readFileSync(report))
  assert.equal(frozen.summary.byStatus.forbidden, 1)
  const evidence = receipts(sample)
  assert.throws(() => generate({ ...config, evidence }), /stale evidence/)
  evidence[0].binding = frozen.features[0].binding
  assert.equal(generate({ ...config, evidence }).summary.voiceDirect, 1)
  const check = () => audit(inventory, adapter, report, true)
  assert.equal(check().changed, false)
  writeFileSync(report, JSON.stringify(frozen))
  assert.throws(check, /report drift/)
  writeFileSync(join(src, 'New.tsx'), '<button>New</button>')
  assert.throws(check, /source drift/)
})

test('the host audit accounts for every source and keeps private and conditional controls out of direct results', () => {
  const initial = prepareAudit()
  const checked = prepareAudit({ check: true })
  assert.equal(checked.revision, initial.revision)
  assert.deepEqual(checked.bindings, initial.bindings)
  const report = JSON.parse(readFileSync(checked.reportPath))
  assert.equal(report.summary.total, report.rows.length)
  assert.ok(report.summary.controls > 0)
  assert.ok(report.summary.additional.total > 0)
  assert.equal(report.summary.allFeatures.voiceDirect, 0)
  assert.equal(report.summary.byStatus.pending ?? 0, 0)
  assert.equal(report.summary.additional.byStatus.pending ?? 0, 0)
  assert.ok(report.rows.some(r => r.feature === 'library' && r.handler === 'onOpenLibrary'))
  assert.ok(report.additional.some(r => r.feature === 'settings.general' && r.wrapper === 'SemanticButton'))
  assert.ok(report.additional.some(r => r.feature === 'help.thread.archive' && r.mode === 'confirm'))
  assert.equal(report.rows.filter(r => r.feature === 'project.pages' && r.mode === 'discover').length, 2)
  assert.ok(report.rows.some(r => r.path.endsWith('/PagePlugins.tsx') && r.forbidden))
  for (const row of [...report.rows, ...report.additional]) {
    if (row.forbidden || row.wrapper === 'Control') assert.equal(row.feature, undefined)
    assert.ok(row.reason && row.remedy)
  }
})
