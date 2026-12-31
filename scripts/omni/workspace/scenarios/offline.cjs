'use strict'

// This project has no tools. The failure precedes the first successful
// catalog response, so the two steps share the same project-home draft.
let catalogAvailable = false
let successfulReads = 0
exports.afterFixture = ({ ipcMain, load }) => {
  const { PROJECT_CHAT_INVOKE_CHANNELS: ch } = load('src/project-chat-ipc-seam.ts')
  const cliBackends = load('electron/agent-backend-settings.ts').createDefaultCliAgentBackendSettings()
  for (const config of Object.values(cliBackends.backends)) {
    config.enabled = false
    config.installed = false
  }
  ipcMain.removeHandler(ch.getModelCatalog)
  ipcMain.handle(ch.getModelCatalog, () => {
    if (!catalogAvailable) return { ok: false, error: { code: 'unavailable', message: 'Synthetic catalog offline.' } }
    successfulReads++
    return { ok: true, value: { activeProviderId: '@tool-default', activeAnthropicModel: '', providers: [], cliBackends } }
  })
}

exports.run = async ({ test, see, home, until, main, setValue, value }) => {
  const input = 'textarea.chat-input'
  const retry = '.composer-notices button[data-mm-label="重新加载"]'
  const connect = '[data-testid=chat-connect][aria-expanded=false][data-mm-label="连接 AI"]'
  const question = '如何整理本周收到的访谈意见？'
  await home()
  await until(async () => (await see(retry)) && (await see(input + ':not([readonly])')), 'home model load error')
  await setValue(main, input, question)
  await until(async () => (await value(main, input)) === question, 'first question')
  // Network recovery is simulated before either interaction. The renderer
  // still needs to request the catalog itself to clear its visible error.
  catalogAvailable = true
  await test(
    'composer03',
    async () =>
      successfulReads > 0 && !(await see(retry)) && (await see(connect)) && (await value(main, input)) === question,
    '在首页重试后，模型目录重新读取成功。模拟目录中没有可用工具，错误提示换成「连接 AI」，原问题保留。',
  )
  await test(
    'composer01',
    async () =>
      (await see('[data-testid=connection-choices] [data-testid=connect-codex]')) &&
      (await see('[data-testid=connection-choices] [data-testid=connect-claude-code]')) &&
      (await see('[data-testid=chat-connect][aria-expanded=true]')) &&
      (await value(main, input)) === question,
    '在草稿旁展开「连接 AI」，看见 ChatGPT 和 Claude 两个账号入口，原问题保留。未选择或登录账号。',
  )
}
