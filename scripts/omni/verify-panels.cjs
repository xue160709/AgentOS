const assert = require('node:assert/strict')

exports.verify = async ({
  main, voice, js, count, body, click, until, value, capture, group, getSettingsCount, getStatusCount,
  prompts, urls, applications, chat, operations, settings, check, setup, resolveWith, injected, dev,
}) => {
  await js(main, `(() => {
    window.omniPanelEvents = []
    const record = event => window.omniPanelEvents.push({
      kind: event.type, open: event.detail?.open, refresh: event.detail?.refresh, hash: location.hash
    })
    for (const type of ['hashchange', 'agentos:open-side-panel', 'agentos:open-agent-status']) window.addEventListener(type, record)
  })()`)
  const events = () => js(main, 'window.omniPanelEvents')
  const hash = () => js(main, 'location.hash')
  const initial = await hash()
  const sidebar = '.app-sidebar [data-settings-category="developer"]'
  assert.equal(await count(main, '#panel-settings-developer'), 0)
  if (group === 'developer') {
    assert.equal(dev, true)
    await check('settings.developer', '打开开发者设置', async () => {
      assert.equal(await hash(), '#settings/developer')
      assert.equal(await count(main, sidebar + '.is-active'), 1)
      assert.ok(await count(main, '#panel-settings-developer [role=listitem] button:enabled'))
      assert.equal(await count(main, 'dialog[open]'), 0)
      await capture(main, 'developer')
      const hits = (await events()).filter(e => e.kind === 'hashchange' && e.hash === '#settings/developer')
      return { activationCount: hits.length, assertion: '开发夹具允许入口，核对路径、选中分类和已加载的维护控件，没有打开清理对话框' }
    })
    assert.equal(prompts.length + chat.length + operations.length, 0)
    return
  }
  // No launch privileges in this production fixture. A disabled category
  // must not be treated as a request for the default settings screen.
  assert.equal(dev, false)
  assert.equal(await js(main, '!!window.desktop.isDevRuntime'), false)
  const activeChat = () => js(main, 'document.querySelector(".app-thread-row.is-active .app-thread-title")?.textContent')
  const previousChat = await activeChat()
  assert.ok(previousChat)
  const openSettings = async () => {
    assert.equal((await setup('打开模型与工具', 'auto')).status, 'success')
    assert.equal(await hash(), '#settings/general')
    assert.equal(await count(main, '#btn-settings-back-app'), 1)
  }
  const restored = async () => {
    assert.equal(await hash(), initial)
    assert.equal(await count(main, '#btn-settings-back-app'), 0)
    assert.equal(await count(main, '#panel-home:not([hidden])'), 1)
    assert.equal(await activeChat(), previousChat)
    assert.equal(prompts.length + operations.length + chat.length, 0)
  }
  await openSettings()
  assert.equal((await setup('返回应用。', 'auto')).status, 'success')
  await restored()
  await openSettings()
  const beforeReturn = (await events()).length
  await check('settings.leave', '返回应用', async () => {
    await restored()
    const hits = (await events()).slice(beforeReturn).filter(e => e.kind === 'hashchange' && e.hash === initial)
    return { activationCount: hits.length, assertion: '从设置返回原对话，路径只切换一次，无模型调用或消息发送' }
  })
  for (const text of ['把微信设置打开', '打开微信设置页面？', '帮我打开微信设置好不好', '打开项目设置']) {
    const reply = await setup(text, 'auto')
    assert.equal(reply.status, 'unsupported')
    assert.match(reply.message, /手动打开/)
  }
  for (const text of ['打开“资料库”这个页面', '打开资料裤，资料裤页面']) {
    assert.equal((await setup(text, 'auto')).status, 'unsupported', text)
  }
  assert.equal(await hash(), initial)
  assert.equal(prompts.length + operations.length + chat.length + urls.length + applications.length, 0)
  // An incorrect provider proposal would shorten the query and move it to
  // another scope. Explicit local queries must not consult it in the first place.
  resolveWith(injected('search.open', 'page', { query: '预算', scope: 'tasks' }))
  for (const [text, scope, query] of [
    ['搜索「周报预算」', '全部', '周报预算'],
    ['在消息里帮我搜索‘周报预算’', '消息', '周报预算'],
    ['搜索文件中的“周报预算”', '文件', '周报预算'],
    ['查找有关“周报预算”的文件', '文件', '周报预算'],
    ['请在记忆里搜索「  A/B  C++  」', '记忆', '  A/B  C++  '],
  ]) {
    assert.equal((await setup(text, 'auto')).status, 'success', text)
    assert.equal(await value(main, '#app-search-input'), query)
    assert.equal(await js(main, 'document.querySelector(".app-search-scope[aria-pressed=true]")?.textContent.trim()'), scope)
    if (scope === '文件') {
      const titles = () => js(main, '[...document.querySelectorAll(".app-search-result-title")].map(node => node.textContent)')
      await until(async () => (await titles()).length > 0, 'matching file from the active project')
      assert.deepEqual(await titles(), ['周报预算-本项目.md'])
      if (text.startsWith('查找有关')) await capture(main, 'file-search-result')
    }
  }
  await capture(main, 'literal-search')
  await click(main, '.app-search-close')
  await until(async () => !await count(main, '#app-search-input'), 'search closed')
  for (const [text, guidance] of [['在消息里帮我搜索「」', /搜索的内容/], ['搜索「周报预算', /成对的引号/]]) {
    const reply = await setup(text, 'auto')
    assert.equal(reply.status, 'unsupported', text)
    assert.match(reply.message, guidance)
    assert.equal(await count(main, '#app-search-input'), 0)
  }
  await capture(voice, 'search-guidance')
  assert.equal(prompts.length + operations.length + chat.length + urls.length + applications.length, 0)
  resolveWith(undefined)
  assert.notEqual((await setup('打开开发者设置', 'command')).status, 'success')
  assert.equal(await hash(), initial)
  assert.equal(await count(main, '#panel-settings-developer'), 0)

  const reads = getSettingsCount()
  await check('help.settings.describe', '现在设置了多少模型厂商', async receipt => {
    const provider = settings.read().providers[0]
    assert.match(receipt.message, /1 个模型厂商/)
    assert.ok(receipt.message.includes(provider.name) && receipt.message.includes(provider.model))
    assert.ok(!receipt.message.includes(provider.apiKey))
    assert.ok((await body(voice)).includes(receipt.message))
    assert.equal(await hash(), initial)
    return { activationCount: getSettingsCount() - reads, assertion: '只读取一次隔离配置，命令窗口显示正确的厂商数、名称和当前模型，未显示密钥' }
  })

  const files = '#app-file-panel[aria-hidden="false"] [data-testid="drawer-files"][aria-selected="true"]'
  assert.equal((await setup('打开文件面板', 'command')).status, 'success')
  assert.equal(await count(main, files), 1)
  await check('help.side-panel.close', '关闭文件面板', async () => {
    assert.equal(await count(main, files), 0)
    assert.equal(await count(main, '#app-file-panel[aria-hidden="true"], #workspace-side-panel-files[hidden]') > 0, true)
    const hits = (await events()).filter(e => e.kind === 'agentos:open-side-panel' && e.open === false)
    return { activationCount: hits.length, assertion: '已打开文件抽屉，接收一次关闭请求，读回抽屉关闭或文件标签隐藏' }
  })
  const url = 'https://example.org/help?q=Case&x=2#part'
  await check('help.system.openUrl', '打开 ' + url, async () => {
    assert.deepEqual(urls, [url])
    return { activationCount: urls.length, assertion: '模拟系统打开接口收到一次规范地址，大小写、查询和片段完整，没有访问网络' }
  })
  assert.equal(prompts.length, 0)
  resolveWith(injected('system.openApp', 'page', { appName: 'Safari' }))
  await check('help.system.openApp', '唤起 Safari 浏览器', async () => {
    assert.deepEqual(applications, ['Safari'])
    assert.equal(prompts.length, 1)
    return { activationCount: applications.length, assertion: '受控模型提议经宿主校验，模拟系统应用接口收到一次 Safari，未实际启动' }
  })
  resolveWith(undefined)

  const status = '#agent-status-panel .agent-status-panel__overview'
  assert.equal((await setup('打开智能体状态', 'command')).status, 'success')
  const previous = getStatusCount()
  const model = () => js(main, 'document.querySelector("' + status + ' strong")?.textContent')
  assert.equal(await model(), 'Fixture-' + previous)
  await check('help.agent-status.refresh', '刷新智能体状态', async () => {
    const hits = (await events()).filter(e => e.kind === 'agentos:open-agent-status' && e.refresh)
    assert.equal(getStatusCount(), previous + 1)
    assert.equal(await model(), 'Fixture-' + (previous + 1))
    await capture(main, 'status-refreshed')
    return { activationCount: hits.length, assertion: '从已有状态面板刷新一次，核对一次读取及概览中的新模型标记' }
  })
  assert.equal(await hash(), initial)
  assert.equal(prompts.length, 1)
  assert.equal(chat.length + operations.length, 0)
}
