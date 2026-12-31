// Run from the repository root. Render production components against isolated, controllable IPC doubles.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electron from 'electron'
import { build } from 'esbuild'

// --experience exercises recovery, privacy and state transitions on the current settings screens.
const fixture = process.argv.includes('--experience') ? 'settings-experience' : 'settings-autosave'
const dir = mkdtempSync(join(tmpdir(), 'settings-autosave-'))
try {
  await build({
    entryPoints: [`scripts/${fixture}.fixture.jsx`],
    bundle: true, jsx: 'automatic', outfile: join(dir, 'ui.js'),
    define: { 'import.meta.env': '{"DEV":true}', 'process.env.NODE_ENV': '"development"' },
    loader: { '.svg': 'dataurl', '.png': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl' },
  })
  writeFileSync(join(dir, 'index.html'), '<meta charset="utf-8"><link rel="stylesheet" href="ui.css"><div id="app"></div><script src="ui.js"></script>')
  writeFileSync(join(dir, 'main.cjs'), `
    const { app, BrowserWindow, session } = require('electron')
    app.setActivationPolicy?.('prohibited')
    app.whenReady().then(async () => {
      session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }))
      const win = new BrowserWindow({ show: false, width: 960, height: 740, webPreferences: { backgroundThrottling: false } })
      win.webContents.on('console-message', (_, level, message) => { if (level >= 3) console.error(message.slice(0, 500)) })
      await win.loadFile('index.html')
      const result = await win.webContents.executeJavaScript('window.testPromise')
      if (!result?.ok) throw new Error(result?.error || 'Renderer did not start')
      console.log(result.passed.join('\\n'))
      app.exit(0)
    }).catch(error => { console.error(error); app.exit(1) })
  `)
  const result = spawnSync(electron, ['--user-data-dir=' + join(dir, 'profile'), join(dir, 'main.cjs')], {
    timeout: 45000, stdio: 'inherit', cwd: dir,
  })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} finally {
  rmSync(dir, { recursive: true, force: true })
}
