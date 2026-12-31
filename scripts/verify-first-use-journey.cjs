// node scripts/verify-first-use-journey.cjs after Vite and the debug memory binaries are built.
// FIRST_USE_BUILD may point to a staged build. No seeded projects, chats, notes or real accounts.
// --personal covers blank profiles through recovery. --connection runs only the test/clear/reopen sequence.
// External CLI processes, OS dialogs and desktop presentation are controlled locally.
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const { register, syncBuiltinESMExports } = require('node:module')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { setTimeout: pause } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')
const { promisify } = require('node:util')

const project = '周末读书会'
const model = 'gpt-5.4'
const question = '读书会开始前先检查什么？'
const answer = '先接好投影线，再确认座位数量。'
const note = { title: '读书会通知格式', body: '私人备忘，周五发通知时记得附路线图。' }
const original = '请保留这一段，先列清单。'
const aside = '顺便确认一下，还需要带什么？'
const sideAnswer = '请带上备用转接头。'
const combined = original + '\n' + sideAnswer
const probeOnly = process.argv.includes('--connection') || process.env.FIRST_USE_PROBE_ONLY === '1'
const personalMode = probeOnly || process.argv.includes('--personal') || process.env.FIRST_USE_PERSONAL === '1'
const phases = personalMode
  ? [...(probeOnly ? [] : ['empty', 'disabled', 'login', 'bad-path', 'choice', 'personal', 'resume', 'organize', 'storage', 'personal-again']),
    'probe', 'cleared', 'clean-restart']
  : ['first', 'return', 'reopen', 'storage-project']
const storageFailure = phase => phase === 'storage' || phase === 'storage-project'
const native = join('native', 'memory', 'target', 'debug')
const memoryCli = require('../native/memory/userbank.lock.json').version === '0.5.0' ? 'userbank-memory' : 'agentos-memory'
const binaries = [memoryCli, 'agentos-memory-desktop'].map(name => join(native, name + (process.platform === 'win32' ? '.exe' : '')))
const json = JSON.stringify
const write = (path, data) => fs.writeFileSync(path, json(data, null, 2))
const read = path => JSON.parse(fs.readFileSync(path, 'utf8'))
const digest = path => createHash('sha256').update(fs.readFileSync(path)).digest('hex')

function run() {
  const { codexFixture } = require('./verify-first-use-drafts.cjs')
  const build = resolve(process.env.FIRST_USE_BUILD || join(__dirname, '..'))
  const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'agentos-first-use-journey-')))
  const home = join(dir, 'home'), profile = join(dir, 'profile'), temp = join(dir, 'tmp'), out = join(dir, 'evidence')
  for (const folder of [join(home, project), profile, temp, out, join(dir, native)]) fs.mkdirSync(folder, { recursive: true })
  console.log('First use · evidence', out)
  // A copy keeps .env discovery and all user data inside the synthetic app.
  for (const part of ['dist', 'dist-electron', ...binaries]) fs.cpSync(join(build, part), join(dir, part), { recursive: true })
  fs.symlinkSync(fs.realpathSync(join(__dirname, '../node_modules')), join(dir, 'node_modules'), 'junction')
  write(join(dir, 'package.json'), { type: 'module' })
  const key = randomUUID()
  fs.writeFileSync(join(dir, '.run'), key, { mode: 0o600 })
  const markers = { test: 'Reply only with OK.', question, answer, aside, original, privateTitle: note.title, privateNote: note.body, sideAnswer }
  const cli = join(dir, 'codex')
  fs.symlinkSync('codex.cjs', cli)
  fs.writeFileSync(cli + '.cjs', '#!' + process.execPath + '\n(' + codexFixture.toString() + ')(...' +
    json([markers, answer, project, '', sideAnswer]) + ')\n', { mode: 0o700 })
  // No enabled flag on the sole installed tool. This exercises a clean user's
  // auto-detection, without allowing the fixture to find real user tools.
  const other = join(dir, 'claude.cjs')
  fs.writeFileSync(other, '#!' + process.execPath + '\n' +
    'if (process.argv.includes("--version")) console.log("2.1.145 (Claude Code)")\n' +
    'else if (process.argv.includes("--help")) console.log("--forward-subagent-text")\n' +
    'else if (process.argv.includes("status")) console.log(JSON.stringify({loggedIn:true,authMethod:"subscription"}))\n' +
    'else require("node:fs").appendFileSync(require("node:path").join(__dirname,"unexpected"),JSON.stringify(process.argv.slice(2)))', { mode: 0o700 })
  const backends = { codex: { models: [model], defaultModel: model, executablePath: cli } }
  for (const id of ['claude-code', 'antigravity', 'deepseek-harness']) {
    backends[id] = { enabled: false, models: [], executablePath: join(dir, 'missing-' + id) }
  }
  write(join(profile, 'agent-backend-settings.json'), { version: 1, backends })
  const report = { build, started: new Date().toISOString(), script: digest(__filename),
    sha256: Object.fromEntries(['dist/index.html', 'dist-electron/main.js', 'dist-electron/preload.mjs', ...binaries]
      .map(file => [file, digest(join(dir, file))])), phases: [] }
  for (const phase of phases) {
    write(join(dir, 'login-state.json'), { signedOut: phase === 'login' })
    if (personalMode) write(join(profile, 'agent-backend-settings.json'), { version: 1, backends: phase === 'empty' ? {} : {
      ...backends, codex: { ...(phase === 'disabled' && { enabled: false }),
        ...(phase === 'bad-path' && { executablePath: join(dir, 'deleted-codex') }) },
      ...(phase === 'choice' && { 'claude-code': { executablePath: other } }),
    } })
    if (storageFailure(phase)) {
      const folder = join(home, '.agentos', 'personal', 'workspace')
      assert.ok(fs.lstatSync(folder).isDirectory())
      fs.renameSync(folder, folder + '-saved')
      fs.writeFileSync(folder, 'unavailable', { flag: 'wx' })
    }
    const result = cp.spawnSync(require('electron'), [__filename, phase, '--user-data-dir=' + profile], {
      cwd: dir, timeout: 180000, killSignal: 'SIGKILL', stdio: 'inherit',
      env: { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, XDG_DATA_HOME: home, XDG_CACHE_HOME: home,
        TMPDIR: temp, TEMP: temp, TMP: temp, PATH: (phase === 'empty' ? '' : dir + ':') + '/usr/bin:/bin', LANG: 'zh_CN.UTF-8', npm_config_offline: 'true',
        FIRST_USE_KEY: key, FIRST_USE_PROBE_ONLY: probeOnly ? '1' : '0', FIRST_USE_PERSONAL: personalMode ? '1' : '0', ...(process.env.DISPLAY && { DISPLAY: process.env.DISPLAY }) },
    })
    const file = join(out, phase + '.json')
    const evidence = fs.existsSync(file) ? read(file) : { phase, status: 'missing' }
    report.phases.push(evidence)
    write(join(out, 'report.json'), report)
    if (result.error) throw result.error
    assert.equal(result.status, 0, phase + ' ' + (result.signal || evidence.reason || 'exited abnormally'))
    assert.equal(evidence.pid, result.pid)
    assert.equal(evidence.status, 'passed')
  }
  assert.equal(new Set(report.phases.map(p => p.pid)).size, phases.length)
  console.log('PASS', phases.length, 'cold starts ·', join(out, 'report.json'))
}

async function desktop() {
  const { app, BrowserWindow, dialog, globalShortcut, ipcMain, nativeTheme, protocol, session, shell } = require('electron')
  const dir = process.cwd(), home = join(dir, 'home'), profile = join(dir, 'profile'), out = join(dir, 'evidence')
  const phase = process.argv[2]
  assert.ok(phases.includes(phase) && process.env.FIRST_USE_KEY &&
    process.env.FIRST_USE_KEY === fs.readFileSync(join(dir, '.run'), 'utf8'))
  assert.equal(require('node:os').homedir(), home)
  for (const [name, value] of Object.entries({ home, appData: home, userData: profile, sessionData: profile })) app.setPath(name, value)
  app.setAppPath(dir)
  app.setActivationPolicy?.('prohibited')
  app.dock?.hide()
  app.commandLine.appendSwitch('disable-background-networking')
  app.commandLine.appendSwitch('lang', 'zh-CN')
  app.setAsDefaultProtocolClient = globalShortcut.register = () => false
  app.setLoginItemSettings = () => {}
  const schemes = [
    { scheme: 'agentos-static', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false, stream: true } },
    { scheme: 'agentos', privileges: { standard: true, secure: true } },
    { scheme: 'agentos-app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  ]
  protocol.registerSchemesAsPrivileged(schemes)
  protocol.registerSchemesAsPrivileged = value => assert.deepEqual(value, schemes)
  register(pathToFileURL(join(__dirname, 'project-app/linked/loader.mjs')))
  app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_, done) => done({ cancel: true })))
  globalThis.fetch = async () => { throw Error('Offline first-use journey') }
  const checks = [], shots = [], errors = [], requests = []
  const confirmations = []
  if (personalMode) dialog.showMessageBox = async (_win, opts) => {
    if (phase !== 'probe' || !opts.detail?.includes('Reply only with OK.')) {
      errors.push('unexpected dialog')
      return { response: 0 }
    }
    assert.ok(opts.detail.includes('Codex') && opts.detail.includes(model) && opts.detail.includes('额度'))
    assert.ok(!opts.detail.includes(question) && !opts.detail.includes(original))
    assert.equal(opts.cancelId, 0)
    assert.equal(opts.defaultId, 0)
    confirmations.push(opts.buttons)
    return { response: confirmations.length === 1 ? 0 : 1 }
  }
  let picked = false, memoryRuns = 0, win
  shell.openExternal = shell.openPath = async () => { errors.push('unexpected OS navigation'); return '' }
  dialog.showOpenDialog = async (_win, opts) => {
    assert.ok(['first','organize'].includes(phase) && !picked && opts.properties.includes('openDirectory'))
    picked = true
    return { canceled: false, filePaths: [join(home, project)] }
  }
  // Only the local fake and the two compiled Rust executables can run.
  // A real desktop can have vendor binaries in /Applications, Homebrew or
  // another global PATH. Model the empty machine independently of this host.
  const originalStat = fs.statSync
  fs.statSync = (file, ...args) => {
    if (typeof file === 'string' && /\/(?:claude|codex|agy|dsh|node|npm|git)$/.test(file)
        && (phase === 'empty' || !file.startsWith(dir + '/'))) {
      if (args[0]?.throwIfNoEntry === false) return
      throw Object.assign(new Error('fixture: missing tool'), { code: 'ENOENT' })
    }
    return originalStat(file, ...args)
  }
  const allowed = new Set(['codex', 'codex.cjs', 'claude.cjs', ...binaries].map(file => join(dir, file)))
  const restrict = fn => (file, ...args) => {
    if (file === join(dir, binaries[1])) memoryRuns++
    return fn(allowed.has(file) ? file : join(dir, 'disabled-command'), ...args)
  }
  for (const method of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
    const original = cp[method]
    cp[method] = restrict(original)
    if (original[promisify.custom]) cp[method][promisify.custom] = restrict(original[promisify.custom])
  }
  syncBuiltinESMExports()
  let activityReads = 0
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, handler) => handle(channel, (event, ...args) => {
    if (channel === 'project-chat:submit-run' || channel === 'project-chat:edit-and-submit-run') requests.push('chat')
    if (channel === 'desktop:collaborate' && args[0]?.kind === 'btw') requests.push('aside')
    if (channel.startsWith('desktop:activity:')) {
      activityReads++
      return Promise.resolve().then(() => handler(event, ...args)).finally(() => activityReads--)
    }
    return handler(event, ...args)
  })
  app.on('browser-window-created', (_, window) => {
    if (window.isVisible()) { window.hide(); errors.push('visible window') }
    window.webContents.on('render-process-gone', (_, info) => errors.push(info.reason))
    window.webContents.on('console-message', (_event, level, message) => { if (level >= 3) errors.push(message.slice(0, 160)) })
  })
  const calls = () => fs.existsSync(join(dir, 'calls.jsonl'))
    ? fs.readFileSync(join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
  const save = (status, reason) => write(join(out, phase + '.json'), {
    phase, pid: process.pid, status, checks, shots, memoryRuns, requests, confirmations, calls: calls(), errors, reason,
  })
  const pass = line => { checks.push(line); save('running'); console.log('✓', phase, line) }
  const js = code => win.webContents.executeJavaScript(code, true)
  const q = selector => 'document.querySelector(' + json(selector) + ')'
  const by = id => '[data-testid="' + id + '"]'
  const visible = sel => '!!' + q(sel) + '?.getClientRects().length'
  const wait = async (test, label, ms = 30000) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      assert.deepEqual(errors, [])
      if (await (typeof test === 'string' ? js(test) : test())) return
      await pause(60)
    }
    throw Error('Timed out waiting for ' + (label || test))
  }
  const ready = sel => wait(visible(sel) + ' && !' + q(sel) + '.disabled && !' + q(sel) + '.readOnly', sel)
  const see = (sel, value) => wait(visible(sel) + ' && ' + q(sel) + '.innerText.includes(' + json(value) + ')', sel + ' ' + value)
  const click = async sel => {
    await ready(sel)
    await js(q(sel) + '.scrollIntoView({block:"nearest"})')
    // A settings refresh may re-render or disable an action after scrolling.
    // Check the current target and click it once, in the same renderer task.
    await wait('(()=>{const e=' + q(sel) + ';if(!e || e.matches(":disabled") || e.readOnly)return false;' +
      'const r=e.getBoundingClientRect();if(!e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)))return false;' +
      'e.click();return true})()', 'unobstructed and enabled ' + sel)
  }
  const fill = async (sel, value) => {
    await ready(sel)
    await js('(()=>{const el=' + q(sel) + ';el.focus();Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,' +
      json(value) + ');el.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await wait(q(sel) + '.value===' + json(value))
  }
  const shot = async name => {
    await pause(180)
    const file = phase + '-' + name + '.png'
    const image = await win.webContents.capturePage()
    assert.ok(!image.isEmpty(), 'empty capture')
    fs.writeFileSync(join(out, file), image.resize({ width: 1100 }).toPNG())
    shots.push(file)
  }
  const workspace = () => js('window.desktop.getChatWorkspace()')
  const draft = async text => {
    await ready('#chat-input')
    await wait(q('#chat-input') + '.value===' + json(text), 'main draft')
  }
  const checkThread = async () => {
    const state = await workspace()
    assert.equal(state.projects.length, 2)
    assert.equal(state.projects[1].id, 'personal-home:default')
    assert.equal(state.projects[0].path, join(home, project))
    assert.equal(state.threads.length, 1)
    const thread = state.threads[0]
    assert.equal(thread.projectId, state.projects[0].id)
    assert.equal(thread.chatState.modelPick.backendId, 'codex')
    assert.deepEqual(thread.chatState.items.filter(item => item.type === 'message')
      .map(item => [item.role, item.status, item.content]), [['user', 'done', question], ['assistant', 'done', answer]])
    return thread.id
  }
  const memory = async create => {
    await click(by('memory-nav'))
    await ready('.mem-index button[aria-label="新建"]')
    const personal = '.mem-nav[title="个人"]'
    if (await js(visible('.mem-layout > nav ' + personal))) await click('.mem-layout > nav ' + personal)
    else {
      await click('.mem-fold summary')
      await click('.mem-fold ' + personal)
    }
    if (create) {
      await click('.mem-index button[aria-label="新建"]')
      await ready('.mem-form textarea')
      assert.equal(await js(q('.mem-form select[aria-label="保存范围"]') + '.value'), '')
      assert.equal(await js(q('.mem-form select[aria-label="分类"]') + '.value'), 'note')
      assert.equal(await js(q('.mem-form input[data-mm-label="共享版本"]') + '.checked'), false)
      await fill('.mem-form input[aria-label="标题"]', note.title)
      await fill('.mem-form textarea', note.body)
      await click('.mem-form button[type=submit]')
      await see(by('memory-saved'), '个人')
      await see(by('memory-saved'), '笔记')
    } else {
      await fill('.mem-search input', '这里没有这条笔记')
      await see('.mem-list', '没有匹配结果')
      await fill('.mem-search input', note.title)
      await see('.mem-row', note.title)
      await click('.mem-row')
    }
    await see('.mem-reader', note.title)
    await see('.mem-reader', note.body)
    const snapshot = await js('window.agentMemory.invoke("memory_snapshot")')
    const matching = snapshot.cards.filter(card => card.title === note.title)
    assert.equal(matching.length, 1)
    const card = matching[0]
    assert.ok(!card.scopeId && card.status === 'private' && card.kind === 'note' && card.body === note.body)
    assert.ok(memoryRuns > 0)
    await shot(create ? 'private-note' : 'restored-note')
    return card.id
  }
  const addProject = async () => {
    await click(by('project-add'))
    await click(by('project-folder-add'))
    await see(by('project-folder'), project)
    await shot('project')
    await click(by('project-save'))
    await see('.app-project-group.is-active .app-project-name', project)
  }
  const personal = async () => {
    const id = 'personal-home:default'
    await ready('#btn-sidebar-new-thread')
    await ready(by('personal-chat'))
    assert.equal(await js('!!document.querySelector(".app-shell-empty,.app-project-group,#btn-toggle-file-panel")'), false)
    const before = await workspace()
    assert.deepEqual(before.projects.map(p => p.id), [id])
    if (phase === 'empty') {
      await ready(by('personal-start'))
      await fill('#chat-input', question)
      await wait(q('#btn-send') + '.disabled')
      await see('.composer-notices', '连接')
      assert.equal(await js('!!document.querySelector(".composer-tool-label")'), false)
      await shot('no-tools')
      await click(by('chat-connect'))
      await ready(by('connection-choices'))
      await shot('accounts')
      win.setContentSize(820, 560)
      await wait('innerWidth < 900 && innerHeight < 620', 'small desktop viewport')
      await wait('(()=>{const panel=document.querySelector(".composer-accounts");const send=document.querySelector("#btn-send");return panel && panel.scrollWidth<=panel.clientWidth+1 && send.getBoundingClientRect().bottom<=innerHeight && panel.getBoundingClientRect().top>=0})()', 'account options and send controls fit')
      await shot('compact')
      win.setContentSize(1100, 720)
      await wait('innerWidth > 1000', 'regular viewport')
      for (const account of ['codex','claude-code','antigravity','deepseek-harness','add']) await ready(by('connect-' + account))
      await click(by('connect-add'))
      await ready('dialog.settings-provider-preset-dialog[open] .settings-provider-preset-card')
      await shot('provider')
      await click('dialog.settings-provider-preset-dialog[open] .settings-restart-dialog__actions button')
      await click('#btn-settings-back-app')
      await draft(question)
      await click(by('chat-connect'))
      await click(by('connect-codex'))
      await ready(by('install-codex'))
      await shot('install')
      await click(by('install-codex'))
      await ready(by('tool-confirm'))
      await shot('confirm')
      await click('dialog[open] .settings-restart-dialog__actions button:first-child')
      await wait('!document.querySelector("dialog[open]")', 'install confirmation dismissed')
      await click(by('install-deepseek-harness'))
      await see('dialog[open] .model-hint', 'Node.js')
      await see('dialog[open] .model-hint', 'npm')
      await shot('private-runtime')
      await click('dialog[open] .settings-restart-dialog__actions button:first-child')
      await wait('!document.querySelector("dialog[open]")', 'private runtime confirmation dismissed')
      await click('#btn-settings-back-app')
      await draft(question)
      pass('AC-PERSONAL-008 选择 API Key 进入我的模型，确认 Codex 与 DeepSeek 专用依赖说明，取消安装后恢复草稿')
      assert.equal(before.threads.length, 0)
      await click(by('memory-nav'))
      await ready('.mem-layout')
      await click(by('library-nav'))
      await wait('location.hash.includes("library")')
      await click(by('personal-chat'))
      await draft(question)
      pass('AC-PERSONAL-001 无工具和项目，浏览记忆和资料库后，个人草稿保留')
      return
    }
    if (phase === 'disabled' || phase === 'login') {
      await draft(question)
      await see(by('chat-connect'), phase === 'disabled' ? '启用' : '登录')
      assert.equal(await js(q('#btn-send') + '.disabled'), true)
      await shot('next-action')
      await click(by('chat-connect'))
      const tool = by('tool-codex')
      await ready(tool)
      if (phase === 'disabled') {
        assert.equal(await js(q(tool + ' input[role=switch]') + '.checked'), false)
        await click(tool + ' .settings-switch-track')
      } else {
        await see(tool + ' [data-tool-next]', '登录')
        await click(tool + ' [data-tool-next]')
        await wait(() => !!read(join(dir, 'login-state.json')).interactive, 'interactive sign in')
      }
      await see(by('health-codex'), 'ChatGPT')
      await click('#btn-settings-back-app')
      await draft(question)
      await ready('#btn-send')
      pass('AC-PERSONAL-006/009 ' + (phase === 'disabled' ? '启用' : '登录') + '后仍在原稿，等待发送')
      return
    }
    if (phase === 'bad-path') {
      await draft(question)
      await see(by('chat-connect'), '修复路径')
      await click(by('chat-connect'))
      await click(by('reset-path-codex'))
      await wait(() => read(join(profile, 'agent-backend-settings.json')).backends.codex.executablePath === '',
        'invalid Codex path cleared on disk')
      await see(by('health-codex'), 'ChatGPT')
      await click('#btn-settings-back-app')
      await draft(question)
      await ready('#btn-send')
      pass('AC-PERSONAL-009 清除失效路径后再次自动检测，保留草稿且不发送')
      return
    }
    if (phase === 'choice') {
      await draft(question)
      await ready(by('switch-model-claude-code'))
      await ready(by('switch-model-codex'))
      assert.equal(await js(q('#btn-send') + '.disabled'), true)
      await shot('choose')
      await click(by('switch-model-codex'))
      await ready('#btn-send')
      await draft(question)
      assert.equal((await workspace()).threads.length, 0)
      pass('AC-PERSONAL-007 两个本地工具可用时，选择只更新草稿，不发送或新建对话')
      return
    }
    if (phase === 'probe') {
      await click(by('personal-chat'))
      await fill('#chat-input', original)
      const test = async () => {
        await click('#composer-model-trigger[data-backend=codex]')
        await click(by('chat-test-connection'))
      }
      await test()
      await wait(() => confirmations.length === 1, 'cancelled')
      await wait('!document.querySelector("[data-testid=chat-test-result]")', 'cancellation acknowledged')
      assert.equal(calls().length, probeOnly ? 0 : 3)
      await test()
      await see(by('chat-test-result'), '已收到模型回复')
      await draft(original)
      assert.equal(confirmations.length, 2)
      assert.deepEqual((await workspace()).threads, before.threads)
      const log = calls().at(-1)
      assert.deepEqual(log.labels, ['test'])
      assert.ok(log.project.startsWith('agentos-side-'))
      assert.equal(log.model, model)
      await shot('test-replied')
      pass('AC-PERSONAL-010 取消不扣用量，确认后只发送一次固定短消息，无草稿或项目内容')
      return
    }
    if (phase === 'cleared') {
      await draft(original)
      await click('#btn-footer-settings')
      await click('[data-settings-category=developer]')
      await click('#panel-settings-developer .settings-group [role=listitem]:first-child .btn-danger')
      await see('#developer-clear-dialog-title', '工作区')
      await click('#panel-settings-developer dialog[open] .btn-danger')
      await wait(async () => (await workspace())?.projects.length === 1 && (await workspace()).threads.length === 0, 'clean personal home')
      await draft('')
      await wait('!document.querySelector(".sidebar-personal .app-thread-select")', 'history gone')
      await shot('cleared')
      pass('AC-PERSONAL-005 清空记录后个人对话仍可用，旧记录和草稿未复活')
      return
    }
    if (phase === 'clean-restart') {
      await draft('')
      assert.equal(before.threads.length, 0)
      await ready('#composer-model-trigger[data-backend=codex]')
      await shot('empty-history')
      pass('AC-PERSONAL-005 清空后冷启动，个人入口和原工具仍可用，旧对话与草稿为空')
      return
    }
    if (phase === 'personal') {
      await draft(question)
      await ready('#composer-model-trigger[data-backend=codex]')
      await ready('#btn-send')
      await shot('composer')
      assert.deepEqual(calls(), [])
      await click('#btn-send')
      await see('#chat-transcript', answer)
      await see('.sidebar-personal .app-thread-select', question)
      const state = await workspace()
      assert.equal(state.threads.length, 1)
      const thread = state.threads[0]
      assert.equal(thread.projectId, id)
      assert.equal(thread.chatState.modelPick.backendId, 'codex')
      assert.ok(!thread.bot && !thread.chatState.sessionId)
      await fill('#chat-input', original)
      await ready('#btn-send[aria-label="发消息"]')
      await shot('first-reply')
      write(join(dir, 'saved.json'), { threadId: thread.id })
      pass('AC-PERSONAL-002 无项目，唯一工具预选，普通个人消息发出且收到回复')
      return
    }
    const { threadId } = read(join(dir, 'saved.json'))
    const first = before.threads.find(t => t.id === threadId)
    assert.ok(first && !first.archivedAt)
    if (phase === 'resume') {
      await see('#chat-transcript', answer)
      await draft(original)
      await fill('#chat-input', aside)
      await click('#btn-send')
      await see('#chat-transcript', sideAnswer)
      const state = await workspace()
      assert.equal(state.threads.length, 1)
      assert.equal(state.threads[0].id, threadId)
      assert.deepEqual(state.threads[0].chatState.items.filter(i => i.type === 'message').map(i => i.content),
        [question, answer, aside, sideAnswer])
      await shot('continued')
      pass('AC-PERSONAL-002 新进程恢复同一对话、草稿及会话，继续追问')
      return
    }
    if (phase === 'organize') {
      await see('#chat-transcript', sideAnswer)
      await click('#btn-sidebar-new-thread')
      await draft('')
      await fill('#chat-input', original)
      await click('#btn-send')
      await see('#chat-transcript', answer)
      await wait('document.querySelectorAll(".sidebar-personal .app-thread-select").length===2')
      await js('document.querySelector(".sidebar-personal .app-thread-pin").click()')
      await wait(async () => (await workspace()).threads.some(t => !!t.pinnedAt), 'personal pin')
      await shot('pinned')
      await js('document.querySelector(".sidebar-personal .app-thread-archive").click()')
      await js('document.querySelector(".sidebar-personal .app-thread-archive").click()')
      await wait(async () => (await workspace()).threads.filter(t => !!t.archivedAt).length === 1, 'personal archive')
      await click(by('personal-chat'))
      await fill('#chat-input', '个人草稿保留')
      await addProject()
      await draft('')
      await fill('#chat-input', '仅项目草稿')
      await click(by('personal-chat'))
      await draft('个人草稿保留')
      await click('.app-project-select')
      await draft('仅项目草稿')
      await js('document.querySelector(".app-project-row").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,clientX:120,clientY:240}))')
      await wait('[...document.querySelectorAll("button")].some(el=>el.textContent.includes("移除项目"))', 'remove project')
      await js('[...document.querySelectorAll("button")].find(el=>el.textContent.includes("移除项目")).click()')
      await wait('!document.querySelector(".app-project-group")')
      await draft('个人草稿保留')
      await shot('removed')
      pass('AC-PERSONAL-003 置顶、归档、新建和移除最后项目后回到个人草稿')
      return
    }
    await draft('个人草稿保留')
    await click('.sidebar-personal .app-thread-select')
    await see('#chat-transcript', sideAnswer)
    await shot('restored')
    pass('AC-PERSONAL-003/005 清空项目后再开，保留原个人对话')
  }
  const interact = async () => {
    if (storageFailure(phase)) {
      const withProject = phase === 'storage-project'
      const surface = withProject ? '.sidebar-personal-recovery' : by('project-list-empty')
      const retry = surface + ' ' + by('retry-personal')
      await ready(retry)
      await see(surface, '暂时无法打开个人对话')
      await ready(by('library-nav'))
      await ready(by('memory-nav'))
      await ready('#btn-footer-settings')
      if (withProject) {
        await see('.app-project-name', project)
        await click('.app-project-group .app-thread-select')
        await draft(combined)
        await fill('#chat-input', combined + '（正在编辑）')
      } else {
        await see(surface, '无需添加项目')
        assert.doesNotMatch(await js(q(surface) + '.innerText'), /暂无项目|新增项目/)
        await ready(retry + '.btn-primary')
      }
      await shot('unavailable')
      const folder = join(home, '.agentos', 'personal', 'workspace')
      const ids = async () => (await workspace()).threads.map(thread => thread.id).sort()
      const before = await ids()
      assert.equal(before.length, withProject ? 1 : 2)
      await click(retry)
      await see(surface, '仍无法打开个人对话')
      if (withProject) await draft(combined + '（正在编辑）')
      assert.equal(fs.readFileSync(folder, 'utf8'), 'unavailable')
      fs.renameSync(folder, folder + '-blocked')
      fs.renameSync(folder + '-saved', folder)
      await click(retry)
      await ready(by('personal-chat'))
      await wait('!document.querySelector(' + json(by('retry-personal')) + ')')
      assert.deepEqual(await ids(), before)
      if (withProject) {
        await see('#chat-transcript', answer)
        await draft(combined + '（正在编辑）')
      } else {
        await draft('个人草稿保留')
        await see('.sidebar-personal .app-thread-select', question)
      }
      await shot('recovered')
      pass('AC-PERSONAL-005 个人存储故障可原处重试，保留历史、草稿和项目入口')
      return
    }
    if (personalMode) return personal()
    if (phase === 'first') {
      await ready(by('personal-start'))
      await ready('#composer-model-trigger[data-backend=codex]')
      await shot('start')
      await addProject()
      await see('.app-project-group.is-active .app-project-name', project)
      assert.deepEqual((await workspace()).threads, [])
      for (const [id, text] of Object.entries({ chats: '聊天', projects: '项目' })) {
        await see('#sidebar-' + id, text)
      }
      await ready('#btn-sidebar-search')
      await fill('#chat-input', question)
      await see('.bot-picker-current', '通用助手')
      await ready('#composer-model-trigger[data-backend=codex]')
      await see('.composer-tool-label', 'Codex')
      await see('#composer-model', model)
      await see('#btn-send', '发消息')
      await see('.composer-mode-button[data-permission=auto]', '智能')
      await shot('message')
      assert.deepEqual(calls(), [])
      await click('#btn-send')
      await see('#chat-transcript', answer)
      await wait(async () => (await workspace()).threads[0]?.chatState.items.some(item =>
        item.role === 'assistant' && item.status === 'done' && item.content === answer), 'finished local answer')
      const threadId = await checkThread()
      await wait(visible('#btn-send[aria-label="发消息"]'), 'reply controls returned')
      await shot('reply')
      pass('UX-19 从空白页选择唯一项目，在 1100 × 720 下发出一条消息，收到一条离线回复')
      const noteId = await memory(true)
      write(join(dir, 'saved.json'), { threadId, noteId })
      pass('UX-19 通过记忆页创建个人笔记，Rust 记忆服务确认仅本机私有')
      return
    }
    const { threadId, noteId } = read(join(dir, 'saved.json'))
    if (phase === 'return') {
      assert.equal(await memory(false), noteId)
      pass('UX-19 冷启动后在个人范围搜索并读回同一条私有笔记')
    }
    await see('.app-thread-select', question)
    await click('.app-thread-select')
    await see('#chat-transcript', question)
    await see('#chat-transcript', answer)
    assert.equal(await checkThread(), threadId)
    if (phase === 'reopen') {
      await draft(combined)
      await shot('restored-draft')
      pass('UX-20 再次冷启动后原稿和旁聊补充仍在，正式对话历史不变')
      return
    }
    await draft('')
    pass('UX-19 从左栏打开原对话，核对原项目、线程标识、问题和回复')
    await fill('#chat-input', original)
    await see(by('open-btw'), '顺便问问')
    assert.match(await js(q(by('open-btw')) + '.title'), /不打断主任务.*\/btw/)
    await click(by('open-btw'))
    await see(by('btw-panel'), '不打断主任务')
    await fill(by('btw-input'), aside)
    await draft(original)
    assert.equal(calls().length, 1)
    await shot('side-question')
    await click(by('btw-send'))
    await see(by('btw-answer'), sideAnswer)
    await see(by('btw-add'), '带回草稿')
    await draft(original)
    assert.match(await js(q(by('btw-add')) + '.title'), /保留原稿.*不自动发送/)
    await click(by('btw-add'))
    await draft(combined)
    await see(by('btw-panel'), '尚未发送')
    const recorded = await js('window.desktop.collaborate(' + json({ kind: 'get', threadId }) + ')')
    assert.equal(recorded.ok, true)
    assert.deepEqual(recorded.value.aside.turns.map(turn => [turn.question, turn.answer, turn.state]),
      [[aside, sideAnswer, 'done']])
    assert.equal(await checkThread(), threadId)
    await see('.bot-picker-current', '通用助手')
    await see('.composer-mode-button[data-permission=auto]', '智能')
    await see('#composer-model-trigger', 'Codex')
    assert.ok(await js('[...document.querySelectorAll(".bot-picker-current,.composer-footer,.chat-composer")].every(el=>el.scrollWidth<=el.clientWidth+1)'),
      'Split view keeps the recipient readable and composer controls in bounds')
    await shot('append-only')
    pass('UX-20 顺便问问只产生一条旁聊，带回时追加到原稿，未发送到主对话')
  }
  try {
    await import(pathToFileURL(join(dir, 'dist-electron/main.js')).href)
    await wait(() => Boolean((win = BrowserWindow.getAllWindows().find(w =>
      w.webContents.getURL().split('#')[0].endsWith('/dist/index.html')))), 'production window')
    assert.equal(win.isVisible(), false)
    win.setContentSize(1100, 720)
    win.setBackgroundColor('#f8f8f8')
    nativeTheme.themeSource = 'light'
    await interact()
    const expected = personalMode ? (['personal','resume','organize'].includes(phase) ? ['chat'] : []) : phase === 'first' ? ['chat'] : phase === 'return' ? ['aside'] : []
    const verifyCounts = () => {
      assert.deepEqual(errors, [])
      assert.deepEqual(requests, expected)
      const log = calls()
      if (personalMode) {
        assert.equal(fs.existsSync(join(dir, 'unexpected')), false)
        const afterTest = ['probe', 'cleared', 'clean-restart'].includes(phase)
        const turns = probeOnly ? 0 : afterTest ? 3 : ({ personal: 1, resume: 2, organize: 3, storage: 3, 'personal-again': 3 }[phase] ?? 0)
        assert.equal(log.length, turns + Number(afterTest))
        assert.ok(log.slice(0, turns).every(entry => entry.project === 'workspace' && entry.model === model && !entry.firstFile))
        if (turns > 1) assert.equal(log[0].session, log[1].session)
        if (turns > 2) assert.notEqual(log[0].session, log[2].session)
        return
      }
      assert.equal(log.length, phase === 'first' ? 1 : 2)
      assert.deepEqual(log[0].labels, ['question'])
      assert.equal(log[0].project, project)
      assert.ok(log.every(call => call.model === model))
      // The side question includes the completed main exchange, never the draft or private note.
      if (log[1]) {
        assert.notEqual(log[1].project, project)
        assert.deepEqual(log[1].labels, ['question', 'answer', 'aside'])
      }
    }
    // Let local usage / activity refreshes finish before tearing down their worker.
    await pause(350)
    await wait(() => activityReads === 0, 'pending activity reads', 65000)
    verifyCounts()
    app.once('will-quit', () => {
      try { verifyCounts(); save('passed') }
      catch (error) { save('failed', error.message) }
    })
    app.quit()
  } catch (error) {
    console.error(phase, error, errors)
    if (win && !win.isDestroyed()) {
      try {
        console.error((await js('document.body.innerText')).slice(-1000))
        await shot('failed')
      } catch (captureError) { console.error(captureError) }
    }
    save('failed', error.message)
    app.exit(1)
  }
}

if (process.versions.electron) desktop().catch(error => { console.error(error); require('electron').app.exit(1) })
else run()
