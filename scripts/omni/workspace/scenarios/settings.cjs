'use strict'

// All app-side responses here are synthetic. No service, credential, global
// shortcut, external site or command-line program is accessed by this module.
exports.fixture = ({ adapter, ipcMain, load, workspace }) => {
  const prefs = {
    ...adapter.getDesktopPreferences(),
    locale: 'zh',
    closeToTray: false,
    voiceShortcut: 'Option+Space',
    voiceShortcutAvailable: true,
  }
  adapter.getDesktopPreferences = () => ({ ...prefs })
  adapter.setDesktopPreferences = (_, patch) => ({ ...Object.assign(prefs, patch) })
  adapter.syncTrayLocale = () => undefined

  adapter.getTokenOverview = (_, period) => {
    const total = period === 'month' ? 830 : 315
    const counts = { total, input: total - 45, output: 45 }
    return {
      total: counts,
      tools: { 'claude-code': counts },
      known: {},
      projects: [{ name: '项目甲', counts }],
      models: [
        { name: '模拟模型甲', counts: { total: total - 40 } },
        { name: '模拟模型乙', counts: { total: 40 } },
      ],
      days: [],
      unknown: 0,
      partial: 0,
      undated: 0,
      unavailable: [],
      loading: false,
    }
  }

  let search = { mode: 'agentos', provider: 'brave', braveApiKey: '', tavilyApiKey: '', braveApiKeys: [], tavilyApiKeys: [] }
  adapter.getGlobalWebSearchSettings = () => ({ ok: true, settings: search })
  adapter.saveGlobalWebSearchSettings = (_, next) => {
    search = { ...next }
    return { ok: true, settings: search }
  }
  adapter.testGlobalWebSearchProvider = (_, draft) => {
    if (draft.provider !== 'duckduckgo' || search.provider !== draft.provider) {
      throw Error('Expected the simulated DuckDuckGo settings')
    }
    return {
      ok: true,
      providerId: 'duckduckgo',
      providerName: 'DuckDuckGo（模拟）',
      credentialStatus: 'not-required',
      resultCount: 7,
      checkedAt: '2026-01-12T10:00:00Z',
      message: '模拟结果',
    }
  }

  const project = workspace.projects[0]
  const server = {
    id: 'test-github',
    name: 'github',
    enabled: true,
    configSignature: 'test-gh-signature',
    projectPaths: [project.path],
    transport: 'http',
    command: '',
    args: [],
    cwd: '',
    env: {},
    headers: {},
    url: 'https://api.githubcopilot.com/mcp/',
    alwaysLoad: false,
  }
  adapter.getGlobalMcpSettings = () => ({
    ok: true,
    settings: {
      revision: 'fixture',
      mcpServers: [server],
      mcpToolPolicies: {},
      mcpServerProbeCache: {
        github: {
          serverName: 'github',
          status: 'connected',
          configSignature: server.configSignature,
          checkedAt: '2026-01-12T10:00:00Z',
          tools: [
            { name: 'list_issues', description: '模拟工具，查看议题' },
            { name: 'create_issue', description: '模拟工具，新建议题' },
          ],
        },
      },
    },
  })

  // The discovery fixture registers an empty list. Replace only that test read.
  const { PROJECT_CHAT_INVOKE_CHANNELS: channels } = load('src/project-chat-ipc-seam.ts')
  ipcMain.removeHandler(channels.listWebsiteBindings)
  ipcMain.handle(channels.listWebsiteBindings, () => ({
    ok: true,
    value: [
      {
        schemaVersion: 1,
        bindingId: 'demo-site',
        projectId: project.id,
        displayName: '演示站',
        origin: 'https://demo.invalid',
        status: 'active',
        createdAt: 1768212000000,
      },
    ],
  }))
}

exports.run = async ({ setup, test, go, see, dom, until, setValue, value, main, assert }) => {
  const show = async (selector) => {
    await until(() => see(selector), '等待设置控件 ' + selector)
    await dom((s) => document.querySelector(s).scrollIntoView({ block: 'center', behavior: 'instant' }), selector)
  }
  const category = (id) => go('[data-settings-category="' + id + '"]')
  const checked = (selector) => dom((s) => !!document.querySelector(s)?.checked, selector)

  await go('#btn-footer-settings')
  const add = '#settings-section-providers-heading + button'
  await show(add)
  await test(
    'settings10',
    async () =>
      (await see('dialog[open] form.model-account #new-model-key')) &&
      (await dom(() => document.querySelector('dialog[open] .model-account h3')?.textContent.trim() === '其他服务商')),
    '已打开「其他服务商」的自定义配置表单，未输入或提交凭据。',
  )
  await go('dialog[open] .model-account button[data-mm-label="取消"]')

  const period = '[data-testid="token-overview"] select'
  await show(period)
  assert.equal(await value(main, period), 'week')
  await test(
    'settings13',
    async () =>
      (await value(main, period)) === 'month' &&
      (await dom(() => document.querySelector('[data-testid="token-total"]')?.textContent.trim() === '830')),
    '时间范围从近 7 天切到近 30 天，页面显示对应的模拟总量 830。',
  )
  await show('.usage-detail summary')
  await test(
    'settings14',
    async () =>
      (await see('.usage-detail[open] .usage-rank li')) &&
      (await dom(
        () => document.querySelector('.usage-detail[open] .usage-rank li')?.innerText.includes('模拟模型甲') === true,
      )),
    '展开 Token 明细，模型排行第一行出现「模拟模型甲」。',
  )

  await category('search')
  const searchProvider = 'input[name="web-search-provider"][value="duckduckgo"]'
  await show(searchProvider)
  assert(await checked('input[name="web-search-provider"][value="brave"]'))
  await test(
    'settings15',
    searchProvider + ':checked',
    '自选搜索服务从 Brave Search 切换为 DuckDuckGo，偏好只保存在模拟内存中。',
  )
  await show('[data-testid="web-search-provider-test"]')
  await setup(
    'settings16',
    async () =>
      (await see('[data-testid="web-search-provider-test-status"].is-success')) &&
      (await dom(
        () =>
          document.querySelector('[data-testid="web-search-provider-test-status"].is-success')?.innerText ===
          'DuckDuckGo（模拟） 可用，返回 7 条结果',
      )),
    '[data-testid="web-search-provider-test"]',
  )

  await category('mcp')
  await show('[data-testid="mcp-add"]')
  await setup('settings17', '[data-testid="mcp-import"] textarea', async () => {
    await go('[data-testid="mcp-add"]')
    await go('[data-testid="mcp-json"]')
  })
  await go('.mcp-back')
  await show('[data-testid="mcp-manage-github"]')
  await test(
    'settings19',
    async () =>
      (await see('.mcp-tools[open] .mcp-copy')) &&
      (await dom(() => {
        const text = document.querySelector('.mcp-tools[open]').innerText
        return ['list_issues', '可能读取信息', 'create_issue', '可能修改内容'].every((part) => text.includes(part))
      })),
    '进入 GitHub 管理，展开模拟历史记录，页面列出两个工具及读取、修改风险，未执行测试。',
  )

  await category('website-bindings')
  await show('.website-binding .website-disconnect')
  await setup(
    'settings23',
    async () =>
      (await see('.website-dialog[open] .btn-danger')) &&
      (await dom(() => document.querySelector('.website-dialog[open] .website-identity bdi')?.innerText === '演示站')),
    '.website-binding .website-disconnect',
  )
  await go('.website-dialog[open] button.btn-ghost')

  await category('skills')
  await show('#voice-shortcut')
  const shortcut = 'CommandOrControl+Shift+L'
  await setup(
    'settings02',
    async () => (await see('#voice-shortcut')) && (await value(main, '#voice-shortcut')) === shortcut,
    () => setValue(main, '#voice-shortcut', shortcut),
  )
  await show('#settings-tray input:enabled')
  await test(
    'settings03',
    '#settings-tray:has(input:checked:enabled)',
    '「关闭窗口后保留在托盘」开关变为开启，未关闭窗口或操作系统托盘。',
  )
  await show('#settings-sidebar-skills')
  if (await checked('#settings-sidebar-skills input')) await go('#settings-sidebar-skills')
  await test(
    'settings04',
    '#settings-sidebar-skills:has(input:checked)',
    '常规偏好「显示项目技能」从关闭变为开启，只核对该开关。',
  )
  await show('#settings-locale-select')
  await test(
    'settings01',
    async () =>
      (await value(main, '#settings-locale-select')) === 'en' &&
      (await see('dialog[open][aria-labelledby="settings-language-restart-title"] button[data-mm-label="稍后"]')),
    '界面语言选为英文，出现重启提示并提供「稍后」选项，未退出或重启。',
  )
  await go('dialog[open][aria-labelledby="settings-language-restart-title"] button[data-mm-label="稍后"]')
}
