// Run from the repository root. Render production components against isolated, controllable IPC doubles.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electron from 'electron'
import { build } from 'esbuild'

const dir = mkdtempSync(join(tmpdir(), 'harness-chat-'))
try {
  await build({
    entryPoints: ['scripts/harness-chat.fixture.jsx'],
    bundle: true, jsx: 'automatic', outfile: join(dir, 'ui.js'),
    define: { 'import.meta.env': '{"DEV":true}', 'process.env.NODE_ENV': '"development"' },
    loader: { '.svg': 'dataurl', '.png': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl' },
  })
  writeFileSync(join(dir, 'index.html'), '<meta charset="utf-8"><link rel="stylesheet" href="ui.css"><div id="app"></div><script src="ui.js"></script>')
  const shots = process.argv.includes('--screens') ? mkdtempSync(join(tmpdir(), 'composer-shots-')) : ''
  if (shots) console.log('Captures', shots)
  writeFileSync(join(dir, 'preload.cjs'),`
    const { ipcRenderer, contextBridge } = require('electron')
    contextBridge.exposeInMainWorld('takeShot', name => ipcRenderer.invoke('fixture-shot', name))
  `)
  writeFileSync(join(dir, 'main.cjs'), `
    const { app, BrowserWindow, session, ipcMain } = require('electron')
    app.disableHardwareAcceleration()
    app.whenReady().then(async () => {
      session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }))
      const win = new BrowserWindow({ show: false, width: 375, height: 810, webPreferences: { backgroundThrottling: false, preload: require('node:path').join(__dirname, 'preload.cjs') } })
      const shots = ${JSON.stringify(shots)}
      ipcMain.handle('fixture-shot', async ({ sender }, name) => {
        if (!shots || sender !== win.webContents || !/^[a-z-]+$/.test(name)) return
        const image = await win.webContents.capturePage()
        require('node:fs').writeFileSync(require('node:path').join(shots, win.getContentSize()[0] + '-' + name + '.png'), image.toPNG())
      })
      win.webContents.on('console-message', (_, level, message) => { if (level >= 3) console.error(message.slice(0, 500)) })
      for (const width of [375, 1000]) {
        win.setContentSize(width, 810)
        await win.loadFile('index.html')
        const result = await win.webContents.executeJavaScript('window.testPromise')
        if (!result?.ok) throw new Error(result?.error || 'Renderer did not start')
        console.log(result.passed.join('\\n'))
      }
      process.send({ passed: true }, () => app.quit())
    }).catch(error => { console.error(error); process.send({ passed: false }); app.exit(1) })
  `)
  // The parent owns the isolated test host. A timeout or exit without a renderer receipt always fails.
  const child = spawn(electron, ['--user-data-dir=' + join(dir, 'profile'), join(dir, 'main.cjs')], {
    cwd: dir, stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  })
  let passed = false
  const timeout = setTimeout(() => child.kill('SIGKILL'), 110000)
  child.once('message', receipt => {
    passed = receipt.passed === true
    clearTimeout(timeout)
    setTimeout(() => child.kill('SIGKILL'), 2000).unref()
  })
  await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', resolve)
  })
  clearTimeout(timeout)
  if (!passed) throw new Error('Electron test host did not confirm all assertions')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
