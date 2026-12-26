// Run after vite build. Uses real desktop renderer, preload, preference store, MCP SDK and connection service.
// Isolated workspace / credentials. --live-mcp explicitly opts into a small set of public read-only requests.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const live = process.argv.includes('--live-mcp')
function fixture({ load, profile, adapter, workspace }) {
  const { AgentModeSettingsStore } = load('electron/agent-mode-settings-store.ts')
  const { McpService } = load('electron/mcp-service.ts')
  const store = new AgentModeSettingsStore(profile, {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(text),
    decryptString: (bytes) => bytes.toString(),
  })
  for (const p of workspace.projects) fs.mkdirSync(p.path, { recursive: true })
  const service = new McpService(store, async () => {
    throw Error('No external browser allowed')
  })
  const fetch = globalThis.fetch
  const allowed = load('src/mcp-connections.ts')
    .MCP_PRESETS.filter((p) => p.demo)
    .map((p) => new URL(p.url).origin)
  const requests = []
  globalThis.fetch = (url, options) => {
    const origin = new URL(url instanceof Request ? url.url : url).origin
    if (!live || !allowed.includes(origin)) throw Error('Unexpected network destination')
    requests.push(origin)
    return fetch(url, options)
  }
  Object.assign(adapter, {
    getAgentModeSettings: (_, dir) => store.getResult(dir),
    saveAgentModeSettings: (_, dir, patch) => store.saveSettings(dir, patch),
    getGlobalMcpSettings: () => store.getGlobalMcpSettings(),
    saveGlobalMcpSettings: (_, payload) => service.save(payload),
    testGlobalMcpServer: (_, s) => service.test(s),
    mcpAction: (_, action, s, root) => service.action(action, s, root),
    cancelMcpOperation: (_, id) => service.cancel(id),
  })
  return {
    profile,
    store,
    requests,
    status: { backendId: 'claude-code' },
    close() {
      service.close()
      globalThis.fetch = fetch
    },
  }
}
async function verify({
  main,
  js,
  value,
  count,
  body,
  click,
  setValue,
  capture,
  until,
  wait,
  pass,
  chat,
  mcpFixture,
  workspace,
}) {
  require('electron').nativeTheme.themeSource = 'light'
  const { store, profile } = mcpFixture
  const run = (src) => js(main, src)
  const go = (hash) => run('location.hash=' + JSON.stringify(hash))
  const id = (name) => '[data-testid="mcp-' + name + '"]'
  const press = (name) => click(main, id(name))
  const see = (selector, timeout = 12000) => until(() => count(main, selector), selector, timeout)
  const snap = async (name) => {
    await wait(150)
    assert.equal(
      await run(
        '!document.querySelector(".mcp-center") || document.querySelector(".mcp-center").scrollWidth<=document.querySelector(".mcp-center").clientWidth+2',
      ),
      true,
      'overflow: ' + name,
    )
    await capture(main, 'mcp-' + name)
  }
  const fill = (selector, text) => setValue(main, selector, text)
  const enabled = async (project, name) =>
    (await store.resolve(project.path)).mcpServers.some((s) => s.name === name && s.enabled)
  const submit = async () => click(main, '.mcp-form button[type=submit]')
  const global = async () => (await store.getGlobalMcpSettings()).settings
  const home = async () => {
    await click(main, '.mcp-back')
    await see(id('add'))
  }
  await run("window.addEventListener('error', e=>console.error(e.error?.stack?.slice(0,700)))")
  await go('settings/mcp')
  await see(id('preset-learn'))
  await snap('01-start')
  assert.equal(await count(main, '.mcp-presets .mcp-line'), 6)
  await press('preset-learn')
  await see(id('connect'))
  assert.equal(await value(main, '.mcp-scope :checked'), 'current')
  await snap('02-confirm')
  assert.equal(mcpFixture.requests.length, 0)
  pass('Opening settings and previewing a service starts nothing, defaults to current project')
  if (live) {
    for (const key of ['learn', 'deepwiki', 'aws', 'cloudflare']) {
      if (key !== 'learn') await press('preset-' + key)
      await press('connect')
      for (let attempt = 1; attempt <= 3; attempt++) {
        await see(id('edit') + ':enabled', 30000)
        if ((await count(main, '.mcp-tools')) && !(await count(main, id('example')))) {
          const state = await store.getGlobalMcpSettings()
          throw Error(
            'Missing demo for ' +
              key +
              ': ' +
              state.settings.mcpServerProbeCache[key].tools.map((t) => t.name).join(', '),
          )
        }
        if (await count(main, id('example'))) break
        if (attempt === 3) throw Error('Probe failed ' + key)
        console.log('Retry', key, (await body(main)).split('测试连接').at(-1).slice(0, 100))
        await snap('network-recovery')
        await press('test')
        await wait(200)
      }
      assert.ok((await body(main)).includes('测试通过'))
      if (key === 'learn') await snap('03-connected')
      for (let attempt = 1; attempt <= 3; attempt++) {
        await press('example')
        await wait(150)
        await see(id('result') + ',.mcp-feedback [role=alert]', 42000)
        if (await count(main, id('result'))) break
        if (attempt === 3) throw Error('Public example failed ' + key)
        console.log('Retry read-only example', key)
      }
      const result = await run('document.querySelector(".mcp-result ol").innerText')
      assert.ok(result.length > 10)
      assert.doesNotMatch(result, /\{"results"|<result>|\{"content"/)
      console.log('Public demo', key, result.slice(0, 180))
      assert.ok((await store.resolve(workspace.projects[0].path)).mcpServers.some((s) => s.name === key && s.enabled))
      assert.ok(!(await store.resolve(workspace.projects[1].path)).mcpServers.some((s) => s.name === key && s.enabled))
      if (key === 'learn') {
        await snap('04-result')
        await press('chat')
        await until(async () => (await value(main, 'textarea.chat-input'))?.includes('图片'), 'editable composer')
        assert.match(await value(main, 'textarea.chat-input'), /Microsoft Learn.*PowerToys/)
        assert.equal(chat.length, 0)
        await snap('05-chat')
        await go('settings/mcp')
        await see(id('manage-learn'))
      } else await home()
      pass(key + ' live tools/list and a real read-only call succeeded only for the current project')
    }
  } else {
    await home()
    // Reproduce the status case using a saved test, never a real npx package or personal config.
    const saved = await store.saveGlobalMcpSettings({
      mcpServers: [{ name: 'chrome-dev', enabled: true, transport: 'stdio', command: 'npx', args: ['--version'] }],
    })
    assert.equal(saved.ok, true)
    const { name, configSignature } = saved.settings.mcpServers[0]
    const probe = {
      serverName: name,
      configSignature,
      status: 'connected',
      checkedAt: '2026-12-26T09:14:48.000Z',
      tools: Array.from({ length: 38 }, (_, i) => ({ name: 'tool_' + i })),
    }
    await store.saveGlobalMcpProbeSnapshot(probe)
    main.webContents.reload()
    await see(id('manage-chrome-dev'))
    await snap('14-idle')
    const expectState = async (kind, timeout = 5000) =>
      see(id('state-chrome-dev') + '[data-state="' + kind + '"]', timeout)
    const turn = (active, status, toolCount = 3) => {
      mcpFixture.status = {
        backendId: 'claude-code',
        active,
        mcpServers: [{ name, configSignature, status, toolCount }],
      }
    }
    const update = () => run("window.dispatchEvent(new CustomEvent('agentos:project-agent-settings-changed'))")
    const rowText = () => run('document.querySelector("[data-testid=mcp-connections]").innerText')
    await expectState('idle')
    assert.match(await rowText(), /未连接/)
    assert.match(await rowText(), /自动连接/)
    assert.match(await rowText(), /上次测试通过.*38 个工具/)
    assert.doesNotMatch(await rowText(), /已连接/)
    await run('window.confirm=()=>{window.localTestPrompts=(window.localTestPrompts||0)+1;return false};void 0')
    await press('test-chrome-dev')
    assert.equal(await run('window.localTestPrompts'), 1)
    assert.equal((await global()).mcpServerProbeCache[name].checkedAt, probe.checkedAt)
    turn(true, 'pending')
    await update()
    await expectState('connecting')
    assert.match(await rowText(), /连接中/)
    await snap('19-connecting')
    turn(true, 'connected')
    await expectState('connected', 9000)
    assert.match(await rowText(), /已连接/)
    assert.match(await rowText(), /3 个工具/)
    assert.match(await rowText(), /上次测试通过.*38 个工具/)
    await snap('15-active')
    turn(true, 'connected', 0)
    await update()
    await until(async () => (await rowText()).includes('本轮对话没有可用的工具'), 'zero live tools')
    assert.match(await rowText(), /上次测试通过.*38 个工具/)
    turn(true, 'connected')
    delete mcpFixture.status.mcpServers[0].toolCount
    await update()
    await until(async () => (await rowText()).includes('当前对话已连上此服务'), 'unreported tool count')
    assert.doesNotMatch(await rowText(), /0 个工具|没有可用的工具/)
    turn(true, 'connected')
    await update()
    await until(async () => (await rowText()).includes('3 个工具'), 'live count restored')
    pass('Zero tools and an unknown count are distinct from each other and from the test history')
    await press('manage-chrome-dev')
    await expectState('connected')
    await snap('16-active-details')
    assert.match(await body(main), /上次测试发现的工具与权限/)
    mcpFixture.status = { backendId: 'claude-code', active: true, mcpServers: [] }
    await update()
    await expectState('notLoaded')
    assert.match(await body(main), /状态待确认/)
    assert.doesNotMatch(await body(main), /已连接/)
    turn(true, 'connected')
    await expectState('connected', 9000)
    turn(false, 'connected')
    await expectState('idle', 9000)
    await home()
    await expectState('idle')
    turn(true, 'failed')
    await update()
    await expectState('liveFailed')
    await snap('17-failed')
    assert.match(await rowText(), /连接失败/)
    assert.match(await rowText(), /上次测试通过.*38 个工具/)
    turn(true, 'needs-auth')
    await update()
    await expectState('auth')
    assert.match(await rowText(), /需要验证/)
    turn(true, 'connected')
    mcpFixture.status.mcpServers[0].configSignature = 'old-version'
    await update()
    await expectState('notLoaded')
    assert.doesNotMatch(await rowText(), /已连接/)
    pass('Missing live status, an old configuration and authentication failure never keep a green badge')
    mcpFixture.status = { backendId: 'codex', capabilities: { mcpServers: false } }
    await update()
    await expectState('unsupported')
    assert.match(await rowText(), /上次测试通过/)
    assert.doesNotMatch(await rowText(), /已连接/)
    mcpFixture.status = { backendId: 'claude-code' }
    await run("localStorage.setItem('CodeX-UI-Template-locale-v1', 'en')")
    main.webContents.reload()
    await expectState('idle', 12000)
    assert.match(await rowText(), /Disconnected/)
    assert.match(await rowText(), /Last test passed.*38 tools/)
    await snap('20-english')
    await run("localStorage.setItem('CodeX-UI-Template-locale-v1', 'zh')")
    pass('English status, last test and actions fit the same window')
    assert.equal((await store.saveGlobalMcpSettings({ mcpServers: [] })).ok, true)
    main.webContents.reload()
    await see(id('preset-learn'))
    assert.equal(await count(main, id('manage-chrome-dev')), 0)
    assert.equal(mcpFixture.requests.length, 0)
    pass(
      'MCP separates the last 38-tool test from a live turn, updates on connect and close, and asks before a local test',
    )
  }
  await press('add')
  await press('link')
  await see('.mcp-form input')
  await fill('.mcp-form input', 'https://docs.example.org/mcp')
  await submit()
  await see(id('url'))
  await click(main, '.mcp-back')
  await see('.mcp-form input')
  assert.equal(await value(main, '.mcp-form input'), 'https://docs.example.org/mcp')
  await home()
  await press('add')
  await press('manual')
  await see(id('name'))
  await fill(id('name'), 'not allowed')
  await fill(id('url'), 'https://docs.example.org/mcp')
  await submit()
  await see('.mcp-form [role=alert]')
  await home()
  assert.equal(
    (await global()).mcpServers.some((s) => s.url.includes('example.org')),
    false,
  )
  pass('Link preview preserves the input, manual validation is local and back cancels')
  await press('add')
  await press('json')
  await see('.mcp-form textarea')
  await setValue(main, '.mcp-form textarea', '{ bad input')
  await click(main, '.mcp-form button[type=submit]')
  await see('.mcp-form [role=alert]')
  await snap('06-invalid')
  const marker = path.join(profile, 'started')
  const node = 'node'
  const filename = path.join(profile, 'sample.cjs')
  fs.writeFileSync(
    filename,
    `
  require('node:fs').writeFileSync(${JSON.stringify(marker)},process.cwd())
  require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
    const {id,method,params}=JSON.parse(line)
    if(id==null)return
    const result=method==='initialize'?{protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'sample',version:'1.0'}}:{tools:[{name:'show_files',inputSchema:{type:'object'}}]}
    console.log(JSON.stringify({jsonrpc:'2.0',id,result}))
  })`,
  )
  const local = { command: node, args: [filename], cwd: workspace.projects[1].path }
  await setValue(main, '.mcp-form textarea', JSON.stringify({ mcpServers: { local } }))
  await click(main, '.mcp-form button[type=submit]')
  await see(id('trust'))
  assert.ok(!fs.existsSync(marker))
  assert.equal(await count(main, id('connect') + ':disabled'), 1)
  await run('document.querySelector("[data-testid=mcp-trust]").scrollIntoView({block:"center"})')
  await snap('07-trust')
  await press('trust')
  await press('connect')
  await see('.mcp-tools')
  assert.equal(fs.readFileSync(marker, 'utf8'), fs.realpathSync(workspace.projects[1].path))
  pass('JSON recovery, preview, explicit trust, real local startup and selected working directory')
  await home()
  main.setSize(770, 690)
  require('electron').nativeTheme.themeSource = 'dark'
  await until(() => run('window.matchMedia("(prefers-color-scheme: dark)").matches'), 'native dark theme')
  await snap('08-narrow')
  const checked = (await global()).mcpServerProbeCache.local.checkedAt
  await run('window.confirm=()=>true;void 0')
  await press('test-local')
  await until(async () => (await global()).mcpServerProbeCache.local?.checkedAt > checked, 'inline test recorded')
  await see(id('manage-local') + ':enabled')
  await see(id('state-local') + '[data-state="idle"]')
  pass('A local test from the list updated the saved timestamp and returned to idle')
  await press('manage-local')
  await see(id('edit'))
  await run('window.confirm=()=>true;void 0')
  mcpFixture.status = { backendId: 'codex', capabilities: { mcpServers: false } }
  const refresh = () => run("window.dispatchEvent(new CustomEvent('agentos:project-agent-settings-changed'))")
  await refresh()
  await until(async () => (await body(main)).includes('当前 Agent 不支持这些连接'), 'unsupported backend')
  assert.equal(await count(main, id('chat')), 0)
  assert.match(await body(main), /测试通过/)
  await snap('12-backend')
  const configured = (await global()).mcpServers.find((s) => s.name === 'local')
  mcpFixture.status = {
    backendId: 'claude-code',
    mcpServers: [{ name: 'local', status: 'failed', configSignature: configured.configSignature }],
  }
  await refresh()
  await until(async () => (await body(main)).includes('聊天加载失败'), 'live failure takes precedence over test')
  assert.match(await body(main), /上次测试通过/)
  await snap('13-status')
  mcpFixture.status = { backendId: 'claude-code' }
  await refresh()
  await see(id('chat'))
  pass('A different backend hides chat trial. A live failure is distinct from the last successful test')
  await press('project-toggle')
  await until(async () => !(await enabled(workspace.projects[0], 'local')), 'project switch off')
  assert.equal(await enabled(workspace.projects[1], 'local'), false)
  await see(id('project-toggle') + ':enabled')
  await press('project-toggle')
  await until(() => enabled(workspace.projects[0], 'local'), 'project switch on')
  await see(id('disable') + ':enabled')
  await press('disable')
  await see(id('enable') + ':enabled')
  assert.equal(
    (await store.resolve(workspace.projects[0].path)).mcpServers.some((s) => s.name === 'local'),
    false,
  )
  await press('enable')
  await see(id('disable') + ':enabled')
  await press('copy')
  await see(id('name'))
  assert.equal(await value(main, id('name')), 'local-copy')
  assert.equal(await value(main, id('args')), '')
  await home()
  pass('Single project and global switches, duplication without secrets')
  main.setSize(1180, 770)
  await press('project-permissions')
  await see('[data-testid=agent-settings-mcp-panel] .agent-mcp-installed-row')
  await see('[data-testid=mcp-discovered-tool-policy-list] select')
  await snap('09-permissions')
  const localSelect = '[data-mm-aliases="mcp__local__show_files"]'
  await see(localSelect)
  assert.equal(await count(main, localSelect + ' option[value=allow]:enabled'), 0)
  await fill(localSelect, 'deny')
  await until(
    async () => (await store.resolve(workspace.projects[0].path)).mcpToolPolicies.mcp__local__show_files === 'deny',
    'saved deny policy',
  )
  await click(main, '.mcp-settings-link')
  await see(id('manage-local'))
  assert.equal(await count(main, '[data-testid=agent-settings-mcp-panel]'), 0)
  pass('Settings opens the project permissions panel, manual unverified allows cannot be granted, deny persists')
  const started = fs.statSync(marker).mtimeMs
  main.webContents.reload()
  await see(id('manage-local'))
  await press('manage-local')
  await see(id('edit') + ':enabled')
  assert.equal(fs.statSync(marker).mtimeMs, started)
  await run('window.confirm=()=>false;void 0')
  await press('remove')
  assert.ok((await global()).mcpServers.some((s) => s.name === 'local'))
  await run('window.confirm=()=>true;void 0')
  await press('remove')
  await see(id('add'))
  assert.ok(!(await store.getGlobalMcpSettings()).settings.mcpServers.some((s) => s.name === 'local'))
  pass('Reload never starts a saved process. Cancelled and confirmed removal, dark mode and narrow window')
  await press('add')
  await press('json')
  await see('.mcp-form textarea')
  const slowFile = path.join(profile, 'slow.cjs')
  const worked = path.join(profile, 'batch-started')
  fs.writeFileSync(
    slowFile,
    'require("fs").writeFileSync(' + JSON.stringify(worked) + ',String(process.pid));setInterval(()=>{},5000)',
  )
  const batch = {
    slow: { command: node, args: [slowFile] },
    broken: { command: 'missing-mcp-test-binary' },
    ignored: { url: 'https://example.org/mcp' },
  }
  await fill('.mcp-form textarea', JSON.stringify({ mcpServers: batch }))
  await submit()
  await see(id('trust'))
  await click(main, 'input[data-mm-label="ignored"]')
  await click(main, '.mcp-scope [value=some]')
  await click(main, '.mcp-projects label:nth-child(2) input')
  await press('trust')
  await press('connect')
  await see(id('manage-slow'))
  assert.equal(fs.existsSync(worked), false)
  assert.ok(!(await global()).mcpServers.some((s) => s.name === 'ignored'))
  assert.ok(await enabled(workspace.projects[1], 'slow'))
  await press('manage-slow')
  await press('test')
  await until(() => fs.existsSync(worked), 'started slow fixture')
  let pid = Number(fs.readFileSync(worked, 'utf8'))
  await press('cancel')
  await until(() => {
    try {
      process.kill(pid, 0)
      return false
    } catch {
      return true
    }
  }, 'cancel freed the process')
  assert.ok(!(await global()).mcpServerProbeCache.slow)
  await home()
  await press('test-slow')
  await until(() => Number(fs.readFileSync(worked, 'utf8')) !== pid, 'inline slow test started')
  pid = Number(fs.readFileSync(worked, 'utf8'))
  await see(id('test-slow') + '[data-testing=true]')
  await snap('18-testing')
  await press('test-slow')
  await until(() => {
    try {
      process.kill(pid, 0)
      return false
    } catch {
      return true
    }
  }, 'inline cancel freed the process')
  assert.ok(!(await global()).mcpServerProbeCache.slow)
  pass('Inline cancellation releases the local process and never writes a false test result')
  await press('project-permissions')
  await see('.agent-mcp-installed__head button:enabled')
  assert.equal(Number(fs.readFileSync(worked, 'utf8')), pid)
  await run('window.confirm=()=>true;void 0')
  await click(main, '.agent-mcp-installed__head button')
  await until(
    () => Number(fs.readFileSync(worked, 'utf8')) !== pid,
    'manual project refresh started the slow tool',
    25000,
  )
  const refreshed = Number(fs.readFileSync(worked, 'utf8'))
  await click(main, '.mcp-settings-link')
  await see(id('manage-broken'))
  await until(() => {
    try {
      process.kill(refreshed, 0)
      return false
    } catch {
      return true
    }
  }, 'leaving project cancels the process')
  assert.ok(!(await global()).mcpServerProbeCache.slow)
  pass('Leaving the project panel stops its in-flight local process without writing a late test result')
  await press('manage-broken')
  await press('test')
  await see(id('recovery-hint'))
  await snap('10-recovery')
  assert.doesNotMatch(await body(main), /在「管理」中查看失败原因/)
  await press('edit')
  await fill(id('command'), node)
  await fill(id('args'), filename)
  await press('trust')
  await press('connect')
  await see('.mcp-tools')
  assert.equal((await global()).mcpServerProbeCache.broken.status, 'connected')
  pass('Selective batch save and multi-project, cancel actually reaps the local process, repair a missing command')
  await home()
  await press('add')
  await press('json')
  await see('.mcp-form textarea')
  await fill(
    '.mcp-form textarea',
    JSON.stringify({
      mcpServers: {
        needstoken: {
          url: 'https://example.org/mcp',
          headers: { Authorization: 'Bearer ${AGENTOS_MCP_TEST_MISSING_TOKEN}' },
        },
      },
    }),
  )
  await submit()
  await see(id('trust-variables'))
  assert.equal(await count(main, id('connect') + ':disabled'), 1)
  await press('trust-variables')
  await press('connect')
  await see(id('recovery-hint'))
  assert.match(await body(main), /AGENTOS_MCP_TEST_MISSING_TOKEN/)
  assert.equal((await global()).mcpServerProbeCache.needstoken.issue, 'env')
  await snap('11-variable')
  pass(
    'Import lists variable names and needs consent. A missing secret has a specific recovery hint without any network request',
  )
  await home()
  await press('add')
  await press('json')
  await see('.mcp-form textarea')
  await fill(
    '.mcp-form textarea',
    JSON.stringify({
      servers: { pending: { command: node, args: [slowFile] }, deselected: { url: 'https://example.org/mcp' } },
    }),
  )
  await submit()
  await see(id('trust'))
  await click(main, 'input[data-mm-label="deselected"]')
  await click(main, '.mcp-scope [value=all]')
  await press('trust')
  await press('connect')
  await see(id('manage-pending'))
  assert.equal(Number(fs.readFileSync(worked, 'utf8')), refreshed)
  assert.ok(!(await global()).mcpServerProbeCache.pending)
  assert.ok(await enabled({ path: path.join(profile, 'future-project') }, 'pending'))
  pass(
    'Batch import with only one selected item still saves without running. Explicit all-project scope covers future projects',
  )
  if (!live) assert.deepEqual(mcpFixture.requests, [])
}
module.exports = { fixture, verify }
