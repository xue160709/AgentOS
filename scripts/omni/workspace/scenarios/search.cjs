'use strict'

// 全部记录仅存在于本次进程。文件结果只提供目录和文件名。
exports.fixture = ({ adapter, ipcMain, load, workspace }) => {
  const now = Date.now()
  const daysAgo = (n) => {
    const d = new Date(now)
    return d.setDate(d.getDate() - n)
  }
  const { recentPage } = load('src/recent-page.ts')
  const { periodStart } = load('src/cli-activity.ts')
  const local = (title, tool, days, project = '项目甲') => ({
    key: tool + ':' + title,
    title,
    project,
    tool,
    model: '',
    updatedAt: daysAgo(days),
  })
  const recent = [
    local('交班核对', 'claude-code', 0),
    local('迁移预演', 'codex', 1),
    local('服务联调', 'claude-code', 2, '项目乙'),
    local('初版方案', 'codex', 15),
  ]
  let refreshed = false
  adapter.listRecentChats = (_, q) => {
    if (q.refresh && !refreshed) {
      refreshed = true
      recent.push(local('终端测试结果', 'codex', 0))
    }
    const rows = recent.filter(
      (r) =>
        (!q.tool || r.tool === q.tool) &&
        r.updatedAt >= periodStart(q.period || 'all', now) &&
        (!q.search || [r.title, r.project, r.model].some((s) => s.includes(q.search))),
    )
    return { ...recentPage(rows, q, q.limit || 8, now), loading: false, unavailable: [] }
  }
  const message = (id, content) => ({ id, content, type: 'message', role: 'user', status: 'done', createdAt: now })
  adapter.readRecentChat = (_, key) =>
    key === 'codex:迁移预演'
      ? { items: [message('dryrun', '迁移预演日志：缺少测试配置。')], messages: {}, incomplete: false }
      : null

  const daily = workspace.threads.find((t) => t.id === 'thread-a')
  const meeting = workspace.threads.find((t) => t.id === 'thread-news')
  const add = (id, title, age, extra) =>
    workspace.threads.push({
      ...daily,
      id,
      title,
      updatedAt: daysAgo(age),
      ...extra,
      chatState: { ...daily.chatState, items: [message(id + '-text', title)] },
    })
  add('archived-case', '旧版下线例外约定', 18, { archivedAt: daysAgo(15) })
  add('task-archive', '结项核验 · 历史运行', 5, { purpose: 'task-run', archivedAt: daysAgo(2) })
  add('task-old', '发布巡检 · 上月', 25, { purpose: 'task-run', pinnedAt: daysAgo(20) })
  add('task-new', '发布巡检 · 本周', 1, { purpose: 'task-run' })
  const delivery = '周五前交付，前提是周三完成验收。'
  meeting.chatState.items.push(message('meeting-delivery', delivery))
  daily.chatState.items.push(message('daily-delivery', '周五前交付第一版。'))
  const hit = (projectId, threadId, threadTitle, itemId, snippet, score) => ({
    id: 'hit-' + itemId,
    documentKind: 'message',
    projectId,
    threadId,
    itemId,
    role: 'user',
    threadTitle,
    title: threadTitle,
    subtitle: '',
    snippet,
    body: snippet,
    updatedAt: now,
    score,
    metadata: {},
  })
  const results = [
    hit('p1', 'thread-a', '日报', 'client-ratio', '客户端灰度比例 5%', 80),
    hit('p2', 'service-notes', '服务端评审', 'server-ratio', '服务端灰度比例 10%', 75),
    hit('p1', 'thread-a', '日报', 'daily-delivery', '周五前交付第一版。', 500),
    hit('p1', 'thread-news', '早会', 'meeting-delivery', '周五前交付…', 80),
  ]
  adapter.searchChatHistory = (_, projectId, query) => ({
    ok: true,
    projectId,
    items: results.filter((r) => (!projectId || r.projectId === projectId) && r.snippet.includes(query)),
  })
  const channel = load('src/project-chat-ipc-seam.ts').PROJECT_CHAT_INVOKE_CHANNELS.searchProjectFiles
  const files = ['正式访谈', '正式访谈/01.md', '试访/01.md'].map((relativePath) => ({
    label: relativePath.split('/').at(-1),
    type: relativePath.endsWith('.md') ? 'file' : 'directory',
    relativePath,
  }))
  ipcMain.handle(channel, (_, { projectId, query }) => ({
    ok: true,
    value: projectId === 'p1' ? files.filter((f) => f.relativePath.includes(query)) : [],
  }))
}

exports.run = async ({ test, go, see, home, dom, wait, until, main, setValue, value, assert }) => {
  const input = '#app-search-input'
  const project = '.app-search-select select:has(option[value=current])'
  const date = '.app-search-select select:has(option[value="7d"])'
  const picker = '.app-search-file-hint button'
  const hasResult = (title) => see('.app-search-result[data-mm-label="' + title + '"]')
  const isScope = (scope) => see('.app-search-panel[data-search-scope=' + scope + ']')
  const edit = async (sel, text) => {
    await until(() => see(sel), '可编辑控件 ' + sel, 2500)
    await setValue(main, sel, text)
    await until(async () => (await value(main, sel)) === text, '输入 ' + text, 2000)
  }
  const search = async (scope, term) => {
    if (await see('.app-search-close')) await go('.app-search-close')
    await go('#btn-sidebar-search')
    const tab = { files: 2, messages: 3, chats: 5, tasks: 7 }[scope]
    await go('.app-search-scope:nth-child(' + tab + ')')
    assert(await isScope(scope))
    await edit(input, term)
    await wait(260)
  }
  await search('messages', '灰度比例')
  assert.equal(await value(main, project), 'current')
  await until(() => hasResult('日报'), '仅项目甲的灰度比例消息')
  assert(!(await hasResult('服务端评审')))
  await test(
    'chat06',
    async () =>
      (await isScope('messages')) &&
      (await value(main, input)) === '灰度比例' &&
      (await value(main, project)) === 'all' &&
      (await hasResult('日报')) &&
      (await hasResult('服务端评审')),
    '消息搜索保留「灰度比例」，范围改为全部项目，项目甲和项目乙的模拟命中同时可见。',
  )

  await search('chats', '旧版下线')
  const archived = '.app-search-option input[type=checkbox]'
  assert(await see(archived + ':not(:checked)'))
  await test(
    'chat07',
    async () =>
      (await isScope('chats')) &&
      (await value(main, input)) === '旧版下线' &&
      (await see(archived + ':checked')) &&
      (await hasResult('旧版下线例外约定')),
    '勾选包含已归档，原查询「旧版下线」下出现已归档的「旧版下线例外约定」。',
  )

  await search('tasks', '结项核验')
  assert(!(await hasResult('结项核验 · 历史运行')))
  await test(
    'tasks18',
    async () =>
      (await isScope('tasks')) &&
      (await see(archived + ':checked')) &&
      (await value(main, input)) === '结项核验' &&
      (await hasResult('结项核验 · 历史运行')),
    '当前任务查询没有变化，结果包含结项核验的归档运行记录。',
  )

  await search('files', '隔周回访')
  assert.equal(await value(main, project), 'current')
  await test(
    'files07',
    async () =>
      (await isScope('files')) && (await value(main, input)) === '隔周回访' && (await value(main, project)) === 'all',
    '保留文件名查询并将范围扩大到所有项目。',
  )
  await edit(project, 'current')
  await test(
    'files08',
    async () =>
      (await isScope('files')) &&
      (await value(main, input)) === '' &&
      (await see('.app-search-file-hint span[title="隔周回访"]')) &&
      (await hasResult('正式访谈/')),
    '进入选择文件查找正文，保留「隔周回访」，文件名输入框清空并出现候选目录。',
  )

  const folder = '.app-search-result[data-directory=true][data-workspace-path="正式访谈"]'
  const prepareFolder = async () => {
    await search('files', '试用期')
    await go(picker)
    await edit(input, '正式访谈')
    await until(() => see(folder), '候选目录正式访谈')
  }
  await prepareFolder()
  await test(
    'files09',
    async () =>
      (await see('.app-search-file-hint span[title="试用期"]')) &&
      (await value(main, project)) === 'directory' &&
      (await value(main, input)) === '' &&
      (await see('.app-search-result[data-workspace-path="正式访谈/01.md"]')) &&
      !(await see('.app-search-result[data-workspace-path="试访/01.md"]')),
    '选择「正式访谈」目录，正文词仍为「试用期」，仅见该目录的 01.md，未打开文件。',
  )

  await search('messages', '周五前交付')
  const second = '#app-search-result-1[data-mm-label="早会"]'
  await until(() => see(second), '第二条为早会')
  await test(
    'chat08',
    '[data-transcript-item-id="meeting-delivery"].is-search-highlight',
    '跳到第二条消息结果，早会中对应的「周五前交付」原消息获得定位高亮。',
  )

  await home()
  await search('tasks', '发布巡检')
  assert((await hasResult('发布巡检 · 上月')) && (await hasResult('发布巡检 · 本周')))
  await test(
    'tasks17',
    async () =>
      (await isScope('tasks')) &&
      (await value(main, input)) === '发布巡检' &&
      (await value(main, date)) === '7d' &&
      (await hasResult('发布巡检 · 本周')) &&
      !(await hasResult('发布巡检 · 上月')),
    '任务搜索保留「发布巡检」，时间改为 7 天，本周记录保留，上月置顶记录消失。',
  )
  await go('.app-search-close')

  const group = '.recent-options label:first-child select'
  const sort = '.recent-options label:last-child select'
  const filters = '.recent-chats button[data-mm-label="筛选最近的对话"]'
  const tool = '.recent-filters select:has(option[value=codex])'
  const period = '.recent-filters select:has(option[value=week])'
  const row = '.recent-row[data-mm-label="迁移预演"]'
  const visibleRows = () => dom(() => [...document.querySelectorAll('.recent-row')].map((r) => r.dataset.mmLabel).join('|'))
  const scroll = async () => {
    await dom(() => document.querySelector('.recent-chats').scrollIntoView({ block: 'end' }))
    await wait(160)
  }
  await until(() => see(row), '合成的本机对话记录')
  await scroll()
  await test(
    'chat01',
    async () =>
      (await value(main, group)) === 'time' &&
      (await dom(() =>
        [...document.querySelectorAll('.recent-group')].some(
          (h) => h.innerText.trim() === '昨天' && h.nextElementSibling?.dataset.mmLabel === '迁移预演',
        ),
      )),
    '在最近对话选择按时间分组，「迁移预演」出现在「昨天」标题下。',
  )
  await edit(group, 'none')
  await go(filters)
  await edit('.recent-filters input', '项目甲')
  await until(async () => (await visibleRows()) === '交班核对|迁移预演|初版方案', '项目甲的三条记录按最新优先排列')
  await scroll()
  await test(
    'chat02',
    async () => (await value(main, sort)) === 'oldest' && (await visibleRows()) === '初版方案|迁移预演|交班核对',
    '已筛到项目甲的三条记录改为最早优先，列表顺序从「交班核对」在前变为「初版方案」在前。',
  )
  await edit(sort, 'newest')
  await go('.recent-arrange')
  await go(filters)
  await until(async () => (await visibleRows()).split('|').length === 4, '取消最近对话筛选')
  await scroll()
  await test(
    'chat03',
    async () =>
      (await value(main, tool)) === 'codex' &&
      (await value(main, period)) === 'week' &&
      (await visibleRows()) === '迁移预演',
    '最近记录同时选中 Codex 和近 7 天，排除了其他工具及 15 天前的 Codex 记录。',
  )
  await go(filters)
  await scroll()
  await test(
    'chat04',
    '.recent-row[data-mm-label="终端测试结果"]',
    '刷新本机记录后，模拟来源收到强制刷新请求，列表新增「终端测试结果」。未扫描真实终端。',
  )
  await scroll()
  await test(
    'chat05',
    async () =>
      (await see('.recent-reader[aria-label="迁移预演"] .recent-readonly')) &&
      (await see('.recent-reader [data-transcript-item-id="dryrun"]')) &&
      (await dom(() => document.querySelector('.recent-reader').innerText.includes('缺少测试配置'))),
    '打开「迁移预演」后，只读阅读器显示模拟 Codex 记录及其中的报错原文。',
  )
}
