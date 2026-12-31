// Real compiled renderer/preload and Rust service with isolated workspace and synthetic notes.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { ipcMain, nativeTheme } = require('electron')

async function verify({
  main,
  js,
  count,
  body,
  click,
  setValue,
  capture,
  until,
  wait,
  pass,
  workspace,
  load,
  profile,
  renderer,
  empty,
}) {
  const { MemoryService, memoryPaths, dispatchMemory } = load('electron/memory-service.ts')
  const home = fs.realpathSync(profile)
  const root = path.resolve(__dirname, '..')
  const resources = process.env.MEMORY_TEST_RESOURCES
  const paths = memoryPaths(resources || root, !!resources, home)
  const projects = workspace.projects.map((p) => ({ id: p.id, name: p.name, root: p.path, additional: [] }))
  for (const p of projects) fs.mkdirSync(p.root, { recursive: true })
  const service = new MemoryService(
    paths,
    () => projects,
    () => {},
  )
  const file = path.join(renderer, 'index.html')
  const url = pathToFileURL(file).href
  const invoke = (e, op, input) => dispatchMemory(service, main, url, e, op, input)
  let delaySearch, releaseSearch
  ipcMain.handle('memory:action', async (event, op, input) => {
    const result = await invoke(event, op, input)
    if (op === 'memory_search' && delaySearch && input.source === 'personal') {
      await new Promise(resolve => { releaseSearch = resolve })
    }
    return result
  })
  ipcMain.handle('weixin:action', () => ({ enabled: false }))
  const { BOT_CHANNEL } = load('src/bot-profiles.ts')
  const { BotProfileStore } = load('electron/bot-profile-store.ts')
  const store = new BotProfileStore(home)
  const bot = name => store.handle({ kind: 'save', draft: { name, role: '助手', instructions: '合成数据测试' } }, workspace).savedId
  const owner = bot('阿禾')
  const other = bot('小岚')
  const original = workspace.threads.find(t => t.id === 'thread-b')
  original.title = '投影准备会'
  original.bot = { participants: [{ id: owner, name: '阿禾' }] }
  store.handle({ kind: 'remember', id: owner, revision: 1, projectId: 'p1',
    text: '每周五确认投影线', sourceThreadId: 'thread-b' }, workspace)
  for (let revision = 1; revision <= 100; revision++) {
    const projectId = revision <= 50 ? 'p1' : 'p2'
    store.handle({ kind: 'remember', id: other, revision, projectId, view: 'project:' + projectId,
      text: projectId + '-演示记忆-' + revision }, workspace)
  }
  const botReads = []
  ipcMain.handle(BOT_CHANNEL, (_, input) => {
    if (input.kind === 'memories') botReads.push(input.view)
    return { ok: true, value: store.handle(input, workspace) }
  })
  const act = (op, input = {}) => service.action(op, input)
  const item = (title, kind, body, extra = {}) =>
    act('memory_change', {
      scopeId: extra.project ? 'p1' : '',
      change: {
        op: 'create',
        shared: !!extra.shared,
        pinned: !!extra.pin,
        content: { kind, title, body, project: '' },
      },
    })
  const fill = (selector, text) => setValue(main, selector, text)
  const tap = (selector) => click(main, selector)
  const check = async (selector, n = 1) => until(async () => (await count(main, selector)) === n, selector + ' × ' + n)
  const see = async (text) => until(async () => (await body(main)).includes(text), text)
  const page = () => check('[data-testid=memory-page]')
  const nav = '[data-testid=memory-nav]'
  const clickLabel = async (selector, label) => {
    const code =
      '[...document.querySelectorAll(' +
      JSON.stringify(selector) +
      ')].find(b=>!b.disabled&&b.textContent.includes(' +
      JSON.stringify(label) +
      ')&&b.getBoundingClientRect().width>0)'
    await until(() => js(main, '!!(' + code + ')'), label)
    await js(main, code + '.click()')
  }
  await act('memory_access', { id: 'p1', enabled: true })
  for (let n = 0; n < 61; n++) await item(n === 0 ? '通知格式' : '回归样例 ' + (n + 1), 'note', '保留独立的测试数据 ' + n)
  await item('演示环境使用离线导出', 'decision', '现场网络不稳定，优先保证 CSV 可离线导出。', {
    project: true,
    shared: true,
  })
  await item('讲解时先放真实案例', 'method', '给出一个具体例子，再介绍思考过程。')
  const host = { cwd: projects[0].root, thread: 'thread-a', request: 'new', backend: 'codex', projectId: 'p1' }
  await service.turn({ ...host, prompt: '增加导出功能' })
  await service.turn({ ...host, result: '已完成导出功能，测试通过。下一步验证空文件。' })
  await item(
    '交付时先给结论',
    'preference',
    '先说明用户现在能用什么，再提供相关文件和验证结果。\n\n## 示例\n\n- 列出本次完成的工作\n- 分开说明待验证项\n- 需要时提供原始材料\n\n![远程图片](https://test.invalid/pixel.png)',
    { pin: true, shared: true },
  )
  nativeTheme.themeSource = 'light'
  main.setContentSize(1390, 820)
  await main.loadFile(file)
  try {
    await check(nav)
    await tap(nav)
    await page()
    await check('.mem-row', 60)
    await see('交付时先给结论')
    assert.equal(await count(main, '.mem-reader img'), 0)
    assert.equal(await count(main, '.mem-layout > nav'), 1)
    assert.equal(await count(main, '[aria-current=page].app-nav-item'), 1)
    await capture(main, 'desktop-light')
    await clickLabel('.mem-list > button', '加载更多')
    await check('.mem-row', 65)
    await fill('.mem-search input', '演示 CSV')
    await check('.mem-row')
    await see('现场网络不稳定')
    await clickLabel('.mem-filters button', '清空')
    await check('.mem-row', 60)
    pass('Memory: selected sidebar, paging, multi-word filtering, no remote Markdown images')
    await tap('.mem-index button[aria-label="新建"]')
    await check('.mem-dialog[open]')
    await fill('.mem-form input[aria-label="标题"]', '桌面新增')
    await fill('.mem-form textarea', '新增长期记忆，保持私有。')
    await clickLabel('.mem-form footer button', '取消')
    await clickLabel('.mem-form footer button', '继续编辑')
    await tap('.mem-form button[type=submit]')
    await check('.mem-dialog', 0)
    await see('桌面新增')
    await check('[data-testid=memory-saved] button')
    await tap('[data-testid=memory-saved] button')
    await check('.mem-index .mem-row[aria-pressed="true"]')
    assert.equal((await act('memory_snapshot')).cards.find((c) => c.title === '桌面新增').status, 'private')
    await clickLabel('.mem-reader .mem-actions button', '编辑')
    await fill('.mem-form textarea', '修改后的本机内容。')
    await tap('.mem-form button[type=submit]')
    await check('.mem-dialog', 0)
    await tap('.mem-reader button[aria-label="历史版本"]')
    await see('新增长期记忆，保持私有。')
    await tap('.mem-dialog header button')
    pass('Memory: cancel, recover draft, private create, edit, version history')
    const choose = (selector, index) =>
      js(
        main,
        '(()=>{const s=document.querySelector(' +
          JSON.stringify(selector) +
          ');s.selectedIndex=' +
          index +
          ';s.dispatchEvent(new Event("change",{bubbles:true}))})()',
      )
    await clickLabel('.mem-index footer button', '整理记忆')
    await clickLabel('.mem-dialog summary', '合并或拆分')
    await choose('.mem-dialog select', 1)
    await clickLabel('.mem-dialog button', '合并为草稿')
    await check('.mem-form')
    assert.ok(await js(main, 'document.querySelector(".mem-form textarea").value.includes("修改后的本机内容。")'))
    assert.equal(await js(main, 'document.querySelector(".mem-form input[type=checkbox]").checked'), false)
    await fill('.mem-form input[aria-label="标题"]', '已核对的合并草稿')
    await tap('.mem-form button[type=submit]')
    await check('.mem-dialog', 0)
    const merged = (await act('memory_snapshot')).cards.find((c) => c.title === '已核对的合并草稿')
    assert.equal(merged.status, 'private')
    assert.equal(merged.links.length, 2)
    await clickLabel('.mem-index footer button', '整理记忆')
    await clickLabel('.mem-dialog summary', '合并或拆分')
    await clickLabel('.mem-dialog button', '拆分为新记忆')
    await check('.mem-form')
    await choose('.mem-form select', 1)
    await check('.mem-form button[type=submit]:disabled')
    await tap('.mem-form input[data-mm-label="确认变更范围"]')
    await fill('.mem-form input[aria-label="标题"]', '另存到项目甲的部分')
    await fill('.mem-form textarea', '拆分后仅保存选定部分。')
    await tap('.mem-form button[type=submit]')
    await check('.mem-dialog', 0)
    const split = (await act('memory_snapshot')).cards.find((c) => c.title === '另存到项目甲的部分')
    assert.equal(split.status, 'private')
    assert.equal(split.scopeId, 'p1')
    assert.equal(split.links.length, 0)
    pass('Memory: merge and split via private drafts, explicit cross-scope confirmation, no copied links')
    await tap('.mem-index button[aria-label="更多"]')
    await see('Agent 接入')
    await check('.mem-connection', 4)
    await see('独立 DSH 使用 Skill 和 CLI')
    const labels = await js(main, '[...document.querySelectorAll(".mem-connection")].map(row => row.innerText)')
    assert.equal(labels.filter(text => text.includes('Skill + Hook')).length, 3)
    assert.ok(labels.some(text => text.includes('DSH') && !text.includes('Skill + Hook')))
    assert.ok(await js(main, 'document.querySelectorAll(".mem-connection")[3].getBoundingClientRect().bottom <= document.querySelector(".mem-dialog").getBoundingClientRect().bottom'))
    await capture(main, 'connections')
    await clickLabel('.mem-connection button', '接入')
    await see('已配置')
    await until(() => fs.existsSync(path.join(home, '.codex', 'hooks.json')), 'test hook config')
    await clickLabel('.mem-connection button', '断开')
    await until(async () => !(await act('memory_snapshot')).connections[0].configured, 'disconnect isolated hooks')
    await clickLabel('.mem-content button', '旧版 SQLite')
    await see('旧版资料库')
    await clickLabel('.mem-content button', '新增')
    await fill('.mem-content textarea', '历史资料样本')
    await clickLabel('.mem-content button', '保存')
    await see('历史资料样本')
    await clickLabel('.mem-content section button', '编辑')
    await fill('.mem-content textarea', '历史资料编辑成功')
    await clickLabel('.mem-content button', '保存')
    await see('历史资料编辑成功')
    await tap('.mem-dialog header button')
    pass('Memory: install, disconnect, legacy create/edit through real IPC')
    await clickLabel('.mem-nav', '工作记忆')
    await check('.mem-row')
    await see('验证空文件')
    nativeTheme.themeSource = 'dark'
    main.setContentSize(1020, 705)
    await wait(220)
    await capture(main, 'work-dark')
    await clickLabel('.mem-reader button', '摘入长期记忆')
    await check('.mem-dialog[open]')
    assert.equal(await js(main, 'document.querySelector(".mem-form select").value'), 'p1')
    assert.equal(await js(main, 'document.querySelector(".mem-form input[type=checkbox]").checked'), false)
    await fill('.mem-form input[aria-label="标题"]', '导出核验结论')
    await tap('.mem-form button[type=submit]')
    await check('.mem-dialog', 0)
    const excerpt = (await act('memory_snapshot')).cards.find((c) => c.title === '导出核验结论')
    assert.equal(excerpt.scopeId, 'p1')
    assert.equal(excerpt.status, 'private')
    await clickLabel('.mem-reader button', '归档')
    await clickLabel('.mem-reader button', '永久删除')
    await clickLabel('.mem-dialog footer button', '取消')
    assert.ok((await act('memory_snapshot')).cards.find((c) => c.id === excerpt.id))
    await clickLabel('.mem-reader button', '永久删除')
    await clickLabel('.mem-dialog footer button', '确认删除')
    await check('.mem-dialog', 0)
    assert.equal(
      (await act('memory_snapshot')).cards.some((c) => c.id === excerpt.id),
      false,
    )
    pass('Memory: work excerpt stays private in its project, archive and explicit permanent deletion')
    await clickLabel('.mem-nav', '工作记忆')
    await check('.mem-row')
    await tap('.mem-index button[aria-label="更多"]')
    await see('Agent 接入')
    await tap('.mem-dialog header button')
    main.setContentSize(800, 700)
    await wait(220)
    await tap('.mem-row')
    await see('验证空文件')
    await capture(main, 'narrow-reader')
    await tap('.mem-back')
    assert.equal(
      await js(
        main,
        'document.querySelector(".mem-root").scrollWidth<=document.querySelector(".mem-root").clientWidth',
      ),
      true,
    )
    pass('Memory: bounded work handoff, dark and narrow list/reader navigation')
    await tap('.mem-index button[aria-label="更多"]')
    await clickLabel('.mem-content button', '新建无记忆对话')
    await until(() => service.isolated('isolated-thread'), 'locked private thread')
    await check('[data-testid=memory-page]', 0)
    assert.equal(await service.isolated('thread-a'), false)
    pass('Memory: newly created isolated chat is marked before activation, other threads unchanged')
    nativeTheme.themeSource = 'light'
    main.setContentSize(1100, 720)
    const search = query => js(main, 'window.dispatchEvent(new CustomEvent("agentos:open-search",{detail:{scope:"memory",query:' + JSON.stringify(query) + '}}))')
    const source = '[data-testid=search-memory-source]'
    await search('演示环境使用离线导出')
    await check('.app-search-result')
    assert.match(await js(main, 'document.querySelector(".app-search-result").innerText'), /项目甲/)
    await tap('.app-search-result')
    await until(() => js(main, 'document.querySelector(".mem-reader h2")?.innerText==="演示环境使用离线导出"'), 'original project entry')
    await search('通知格式')
    await check(source)
    await fill('.app-search-select select[data-mm-label="项目"]', 'all')
    await fill(source, 'personal')
    await check('.app-search-result')
    assert.match(await js(main, 'document.querySelector(".app-search-result").innerText'), /通知格式/)
    await capture(main, 'search-personal')
    await tap('.app-search-result')
    await check('.app-search-panel', 0)
    await until(() => js(main, 'document.querySelector(".mem-reader h2")?.innerText==="通知格式"'), 'original note beyond first 60')
    await check('.mem-row[aria-pressed=true]')
    await search('确认投影线')
    await check(source)
    await fill(source, 'personal')
    await see('个人笔记中没有匹配结果')
    delaySearch = true
    await fill('#app-search-input', '通知格式')
    await until(() => !!releaseSearch, 'held personal result')
    await fill(source, 'bot')
    delaySearch = false
    releaseSearch()
    await wait(160)
    await check('.app-search-result', 0)
    await fill('#app-search-input', '确认投影线')
    await see('未搜索 Bot 私有记忆')
    assert.deepEqual(botReads, [])
    await tap('[data-testid=search-bot-memory]')
    await check('[data-testid=bot-manager]')
    assert.deepEqual(botReads, [])
    await tap('[data-bot-id="' + owner + '"][data-testid=bot-entry]')
    const row = '[data-testid=bot-memory-row]'
    await check(row)
    assert.match(await js(main, 'document.querySelector(".bot-memory-text").innerText'), /每周五确认投影线/)
    await capture(main, 'search-bot')
    await fill('[data-testid=bot-memory-filter]', 'project:p2')
    await see('这位 Bot 在所选范围内没有匹配的记忆')
    await check(row, 0)
    await tap('[data-bot-id="' + other + '"][data-testid=bot-entry]')
    assert.equal(await js(main, 'document.querySelector("[data-testid=bot-memory-filter]").value'), 'project:p2')
    await see('这位 Bot 在所选范围内没有匹配的记忆')
    assert.equal(await js(main, 'document.querySelector("[data-testid=bot-memory-add]").disabled'), true)
    await see('这位 Bot 的记忆已满')
    await fill('[data-testid=bot-memory-query]', '')
    await check(row, 50)
    assert.doesNotMatch(await js(main, 'document.querySelector(".bot-memories").innerText'), /p1-演示记忆/)
    await capture(main, 'bot-memory-capacity')
    await tap('[data-testid=bot-memory-edit]')
    await fill('[data-testid=bot-memory-text]', '容量已满仍可编辑')
    await tap('[data-testid=bot-memory-save]')
    await see('容量已满仍可编辑')
    await check('[data-testid=bot-memory-add]:disabled')
    await tap('[data-testid=bot-memory-forget]')
    await tap('[data-testid=bot-confirm]')
    await check(row, 49)
    await check('[data-testid=bot-memory-add]:enabled')
    await fill('[data-testid=bot-memory-query]', '确认投影线')
    pass('UX-13: full bot with 50 entries per project disables add, still edits and restores capacity after removal')
    await fill('[data-testid=bot-memory-filter]', 'project:p1')
    await see('这位 Bot 在所选范围内没有匹配的记忆')
    await check(row, 0)
    await tap('[data-bot-id="' + owner + '"][data-testid=bot-entry]')
    await check(row)
    await tap('[data-testid=bot-memory-edit]')
    await tap('[data-testid=bot-memory-save]')
    await tap('[data-testid=bot-memory-original]')
    assert.equal(await js(main, 'document.activeElement.dataset.testid'), 'bot-memory-row')
    await tap('[data-testid=bot-memory-source]')
    await check('[data-testid=bot-manager]', 0)
    await check('[data-testid=memory-page]', 0)
    await until(() => js(main, 'document.querySelector(".app-thread-row.is-active .app-thread-title")?.textContent === "投影准备会"'), 'source conversation')
    pass('UX-13: explicit personal lookup opens the original, bot notes stay in the scoped manager and return to the source')
    empty()
    await js(main, 'localStorage.setItem("CodeX-UI-Template-locale-v1","en")')
    await main.loadFile(file)
    await check('[data-testid=memory-nav]')
    await clickLabel('button[data-testid=memory-nav]', 'Memory')
    await page()
    await see('Organize')
    main.setContentSize(360, 690)
    await wait(220)
    await capture(main, 'empty-project-english')
    assert.equal(
      await js(
        main,
        'document.querySelector(".mem-root").scrollWidth<=document.querySelector(".mem-root").clientWidth',
      ),
      true,
    )
    pass('Memory: no-project entry in English at 360 px')
    assert.throws(() => invoke({ sender: main.webContents, senderFrame: { url } }, 'memory_snapshot', {}))
    assert.throws(() => invoke({ sender: {}, senderFrame: main.webContents.mainFrame }, 'memory_snapshot', {}))
    pass('Memory: rejected foreign renderer and frame')
  } catch (err) {
    await capture(main, 'failure')
    console.error('UI state', (await body(main)).slice(0, 750))
    throw err
  }
}
module.exports = { verify }
