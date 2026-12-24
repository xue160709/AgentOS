// Supply a directory containing official npm --package-lock-only --save-exact outputs
// (claude-code, codex, dsh) and nodejs.org/dist/latest-v24.x/SHASUMS256.txt as node-sha.txt.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const read = (name) => readFileSync(join(process.argv[2], name), 'utf8')
const pins = { node: {}, binaries: {} }
for (const line of read('node-sha.txt').split('\n')) {
  const match =
    /^([0-9a-f]{64})  (node-v24\.\d+\.\d+-(?:(?:darwin|linux)-(?:arm64|x64)\.tar\.gz|win-(?:arm64|x64)\.zip))$/.exec(
      line,
    )
  if (match) pins.node[match[2]] = match[1]
}
assert.equal(Object.keys(pins.node).length, 6)
for (const name of ['claude-code', 'codex', 'dsh']) {
  const lock = JSON.parse(read(name + '/package-lock.json'))
  const [pkg, version] = Object.entries(lock.packages[''].dependencies)[0]
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!path) continue
    assert.ok(entry.resolved.startsWith('https://registry.npmjs.org/'))
    assert.match(entry.integrity, /^sha512-/)
    if (name === 'dsh' || !path.startsWith('node_modules/' + pkg + '-')) continue
    const key = path.slice(('node_modules/' + pkg + '-').length)
    if (key.endsWith('musl')) continue
    pins.binaries[name + '-' + key] = {
      version,
      path: new URL(entry.resolved).pathname,
      digest: Buffer.from(entry.integrity.slice(7), 'base64').toString('hex'),
    }
  }
  if (name === 'dsh') writeFileSync('electron/cli-tools/dsh-lock.json', JSON.stringify(lock, null, 2) + '\n')
}
assert.equal(Object.keys(pins.binaries).length, 12)
writeFileSync('electron/cli-tools/download-pins.json', JSON.stringify(pins, null, 2) + '\n')
