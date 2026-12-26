// Private, offline accounting. Run before capturing voice evidence, then
// rerun with --evidence test-results/omni04/<run>.json. --check never writes.
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { audit } from '../../.agents/skills/omniui/scripts/audit.mjs'
import { observeInventory } from '../../.agents/skills/omniui/scripts/audit-source.mjs'
import { scan } from '../../.agents/skills/omniui/scripts/scan.mjs'
import { catalogFeatures, publicDeclarations } from './catalog-data.mjs'
import { reviewSources, wrappers } from './audit-review.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const privateRoot = join(root, 'test-results', 'omni04')
const hash = value => createHash('sha256').update(value).digest('hex')
const json = value => JSON.stringify(value, null, 2) + '\n'
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const local = path => relative(root, path).split(sep).join('/')

// A control can stay identical while an imported executor, IPC handler,
// dictionary or SDK changes. Bind the run to code, not a Git branch name.
function hostRevision() {
  const digest = createHash('sha256')
  function visit(path) {
    const entry = lstatSync(path)
    if (entry.isSymbolicLink()) throw Error('Unexpected link in audit source: ' + local(path))
    if (entry.isDirectory()) {
      for (const name of readdirSync(path).sort()) {
        if (!name.startsWith('.') && !/^(node_modules|tests?|__tests__|__fixtures__|coverage)$/.test(name)) {
          visit(join(path, name))
        }
      }
    } else if (entry.isFile() && /\.(?:[cm]?[jt]sx?|css|json|html)$/.test(path) && !/\.(?:test|spec|d)\./.test(path)) {
      digest.update(json([local(path), hash(readFileSync(path))]))
    }
  }
  for (const path of [
    'src', 'electron', 'index.html', 'voice.html', 'vite.config.ts',
    'scripts/omni/audit.mjs', 'scripts/omni/audit-review.mjs', 'scripts/omni/catalog-data.mjs',
    'scripts/omni/catalog.mjs', 'scripts/omni/prepare.mjs', 'scripts/omni/catalog-vocabulary.json',
    '.agents/skills/omniui/scripts',
    'node_modules/@xue160709/omni-ui-core', 'node_modules/@xue160709/omni-ui-react',
  ]) visit(join(root, path))
  return digest.digest('hex')
}

// Keep the original baseline intact. Every subsequent host revision gets a
// sibling folder, so scan roots and stable source keys retain the same depth.
function privateFolder(revision, check) {
  let path = root
  for (const name of ['test-results', 'omni04', 'audit-' + revision.slice(0, 16)]) {
    path = join(path, name)
    if (!check && !lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path, { mode: 0o700 })
    if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) {
      throw Error('Missing or unsafe private audit folder: ' + local(path))
    }
  }
  return path
}

function freeze(path, value, check) {
  const body = json(value)
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (!info && !check) writeFileSync(path, body, { mode: 0o600, flag: 'wx' })
  else if (!info?.isFile() || readFileSync(path, 'utf8') !== body) throw Error('Frozen audit drift: ' + local(path))
  return hash(body)
}

// Do not import text prompts, model responses, captured form values or
// private target labels. Preserve all outcomes for an ID, including misses.
export function collectEvidence(data, { revision, bindings, modes }, reference) {
  if (data.auditRevision !== revision) throw Error('Voice evidence revision differs from the host')
  if (data.complete === false || data.stable === false || (data.exitCode != null && data.exitCode !== 0)) {
    throw Error('Incomplete or unstable voice run')
  }
  if (!Array.isArray(data.samples)) throw Error('Missing voice samples')
  const grouped = new Map()
  const seen = new Set()
  for (const s of data.samples) {
    if (!s.feature || s.via !== 'voice-final') continue
    if (!Object.hasOwn(bindings, s.feature) || s.binding !== bindings[s.feature]) {
      throw Error('Missing or stale voice binding')
    }
    if (typeof s.id !== 'string' || !/^[\w.-]{1,96}$/.test(s.id) || seen.has(s.id)) throw Error('Invalid or duplicate receipt id')
    seen.add(s.id)
    if (!['simulated-transcript', 'recorded-audio', 'microphone'].includes(s.inputKind)) throw Error('Unsupported inputKind')
    if (typeof s.passed !== 'boolean' || !s.assertion?.trim()) throw Error('Incomplete voice outcome')
    if (modes && !['direct', 'context', 'confirm'].includes(modes[s.feature])) throw Error('Not a voice action')
    const passed = s.passed && s.activationCount === 1 && s.targetVerified === true &&
      (modes?.[s.feature] !== 'confirm' || s.confirmationVerified === true)
    if (!grouped.has(s.feature)) grouped.set(s.feature, [])
    grouped.get(s.feature).push({ id: s.id, kind: s.inputKind, passed })
  }
  return [...grouped].map(([feature, rows]) => ({
    feature, binding: bindings[feature], via: 'voice-final', passed: rows.every(row => row.passed),
    receipt: reference + '#' + rows.map(row => row.id).join(','),
    assertion: [...new Set(rows.map(row => row.kind))].join(', ') +
      ' · 终稿核对目标、可见结果和单次激活，匹配 ' + rows.filter(row => row.passed).length + '/' + rows.length,
  }))
}

function auditReport(folder, adapter, check, suffix = '') {
  const inventory = join(folder, 'inventory.json')
  const config = join(folder, 'adapter' + suffix + '.json')
  const reportPath = join(folder, 'report' + suffix + '.json')
  freeze(config, adapter, check)
  // Reuse an existing report only after recomputing it with the official
  // checker. A modified report must not be silently overwritten or repaired.
  if (!check && !lstatSync(reportPath, { throwIfNoEntry: false })) audit(inventory, config, reportPath)
  const { summary } = audit(inventory, config, reportPath, true)
  const { features, rows, additional } = read(reportPath)
  if ([...rows, ...additional].some(row => row.feature && row.association !== 'rule')) {
    throw Error('Unexpected automatic feature association')
  }
  return {
    revision: adapter.revision, reportPath, summary,
    bindings: Object.fromEntries(features.map(f => [f.id, f.binding])),
    modes: Object.fromEntries(features.map(f => [f.id, f.mode])),
  }
}

export function prepareAudit({ check = false, evidence } = {}) {
  const revision = hostRevision()
  const folder = privateFolder(revision, check)
  const inventory = join(folder, 'inventory.json')
  // Explicit observer requests a fresh scan with no prior generated rows.
  const inventorySha256 = freeze(inventory, scan(join(root, 'src'), inventory, false, () => {}), check)
  const snapshot = observeInventory(inventory, join(folder, 'adapter.json'), { wrappers, inventorySha256 })
  const features = catalogFeatures()
  const { rules, bound, pending } = reviewSources([...snapshot.rows, ...snapshot.additional], features)
  if (pending.length) {
    const path = join(folder, 'pending.json')
    const byKey = new Map([...snapshot.rows, ...snapshot.additional].map(r => [r.key, r]))
    if (!check) freeze(path, pending.map(({ keys, ...review }) => ({
      ...review, sources: keys.map(key => {
        const { path, line, tag, sourceHash, wrapper } = byKey.get(key)
        return { key, path, line, tag, sourceHash, wrapper }
      }),
    })), false)
    throw Error('Review changed controls before issuing receipts: ' + local(path))
  }
  freeze(join(folder, 'base.json'), { public: publicDeclarations() }, check)
  const adapter = {
    version: 1, revision, inventorySha256, baseConfig: 'base.json', wrappers, rules, requireReviewed: true,
    registry: features.map(f => ({ ...f, standalone: !bound.has(f.id) })),
  }
  const initial = auditReport(folder, adapter, check)
  let result = initial
  if (evidence) {
    const path = realpathSync(resolve(evidence))
    if (!path.startsWith(realpathSync(privateRoot) + sep) || !path.endsWith('.json')) {
      throw Error('Evidence must be a private OmniUI result')
    }
    const body = readFileSync(path)
    const records = collectEvidence(JSON.parse(body), initial, local(path))
    if (!records.length) throw Error('No bound voice-final evidence found')
    const suffix = '-' + hash(json([local(path), hash(body)])).slice(0, 16)
    result = auditReport(folder, { ...adapter, evidence: records }, check, suffix)
  }
  if (hostRevision() !== revision) throw Error('Host changed during audit. Rerun against a stable revision.')
  return result
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { check: { type: 'boolean' }, evidence: { type: 'string' } } })
  const { revision, reportPath, summary } = prepareAudit(values)
  console.log(JSON.stringify({ revision, report: local(reportPath), summary }, null, 2))
}
