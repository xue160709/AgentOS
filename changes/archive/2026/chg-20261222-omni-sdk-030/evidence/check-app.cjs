// From a clean build: node check-app.cjs <verified-code-root> <AgentOS.app> <expected-commit>
const { readFileSync, readdirSync, statSync, accessSync, constants } = require('node:fs')
const { resolve, join } = require('node:path')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createRequire } = require('node:module')
const versions = {}
const [verifiedRoot, bundle, sha] = process.argv.slice(2)
const asar = createRequire(resolve('package.json'))('@electron/asar')
const resources = join(bundle, 'Contents/Resources')
const archive = join(resources, 'app.asar')
const file = (name) => asar.extractFile(archive, name)
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
for (const dir of [verifiedRoot, process.cwd()]) {
  assert.equal(git(dir, 'rev-parse', 'HEAD'), sha)
  assert.equal(git(dir, 'status', '--porcelain'), '')
}
let matched = 0
function visit(dir) {
  for (const f of readdirSync(join(verifiedRoot, dir))) {
    const name = join(dir, f)
    if (statSync(join(verifiedRoot, name)).isDirectory()) visit(name)
    else {
      const actual = file(name)
      assert(actual.equals(readFileSync(join(verifiedRoot, name))), name)
      assert(actual.equals(readFileSync(name)), name)
      matched++
    }
  }
}
visit('dist')
visit('dist-electron')
for (const name of ['dist/index.html','dist/voice.html','dist-electron/main.js','dist-electron/preload.mjs']) assert(file(name).length)
const entry = JSON.parse(file('package.json'))
assert.equal(entry.main, 'dist-electron/main.js')
for (const pkg of ['core','react','shadcn']) {
  const name = '@xue160709/omni-ui-' + pkg
  const meta = JSON.parse(file('node_modules/' + name + '/package.json'))
  assert.equal(meta.version, '0.3.0')
  versions[name] = meta.version
}
assert(asar.listPackage(archive).every(p => !p.includes('omni-sdk-fixture') && !p.startsWith('/test-results/')))
const info = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert','json','-o','-',join(bundle,'Contents/Info.plist')], {encoding:'utf8'}))
assert.equal(info.CFBundleIdentifier, 'com.agentos.desktop')
assert.equal(info.CFBundleShortVersionString, entry.version)
assert(info.NSMicrophoneUsageDescription && info.NSSpeechRecognitionUsageDescription)
const helper = join(resources, 'speech/AgentOS Speech Helper.app')
accessSync(join(helper,'Contents/MacOS/speech_cli'), constants.X_OK)
execFileSync('/usr/bin/codesign', ['--verify','--deep','--strict',helper])
console.log(JSON.stringify({ sha, app: info.CFBundleIdentifier, version: entry.version, versions, matched, verifiedHelper:true, permissionDescriptions:true, signedForDistribution:false, launched:false, published:false }, null, 2))
