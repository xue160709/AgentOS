// Production renderer and preload, real CliToolManager, simulated vendor transport and executables.
const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')
const ids = ['claude-code', 'codex', 'deepseek-harness', 'antigravity']
exports.fixture = ({ profile, load, backends, catalogChanged, emit }) => {
  const { CliToolManager, ToolError } = load('electron/cli-tools/manager.ts')
  const installed = {},
    versions = {},
    opened = [],
    logins = [],
    installs = []
  const state = { hold: false, fail: false, offline: false }
  const sync = () => {
    for (const id of ids) backends.backends[id].installed = Boolean(installed[id])
  }
  sync()
  const store = {
    load: () => structuredClone(backends),
    save: (next) => {
      Object.assign(backends, next)
      sync()
      return backends
    },
  }
  const manager = new CliToolManager({
    data: profile,
    emit,
    catalogChanged,
    store,
    open: async (url) => {
      opened.push(url)
    },
    runtime: {
      async discoverCopies(id) {
        const result = installed[id] ? [{ ...installed[id], recommended: true }] : []
        if (id === 'claude-code' && result.length)
          result.push({ path: '/Users/sample/.bun/bin/claude', origin: 'bun', version: '1.9.0' })
        return result
      },
      locate(id, custom) {
        const found = installed[id]
        return found && (!custom || custom === found.path)
          ? { id, identity: found.path, ...found }
          : { id, origin: 'missing' }
      },
      async readAccount({ id }) {
        if (id === 'deepseek-harness') return 'configured'
        if (id === 'codex') return state.auth || 'chatgpt'
        if (id === 'antigravity') return 'signedIn'
        return logins.includes(id) ? 'signedIn' : 'signedOut'
      },
      async testCliBackendAvailability() {
        return { available: true, handshake: 'passed' }
      },
      async login({ id }) {
        logins.push(id)
      },
      async localVersion(path) {
        return Object.values(installed).find((entry) => entry.path === path).version
      },
      async getRelease(id) {
        if (state.offline) throw new ToolError('network')
        return { version: versions[id] || '2.0.0' }
      },
      async installRelease({ installation, release, signal, commit, progress }) {
        const { id } = installation
        installs.push(id)
        progress('downloading', 37)
        while (state.hold) await delay(20, null, { signal })
        if (state.fail) throw new Error('fixture-no-real-key')
        const path =
          installed[id]?.path ||
          '/Users/sample/.local/bin/' +
            { 'claude-code': 'claude', codex: 'codex', 'deepseek-harness': 'dsh', antigravity: 'agy' }[id]
        const old = installed[id]
        progress('installing')
        await delay(70, null, { signal })
        progress('verifying')
        installed[id] = { origin: 'managed', path, version: release.version }
        try {
          await commit(path)
          sync()
        } catch (error) {
          installed[id] = old
          throw error
        }
      },
    },
  })
  return { state, installed, versions, opened, logins, installs, manager, backends, sync }
}

exports.verify = async ({ main, js, body, count, click, setValue, capture, until, wait, pass, toolFixture: f }) => {
  const run = (source) => js(main, source)
  const go = (hash) => run('location.hash=' + JSON.stringify(hash))
  const find = (sel) => until(() => count(main, sel), sel)
  const press = (sel) => click(main, sel)
  const see = (text) => until(async () => (await body(main)).includes(text), text)
  const snap = async (label) => {
    await run('document.querySelector(".model-tools")?.scrollIntoView({block:"nearest"})')
    await wait(190)
    await capture(main, 'tools-' + label)
  }
  const row = (id) => '#model-tool-' + id
  const toggle = (id) => row(id) + ' input[role=switch]'
  const install = (id) => '[data-testid=install-' + id + ']'
  const update = (id) => '[data-testid=update-' + id + ']'
  const confirm = '[data-testid=tool-confirm]'
  const cc = 'claude-code'
  const details = row(cc) + ' .model-tool-more'
  const cs = (id) => 'document.querySelector(' + JSON.stringify(toggle(id)) + ')'
  const ready = async (id) => {
    await find(toggle(id))
    await until(() => run(cs(id) + '.checked && !' + cs(id) + '.disabled'), 'enabled ' + id)
  }
  const draft = '请先保留这段日报提问'
  const noTools = async () => {
    await see('可以先浏览项目，聊天需要连接一个工具')
    await find('.composer-notices button[data-mm-label="连接工具"]')
    await find('textarea.chat-input:enabled')
    await setValue(main, 'textarea.chat-input', draft)
    await until(() => run('document.querySelector("textarea.chat-input").value===' + JSON.stringify(draft)), 'draft remains editable')
    assert.equal(await count(main, '#btn-send:disabled'), 1, 'no eligible tools, even with text')
    assert.equal(await count(main, '.composer-model-switch'), 0)
  }
  await noTools()
  assert.ok((await body(main)).includes('日报'))
  await snap('01-history')
  await press('.composer-notices button[data-mm-label="连接工具"]')
  await find(install(cc))
  assert.equal(await count(main, '.model-tools .model-tool'), 4)
  assert.equal(await count(main, '.model-tools [role=switch]'), 0)
  await snap('02-empty')
  await press('.settings-provider-row .model-tool-link')
  await find('#panel-claude-code')
  await press(details)
  for (const id of ids) await find(install(id))
  await press(install(cc))
  await find(confirm)
  assert.ok(await run('document.querySelector("dialog[open]").contains(document.activeElement)'))
  await snap('03-confirm')
  await press('dialog[open] .btn-ghost')
  assert.equal(f.installs.length, 0)
  f.state.fail = true
  await press(install(cc))
  await press(confirm)
  await find(row(cc) + ' [role=alert]')
  assert.ok(!(await body(main)).includes('fixture-no-real-key'))
  await snap('04-retry')
  f.state.fail = false
  f.state.hold = true
  await press(install(cc))
  await press(confirm)
  await see('37%')
  await press(row(cc) + ' .model-tool-heading .btn-ghost')
  await see('已取消')
  assert.equal(f.installed[cc], undefined)
  await press(install(cc))
  await press(confirm)
  await see('37%')
  await go('')
  await find('textarea.chat-input')
  await go('settings/general')
  await see('37%')
  await snap('05-progress')
  f.state.hold = false
  await ready(cc)
  await see('登录 Claude Code')
  await snap('06-ready')
  await press(row(cc) + ' .model-tool-panel .btn-secondary')
  await see('登录成功')
  assert.deepEqual(f.logins, [cc])
  await press(details)
  await go('')
  await find('#composer-model-trigger')
  await find('#btn-send:enabled')
  assert.equal(await run('document.querySelector("textarea.chat-input").value'), draft)
  assert.ok(!(await body(main)).includes('原工具或模型不可用'))
  assert.equal(await count(main, '.composer-notices button[data-mm-label="连接工具"]'), 0)
  pass('AC-CLI-001/002/006 historical view, missing tools, cancel, retry, navigate, login and recover')
  await go('settings/general')
  await ready(cc)
  f.installed.codex = { origin: 'manual', version: '1.2.3', path: '/Users/sample/dev/codex' }
  f.versions[cc] = '2.1.0'
  f.sync()
  await press('[data-testid=tools-check]:not(:disabled)')
  await find(update('codex'))
  await find(update(cc))
  await snap('07-available')
  await press(update('codex'))
  await until(() => f.opened.length === 1, 'vendor instructions')
  assert.ok(f.opened[0].startsWith('https://developers.openai.com/'))
  assert.ok(!f.installs.includes('codex'))
  await press(update(cc))
  await see('2.0.0 → 2.1.0')
  f.state.hold = true
  await press(confirm)
  await see('37%')
  await press(toggle('codex'))
  await until(() => f.backends.backends.codex.enabled, 'independent changes')
  f.state.hold = false
  await see('更新完成')
  assert.ok(f.backends.backends.codex.enabled)
  assert.equal(f.installed[cc].version, '2.1.0')
  await press(details)
  await see('/Users/sample/.local/bin/claude')
  await press(row(cc) + ' details summary')
  await find(row(cc) + ' .model-copy-list label:nth-of-type(3)')
  await run('document.querySelector(".model-copy-list").scrollIntoView({block:"center"})')
  await wait(170)
  await capture(main, 'tools-copies')
  await press(row(cc) + ' .model-copy-list label:nth-of-type(3) input')
  await until(() => f.backends.backends[cc].executablePath === '/Users/sample/.bun/bin/claude', 'choose Bun')
  await press('[data-testid=auto-claude-code]')
  await until(() => f.backends.backends[cc].executablePath === '', 'recover automatic')
  pass('AC-CD-002 advanced copy selection and return to automatic')
  await snap('08-advanced')
  await press(details)
  f.state.offline = true
  await press('[data-testid=tools-check]:not(:disabled)')
  await find(row(cc) + ' [role=alert]')
  assert.ok(!(await body(main)).includes('fixture-no-real-key'))
  await ready(cc)
  await press('[data-testid=mirror-claude-code]')
  await see('npmmirror')
  await snap('mirror-confirm')
  await press('dialog[open] .btn-ghost')
  assert.equal(f.installed[cc].version, '2.1.0')
  pass('AC-CD-005 optional mirror is clearly named and cancellation preserves the installation')
  f.state.offline = false
  await press('[data-testid=tools-check]:not(:disabled)')
  await until(async () => !(await count(main, '.model-tools [role=alert]')), 'online retry')
  pass('AC-CLI-003/004/005 scoped update, manual origin, concurrent preferences, network recovery')
  for (const id of ['deepseek-harness', 'antigravity']) {
    await press(install(id))
    if (id === 'deepseek-harness') await see('Node.js')
    await press(confirm)
    await ready(id)
    await find(row(id) + ' .model-tool-panel')
    if (id === 'antigravity')
      assert.ok(
        !(await run('document.querySelector("#panel-antigravity").innerText')).includes('使用我的模型'),
      )
    await press(row(id) + ' .model-tool-more')
  }
  await see('已通过 ChatGPT 登录')
  await until(
    () => run('document.querySelectorAll(".model-tool-health[data-connection=connected]").length===4'),
    'four local handshakes',
  )
  assert.equal(await count(main, '.model-tool-panel'), 0)
  await snap('09-installed')
  await press(row('codex') + ' .model-tool-more')
  assert.ok(!(await body(main)).includes('登录 Codex'))
  f.state.auth = 'unknown'
  await run('window.dispatchEvent(new Event("focus"))')
  await see('暂时无法确认登录状态')
  assert.ok(!(await body(main)).includes('登录 Codex'))
  f.state.auth = 'apiKey'
  await run('window.dispatchEvent(new Event("focus"))')
  await until(
    () => run('document.querySelector("#model-tool-codex").innerText.includes("已配置 API Key")'),
    'key state',
  )
  f.state.auth = 'chatgpt'
  await run('window.dispatchEvent(new Event("focus"))')
  await see('已通过 ChatGPT 登录')
  await press(row('codex') + ' .model-tool-more')
  pass('AC-AUTH-001/002/003/004 visible health, sign-in verified, unknown and API key, focus recovery')
  main.setContentSize(700, 670)
  await wait(260)
  await snap('10-narrow')
  const { nativeTheme } = require('electron')
  nativeTheme.themeSource = 'dark'
  await until(() => run('matchMedia("(prefers-color-scheme:dark)").matches'), 'system dark appearance')
  await snap('10-dark')
  nativeTheme.themeSource = 'system'
  assert.ok(
    await run(
      '[...document.querySelectorAll(".model-tool-heading")].every(el=>el.scrollWidth<=el.clientWidth+1)',
    ),
  )
  for (const id of ids) await press(toggle(id))
  await until(() => ids.every((id) => !f.backends.backends[id].enabled), 'disabled all')
  await go('')
  await noTools()
  await go('settings/general')
  await find(toggle(cc))
  assert.equal(await count(main, '.model-tools [role=switch]:checked'), 0)
  assert.equal(await count(main, '.model-tools .model-tool-panel'), 0)
  await snap('11-disabled')
  assert.equal(await count(main, '.model-tool-health'), 0)
  f.backends.backends.codex.models = ['gpt-6.1-terra']
  f.backends.backends.codex.defaultModel = 'gpt-6.1-terra'
  f.backends.backends.codex.discoveredModels = ['gpt-6.1-terra', 'gpt-6.2-astra', 'gpt-6.3-astra']
  await press('[data-testid=tools-check]:not(:disabled)')
  await wait(250)
  await press(toggle('codex'))
  await ready('codex')
  await go('')
  await find('#composer-model-trigger:enabled')
  await see('原工具或模型不可用')
  await find('[data-testid=switch-model-codex]')
  assert.equal(await count(main, '#btn-send:disabled'), 1)
  await wait(300)
  await press('#composer-model-trigger')
  await find('.composer-backend select')
  await run(
    '(()=>{const el=document.querySelector(".composer-backend select");el.value="codex";el.dispatchEvent(new Event("change",{bubbles:true}))})()',
  )
  await until(
    () =>
      run(
        '[...document.querySelectorAll(".composer-model-option")].some(el=>el.innerText.includes("gpt-6.3-astra"))',
      ),
    'discovered Codex option',
  )
  await wait(180)
  await capture(main, 'tools-codex-choices')
  await run(
    '[...document.querySelectorAll(".composer-model-option")].find(el=>el.innerText.includes("gpt-6.3-astra")).click()',
  )
  await until(
    () => run('document.querySelector("#composer-model-trigger").innerText.includes("gpt-6.3-astra")'),
    'picked discovered model',
  )
  pass('AC-AUTH-005 choose a discovered native Codex model from the chat menu')
  pass('AC-CLI-001/006 four installed tools, narrow window, disabled state persists, no hidden fallback')
}
