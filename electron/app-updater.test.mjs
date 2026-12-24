import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

const { outputFiles } = await build({
  entryPoints: [join(import.meta.dirname, 'app-updater.ts')],
  bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
})

function setup(t, { packaged, config }) {
  const resourcesPath = mkdtempSync(join(tmpdir(), 'agentos-updater-'))
  t.after(() => rmSync(resourcesPath, { recursive: true, force: true }))
  if (config) writeFileSync(join(resourcesPath, 'app-update.yml'), 'provider: github\n')
  const app = { isPackaged: packaged, getVersion: () => '0.1.0' }
  const autoUpdater = new EventEmitter()
  autoUpdater.checkForUpdates = t.mock.fn(async () => autoUpdater.emit('update-not-available'))
  const nodeRequire = createRequire(import.meta.url)
  const load = id => {
    if (id === 'electron') return { app }
    if (id === 'electron-updater') return { autoUpdater }
    return nodeRequire(id)
  }
  const mod = { exports: {} }
  Function('module', 'exports', 'require', 'process', outputFiles[0].text)(mod, mod.exports, load, { resourcesPath })
  const service = mod.exports.appUpdaterService
  service.install(() => null)
  return { service, autoUpdater }
}

test('local directory build without an update feed stays idle and makes no update request', async t => {
  const { service, autoUpdater } = setup(t, { packaged: true, config: false })
  assert.equal(service.getState().updatesSupported, false)
  assert.equal((await service.check()).phase, 'idle')
  assert.equal(autoUpdater.checkForUpdates.mock.callCount(), 0)
})

test('configured release still checks for updates while development stays offline', async t => {
  for (const packaged of [true, false]) {
    const { service, autoUpdater } = setup(t, { packaged, config: true })
    assert.equal(service.getState().updatesSupported, packaged)
    assert.equal((await service.check()).phase, packaged ? 'not-available' : 'idle')
    assert.equal(autoUpdater.checkForUpdates.mock.callCount(), packaged ? 1 : 0)
  }
})
