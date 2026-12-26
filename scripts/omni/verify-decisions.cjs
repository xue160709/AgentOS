const assert = require('node:assert/strict')

// The legacy renderer saves the entire workspace, often coalescing multiple
// renders. Count distinct persisted target changes, not autosave notifications.
exports.verify = async function verify(ctx) {
  const {
    main, voice, js, click, count, value, setValue, until, capture, getWorkspace,
    chat, operations, agentSettings, urls, applications, prompts, replies, skills,
    check, confirm, cancel, respond,
  } = ctx
  const project = getWorkspace().projects.find(item => item.id === 'p1')
  const daily = skills.find(skill => skill.title === '日报')
  assert.equal(project?.name, '项目甲')
  assert.ok(project.path && daily?.path && daily.command)
  assert.equal(getWorkspace().activeProjectId, project.id)
  assert.equal(getWorkspace().activeThreadId, 'thread-a')
  const threads = () => getWorkspace().threads
  const thread = id => threads().find(item => item.id === id)
  const archived = () => threads().filter(item => item.archivedAt).map(item => item.id)
  const models = () => Object.fromEntries(threads().map(item => [
    item.id, [item.chatState.modelPick?.providerId, item.chatState.modelPick?.anthropicModel],
  ]))
  const snapshot = () => ({
    project: getWorkspace().activeProjectId, active: getWorkspace().activeThreadId,
    archived: archived(), models: models(), chats: chat.length, saves: operations.length,
    servers: structuredClone(agentSettings.mcpServerOverrides),
  })
  const visible = (win, selector) => js(win,
    'Array.from(document.querySelectorAll(' + JSON.stringify(selector) + '))' +
    '.filter(e => e.getClientRects().length && e.checkVisibility({visibilityProperty:true, opacityProperty:true}))' +
    '.map(e => e.textContent.trim())')
  const titles = () => visible(main, '.app-thread-select .app-thread-title')
  const active = () => visible(main, '.app-thread-select[aria-current=page] .app-thread-title')
  const noOtherActions = () => {
    assert.equal(urls.length + applications.length + prompts.length, 0, 'local action only')
    assert.equal(getWorkspace().activeProjectId, project.id)
  }
  const review = '[data-testid="voice-window-confirm-card"][role="dialog"]'
  const receiptText = '[data-testid="voice-window-result"]'
  const assertReceipt = async (result, message) => {
    assert.equal(result.status, 'success', result.message)
    assert.equal(result.message, message)
    assert.equal(await count(voice, review), 0)
    assert.ok((await visible(voice, receiptText)).some(text => text.includes(message)), message)
  }
  const approve = async (receipt, before, preview, message, file) => {
    assert.equal(receipt.status, 'needs_confirmation')
    assert.match(receipt.message, preview)
    assert.doesNotMatch(receipt.message, /provider-a|fixture-secret|\/fixture\/|test\.invalid|thread-/)
    assert.deepEqual(await visible(voice, review + ' #voice-review'), [receipt.message])
    for (const button of [confirm, cancel]) assert.equal((await visible(voice, button + ':enabled')).length, 1)
    await capture(voice, file + '-review')
    assert.deepEqual(snapshot(), before, 'preview cannot change the workspace, submit a run or write settings')
    noOtherActions()
    const result = await respond(confirm)
    assert.equal(result.id, receipt.id)
    assert.equal(result.step, (receipt.step ?? 0) + 1)
    await assertReceipt(result, message)
    const response = replies.at(-1)
    assert.equal(response.id, receipt.id)
    assert.equal(response.action, 'confirm')
    assert.equal(response.step, receipt.step ?? 0)
    const replay = await js(voice, 'window.desktop.respondVoiceCommand(' + JSON.stringify(response) + ')')
    assert.equal(replay.ok, false, 'the accepted approval must not be usable twice')
    noOtherActions()
  }

  assert.equal(thread('thread-news')?.title, '早会')
  assert.equal(thread('thread-news').projectId, project.id)
  assert.deepEqual(archived(), [])
  assert.deepEqual(await active(), ['日报'])
  const initialTitles = await titles()
  assert.deepEqual([...initialTitles].sort(), ['早会', '日报', '周报', '周报'].sort())
  const beforeArchive = snapshot()
  await check('help.thread.archive', '归档早会对话', async receipt => {
    assert.deepEqual(await titles(), initialTitles)
    await approve(receipt, beforeArchive, /归档「项目甲」中的对话「早会」/, '已归档对话。', 'archive')
    await until(async () => archived().length && !(await titles()).includes('早会'), 'archive committed and removed from sidebar')
    assert.deepEqual(snapshot(), { ...beforeArchive, archived: ['thread-news'] })
    assert.deepEqual(await titles(), initialTitles.filter(title => title !== '早会'))
    assert.deepEqual(await active(), ['日报'])
    await capture(main, 'archive-sidebar')
    return { activationCount: archived().length - beforeArchive.archived.length, confirmationVerified: true,
      assertion: '确认前未归档，批准后仅项目甲的早会从侧栏移除，仍在日报，重复确认被拒绝。' }
  })

  const beforeMcp = snapshot()
  const readMcp = () => js(main, 'window.desktop.getAgentModeSettings(' + JSON.stringify(project.path) +
    ').then(r => ({enabled: r.settings.mcpServerOverrides.repo.enabled, version: r.mcpServerVersions?.repo}))')
  const binding = await readMcp()
  assert.ok(binding.enabled === true && binding.version)
  const servers = structuredClone(agentSettings.mcpServers)
  assert.ok(servers.some(item => item.name === 'repo-pro' && item.enabled))
  await check('help.mcp.toggle', '关闭这个项目的repo', async receipt => {
    assert.deepEqual(await readMcp(), binding)
    await approve(receipt, beforeMcp, /项目「项目甲」停用 MCP 服务「repo」/, '已关闭 repo。', 'mcp')
    const overrides = { repo: { enabled: false } }
    assert.deepEqual(operations.slice(beforeMcp.saves), [{
      dir: project.path, patch: { mcpServerOverrides: overrides, expectedMcpVersion: binding.version },
    }])
    assert.deepEqual(snapshot(), { ...beforeMcp, saves: beforeMcp.saves + 1, servers: overrides })
    assert.deepEqual(agentSettings.mcpServers, servers)
    assert.equal((await readMcp()).enabled, false)
    await capture(voice, 'mcp-disabled')
    return { activationCount: operations.length - beforeMcp.saves, confirmationVerified: true,
      assertion: '批准前保持启用，批准后仅向项目甲写入一次 repo 停用配置，读回为关闭，repo-pro 未变，重复确认被拒绝。' }
  })

  const beforeModel = snapshot()
  const displayModel = () => visible(main, '#composer-model-trigger #composer-model')
  assert.deepEqual(beforeModel.models['thread-a'], ['provider-a', 'MiniMax-M2'])
  assert.deepEqual(await displayModel(), ['MiniMax-M2 · MiniMax'])
  await check('help.model.switch', '切换到 MiniMax-M3', async receipt => {
    assert.deepEqual(await displayModel(), ['MiniMax-M2 · MiniMax'])
    await approve(receipt, beforeModel, /「项目甲」.*切换为「MiniMax \/ MiniMax-M3」/, '已切换到 MiniMax-M3。', 'model')
    await until(async () => models()['thread-a'][1] === 'MiniMax-M3' &&
      (await displayModel()).includes('MiniMax-M3 · MiniMax'), 'persisted and visible thread model')
    const expected = { ...beforeModel.models, 'thread-a': ['provider-a', 'MiniMax-M3'] }
    assert.deepEqual(snapshot(), { ...beforeModel, models: expected })
    assert.deepEqual(await active(), ['日报'])
    await capture(main, 'model-selected')
    return { activationCount: Object.keys(expected).filter(id => models()[id][1] !== beforeModel.models[id][1]).length,
      confirmationVerified: true, assertion: '批准前保持 M2，批准后仅日报的保存状态和模型按钮变为 MiniMax-M3，重复确认被拒绝。' }
  })

  const input = 'textarea.chat-input'
  const draft = '留在输入框的草稿'
  await setValue(main, input, draft)
  await click(main, '.composer-add')
  await click(main, '.composer-add-menu .composer-attach')
  await until(() => count(main, '.composer-attachment'), 'synthetic draft attachment')
  const assertDraft = async () => {
    assert.equal(await value(main, input), draft)
    assert.equal(await count(main, '.composer-attachment'), 1)
  }
  const assertSubmit = async (before, id, text) => {
    assert.equal(chat.length - before.chats, 1)
    assert.equal(operations.length, before.saves)
    const request = chat.at(-1)
    assert.equal(request.threadId, id)
    assert.equal(request.cwd, project.path)
    assert.equal(request.text, text)
    assert.deepEqual(request.attachments, [])
    await until(() => thread(id)?.chatState.items.some(item => item.role === 'user' && item.content === text),
      'submitted message persisted on target thread')
    assert.equal(threads().flatMap(item => item.chatState.items).filter(item => item.role === 'user' && item.content === text).length, 1)
    await until(async () => (await visible(main, '.chat-message--user .chat-message__bubble')).includes(text), 'visible user message')
    await assertDraft()
    noOtherActions()
  }
  await assertDraft()
  const beforeSend = snapshot()
  const text = '正文  A，B!'
  await check('help.composer.send', '发送消息「' + text + '」', async receipt => {
    await assertReceipt(receipt, '已发送。')
    await assertSubmit(beforeSend, 'thread-a', text)
    assert.deepEqual(snapshot(), { ...beforeSend, chats: beforeSend.chats + 1 })
    assert.equal(chat.at(-1).modelPick.providerId, 'provider-a')
    assert.equal(chat.at(-1).modelPick.anthropicModel, 'MiniMax-M3')
    await capture(main, 'composer-sent')
    return { activationCount: chat.length - beforeSend.chats,
      assertion: '日报按新模型仅提交一次指定原文，保留标点和双空格，消息可见，原草稿和附件均未发送。' }
  })

  const beforeSkill = snapshot()
  assert.ok(skills.some(item => item.title === '日报增强' && item.command !== daily.command))
  assert.equal(threads().filter(item => item.purpose === 'skill-run').length, 0)
  await check('help.skill.run', '运行日报技能', async receipt => {
    await approve(receipt, beforeSkill, /「项目甲」.*运行技能「日报」/, '已提交技能「日报」，请在对话中查看进度。', 'skill')
    await until(() => threads().some(item => item.purpose === 'skill-run'), 'new skill thread')
    const created = threads().filter(item => !Object.hasOwn(beforeSkill.models, item.id))
    assert.equal(created.length, 1)
    const [run] = created
    assert.equal(run.purpose, 'skill-run')
    assert.equal(run.projectId, project.id)
    assert.equal(run.skillPath, daily.path)
    assert.equal(run.skillCommand, daily.command)
    assert.equal(run.skillTitle, daily.title)
    assert.equal(getWorkspace().activeThreadId, run.id)
    await assertSubmit(beforeSkill, run.id, '/' + daily.command)
    assert.deepEqual(snapshot(), { ...beforeSkill, active: run.id, chats: beforeSkill.chats + 1,
      models: { ...beforeSkill.models, [run.id]: models()[run.id] } })
    await capture(main, 'skill-submitted')
    return { activationCount: chat.length - beforeSkill.chats, confirmationVerified: true,
      assertion: '批准前未建对话，批准后只新建一条日报技能对话并提交一次对应命令，未运行日报增强，重复确认被拒绝。' }
  })
}
