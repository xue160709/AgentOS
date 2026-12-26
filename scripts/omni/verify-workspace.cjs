const assert = require('node:assert/strict')

// Non-broker fixture. Cross-check the main process projection against the actual
// sidebar, transcript and composer. A successful voice receipt alone is insufficient.
exports.verify = async ctx => {
  const { main, js, click, count, value, until, capture, getWorkspace, getRefreshCount, chat, check } = ctx
  const input = 'textarea.chat-input'
  const card = '[data-home-card-slug="weekly"]'
  const dialog = '.project-home-modal--task[role=dialog][aria-modal=true]'
  const project = id => '.app-project-row[data-project-id="' + id + '"] .app-project-select'
  const thread = id => '.app-thread-row[data-mm-group-id="agentos.thread.' + id + '"]'
  const visible = selector => js(main, `(() => {
    const node = document.querySelector(${JSON.stringify(selector)})
    const box = node?.getBoundingClientRect()
    return !!box?.width && !!box.height && box.bottom > 0 && box.top < innerHeight &&
      box.right > 0 && box.left < innerWidth && !node.closest('[hidden],[inert],[aria-hidden=true]') &&
      getComputedStyle(node).visibility === 'visible' && Number(getComputedStyle(node).opacity) > 0
  })()`)
  const text = selector => js(main, 'document.querySelector(' + JSON.stringify(selector) + ')?.innerText?.trim()')
  const activeThread = async id => getWorkspace().activeThreadId === id &&
    await visible(thread(id) + '.is-active .app-thread-select[aria-current=page]') && await visible(input)
  const home = async id => getWorkspace().activeProjectId === id && !getWorkspace().activeThreadId &&
    await visible(project(id) + '[aria-current=true]') && await visible('#panel-home') && await visible(card)
  const pins = collection => getWorkspace()[collection].filter(row => row.pinnedAt).map(row => row.id)
  const changed = (activationCount, assertion) => {
    assert.equal(activationCount, 1, assertion)
    return { activationCount, assertion }
  }
  const submitted = chat.length
  await until(() => activeThread('thread-a'), 'initial 日报 conversation')
  assert.equal(await text(thread('thread-a') + ' .app-thread-title'), '日报')
  assert.equal(await count(main, '[data-transcript-item-id="thread-news-message"]'), 0)
  await check('help.thread.switch', '打开早会对话', async () => {
    const bubble = '[data-transcript-item-id="thread-news-message"] .chat-message__bubble'
    await until(async () => await activeThread('thread-news') && await visible(bubble), '早会 sidebar and transcript')
    assert.equal(await text(bubble), '早会')
    assert.equal(await count(main, '[data-transcript-item-id="thread-a-message"]'), 0)
    return changed(await count(main, bubble), '从日报切到早会，工作区选中早会，正文只显示一条早会消息')
  })

  assert.deepEqual(pins('threads'), [])
  assert.equal(await text('.app-thread-row .app-thread-title'), '早会')
  await check('help.thread.pin', '置顶日报对话', async () => {
    await until(async () => pins('threads').includes('thread-a') &&
      await visible(thread('thread-a') + '.is-pinned .app-thread-title'), '日报 pinned')
    assert.deepEqual(pins('threads'), ['thread-a'])
    assert.equal(await count(main, thread('thread-a') + ' .app-thread-pin[aria-pressed=true]'), 1)
    assert.equal(await text('.app-thread-row .app-thread-title'), '日报')
    assert.ok(await activeThread('thread-news'))
    return changed(pins('threads').length, '仅日报置顶并升到首行，早会仍为当前对话')
  })

  const initial = new Set(getWorkspace().threads.map(item => item.id))
  await check('help.thread.new', '新建对话', async () => {
    await until(async () => {
      const id = getWorkspace().activeThreadId
      return id && !initial.has(id) && await activeThread(id)
    }, 'new conversation selected')
    const { threads, activeThreadId } = getWorkspace()
    const added = threads.filter(item => !initial.has(item.id))
    assert.equal(threads.length, initial.size + 1)
    assert.deepEqual(added.map(item => [item.id, item.projectId]), [[activeThreadId, 'p1']])
    assert.equal(await text(thread(activeThreadId) + ' .app-thread-title'), '新对话')
    assert.equal(await count(main, '.chat-message--user'), 0)
    assert.equal(await value(main, input), '')
    return changed(added.length, '项目甲仅新增一条新对话，工作区和侧栏选中同一条空对话')
  })

  const newId = getWorkspace().activeThreadId
  const payload = '草稿 A/B  C++，打开设置？'
  await check('help.composer.setText', '输入「' + payload + '」', async () => {
    await until(async () => await value(main, input) === payload, 'literal composer draft')
    assert.ok(await activeThread(newId))
    assert.equal(chat.length, submitted)
    assert.equal(await count(main, '.chat-message--user'), 0)
    const matches = await js(main, `[...document.querySelectorAll('textarea.chat-input')].filter(el =>
      el.value === ${JSON.stringify(payload)} && el.getClientRects().length).length`)
    return changed(matches, '当前空输入框填入原文，双空格、标点和引号内命令均保留，未提交聊天')
  })

  assert.deepEqual(pins('projects'), [])
  assert.equal(await text('.app-project-row .app-project-name'), '项目甲')
  await check('help.project.pin', '置顶「项目乙」项目', async () => {
    await until(async () => pins('projects').includes('p2') &&
      await visible('.app-project-group.is-pinned ' + project('p2')), '项目乙 pinned')
    assert.deepEqual(pins('projects'), ['p2'])
    assert.equal(await text('.app-project-row .app-project-name'), '项目乙')
    assert.equal(getWorkspace().activeProjectId, 'p1')
    assert.ok(await activeThread(newId))
    return changed(pins('projects').length, '仅项目乙置顶并移至首行，项目甲和原对话仍选中')
  })
  await capture(main, 'workspace-pins-and-draft')

  await click(main, project('p2'))
  await until(() => home('p2'), '项目乙 home loaded before switching')
  await check('help.project.switch', '切换到「项目甲」项目', async () => {
    await until(() => home('p1'), '项目甲 home loaded')
    assert.equal(await text(project('p1') + ' .app-project-name'), '项目甲')
    assert.equal(await count(main, project('p2') + '[aria-current=true]'), 0)
    assert.equal(await count(main, '.app-thread-select[aria-current=page]'), 0)
    return changed(await count(main, project('p1') + '[aria-current=true]'), '从项目乙切到项目甲，首页卡片就绪，项目甲唯一选中且没有打开的对话')
  })

  // Observe but never answer the real task-card event. A named reload and a
  // full reload use the same plugin loader, but pass different scope arguments.
  const resetEvents = () => js(main, 'window.omniCardEvents.length = 0')
  const events = () => js(main, 'window.omniCardEvents')
  const cardVersion = async n => await visible(card) && (await text(card)).split('\n').includes('项目进度 ' + n)
  // The command window owns OS focus. Check the main document's actual active
  // element without bringing the main window forward just to match CSS :focus.
  const cardActive = () => js(main, 'document.activeElement === document.querySelector(' + JSON.stringify(card) + ')')
  async function settleCard() {
    // Opening the card scrolls smoothly. Recording during this motion must
    // invalidate the utterance, so wait for the visible target to stabilize.
    let previous, since
    await until(async () => {
      const bounds = await js(main, `(() => {
        const rect = document.querySelector(${JSON.stringify(card)})?.getBoundingClientRect()
        return rect && rect.bottom > 0 && rect.top < innerHeight ? JSON.stringify(rect) : null
      })()`)
      if (!bounds || bounds !== previous) {
        previous = bounds
        since = Date.now()
        return false
      }
      return Date.now() - since >= 350
    }, 'stable visible progress card')
  }
  await until(() => cardVersion(getRefreshCount()), 'initial visible plugin revision')
  await js(main, `window.omniCardEvents = []
    window.omniObserveCard = ({detail}) => window.omniCardEvents.push([detail.projectId, detail.action, detail.slug ?? null])
    window.addEventListener('project-home:voice-card', window.omniObserveCard)`)
  try {
    assert.equal(await cardActive(), false)
    await check('help.task-card.open', '打开进度卡片', async () => {
      await until(async () => await cardActive() && await visible(card), 'focused weekly progress card')
      const observed = await events()
      assert.deepEqual(observed, [['p1', 'open', 'weekly']])
      return changed(observed.length, '项目甲仅收到一次进度卡定位请求，实际焦点落在进度卡')
    })
    for (const [id, phrase, slug] of [
      ['help.task-card.refresh', '刷新进度卡片', 'weekly'],
      ['help.task-card.refreshAll', '刷新全部任务卡', null],
    ]) {
      await settleCard()
      await resetEvents()
      const previous = getRefreshCount()
      assert.ok(await cardVersion(previous))
      await check(id, phrase, async () => {
        await until(() => cardVersion(previous + 1), 'refreshed progress content for ' + id)
        assert.deepEqual(await events(), [['p1', 'refresh', slug]])
        assert.ok(await home('p1'))
        return changed(getRefreshCount() - previous, (slug ? '按进度卡标识' : '按全项目范围') +
          '刷新一次，卡片可见版本从 ' + previous + ' 更新为 ' + (previous + 1))
      })
    }
    await capture(main, 'workspace-card-reloaded')
    await resetEvents()
    assert.equal(await count(main, dialog), 0)
    const previous = getRefreshCount()
    await check('help.task-card.create', '新建任务卡', async () => {
      const title = dialog + ' .project-home-task-form input[maxlength="64"]'
      await until(() => visible(title), 'empty new task-card form')
      assert.equal(await text(dialog + ' h2'), '任务卡片')
      assert.equal(await value(main, title), '')
      assert.ok(await visible(dialog + ' .agent-card-primary-button:disabled'))
      assert.equal(getRefreshCount(), previous)
      assert.equal(chat.length, submitted)
      assert.deepEqual(await events(), [['p1', 'open', null]])
      return changed(await count(main, dialog), '只打开一个新建任务卡对话框，标题为空，确认禁用，未提交聊天或重载')
    })
    await capture(main, 'workspace-card-dialog')
  } finally {
    await js(main, `window.removeEventListener('project-home:voice-card', window.omniObserveCard)
      delete window.omniObserveCard
      delete window.omniCardEvents`)
  }
}
