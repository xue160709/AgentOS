'use strict'

const proposal = '客户代号仅用于项目甲，交付时改用正式名称。'
const topic = '复核周五活动的交付清单'
const xiaoman = { id: 'xiaoman', name: '小满' }
const profiles = [
  { ...xiaoman, role: '资料核对', instructions: '区分原话与推断，注明资料来源。', revision: 1 },
  { id: 'huiwu', name: '会务', role: '活动协调', instructions: '整理活动安排与时间。', revision: 1 },
]

exports.fixture = ({ ipcMain, workspace }) => {
  // Only the discovery fixture's simulated Bot handler. Never accept mutations.
  ipcMain.removeHandler('agentos:bot-profiles')
  ipcMain.handle('agentos:bot-profiles', (_, cmd) => {
    if (cmd.kind === 'list') return { ok: true, value: { profiles } }
    if (cmd.kind !== 'memories' || cmd.id !== xiaoman.id) return { ok: false, message: '仅提供模拟记忆读取' }
    const memories =
      cmd.view === 'paused'
        ? [{ id: 'old', text: '沿用旧目录的项目术语表。', projectId: 'p2', scopeUnavailable: true, updatedAt: 1 }]
        : cmd.view === 'project:p1'
          ? [{ id: 'date', text: '周五交付。', projectId: 'p1', sourceThreadId: 'thread-news', updatedAt: 2 }]
          : []
    return { ok: true, value: { profiles, memories, canAddMemory: true } }
  })
  const daily = workspace.threads.find((t) => t.id === 'thread-a')
  const morning = workspace.threads.find((t) => t.id === 'thread-news')
  daily.bot = { participants: [xiaoman] }
  morning.bot = { participants: [xiaoman] }
  daily.chatState.items.push({
    id: 'review-note',
    type: 'message',
    role: 'assistant',
    bot: xiaoman,
    status: 'done',
    content: '建议记住：' + proposal,
    createdAt: 2,
  })
  const host = morning.chatState.modelPick
  const guest = { ...host, bot: xiaoman }
  const model = { ...host, anthropicModel: 'MiniMax-M3' }
  const round = { round: 'audit-review', host, members: [guest, model] }
  const message = (n, content, group) => ({
    id: 'morning-' + n,
    type: 'message',
    role: n === 1 ? 'user' : 'assistant',
    status: 'done',
    content,
    createdAt: n,
    group: { ...round, through: n - 1, ...group },
  })
  morning.chatState.items = [
    message(1, '交付日已改到周五，请核对。', { kind: 'request' }),
    message(2, '我查到旧版本仍写着周四。', { kind: 'answer', speaker: guest, tokens: 86 }),
    message(3, '新版本的交付日为周五。', { kind: 'answer', speaker: model, tokens: 92 }),
    message(4, '以新版本的周五为准。', { kind: 'summary', speaker: host, outcome: 'done', tokens: 48 }),
  ]
}

exports.run = async ({ setup, test, go, see, dom, main, value, setValue, until, assert }) => {
  const id = (name) => '[data-testid="' + name + '"]'
  const ready = (s) => until(() => see(s), '可见且启用 ' + s, 4000)
  const contains = (s, t) =>
    dom(
      (selector, text) =>
        !!document.querySelector(selector)?.innerText.replace(/\s+/g, '').includes(text.replace(/\s+/g, '')),
      s,
      t,
    )
  const change = async (s, v) => {
    await ready(s)
    await setValue(main, s, v)
    await until(async () => (await value(main, s)) === v, '控件选值 ' + v, 2500)
  }

  await go(id('bot-manage'))
  await ready(id('bot-entry') + '[data-bot-id=xiaoman][aria-current=true]')
  await test(
    'team02',
    async () =>
      (await see(id('bot-name'))) &&
      (await contains('.bot-details h2', '复制为新 Bot')) &&
      (await value(main, id('bot-name'))) === '' &&
      (await value(main, id('bot-role'))) === profiles[0].role &&
      (await value(main, id('bot-instructions'))) === profiles[0].instructions,
    '复制表单打开，姓名留空，职责和工作说明沿用小满，未添加 Bot。',
  )
  await go(id('bot-cancel'))
  await go(id('bot-entry') + '[data-bot-id=huiwu]')
  await setup(
    'team03',
    async () =>
      (await see('dialog.bot-confirm[open] ' + id('bot-keep'))) &&
      (await contains('#bot-confirm-message', '会务')) &&
      (await contains('#bot-confirm-message', '历史聊天和记忆将保留')),
    id('bot-archive'),
  )
  await go(id('bot-keep'))
  await go(id('bot-close'))

  await go(id('bot-expand-xiaoman'))
  await test(
    'team04',
    async () =>
      (await see(id('bot-open-related-thread-news'))) &&
      (await see(id('bot-open-related-thread-a'))) &&
      (await contains(id('bot-open-related-thread-news'), '早会')) &&
      (await contains(id('bot-open-related-thread-a'), '日报')),
    '小满参与的项目对话展开，列表有早会和日报。',
  )
  await go(id('bot-expand-xiaoman'))

  const remember = '.bot-proposal' + id('bot-remember-review-note')
  await ready(remember)
  await setup(
    'team07',
    async () =>
      (await see(id('bot-memory-text'))) &&
      (await value(main, id('bot-memory-text'))) === proposal &&
      (await value(main, id('bot-memory-scope'))) === 'p1' &&
      (await contains(id('bot-memory-source'), '日报')),
    remember,
  )
  await go(id('bot-cancel'))
  await go(id('bot-close'))

  await go(id('bot-create-group'))
  await go(id('bot-group-member-xiaoman'))
  await go(id('bot-group-member-huiwu'))
  await change(id('bot-group-text'), topic)
  await go(id('bot-group-cancel'))
  const resume = id('bot-create-group') + '[data-mm-label="继续群聊草稿"]'
  await ready(resume)
  await test(
    'team09',
    async () =>
      (await see(id('bot-group-text'))) &&
      (await value(main, id('bot-group-text'))) === topic &&
      (await value(main, id('bot-group-project'))) === 'p1' &&
      (await see(id('bot-group-member-xiaoman') + '[aria-pressed=true]')) &&
      (await see(id('bot-group-member-huiwu') + '[aria-pressed=true]')),
    '恢复暂存的群聊，原议题、项目甲和两名已选成员均保留，未发起讨论。',
  )
  await go(id('bot-group-cancel'))

  await go(id('bot-memory-xiaoman'))
  const filter = id('bot-memory-filter')
  const source = id('bot-memory-source') + '[title="早会"]'
  await ready(source)
  await setup(
    'team05',
    async () =>
      (await value(main, filter)) === 'paused' &&
      (await see(id('bot-memory-paused'))) &&
      (await contains(id('bot-memory-row'), '沿用旧目录的项目术语表。')),
    () => change(filter, 'paused'),
  )
  await change(filter, 'project:p1')
  await ready(source)
  const speaker = id('group-speaker') + '[data-bot-id=xiaoman]'
  await setup(
    'team06',
    async () =>
      !(await see('dialog.bot-manager[open]')) &&
      (await see(speaker)) &&
      (await contains('.app-thread-select[aria-current=page] .app-thread-title', '早会')),
    source,
  )
  const info = speaker + ' details.group-info'
  await test(
    'team11',
    async () =>
      (await see(info + '[open]')) &&
      (await contains(info, 'MiniMax-M2')) &&
      (await contains(info, '共享至第 1条')) &&
      (await contains(info, '86 Token')),
    '小满的发言详情展开，显示模型、共享至第 1 条和 86 Token。',
  )
  await go(info + ' summary')
  await go(id('group-manage'))
  await go('.group-advanced > summary')
  const budget = '.group-advanced select[data-mm-label="Token 停止线"]'
  await ready(budget)
  assert.equal(await value(main, budget), '120000')
  await test(
    'team10',
    async () => (await see(budget)) && (await value(main, budget)) === '50000',
    '群聊用量停止线从 120,000 切为 50,000，未发送消息。',
  )
  await go('.group-advanced > summary')
  await test(
    'team12',
    async () =>
      (await see(id('group-branch-title'))) && (await value(main, id('group-branch-title'))) === 'MiniMax-M3 · 早会',
    '受邀模型的子对话表单打开，标题预填 MiniMax-M3 和早会，未创建对话。',
  )
}
