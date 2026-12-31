'use strict'

const criteria = '断网后重试应保留原表单，重复提交只能生成一条记录。'
const heading = '本周复测摘要'
const conclusion = '两种设备的断网重试均保留了表单。'
const question = '重复提交的两次请求是否都应该计入统计？'
const review = '两位核对人仍有分歧，需补充统计时间窗。'
const excerpt = '第 17 行：请求超时，保留本地副本。'
const sideQuestion = '这次超时会不会让第二次提交重复记账？'
const attempts = []

exports.fixture = ({ adapter, workspace }) => {
  const find = (id) => workspace.threads.find((t) => t.id === id)
  const daily = find('thread-a')
  daily.creationSource = { kind: 'user', parentThreadId: 'thread-news' }
  daily.link = { parentThreadId: 'thread-news' }
  find('thread-b').title = '设备核对'
  find('thread-c').title = '统计核对'
  const host = daily.chatState.modelPick
  const members = ['MiniMax-M3', 'MiniMax-M3-fast'].map((anthropicModel) => ({ ...host, anthropicModel }))
  const line = (n, role, content, group) => ({
    id: 'review-' + n,
    type: 'message',
    content,
    role,
    status: 'done',
    createdAt: n,
    ...(group && { group: { round: 'old-round', host, members, through: n - 1, ...group } }),
  })
  daily.chatState.items = [
    line(1, 'user', '请核对断网重试。', { kind: 'request' }),
    line(2, 'assistant', '检查草稿保留。', { kind: 'answer', speaker: members[0] }),
    line(3, 'assistant', '还要确认重复提交。', { kind: 'answer', speaker: members[1] }),
    line(4, 'assistant', '建议分两项验收。', { kind: 'summary', speaker: host, outcome: 'done', closed: true }),
    line(5, 'user', '把验收条件合成一句话。'),
    line(6, 'assistant', criteria),
  ]
  const peer = (t) => ({
    threadId: t.id,
    projectId: t.projectId,
    project: '项目甲',
    title: t.title,
    pick: t.chatState.modelPick,
  })
  const record = (id, state, goal, result) => ({
    id,
    state,
    mode: 'team',
    owner: peer(daily),
    peers: [peer(find('thread-b')), peer(find('thread-c'))],
    active: [],
    created: state === 'done' ? 8 : 7,
    unread: [],
    revisions: 1,
    budget: 120000,
    calls: 4,
    spent: 428,
    ...(state === 'stopped' && { reason: 'human' }),
    lines: [
      { kind: 'mail', from: daily.id, text: goal, time: 1 },
      { kind: state === 'done' ? 'summary' : 'review', from: daily.id, text: result, time: 2 },
    ],
  })
  const discussions = [
    record('previous', 'stopped', question, review),
    record('completed', 'done', '请检查两种设备重试后能否保留表单。', conclusion),
  ]
  const turns = [{ id: 'dropped', question: sideQuestion, quote: excerpt, pick: host, state: 'failed', reason: 'timeout' }]
  adapter.collaborate = (_, cmd) => {
    if (!['inbox', 'groupStatus', 'get', 'read'].includes(cmd.kind)) {
      attempts.push(cmd.kind)
      return { ok: false, error: 'unavailable' }
    }
    const full = ['get', 'read'].includes(cmd.kind) && cmd.threadId === daily.id
    return {
      ok: true,
      value: { revision: 1, unread: [], discussions: full ? discussions : [], aside: { turns: full ? turns : [] } },
    }
  }
}

exports.run = async ({ test, go, see, dom, until, wait, main, setValue, value, assert }) => {
  const id = (name) => '[data-testid="' + name + '"]'
  const ready = (s) => until(() => see(s), '可见且启用 ' + s, 4200)
  const textHas = (s, t) => dom((s, t) => !!document.querySelector(s)?.innerText.includes(t), s, t)
  const goal = id('discussion-goal')
  const mail = id('mode-mail') + '[aria-pressed=true]'
  const team = id('mode-team') + '[aria-pressed=true]'
  const draft = 'textarea.chat-input'

  await ready(id('group-reinvite'))
  await test(
    'team13',
    async () =>
      (await see(id('group-reinvite-text'))) &&
      (await value(main, id('group-reinvite-text'))) === '' &&
      (await dom(() => {
        const rows = [...document.querySelectorAll('dialog[open] .group-review-member')]
        return (
          rows.length === 2 &&
          rows.every((r) => r.checkVisibility() && r.getClientRects().length) &&
          rows[0].innerText.includes('MiniMax-M3') &&
          rows[1].innerText.includes('MiniMax-M3-fast')
        )
      })),
    '已结束群聊的重新邀请窗口列出两位原成员，待共享议题为空，未启动讨论。',
  )
  await go(id('group-reinvite-cancel'))

  await ready(id('group-message-parent'))
  await test(
    'team15',
    async () =>
      (await see(mail)) &&
      (await see(goal)) &&
      (await value(main, goal)) === '' &&
      (await value(main, id('target-project'))) === 'p1' &&
      (await value(main, id('target-thread'))) === 'thread-news',
    '子对话打开空白传信草稿，目标已选为项目甲的父对话早会，未投递。',
  )
  await go(id('open-team') + '[aria-expanded=true]')

  // Select only the real transcript text. If the voice window loses the
  // selection on focus change, reselect that same passage before clicking.
  const bubble = '[data-transcript-item-id="review-6"] .chat-message__bubble'
  const selectPassage = async () => {
    await ready(bubble)
    await dom((s) => document.querySelector(s).scrollIntoView({ block: 'center', behavior: 'instant' }), bubble)
    await wait(150)
    const selected = await dom((s) => {
      const r = document.createRange()
      r.selectNodeContents(document.querySelector(s))
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(r)
      return selection.toString().trim()
    }, bubble)
    assert.equal(selected, criteria)
    await ready(id('selection-team'))
  }
  await selectPassage()
  await test(
    'team14',
    async () =>
      (await see(team)) &&
      (await see(goal)) &&
      (await value(main, goal)) === criteria &&
      (await dom(() => document.querySelectorAll('[data-testid=target-thread]').length === 2)),
    '选中的验收条件完整进入自主协作目标框，界面显示两个参与线程选择框，未启动。',
  )

  await go('.discussion-switch button')
  const stopped = 'details.discussion-card:first-of-type'
  const completed = 'details.discussion-card:nth-of-type(2)'
  await ready(stopped + '[open] > summary')
  await go(stopped + ' > summary')
  await go(completed + ' > summary')
  const bringBack = completed + '[open] ' + id('discussion-result-draft')
  await ready(bringBack)
  assert(await textHas(completed + ' .discussion-result', conclusion))
  await setValue(main, draft, heading)
  await until(async () => (await value(main, draft)) === heading, '报告开头已写入草稿')
  await test(
    'team16',
    async () => (await see(draft)) && (await value(main, draft)) === heading + '\n' + conclusion,
    '原稿标题保留，结论换行追加到主对话草稿末尾，未发送。',
  )
  await go(completed + ' > summary')
  await go(stopped + ' > summary')
  const revise = stopped + '[open] > button[data-mm-label="补充条件再讨论"]'
  await ready(revise)
  assert(await textHas(stopped, review))
  await test(
    'team17',
    async () =>
      (await see(team)) &&
      (await see(goal)) &&
      (await value(main, goal)) === question + '\n\n' + review + '\n' &&
      (await dom(
        () =>
          [...document.querySelectorAll('[data-testid=target-thread]')].map((s) => s.value).join(',') ===
          'thread-b,thread-c',
      )),
    '已停止的协作重新打开编辑表单，原问题、末条分歧、协作模式和两个原参与线程均已恢复，未再次发起。',
  )

  await go(id('drawer-btw'))
  const retry = '.btw-turn button[data-mm-label="重试"]'
  const quote = id('btw-panel') + ' .discussion-bottom blockquote'
  await ready(retry)
  assert.equal(await value(main, id('btw-input')), '')
  await test(
    'team18',
    async () =>
      (await see(id('btw-input'))) &&
      (await value(main, id('btw-input'))) === sideQuestion &&
      (await see(quote)) &&
      (await textHas(quote, excerpt)),
    '失败旁聊的原问题回到输入框，编辑区恢复原引用，未重新发送。',
  )
  assert.deepEqual(attempts, [])
}
