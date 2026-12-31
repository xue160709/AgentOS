'use strict'

const contractText = '合同摘要（终稿）：验收通过后分两期付款。'
const releaseText = '本次发布增加了离线导出。'
const releasePath = 'docs/发布说明.md'
const finalMessage = '交付日定在周五。'
const tentative = '原计划为周二。'

// These handlers supply only the missing project-chat fixture data. No files,
// native pickers, clipboard, account services or conversation turns are used.
exports.fixture = ({ ipcMain, load, workspace }) => {
  const { PROJECT_CHAT_INVOKE_CHANNELS: ch, PROJECT_CHAT_EVENT_CHANNELS: events } = load('src/project-chat-ipc-seam.ts')
  const active = workspace.threads.find((t) => t.id === 'thread-a')
  active.chatState.modelPick = { ...active.chatState.modelPick, reasoningEffort: 'low' }
  const source = workspace.threads.find((t) => t.id === 'thread-news')
  source.title = '排期评审'
  source.chatState.items = [
    { ...source.chatState.items[0], id: 'proposed', content: tentative },
    { ...source.chatState.items[0], id: 'agreed', role: 'assistant', content: finalMessage, createdAt: 2 },
  ]
  const ok = (value) => ({ ok: true, value })
  const unavailable = { ok: false, error: { code: 'unavailable', message: 'Outside the composer fixture.' } }
  const textFile = (id, name, text) => ({
    id,
    kind: 'text',
    name,
    mimeType: 'text/plain',
    size: Buffer.byteLength(text),
    text,
  })
  const base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const image = (id, name) => ({
    id,
    name,
    kind: 'image',
    mimeType: 'image/png',
    size: Buffer.byteLength(base64, 'base64'),
    base64,
    dataUrl: 'data:image/png;base64,' + base64,
  })
  ipcMain.handle(ch.pickAttachments, (_, options) => {
    const attachments = [textFile('contract', '合同摘要.md', contractText)]
    if (options?.allowImages) attachments.push(image('previous', '旧报价.png'), image('updated', '新报价.png'))
    return ok({ attachments, skipped: [] })
  })
  ipcMain.handle(ch.searchProjectFiles, (_, input) => {
    if (input?.projectId !== 'p1') return unavailable
    return ok(releasePath.includes(input.query) ? [{ label: '发布说明.md', relativePath: releasePath, type: 'file' }] : [])
  })
  ipcMain.handle(ch.readProjectAttachments, (_, input) => {
    if (input?.projectId !== 'p1' || input.relativePaths?.length !== 1 || input.relativePaths[0] !== releasePath)
      return unavailable
    return ok({ attachments: [textFile('release', '发布说明.md', releaseText)], skipped: [] })
  })
  ipcMain.handle(ch.setPermissionMode, (_, mode) => (mode === 'plan' ? ok(mode) : unavailable))
  ipcMain.handle(ch.setThreadModel, (event, input) => {
    const pick = input?.modelPick
    if (
      input?.projectId !== 'p1' ||
      input.threadId !== active.id ||
      pick?.reasoningEffort !== 'high' ||
      pick.providerId !== active.chatState.modelPick.providerId ||
      pick.anthropicModel !== active.chatState.model
    )
      return unavailable
    active.chatState.modelPick = pick
    const revision = { projectId: 'p1', routeGeneration: 17, sequence: 2, workspaceRevision: 2 }
    event.sender.send(events.onEvent, {
      type: 'snapshot',
      ...revision,
      snapshot: {
        ...revision,
        project: { id: 'p1', name: workspace.projects.find((p) => p.id === 'p1').name },
        threads: workspace.threads,
        runs: [],
        pendingPrompts: [],
        permissionMode: 'default',
        unreadExternalTaskCount: 0,
      },
    })
    return { ok: true }
  })
}

exports.run = async ({ setup, test, go, see, home, dom, until, main, setValue, value, assert }) => {
  const input = 'textarea.chat-input'
  const model = '#composer-model-trigger'
  const effort = 'select[data-testid=composer-effort]'
  const mode = '.composer-mode-button'
  const add = '.composer-add'
  const attach = '.composer-add-menu .composer-attach'
  const dialog = 'dialog.composer-reference-dialog[open]'
  const chip = (name) => '.composer-attachment:has([data-mm-aliases="' + name + '"])'
  const names = () =>
    dom(() => Array.from(document.querySelectorAll('.composer-attachment__remove'), (e) => e.dataset.mmAliases).join('|'))
  const wholeSet = '合同摘要.md|旧报价.png|新报价.png'
  const text = () => value(main, input)
  const write = async (s) => {
    await until(() => see(input + ':not([readonly])'), 'editable draft')
    await dom((css) => document.querySelector(css).focus(), input)
    await setValue(main, input, s)
    await until(async () => (await text()) === s, 'draft value')
  }
  const previewIs = (needle, excluded) =>
    dom(
      (css, wanted, unwanted) => {
        const content = document.querySelector(css)?.textContent || ''
        return content.includes(wanted) && (!unwanted || !content.includes(unwanted))
      },
      dialog + ' pre',
      needle,
      excluded || '',
    )

  await write('请核对内部排期，不要发送。')
  await setup('composer02', '[data-testid=chat-test-connection]', model)
  assert.equal(await value(main, effort), 'low')
  const high = await dom((css) => document.querySelector(css + ' option[value=high]').textContent.trim(), effort)
  await go(model)
  await test(
    'composer05',
    async () =>
      dom(
        (css, label) => {
          const title = document.querySelector(css)?.title || ''
          return title.includes('MiniMax-M2') && title.endsWith(' · ' + label)
        },
        model,
        high,
      ),
    '将已有对话的思考强度由低调到高，模型按钮仍显示 MiniMax-M2。使用模拟的模型选择回执。',
  )
  await go(model)
  assert.equal(await value(main, effort), 'high')
  await go(model)

  await go(mode)
  await test(
    'composer07',
    async () =>
      (await see('.composer-mode-option[data-mode=acceptEdits]')) &&
      (await see('.composer-mode-option[data-mode=bypassPermissions]')) &&
      (await see(mode + '[data-permission=default]')),
    '展开两项高级权限，原有「询问」选项保持不变。',
  )
  await go(mode)
  await setup('composer06', mode + '[data-permission=plan]', async () => {
    await go(mode)
    await go('.composer-mode-option[data-mode=plan]')
  })

  const schedule = '请把周三的分享排在下午两点，地点留在北楼三层，嘉宾名单沿用上次版本。'
  await write(schedule)
  await test(
    'composer17',
    async () => (await text()) === schedule.replace('周三', '周四'),
    '将输入框里的「周三」替换为「周四」，逐字核对其余内容保持不变。',
  )

  const handle = '请核对客服账号 @support'
  await write(handle)
  await until(() => see('#composer-options'), 'mention list')
  await test(
    'composer15',
    async () => !(await see('#composer-options')) && (await text()) === handle,
    '收起输入框候选后，草稿完整保留 @support。',
  )

  const draft = '请核对报价和付款条款。'
  await write(draft)
  await go(add)
  await go(attach)
  await until(async () => (await names()) === wholeSet, 'three synthetic attachments')
  await test(
    'composer13',
    async () => (await see(dialog + ' pre')) && (await previewIs(contractText)),
    '打开草稿中合同摘要的预览，核对了合成合同的付款条款。',
  )
  await go(dialog + ' footer .btn-ghost')
  await test(
    'composer14',
    async () => (await text()) === draft && (await names()) === '合同摘要.md|新报价.png',
    '只从未发送的合成草稿中拿掉旧报价，保留合同、新报价和原文。未删除源文件。',
  )

  const handoff = '请按已确定的时间准备交接。'
  await write(handoff)
  await test(
    'composer12',
    async () =>
      (await see(chip('排期评审.txt'))) &&
      (await text().then((s) => s.trim() === handoff)) &&
      (await dom((css) => document.querySelector(css).innerText.includes('单条消息'), chip('排期评审.txt'))),
    '从「排期评审」中只选确定交付日的消息，核对预览不含旧日期，加入草稿后显示「单条消息」。',
  )

  await go(chip('排期评审.txt') + ' button.composer-attachment__copy')
  await until(() => previewIs(finalMessage, tentative), 'only the selected message')
  await go(dialog + ' footer .btn-ghost')
  await home()
  await write('请整理这次访谈的付款意见。')
  await setup('composer08', attach, add)
  await go(attach)
  await until(async () => (await names()) === wholeSet, 'three synthetic home attachments')
  await test(
    'composer18',
    async () => (await text()) === '' && (await names()) === wholeSet,
    '在首页清空草稿文字，核对三份合成附件的名称和顺序均未改变。',
  )

  const question = '请核对版本说明和验收结果。'
  await write(question)
  await test(
    'composer10',
    async () => (await see(chip('发布说明.md'))) && (await text()) === question,
    '从项目文件候选选择 docs/发布说明.md，核对引用预览包含该合成文件的正文，原问题保留。',
  )
  await go(chip('发布说明.md') + ' button.composer-attachment__copy')
  await until(() => previewIs(releaseText), 'actual quoted release text')
  await go(dialog + ' footer .btn-ghost')
}
