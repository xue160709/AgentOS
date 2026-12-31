let calls = [],
  restored = false,
  actions = [],
  checks = 0
exports.fixture = ({ adapter, ipcMain, load }) => {
  const channel = load('src/project-chat-ipc-seam.ts').PROJECT_CHAT_INVOKE_CHANNELS
  ipcMain.handle(channel.searchProjectFiles, (_, cmd) => {
    const pid = cmd.projectId
    calls.push({ pid, q: cmd.query })
    if (pid === 'p2' && !restored) return { ok: false, error: { code: 'unavailable', message: '暂时离线' } }
    const label = (pid === 'p1' ? '交接组' : '复核组') + '移交清单.md'
    return { ok: true, value: label.includes(cmd.query) ? [{ label, relativePath: label, type: 'file' }] : [] }
  })
  adapter.searchChatHistory = (_, projectId, query) => ({
    ok: true,
    projectId,
    items:
      query !== '日报布局'
        ? []
        : [
            {
              id: 'work-revise',
              documentKind: 'message',
              projectId: 'p1',
              threadId: 'dev-layout',
              itemId: 'revision-bubble',
              role: 'user',
              threadTitle: '日报布局',
              title: '日报布局',
              subtitle: '',
              snippet: '请调整日报布局。',
              body: '请调整日报布局。',
              updatedAt: Date.now() - 86400000,
              score: 99,
              metadata: { scopeKind: 'runtime-development' },
            },
          ],
  })
  adapter.openRuntimeDevelopmentThread = (_, t) => {
    actions.push(t)
    return { ok: true }
  }
}
exports.afterFixture = ({ ipcMain, backends }) => {
  backends.backends['claude-code'].installed = true
  backends.backends.codex.installed = false
  let n = 0
  ipcMain.removeHandler('agent-tools:manage')
  ipcMain.handle('agent-tools:manage', (_, cmd) => {
    if (cmd.action === 'check') checks++
    if (!['check', 'account', 'inspect'].includes(cmd.action)) throw Error('never allowed')
    return {
      sequence: ++n,
      tools: {
        'claude-code': {
          phase: 'idle',
          path: '/synthetic/claude',
          origin: 'managed',
          account: 'signedIn',
          copies: [],
          version: '1.0.0',
          latest: checks > 0 ? '1.0.1' : '1.0.0',
          updateAvailable: !!checks,
        },
        codex: { phase: 'idle', origin: 'missing', copies: [] },
      },
    }
  })
}
exports.run = async ({ setup, dom, go, see, test, until, assert, main, value, setValue }) => {
  const input = '#app-search-input',
    prj = '.app-search-select select:has(option[value=current])'
  await go('#btn-sidebar-search')
  await go('.app-search-scope:nth-child(2)')
  await setValue(main, prj, 'all')
  await setValue(main, input, '移交清单')
  const retry = '[data-mm-label="重新搜索文件"]',
    a = '.app-search-result[data-mm-label="交接组移交清单.md"]',
    b = '.app-search-result[data-mm-label="复核组移交清单.md"]'
  await until(async () => (await see(retry)) && (await see(a)), 'unavailable one project', 4000)
  assert(!(await see(b)))
  const old = calls.length
  restored = true
  await test(
    'files10',
    async () =>
      (await see(a)) &&
      (await see(b)) &&
      !(await see(retry)) &&
      (await value(main, input)) === '移交清单' &&
      (await value(main, prj)) === 'all' &&
      calls.slice(old).some((t) => t.pid === 'p2' && t.q === '移交清单'),
    '在原有「全部项目」和查询词下重新搜索，第二个模拟项目恢复后，两份清单同时显示。',
  )
  await go('.app-search-close')
  await go('#btn-sidebar-search')
  await go('.app-search-scope:nth-child(3)')
  await setValue(main, input, '日报布局')
  const row = '.app-search-result[data-mm-label="日报布局"]'
  await until(() => see(row), 'dev result', 3700)
  await test(
    'chat09',
    async () => !(await see(input)) && actions.length === 1 && actions[0] === 'dev-layout',
    '定位消息搜索结果后，模拟接口收到对应开发对话的标识，未实际启动开发窗口。',
  )
  await go('#btn-footer-settings')
  await go('[data-settings-category=general]')
  await until(() => see('[data-testid=tools-check]'), 'tools')
  await test(
    'settings09',
    async () =>
      checks === 1 &&
      (await see('[data-testid=update-claude-code]')) &&
      (await dom(() => document.querySelector('[data-testid=tool-claude-code]').innerText.includes('1.0.1'))),
    '重新检查后，聊天工具显示模拟的新版本号 1.0.1 和更新入口。未连接上游或安装软件。',
  )
  await setup('settings05', 'dialog[open] [data-testid=tool-confirm]', '[data-testid=install-codex]')
}
