// 隔离 Electron 窗口，走生产 React、preload、主进程计划与设置存储。项目目录和其他 IPC 服务均为合成夹具。
import { buildSync } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electron from 'electron'

async function exercise() {
  const { app, BrowserWindow, ipcMain, session } = require('electron')
  const assert = require('node:assert/strict')
  const fs = require('node:fs')
  const path = require('node:path')
  const { AgentModeFileService, AgentModeSettingsStore, getAgentModeStatus, DESKTOP_INVOKE_CHANNELS: channels } = require('./mode.cjs')
  await app.whenReady()
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, callback) => callback({cancel:true}))
  const project = path.join(__dirname, 'synthetic-project')
  fs.mkdirSync(project)
  const store = new AgentModeSettingsStore(path.join(__dirname, 'data'))
  const service = new AgentModeFileService(store, id => id === 'demo' ? project : undefined)
  const win = new BrowserWindow({ width: 1100, height: 720, show: false, webPreferences: {
    backgroundThrottling: false, contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload.cjs'),
  } })
  win.webContents.on('console-message', (_, level, message) => { if (level >= 3) console.error(message.slice(0, 500)) })
  ipcMain.handle(channels.getAgentModeStatus, (_, id, locale) => {
    assert.equal(id,'demo')
    return getAgentModeStatus(project, store, locale)
  })
  let queue = Promise.resolve()
  ipcMain.handle(channels.agentModeFiles, (_, id, command, locale) => {
    queue = queue.then(() => service.run(id, command, locale))
    return queue
  })
  ipcMain.handle(channels.getAgentModeSettings, () => store.getResult(project))
  ipcMain.handle(channels.listAgentContext, () => ({ok:true, skills:[]}))
  ipcMain.handle(channels.readAgentProjectDocuments, () => ({ok:true, files:{'AGENTS.md':'', 'SOUL.md':'', 'GOAL.md':''}}))
  ipcMain.handle('claude-agent-settings:get', () => ({settings:{ providers: [] }}))
  ipcMain.handle('agent-backend-settings:get', () => null)
  const js = source => win.webContents.executeJavaScript(source)
  const wait = async source => {
    const deadline = Date.now() + 5000
    while (!await js(source)) {
      if (Date.now() > deadline) throw new Error(source + ' timed out: ' + await js('document.body.innerText.slice(0,800)'))
      await new Promise(resolve => setTimeout(resolve, 25))
    }
  }
  const click = async selector => {
    const query = 'document.querySelector(' + JSON.stringify(selector) + ')'
    await wait(query + ' && !' + query + '.disabled')
    await js(query + '.click()')
  }
  const byLabel = label => click('[data-mm-label="' + label + '"]')
  const rows = "document.querySelectorAll('.mode-files__row').length"
  const ready = ".mode-files footer .btn-primary"
  const enable = async () => {
    await click('[role="switch"]')
    await wait(rows + ' === 7')
    await click(ready)
    await wait('!!document.querySelector("#btn-agent-mode-settings")')
    await byLabel('关闭 Agent 模式')
  }
  const root = name => path.join(project, name)
  await win.loadFile('index.html')
  await click('[role="switch"]')
  await wait(rows + ' === 7')
  assert.equal(await js("document.querySelectorAll('.mode-files details').length"), 5)
  await click('.mode-files summary')
  await wait("!!document.querySelector('.mode-files details[open] pre')")
  assert.equal(await js("document.querySelector('.mode-files footer').getBoundingClientRect().bottom <= innerHeight"), true)
  await byLabel('取消')
  await wait('!document.querySelector(".mode-files")')
  assert.deepEqual(fs.readdirSync(project), [])
  console.log('PASS Electron preview, expandable diff, visible actions, cancel with zero writes')
  const io = require('node:fs/promises')
  const open = io.open
  try {
    io.open = async (file, ...args) => {
      if (file === root('SOUL.md')) throw Object.assign(new Error('full'), {code:'ENOSPC'})
      return open.call(io, file, ...args)
    }
    await click('[role="switch"]')
    await wait(rows + ' === 7')
    await click(ready)
    await wait("!!document.querySelector('.mode-files [role=alert]')")
    assert.deepEqual(await js("Array.from(document.querySelectorAll('.mode-files [data-action=done] code'), n => n.textContent).sort()"), fs.readdirSync(project).sort())
    assert.equal(await js("document.querySelector('.mode-files [data-action=failed] code').textContent"), 'SOUL.md')
    assert.equal(await js("document.querySelectorAll('.mode-files [data-action=pending]').length"), 4)
  } finally { io.open = open }
  await byLabel('预览并撤销本次写入')
  await wait(rows + ' === 2')
  await byLabel('撤销本次写入')
  await wait('!document.querySelector(".mode-files")')
  assert.deepEqual(fs.readdirSync(project), [])
  console.log('PASS Electron partial failure matches disk and offers a safe undo')
  const before = '# custom \t\r\n'
  fs.writeFileSync(root('AGENTS.md'), before)
  await enable()
  await byLabel('预览并撤销本次写入')
  await wait(rows + ' === 7')
  fs.writeFileSync(root('SOUL.md'), 'later edit')
  await click(ready)
  await wait("!!document.querySelector('.mode-files [role=alert]')")
  assert.equal(fs.readFileSync(root('SOUL.md'), 'utf8'), 'later edit')
  await byLabel('重新预览')
  await wait("document.querySelector('.mode-files__body').innerText.includes('文件已被编辑')")
  await byLabel('撤销并关闭')
  await wait('!!document.querySelector("[role=switch]")')
  assert.equal(fs.readFileSync(root('AGENTS.md'), 'utf8'), before)
  assert.deepEqual(fs.readdirSync(project).sort(), ['AGENTS.md','SOUL.md'])
  console.log('PASS Electron enable, stale undo, refresh preview, preserve edits and restore original')
  await enable()
  const index = fs.readFileSync(root('MEMORY.md'), 'utf8')
  await byLabel('仅关闭')
  await wait('!!document.querySelector("[role=switch]")')
  assert.equal(fs.readFileSync(root('MEMORY.md'), 'utf8'), index)
  assert.equal(store.readModeState(project).enabled, false)
  console.log('PASS Electron turn off only preserves memory')
  await click('#settings-fixture')
  await byLabel('开启 Agent 模式')
  await wait(rows + ' === 7')
  await byLabel('取消')
  await wait('!document.querySelector(".mode-files")')
  assert.equal(store.readModeState(project).enabled, false)
  console.log('PASS Electron General settings uses the same preview and cancel path')
  await js("localStorage.setItem('CodeX-UI-Template-locale-v1', 'en')")
  await win.loadFile('index.html')
  await click('[role="switch"]')
  await wait(rows + ' === 7')
  assert.equal(await js("document.querySelectorAll('.mode-files [data-action=keep]').length"), 7)
  await byLabel('Cancel')
  console.log('PASS Electron English repeat preview contains no duplicate writes')
}

const dir = mkdtempSync(join(tmpdir(),'agent-mode-electron-'))
try {
  const bundle = { bundle:true, platform:'node', format:'cjs', logLevel:'error' }
  buildSync({ ...bundle, entryPoints:['electron/preload.ts'], external:['electron'], outfile:join(dir,'preload.cjs') })
  buildSync({ ...bundle, stdin:{ contents:"export * from './electron/agent-mode-files'; export * from './electron/agent-mode-settings-store'; export * from './src/desktop-seam'", resolveDir:process.cwd() }, outfile:join(dir,'mode.cjs') })
  buildSync({
    bundle:true, jsx:'automatic', logLevel:'error', outfile:join(dir,'ui.js'),
    define:{ 'import.meta.env': '{"DEV":true}', 'process.env.NODE_ENV':'"development"' },
    loader:{'.svg':'dataurl','.png':'dataurl','.woff2':'dataurl','.woff':'dataurl','.ttf':'dataurl'},
    stdin:{ resolveDir:process.cwd(), loader:'jsx', contents:`
      import './src/style.css'
      import { useState, StrictMode } from 'react'
      import { createRoot } from 'react-dom/client'
      import { I18nProvider } from './src/i18n/i18n'
      import { AgentModeMenu } from './src/components/AgentModeMenu'
      import { ProjectHomeSurface } from './src/components/chat/ProjectHomeSurface'
      import { useWorkspaceAgentMode } from './src/components/useWorkspaceAgentMode'
      const project = { id:'demo', name:'Synthetic', path:${JSON.stringify(join(dir,'synthetic-project'))} }
      function Test() {
        const agent = useWorkspaceAgentMode(project)
        const [settings, setSettings] = useState(false)
        return <>
          <button id="settings-fixture" onClick={() => setSettings(true)}>Settings</button>
          <AgentModeMenu agent={agent} onOpenSettings={() => setSettings(true)} />
          {settings && <ProjectHomeSurface settingsOnly project={project} projects={[project]} projectOrderIds={['demo']}
            agent={agent} threads={[]} hiddenSkillPaths={[]} threadRunStates={{}}
            agentSettingsOpen agentSettingsPanel="general" onCloseAgentSettings={() => setSettings(false)} />}
        </>
      }
      createRoot(document.getElementById('app')).render(<StrictMode><I18nProvider><Test /></I18nProvider></StrictMode>)
    `},
  })
  writeFileSync(join(dir, 'index.html'), '<meta charset="utf-8"><link rel="stylesheet" href="ui.css"><div id="app"></div><script src="ui.js"></script>')
  writeFileSync(join(dir, 'main.cjs'), '(' + exercise + ')().then(() => require("electron").app.exit(0), error => { console.error(error); require("electron").app.exit(1) })')
  const result = spawnSync(electron, ['--user-data-dir=' + join(dir, 'profile'), join(dir, 'main.cjs')], {cwd:dir, timeout:45000, stdio:'inherit'})
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} finally { rmSync(dir, { recursive:true, force:true }) }
