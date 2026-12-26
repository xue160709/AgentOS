import { strict as assert } from 'node:assert'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildSync } from 'esbuild'

const { outputFiles } = buildSync({
  entryPoints: ['electron/project-app/build-feedback.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
})
const { reportBuild, dependencyNotes } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)
test('AC-APP-002/003 records a redacted diagnostic and successful rebuild, preserving a hand-authored file', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sdk-diagnostics-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, '.agentos-build.json')
  const read = () => JSON.parse(readFileSync(file, 'utf8'))
  reportBuild(root, 'build', Error('main.tsx invalid TOKEN=private'))
  assert.equal(read().ok, false)
  assert.match(read().message, /main.tsx/)
  assert.doesNotMatch(read().message, /private/)
  reportBuild(root, 'staged')
  assert.equal(read().ok, true)
  assert.equal(read().phase, 'staged')
  writeFileSync(file, 'my build notes')
  reportBuild(root, 'build', Error('example'))
  assert.equal(readFileSync(file, 'utf8'), 'my build notes')
})
test('AC-APP-006 dependency preview distinguishes added, updated and removed packages and Python lock changes', () => {
  const snapshot = (dependencies, body) => ({
    manifest: { services: [{ id: 'parse', kind: 'python', requirements: 'requirements.txt' }] },
    files: {
      'client/package.json': JSON.stringify({ dependencies }),
      'client/package-lock.json': JSON.stringify(dependencies),
      'services/parse/requirements.txt': body,
    },
  })
  const note = dependencyNotes(snapshot({ a: '1', b: '2' }, 'demo==2.0.1'), snapshot({ b: '1', c: '1' }, 'demo==1.0.0'))
  for (const part of ['新增 client/a@1', '更新 1 → client/b@2', '移除 client/c', 'package-lock.json', 'demo==2.0.1'])
    assert.ok(note.includes(part), note)
})
