// Production renderer, main, SQLite, compiler and SDK. Only the OS folder chooser and the
// explicit test fixture decisions are automated. No access to the installed App's userData.
const { app, BrowserWindow, dialog, globalShortcut, nativeTheme, protocol, session } = require('electron')
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const { setTimeout: pause } = require('node:timers/promises')
const root = resolve(__dirname, '../..')
const resume = process.env.PROJECT_APP_REOPEN
const base = resume ? fs.realpathSync(resume) : fs.mkdtempSync(join(tmpdir(), 'project-app-window-'))
if (resume) {
  assert.ok(base.startsWith(join(fs.realpathSync(tmpdir()),'project-app-window-')) && !base.slice(fs.realpathSync(tmpdir()).length+1).includes('/'))
  assert.equal(fs.realpathSync(join(base,'profile')),join(base,'profile'))
  assert.ok(fs.existsSync(join(base,'home','.agentos','sessions','chat-workspace.sqlite')))
}
const profile = join(base, 'profile')
const home = join(base, 'home')
const output = resolve(process.env.PROJECT_APP_EVIDENCE || join(base, 'evidence'))
const realAI = process.argv.includes('--neon')
// Opt in before importing the production entry. The test facade keeps real
// BrowserWindows, preload and IPC but never presents them on the user's desktop.
const background = process.env.PROJECT_APP_TEST_BACKGROUND === '1'
if (background) {
  require('node:module').register(pathToFileURL(join(__dirname, 'linked/loader.mjs')))
  app.setActivationPolicy?.('prohibited')
  app.dock?.hide()
  app.commandLine.appendSwitch('disable-background-timer-throttling')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.on('browser-window-created', (_, win) => {
    const unexpected = () => { win.hide(); console.error('Background test presented a window'); app.exit(92) }
    if (win.isVisible()) return unexpected()
    win.setFocusable(false)
    win.setSkipTaskbar(true)
    win.on('show', unexpected)
  })
}
// For an offline --dir build, use its unmodified ASAR, preload, templates and
// extraResources. Electron still runs the test entry to isolate the OS dialogs
// and profile. This does not exercise macOS signing or the installer.
const resources = process.env.PROJECT_APP_TEST_RESOURCES
const appRoot = resources ? join(fs.realpathSync(resources), 'app.asar') : root
if (resources) {
  const directory = fs.realpathSync(resources)
  assert.ok(!realAI && !fs.existsSync(join(directory, 'app-update.yml')), 'Expected an offline test build')
  assert.ok(fs.existsSync(join(directory, 'project-app', 'compiler.cjs')))
  assert.equal(JSON.parse(fs.readFileSync(join(appRoot, 'package.json'), 'utf8')).name, 'agentos')
  Object.defineProperty(app, 'isPackaged', { value: true })
  Object.defineProperty(process, 'resourcesPath', { value: directory })
  app.setAppPath(appRoot)
}
const dirs = []
const dialogs = []
const errors = []
const decisions = []
const by = name => '[data-testid="' + name + '"]'
const q = (sel, n = 0) => 'document.querySelectorAll(' + JSON.stringify(sel) + ')[' + n + ']'
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2))
const step = (...text) => console.log(new Date().toISOString(), ...text)
for (const dir of [home, profile, output]) fs.mkdirSync(dir, { recursive: true })
step('Isolated profile', profile, 'evidence', output)
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.setPath('home', home)
if (!realAI) process.env.HOME = home
for (const key of ['AGENTOS_HOME','CODEX_HOME','CLAUDE_CONFIG_DIR','DSH_HOME','VITE_DEV_SERVER_URL']) delete process.env[key]
const schemes = [
  { scheme: 'agentos-static', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false, stream: true } },
  { scheme: 'agentos', privileges: { standard: true, secure: true } },
  { scheme: 'agentos-app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]
protocol.registerSchemesAsPrivileged(schemes)
protocol.registerSchemesAsPrivileged = s => assert.deepEqual(s, schemes)
app.setAsDefaultProtocolClient = () => false
app.setLoginItemSettings = () => {}
globalShortcut.register = () => false
app.whenReady().then(() => {
  nativeTheme.themeSource = 'light'
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*','https://*/*'] }, (_, cb) => cb({ cancel: true }))
})
dialog.showOpenDialog = async (_win, opts) => {
  assert.ok(opts.properties.includes('openDirectory') && opts.properties.includes('createDirectory'))
  const next = dirs.shift()
  assert.ok(next, 'no scheduled test directory')
  const dir = typeof next === 'function' ? next() : next
  step('Pick', dir)
  return { canceled: false, filePaths: [dir] }
}
dialog.showMessageBox = async (_win, opts) => {
  const decision = decisions.shift()
  const allow = Boolean(decision && decision(opts))
  dialogs.push({ prompt: opts.message, allow })
  step('Dialog', opts.message, allow)
  return { response: allow ? 1 : 0, checkboxChecked: false }
}
const allow = (part, scope) => decisions.push(opts => opts.message.includes(part) && opts.detail.includes(scope))
app.on('browser-window-created', (_, w) => {
  // 授权窗口使用真实 DOM，沿用每个用例对路径、权限和示例代码的核对。
  w.once(background ? 'test-modal-ready' : 'show', async () => {
    if (!w.isModal() || w.getTitle() !== 'AgentOS · 项目应用授权' ||
        !w.webContents.getURL().startsWith('data:text/html;charset=utf-8,')) return
    const opts = await w.webContents.executeJavaScript(`({
      message: document.querySelector('h1').textContent,
      detail: document.querySelector('main').textContent,
      extra: document.querySelectorAll('input').length
    })`)
    assert.equal(opts.extra, 0, 'unexpected additional permissions')
    const {response} = await dialog.showMessageBox(w, opts)
    await w.webContents.executeJavaScript(response === 1 ?
      'document.querySelector("#allow").click()' : 'document.querySelector("#cancel").click()').catch(() => {})
  })
  w.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) {
      errors.push(message.slice(0, 240))
      step('Renderer',message.slice(0, 240))
    }
  })
})
let main
const wait = async (test, label = 'DOM', ms = 15000) => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (await test()) return
    await pause(85)
  }
  throw new Error('Timeout: ' + label)
}
const js = (code, w = main) => w.webContents.executeJavaScript(code, true)
const frames = () => main.webContents.mainFrame.frames.filter(f => f.url === 'about:srcdoc')
// Project apps share the shell's document. Restrict selectors to the active page
// so the sidebar or a matching control in the hidden workspace cannot satisfy a check.
const inPage = code => {
  const scoped = code.replace(/\bdocument\.(body|documentElement)\b/g, 'surface')
    .replace(/\bdocument\.querySelector/g, 'surface.querySelector')
  return js('(()=>{const surface=document.querySelector(".project-app-native:not([hidden])");'+
    'if(!surface)return; if(surface.querySelector("iframe,webview,object,embed"))throw Error("Embedded project page"); return ('+scoped+')})()')
}
const query = (selector, run = js, n = 0) => wait(() => run('!!' + q(selector, n) + ' && !' + q(selector, n) + '.disabled'), selector)
const click = async (selector, run = js, n = 0) => {
  await query(selector, run, n)
  await run(q(selector, n) + '.click()')
  await pause(130)
}
const textClick = async (label, run = inPage) => {
  const find = '[...document.querySelectorAll("button")].find(b => b.innerText.trim()===' + JSON.stringify(label) + '&&!b.disabled)'
  await wait(() => run('!!' + find), 'button '+label)
  await run(find + '.click()')
  await pause(130)
}
const fill = async (selector, value, run = js) => {
  await query(selector, run)
  const el = q(selector)
  await run('(()=>{const el=' + el + ';Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,' +
    JSON.stringify(value) + ');el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}))})()')
  await pause(140)
}
const snap = async (name, w = main) => {
  await pause(300)
  const wc = w.webContents
  let screenshot
  try {
    screenshot = await wc.capturePage()
  } catch (error) {
    if (!background || !String(error).includes('display surface not available') ||
        !wc.getURL().startsWith('agentos-app://') || wc.debugger.isAttached()) throw error
    // A newly swapped, hidden WebContentsView may not yet have a surface.
    // Emulate visibility inside Chromium only. Never show or activate a window.
    wc.debugger.attach('1.3')
    try {
      await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
      await pause(350)
      screenshot = await wc.capturePage()
    } finally {
      if (!wc.isDestroyed()) wc.debugger.detach()
    }
  }
  assert.ok(!screenshot.isEmpty(), 'Empty capture: ' + name)
  fs.writeFileSync(join(output, name + '.png'), screenshot.toPNG())
  fs.writeFileSync(join(output, name + '-preview.png'), screenshot.resize({ width: 980 }).toPNG())
  step('Snapshot',name)
}
const expectPage = (text, ms = 18000) => wait(async () => {
  try { return await inPage('document.body.innerText.includes(' + JSON.stringify(text) + ')') }
  catch { return false }
}, 'inPage ' + text, ms)
const project = async (name, action = '.app-project-select') => {
  const index = await js('[...document.querySelectorAll(".app-project-name")].findIndex(x=>x.textContent===' + JSON.stringify(name) + ')')
  assert.ok(index >= 0, name)
  await click(action, js, index)
}
const create = async (name, folders, choice, source, shot) => {
  await click(by('project-add'))
  for (const dir of folders) {
    dirs.push(dir)
    await click(by('project-folder-add'))
  }
  await fill(by('project-name'), name)
  await fill(by('project-home'), choice)
  if (source) {
    dirs.push(source)
    await click(by('project-source'))
  }
  if (shot) await snap(shot)
  await click(by('project-save'))
  await wait(() => js('!document.querySelector(' + JSON.stringify(by('project-settings')) + ')'), 'save ' + name, 5000)
  step('Project created',name)
}
const workspace = () => js('window.desktop.getChatWorkspace()')
const develop = () => BrowserWindow.getAllWindows().find(w => w!==main && /runtime-development/.test(w.webContents.getURL()))
const context = () => ({ main, home, profile, base, root, output, js, inPage, frames, by, q, wait, click, fill, textClick, query,
  pause, snap, expectPage, project, create, workspace, develop, allow, dirs, errors, decisions, dialogs, step, nativeTheme, write, BrowserWindow })
const run = async (before, checks) => {
  try {
    await before(context())
    await import(pathToFileURL(join(appRoot,'dist-electron','main.js')).href)
    await wait(() => !!(main = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/dist/index.html'))), 'main')
    main.setContentSize(1280, 840)
    // capturePage omits the desktop behind the transparent macOS sidebar.
    if (process.platform === 'darwin') main.setVibrancy(null)
    main.setBackgroundColor('#f4f4f4')
    nativeTheme.themeSource = 'light'
    await query(by('project-add'))
    if (resources) {
      assert.equal(main.webContents.getURL().split('#')[0], pathToFileURL(join(appRoot, 'dist/index.html')).href)
      step('Loaded packaged renderer from app.asar')
    }
    await checks(context())
    if (resources) {
      const state = await js('window.desktop.getAppUpdaterState()')
      assert.equal(state.updatesSupported, false)
      assert.equal(state.phase, 'idle')
      assert.equal(await js('window.desktop.checkForAppUpdates().then(x=>x.phase)'), 'idle')
      step('Host auto-update offline OK')
      // Leave the page normally to flush pending host writes before app.exit.
      if (await js('!!document.querySelector(".project-app-native:not([hidden])")')) {
        await click(by('project-new-chat'))
        await wait(() => js('!!document.querySelector("#chat-input") && !document.querySelector(".project-app-native")'), 'exit via +')
        await pause(400)
      }
    }
    assert.equal(decisions.length, 0, 'An expected prompt did not appear')
    assert.equal(dirs.length, 0)
    assert.deepEqual(errors, [])
    write(join(output,'window.json'), { profile, background, dialogs, errors, ok: true })
    step('PASS')
    app.exit(0)
  } catch (error) {
    console.error(error)
    if (main && !main.isDestroyed()) {
      try {
        step('main UI',await js('document.body.innerText.slice(-1100)'))
        step('inPage UI',await inPage('document.body.innerText.slice(-820)'))
        step('windows',BrowserWindow.getAllWindows().map(w=>w.webContents.getURL().slice(-130)))
        await snap('failure')
      } catch (e) { console.error(e.message) }
    }
    write(join(output,'window.json'), { profile, background, dialogs, errors, ok:false, error:String(error) })
    app.exit(1)
  }
}
module.exports = { run }
