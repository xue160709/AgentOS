// Development self-check. From the repository root:
// node scripts/project-app/reader-journeys.cjs [slug ...]
// The followers project runs both its local CSV flow and a linked publication round trip.
// Hidden window + real kit, Reader host, restricted Node worker and synthetic SQLite sources.
// No desktop profile, clipboard, external URL, file picker, model, or actual citation delivery.
const assert = require('node:assert/strict')
const { buildSync } = require('esbuild')
const { execFileSync, spawnSync } = require('node:child_process')
const { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { tmpdir } = require('node:os')

// The parent outlives Chromium, which can recreate profile files during shutdown.
if (!process.versions.electron) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'native-journeys-')))
  try {
    const env = { ...process.env, HOME: base, TMPDIR: base, TEMP: base, TMP: base }
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], {
      env, stdio: 'inherit', windowsHide: true,
    })
    if (child.error) throw child.error
    if (child.signal) console.error('Electron exited with signal', child.signal)
    process.exitCode = child.status ?? 1
  } finally {
    rmSync(base, { recursive: true, force: true, maxRetries: 3 })
  }
  return
}
const { app, BrowserWindow, ipcMain, session } = require('electron')
const root = resolve(__dirname, '../..')
const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'native-reading-')))
const profile = join(tmp, 'profile')
mkdirSync(profile)
for (const key of ['home', 'userData', 'sessionData']) app.setPath(key, profile)
process.env.HOME = profile
app.dock?.hide()
app.setActivationPolicy?.('prohibited')
app.commandLine.appendSwitch('disable-background-networking')
const services = new Map()
const errors = []
app.on('quit', () => {
  for (const service of services.values()) service.dispose()
  rmSync(tmp, { recursive: true, force: true, maxRetries: 3 })
})

async function run() {
  const dir = join(__dirname, 'reader-journeys')
  const source = join(root, 'integrations/intelligent-pages')
  const projects = join(tmp, 'projects')
  execFileSync('node', [join(dir, 'seed.mjs'), tmp])
  execFileSync('node', [join(root, 'examples/project-apps/prepare-collection.mjs'), projects])
  const bundle = (entry, name, platform = 'node') => buildSync({
    entryPoints: [entry], outfile: join(tmp, name), platform, bundle: true,
    target: platform === 'node' ? 'node20' : 'chrome124', jsx: 'automatic',
    format: platform === 'node' ? 'cjs' : 'iife',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{"DEV":false}' },
    loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl', '.svg': 'dataurl', '.png': 'dataurl' },
  })
  bundle(join(source, 'reader-host/index.ts'), 'host.cjs')
  bundle(join(source, 'reader-service/worker.mjs'), 'reader-worker.cjs')
  bundle(join(dir, 'surface.jsx'), 'page.js', 'browser')
  const { createReaderService } = require(join(tmp, 'host.cjs'))
  const preload = join(tmp, 'preload.cjs')
  writeFileSync(preload, `const { contextBridge, ipcRenderer } = require('electron')
    contextBridge.exposeInMainWorld('fixtureRead', (method, args) => ipcRenderer.invoke('fixture-read', method, args))`)
  writeFileSync(join(tmp, 'index.html'), `<!doctype html><html lang="zh-CN">
    <meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:">
    <link rel="stylesheet" href="page.css"><style>#app {width:100vw;height:100vh;display:flex}</style>
    <div id="app"><div class="project-app-home"><div class="project-app-native"></div></div></div>
    <script src="page.js"></script></html>`)
  await app.whenReady()
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_, cb) => { errors.push('unexpected network request'); cb({ cancel: true }) })
  const win = new BrowserWindow({
    width: 1180, height: 800, useContentSize: true, show: false, focusable: false, skipTaskbar: true,
    webPreferences: { preload, backgroundThrottling: false, contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  const web = win.webContents
  web.setWindowOpenHandler(() => { errors.push('unexpected window'); return { action: 'deny' } })
  web.on('will-navigate', e => { errors.push('unexpected document navigation'); e.preventDefault() })
  web.on('console-message', (_event, level, msg) => {
    if (level >= 3) errors.push(msg.slice(0, 200))
  })
  let service
  ipcMain.handle('fixture-read', async (event, method, args) => {
    assert.equal(event.sender, web)
    assert.ok(['readerFolders', 'readerStatus', 'readerQuery', 'syncDailyReports'].includes(method))
    return service.call(method, args)
  })
  const js = code => web.executeJavaScript(code)
  await win.loadFile(join(tmp, 'index.html'))
  const items = await js('window.journeys.items')
  assert.equal(items.length, 19)
  const only = process.argv.slice(2)
  for (const slug of only) assert.ok(items.some(i => i.slug === slug), 'Unknown reading project ' + slug)
  const cases = items.filter(i => !only.length || only.includes(i.slug))
    .flatMap(item => item.slug === 'followers' ? [item, { ...item, journey: 'publications' }] : [item])
  const failures = []
  let passed = 0
  for (const width of [1180, 800, 390]) {
    win.setContentSize(width, 800)
    for (const { slug, libraries, journey = slug } of cases) {
      if (width === 800 && slug !== 'today') continue // A desktop window with its sidebar open.
      const folder = join(projects, slug, '.agentos')
      const manifest = JSON.parse(readFileSync(join(folder, 'agentos.json'), 'utf8'))
      assert.equal(manifest.id, 'intelligent.' + slug)
      assert.deepEqual(manifest.permissions, ['reading'])
      const entry = readFileSync(join(folder, 'client/App.tsx'), 'utf8')
      const page = entry.match(/<Reader\s+page="(reports|calendar)"/)?.[1]
      const initialUrl = entry.match(/initialUrl="([^"]+)"/)?.[1]
      assert.ok(page && (initialUrl || ['calendar', 'reports'].includes(slug)), 'Invalid entry ' + slug)
      const config = { slug, journey, page, initialUrl, width, permissions: manifest.permissions }
      const roots = libraries.map(name => slug === 'ontology' && name === 'agent' ? 'reader' : name)
      const key = roots.join('-')
      if (!services.has(key)) {
        const directory = join(tmp, 'preferences-' + key)
        mkdirSync(directory)
        const folders = roots.map((id, i) => ({ id, path: join(tmp, 'sources', id), name: id, primary: i === 0 }))
        services.set(key, createReaderService({ folders, directory, runtime: tmp, check() {} }))
      }
      service = services.get(key)
      const name = journey + ' @ ' + width
      try {
        const result = await js('window.journeys.run(' + JSON.stringify(config) + ')')
        if (result.error) throw new Error(result.error)
        passed++
        console.log('PASS', name, result.summary)
      } catch (e) {
        failures.push(name + ' — ' + e.message)
        console.error('FAIL', failures.at(-1))
      }
    }
  }
  await js('window.journeys.close()')
  console.log('Reading journeys:', passed, 'passed,', failures.length, 'failed,', errors.length, 'renderer errors')
  for (const error of errors) console.error(error)
  return failures.length || errors.length ? 1 : 0
}
run().then(code => app.exit(code), err => { console.error(err); app.exit(1) })
