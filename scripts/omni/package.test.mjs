import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPackage } from '@electron/asar'
import { prepareCatalog } from './prepare.mjs'
import { verifyPackagedCatalog } from './package.mjs'

test('AC-02: Electron follows the directory inside ASAR without a window', async t => {
  const scratch = mkdtempSync(join(tmpdir(), 'agentos-omni-asar-'))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  const root = join(scratch, 'app')
  const archive = join(scratch, 'app.asar')
  const expected = await prepareCatalog(join(root, 'dist'))
  await createPackage(root, archive)
  const packed = await verifyPackagedCatalog(archive)
  assert.equal(packed.revision, expected.revision)
  const electron = createRequire(import.meta.url)('electron')
  const probe = `
    import(process.argv[1]).then(async ({createOmniDiscovery}) => {
      const host = createOmniDiscovery(process.argv[2])
      console.log(JSON.stringify({ index: await host.verify(), destination: await host.resolve('进入资料裤', true) }))
    }).catch(error => {console.error(error); process.exitCode = 1})
  `
  const run = spawnSync(electron, ['-e', probe, new URL('../../electron/omni-discovery.mjs', import.meta.url).href,
    join(archive, 'dist')], { encoding: 'utf8', timeout: 30_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  assert.equal(run.status, 0, run.stderr || String(run.error))
  assert.deepEqual(JSON.parse(run.stdout), { index: expected, destination: 'library' })
  writeFileSync(join(root, 'dist', 'interface', 'vocabulary.md'), 'stale')
  const stale = join(scratch, 'stale.asar')
  await createPackage(root, stale)
  await assert.rejects(verifyPackagedCatalog(stale), /Stale package document/)
})
