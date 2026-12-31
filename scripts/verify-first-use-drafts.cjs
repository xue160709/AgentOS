// Development self-check after a Vite build. Run with Node, not the installed app:
// node scripts/verify-first-use-drafts.cjs [--chat | --workbench]
// DRAFT_BUILD_ROOT selects a staged production build. DRAFT_EVIDENCE selects the output folder.
// Each journey uses three cold Electron processes, a private profile and a single local CLI double.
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

const json = JSON.stringify
const write = (path, data) => fs.writeFileSync(path, json(data, null, 2))
const read = path => JSON.parse(fs.readFileSync(path, 'utf8'))
const root = resolve(__dirname, '..')
const phases = ['write', 'restore', 'recheck']
const projects = ['周六读书会', '小店海报']
const titles = ['讨论场地', '整理报名表']
const site = '周末茶歇'
const otherSite = '早餐会'
const model = 'gpt-5.4'
const modelPick = { providerId: 'codex', backendId: 'codex', anthropicModel: model }
const files = ['场地.md', '费用.md', '报名.md']
const drafts = {
  first: '先排座位，保留走道。\n还没有定稿。',
  second: '按报名顺序统计人数',
  home: '先检查预算，再讨论场地',
  other: '请拟一份试喝通知',
  a: '晚间场增加一盏灯',
  b: '只检查插座',
  fresh: '新对话只整理桌布颜色',
  otherSite: '另一项目网页只核对早餐',
}
const answer = '离线检查已完成。'

// Log only known fixture labels. No prompts, attachment bodies or environment values.
function codexFixture(drafts, answer, firstProject, secondProject, sideAnswer) {
  const send = row => console.log(JSON.stringify({ jsonrpc: '2.0', ...row }))
  if (process.argv.includes('--version')) { console.log('codex-cli 0.177.3'); return }
  if (process.argv.includes('login')) {
    const fixture = require('node:path').join(__dirname, 'login-state.json')
    if (!process.argv.includes('status')) {
      if (!require('node:fs').existsSync(fixture)) throw Error('Unexpected login')
      require('node:fs').writeFileSync(fixture, JSON.stringify({ signedOut: false, interactive: true }))
      return
    }
    if (require('node:fs').existsSync(fixture) && JSON.parse(require('node:fs').readFileSync(fixture, 'utf8')).signedOut) { console.error('Not logged in'); process.exitCode = 1; return }
    console.log('Logged in using ChatGPT'); return
  }
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params } = JSON.parse(line)
    if (method === 'initialize') send({ id, result: { userAgent: 'local-draft-fixture' } })
    else if (method === 'config/read') send({ id, result: { config: { mcp_servers: {} } } })
    else if (method === 'mcpServerStatus/list') send({ id, result: { data: [] } })
    else if (method === 'thread/start' || method === 'thread/resume') {
      send({ id, result: { thread: { id: params.threadId || require('node:crypto').randomUUID() } } })
    } else if (method === 'turn/start') {
      const text = params.input.map(part => part.text ?? '').join('\n')
      const labels = Object.keys(drafts).filter(key => text.includes(drafts[key]))
      require('node:fs').appendFileSync(require('node:path').join(__dirname, 'calls.jsonl'),
        JSON.stringify({ labels, ...(process.env.FIRST_USE_PERSONAL === '1' ? { session: params.threadId } : {}), model: params.model, project: require('node:path').basename(process.cwd()),
          firstFile: text.includes('# ' + firstProject + ' ·'), secondFile: text.includes('# ' + secondProject + ' ·') }) + '\n')
      send({ id, result: { turn: { id: 'fixture-turn' } } })
      send({ method: 'turn/completed', params: { threadId: params.threadId, turn: {
        id: 'fixture-turn', status: 'completed', items: [
          { id: 'reply', type: 'agentMessage', text: sideAnswer && labels.includes('aside') ? sideAnswer : answer },
        ],
      } } })
    } else if (id != null) send({ id, result: {} })
  })
}

function seed(dir) {
  const home = join(dir, 'home'), profile = join(dir, 'profile')
  for (const child of [home, profile, join(dir, 'tmp')]) fs.mkdirSync(child)
  const now = Date.now()
  const rows = projects.map((name, index) => ({
    name, id: 'p' + index, path: join(home, name), createdAt: now, updatedAt: now,
  }))
  for (const row of rows) {
    fs.mkdirSync(row.path)
    for (const file of files) fs.writeFileSync(join(row.path, file), '# ' + row.name + ' · ' + file + ' · v1')
  }
  const threads = titles.map((title, index) => ({
    id: 't' + index, projectId: 'p0', title, createdAt: now, updatedAt: now, creationSource: { kind: 'user' },
    chatState: { model, modelPick, sessionId: 'fixture-' + index, sessionBackendId: 'codex',
      items: ['user', 'assistant'].map(role => ({
        type: 'message', id: role + index, role, content: title + ' · ' + role, status: 'done',
      })) },
  }))
  write(join(profile, 'chat-workspace.json'), {
    runtimeDefinitions: [site, otherSite].map((name, index) => ({
      id: 'site-' + index, name, owner: { kind: 'workspace' }, rootPath: join(home, name),
      canonicalRoot: join(home, name), autoStart: true, trustStatus: 'trusted', createdAt: now, updatedAt: now,
    })),
    activeProjectId: 'p0', activeThreadId: 't0', projects: rows, threads,
    sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: ['p0', 'p1'] },
  })
  write(join(profile, 'local-app-trust.json'), [site, otherSite].map(name => ({
    canonicalRoot: join(home, name), trustStatus: 'trusted', grantedAt: now,
  })))
  const cli = join(dir, 'codex.cjs')
  fs.writeFileSync(cli, '#!' + process.execPath + '\n(' + codexFixture.toString() + ')(...' + json([drafts, answer, ...projects]) + ')\n',
    { mode: 0o700 })
  const backends = { codex: { enabled: true, models: [model], defaultModel: model, executablePath: cli } }
  for (const id of ['claude-code', 'antigravity', 'deepseek-harness']) {
    backends[id] = { enabled: false, executablePath: join(dir, 'missing-' + id), models: [] }
  }
  write(join(profile, 'agent-backend-settings.json'), { version: 1, backends })
  write(join(profile, 'agent-mode-settings.json'), { projects: { [rows[0].path]: { projectModelPick: modelPick } } })
  // A complete, prebuilt static page. No scripts, dependency installation or HTTP server.
  for (const name of [site, otherSite]) {
    fs.mkdirSync(join(home, name, 'dist'), { recursive: true })
    fs.mkdirSync(join(home, name, 'node_modules'))
    write(join(home, name, 'package.json'), { name, private: true })
    fs.writeFileSync(join(home, name, 'dist/index.html'),
      '<!doctype html><meta charset="utf-8"><title>' + name + '</title><label><input id="lamp" type="checkbox">开灯</label>')
  }
}

function run() {
  const build = resolve(process.env.DRAFT_BUILD_ROOT || root)
  const base = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'agentos-draft-')))
  const out = resolve(process.env.DRAFT_EVIDENCE || join(base, 'evidence'))
  fs.mkdirSync(out, { recursive: true })
  const suites = ['chat', 'workbench'].filter(name => process.argv.length === 2 || process.argv.includes('--' + name))
  assert.ok(suites.length, 'Use --chat, --workbench, or no arguments')
  const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const report = { build, started: new Date().toISOString(), main: digest(join(build, 'dist-electron/main.js')),
    preload: digest(join(build, 'dist-electron/preload.mjs')),
    html: digest(join(build, 'dist/index.html')), script: digest(__filename), phases: [] }
  console.log('Isolated draft checks · evidence', out)
  for (const suite of suites) {
    const dir = join(base, suite), home = join(dir, 'home'), temp = join(dir, 'tmp')
    fs.mkdirSync(dir)
    for (const folder of ['dist', 'dist-electron']) fs.cpSync(join(build, folder), join(dir, folder), { recursive: true })
    fs.symlinkSync(fs.realpathSync(join(root, 'node_modules')), join(dir, 'node_modules'), 'junction')
    write(join(dir, 'package.json'), { type: 'module' })
    const key = randomUUID()
    fs.writeFileSync(join(dir, '.isolation'), key, { mode: 0o600 })
    seed(dir)
    for (const phase of phases) {
      if (suite === 'chat' && phase === 'restore') {
        fs.renameSync(join(home, projects[0], files[2]), join(home, '已移动.md'))
        fs.writeFileSync(join(home, projects[0], files[1]), '# 已经更新的预算 · v2')
      }
      const result = cp.spawnSync(require('electron'), [__filename, suite, phase, '--user-data-dir=' + join(dir, 'profile')], {
        stdio: 'inherit', cwd: dir, timeout: 120000, killSignal: 'SIGKILL',
        env: { HOME: home, USERPROFILE: home, TMPDIR: temp, TEMP: temp, TMP: temp, PATH: '/usr/bin:/bin',
          LANG: 'zh_CN.UTF-8', XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, XDG_DATA_HOME: home,
          npm_config_offline: 'true', DRAFT_KEY: key, DRAFT_EVIDENCE: out,
          ...(process.env.DISPLAY ? { DISPLAY: process.env.DISPLAY } : {}) },
      })
      const file = join(out, suite + '-' + phase + '.json')
      const evidence = fs.existsSync(file) ? read(file) : { suite, phase, status: 'missing' }
      report.phases.push(evidence)
      write(join(out, 'report.json'), report)
      if (result.error) throw result.error
      assert.equal(result.status, 0, suite + '/' + phase + ' failed: ' + (result.signal || evidence.reason || 'see output'))
      assert.equal(evidence.pid, result.pid, 'Evidence must come from this cold start')
      assert.equal(evidence.status, 'passed')
    }
  }
  console.log('Passed', report.phases.length, 'cold starts ·', join(out, 'report.json'))
}

async function desktop() {
  const { app, BrowserWindow, dialog, globalShortcut, ipcMain, nativeTheme, protocol, session, shell } = require('electron')
  const dir = process.cwd(), home = join(dir, 'home'), profile = join(dir, 'profile')
  const [, , suite, phase] = process.argv
  const out = process.env.DRAFT_EVIDENCE, label = suite + '-' + phase
  assert.ok(['chat', 'workbench'].includes(suite) && phases.includes(phase))
  assert.ok(process.env.DRAFT_KEY && process.env.DRAFT_KEY === fs.readFileSync(join(dir, '.isolation'), 'utf8'))
  assert.equal(process.env.HOME, home)
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.setPath('home', home)
  app.setPath('appData', home)
  app.setActivationPolicy?.('prohibited')
  app.dock?.hide()
  app.commandLine.appendSwitch('disable-background-networking')
  app.setAsDefaultProtocolClient = globalShortcut.register = () => false
  app.setLoginItemSettings = () => {}
  const schemes = [
    { scheme: 'agentos-static', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false, stream: true } },
    { scheme: 'agentos', privileges: { standard: true, secure: true } },
    { scheme: 'agentos-app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  ]
  protocol.registerSchemesAsPrivileged(schemes)
  protocol.registerSchemesAsPrivileged = next => assert.deepEqual(next, schemes)
  register(pathToFileURL(join(__dirname, 'project-app/linked/loader.mjs')))
  const checks = [], errors = [], shots = [], submissions = [], rejected = [], focusRequests = []
  const refusal = '模拟工具暂时不可用，请稍后重试'
  let refuseNext = false
  const calls = () => fs.existsSync(join(dir, 'calls.jsonl'))
    ? fs.readFileSync(join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
  const save = (status, reason) => write(join(out, label + '.json'), {
    suite, phase, pid: process.pid, status, checks, shots, submissions, rejected, calls: calls(), focusRequests, errors, reason,
  })
  const pass = check => { checks.push(check); save('running'); console.log('✓', label, check) }
  app.on('browser-window-created', (_, win) => {
    if (win.isVisible()) { win.hide(); errors.push('unexpected visible window') }
    win.webContents.on('console-message', (_event, level, msg) => { if (level >= 3) errors.push(msg.slice(0, 200)) })
    win.webContents.on('render-process-gone', (_event, info) => errors.push('renderer ' + info.reason))
  })
  app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_, done) => done({ cancel: true })))
  globalThis.fetch = async () => { throw Error('Network disabled in draft self-check') }
  shell.openExternal = shell.openPath = async () => { errors.push('unexpected OS navigation'); return '' }
  // Fail closed if an unrelated tool is discovered outside the synthetic HOME.
  const restrict = fn => (file, ...args) => fn(file === join(dir, 'codex.cjs') ? file : join(dir, 'disabled'), ...args)
  for (const method of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
    const original = cp[method]
    cp[method] = restrict(original)
    if (original[promisify.custom]) cp[method][promisify.custom] = restrict(original[promisify.custom])
  }
  syncBuiltinESMExports()
  let chosen, main, win
  dialog.showOpenDialog = async (_win, opts) => {
    assert.ok(chosen && opts.properties.includes('openDirectory'))
    const path = chosen
    chosen = undefined
    return { canceled: false, filePaths: [path] }
  }
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, handler) => {
    if (channel === 'agent-tools:manage') return handle(channel, async (_event, cmd) => {
      assert.ok(['inspect', 'account'].includes(cmd.action))
      return { sequence: 1, tools: {} }
    })
    if (/^(?:project|runtime)-chat:(?:edit-and-)?submit-run$/.test(channel)) {
      return handle(channel, (event, data) => {
        if (refuseNext && channel === 'project-chat:submit-run' && data.threadId === 't1' && data.text === drafts.second) {
          refuseNext = false
          rejected.push(data.threadId)
          return { ok: false, error: { code: 'invalid-argument', message: refusal, retryable: true } }
        }
        submissions.push({ channel, sender: event.sender.id, threadId: data.threadId,
          labels: Object.keys(drafts).filter(key => data.text.includes(drafts[key])) })
        assert.equal(data.modelPick?.backendId, 'codex')
        return handler(event, data)
      })
    }
    return handle(channel, handler)
  }
  const js = (code, target = win) => target.webContents.executeJavaScript(code, true)
  const q = selector => 'document.querySelector(' + json(selector) + ')'
  const all = selector => '[...document.querySelectorAll(' + json(selector) + ')]'
  const by = id => '[data-testid="' + id + '"]'
  const visible = selector => '!!' + q(selector) + '?.getClientRects().length'
  const wait = async (condition, description, ms = 12000) => {
    const until = Date.now() + ms
    while (Date.now() < until) {
      assert.deepEqual(errors, [])
      if (await (typeof condition === 'string' ? js(condition) : condition())) return
      await pause(50)
    }
    throw Error('Timeout waiting for ' + (description ?? condition))
  }
  const ready = selector => wait(visible(selector) + ' && !' + q(selector) + '.disabled', selector)
  const click = async selector => {
    await ready(selector)
    await js('(()=>{const el=' + q(selector) + '; el.scrollIntoView({block:"nearest"}); el.click()})()')
  }
  const change = async (selector, value) => {
    await ready(selector)
    if (selector === '#chat-input') await wait('!' + q(selector) + '.readOnly', 'editable draft')
    await js('(()=>{const el=' + q(selector) + '; el.focus();' +
      'Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,' + json(value) + ');' +
      'el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}))})()')
  }
  const input = '#chat-input'
  const fill = value => change(input, value)
  const capture = async (name, selector = '.chat-composer-wrap') => {
    await pause(140)
    const bounds = await js('(()=>{const r=' + q(selector) + '?.getBoundingClientRect();if(!r||!r.width||!r.height)return;' +
      'const x=Math.max(0,Math.floor(r.left)-8),y=Math.max(0,Math.floor(r.top)-8);' +
      'return {x,y,width:Math.min(innerWidth,Math.ceil(r.right)+8)-x,height:Math.min(innerHeight,Math.ceil(r.bottom)+8)-y}})()')
    if (name !== 'failed') assert.ok(bounds?.width && bounds.height, 'no visible region ' + selector)
    const image = await win.webContents.capturePage(bounds)
    assert.ok(!image.isEmpty(), 'no pixels ' + name)
    const file = label + '-' + name + '.png'
    fs.writeFileSync(join(out, file), image.toPNG())
    shots.push({ file, size: image.getSize() })
  }
  const contents = () => js('({text:' + q(input) + '?.value,files:' +
    all('.composer-attachment__copy > span:first-child') + '.map(el=>el.textContent)})')
  const expectDraft = async (key, refs = []) => {
    await ready(input)
    const expected = { text: drafts[key] ?? '', files: refs }
    // An empty field during hydration is not proof that a cleared draft stayed cleared.
    if (!key) await pause(250)
    await wait('!' + q(input) + '.readOnly', 'draft loaded')
    await wait(async () => json(await contents()) === json(expected), 'draft ' + (key || 'empty'), 4000)
  }
  const attach = async file => {
    const current = await contents()
    await click('.composer-add')
    await click('.composer-add-menu:popover-open [data-prefix="@file:"]')
    await wait(q(input) + '.value.includes("@file:")')
    await click('#composer-options [data-kind=file][data-mm-label="' + file + '"]')
    await wait(async () => json((await contents()).files) === json([...current.files, file]), 'attachment ' + file)
    await wait('!' + q(input) + '.value.includes("@file:")')
  }
  const preview = async (file, text) => {
    await click('.composer-attachment__copy[title$="' + file + '"]')
    await wait(q('.composer-reference-dialog[open] pre') + '?.textContent.includes(' + json(text) + ')', 'live file ' + file)
    await click('.composer-reference-dialog header button')
    await wait('!' + q('.composer-reference-dialog[open]'))
  }
  const assertNoSend = () => {
    assert.deepEqual(submissions, [])
    assert.deepEqual(calls(), [])
  }
  const persisted = keys => {
    // Check the private files only after the UI has demonstrated actual recovery.
    const directory = join(home, '.agentos', 'sessions', 'composer-drafts')
    const entries = fs.readdirSync(directory).map(file => {
      assert.ok(file.endsWith('.json'), 'incomplete draft write')
      const path = join(directory, file)
      if (process.platform !== 'win32') assert.equal(fs.statSync(path).mode & 0o077, 0)
      const draft = read(path)
      for (const ref of draft.references) {
        assert.equal(ref.kind, 'file')
        assert.ok(files.includes(ref.relativePath))
        assert.ok(Object.keys(ref).every(key => ['kind', 'relativePath', 'folderId'].includes(key)))
      }
      assert.ok(!json(draft).includes(home))
      assert.ok(!json(draft).includes(' · v1') && !json(draft).includes(' · v2'))
      return draft.text
    })
    assert.deepEqual(entries.sort(), keys.map(key => drafts[key]).sort())
  }
  const assertOneSend = (key, threadId) => {
    const runtime = suite === 'workbench'
    assert.deepEqual(calls(), [{ labels: [key], model, project: runtime ? site : projects[1],
      firstFile: false, secondFile: !runtime }])
    assert.equal(submissions.length, 1)
    assert.deepEqual(submissions[0], { channel: (runtime ? 'runtime' : 'project') + '-chat:submit-run',
      sender: win.webContents.id, threadId, labels: [key] })
  }
  const settings = async editor => {
    const origin = win
    if (editor) {
      await click('#composer-model-trigger')
      await click('.composer-model-links button:last-child')
      win = main
    } else await click('#btn-footer-settings')
    await wait('location.hash.startsWith("#settings/")')
    await ready('#btn-settings-back-app')
    const count = focusRequests.length
    await click('#btn-settings-back-app')
    await wait('!location.hash.startsWith("#settings/")')
    if (editor) {
      await wait(() => focusRequests.length > count && focusRequests.at(-1) === origin.id, 'focus original editor')
      assert.equal(origin.isDestroyed(), false)
      win = origin
    } else assert.equal(focusRequests.length, count)
  }
  const workspace = () => js('window.desktop.getChatWorkspace()', main)
  const openChat = async (index, home = false) => {
    const row = home ? '.app-project-select' : '.app-thread-select'
    const item = home ? '.app-project-name' : '.app-thread-title'
    const name = home ? projects[index] : titles[index]
    const target = all(row) + '.find(el=>el.querySelector(' + json(item) + ')?.textContent===' + json(name) + ')'
    await wait('!!' + target + '?.getClientRects().length', 'sidebar ' + name)
    if (!await js(target + '.hasAttribute("aria-current")') || home) await js(target + '.click()')
    await wait(target + '?.hasAttribute("aria-current")' + (home ? ' && !' + q('.app-thread-select[aria-current=page]') : ''), name)
    await ready(input)
  }
  const originalHistory = async () => {
    const { threads } = await workspace()
    assert.equal(threads.length, titles.length)
    for (const title of titles) {
      assert.deepEqual(threads.find(row => row.title === title)?.chatState.items.map(item => item.content),
        [title + ' · user', title + ' · assistant'])
    }
  }
  async function ordinary() {
    if (phase === 'write') {
      await openChat(0)
      await attach(files[2])
      await fill(drafts.first)
      await settings(false)
      await expectDraft('first', [files[2]])
      await capture('settings-return')
      pass('UX-02/14 主窗口从设置回到有引用的原对话')
      await openChat(1)
      await expectDraft('')
      await fill(drafts.second)
      await openChat(0, true)
      await expectDraft('')
      await attach(files[1])
      await attach(files[0])
      await fill(drafts.home)
      await expectDraft('home', [files[1], files[0]])
      await capture('ordered')
      await openChat(1, true)
      await expectDraft('')
      await attach(files[0])
      await preview(files[0], projects[1])
      await originalHistory()
      assertNoSend()
      pass('UX-02 两个项目、新对话及两条历史对话分别输入，历史与请求均未改变')
      // Last input and normal app.quit() are adjacent. No timer, manual flush or screenshot here.
      return fill(drafts.other)
    }
    if (phase === 'restore') {
      await originalHistory()
      assertNoSend()
    }
    await openChat(1, true)
    if (phase === 'restore') {
      await expectDraft('other', [files[0]])
      await preview(files[0], projects[1])
      await capture('immediate-quit')
      pass('UX-02 输入后立即正常退出，新进程恢复最后一稿及同名项目文件')
    } else await expectDraft('')
    await openChat(0, true)
    await expectDraft('home', [files[1], files[0]])
    await preview(files[1], '已经更新的预算 · v2')
    await preview(files[0], projects[0])
    await capture('order-preserved')
    pass('UX-02 引用顺序正确，同名文件按项目区分，内容从当前文件重新读取')
    await openChat(1)
    await expectDraft(phase === 'restore' ? 'second' : '')
    await openChat(0)
    await expectDraft('first')
    if (phase === 'restore') {
      await ready(by('draft-missing-reference'))
      await capture('moved-reference')
      persisted(['first', 'second', 'home', 'other'])
      pass('UX-02 原文件移动后保留文字，移除过期引用并提示重选')
      await openChat(1)
      await expectDraft('second')
      refuseNext = true
      await click('#btn-send')
      await wait('document.body.innerText.includes(' + json(refusal) + ')', 'submission declined')
      assert.deepEqual(rejected, ['t1'])
      await expectDraft('second')
      await capture('rejected')
      await openChat(0)
      await expectDraft('first')
      await openChat(1)
      await expectDraft('second')
      await originalHistory()
      assertNoSend()
      pass('UX-02 模拟提交被拒，往返对话仍能恢复原文，未写入历史或调用模型')
      await fill('')
      await expectDraft('')
      await openChat(1, true)
      await expectDraft('other', [files[0]])
      await wait(visible(by('switch-model-codex')) + ' || ' + visible('#composer-model-trigger[data-backend=codex]'), 'Codex available')
      if (await js(visible(by('switch-model-codex')))) await click(by('switch-model-codex'))
      await ready('#composer-model-trigger[data-backend=codex]')
      await expectDraft('other', [files[0]])
      assertNoSend()
      await click('#btn-send')
      await wait(async () => (await workspace()).threads.some(row =>
        row.projectId === 'p1' && row.chatState.items.some(item => item.role === 'assistant' && item.content === answer)), 'local reply')
      const next = (await workspace()).threads.filter(row => row.projectId === 'p1')
      assert.equal(next.length, 1)
      assertOneSend('other', next[0].id)
      await expectDraft('')
      pass('UX-05 仅本地模拟 Codex 可用，至多一次切换，保留原稿且只发送一次')
    } else {
      const { threads } = await workspace()
      persisted(['first', 'home'])
      assert.equal(threads.length, 3)
      assert.deepEqual(threads.find(row => row.projectId === 'p1').chatState.items
        .filter(item => item.role === 'user').map(item => item.content), [drafts.other])
      assert.deepEqual(submissions, [])
      assert.equal(calls().length, 1)
      pass('UX-02 第三次启动已清空和已发送的草稿不再出现，其他未发草稿仍在')
    }
  }

  const editors = () => BrowserWindow.getAllWindows().filter(w => w.webContents.getURL().includes('runtime-development'))
  const picker = '.chat-window__thread-picker select'
  const selectThread = async id => {
    if (!id) await click('.chat-window__new-thread')
    else await change(picker, id)
    await wait(q(picker) + '?.value===' + json(id), 'selected thread ' + id)
  }
  const runtime = async (method, data) => {
    const result = await js('window.runtimeChat.' + method + '(' + (data ? json(data) : '') + ')')
    assert.ok(result.ok, result.error?.message)
    return result.value
  }
  const openEditor = async (name = site) => {
    win = main
    const before = editors()
    await click(by('runtime-open-development'))
    await wait(() => editors().length > before.length, 'editor window')
    assert.equal(editors().length, before.length + 1)
    win = editors().find(candidate => !before.includes(candidate))
    assert.equal(win.isVisible(), false)
    // The existing hidden-window shim suppresses all native focus/activation.
    // Observe the target of the production focus request without bringing it to the desktop.
    const id = win.id
    win.focus = () => focusRequests.push(id)
    await ready(picker)
    await ready(input)
    assert.equal((await runtime('getWindowContext')).runtimeName, name)
  }
  const page = async (name = site) => {
    let target
    await wait(async () => {
      for (const view of main.contentView.children) {
        const wc = view.webContents
        if (!wc || wc.isDestroyed() || !wc.getURL().startsWith('agentos-static:') || view.getBounds().width <= 0) continue
        if (await wc.executeJavaScript('document.title===' + json(name) + ' && !!document.querySelector("#lamp")')) {
          target = wc
          return true
        }
      }
    }, 'native test page')
    return target
  }
  const showSite = async name => {
    win = main
    const project = all('.app-project-select') + '.find(el=>el.querySelector(".app-project-name")?.textContent===' + json(name) + ')'
    await wait('!!' + project, 'project ' + name)
    await js(project + '.click()')
    await page(name)
  }
  async function projectPages() {
    assert.equal(await js('document.querySelectorAll("[data-testid=runtime-new-tab],[data-testid=runtime-tab]").length'), 0)
    await showSite(site)
    pass('历史网页直接从项目首页打开，侧栏没有独立网页分组')
    const originalPage = await page()
    await originalPage.executeJavaScript('document.querySelector("#lamp").click()')
    await openEditor()
    if (phase === 'write') {
      // Seed two existing, bound threads through the real scoped broker, without sending anything.
      for (const title of ['修改 A', '修改 B']) {
        const { threadId } = await runtime('createThread', { title })
        await runtime('setThreadModel', { threadId, modelPick })
      }
      await wait(all(picker + ' option') + '.length===3', 'two existing editor threads')
    }
    const snapshot = await runtime('getSnapshot')
    assert.equal(snapshot.threads.length, 2)
    const a = snapshot.threads.find(thread => thread.title === '修改 A')
    const b = snapshot.threads.find(thread => thread.title === '修改 B')
    assert.deepEqual(a.chatState.items, [])
    if (phase === 'recheck') {
      assert.deepEqual(b.chatState.items.filter(item => item.role === 'user').map(item => item.content), [drafts.b])
      assert.deepEqual(submissions, [])
      assert.equal(calls().length, 1)
    } else {
      assert.deepEqual(b.chatState.items, [])
      assertNoSend()
    }
    if (phase === 'write') {
      await selectThread(a.id)
      await expectDraft('')
      await fill('/new')
      await js('document.querySelector("#chat-form").requestSubmit()')
      await wait(q(picker) + '.value===""', 'local /new command')
      await expectDraft('')
      await selectThread(a.id)
      await expectDraft('')
      assertNoSend()
      pass('UX-04 /new 在切换前消费，回原对话不恢复已执行的命令')
      await fill(drafts.a)
      await expectDraft('a')
      await capture('editor-a')
      await selectThread(b.id)
      await expectDraft('')
      await fill(drafts.b)
      await selectThread('')
      await expectDraft('')
      await fill(drafts.fresh)
      await selectThread(a.id)
      await selectThread(b.id)
      await selectThread('')
      await expectDraft('fresh')
      await selectThread(a.id)
      await expectDraft('a')
      await selectThread(b.id)
      await expectDraft('b')
      assertNoSend()
      pass('UX-04 修改 A、B 和新对话快速往返，文字各自独立，无模型请求')
      const original = win
      await showSite(otherSite)
      await openEditor(otherSite)
      const another = win
      await expectDraft('')
      await fill(drafts.otherSite)
      await expectDraft('otherSite')
      await showSite(site)
      // Both editors are still open. Return to the editor that actually requested settings.
      win = another
      await settings(true)
      await expectDraft('otherSite')
      assert.equal(editors().length, 2)
      await showSite(site)
      win = original
      await settings(true)
      await expectDraft('b')
      assert.equal(await js(q(picker) + '.value'), b.id)
      assert.equal((await page()).id, originalPage.id)
      assert.equal(await originalPage.executeJavaScript('document.querySelector("#lamp").checked'), true)
      win = main
      const resume = by('runtime-resume-development')
      await ready(resume)
      await capture('resume', by('runtime-status'))
      const count = focusRequests.length
      await js(q(resume) + '.click();' + q(resume) + '.click()')
      await wait(() => focusRequests.length > count && focusRequests.at(-1) === original.id, 'focus existing editor')
      assert.deepEqual(editors().map(w => w.id).sort(), [original.id, another.id].sort())
      win = another
      await expectDraft('otherSite')
      another.close()
      await wait(() => another.isDestroyed(), 'other editor closed')
      win = original
      await expectDraft('b')
      await capture('settings-return')
      assertNoSend()
      pass('UX-14 两个修改窗口分别从设置返回，连续点击指向原窗口与对话，网页勾选保留，无重复窗口')
      original.close()
      win = main
      await wait(() => original.isDestroyed(), 'native close')
      await openEditor()
      assert.notEqual(win, original)
    }
    await selectThread(a.id)
    await expectDraft('a')
    await selectThread('')
    await expectDraft('fresh')
    await selectThread(b.id)
    await expectDraft(phase === 'recheck' ? '' : 'b')
    await capture('editor-b')
    if (phase === 'write') {
      assertNoSend()
      pass('UX-04 原生关闭并重开修改窗口，三份未发草稿分别恢复')
    } else if (phase === 'restore') {
      assertNoSend()
      persisted(['a', 'b', 'fresh', 'otherSite'])
      pass('UX-04 重启应用后三份修改草稿存在，未进入消息历史')
      await click('#btn-send')
      await wait(async () => (await runtime('getSnapshot')).threads.find(row => row.id === b.id)
        .chatState.items.some(item => item.role === 'assistant' && item.content === answer), 'editor B reply')
      await expectDraft('')
      assertOneSend('b', b.id)
      pass('UX-04 只提交 B，原始窗口和 B 对话各有且仅有一次对应请求')
    } else {
      persisted(['a', 'fresh', 'otherSite'])
      pass('UX-04 第三次启动仅已发送的 B 为空，A 与新对话保留，无额外请求')
    }
  }
  try {
    // Probe the same loader used by verify-project-app-linked before loading the actual app.
    const probe = join(dir, 'probe/dist-electron/main.js')
    fs.mkdirSync(join(dir, 'probe/dist-electron'), { recursive: true })
    fs.writeFileSync(probe, "export { BrowserWindow } from 'electron'")
    assert.notEqual((await import(pathToFileURL(probe).href)).BrowserWindow, BrowserWindow)
    await import(pathToFileURL(join(dir, 'dist-electron/main.js')).href)
    await wait(() => Boolean((main = BrowserWindow.getAllWindows()
      .find(w => w.webContents.getURL().split('#')[0].endsWith('/dist/index.html')))), 'production window')
    win = main
    assert.equal(main.isVisible(), false)
    main.setContentSize(1100, 720)
    nativeTheme.themeSource = 'light'
    await ready('#btn-footer-settings')
    if (suite === 'chat') await ordinary()
    else await projectPages()
    assert.deepEqual(errors, [])
    app.once('will-quit', () => {
      const sent = phase === 'restore' ? 1 : 0
      const expectedCalls = phase === 'write' ? 0 : 1
      const expectedRefusals = suite === 'chat' && phase === 'restore' ? 1 : 0
      if (submissions.length !== sent || calls().length !== expectedCalls || rejected.length !== expectedRefusals || errors.length) save('failed', 'Unexpected activity at quit')
      else save('passed')
    })
    app.quit()
  } catch (error) {
    console.error(label, error)
    if (win && !win.isDestroyed()) {
      try {
        console.error('Visible content:', (await js('document.body.innerText')).slice(-800))
        console.error('Composer:', await contents())
        await capture('failed', 'body')
      } catch (error) { console.error('Capture failed:', error.message) }
    }
    save('failed', error.message)
    app.exit(1)
  }
}

if (process.versions.electron) desktop().catch(error => { console.error(error); require('electron').app.exit(1) })
else if (require.main === module) run()
else module.exports = { codexFixture }
