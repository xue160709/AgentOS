// Start the built production main and interact through its real BrowserWindow, preload and IPC.
// The project, history, credentials and home directory are isolated. No model session or user data is needed.
const {
  app,
  BrowserWindow,
  dialog,
  protocol,
  globalShortcut,
  session,
  nativeTheme,
  shell,
  safeStorage,
} = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { createServer } = require('node:http')
const { setTimeout: pause } = require('node:timers/promises')
const root = path.resolve(__dirname, '..')
const live = process.argv.includes('--live-mcp')
const empty = process.argv.includes('--empty-project')
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'agentos-mcp-main-')))
const home = path.join(scratch, 'home'),
  profile = path.join(scratch, 'profile'),
  project = path.join(home, '入门练习')
const out = process.env.MCP_EVIDENCE || path.join(root, 'test-results', 'mcp-main')
for (const dir of [project, profile, out]) fs.mkdirSync(dir, { recursive: true })
const now = Date.now()
const write = (filename, value) => fs.writeFileSync(path.join(profile, filename), JSON.stringify(value))
write('chat-workspace.json', {
  activeProjectId: 'p1',
  activeThreadId: 'home',
  projects: [{ id: 'p1', name: '入门练习', path: project, createdAt: now, updatedAt: now }],
  threads: [
    {
      id: 'home',
      projectId: 'p1',
      title: '我的对话',
      createdAt: now,
      updatedAt: now,
      chatState: {
        model: 'sonnet',
        items: [{ id: 'note', type: 'message', role: 'user', content: '第一次使用工具连接', status: 'done' }],
      },
    },
  ],
  sidebarPrefs: { collapsed: false, collapsedProjectIds: [], projectOrderIds: ['p1'] },
})
if (empty)
  write('chat-workspace.json', {
    projects: [],
    threads: [],
    workspaceTabs: [],
    activeProjectId: '',
    activeThreadId: '',
  })
write(
  'cli-release-checks.json',
  Object.fromEntries(['claude-code', 'codex', 'deepseek-harness', 'antigravity'].map((id) => [id, { at: now }])),
)
app.setPath('home', home)
app.setPath('userData', profile)
app.setPath('sessionData', profile)
process.env.HOME = home
process.env.npm_config_offline = 'true'
for (const name of Object.keys(process.env))
  if (
    /^(AGENTOS_HOME|CODEX_HOME|CLAUDE_CONFIG_DIR|DSH_HOME|VITE_DEV_SERVER_URL|ANTHROPIC_.*|CLAUDE_CODE_.*|.*API_KEY|.*_TOKEN)$/.test(
      name,
    )
  )
    delete process.env[name]
app.commandLine.appendSwitch('disable-background-networking')
const privileged = [
  {
    scheme: 'agentos-static',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false, stream: true },
  },
  { scheme: 'agentos', privileges: { standard: true, secure: true } },
]
protocol.registerSchemesAsPrivileged(privileged)
protocol.registerSchemesAsPrivileged = (schemes) => assert.deepEqual(schemes, privileged)
app.setAsDefaultProtocolClient = () => false
app.setLoginItemSettings = () => {}
globalShortcut.register = () => false
app
  .whenReady()
  .then(() =>
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) =>
      done({ cancel: true }),
    ),
  )
// Test doubles keep all OAuth credentials and browser navigation inside the isolated fixture.
// The real SDK, callback listener, HTTP transport, refresh flow, persistence and IPC stay in use.
const sealed = new Map()
safeStorage.isEncryptionAvailable = () => true
safeStorage.getSelectedStorageBackend = () => 'mock'
safeStorage.encryptString = (text) => {
  const key = String(sealed.size)
  sealed.set(key, text)
  return Buffer.from(key)
}
safeStorage.decryptString = (bytes) => sealed.get(bytes.toString())
let origin,
  allowLogin = false,
  opened = 0
const grants = []
const reply = (res, data) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
const calls = []
const fixture = createServer(async (req, res) => {
  if (req.url === '/metadata') return reply(res, { resource: origin + '/private', authorization_servers: [origin] })
  if (req.url.startsWith('/.well-known/oauth-authorization-server'))
    return reply(res, {
      issuer: origin,
      authorization_endpoint: origin + '/authorize',
      token_endpoint: origin + '/token',
      registration_endpoint: origin + '/register',
      response_types_supported: ['code'],
      code_challenge_methods_supported: ['S256'],
    })
  if (req.method !== 'POST') return res.writeHead(405).end()
  let input = ''
  for await (const part of req) input += part
  if (req.url === '/register') return reply(res, { ...JSON.parse(input), client_id: 'test-only' })
  if (req.url === '/token') {
    grants.push(new URLSearchParams(input).get('grant_type'))
    return reply(res, {
      token_type: 'Bearer',
      access_token: 'temporary-fixture-access-' + grants.length,
      refresh_token: 'fixture-refresh',
      expires_in: grants.length === 1 ? 1 : 3600,
    })
  }
  if (req.url === '/manual-token' && req.headers.authorization !== 'Bearer sample-updated')
    return res.writeHead(401).end('needs token')
  if (req.url === '/private' && req.headers.authorization !== 'Bearer temporary-fixture-access-2')
    return res
      .writeHead(401, { 'WWW-Authenticate': 'Bearer resource_metadata="' + origin + '/metadata", scope="notes.read"' })
      .end()
  const q = JSON.parse(input)
  calls.push(q.method)
  if (q.id === undefined) return res.writeHead(202).end()
  const result =
    q.method === 'initialize'
      ? {
          protocolVersion: q.params.protocolVersion,
          serverInfo: { name: 'Guide', version: '1' },
          capabilities: { tools: {} },
        }
      : {
          tools: [{ name: q.params?.cursor ? 'get_events' : 'read_calendar', inputSchema: { type: 'object' } }],
          nextCursor: q.params?.cursor ? undefined : 'page2',
        }
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: q.id, result }))
})
let win
const run = (code) => win.webContents.executeJavaScript(code, true)
const element = (s) => 'document.querySelector(' + JSON.stringify(s) + ')'
const wait = async (check, label) => {
  for (let n = 0; n < 450; n++) {
    if (await check()) return
    await pause(65)
  }
  throw Error('Timeout: ' + label)
}
const visible = async (s) => wait(() => run('!!' + element(s)), s)
const click = async (s) => {
  await visible(s)
  await run(element(s) + '.click()')
  await pause(100)
}
const capture = async (name) => {
  await pause(200)
  const image = await win.webContents.capturePage()
  fs.writeFileSync(path.join(out, name + '.png'), image.resize({ width: win.getContentSize()[0] }).toPNG())
}
const errors = []
const timed = setTimeout(() => {
  console.error('timeout')
  app.exit(2)
}, 110000)
async function verify() {
  await new Promise((ok, fail) => {
    fixture.once('error', fail)
    fixture.listen(0, '127.0.0.1', ok)
  })
  origin = 'http://127.0.0.1:' + fixture.address().port
  const fetch = globalThis.fetch
  shell.openExternal = async (address) => {
    const page = new URL(address)
    assert.equal(page.origin + page.pathname, origin + '/authorize')
    assert.equal(page.searchParams.get('scope'), 'notes.read')
    assert.equal(page.searchParams.get('code_challenge_method'), 'S256')
    opened++
    const redirect = new URL(page.searchParams.get('redirect_uri'))
    assert.equal(redirect.hostname, '127.0.0.1')
    assert.equal(redirect.pathname, '/mcp/oauth/callback')
    redirect.searchParams.set('state', page.searchParams.get('state'))
    redirect.searchParams.set(allowLogin ? 'code' : 'error', allowLogin ? 'fixture' : 'access_denied')
    assert.equal((await fetch(redirect)).status, 200)
  }
  globalThis.fetch = (url, opts) => {
    const address = new URL(url instanceof Request ? url.url : url)
    if (address.origin !== origin && !(live && address.href === 'https://learn.microsoft.com/api/mcp'))
      return Promise.reject(Error('External traffic disabled'))
    return fetch(url, opts)
  }
  app.on('browser-window-created', (_, w) =>
    w.webContents.on('console-message', (_, level, msg) => {
      if (level >= 3) errors.push(msg.slice(0, 140))
    }),
  )
  await import(pathToFileURL(path.join(root, 'dist-electron/main.js')).href)
  await wait(
    () =>
      !!(win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().split('#')[0].endsWith('/dist/index.html'),
      )),
    'production main',
  )
  win.setContentSize(1120, 740)
  nativeTheme.themeSource = 'light'
  if (empty) {
    await visible('form.app-shell-empty__panel')
    await run("location.hash='settings/mcp'")
    await pause(500)
    const selector = '[data-testid=mcp-settings-no-project-empty]'
    assert.ok(
      await run('!!' + element(selector)),
      'MCP deep link must keep the requested destination before project setup',
    )
    await capture('production-empty')
    let picked = false
    dialog.showOpenDialog = async () => ({ canceled: !picked, filePaths: picked ? [project] : [] })
    await click(selector + ' button.btn-primary')
    assert.ok(await run('!!' + element(selector)), 'cancel stays in settings')
    picked = true
    await click(selector + ' button.btn-primary')
    await visible('[data-testid=mcp-preset-learn]')
    await click('[data-testid=mcp-preset-learn]')
    assert.equal(await run('document.querySelector(".mcp-scope :checked").value'), 'current')
    assert.ok((await run('document.body.innerText')).includes('入门练习'))
    await capture('production-selected')
    assert.deepEqual(calls, [])
    assert.deepEqual(errors, [])
    fs.writeFileSync(
      path.join(out, 'empty.json'),
      JSON.stringify(
        {
          deepLink: true,
          cancelKeepsRoute: true,
          selected: true,
          noAutomaticRequests: true,
          fixtureFolderPicker: true,
        },
        null,
        2,
      ),
    )
    console.log('MCP first-run empty project, cancel, select project and resume connection PASSED')
    return
  }
  await click('#btn-footer-settings')
  await click('[data-settings-category="mcp"]')
  await visible('[data-testid=mcp-preset-learn]')
  await capture('production-settings')
  await click('[data-testid=mcp-add]')
  await click('[data-testid=mcp-link]')
  await visible('.mcp-form input')
  await run(
    '((input)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,' +
      JSON.stringify(origin + '/mcp') +
      ');input.dispatchEvent(new Event("input",{bubbles:true}))})(' +
      element('.mcp-form input') +
      ')',
  )
  await click('.mcp-form button[type=submit]')
  await visible('[data-testid=mcp-connect]')
  assert.equal(await run('document.querySelector(".mcp-scope :checked").value'), 'current')
  assert.deepEqual(calls, [])
  await click('[data-testid=mcp-connect]')
  await visible('.mcp-tools')
  const globals = () => run('window.desktop.getGlobalMcpSettings()')
  const initial = await globals()
  const server = initial.settings.mcpServers[0]
  assert.equal(initial.settings.mcpServerProbeCache[server.name].tools.length, 2)
  assert.deepEqual(server.projectPaths, [project])
  await click('.mcp-tools summary')
  await capture('production-detail')
  assert.equal(calls.filter((c) => c === 'tools/list').length, 2)
  // IPC must resolve the saved ID, never execute an unsaved definition from the renderer.
  const invalid = await run('window.desktop.testGlobalMcpServer(' + JSON.stringify({ ...server, id: 'missing' }) + ')')
  assert.equal(invalid.ok, false)
  const count = calls.length
  win.webContents.reload()
  await visible('[data-testid=mcp-connections]')
  assert.equal((await globals()).settings.mcpServers[0].id, server.id)
  assert.equal(calls.length, count, 'loading settings must not initiate a second connection')
  const fill = async (selector, text) => {
    await visible(selector)
    await run(
      '((input)=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),"value").set.call(input,' +
        JSON.stringify(text) +
        ');input.dispatchEvent(new Event("input",{bubbles:true}))})(' +
        element(selector) +
        ')',
    )
  }
  const importItem = async (name, config) => {
    await click('[data-testid=mcp-add]')
    await click('[data-testid=mcp-json]')
    await fill('.mcp-form textarea', JSON.stringify({ mcpServers: { [name]: config } }))
    await click('.mcp-form button[type=submit]')
    await visible('[data-testid=mcp-connect]')
  }
  await importItem('notebook', { url: origin + '/private' })
  await click('[data-testid=mcp-connect]')
  await visible('[data-testid=mcp-login]:enabled')
  assert.equal(opened, 0)
  await capture('production-login')
  await click('[data-testid=mcp-login]')
  await visible('.mcp-feedback [role=alert]')
  assert.equal(opened, 1)
  assert.equal((await globals()).settings.mcpServers.find((s) => s.name === 'notebook').signedIn, false)
  allowLogin = true
  await click('[data-testid=mcp-login]')
  await visible('[data-testid=mcp-logout]:enabled')
  await visible('.mcp-tools')
  const loggedIn = (await globals()).settings
  assert.equal(loggedIn.mcpServerProbeCache.notebook.status, 'connected')
  assert.equal(loggedIn.mcpServers.find((s) => s.name === 'notebook').signedIn, true)
  assert.doesNotMatch(JSON.stringify(loggedIn), /temporary-fixture-access|fixture-refresh/)
  assert.doesNotMatch(
    fs.readFileSync(path.join(profile, 'agent-mode-settings.json'), 'utf8'),
    /temporary-fixture-access|fixture-refresh/,
  )
  assert.deepEqual(grants, ['authorization_code', 'refresh_token'])
  await capture('production-authorized')
  await run('window.confirm=()=>true;void 0')
  await click('[data-testid=mcp-logout]')
  await visible('[data-testid=mcp-enable]')
  assert.equal((await globals()).settings.mcpServers.find((s) => s.name === 'notebook').signedIn, false)
  await click('.mcp-back')
  await importItem('access-token', {
    url: origin + '/manual-token',
    headers: { Authorization: 'Bearer sample-invalid' },
  })
  await click('[data-testid=mcp-connect]')
  await visible('[data-testid=mcp-recovery-hint]')
  assert.match(await run(element('[data-testid=mcp-edit]') + '.innerText'), /更新访问令牌/)
  await click('[data-testid=mcp-edit]')
  assert.ok(
    await run('!!document.querySelector(".mcp-form input[type=password]")'),
    'updating an invalid credential must open the token field',
  )
  assert.equal(await run('document.querySelector(".mcp-form input[type=password]").value'), '')
  await capture('production-repair')
  await fill('.mcp-form input[type=password]', 'sample-updated')
  await click('[data-testid=mcp-connect]')
  await visible('.mcp-tools')
  const updated = await globals()
  assert.equal(updated.settings.mcpServerProbeCache['access-token'].status, 'connected')
  assert.doesNotMatch(JSON.stringify(updated), /sample-invalid|sample-updated/)
  assert.doesNotMatch(
    fs.readFileSync(path.join(profile, 'agent-mode-settings.json'), 'utf8'),
    /sample-invalid|sample-updated/,
  )
  await click('.mcp-back')
  const marker = path.join(scratch, 'started.txt')
  const localFile = path.join(scratch, 'local.cjs')
  fs.writeFileSync(
    localFile,
    'require("node:fs").writeFileSync(' +
      JSON.stringify(marker) +
      ',process.cwd());' +
      'require("node:readline").createInterface({input:process.stdin}).on("line",line=>{const {id,method,params}=JSON.parse(line);if(id==null)return;' +
      'const result=method==="initialize"?{protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"local",version:"1"}}:{tools:[{name:"find_notes",inputSchema:{type:"object"}}]};' +
      'console.log(JSON.stringify({jsonrpc:"2.0",id,result}))})',
  )
  await importItem('local', { command: 'node', args: [localFile], cwd: project })
  assert.equal(fs.existsSync(marker), false)
  assert.equal(await run(element('[data-testid=mcp-connect]') + '.disabled'), true)
  await click('[data-testid=mcp-trust]')
  await click('[data-testid=mcp-connect]')
  await visible('.mcp-tools')
  assert.equal(fs.readFileSync(marker, 'utf8'), project)
  const local = (await globals()).settings
  assert.equal(local.mcpServerProbeCache.local.tools[0].name, 'find_notes')
  assert.ok(!JSON.stringify(local).includes(localFile))
  assert.ok(!fs.readFileSync(path.join(profile, 'agent-mode-settings.json'), 'utf8').includes(localFile))
  if (live) {
    await click('.mcp-back')
    await click('[data-testid=mcp-preset-learn]')
    await click('[data-testid=mcp-connect]')
    await visible('[data-testid=mcp-example]')
    await click('[data-testid=mcp-example]')
    await visible('[data-testid=mcp-result]')
    const output = await run(element('[data-testid=mcp-result]') + '.innerText')
    assert.match(output, /文字|文本/)
    assert.doesNotMatch(output, /\{"content"/)
    await capture('production-guide')
    assert.equal(await run('!!' + element('[data-testid=mcp-chat]')), false)
    await click('[data-testid=mcp-setup-model]')
    await wait(
      () => run("location.hash.startsWith('#settings/general') && !document.querySelector('.mcp-center')"),
      'go directly to model settings',
    )
    await capture('production-setup')
    console.log('Verified live Microsoft Learn example in production without login and handoff to model setup')
  }
  assert.deepEqual(errors, [])
  fs.writeFileSync(
    path.join(out, 'production.json'),
    JSON.stringify(
      {
        calls,
        errors,
        liveGuideAndSetup: live,
        manualTokenRecovery: true,
        oauth: { grants, opened, cancelled: true, loggedOut: true, fixtureBrowserAndVault: true },
        local: { trustRequired: true, cwd: true, credentialsMasked: true },
        tools: 2,
        reloaded: true,
        scope: 'current',
        invalidReferenceRejected: true,
      },
      null,
      2,
    ),
  )
  console.log(
    'MCP production main, settings navigation, link preview, IPC, SDK pagination, persistence, reload, login/cancel/refresh/logout, local trust and working directory PASSED',
  )
}
verify()
  .then(() => {
    clearTimeout(timed)
    fixture.close()
    app.exit(0)
  })
  .catch(async (err) => {
    console.error(err, errors)
    if (win && !win.isDestroyed()) {
      try {
        console.error((await run('document.body.innerText')).slice(0, 430))
        await capture('failure-main')
      } catch {}
    }
    app.exit(1)
  })
