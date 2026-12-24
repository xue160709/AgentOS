/** Check the actual application archive and its adjacent unpacked resources. */
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const { extractFile, listPackage } = createRequire(import.meta.url)('@electron/asar')
if (!process.argv[2]) throw new Error('Pass the directory that contains app.asar.')
const resources = resolve(process.argv[2])
const file = join(resources, 'app.asar')
const files = listPackage(file).map((path) => path.replaceAll('\\', '/'))
const external = readdirSync(resources, { recursive: true }).map((path) => path.replaceAll('\\', '/'))
const forbidden =
  /(?:^|\/)(?:@anthropic-ai\/claude-(?:agent-sdk|code)(?:-[^/]+)?|claude(?:\.exe|\.cmd|\.bat)?)(?:\/|$)/i
assert.deepEqual(
  [...files, ...external].filter((path) => forbidden.test(path)),
  [],
)
for (const name of ['package.json', 'dist-electron/main.js', 'dist-electron/preload.mjs']) {
  const source = extractFile(file, name).toString()
  // The npm package ID is also an upgrade target and Windows launcher path. Neither is a runtime import.
  assert.equal(source.includes('@anthropic-ai/claude-agent-sdk'), false, name)
  if (name === 'package.json') assert.equal(source.includes('@anthropic-ai/claude-code'), false)
  assert.equal(
    /(?:\bfrom\s*|\b(?:require|import)\s*\(\s*)['"]@anthropic-ai\/claude-code\b/i.test(source),
    false,
    name,
  )
  if (name !== 'package.json') assert.ok(source.includes('agent-tools:manage'))
  if (name.endsWith('main.js'))
    assert.ok(source.includes('--permission-prompt-tool') && source.includes('stream-json'))
}
console.log({
  archiveEntries: files.length,
  resourceEntries: external.length,
  claudeSdk: false,
  bundledClaude: false,
  cliBridge: true,
})
