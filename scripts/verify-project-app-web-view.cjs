// Run with node_modules/.bin/electron scripts/verify-project-app-web-view.cjs.
// No production window, project data, external origin, provider or real SDK service is used.
const { app, BrowserWindow, protocol } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const { join, resolve } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { buildSync } = require('esbuild')
const temp = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'agentos-project-web-')))
const profile = join(temp, 'profile')
const root = join(temp, 'web')
fs.mkdirSync(profile)
fs.mkdirSync(join(root, 'assets'), { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.disableHardwareAcceleration()
app.dock?.hide()
protocol.registerSchemesAsPrivileged([
  { scheme: 'agentos-app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
])
const output = join(temp, 'page.cjs')
buildSync({
  entryPoints: [resolve(__dirname, '../electron/project-app/web-view.ts')],
  external: ['electron'], platform: 'node', format: 'cjs', bundle: true, outfile: output,
})
const { createWebView } = require(output)
fs.writeFileSync(join(root, 'index.html'), `
  <!doctype html><html lang="zh-CN">
  <head><meta charset="UTF-8"><link rel="stylesheet" href="/main.css"></head>
  <body><div id="root"></div><script type="module" src="/main.js"></script></body></html>
`)
fs.writeFileSync(join(root, 'main.css'), '#root { color: rgb(1, 2, 3) }')
fs.writeFileSync(join(root, 'assets', 'sample.wasm'), Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0))
fs.writeFileSync(join(root, 'main.js'), `
  const rpc = method => fetch('/sdk', {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ method, args: [] }),
  }).then(response => response.json())
  window.initialSize = [innerWidth, innerHeight]
  const initial = rpc('project.get')
  setTimeout(() => { document.getElementById('root').textContent = '加载中' }, 45)
  window.completed = initial.then(async result => ({
    result, privateReading: await rpc('reading.call'), privateWriting: await rpc('writing.call'),
    wasm: await WebAssembly.instantiateStreaming(fetch('/assets/sample.wasm')).then(() => true),
    css: getComputedStyle(document.getElementById('root')).color,
    host: [typeof window.desktop, typeof process, typeof require],
    popup: window.open('/main.css') === null,
  }))
`)
let host, surface
const clock = setTimeout(() => {
  console.error('Timed out waiting for WebContentsView')
  app.exit(1)
}, 60_000)
// Each candidate is a fresh release with the same shell and its own partition.
// The renderer may issue SDK calls immediately, but a broken first frame must never dispatch them.
async function candidate(script, accepted, expectedError) {
  fs.writeFileSync(join(root, 'main.js'), `
    const root = document.querySelector('#root')
    const request = fetch('/sdk', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({method:'project.get', args:[]}),
    }).catch(() => {})
    ${script}
  `)
  const calls = [], errors = []
  let ready = 0
  surface = createWebView({
    window: () => host, root, origins: [],
    ready: async () => { ready++ },
    call: async method => { calls.push(method) },
    failed: message => errors.push(message),
  })
  surface.layout({ x: 15, y: 10, width: 300, height: 240 })
  while (!ready && !errors.length) await wait(25)
  assert.equal(ready, Number(accepted), script)
  if (accepted) {
    assert.deepEqual(errors, [])
    const view = host.contentView.children.find(v => v.webContents && v.webContents !== host.webContents)
    assert.equal(await view.webContents.executeJavaScript("document.querySelector('#root').dataset.visible"), 'yes')
  } else {
    assert.equal(errors.length, 1)
    assert.match(errors[0], expectedError)
    assert.deepEqual(calls, [])
  }
  surface.dispose()
}
async function check() {
  host = new BrowserWindow({ show: false, width: 900, height: 675, webPreferences: { sandbox: true } })
  await host.loadURL('about:blank')
  const calls = [], errors = []
  let ready = false
  surface = createWebView({
    window: () => host, root, origins: [],
    ready: async () => {
      await wait(40)
      assert.equal(calls.length, 0)
      ready = true
    },
    call: async (method, args) => {
      assert.ok(ready)
      calls.push({ method, args })
      return 'demo'
    },
    failed: message => { errors.push(message); console.error(message) },
  })
  const child = host.contentView.children.find(view => view.webContents && view.webContents !== host.webContents)
  assert.ok(child)
  const contents = child.webContents
  assert.notEqual(contents.session, host.webContents.session)
  assert.equal(contents.session.isPersistent(), false)
  contents.on('console-message', (_event, level, message) => { if (level >= 2) console.log('Chromium:', message) })
  contents.on('did-fail-load', (_event, code, message) => console.log('did-fail-load', code, message))
  const bounds = { x: 80, y: 35, width: 240, height: 310 }
  surface.layout(bounds)
  while (!ready && !errors.length) await wait(20)
  assert.deepEqual(errors, [])
  assert.match(contents.getURL(), /^agentos-app:\/\/[0-9a-f-]+\/index\.html$/)
  const state = await contents.executeJavaScript('window.completed')
  assert.deepEqual(state.result, { ok: true, value: 'demo' })
  assert.equal(state.privateReading.ok, false)
  assert.equal(state.privateWriting.ok, false)
  assert.deepEqual(calls, [{ method: 'project.get', args: [] }])
  assert.deepEqual(state.host, ['undefined', 'undefined', 'undefined'])
  assert.equal(state.popup, true)
  assert.equal(state.css, 'rgb(1, 2, 3)')
  assert.equal(state.wasm, true)
  assert.deepEqual(await contents.executeJavaScript('window.initialSize'), [bounds.width, bounds.height])
  assert.deepEqual(await contents.executeJavaScript('[innerWidth, innerHeight]'), [bounds.width, bounds.height])
  // Even with the URL, a normal page in the shell partition cannot use the app RPC protocol.
  const endpoint = new URL('/sdk', contents.getURL()).href
  const exposed = await host.webContents.executeJavaScript(`
    fetch(${JSON.stringify(endpoint)}, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({method: 'project.get', args: []}),
    }).then(response => response.ok, () => false)
  `)
  assert.equal(exposed, false)
  assert.equal(calls.length, 1)
  assert.deepEqual(child.getBounds(), bounds)
  surface.layout(null)
  surface.layout({ ...bounds, width: 410 })
  assert.deepEqual(child.getBounds(), { ...bounds, width: 410 })
  if (process.platform === 'darwin') {
    assert.deepEqual(await contents.executeJavaScript(`(() => {
      const b = document.createElement('button')
      document.body.append(b)
      const strip = getComputedStyle(document.body, '::before')
      const result = [strip.webkitAppRegion, strip.position, getComputedStyle(b).webkitAppRegion]
      b.remove()
      return result
    })()`), ['drag', 'fixed', 'no-drag'])
  }
  assert.equal(await surface.navigate('legacy'), false)
  await contents.executeJavaScript(`window.addEventListener('agentos:navigate', event => {
    if (event.detail === 'today') { window.column = event.detail; event.preventDefault() }
  })`)
  assert.equal(await surface.navigate('today'), true)
  assert.equal(await contents.executeJavaScript('window.column'), 'today')
  assert.equal(await surface.navigate('unsupported'), false)
  const initialUrl = contents.getURL()
  await contents.executeJavaScript("location.assign('/main.css')")
  await wait(100)
  assert.equal(contents.getURL(), initialUrl)
  surface.dispose()
  await wait(100)
  assert.equal(contents.isDestroyed(), true)
  assert.equal(host.contentView.children.includes(child), false)
  assert.deepEqual(errors, [])
  await candidate(`root.textContent = 'partial'; throw new Error('startup failed')`, false, /脚本/)
  await candidate(`root.textContent = 'partial'; Promise.reject(new Error('startup failed'))`, false, /脚本/)
  const blank = `
    <div style="height:40px"></div>
    <div hidden>hidden</div>
    <div style="opacity:0"><button>hidden</button></div>
    <div style="visibility:hidden"><canvas></canvas></div>
    <div style="height:0;overflow:hidden">clipped</div>
    <div style="position:fixed;left:-1000px">outside</div>
    <img src="/assets/missing.png">
  `
  for (const content of [
    '<canvas width="100" height="80"></canvas>',
    '<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==">',
    '<input type="search" aria-label="search">',
    '<svg width="24" height="24"><rect width="8" height="12"/></svg>',
    '<div style="display:contents">文字</div>',
  ]) {
    await candidate(`
      root.innerHTML = ${JSON.stringify(blank)}
      setTimeout(() => {
        root.innerHTML = ${JSON.stringify(content)}
        root.dataset.visible = 'yes'
      }, 280)
    `, true)
  }
  await candidate('root.innerHTML = ' + JSON.stringify(blank), false, /超时/)
  console.log('PASS WebContentsView', process.versions.electron, 'isolated partition, CSP, initial viewport, visible content, startup failures, SDK, cross-partition denial, CSS/WASM, popup, navigation, bounds, disposal')
}
app.whenReady().then(check).then(() => finish(0), error => { console.error(error); finish(1) })
function finish(code) {
  clearTimeout(clock)
  surface?.dispose()
  if (host && !host.isDestroyed()) host.destroy()
  app.once('quit', () => {
    try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 }) }
    catch (error) { console.warn('Cannot remove temporary profile', error.code) }
  })
  app.exit(code)
}
