// Run with node scripts/verify-workbench-window.cjs after Vite build.
// Only temporary projects and a private AgentOS profile are used.
// Folder selection is deterministic. No model provider or user credentials are needed.
const { app, BrowserWindow, WebContentsView, dialog, globalShortcut, ipcMain, nativeTheme, protocol, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { pathToFileURL } = require('node:url')
const assert = require('node:assert/strict')
const { setTimeout: pause } = require('node:timers/promises')
const root = process.env.WORKBENCH_BUILD_ROOT || path.resolve(__dirname, '..')
const prefix = path.join(fs.realpathSync(os.tmpdir()), 'agentos-workbench-')
const tmp = process.env.WORKBENCH_PRIVATE_DIR || fs.mkdtempSync(prefix)
assert.ok(tmp.startsWith(prefix) && path.dirname(tmp) === path.dirname(prefix) && fs.realpathSync(tmp) === tmp)
const out = process.env.WORKBENCH_EVIDENCE || path.join(tmp, 'out')
if (!process.versions.electron) {
  assert.ok(!process.env.WORKBENCH_PRIVATE_DIR)
  const { spawnSync } = require('node:child_process')
  for (const step of process.argv.includes('--first-run') ? ['empty'] : ['first', 'return', 'empty']) {
    const result = spawnSync(require('electron'), [__filename, step], {
      stdio: 'inherit', env: { ...process.env, WORKBENCH_PRIVATE_DIR: step === 'empty' ? fs.mkdtempSync(prefix) : tmp, WORKBENCH_EVIDENCE: out },
    })
    if (result.status !== 0) process.exit(result.status || 1)
  }
  process.exit(0)
}
const revisit = process.argv.includes('return')
const empty = process.argv.includes('empty')
const home = path.join(tmp, 'home')
const profile = path.join(tmp, 'profile')
const project = path.join(home, '示例项目')
const wrong = path.join(home, '选错的文件夹')
const singlePage = path.join(home, '仅一个网页')
const a = path.join(home, '读书清单')
const b = path.join(home, '旅行相册')
const moved = path.join(home, '我的相册')
const broken = path.join(home, '菜谱')
const server = path.join(home, '日历')
const write = (p, value) => fs.writeFileSync(p, typeof value === 'object' && !Buffer.isBuffer(value) ? JSON.stringify(value, null, 2) : value)
for (const dir of [home, profile, out, project, wrong, singlePage]) fs.mkdirSync(dir, { recursive: true })
write(path.join(singlePage, 'index.html'), '<!doctype html><input type="checkbox">')
console.log('Evidence', out, 'Profile', profile)
function buildScript(folder, version, delay = 80, fail = false) {
  return [
    "const fs=require('node:fs')",
    "fs.appendFileSync(" + JSON.stringify(path.join(tmp, path.basename(folder) + '.log')) + ",'build\\n')",
    'setTimeout(() => {',
    fail ? "console.error('SyntaxError: unexpected token PRIVATE_TEST_STRING'); process.exit(1)" :
      "fs.mkdirSync('dist',{recursive:true}); fs.writeFileSync('dist/index.html'," +
        JSON.stringify('<!doctype html><meta charset="utf-8"><style>body{margin:8%;font:18px system-ui;color:#264250;background:#f7faf9}h1{font-size:32px}</style><h1>' +
          path.basename(folder) + '</h1><p>' + version + '</p>') + ')',
    '},' + delay + ')',
  ].join('\n')
}
function fixture(folder, version, delay, fail) {
  fs.mkdirSync(path.join(folder, 'node_modules'), { recursive: true })
  write(path.join(folder, 'package.json'), { name: path.basename(folder), private: true, scripts: { build: 'node build.cjs' } })
  write(path.join(folder, 'build.cjs'), buildScript(folder, version, delay, fail))
}
const installs = path.join(tmp, 'installs.log')
const draft = '相册封面用蓝色（未发送的草稿）'
const count = folder => { const f = path.join(tmp, path.basename(folder) + '.log'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').length : 0 }
if (!revisit) {
  // Real npm preparation with a local-only dependency. A missing or repeated
  // installation is observable independently of the page title.
  fs.mkdirSync(path.join(a, 'component'), { recursive: true })
  write(path.join(a, '.npmrc'), 'offline=true\naudit=false\nfund=false\nupdate-notifier=false\n')
  write(path.join(a, 'component/package.json'), { name: 'books-local', version: '1.0.0' })
  write(path.join(a, 'component/index.js'), 'module.exports = true')
  write(path.join(a, 'installed.cjs'), "require('node:fs').appendFileSync(" + JSON.stringify(installs) + ",'install\\n')")
  write(path.join(a, 'package.json'), {
    private: true, dependencies: { 'books-local': 'file:./component' },
    scripts: { build: 'node build.cjs', postinstall: 'node installed.cjs' },
  })
  write(path.join(a, 'build.cjs'), "require('books-local')\n" + buildScript(a, '三月 · 我想读的书'))
  fixture(b, '初夏的杭州', 2200)
  fixture(broken, '启动错误', 1500, true)
  fs.mkdirSync(path.join(server, 'node_modules'), { recursive: true })
  write(path.join(server, 'package.json'), { name: '日历', scripts: { start: 'node serve.cjs' } })
  write(path.join(server, 'serve.cjs'), [
    "const http = require('node:http')",
    "const app = http.createServer((_, res) => res.end('LOCAL-CALENDAR'))",
    "app.listen(+process.env.PORT, '127.0.0.1', () => console.log('http://127.0.0.1:' + process.env.PORT))",
    'setTimeout(() => process.exit(0), 90000).unref()',
  ].join('\n'))
}
// Only this executable is enabled. Its turn handler never runs commands or calls a network.
const cli = path.join(home, 'codex')
const received = path.join(tmp, 'turn.json')
write(cli, [
  '#!/usr/bin/env node',
  'const send = msg => console.log(JSON.stringify({jsonrpc:"2.0", ...msg}))',
  'if (process.argv.includes("--version")) { console.log("codex-cli 0.130.0"); process.exit(0) }',
  'require("node:readline").createInterface({input:process.stdin}).on("line", line => {',
  '  const {id, method, params} = JSON.parse(line)',
  '  if (method === "initialize") send({id,result:{userAgent:"codex-mock/1.0"}})',
  '  else if (method === "thread/start" || method === "thread/resume") send({id,result:{thread:{id:"mock-thread"}}})',
  '  else if (method === "turn/start") {',
  '    const text = JSON.stringify(params.input)',
  '    const edit = text.includes("请把标题改为冬日的苏州")',
  '    const approved = text.includes("同意，只修复这个网站")',
  '    if (process.cwd() === ' + JSON.stringify(b) + ') {',
  '      const fs = require("node:fs")',
  '      if (approved) fs.writeFileSync("build.cjs", ' + JSON.stringify(buildScript(b, '秋天的北京')) + ')',
  '      else if (edit) fs.writeFileSync("build.cjs", fs.readFileSync("build.cjs","utf8").replace("秋天的北京","冬日的苏州"))',
  '      else if (!fs.readFileSync("build.cjs","utf8").includes("SyntaxError")) throw new Error("expected a broken site")',
  '    }',
  '    require("node:fs").writeFileSync(' + JSON.stringify(received) + ',JSON.stringify({input:params.input,cwd:process.cwd()}))',
  '    send({id,result:{turn:{id:"turn-1"}}})',
  '    send({method:"item/agentMessage/delta",params:{delta:edit ? "本地模拟已更改标题" : approved ? "本地模拟已修复生成错误" : "本地模拟已找到生成错误。是否同意修复这个网站？"}})',
  '    send({method:"turn/completed",params:{turn:{id:"turn-1",status:"completed"}}})',
  '  } else if (id !== undefined) send({id,result:{}})',
  '})',
].join('\n'))
fs.chmodSync(cli, 0o700)
write(path.join(profile, 'agent-backend-settings.json'), { version: 1, backends: {
  'claude-code': { enabled: false, executablePath: '', models: [] },
  codex: { enabled: !empty, executablePath: cli, models: ['gpt-5.4'], defaultModel: 'gpt-5.4' },
} })
const now = Date.now()
const workspaceFile = path.join(home, '.agentos', 'sessions', 'chat-workspace.json')
if (!revisit && !empty) write(path.join(profile,'chat-workspace.json'), {
  activeProjectId: 'p1', activeThreadId: 'home',
  projects: [{ id: 'p1', name: '示例项目', path: project, createdAt: now, updatedAt: now }],
  threads: [{ id: 'home', projectId: 'p1', title: '原有普通对话', createdAt: now, updatedAt: now,
    chatState: { model: 'sonnet', items: [{ id: 'user-home', type: 'message', role: 'user', status: 'done', content: '保留这条普通对话' }] } }],
  sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: ['p1'] },
})
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.setPath('home', home)
const headless = process.env.WORKBENCH_HEADLESS === '1'
const requestedFocus = []
if (headless) {
  app.setActivationPolicy?.('prohibited')
  app.dock?.hide()
  app.on('browser-window-created', (_, window) => {
    window.show = window.showInactive = () => {}
    // Hidden macOS windows cannot become key. Record actual focus requests
    // separately. Normal interactive runs still check native focus below.
    window.focus = () => { requestedFocus.push(window) }
  })
}
process.env.HOME = home
// Agent context also considers cwd/.agents. Do not discover the developer checkout.
process.chdir(home)
process.env.npm_config_offline = 'true'
process.env.npm_config_audit = 'false'
for (const key of ['AGENTOS_HOME', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'DSH_HOME', 'VITE_DEV_SERVER_URL']) delete process.env[key]
app.commandLine.appendSwitch('disable-background-networking')
const privileged = [
  { scheme: 'agentos-static', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false, stream: true } },
  { scheme: 'agentos', privileges: { standard: true, secure: true } },
]
protocol.registerSchemesAsPrivileged(privileged)
protocol.registerSchemesAsPrivileged = schemes => assert.deepEqual(schemes, privileged)
app.setAsDefaultProtocolClient = () => false
app.setLoginItemSettings = () => {}
globalShortcut.register = () => false
app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, cb) =>
    cb({ cancel: new URL(request.url).hostname !== '127.0.0.1' }))
})
// Electron View exposes setVisible but has no visibility getter.
const visibility = new WeakMap()
const setVisible = WebContentsView.prototype.setVisible
WebContentsView.prototype.setVisible = function (visible) {
  const value = setVisible.call(this, visible)
  visibility.set(this, visible)
  return value
}
let chosen = null
dialog.showOpenDialog = async (_parent, options) => {
  assert.ok(options.properties.includes('openDirectory'))
  const dir = chosen
  chosen = null
  return { canceled: !dir, filePaths: dir ? [dir] : [] }
}
const submissions = []
const originalHandle = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (channel, handler) => {
  // Follow the real settings handoff, without checking installed tools for
  // updates or running anything outside the fixture.
  if (channel === 'agent-tools:manage') return originalHandle(channel, async (_event, command) => {
    assert.equal(command.action, 'inspect')
    return { sequence: 1, tools: {} }
  })
  if (channel === 'runtime-chat:submit-run') return originalHandle(channel, async (evt, data) => {
    submissions.push({ sender: evt.sender.id, data })
    assert.equal(data.modelPick.backendId, 'codex')
    return handler(evt, data)
  })
  return originalHandle(channel, handler)
}
let win, main
const reportPath = path.join(out, 'report.json')
const earlier = revisit || (empty && fs.existsSync(reportPath)) ? JSON.parse(fs.readFileSync(reportPath, 'utf8')) : {}
const errors = [], checks = earlier.checks ?? []
app.on('browser-window-created', (_, w) => {
  w.webContents.on('console-message', (_e, l, m) => { if (l >= 3) errors.push(m.slice(0, 220)) })
})
const pass = name => { checks.push(name); console.log('OK', name) }
const js = source => win.webContents.executeJavaScript(source, true)
const spin = async (check, label, ms = 16000) => {
  const until = Date.now() + ms
  do {
    if (await check()) return
    await pause(70)
  } while (Date.now() < until)
  throw new Error('Timed out: ' + label)
}
const q = s => 'document.querySelector(' + JSON.stringify(s) + ')'
const all = s => '[...document.querySelectorAll(' + JSON.stringify(s) + ')]'
const tid = id => '[data-testid="' + id + '"]'
const wait = (code, label = code) => spin(() => js(code), label)
const present = s => wait('!!' + q(s))
const gone = s => wait('!' + q(s))
const click = async s => {
  await wait('!!' + q(s) + ' && !' + q(s) + '.disabled')
  await js(q(s) + '.click()')
  await pause(90)
}
async function capture(contents) {
  // After reattaching a native view its DOM may be ready one or more frames
  // before the compositor can supply a surface. Require a real, nonempty image.
  const deadline = Date.now() + 4000
  do {
    try {
      const image = await contents.capturePage()
      if (!image.isEmpty()) return image.toPNG()
    } catch (error) {
      if (!String(error).includes('display surface not available') || contents.isDestroyed()) throw error
    }
    contents.invalidate?.()
    await pause(110)
  } while (Date.now() < deadline)
  throw new Error('Native window failed to paint a capturable frame')
}
const snap = async name => {
  await pause(150)
  write(path.join(out, name + '.png'), await capture(win.webContents))
  for (const child of win.contentView.children) {
    if (child.webContents && visibility.get(child) && !child.webContents.isDestroyed()) {
      write(path.join(out, name + '-native.png'), await capture(child.webContents))
      write(path.join(out, name + '-layout.json'), JSON.stringify({
        frame: win.getContentBounds(), preview: child.getBounds(),
      }))
    }
  }
}
// DOM .click() alone would not catch a clipped control or a native site
// painting in front of the renderer. Test the actual minimum window sizes.
async function compactShot(name, controls, checkLayout) {
  const original = win.getBounds()
  const [width, height] = win.getMinimumSize()
  win.setSize(width, height)
  try {
    await pause(250)
    await snap(name)
    await checkLayout?.()
    for (const selector of controls) {
      const hit = await js('('+function (sel) {
        const button = document.querySelector(sel)
        if (!button || button.disabled) return { usable: false }
        const r = button.getBoundingClientRect()
        const x = r.x + r.width / 2, y = r.y + r.height / 2
        const usable = r.width > 0 && r.height > 0 && r.x >= 0 && r.y >= 0 &&
          r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && button.contains(document.elementFromPoint(x, y))
        return { usable, x, y, bounds: r.toJSON(), viewport: [innerWidth, innerHeight] }
      }.toString()+')('+JSON.stringify(selector)+')')
      assert.ok(hit.usable, selector + ' ' + JSON.stringify(hit))
      for (const child of win.contentView.children) {
        if (!visibility.get(child)) continue
        const r = child.getBounds()
        assert.ok(hit.x < r.x || hit.x >= r.x + r.width || hit.y < r.y || hit.y >= r.y + r.height, 'native page obscures ' + selector)
      }
    }
    pass(name + ' clickable at ' + width + 'x' + height)
  } finally {
    win.setBounds(original)
    await pause(250)
  }
}
const tab = name => all('[data-runtime-tab-id]') + '.find(b=>b.innerText.includes(' + JSON.stringify(name) + '))'
const select = async name => { await wait('!!' + tab(name)); await js(tab(name) + '.click()'); await pause(90) }
const preview = async expected => spin(async () => {
  for (const child of main.contentView.children) {
    const wc = child.webContents
    if (!wc || wc.isDestroyed() || !/^(agentos-static:|http:\/\/127\.0\.0\.1:)/.test(wc.getURL()) || !visibility.get(child) || child.getBounds().width < 10) continue
    try { if ((await wc.executeJavaScript('document.body.innerText')).includes(expected)) return true } catch {}
  }
  return false
}, 'visible website ' + expected)
const choose = async dir => {
  chosen = dir
  await click(tid('runtime-new-tab'))
  if (chosen) {
    await present(tid('runtime-chooser'))
    if (dir === b) await snap('01-choose')
    await click(tid('runtime-choose-new'))
  }
  await present(tid('runtime-trust-confirm'))
}
const confirm = async () => { await click(tid('runtime-trust-confirm')); await gone(tid('runtime-onboarding')) }
const enterEditor = async () => {
  await spin(() => Boolean((win = BrowserWindow.getAllWindows().find(w => w !== main && w.webContents.getURL().includes('runtime-development')))), 'AI window')
  await present('.chat-window--ready')
}
// The composer doubles as Stop while a streamed response is settling.
const sendButton = '.chat-composer-wrap button[type=submit][title="发消息"][aria-label="发消息"]'
const endEdit = async () => {
  win = main
  await click(tid('runtime-end-development'))
  await present(tid('runtime-open-development'))
}
const activeId = () => js(q('.runtime-tab-row.is-active [data-runtime-tab-id]') + '.dataset.runtimeTabId')
const closeTab = async () => {
  const id = await activeId()
  await click('.runtime-tab-row.is-active .runtime-tab-menu-trigger')
  await click(tid('runtime-tab-menu-close'))
  await gone('[data-runtime-tab-id="' + id + '"]')
}
const currentPreview = () => main.contentView.children.find(c => c.webContents && visibility.get(c) && !c.webContents.isDestroyed())
const simulateDisconnect = (child, isMainFrame = true) => child.webContents.emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', child.webContents.getURL(), isMainFrame)
const setDraft = async text => {
  const selector = '.chat-composer-wrap textarea'
  await present(selector)
  await js('(() => { const el=' + q(selector) + '; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el,' +
    JSON.stringify(text) + '); el.dispatchEvent(new Event("input",{bubbles:true})); })()')
  await wait(q(selector) + '.value===' + JSON.stringify(text))
}
async function run() {
  await import(pathToFileURL(path.join(root, 'dist-electron', 'main.js')).href)
  await spin(() => Boolean((main = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().split('#')[0].endsWith('/dist/index.html')))), 'main window')
  win = main
  win.setContentSize(1180, 780)
  nativeTheme.themeSource = 'light'
  if (empty) {
    await present(tid('workbench-first-open'))
    await snap('16-first-run')
    await compactShot('20-small-first', [tid('workbench-first-open')])
    chosen = a
    await click(tid('workbench-first-open'))
    await click(tid('runtime-choose-new'))
    await confirm()
    await preview('三月')
    await present(tid('runtime-open-development'))
    await snap('17-only-workbench')
    await present(tid('workbench-add-project'))
    assert.equal(JSON.parse(fs.readFileSync(workspaceFile, 'utf8')).projects.length, 0)
    await click(tid('runtime-open-development'))
    await enterEditor()
    const editor = win
    await setDraft(draft)
    await present('.composer-notices button[data-mm-label="连接工具"]')
    await snap('18-model-missing')
    await click('.composer-notices button[data-mm-label="连接工具"]')
    win = main
    await wait('location.hash.startsWith("#settings/general")')
    await present('#model-tools-title')
    await snap('19-model-setup')
    const editorFocused = () => headless ? requestedFocus.at(-1) === editor : editor.isFocused()
    requestedFocus.length = 0
    await click(tid('workbench-tools-back'))
    await present(tid('runtime-end-development'))
    await spin(editorFocused, 'return to original editing window')
    await present(tid('runtime-resume-development'))
    requestedFocus.length = 0
    await js(q(tid('runtime-resume-development')) + '.click();' + q(tid('runtime-resume-development')) + '.click()')
    await spin(editorFocused, 'repeated return focuses existing editor')
    assert.equal(BrowserWindow.getAllWindows().filter(w => w.webContents.getURL().includes('runtime-development')).length, 1)
    assert.equal(await editor.webContents.executeJavaScript("document.querySelector('.chat-composer-wrap textarea').value"), draft)
    assert.equal(submissions.length, 0)
    await endEdit()
    await preview('三月')
    assert.equal(JSON.parse(fs.readFileSync(workspaceFile, 'utf8')).projects.length, 0)
    pass('no model: editor opens tool settings and returns to the same workbench without sending' +
      (headless ? ' (focus request only)' : ' (native focus)'))
    const builds = count(a)
    await closeTab()
    await click(tid('workbench-first-open'))
    await click('.local-app-existing-item')
    await preview('三月')
    assert.equal(count(a), builds)
    pass('empty profile: open and return without adding an ordinary project or setting up AI')
    assert.deepEqual(errors, [])
    write(reportPath, { checks, errors, submissions: earlier.submissions ?? 0 })
    return
  }
  if (revisit) {
    const builds = count(a)
    await wait(all('[data-runtime-tab-id]') + '.length===2')
    await select('读书清单')
    await preview('三月')
    assert.equal(count(a), builds)
    assert.equal(fs.readFileSync(installs, 'utf8'), 'install\n')
    await select('旅行相册')
    await preview('冬日')
    assert.equal(submissions.length, 0)
    await snap('15-return')
    pass('new Electron process, same tabs and page, no extra build or AI request')
    assert.deepEqual(errors, [])
    write(reportPath, { checks, errors, submissions: earlier.submissions })
    return
  }
  chosen = wrong
  await click('.workbench-add-empty')
  await present(tid('runtime-chooser'))
  assert.ok(await js(q('#runtime-dialog-help') + ".innerText.includes('dist/index.html')"))
  await click(tid('runtime-choose-new'))
  await present(tid('runtime-repick'))
  assert.ok(await js(q('#runtime-dialog-help') + ".innerText.includes('没有找到 package.json')"))
  assert.equal(await js('!!' + q(tid('runtime-trust-confirm'))), false)
  await snap('02-wrong')
  chosen = singlePage
  await click(tid('runtime-repick'))
  await wait(q('#runtime-dialog-help') + ".innerText.includes('找到了 index.html')")
  await click(tid('runtime-supported-folders') + ' summary')
  assert.ok(await js(q(tid('runtime-supported-folders')) + ".innerText.includes('dist/index.html')"))
  assert.deepEqual(fs.readdirSync(singlePage), ['index.html'])
  assert.equal(await js('!!' + q(tid('runtime-trust-confirm'))), false)
  pass('UX-15 folder examples, empty and standalone folders, no untrusted side effects')
  chosen = a
  await click(tid('runtime-repick'))
  await present(tid('runtime-trust-confirm'))
  await snap('03-trust')
  await compactShot('21-small-trust', [tid('runtime-repick'), tid('runtime-trust-confirm')])
  await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
  await gone(tid('runtime-onboarding'))
  assert.equal(await js(all('[data-runtime-tab-id]') + '.length'), 0)
  assert.equal(count(a), 0)
  assert.equal(fs.existsSync(installs), false)
  assert.equal(fs.existsSync(path.join(a, 'node_modules')), false)
  pass('reselect, cancel without running')
  await choose(a)
  await confirm()
  await preview('三月')
  assert.equal(count(a), 1)
  assert.equal(fs.readFileSync(installs, 'utf8'), 'install\n')
  pass('trusted project with missing dependencies installs a local package exactly once, after confirmation')
  await snap('04-first-page')
  pass('single build and visible first page')
  // Chat popovers and the native preview share a header. Only the preview needs size queries.
  const headerGap = () => js('getComputedStyle(document.querySelector(".local-app-runtime-actions")).gap')
  const normalGap = await headerGap()
  await compactShot('04a-compact-toolbar', [tid('runtime-open-development'), tid('runtime-preview-refresh')], async () => {
    assert.ok(parseFloat(await headerGap()) < parseFloat(normalGap), 'Preview toolbar should compact')
  })
  const first = currentPreview()
  simulateDisconnect(first, false)
  await pause(560)
  assert.equal(currentPreview(), first)
  simulateDisconnect(first)
  await spin(() => currentPreview() && currentPreview() !== first, 'native view re-created')
  await preview('三月')
  simulateDisconnect(currentPreview())
  await present(tid('runtime-recovery'))
  await snap('04b-offline')
  await click(tid('runtime-retry'))
  await preview('三月')
  assert.equal(count(a), 1)
  pass('subframe ignored, main frame retries once, manual page-only recovery')
  await choose(b)
  await confirm()
  await present('.runtime-workbench-progress')
  await snap('05-preparing')
  await select('读书清单')
  await preview('三月')
  await present('.workbench-notice.is-preparing')
  await present('.workbench-notice.is-ready')
  await preview('三月')
  await snap('06-ready')
  await select('旅行相册')
  await preview('初夏')
  await gone('.workbench-notice.is-ready')
  assert.equal(count(b), 1)
  pass('background work, no focus stealing, notice cleared on return')
  fixture(b, '失败', 1200, true)
  await click(tid('runtime-preview-refresh'))
  await present(tid('runtime-updating'))
  await preview('初夏')
  await present(tid('runtime-update-failed'))
  await preview('初夏')
  await snap('07-failure')
  await compactShot('22-small-recovery', [tid('runtime-repair'), tid('runtime-retry'), tid('runtime-view-logs')])
  pass('last good page remains visible while updating and after failure')
  await click(tid('runtime-repair'))
  await enterEditor()
  await present(tid('workbench-repair'))
  await setDraft(draft)
  const repairWindow = win
  await click('.workbench-repair-actions .btn-ghost')
  await gone(tid('workbench-repair'))
  assert.equal(submissions.length, 0)
  win = main
  await click(tid('runtime-repair'))
  await enterEditor()
  assert.equal(win, repairWindow)
  await present(tid('workbench-repair'))
  assert.equal(await js(q('.chat-composer-wrap textarea') + '.value'), draft)
  pass('cancel repair without sending, reopen in the existing window and keep the draft')
  await click('.workbench-repair summary')
  await snap('08-repair')
  await compactShot('23-small-repair', ['.workbench-repair-actions .btn-ghost', tid('repair-send')])
  assert.equal(submissions.length, 0)
  await click(tid('repair-send'))
  await spin(() => submissions.length > 0, 'reviewed repair submission')
  assert.equal(submissions.length, 1)
  assert.equal(submissions[0].sender, win.webContents.id)
  assert.ok(submissions[0].data.text)
  assert.ok(!JSON.stringify(submissions).includes('PRIVATE_TEST_STRING'))
  assert.ok(!JSON.stringify(submissions).includes(home))
  assert.ok(!JSON.stringify(submissions).includes(draft))
  await spin(() => fs.existsSync(received), 'test CLI received repair')
  assert.equal(JSON.parse(fs.readFileSync(received, 'utf8')).cwd, b)
  await gone(tid('workbench-repair'))
  await wait("document.body.innerText.includes('本地模拟已找到生成错误')")
  await present(sendButton)
  // The reviewed repair uses its own thread. Keep the unsent draft in the
  // original new-conversation slot and verify it from there, then return.
  const threadPicker = '.chat-window__thread-picker select'
  const repairId = submissions[0].data.threadId
  assert.ok(repairId)
  await wait(q(threadPicker) + '.value===' + JSON.stringify(repairId))
  await wait(q('.chat-composer-wrap textarea') + '.value===""')
  await click('.chat-window__new-thread')
  await wait(q(threadPicker) + '.value===""')
  await wait(q('.chat-composer-wrap textarea') + '.value===' + JSON.stringify(draft))
  await js('(()=>{const picker=' + q(threadPicker) + '; picker.value=' + JSON.stringify(repairId) +
    '; picker.dispatchEvent(new Event("change",{bubbles:true}))})()')
  await wait(q(threadPicker) + '.value===' + JSON.stringify(repairId))
  await wait(q('.chat-composer-wrap textarea') + '.value===""')
  assert.equal(submissions.length, 1)
  pass('repair thread starts empty and the original unsent draft stays with the new conversation')
  assert.match(fs.readFileSync(path.join(b, 'build.cjs'), 'utf8'), /PRIVATE_TEST_STRING/)
  pass('AI repair confirmation, scoped sender, no raw logs')
  await setDraft('同意，只修复这个网站')
  await click(sendButton)
  await wait("document.body.innerText.includes('本地模拟已修复生成错误')")
  await present(sendButton)
  assert.equal(submissions.length, 2)
  assert.equal(submissions[0].data.threadId, submissions[1].data.threadId)
  await snap('08a-fixed')
  await endEdit()
  await preview('秋天')
  pass('approved repair from a second chat turn updates the broken fixture and shows the resulting page')
  await click(tid('runtime-open-development'))
  await enterEditor()
  await gone(tid('workbench-repair'))
  await setDraft('请把标题改为冬日的苏州')
  await click(sendButton)
  await wait("document.body.innerText.includes('本地模拟已更改标题')")
  await present(sendButton)
  assert.equal(submissions.length, 3)
  await snap('08b-edit')
  await endEdit()
  await preview('冬日')
  await snap('08c-updated')
  pass('edit, end, see updated page')
  await click(tid('runtime-open-development'))
  await enterEditor()
  fixture(b, '修改后不能生成页面', 300, true)
  win = main
  await click(tid('runtime-end-development'))
  await present(tid('runtime-update-failed'))
  await preview('冬日')
  fixture(b, '冬日的苏州 · 重试已恢复')
  await click(tid('runtime-retry'))
  await preview('重试已恢复')
  await gone(tid('runtime-update-failed'))
  await gone(tid('runtime-status'))
  await present(tid('runtime-open-development'))
  pass('failed edit keeps the page, successful retry clears both the failure and the editing session')
  await closeTab()
  await wait(all('[data-runtime-tab-id]') + '.length===1')
  await click(tid('runtime-new-tab'))
  await click('.local-app-existing-item')
  await preview('冬日')
  await snap('09-reopened')
  assert.equal(await js(all('[data-runtime-tab-id]') + '.length'), 2)
  pass('close and reopen existing workbench')
  const originalId = JSON.parse(fs.readFileSync(workspaceFile, 'utf8')).runtimeDefinitions.find(d => d.canonicalRoot === b).id
  fs.renameSync(b, moved)
  await closeTab()
  await click(tid('runtime-new-tab'))
  await click('.local-app-existing-item')
  await present(tid('runtime-repick'))
  chosen = moved
  await click(tid('runtime-repick'))
  await present(tid('runtime-trust-confirm'))
  await snap('10-reselect')
  await confirm()
  await preview('冬日')
  assert.ok(originalId)
  const roots = JSON.parse(fs.readFileSync(workspaceFile, 'utf8')).runtimeDefinitions.filter(d => d.owner.kind === 'workspace')
  assert.equal(roots.length, 2)
  assert.equal(roots.find(d => d.canonicalRoot === moved)?.id, originalId)
  pass('moved folder: locate, trust and reopen, no duplicate definition')
  await choose(broken)
  await confirm()
  await select('读书清单')
  await present('.workbench-notice.is-attention')
  await preview('三月')
  await select('菜谱')
  await present(tid('runtime-recovery'))
  assert.equal(count(broken), 1)
  nativeTheme.themeSource = 'dark'
  await snap('11-error')
  await click(tid('runtime-view-logs'))
  await present(tid('runtime-log'))
  await snap('12-details')
  await click(tid('runtime-view-logs'))
  fixture(broken, '恢复成功')
  await click(tid('runtime-retry'))
  await preview('恢复成功')
  await gone('.workbench-notice.is-attention')
  await closeTab()
  nativeTheme.themeSource = 'light'
  pass('background error and visible manual retry recover')
  await choose(server)
  await confirm()
  await preview('LOCAL-CALENDAR')
  await click('.runtime-tab-row.is-active .runtime-tab-menu-trigger')
  await click(tid('runtime-tab-menu-details'))
  await present('.runtime-details-dialog')
  await snap('13-technical')
  await click(tid('runtime-stop'))
  await present(tid('runtime-start'))
  await snap('14-stopped')
  await js(tab('日历') + '.click();' + tab('日历') + '.click()')
  await preview('LOCAL-CALENDAR')
  await closeTab()
  await select('旅行相册')
  await preview('冬日')
  pass('stopped start-only site reopens on tab click')
  const after = JSON.parse(fs.readFileSync(workspaceFile, 'utf8'))
  assert.equal(after.threads.find(t => t.id === 'home').chatState.items[0].content, '保留这条普通对话')
  assert.deepEqual(errors, [])
  write(reportPath, { checks, errors, submissions: submissions.length })
}
run().then(() => app.exit(0), async error => {
  try {
    console.error(error, errors)
    console.log('Windows', BrowserWindow.getAllWindows().map(w => w.webContents.getURL()))
    if (main) console.log('Children', main.contentView.children.map(c => [c.webContents?.getURL(),visibility.get(c)]))
    if (win && !win.isDestroyed()) {
      console.log((await js('document.body.innerText')).slice(-900))
      await snap('failed')
    }
  } catch (captureError) {
    console.error('Could not capture the failure page', captureError)
  } finally { app.exit(1) }
})
