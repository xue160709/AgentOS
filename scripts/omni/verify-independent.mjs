// Independent two-window replay. Run after building the Electron renderer and preload,
// or after build-voice-dev-fixture.mjs with --dev-fixture. No live ASR or model traffic.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
process.chdir(root)
const require = createRequire(import.meta.url)
const conditional = process.argv.find(arg => arg.startsWith('--conditional='))?.slice('--conditional='.length)
const regression = process.argv.includes('--regression')
if (regression && (conditional !== undefined || process.argv.includes('--holdout'))) throw Error('Choose a single scenario set')
if (conditional !== undefined && (!['workspace', 'decisions', 'panels', 'developer'].includes(conditional) ||
    process.argv.includes('--holdout'))) throw Error('Invalid conditional suite')
const dev = conditional === 'developer' || process.argv.includes('--dev-fixture')
const label = process.argv.find((arg) => arg.startsWith('--label='))?.slice(8) || conditional || 'after'
if (!/^[a-z][a-z0-9-]{0,40}$/.test(label)) throw new Error('Invalid label')
const folder = 'test-results/omni04/independent'
const directory = path.resolve(folder, label)
const report = path.resolve(folder, label + '.json')
const scenarios = conditional ? 'scripts/omni/verify-' + (conditional === 'developer' ? 'panels' : conditional) + '.cjs'
  : process.argv.includes('--holdout') ? folder + '/verify-cases.json' : 'scripts/omni/verify-cases.json'
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex')
function treeHash(paths) {
  const value = createHash('sha256')
  function push(entry) {
    for (const item of readdirSync(entry, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name,'en'))) {
      const full = path.join(entry, item.name)
      if (item.isDirectory()) push(full)
      if (item.isFile()) value.update(full).update(sha(full))
    }
  }
  paths.forEach(push)
  return value.digest('hex')
}
function git(...args) {
  try { return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() }
  catch { return null }
}
const version = pkg => JSON.parse(readFileSync('node_modules/@xue160709/omni-ui-' + pkg + '/package.json')).version
const core = version('core')
if (version('react') !== core || label === 'before' && core !== '0.3.0') throw new Error('Unexpected SDK pair')
const artifacts = dev ? ['test-results/voice-reliability/dev'] : ['dist','dist-electron']
const hashes = () => ({
  source: treeHash(['src','electron']), sdk: treeHash(['node_modules/@xue160709']),
  skill: existsSync('.agents/skills/omniui') ? treeHash(['.agents/skills/omniui']) : null,
  artifacts: treeHash(artifacts), lock: sha('package-lock.json'), cases: sha(scenarios),
  verifier: sha('scripts/verify-omni-discovery.cjs'), fixture: sha('scripts/verify-voice-window.cjs'),
  runner: sha('scripts/omni/verify-independent.mjs'),
  ...(conditional && { conditionalHarness: sha('scripts/omni/verify-conditional.cjs') }),
  ...(regression && { additional: sha('scripts/omni/verify-additional.json') }),
})
const initial = hashes()
const binding = core === '0.3.0' ? {} : await (await import('./audit.mjs')).prepareAudit()
const manifest = {
  measuredAt: new Date().toISOString(), core, renderer: dev ? 'dev' : 'production', background: true,
  head: git('rev-parse','HEAD'), dirty: git('status','--porcelain')?.length !== 0,
  hashes: initial, auditRevision: binding.revision, bindings: binding.bindings,
  mode: 'Simulated final transcript, real capture/acknowledgement and manual submit in command mode. No ASR, external service or live model.',
}
mkdirSync(folder, { recursive: true })
const prior = '-' + Date.now()
if (existsSync(directory)) renameSync(directory, directory + prior)
if (existsSync(report)) renameSync(report, path.join(folder, label + prior + '.json'))
mkdirSync(directory)
writeFileSync(path.join(directory,'manifest.json'), JSON.stringify(manifest,null,2))
// Once revealed, both sets can be replayed together with a single copy of
// the shared controls. A new, private holdout remains an independent run.
const cases = regression ? JSON.stringify([
  ...JSON.parse(readFileSync(scenarios)), ...JSON.parse(readFileSync('scripts/omni/verify-additional.json')),
], null, 2) : readFileSync(scenarios)
writeFileSync(path.join(directory, conditional ? 'cases.cjs' : 'cases.json'), cases)
const result = spawnSync(require('electron'), ['scripts/verify-voice-window.cjs',
  ...(conditional ? [] : ['--omni-discovery']), ...(dev ? ['--dev-fixture'] : [])], {
  stdio:'inherit', env: { ...process.env, AGENTOS_OMNI_BACKGROUND:'1', AGENTOS_OMNI_CONDITIONAL: conditional || '',
    AGENTOS_DEV_RUNTIME: '0', VITE_DEV_SERVER_URL: '', VOICE_TEST_OUTPUT:directory },
})
if (result.error) throw result.error
const evidence = JSON.parse(readFileSync(path.join(directory,'samples.json'),'utf8'))
const stable = JSON.stringify(hashes()) === JSON.stringify(initial)
const complete = result.status === 0 && stable && evidence.completed
const output = { ...evidence, stable, complete, exitCode:result.status, auditRevision:manifest.auditRevision }
if (!complete) for (const sample of output.samples) {
  delete sample.binding
  delete sample.feature
}
writeFileSync(report,JSON.stringify(output,null,2))
console.log(report, JSON.stringify(evidence.summary))
if (!complete || output.samples.some(sample => !sample.passed)) process.exitCode = 1
