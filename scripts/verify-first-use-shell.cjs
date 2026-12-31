// Run after Vite and the debug memory binaries have been built. Tests the
// production renderer/preload/main together, with
// temporary projects and an empty CLI path. No installed tools or real profile.
// Only the recovery phase supplies controlled replies to the runtime open IPC.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')
const { setTimeout: wait } = require('node:timers/promises')
const { randomUUID } = require('node:crypto')
const { join } = path
const json = JSON.stringify
const catalogFixture = json({id:'catalog',name:'目录',version:'1.0.0',mode:'web',api:2,permissions:[],navigation:[{id:'news',label:'新闻'}]})

async function run() {
  const root = path.resolve(__dirname, '..')
  const build = path.resolve(process.env.FIRST_USE_BUILD || root)
  const dir = fs.mkdtempSync(join(fs.realpathSync(os.tmpdir()), 'first-use-shell-'))
  const home = join(dir, 'home')
  const profile = join(dir, 'profile')
  const token = randomUUID()
  console.log('Isolated evidence:', dir)
  for (const folder of ['home', 'profile', 'tmp', 'bin', 'shots']) fs.mkdirSync(join(dir, folder))
  for (const name of ['dist', 'dist-electron']) fs.cpSync(join(build, name), join(dir, name), { recursive: true })
  const memoryBin = join('native', 'memory', 'target', 'debug')
  fs.mkdirSync(join(dir, memoryBin), { recursive: true })
  const memoryCli = require('../native/memory/userbank.lock.json').version === '0.5.0' ? 'userbank-memory' : 'agentos-memory'
  for (const name of ['agentos-memory-desktop', memoryCli]) {
    const file = name + (process.platform === 'win32' ? '.exe' : '')
    fs.copyFileSync(join(build, memoryBin, file), join(dir, memoryBin, file))
  }
  fs.symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir')
  fs.symlinkSync(process.execPath, join(dir, 'bin', 'node'))
  fs.writeFileSync(join(dir, 'package.json'), json({ type: 'module' }))
  fs.writeFileSync(join(dir, '.run'), token, { mode: 0o600 })
  const now = Date.now()
  const projects = ['周末茶歇', '小店海报'].map((name, i) => {
    const folder = join(home, name)
    fs.mkdirSync(folder)
    fs.writeFileSync(join(folder, '活动安排.md'), '投影线 ' + name)
    return { id: 'p' + i, path: folder, name, createdAt: now, updatedAt: now }
  })
  fs.writeFileSync(join(projects[1].path, '文案.md'), '试喝通知')
  const phases = process.argv.includes('--navigation') ? ['navigation']
    : process.argv.includes('--recovery') ? ['recovery']
    : process.argv.includes('--legacy-files') ? ['legacy', 'restore'] : ['initial', 'project', 'navigation', 'recovery', 'legacy', 'restore']
  for (const phase of phases) {
    if (phase !== 'initial' && phase !== 'restore') {
      // Navigation requires installed pages. Keep the recovery and legacy
      // phases on the original, empty projects even in the full suite.
      const rows = phase === 'navigation'
        ? projects.map(p => ({ ...p, path: join(home, 'navigation', p.name) }))
        : projects
      if (phase === 'navigation') {
        const sample = join(rows[0].path,'.agentos','pages','sample')
        fs.mkdirSync(sample,{recursive:true})
        fs.writeFileSync(join(sample,'agentos.json'),catalogFixture)
        const root = join(rows[1].path, '.agentos')
        const navigation = [{ id:'day', label:'日视图', icon:'calendar' }, { id:'week', label:'周视图', icon:'chart' }]
        fs.mkdirSync(join(root,'client'), { recursive:true })
        fs.writeFileSync(join(root,'agentos.json'), json({ id:'sample', name:'测试菜单', version:'1.0.0', api:1, permissions:[], navigation }))
        fs.writeFileSync(join(root,'client','App.tsx'), `import { useState, useEffect } from 'react'
import { project } from '@agentos/sdk'
import { Page } from '@agentos/ui'
export default function App() {
  const [route,setRoute] = useState('loading')
  useEffect(() => { project.get().then(p => setRoute(p.navigationId || 'index')) }, [])
  return <Page title={'Route-' + route} />
}`)
        rows[1].space = { folders:[{ id:'demo', name:'Demo', path:rows[1].path }], home:{ root, appId:'sample', enabled:true }, showInNavigation:true }
      }
      if (phase === 'legacy') for (const project of projects) {
        fs.mkdirSync(join(project.path, '资料'))
        fs.writeFileSync(join(project.path, '资料', '提醒.txt'), project.name + ' 带上投影线')
      }
      const threads = !['navigation', 'recovery'].includes(phase) ? [] : [{
        id: 'plan', projectId: 'p0', title: '准备投影线', createdAt: now, updatedAt: now,
        chatState: { model: 'sonnet', items: [{ id: 'plan-1', type: 'message', role: 'user', status: 'done', content: '记下会议要求' }] },
      }]
      const sessions = join(home,'.agentos','sessions')
      const storage = fs.existsSync(join(home,'.agentos','.home-v1.json')) ? sessions : profile
      fs.writeFileSync(join(storage, 'chat-workspace.json'), json({
        workspaceRevision: Date.now(),
        activeProjectId: 'p0', projects: rows, threads,
        sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: rows.map(p => p.id) },
      }))
    }
    const child = spawnSync(require('electron'), [__filename, phase], {
      cwd: dir, timeout: 180000, killSignal: 'SIGKILL', stdio: 'inherit',
      env: {
        HOME: home, USERPROFILE: home, TMPDIR: join(dir, 'tmp'), PATH: [join(dir, 'bin'), '/bin', '/usr/bin'].join(path.delimiter),
        FIRST_USE_TOKEN: token, LANG: 'zh_CN.UTF-8', npm_config_offline: 'true',
        ...(['legacy','restore'].includes(phase) && { AGENTOS_PROJECT_CHAT_BROKER_V2: '0' }),
        ...(process.env.DISPLAY && { DISPLAY: process.env.DISPLAY }),
      },
    })
    if (child.error) throw child.error
    assert.equal(child.status, 0, phase + ' exited abnormally ' + (child.signal || ''))
    assert.equal(fs.readFileSync(join(dir, phase + '.pass'), 'utf8'), token)
    if (phase === 'navigation') {
      const state = JSON.parse(fs.readFileSync(join(dir, 'workers.json'), 'utf8'))
      assert.ok(state.started > 0, 'recent activity was loaded')
      assert.equal(state.active, 0, 'no live index worker when Electron tears down its Node environment')
    }
  }
}

async function desktop() {
  const { app, BrowserWindow, globalShortcut, nativeTheme, protocol, session, dialog, ipcMain } = require('electron')
  const phase = process.argv[2]
  const dir = process.cwd()
  const home = join(dir, 'home')
  const profile = join(dir, 'profile')
  const folder = join(home, phase === 'navigation' ? 'navigation' : '', '周末茶歇')
  const token = process.env.FIRST_USE_TOKEN
  assert.ok(token && token === fs.readFileSync(join(dir, '.run'), 'utf8') && ['initial', 'project', 'navigation', 'recovery', 'legacy', 'restore'].includes(phase))
  assert.equal(os.homedir(), home)
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.setPath('home', home)
  app.setPath('appData', home)
  app.getAppPath = () => dir
  app.setActivationPolicy?.('prohibited')
  app.dock?.hide()
  app.commandLine.appendSwitch('disable-background-networking')
  app.commandLine.appendSwitch('lang', 'zh-CN')
  app.setAsDefaultProtocolClient = () => false
  app.setLoginItemSettings = () => {}
  globalShortcut.register = () => false
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  if (phase === 'navigation') dialog.showMessageBox = async (_, opts) => {
    assert.match(opts.detail, /测试菜单|小店海报/)
    return { response: 1 }
  }
  const schemes = [
    {scheme:'agentos-static', privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:false,stream:true}},
    {scheme:'agentos', privileges:{standard:true,secure:true}},
    {scheme:'agentos-app', privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}},
  ]
  protocol.registerSchemesAsPrivileged(schemes)
  protocol.registerSchemesAsPrivileged = value => assert.deepEqual(value, schemes)
  app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['https://*/*','http://*/*'] }, (_, cb) => cb({ cancel: true })))
  globalThis.fetch = async () => { throw Error('Offline fixture') }
  // A developer machine may have native clients outside PATH. Never probe them.
  const stat = fs.statSync
  fs.statSync = (file, ...args) => {
    if (typeof file === 'string' && /[\\/](?:claude|codex|agy|dsh)(?:\.exe|\.cmd)?$/i.test(file)) {
      if (args[0]?.throwIfNoEntry === false) return
      throw Object.assign(new Error('fixture: missing tool'), { code: 'ENOENT' })
    }
    return stat(file, ...args)
  }
  require('node:module').syncBuiltinESMExports()
  if (phase === 'navigation') {
    const workers = new Set()
    let started = 0
    process.on('worker', worker => {
      started++
      workers.add(worker)
      worker.once('exit', () => workers.delete(worker))
    })
    app.once('quit', () => {
      fs.writeFileSync(join(dir, 'workers.json'), json({ started, active: workers.size }))
    })
  }
  const errors = []
  // The activity worker is owned by main. Don't quit midway through a read
  // that was triggered by restoring a conversation in this hidden window.
  let activityReads = 0
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, handler) => {
    if (!channel.startsWith('desktop:activity:')) return handle(channel, handler)
    return handle(channel, async (...args) => {
      activityReads++
      try { return await handler(...args) }
      finally { activityReads-- }
    })
  }
  app.on('browser-window-created', (_event, window) => {
    window.show = window.showInactive = () => {
      if (phase !== 'navigation' || !window.isModal() || window.getTitle() !== 'AgentOS · 项目应用授权' ||
          !window.webContents.getURL().startsWith('data:text/html;charset=utf-8,')) return
      // The navigation fixture has no additional permissions. Check its real review dialog before accepting.
      void window.webContents.executeJavaScript(`({
        detail: document.querySelector('main').textContent, extra: document.querySelectorAll('input').length
      })`).then(async opts => {
        assert.equal(opts.extra, 0)
        assert.ok(opts.detail.includes(join(home, 'navigation', '小店海报')))
        const result = await dialog.showMessageBox(window, opts)
        if (result.response === 1) await window.webContents.executeJavaScript('document.querySelector("#allow").click()').catch(() => {})
      }).catch(err => { errors.push(err.message); if (!window.isDestroyed()) window.close() })
    }
    window.webContents.on('render-process-gone', (_, info) => errors.push(info.reason))
    window.webContents.on('console-message', (_event, level, message) => {
      if (level >= 3) errors.push(message.slice(0, 300))
    })
  })
  fs.writeFileSync(join(profile,'cli-release-checks.json'),json(Object.fromEntries(
    ['claude-code','codex','deepseek-harness','antigravity'].map(id => [id, {at:Date.now()}]))))
  await import(pathToFileURL(join(dir,'dist-electron/main.js')).href)
  let win
  const evaluate = code => win.webContents.executeJavaScript(code, true)
  const q = selector => 'document.querySelector(' + json(selector) + ')'
  const id = name => '[data-testid="' + name + '"]'
  const until = async (check, why, timeout = 30000) => {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      if (await (typeof check === 'function' ? check() : evaluate(check))) return
      await wait(80)
    }
    throw Error('Timed out: ' + (why || check))
  }
  const present = selector => until(q(selector) + '?.getClientRects().length', selector)
  const gone = selector => until('!' + q(selector) + '?.getClientRects().length', 'close ' + selector)
  const click = async selector => {
    await until(q(selector) + '?.getClientRects().length && !' + q(selector) + '.disabled', 'click ' + selector)
    await evaluate(q(selector) + '.click()')
    await wait(100)
  }
  const change = async (selector, value) => {
    await present(selector)
    await evaluate('(()=>{const el=' + q(selector) + ';Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,' +
      json(value) + '); el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}))})()')
    await wait(160)
  }
  const shot = async name => {
    await wait(200)
    const image = await win.webContents.capturePage()
    assert.ok(!image.isEmpty())
    fs.writeFileSync(join(dir, 'shots', name + '.png'), image.resize({width: win.getContentSize()[0]}).toPNG())
  }
  const checkWidth = async selector => {
    assert.equal(await evaluate('(()=>{const el=' + q(selector) + '; return el.scrollWidth<=el.clientWidth+2})()'),true,selector)
  }
  const rename = async name => {
    await click('[data-project-id="p0"] ' + id('project-menu'))
    await click(id('project-settings-open'))
    await change(id('project-name'), name)
    await click(id('project-save'))
    await gone(id('project-settings'))
    await until('document.querySelector(\'[data-project-id="p0"] .app-project-name\')?.innerText===' + json(name), 'renamed project')
  }
  try {
    await until(() => (win = BrowserWindow.getAllWindows().find(w => /index\.html/.test(w.webContents.getURL()))), 'main window')
    win.setContentSize(1100,720)
    nativeTheme.themeSource = phase === 'initial' ? 'light' : 'dark'
    // Hidden windows have no macOS vibrancy backdrop in capturePage.
    win.setBackgroundColor(phase === 'initial' ? '#f8f8f8' : '#242424')
    await until('document.readyState==="complete" && !!document.getElementById("app")?.children.length')
    if (phase === 'initial') {
      await present(id('personal-start'))
      await present(id('chat-connect'))
      await shot('01-personal')
      await click(id('chat-connect'))
      await present(id('connection-choices'))
      for (const option of ['codex','claude-code','antigravity','deepseek-harness','add']) await present(id('connect-' + option))
      await shot('01-connections')
      await click(id('connect-codex'))
      await present('#btn-settings-back-app')
      await present('[data-testid^="install-"]')
      await until(`[...document.querySelectorAll('[data-testid^="install-"]')].some(el => {
        const { top, bottom } = el.getBoundingClientRect()
        return !el.disabled && top >= 0 && bottom <= innerHeight && el.contains(document.elementFromPoint(el.getBoundingClientRect().left + 5, top + 8))
      })`, 'an install action is visible and clickable above the fold')
      await shot('02-tools')
      await click('#btn-settings-back-app')
      await present(id('personal-start'))
      await click(id('project-add'))
      await click(id('project-folder-add'))
      await until(q(id('project-folder')) + '?.innerText.includes("周末茶歇")')
      await click(id('project-save'))
      await gone(id('project-settings'))
      await present('#chat-input')
      assert.equal(await evaluate(q('#btn-send') + '.disabled'),true)
      assert.deepEqual(fs.readdirSync(folder), ['活动安排.md'])
      console.log('PASS cold start, configuration round trip, browse with no model')
    } else if (phase === 'recovery') {
      const issue = id('project-runtime-creation-error')
      const recover = id('project-runtime-recover')
      const start = id('project-runtime-create')
      const tool = '.composer-mode-button'
      const replies = [
        { ok:false, error:{ code:'runtime-creation-read-only', message:'', retryable:true } },
        { ok:false, error:{ code:'runtime-creation-rejected', message:'', retryable:true } },
        { ok:true, value:{ runtimeScopeId:'fixture-only', developmentGeneration:1 } },
        { ok:false, error:{ code:'runtime-creation-project-busy', message:'', retryable:false, threadId:'plan' } },
      ]
      await click('[data-project-id="p0"] .app-project-select')
      await click(id('project-home-view-tab-runtime'))
      const channel = 'desktop:runtime-development:open'
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, (event, target) => {
        assert.equal(event.sender, win.webContents)
        assert.equal(target.kind, 'project-runtime')
        assert.equal(target.projectId, 'p0')
        assert.ok(replies.length, 'unexpected creation attempt')
        return replies.shift()
      })
      const trigger = async (action, name) => {
        await click(start)
        await until(q(recover) + '?.innerText===' + json(action), action)
        await checkWidth(issue)
        assert.ok(await evaluate('(()=>{const r=' + q(issue) + '.getBoundingClientRect();return r.top>35 && r.bottom<=innerHeight})()'))
        if (name) await shot(name)
        await click(recover)
        await gone(issue)
      }
      const previous = await evaluate(q(tool) + '.dataset.permission')
      await trigger('查看权限')
      await until(q(tool) + '.getAttribute("aria-expanded")==="true"', 'open permission chooser')
      assert.equal(await evaluate(q(tool) + '.dataset.permission'), previous)
      await click(tool)
      await trigger('重试', '12-retry')
      assert.equal(replies.length, 1, 'one retry, no duplicate attempt')
      await trigger('查看任务', '13-existing-task')
      await until('document.body.innerText.includes("记下会议要求")', 'existing task in the original project')
      assert.equal(replies.length, 0)
      assert.ok(!fs.existsSync(join(folder, '.agentos')))
      console.log('PASS controlled runtime replies: permissions, one retry clears error, busy opens the matching task')
    } else if (phase === 'navigation') {
      const collection = id('page-plugin-catalog')
      await present(collection)
      await gone(id('page-item-news'))
      await click(collection)
      await present(id('page-item-news'))
      await shot('07-page-navigation')
      await click(collection)
      await gone(id('page-item-news'))
      await until(q('.app-thread-select') + '?.innerText.includes("准备投影线")', 'thread from ordinary project')
      await click('.app-thread-select')
      await until(q('#chat-transcript') + '?.innerText.includes("记下会议要求")', 'ordinary chat selected')
      const project = '[data-project-id="p0"] '
      const editNavigation = async () => {
        await click(project + id('project-menu'))
        await click(id('project-settings-open'))
        await click('.project-navigation-options label:first-child input')
        await click('.project-navigation-options label:last-child input')
        await shot('11-project-settings')
        await click(id('project-save'))
        await gone(id('project-settings'))
      }
      await editNavigation()
      await gone(project + id('project-new-chat'))
      await present('.app-thread-select')
      assert.equal(await evaluate(q(project.trim())+'.compareDocumentPosition('+q('#sidebar-projects')+') & 4'), 4)
      await editNavigation()
      await present(project + id('project-new-chat'))
      await click('[data-project-id="p1"] .app-project-select')
      for (const [label, route] of [['', 'index'], ['周视图', 'week'], ['日视图', 'day']]) {
        if (label) await click('.project-submenu button[data-mm-label="' + label + '"]')
        await until('document.body.innerText.includes(' + json('Route-' + route) + ')', 'custom menu ' + route)
        if (label) await present('.project-submenu button[aria-current="page"][data-mm-label="' + label + '"]')
      }
      await shot('12-custom-menu')
      await click('.app-thread-select')
      await until(q('#chat-transcript') + '?.innerText.includes("记下会议要求")', 'restored chat after settings')
      const windows = BrowserWindow.getAllWindows().map(w => w.id)
      await click('#btn-sidebar-search')
      await change('#app-search-input', 'Runtime')
      await until(q('.app-search-results') + '.innerText.includes("项目界面")', 'old Runtime command')
      await change('#app-search-input', 'BTW')
      await until(q('.app-search-results') + '.innerText.includes("顺便问问")', 'old BTW command')
      assert.deepEqual(BrowserWindow.getAllWindows().map(w => w.id),windows)
      const page = join('pages','sample','agentos.json')
      const root = join(folder,'.agentos')
      assert.deepEqual(fs.readdirSync(root, { recursive:true }).sort(), ['pages', join('pages','sample'), page])
      assert.equal(fs.readFileSync(join(root, page),'utf8'), catalogFixture)
      await shot('10-btw-alias')
      console.log('PASS 20 registered project entries, current project rediscovery, old aliases without execution')
    } else if (phase === 'restore') {
      await click('[data-project-id="p0"] .app-project-select')
      await until(q('#chat-input') + '?.value==="旧模式的未发草稿" && !' + q('#chat-input') + '.readOnly', 'legacy draft survived restart')
      assert.deepEqual(JSON.parse(fs.readFileSync(join(home,'.agentos','sessions','chat-workspace.json'),'utf8')).threads, [])
      console.log('PASS legacy draft survives a cold start without a new message or conversation')
    } else if (phase === 'legacy') {
      await until(q('#chat-input') + ' && !' + q('#chat-input') + '.readOnly', 'editable legacy composer')
      await change('#chat-input', '旧模式的未发草稿')
      await click('#btn-sidebar-search')
      await click('.app-search-scopes button:nth-child(2)')
      await change('.app-search-select select','all')
      await change('#app-search-input', '活动安排.md')
      await until('document.querySelectorAll(".app-search-result-title").length===2','legacy cross-project results')
      await change('#app-search-input','投影线')
      await click('.app-search-file-hint button')
      await change('#app-search-input','资料')
      const folders = '[...document.querySelectorAll(".app-search-results [data-directory]")]'
      await until(folders + '.length===2', 'two folders sharing a name')
      await evaluate(folders + '.find(row => row.innerText.includes("小店海报")).click()')
      await until(q('.app-search-select select') + '.value==="directory"', 'folder bound to second project')
      await change('#app-search-input','提醒')
      await until('document.querySelectorAll(".app-search-result-title").length===1 && ' +
        q('.app-search-result-title') + '.textContent.includes("提醒.txt")','file scoped to one project folder')
      await click('.app-search-results [role="option"]')
      await until(q('.project-file-preview-text mark') + '?.innerText==="投影线"','find original text inside file')
      assert.ok(await evaluate(q('.project-file-preview-text') + '.innerText.includes("小店海报")'))
      await shot('11-folder-and-text')
      console.log('PASS legacy file lookup by project, duplicate directory names, local preview text find')
    } else {
      await present(id('project-home-view-tab-runtime'))
      await rename('周末茶歇·会前')
      await click(id('project-home-view-tab-runtime'))
      await click(id('project-runtime-create'))
      await present(id('project-runtime-creation-error'))
      await present(id('project-runtime-recover'))
      assert.equal(await evaluate(q(id('project-runtime-creation-error')) + '.getBoundingClientRect().top > 35'),true)
      await checkWidth(id('project-runtime-creation-error'))
      await shot('03-runtime-recovery')
      await click(id('project-runtime-recover'))
      await present('[data-testid^="install-"]')
      await gone(id('project-runtime-creation-error'))
      await click('#btn-settings-back-app')
      await present('#chat-input')
      await rename('周末茶歇·会后')
      await click(id('memory-nav'))
      await gone(id('project-runtime-creation-error'))
      await click('[data-project-id="p0"] .app-project-select')
      await present('#chat-input')
      console.log('PASS project rename before/after creation failure, local error and page switch')
      const toggle = '.agent-mode-toolbar-switch__input'
      const modeConfirm = '.mode-files footer .btn-primary'
      const initial = fs.readdirSync(folder)
      await click(toggle)
      await present('.mode-files')
      await until(q('.mode-files') + '.innerText.includes("AGENTS.md")')
      assert.deepEqual(fs.readdirSync(folder), initial)
      await shot('04-file-preview')
      await click('.mode-files footer button:first-child')
      await gone('.mode-files')
      assert.deepEqual(fs.readdirSync(folder), initial)
      await click(toggle)
      await click(modeConfirm)
      await gone('.mode-files')
      await until(() => fs.existsSync(join(folder, 'AGENTS.md')), 'files created')
      await click('.agent-settings-nav__item[data-mm-label="常规"]')
      await click('[data-mm-label="关闭 Agent 模式"]')
      await click('.mode-files [data-mm-label="预览并撤销本次写入"]')
      await until(q('.mode-files') + '.innerText.includes("AGENTS.md")')
      await shot('05-file-undo')
      await click(modeConfirm)
      await gone('.mode-files')
      assert.deepEqual(fs.readdirSync(folder), initial)
      assert.equal(fs.readFileSync(join(folder,'活动安排.md'),'utf8'), '投影线 周末茶歇')
      console.log('PASS file review, cancel, confirm, undo through production preload and main')
      await click('#btn-sidebar-search')
      await click('.app-search-scopes button:nth-child(2)')
      await change('.app-search-select select','all')
      await change('#app-search-input', '活动安排.md')
      await until('document.querySelectorAll(".app-search-result-title").length===2','two projects with the same file name')
      await shot('06-all-projects')
      await change('#app-search-input', '文案.md')
      await until('document.querySelectorAll(".app-search-result-title").length===1 && ' +
        q('.app-search-result-title') + '.textContent.includes("文案.md")','other project file')
      await click('.app-search-results [role="option"]')
      await gone('#app-search-input')
      await until('document.body.innerText.includes("试喝通知")','other project file contents')
      await shot('07-open-other-project')
      console.log('PASS find and open files in their owning project')
    }
    await wait(350)
    await until(() => activityReads === 0, 'pending activity reads', 65000)
    assert.deepEqual(errors, [])
    fs.writeFileSync(join(dir,phase+'.pass'),token)
    app.quit()
  } catch (err) {
    console.error(err,errors)
    if (win && !win.isDestroyed()) {
      console.error((await evaluate('document.body.innerText')).slice(0,1000))
      await shot('error-' + phase)
    }
    app.exit(1)
  }
}

if (process.versions.electron) desktop().catch(err => { console.error(err); require('electron').app.exit(1) })
else run().catch(err => { console.error(err); process.exitCode = 1 })
