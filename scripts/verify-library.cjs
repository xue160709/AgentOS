// node scripts/verify-library.cjs after vite build. LIBRARY_BUILD may point to a staged build.
// Use --dynamic to require a real tool request/response on every turn, including revoked access.
// Real Electron main, preload, workspace, renderer, library and runtime. The chooser,
// pre-existing project, local Codex replies and OS window presentation are controlled fixtures.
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
const write = (path, value) => fs.writeFileSync(path, json(value, null, 2))
const read = path => JSON.parse(fs.readFileSync(path, 'utf8'))
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const model = 'gpt-5.4'
const project = '海洋研究'
const group = '鲸类观察'
const folder = '沿海调查'
const paper = '观察手册.md'
const supplement = '附录.pdf'
const withheld = '未公开记录.txt'
const moved = '迁移后的记录.txt'
const first = '蓝鲸回访次数为七次，每次间隔十四天。'
const updated = '蓝鲸回访次数为六次，每次间隔十天。'
const forbidden = '蓝鲸回访次数为九十九次。'
const original = '# 野外观察手册\n\n' + first + '\n航线代号是琥珀海岸。'
const question = '请从选中的资料查找蓝鲸回访次数。'
const pdfQuestion = '请查找 Harbor 对应的附录页。'
const phases = ['link', 'reopen']

// A real two-page PDF. The second page has a marker that the first page does not.
function appendix() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  for (const name of ['Field notes', 'Harbor survey maps']) {
    const stream = 'BT /F1 12 Tf 72 760 Td (' + name + ') Tj ET'
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 840] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
      (objects.length + 2) + ' 0 R >>', '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream')
  }
  const xref = ['0000000000 65535 f ']
  let pdf = '%PDF-1.7\n'
  for (const [i, object] of objects.entries()) {
    xref.push(String(pdf.length).padStart(10, '0') + ' 00000 n ')
    pdf += (i + 1) + ' 0 obj\n' + object + '\nendobj\n'
  }
  return pdf + 'xref\n0 ' + xref.length + '\n' + xref.join('\n') + '\ntrailer\n<< /Size ' +
    xref.length + ' /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n'
}

// No system tools or commands from the prompt run in this fixture. Only the
// registered read tool can be called through the real app-server interface.
function codex({ first, updated, forbidden, withheld, dynamic }) {
  const send = row => console.log(JSON.stringify({ jsonrpc: '2.0', ...row }))
  if (process.argv.includes('--version')) { console.log('codex-cli 0.177.3'); return }
  if (process.argv.includes('login') && process.argv.includes('status')) { console.log('Logged in using ChatGPT'); return }
  const fs = require('node:fs'), path = require('node:path')
  const toolFile = path.join(__dirname, 'registered.json')
  let pending
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params, result } = JSON.parse(line)
    if (pending && id === pending.id && !method) {
      const output = result?.contentItems?.find(item => item.type === 'inputText')?.text ?? ''
      const disposition = result?.success === false && !output.includes('琥珀海岸') ? 'denied'
        : result?.success && output.includes(pending.marker) && (pending.pdf || output.includes('琥珀海岸')) ? 'read' : 'invalid'
      pending.finish(disposition)
      pending = undefined
      return
    }
    if (method === 'initialize') send({ id, result: { userAgent: 'local-library-fixture' } })
    else if (method === 'config/read') send({ id, result: { config: { mcp_servers: {} } } })
    else if (method === 'mcpServerStatus/list') send({ id, result: { data: [] } })
    else if (method === 'thread/start' || method === 'thread/resume') {
      const thread = params.threadId || require('node:crypto').randomUUID()
      if (method === 'thread/start' && params.dynamicTools?.some(t => t.name === 'agentos_library')) {
        fs.writeFileSync(toolFile, JSON.stringify({ thread }))
      }
      send({ id, result: { thread: { id: thread } } })
    } else if (method === 'turn/start') {
      const text = params.input.map(item => item.text || '').join('\n')
      if (text.includes('只根据下列文件名') || text.includes('Suggest a library group description')) {
        const turnId = require('node:crypto').randomUUID()
        const safe = ['["观察手册.md","附录.pdf"]', '["附录.pdf","观察手册.md"]'].some(expected => text.includes(expected))
          && ![first, forbidden, withheld, '琥珀海岸', '沿海调查', 'Harbor survey maps'].some(value => text.includes(value))
        send({ id, result: { turn: { id: turnId } } })
        send({ method: 'turn/completed', params: { threadId: params.threadId, turn: {
          id: turnId, status: 'completed', items: [{ id: turnId, type: 'agentMessage',
            text: safe ? '海洋观察手册和附录的检索说明。' : 'Unexpected description input' }],
        } } })
        return
      }
      const pdf = text.includes('Harbor survey maps') && text.includes('/p2)')
      const cite = pdf
        ? text.match(/\[附录\.pdf · 第 2 页\]\(#agentos-library\/([a-zA-Z0-9_-]{1,128})\/[a-zA-Z0-9_-]{1,128}\/p2\)/)
        : text.match(/\[观察手册\.md · 第 \d+(?:-\d+)? 行\]\(#agentos-library\/([a-zA-Z0-9_-]{1,128})\/[a-zA-Z0-9_-]{1,128}\/L\d+(?:-\d+)?\)/)
      const marker = pdf ? 'pdf' : text.includes(updated) ? 'updated' : text.includes(first) ? 'original' : 'none'
      const labels = { marker, citation: Boolean(cite), private: text.includes(forbidden) || text.includes(withheld),
        path: text.includes(path.join(__dirname, 'home', '沿海调查')), model: params.model }
      const answer = pdf ? 'Harbor survey maps 在附录第 2 页。' : marker === 'updated' ? updated : first
      const reply = cite ? answer + ' ' + cite[0] : '本轮没有查阅资料。'
      const turnId = require('node:crypto').randomUUID()
      const finish = tool => {
        fs.appendFileSync(path.join(__dirname, 'calls.jsonl'), JSON.stringify({ ...labels, tool }) + '\n')
        send({ method: 'turn/completed', params: { threadId: params.threadId, turn: {
          id: turnId, status: 'completed', items: [{ id: turnId, type: 'agentMessage', text: reply }],
        } } })
      }
      send({ id, result: { turn: { id: turnId } } })
      if (!dynamic) return finish('not-requested')
      const registered = fs.existsSync(toolFile) && JSON.parse(fs.readFileSync(toolFile, 'utf8'))
      if (!registered || registered.thread !== params.threadId) return finish('missing-tool')
      // A resumed model may remember an old ID. Trying it after revocation must fail.
      if (cite) {
        registered.document = cite[1]
        fs.writeFileSync(toolFile, JSON.stringify(registered))
      }
      pending = { id: 'lookup-' + turnId, marker: pdf ? 'Harbor survey maps' : marker === 'updated' ? updated : first, pdf, finish }
      send({ id: pending.id, method: 'item/tool/call', params: {
        threadId: params.threadId, turnId, callId: 'call-' + turnId, namespace: null, tool: 'agentos_library',
        arguments: { op: 'read', id: registered.document, start: pdf ? 2 : 3, end: pdf ? 2 : 4 },
      } })
    } else if (id != null) send({ id, result: {} })
  })
}

function seed(dir) {
  const home = join(dir, 'home'), profile = join(dir, 'profile')
  for (const folderPath of [join(home, project), join(home, folder), profile, join(dir, 'tmp'), join(dir, 'evidence')]) {
    fs.mkdirSync(folderPath, { recursive: true })
  }
  fs.writeFileSync(join(home, folder, paper), original)
  fs.writeFileSync(join(home, folder, supplement), appendix())
  fs.writeFileSync(join(home, withheld), forbidden)
  const now = Date.now()
  const modelPick = { providerId: 'codex', backendId: 'codex', anthropicModel: model }
  const projects = [{ id: 'p0', name: project, path: join(home, project), createdAt: now, updatedAt: now }]
  const threads = [{ id: 't0', projectId: 'p0', title: '观测计划', createdAt: now, updatedAt: now,
    creationSource: { kind: 'user' }, chatState: { model, modelPick,
      items: ['user', 'assistant'].map(role => ({
        id: 'seed-' + role, type: 'message', role, content: role === 'user' ? '整理一下这周的出海计划。' : '先核对调查记录，再安排出海日期。', status: 'done', createdAt: now,
      })) } }]
  write(join(profile, 'chat-workspace.json'), { activeProjectId: 'p0', activeThreadId: 't0', projects, threads,
    sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: ['p0'] } })
  const executablePath = join(dir, 'codex.cjs')
  fs.writeFileSync(executablePath, '#!' + process.execPath + '\n(' + codex.toString() + ')(' +
    json({ first, updated, forbidden, withheld, dynamic: process.argv.includes('--dynamic') }) + ')\n', { mode: 0o700 })
  const backends = { codex: { enabled: true, models: [model], defaultModel: model, executablePath } }
  for (const id of ['claude-code', 'antigravity', 'deepseek-harness']) {
    backends[id] = { enabled: false, models: [], executablePath: join(dir, 'missing-' + id) }
  }
  write(join(profile, 'agent-backend-settings.json'), { version: 1, backends })
  write(join(profile, 'agent-mode-settings.json'), { projects: { [projects[0].path]: { projectModelPick: modelPick } } })
}

function run(singlePhase) {
  const build = resolve(process.env.LIBRARY_BUILD || join(__dirname, '..'))
  // Keep macOS socket paths short and deterministic for this isolated run.
  const dir = fs.realpathSync(fs.mkdtempSync(join(process.platform === 'darwin' ? '/private/tmp' : tmpdir(), 'lib-ui-')))
  const home = join(dir, 'home'), temp = join(dir, 'tmp'), out = join(dir, 'evidence')
  console.log('Library · evidence', out)
  seed(dir)
  if (singlePhase === 'standalone') fs.writeFileSync(join(home,folder,'潮汐图.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2AAAgAABQABYlUyiAAAAABJRU5ErkJggg==','base64'))
  const workspaceFile = join(dir, 'profile', 'chat-workspace.json')
  if (singlePhase === 'standalone') write(workspaceFile, { projects: [], threads: [] })
  if (singlePhase === 'restricted') {
    const { projects: [p], sidebarPrefs } = read(workspaceFile)
    p.space = { folders: [{ id: 'root', path: p.path, name: p.name }], allowNewChat: false }
    write(workspaceFile, { projects: [p], activeProjectId: p.id, threads: [], sidebarPrefs })
  }
  for (const name of ['dist', 'dist-electron', 'scripts/library']) {
    fs.cpSync(join(build, name), join(dir, name), { recursive: true })
  }
  fs.symlinkSync(fs.realpathSync(join(__dirname, '../node_modules')), join(dir, 'node_modules'), 'junction')
  write(join(dir, 'package.json'), { type: 'module' })
  const key = randomUUID()
  fs.writeFileSync(join(dir, '.run'), key, { mode: 0o600 })
  const report = { build, dynamic: process.argv.includes('--dynamic'), started: new Date().toISOString(), script: hash(__filename), model: 'offline Codex protocol fixture',
    sha256: Object.fromEntries(['dist/index.html', 'dist-electron/main.js', 'dist-electron/preload.mjs', 'scripts/library/lookup.cjs']
      .map(file => [file, hash(join(dir, file))])), phases: [] }
  for (const phase of singlePhase ? [singlePhase] : phases) {
    if (phase === 'reopen') {
      fs.renameSync(join(home, withheld), join(home, moved))
      fs.writeFileSync(join(home, folder, paper), original.replace(first, updated))
      fs.writeFileSync(join(home, folder, '新资料.txt'), '晴天海面风力三级。')
    }
    const hashes = () => Object.fromEntries([...fs.readdirSync(join(home, folder)).map(name => join(folder, name)),
      phase === 'reopen' ? moved : withheld].map(name => [name, hash(join(home, name))]))
    const before = hashes()
    const result = cp.spawnSync(require('electron'), [__filename, phase, '--user-data-dir=' + join(dir, 'profile')], {
      stdio: 'inherit', cwd: dir, timeout: 120000, killSignal: 'SIGKILL',
      env: { HOME: home, USERPROFILE: home, TMPDIR: temp, TEMP: temp, TMP: temp, PATH: '/usr/bin:/bin',
        LANG: 'zh_CN.UTF-8', XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, XDG_DATA_HOME: home,
        npm_config_offline: 'true', LIBRARY_DYNAMIC: String(report.dynamic), LIBRARY_KEY: key, ...(process.env.DISPLAY ? { DISPLAY: process.env.DISPLAY } : {}) },
    })
    const file = join(out, phase + '.json')
    const evidence = fs.existsSync(file) ? read(file) : { phase, status: 'missing' }
    report.phases.push(evidence)
    const after = hashes()
    // Search metadata can be rebuilt. Ensure this storage scope contains neither
    // original file copies nor readable excerpts, independently of the UI.
    const library = join(home, '.agentos', 'library')
    if (fs.existsSync(library)) {
      const files = fs.readdirSync(library, { recursive: true }).map(file => join(library, file))
        .filter(file => fs.statSync(file).isFile())
      assert.ok(files.length > 0)
      for (const file of files) {
        assert.ok(!Object.values(before).includes(hash(file)), 'original file copied into library storage')
        const body = fs.readFileSync(file)
        for (const value of [first, updated, forbidden, 'Harbor survey maps']) {
          assert.equal(body.includes(value), false, 'readable document text persisted to library storage')
        }
      }
      evidence.storageFilesChecked = files.length
    }
    evidence.originalsUnchanged = json(before) === json(after)
    write(join(out, 'report.json'), report)
    assert.deepEqual(after, before, 'original files must stay intact')
    if (result.error) throw result.error
    assert.equal(result.status, 0, phase + ' ' + (result.signal || evidence.reason || 'exited abnormally'))
    assert.equal(evidence.pid, result.pid)
    assert.equal(evidence.status, 'passed')
  }
  console.log('PASS library · ' + (singlePhase || 'two cold starts') + ' ·', join(out, 'report.json'))
}

async function desktop() {
  const { app, BrowserWindow, dialog, globalShortcut, ipcMain, nativeTheme, protocol, session, shell } = require('electron')
  const dir = process.cwd(), home = join(dir, 'home'), profile = join(dir, 'profile'), out = join(dir, 'evidence')
  const phase = process.argv[2]
  const readOnly = phase === 'standalone' || phase === 'restricted'
  assert.ok((phases.includes(phase) || readOnly) && process.env.LIBRARY_KEY &&
    process.env.LIBRARY_KEY === fs.readFileSync(join(dir, '.run'), 'utf8'))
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
  globalThis.fetch = async () => { throw Error('Offline library check') }
  const checks = [], shots = [], errors = [], requests = []
  let chooser, win
  shell.openExternal = shell.openPath = async () => { errors.push('unexpected OS navigation'); return '' }
  shell.showItemInFolder = () => errors.push('unexpected reveal')
  dialog.showOpenDialog = async (...args) => {
    assert.ok(chooser && args.at(-1).properties.includes(chooser.kind))
    const filePaths = [join(home, chooser.name)]
    chooser = undefined
    return { canceled: false, filePaths }
  }
  const restrict = fn => (file, ...args) =>
    fn(file === join(dir, 'codex.cjs') ? file : join(dir, 'disabled-command'), ...args)
  for (const method of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
    const original = cp[method]
    cp[method] = restrict(original)
    if (original[promisify.custom]) cp[method][promisify.custom] = restrict(original[promisify.custom])
  }
  syncBuiltinESMExports()
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, handler) => handle(channel, (event, ...args) => {
    if (channel === 'project-chat:submit-run' || channel === 'project-chat:edit-and-submit-run') requests.push({ channel, refs: args[0].libraryRefs ?? [] })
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
    phase, pid: process.pid, status, checks, shots, requests, calls: calls(), errors, reason,
  })
  const pass = line => { checks.push(line); save('running'); console.log('✓', phase, line) }
  const js = code => win.webContents.executeJavaScript(code, true)
  const q = selector => 'document.querySelector(' + json(selector) + ')'
  const by = id => '[data-testid="library-' + id + '"]'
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
  const click = async (sel, trusted = false) => {
    await ready(sel)
    await js(q(sel) + '.scrollIntoView({block:"nearest"})')
    await wait('(()=>{const e=' + q(sel) + ';if(!e)return false;const r=e.getBoundingClientRect();' +
      'return e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})()', 'unobstructed ' + sel)
    if (!trusted) return js(q(sel) + '.click()')
    const debuggerApi = win.webContents.debugger
    debuggerApi.attach('1.3')
    try {
      // A completed turn can still move the previous answer during scroll anchoring.
      // Only send actual pointer events once the same anchor holds still under the pointer.
      let point
      await wait(async () => {
        const next = await js('(()=>{const e=' + q(sel) + ';if(!e)return;const r=e.getBoundingClientRect();' +
          'const x=r.left+r.width/2,y=r.top+r.height/2;return e.contains(document.elementFromPoint(x,y))?{x,y}:null})()')
        const stable = next && point && next.x === point.x && next.y === point.y
        point = next
        return stable
      }, 'stable target ' + sel)
      for (const type of ['mousePressed', 'mouseReleased']) {
        await debuggerApi.sendCommand('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
      }
    } finally { debuggerApi.detach() }
  }
  const dropFile = async file => {
    const point = await js('(()=>{const r=' + q(by('page')) + '.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()')
    const debuggerApi = win.webContents.debugger
    debuggerApi.attach('1.3')
    try {
      for (const type of ['dragEnter', 'dragOver', 'drop']) {
        await debuggerApi.sendCommand('Input.dispatchDragEvent', {type, ...point, data: {
          items: [], files: [file], dragOperationsMask: 1,
        }})
      }
    } finally { debuggerApi.detach() }
  }
  const fill = async (sel, value) => {
    await ready(sel)
    await js('(()=>{const el=' + q(sel) + ';el.focus();Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,' +
      json(value) + ');el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}))})()')
    await wait(q(sel) + '.value===' + json(value))
  }
  const shot = async name => {
    await pause(180)
    const file = phase + '-' + name + '.png'
    const image = await win.webContents.capturePage()
    assert.ok(!image.isEmpty(), 'empty capture')
    fs.writeFileSync(join(out, file), image.resize({ width: win.getContentSize()[0] }).toPNG())
    shots.push(file)
  }
  const workspace = () => js('window.desktop.getChatWorkspace()')
  const snapshot = () => js('window.desktop.library.snapshot()')
  const press = id => click(by(id))
  const choose = async (kind, name, button) => {
    chooser = { kind, name }
    await press(button)
    await wait(() => !chooser, 'system chooser')
  }
  const saveForm = async () => {
    await press('btn-save')
    await wait('!' + visible(by('btn-save')), 'editor closes')
  }
  const open = async () => {
    await press('nav')
    await ready(by('page'))
    await ready(by('btn-add'))
  }
  const back = async () => {
    await click('.app-thread-select')
    await ready('#chat-input')
  }
  const changeAccess = async (id, mode) => {
    await press('group-' + id)
    await press('btn-edit-group')
    if (mode === 'projects') {
      const original = await js(q(by('input-description')) + '.value')
      const proposed = '海洋观察手册和附录的检索说明。'
      await press('description-start')
      await see('.lib-description', paper)
      await see('.lib-description', supplement)
      assert.equal(await js(q('.lib-description') + '.innerText.includes(' + json(withheld) + ')'), false)
      await shot('description')
      await press('description-confirm')
      await see(by('description-result'), proposed)
      assert.equal(await js(q(by('input-description')) + '.value'), original)
      await press('description-use')
      assert.equal(await js(q(by('input-description')) + '.value'), proposed)
      assert.equal((await snapshot()).groups[0].description, original)
      pass('同意拟写前展示两个文件名，固定模型仅收到组内文件名，手动填入后仍需保存')
    }
    await fill(by('select-access'), mode)
    if (mode === 'projects') {
      const projectId = (await snapshot()).projects.find(p => p.name === project).id
      await press('project-' + projectId)
      await shot('permission')
    }
    await saveForm()
    assert.equal((await snapshot()).groups[0].access, mode)
  }
  const setEnabled = async enabled => {
    await press('btn-access')
    await ready(by('input-enabled'))
    assert.equal(await js(q(by('input-enabled')) + '.checked'), !enabled)
    await press('input-enabled')
    await saveForm()
    assert.equal((await snapshot()).enabled, enabled)
  }
  const send = async (message, marker, refs = []) => {
    const count = calls().length
    if (message !== question) await fill('#chat-input', message)
    assert.equal(await js(q('#chat-input') + '.value'), message)
    await click('#btn-send')
    await wait(() => calls().length > count, 'isolated Codex receives prompt')
    assert.deepEqual(requests.at(-1), {channel: 'project-chat:submit-run', refs})
    const found = marker !== 'none'
    const tool = process.env.LIBRARY_DYNAMIC === 'true' ? (found ? 'read' : 'denied') : 'not-requested'
    assert.deepEqual(calls()[count], { marker, tool, citation: found, private: false, path: false, model })
    await wait(async () => {
      const messages = (await workspace()).threads[0].chatState.items.filter(item => item.type === 'message')
      if (messages.at(-2)?.content !== message || messages.at(-1)?.status !== 'done') return false
      assert.equal(messages.at(-2).role, 'user')
      assert.ok(messages.at(-1).content.includes(found ? '#agentos-library/' : '本轮没有查阅资料'))
      return true
    }, 'user history contains only the question and reply')
    await wait(() => !fs.readdirSync(join(dir, 'tmp')).some(f => f.startsWith('aglib-')), 'turn capability released')
    assert.equal(calls().length, count + 1)
    await ready('#chat-input')
  }
  const citation = '#chat-transcript .assistant-markdown__html a[href^="#agentos-library/"]'
  const removeReference = async () => {
    await click(by('reference') + ' .composer-attachment__remove')
    await wait('!' + visible(by('reference')))
  }
  const addReference = async name => {
    await fill('#chat-input', '@library:' + name)
    await click('.composer-autocomplete-option[data-kind="library"][data-mm-label="' + name + '"]')
    await see(by('reference'), name)
  }
  const changeWidth = async (width, height, theme) => {
    win.setMinimumSize(600, 520)
    win.setContentSize(width, height)
    win.setBackgroundColor(theme === 'dark' ? '#242424' : '#f2f2f2')
    nativeTheme.themeSource = theme
    await wait('innerWidth===' + width, 'resized to ' + width)
    await pause(220)
  }
  const interact = async () => {
    if (readOnly) {
      await ready(by('nav'))
      await open()
      await press('btn-add')
      await choose('openDirectory', folder, 'btn-folders')
      await saveForm()
      const data = await snapshot()
      if (phase === 'standalone') assert.deepEqual(data.projects, [])
      else {
        assert.equal(data.projects[0].name, project)
        assert.equal((await workspace()).projects[0].space.allowNewChat, false)
      }
      const doc = data.documents.find(d => d.name === paper)
      assert.ok(doc)
      await press('document-' + data.sources[0].id + '-' + doc.id)
      await see(by('text'), first)
      assert.equal(await js(q(by('btn-ask')) + '.disabled'), true)
      await wait('!' + visible('.lib-notice'))
      await shot('read')
      if (phase === 'restricted') {
        pass('项目不允许添加对话且无旧会话时，仍可阅读，询问 AI 禁用')
        return
      }
      const image = data.documents.find(d => d.name === '潮汐图.png')
      assert.ok(image)
      await press('document-' + data.sources[0].id + '-' + image.id)
      await wait(q(by('image')) + '?.naturalWidth===1','image pixels')
      await click('.lib-zoom button:last-child')
      await see('.lib-zoom','%')
      await click('.lib-zoom button:first-child')
      await see('.lib-zoom','自动')
      pass('链接目录内的 PNG 可显示、放大和恢复适应窗口')
      await press('document-' + data.sources[0].id + '-' + doc.id)
      await see(by('text'),first)
      await changeWidth(844, 665, 'dark')
      await shot('dark')
      await click('.memory-standalone > button')
      await ready(by('nav'))
      pass('尚无项目时可添加与预览，询问 AI 禁用，可回到初始化页')
      return
    }
    await ready('#chat-input')
    if (phase === 'link') {
      await fill('#chat-input', question)
      await open()
      assert.equal((await snapshot()).sources.length, 0)
      await shot('empty')
      await press('btn-group')
      await fill(by('input-group'), group)
      await fill(by('input-description'), '沿海观察手册、回访与附录。')
      assert.equal(await js(q(by('select-access')) + '.value'), 'manual')
      await saveForm()
      const groupId = (await snapshot()).groups[0].id
      await press('btn-add')
      await choose('openDirectory', folder, 'btn-folders')
      assert.equal(await js(q(by('membership-' + groupId)) + '.checked'), true)
      await shot('folder')
      await saveForm()
      await press('group-all')
      await press('btn-add')
      await choose('openFile', withheld, 'btn-files')
      await saveForm()
      await wait(async () => {
        const state = await snapshot()
        return state.progress.total === 3 && state.progress.done === 3
      }, 'three documents indexed')
      const { sources, documents, progress } = await snapshot()
      assert.equal(progress.failed, 0)
      const source = sources.find(s => s.kind === 'folder')
      const paperId = documents.find(doc => doc.name === paper).id
      const pdfId = documents.find(doc => doc.name === supplement).id
      const manual = sources.find(s => s.kind === 'file')
      assert.deepEqual(manual.groupIds, [])
      await dropFile(join(home, withheld))
      await see('dialog.lib-modal[open]', withheld)
      await fill(by('input-path'), join(home, folder))
      await saveForm()
      assert.equal((await snapshot()).sources.length, 2, 'pasted duplicate path must not duplicate the source')
      assert.deepEqual(source.groupIds, [groupId])
      write(join(dir, 'ids.json'), { groupId, paperId, fileId: manual.id, folderId: source.id })
      pass('从空库新建手动组，选择文件夹和另一个未分组文件，三份资料完成索引，拖入文件及粘贴路径均不重复添加')

      await press('group-' + groupId)
      const folderButton = by('source-' + source.id)
      await ready(folderButton)
      if (await js(q(folderButton) + '.getAttribute("aria-expanded")==="false"')) await click(folderButton)
      await press('document-' + source.id + '-' + pdfId)
      await see(by('text'), 'Field notes')
      await press('btn-next')
      await see(by('text'), 'Harbor survey maps')
      assert.equal(await js(q(by('input-page')) + '.value'), '2')
      await wait('!' + visible('.lib-notice'))
      await shot('pdf')
      await fill(by('input-search'), '琥珀海岸')
      await see(by('hit-0'), paper)
      await press('hit-0')
      await see(by('text'), first)
      await shot('search')
      await changeWidth(880, 720, 'dark')
      await see(by('text'), first)
      assert.ok(await js('document.documentElement.scrollWidth<=innerWidth+1'))
      await shot('narrow-dark')
      await changeWidth(1440, 880, 'light')
      pass('PDF 从第一页翻至第二页，检索 Markdown 正文，窄窗深色下阅读匹配结果')
      await press('btn-ask')
      await see(by('reference'), paper)
      await ready(by('reference-notice'))
      assert.equal(await js(q('#chat-input') + '.value'), question)
      await shot('ask-draft')
      await removeReference()
      await addReference(group)
      await removeReference()
      await addReference(paper)
      await fill('#chat-input', question)
      assert.deepEqual(calls(), [])
      assert.deepEqual(requests, [])
      await send(question, 'original', [{kind:'document', id:paperId}])
      pass('询问 AI 保留原草稿且不自动发送，@ 选择与移除分组和文件，仅发送指定资料')
      await send('确认蓝鲸回访次数。', 'none')
      pass('手动引用仅限一轮，下一次发言未附资料片段或工具')
      await click(citation, true)
      await see(by('text') + ' [data-line="3"] mark', first)
      await shot('citation')
      pass('真实鼠标事件点击回答引用，返回对应文件和高亮行')

      await changeAccess(groupId, 'projects')
      await back()
      await send('蓝鲸回访次数和间隔是多少？', 'original')
      await wait('document.querySelectorAll(' + json(citation) + ').length===2')
      await wait('document.querySelectorAll(\'[data-transcript-item-id$="-library"]\').length===2')
      await js('document.querySelectorAll(' + json(citation) + ')[1].scrollIntoView({block:"center"})')
      const activityId = await js('document.querySelectorAll(\'[data-transcript-item-id$="-library"]\')[1].getAttribute("data-transcript-item-id")')
      const activity = '[data-transcript-item-id=' + json(activityId) + ']'
      await click(activity + ' > summary')
      const hostLink = activity + ' .library-activity-sources a[href^="#agentos-library/"]'
      await see(hostLink, paper)
      await shot('automatic')
      await click(hostLink, true)
      await see(by('text') + ' [data-line="3"] mark', first)
      pass('展开查阅活动，直接从应用记录的来源定位到原文，不依赖模型生成的引用')
      pass('选定项目后自行检索，固定回复程序收到相关原文和引用，未带入未授权来源')
      await press('group-' + groupId)
      await press('btn-ask-group')
      await see(by('reference'), group)
      await send(pdfQuestion, 'pdf', [{kind:'group', id:groupId}])
      await click('#chat-transcript .assistant-markdown__html a[href$="/p2"]', true)
      await see(by('text'), 'Harbor survey maps')
      assert.equal(await js(q(by('input-page')) + '.value'), '2')
      await shot('pdf-citation')
      pass('整组提问命中 PDF 第二页，点击回答里的页码直接定位至原文')
      await setEnabled(false)
      await back()
      await send('回顾蓝鲸回访次数和间隔。', 'none')
      pass('暂停后新回合不带入资料，先前的原文引用仍可见')
      return
    }

    const { groupId, paperId, fileId, folderId } = read(join(dir, 'ids.json'))
    await click('#chat-transcript .assistant-markdown__html a[href*=\"/L\"]', true)
    await see(by('reader'), '原文件有更新')
    await see(by('text'), updated)
    await shot('changed')
    const state = await snapshot()
    assert.equal(state.enabled, false)
    assert.equal(state.groups[0].id, groupId)
    assert.equal(state.groups[0].access, 'projects')
    assert.equal(state.sources.find(s => s.id === fileId).status, 'missing')
    assert.ok(state.documents.some(doc => doc.name === '新资料.txt'))
    assert.ok(state.documents.some(doc => doc.id === paperId))
    pass('再次打开后保留暂停与授权设置，旧引用可见原文变化，并发现目录新增文件及失联来源')
    await setEnabled(true)
    await back()
    await send('不要查资料库，复述蓝鲸回访次数。', 'none')
    await send('现在蓝鲸回访次数是多少？', 'updated')
    pass('明确跳过只影响本轮，下一轮读取新版本')
    await open()
    await changeAccess(groupId, 'manual')
    await back()
    await send('再查一次蓝鲸回访次数。', 'none')
    await open()
    await press('group-all')
    await press('manage-' + fileId)
    await choose('openFile', moved, 'btn-relink')
    await see('dialog.lib-modal[open]', moved)
    await saveForm()
    assert.equal((await snapshot()).sources.find(s => s.id === fileId).name, moved)
    for (const id of [fileId, folderId]) {
      await press('manage-' + id)
      await press('btn-remove')
      await saveForm()
    }
    assert.deepEqual((await snapshot()).sources, [])
    await shot('unlinked')
    pass('撤回分组授权后不再主动查阅，失联文件重新定位后可移除文件和目录链接')
  }
  try {
    await import(pathToFileURL(join(dir, 'dist-electron/main.js')).href)
    await wait(() => Boolean((win = BrowserWindow.getAllWindows().find(w =>
      w.webContents.getURL().split('#')[0].endsWith('/dist/index.html')))), 'production window')
    assert.equal(win.isVisible(), false)
    await changeWidth(1440, 880, 'light')
    await interact()
    assert.deepEqual(errors, [])
    assert.equal(requests.length, readOnly ? 0 : phase === 'link' ? 5 : 3)
    assert.equal(calls().length, readOnly ? 0 : phase === 'link' ? 5 : 8)
    assert.ok(!chooser)
    if (!readOnly && process.env.LIBRARY_DYNAMIC === 'true') pass('原生只读工具按回合复核权限，有权时读到指定行，撤回后拒绝相同 ID')
    app.once('will-quit', () => { save(errors.length ? 'failed' : 'passed') })
    app.quit()
  } catch (error) {
    console.error(phase, error, errors)
    if (win && !win.isDestroyed()) {
      try {
        console.error((await js('document.body.innerText')).slice(-1300))
        await shot('failed')
      } catch (captureError) { console.error(captureError) }
    }
    save('failed', error.message)
    app.exit(1)
  }
}

if (process.versions.electron) desktop().catch(error => { console.error(error); require('electron').app.exit(1) })
else {
  run()
  run('standalone')
  run('restricted')
}
