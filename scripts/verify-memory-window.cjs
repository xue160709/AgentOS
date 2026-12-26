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
  ipcMain.handle('memory:action', invoke)
  ipcMain.handle('weixin:action', () => ({ enabled: false }))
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
  for (let n = 0; n < 61; n++) await item('回归样例 ' + (n + 1), 'note', '保留独立的测试数据 ' + n)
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
    empty()
    await js(main, 'localStorage.setItem("CodeX-UI-Template-locale-v1","en")')
    await main.loadFile(file)
    await check('.app-shell-empty')
    await clickLabel('.app-shell-empty button', 'Memory')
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
