// node scripts/verify-first-use-journey.cjs after Vite and the debug memory binaries are built.
// FIRST_USE_BUILD may point to a staged build. No seeded projects, chats, notes or real accounts.
// Only the folder chooser, desktop presentation and Codex executable are test doubles.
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
const phases = ['first', 'return', 'reopen']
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
  const markers = { question, answer, aside, original, privateTitle: note.title, privateNote: note.body, sideAnswer }
  const cli = join(dir, 'codex.cjs')
  fs.writeFileSync(cli, '#!' + process.execPath + '\n(' + codexFixture.toString() + ')(...' +
    json([markers, answer, project, '', sideAnswer]) + ')\n', { mode: 0o700 })
  const backends = { codex: { enabled: true, models: [model], defaultModel: model, executablePath: cli } }
  for (const id of ['claude-code', 'antigravity', 'deepseek-harness']) {
    backends[id] = { enabled: false, models: [], executablePath: join(dir, 'missing-' + id) }
  }
  write(join(profile, 'agent-backend-settings.json'), { version: 1, backends })
  const report = { build, started: new Date().toISOString(), script: digest(__filename),
    sha256: Object.fromEntries(['dist/index.html', 'dist-electron/main.js', 'dist-electron/preload.mjs', ...binaries]
      .map(file => [file, digest(join(dir, file))])), phases: [] }
  for (const phase of phases) {
    const result = cp.spawnSync(require('electron'), [__filename, phase, '--user-data-dir=' + profile], {
      cwd: dir, timeout: 90000, killSignal: 'SIGKILL', stdio: 'inherit',
      env: { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, XDG_DATA_HOME: home, XDG_CACHE_HOME: home,
        TMPDIR: temp, TEMP: temp, TMP: temp, PATH: '/usr/bin:/bin', LANG: 'zh_CN.UTF-8', npm_config_offline: 'true',
        FIRST_USE_KEY: key, ...(process.env.DISPLAY && { DISPLAY: process.env.DISPLAY }) },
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
  console.log('PASS three cold starts ·', join(out, 'report.json'))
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
  let picked = false, memoryRuns = 0, win
  shell.openExternal = shell.openPath = async () => { errors.push('unexpected OS navigation'); return '' }
  dialog.showOpenDialog = async (_win, opts) => {
    assert.ok(phase === 'first' && !picked && opts.properties.includes('openDirectory'))
    picked = true
    return { canceled: false, filePaths: [join(home, project)] }
  }
  // Only the local fake and the two compiled Rust executables can run.
  const allowed = new Set(['codex.cjs', ...binaries].map(file => join(dir, file)))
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
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, handler) => handle(channel, (event, ...args) => {
    if (channel === 'project-chat:submit-run' || channel === 'project-chat:edit-and-submit-run') requests.push('chat')
    if (channel === 'desktop:collaborate' && args[0]?.kind === 'btw') requests.push('aside')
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
    phase, pid: process.pid, status, checks, shots, memoryRuns, requests, calls: calls(), errors, reason,
  })
  const pass = line => { checks.push(line); save('running'); console.log('✓', phase, line) }
  const js = code => win.webContents.executeJavaScript(code, true)
  const q = selector => 'document.querySelector(' + json(selector) + ')'
  const by = id => '[data-testid="' + id + '"]'
  const visible = sel => '!!' + q(sel) + '?.getClientRects().length'
  const wait = async (test, label, ms = 15000) => {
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
    await wait('(()=>{const e=' + q(sel) + ';if(!e)return false;const r=e.getBoundingClientRect();' +
      'return e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})()', 'unobstructed ' + sel)
    await js(q(sel) + '.click()')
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
    assert.equal(state.projects.length, 1)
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
  const interact = async () => {
    if (phase === 'first') {
      await click('.app-shell-empty__project-preview')
      await see('.app-shell-empty__project-preview strong', project)
      await wait('/[1-9]/.test(' + q(by('initial-model-count')) + '?.innerText)', 'local model available')
      await shot('project')
      await click('.app-shell-empty__submit')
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
    const expected = phase === 'first' ? ['chat'] : phase === 'return' ? ['aside'] : []
    const verifyCounts = () => {
      assert.deepEqual(errors, [])
      assert.deepEqual(requests, expected)
      const log = calls()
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
