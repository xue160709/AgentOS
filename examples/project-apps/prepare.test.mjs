import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('examples generate six self-contained pages without overwriting previous work', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'page-examples-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const root = join(base, 'projects')
  const generate = () =>
    execFileSync(process.execPath, [join(import.meta.dirname, 'prepare.mjs'), root, '--all'], { stdio: 'pipe' })
  const { projects } = JSON.parse(generate())
  assert.equal(projects.length, 6)
  for (const path of projects) {
    const home = join(path, '.agentos', 'pages', 'home')
    const manifest = JSON.parse(readFileSync(join(home, 'agentos.json'), 'utf8'))
    assert.equal(manifest.api, 1)
    assert.ok(!manifest.permissions.includes('node'))
    assert.ok(readFileSync(join(home, 'client', 'App.tsx'), 'utf8'))
  }
  assert.throws(generate, /目标已存在/)
})
