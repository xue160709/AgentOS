// Use the existing isolated adapter and tests. Only replace the two asset paths with the bundle's app.asar.
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const asar = path.resolve(process.env.VOICE_TEST_ASAR)
const runner = path.resolve('scripts/verify-voice-window.cjs')
const preload = path.join(asar, 'dist-electron/preload.mjs')
const dist = path.join(asar, 'dist')
for (const asset of [preload, path.join(dist, 'voice.html'), path.join(dist, 'index.html')]) {
  assert.ok(fs.statSync(asset).size > 0, asset)
  console.log('Reading packaged asset', asset)
}
const source = fs.readFileSync(runner, 'utf8')
const fromDist = "path.join(root, dev ? 'test-results/voice-reliability/dev' : 'dist')"
const fromPreload = "path.join(root, 'dist-electron/preload.mjs')"
assert.equal(source.split(fromDist).length, 2)
assert.equal(source.split(fromPreload).length, 2)
const useArchive = source.replace(fromDist, JSON.stringify(dist)).replace(fromPreload, JSON.stringify(preload))
Function('require', '__dirname', useArchive)(createRequire(runner), path.dirname(runner))
