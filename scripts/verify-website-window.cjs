// After vite build: electron scripts/verify-voice-window.cjs --website-bindings
// The shell fixture isolates userData and blocks all HTTP. The website,
// chat data, injected failures and platform storage encryption are simulated.
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { BrowserWindow, ipcMain, nativeTheme } = require('electron')

// Fail the isolated run instead of leaving an invisible native crash dialog.
process.prependOnceListener('uncaughtException', error => {
  console.error(error)
  process.exit(1)
})

exports.verify = async ({ main, js, count, body, click, setValue, capture, until, wait, pass, workspace, load, profile, renderer }) => {
  const { PROJECT_CHAT_INVOKE_CHANNELS: channels, PROJECT_CHAT_EVENT_CHANNELS: events } = load('src/project-chat-ipc-seam.ts')
  const { WebsiteBindingStore } = load('electron/website-binding-store.ts')
  const { AgentOSPairingService } = load('electron/agentos-pairing.ts')
  const bindings = new WebsiteBindingStore({ userDataPath: profile, safeStorage: {
    isEncryptionAvailable: () => true, encryptString: text => Buffer.from(text), decryptString: data => data.toString(),
  } })
  const origin = 'http://localhost:3030'
  const displayName = 'Markdown Reader · 文章配图'
  const sample = {
    origin, displayName, projectId: 'p1', bindingId: 'bnd_' + 'a'.repeat(24),
    credential: 'z'.repeat(48), createdAt: new Date(2026, 10, 18, 20, 49).getTime(),
  }
  workspace.projects[0].name = 'ai-writing'
  workspace.projects[1].name = '设计文档'
  assert.equal((await bindings.create(sample)).ok, true)
  const receipts = [], opened = [], revoked = []
  const pairing = new AgentOSPairingService({
    bindings, projects: async () => workspace.projects,
    publish: prompt => main.webContents.send(events.onEvent, { type: 'agentos-pairing', pairing: prompt }),
    tickets: {
      getPair: async ({ origin, requestId }) => ({ ok: true, value: {
        version: 1, kind: 'pair', request_id: requestId, origin, display_name: displayName,
        issued_at: Date.now(), expires_at: Date.now() + 60000, nonce: 'n'.repeat(20),
      } }),
      postPairReceipt: async ({ receipt }) => { receipts.push(receipt.status); return { ok: true } },
    },
  })
  let failLoad = false, failRevoke = false, failOpen = false
  const error = { ok: false, error: { code: 'internal-error', message: 'fixture', retryable: true } }
  ipcMain.handle(channels.listWebsiteBindings, async () => failLoad ? error : { ok: true, value: await bindings.list() })
  const { ProjectChatWindowManager } = load('electron/project-chat-window-manager.ts')
  const { ProjectChatViewStateStore } = load('electron/project-chat-view-state-store.ts')
  const { RendererCapabilityRegistry } = load('electron/project-chat-ipc.ts')
  const viewStateStore = new ProjectChatViewStateStore({ userDataPath: profile })
  const manager = new ProjectChatWindowManager({
    createWindow: options => new BrowserWindow({ ...options, show: false }),
    rendererEntry: pathToFileURL(path.join(renderer, 'index.html')).href,
    preloadPath: path.resolve(renderer, '../dist-electron/preload.mjs'),
    capabilities: new RendererCapabilityRegistry(),
    routeGenerationOf: () => 17, viewStateStore, onWebContentsUnavailable() {},
  })
  let chatWindow
  ipcMain.handle(channels.getWindowViewState, async (_, id) => ({ ok: true, value: await viewStateStore.get(id) }))
  ipcMain.handle(channels.saveWindowViewState, async (_, input) => ({ ok: true, value: await viewStateStore.save(input) }))
  ipcMain.handle(channels.reportPresenceSelection, () => ({ ok: true }))
  ipcMain.handle(channels.openProjectWindow, async (_, id) => {
    opened.push(id)
    if (failOpen) return error
    chatWindow = await manager.open(id)
    return { ok: true }
  })
  ipcMain.handle(channels.revokeWebsiteBinding, async (_, id) => {
    revoked.push(id)
    await wait(120)
    return failRevoke ? error : bindings.revoke(id)
  })
  ipcMain.handle(channels.respondToWebsitePairing, async (_, input) =>
    (await pairing.respond(input)).status === 'accepted' ? { ok: true } : error)
  const run = code => js(main, code)
  const find = selector => until(() => count(main, selector), selector)
  const see = text => until(async () => (await body(main)).includes(text), text)
  const press = selector => click(main, selector)
  const key = async (keyCode, modifiers = []) => {
    for (const type of ['keyDown', 'keyUp']) main.webContents.sendInputEvent({ type, keyCode, modifiers })
    await wait(70)
  }
  const snap = async name => {
    await wait(120)
    assert.deepEqual(await run(`[...document.querySelectorAll('.website-settings,.website-binding,.website-dialog[open],.website-identity__text, .website-binding__meta')]
      .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)`), [], name + ' horizontal overflow')
    await capture(main, name)
  }
  const route = () => main.loadFile(path.join(renderer, 'index.html'), { hash: 'settings/website-bindings' })
  const pair = async () => {
    assert.equal((await pairing.enqueue({ action: 'pair', origin, requestId: 'fixture_request_' + receipts.length })).status, 'accepted')
    await find('.agentos-pairing-dialog.agentos-pairing-backdrop[open]')
  }
  nativeTheme.themeSource = 'light'
  await route()
  await find('.website-binding')
  await see('ai-writing')
  assert.ok((await body(main)).includes(displayName))
  assert.ok((await body(main)).includes(origin))
  assert.ok((await body(main)).includes('2026'))
  assert.equal(await run('document.body.innerText.includes("zzzzzzzzzz")'), false)
  assert.equal(await run('getComputedStyle(document.querySelector(".website-open")).height'), '32px')
  await snap('01-connected')
  pass('Cold start into settings shows the real origin, project, date and styled controls without search')
  await press('.website-help details:nth-of-type(2) summary')
  await see('AI 的最终回复')
  await snap('02-privacy')
  await press('.website-help details:nth-of-type(2) summary')
  failOpen = true
  await press('.website-open')
  await find('.website-binding [role=alert]')
  failOpen = false
  await press('.website-open')
  await until(async () => !await count(main, '.website-binding [role=alert]'), 'opening recovered')
  assert.deepEqual(opened, ['p1', 'p1'])
  await until(() => chatWindow && count(chatWindow, '.chat-window--ready'), 'linked chat window ready')
  assert.equal(await js(chatWindow, 'document.querySelector(".chat-window h1").textContent'), 'ai-writing')
  await capture(chatWindow, '02-project-chats')
  chatWindow.destroy()
  await wait(100)
  assert.equal(manager.get('p1'), undefined)
  await press('.website-open')
  await until(() => chatWindow && !chatWindow.isDestroyed() && count(chatWindow, '.chat-window--ready'), 'reopened chat window')
  chatWindow.close()
  await until(() => !manager.get('p1'), 'normal project window close')
  pass('Privacy information, project chat opens after retry, releases on destroy, reopens and closes cleanly')
  await run('document.querySelector(".website-disconnect").focus()')
  await press('.website-disconnect')
  await find('.website-dialog[open]')
  assert.equal(await run('document.activeElement.textContent'), '取消')
  await snap('03-disconnect')
  await key('Tab')
  assert.equal(await run('document.activeElement.matches(".website-dialog .btn-danger")'), true)
  await key('Tab')
  assert.equal(await run('document.activeElement.matches(".website-dialog .btn-ghost")'), true)
  await key('Escape')
  await until(async () => !await count(main, '.website-dialog[open]'), 'Escape closes confirmation')
  assert.equal(await run('document.activeElement.classList.contains("website-disconnect")'), true)
  assert.deepEqual(revoked, [])
  pass('Cancel by Escape leaves binding intact and returns focus')
  failRevoke = true
  await press('.website-disconnect')
  await press('.website-dialog[open] .btn-danger')
  await find('.website-dialog[open] [role=alert]')
  await snap('04-disconnect-error')
  failRevoke = false
  await press('.website-dialog[open] .btn-danger')
  await press('.website-dialog[open] .btn-danger')
  await find('.website-empty')
  assert.deepEqual(revoked, [sample.bindingId, sample.bindingId])
  assert.equal((await bindings.list())[0].status, 'revoked')
  assert.equal(await run('document.activeElement.id'), 'website-list-title')
  await snap('05-disconnected')
  pass('Failed disconnect stays in dialog, retry submits once and persists revocation')
  failLoad = true
  await route()
  await find('.website-settings [role=alert]')
  assert.equal(await count(main, '.website-empty'), 0)
  failLoad = false
  await press('.website-settings [role=alert] button')
  await find('.website-empty')
  await snap('06-empty')
  await press('.website-help summary')
  await see('生成配图')
  await snap('06-example')
  pass('Load failure is distinct from empty, retry filters revoked sites')
  await pair()
  await find('.agentos-pairing-dialog select')
  assert.equal(await run('document.querySelector(".agentos-pairing-dialog .btn-primary").disabled'), true)
  await setValue(main, '.agentos-pairing-dialog select', 'p2')
  await snap('07-pair')
  await run('document.querySelector(".agentos-pairing-dialog select").focus()')
  await key('Tab', ['shift'])
  assert.equal(await run('document.activeElement.matches(".agentos-pairing-dialog .btn-primary")'), true)
  await key('Tab')
  assert.equal(await run('document.activeElement.matches(".agentos-pairing-dialog select")'), true)
  await key('Escape')
  await until(() => receipts.length === 1, 'cancel receipt')
  assert.deepEqual(receipts, ['rejected'])
  assert.equal(await bindings.findActiveByOrigin(origin), undefined)
  await pair()
  await find('.agentos-pairing-dialog select')
  assert.equal(await run('document.querySelector(".agentos-pairing-dialog select").value'), '')
  await setValue(main, '.agentos-pairing-dialog select', 'p1')
  await press('.agentos-pairing-dialog .btn-primary')
  await find('.website-binding')
  assert.deepEqual(receipts, ['rejected', 'accepted'])
  assert.equal((await bindings.findActiveByOrigin(origin)).projectId, 'p1')
  assert.equal(await count(main, '.website-binding'), 1)
  pass('Explicit project choice, Escape rejects, next request resets, acceptance refreshes in place')
  await run('location.hash="settings/skills"')
  await until(async () => !await count(main, '.website-settings'), 'website settings unmounted')
  await pair()
  await see('管理连接')
  assert.equal(await count(main, '.agentos-pairing-dialog select'), 0)
  await press('.agentos-pairing-dialog .btn-ghost')
  await until(() => receipts.length === 3, 'existing connection managed')
  await find('.website-binding')
  assert.equal((await bindings.findActiveByOrigin(origin)).projectId, 'p1')
  pass('Existing connection cannot be silently redirected to another project')
  nativeTheme.themeSource = 'dark'
  await route()
  await find('.website-binding')
  await snap('08-dark')
  await press('.website-help summary')
  await see('生成配图')
  await snap('08-guide')
  await press('.website-help summary')
  failLoad = true
  await press('.website-settings .btn-toolbar')
  await see('刷新失败')
  assert.equal(await count(main, '.website-binding'), 1)
  failLoad = false
  await press('.website-settings [role=alert] button')
  await until(async () => !await count(main, '.website-settings [role=alert]'), 'refresh recovered')
  pass('Refresh failure preserves the last list and offers a retry')
  main.setContentSize(620, 690)
  await snap('09-narrow')
  nativeTheme.themeSource = 'light'
  assert.equal((await bindings.create({ ...sample, displayName: 'Documentation'.repeat(8),
    origin: 'https://' + 'long-name-'.repeat(5) + 'site.example.org', projectId: 'removed',
    bindingId: 'bnd_' + 'b'.repeat(24) })).ok, true)
  await run('localStorage.setItem("CodeX-UI-Template-locale-v1","en")')
  await route()
  await see('Project unavailable')
  assert.equal(await count(main, '.website-open:disabled'), 1)
  assert.equal(await count(main, '.website-disconnect:not([disabled])'), 2)
  await snap('10-narrow-en')
  main.setContentSize(1100, 720)
  await snap('11-multiple-en')
  pass('Dark, narrow, English, long name and origin, missing project can still be disconnected')

  const { DESKTOP_INVOKE_CHANNELS: desktop } = load('src/desktop-seam.ts')
  ipcMain.removeHandler(desktop.getChatWorkspace)
  ipcMain.handle(desktop.getChatWorkspace, () => ({ ...workspace, projects: [], threads: [], activeProjectId: '', activeThreadId: '' }))
  await run('localStorage.setItem("CodeX-UI-Template-locale-v1","zh")')
  await main.loadFile(path.join(renderer, 'index.html'))
  await find('[data-testid=memory-nav]')
  await pair()
  await see('添加第一个项目')
  assert.equal(await count(main, '.agentos-pairing-dialog select'), 0)
  assert.equal(await count(main, '.agentos-pairing-dialog .btn-primary:enabled'), 0)
  await snap('12-first-run')
  await key('Escape')
  await until(() => receipts.length === 4, 'first-run cancellation')
  assert.equal(receipts.at(-1), 'rejected')
  pass('A first-run pairing request is visible, explains the missing project and cannot be accepted')
}
