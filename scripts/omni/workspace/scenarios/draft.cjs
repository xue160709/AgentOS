'use strict'

const restored = '请按昨晚确认的范围整理访谈报告，保留每个受访者的原话。'
const filename = '访谈提纲.md'
const relativePath = '研究/' + filename
const fileBody = '访谈提纲：先询问上一次使用时遇到的具体问题。'
const claude = { providerId: '@claude-code', anthropicModel: 'sonnet' }
const ok = (value) => ({ ok: true, value })
const unavailable = { ok: false, error: { code: 'unavailable', message: 'Synthetic draft unavailable.' } }
let readable = false
let savedThreadDraft

exports.fixture = ({ workspace, ipcMain, load }) => {
  const { PROJECT_CHAT_INVOKE_CHANNELS: ch } = load('src/project-chat-ipc-seam.ts')
  const thread = workspace.threads.find((t) => t.id === 'thread-a')
  thread.chatState.model = claude.anthropicModel
  thread.chatState.modelPick = { ...claude }
  // The existing discovery fixture returns no library matches. Only the
  // accompanying project file is readable, and it exists solely in memory.
  ipcMain.handle(ch.readProjectAttachments, (_, input) => {
    if (input?.projectId !== 'p1' || input.relativePaths?.length !== 1 || input.relativePaths[0] !== relativePath)
      return unavailable
    return ok({
      attachments: [
        {
          id: 'outline',
          kind: 'text',
          name: filename,
          mimeType: 'text/plain',
          size: Buffer.byteLength(fileBody),
          text: fileBody,
        },
      ],
      skipped: [],
    })
  })
}

exports.afterFixture = ({ ipcMain, load }) => {
  const { PROJECT_CHAT_INVOKE_CHANNELS: ch } = load('src/project-chat-ipc-seam.ts')
  const { parseDraftRequest } = load('src/composer-draft.ts')
  const drafts = new Map([
    [
      'thread-a',
      {
        version: 'last-evening',
        text: restored,
        references: [
          { kind: 'file', relativePath },
          { kind: 'library', ref: { kind: 'group', id: 'retired-group' } },
        ],
      },
    ],
  ])
  ipcMain.removeHandler(ch.composerDraft)
  ipcMain.handle(ch.composerDraft, (_, input) => {
    const request = parseDraftRequest(input?.request)
    if (input?.projectId !== 'p1' || !request) return unavailable
    const id = request.threadId ?? 'home'
    if (request.op === 'read') return id === 'thread-a' && !readable ? unavailable : ok(drafts.get(id) ?? null)
    if (request.op !== 'save') return unavailable
    drafts.set(id, request.draft)
    if (id === 'thread-a') savedThreadDraft = request.draft
    return ok(request.draft)
  })
  const cliBackends = load('electron/agent-backend-settings.ts').createDefaultCliAgentBackendSettings()
  for (const [id, config] of Object.entries(cliBackends.backends)) {
    config.enabled = config.installed = id === 'claude-code' || id === 'codex'
    if (config.installed) config.nativeAccount = 'signedIn'
  }
  ipcMain.removeHandler(ch.getModelCatalog)
  ipcMain.handle(ch.getModelCatalog, () =>
    ok({
      activeProviderId: '@tool-default',
      activeAnthropicModel: '',
      providers: [],
      projectDefaultModelPick: claude,
      cliBackends,
    }),
  )
  ipcMain.removeHandler(ch.getAgentContext)
  ipcMain.handle(ch.getAgentContext, (_, scope) => {
    const inProject = scope === 'p1' || scope?.projectId === 'p1'
    return ok({
      agents: [],
      commands: [],
      skills: inProject
        ? [
            {
              kind: 'skill',
              source: 'agentos',
              scope: 'project',
              native: false,
              name: 'proofread',
              command: 'proofread',
              title: '/proofread',
              description: '校对成稿',
              argumentHint: '',
              relativePath: 'proofread/SKILL.md',
            },
          ]
        : [],
    })
  })
}

exports.run = async ({ test, go, see, home, dom, until, main, setValue, value, assert }) => {
  const input = 'textarea.chat-input'
  const retry = '.composer-notices button[data-mm-label="重试读取"]'
  const missing = '[data-testid=draft-missing-reference]'
  const discard = '.composer-notices button[data-mm-label="移除失效引用"]'
  const outline = '.composer-attachment:has([data-mm-aliases="访谈提纲.md"]) button.composer-attachment__copy'
  const usableDraft = async () =>
    (await see(input + ':not([readonly])')) && (await value(main, input)) === restored && (await see(outline))
  await until(() => see(retry), 'failed draft read')
  assert.equal(await dom((css) => document.querySelector(css).readOnly, input), true)
  // The same recovered fixture is available to both voice and manual retries.
  readable = true
  await test(
    'composer19',
    async () => !(await see(retry)) && (await usableDraft()),
    '在原对话重试读取草稿后，输入框恢复可编辑，能看到合成草稿原文和访谈提纲。',
  )
  await until(async () => (await see(missing)) && (await see(discard)), 'missing library reference')
  await test(
    'composer20',
    async () =>
      !(await see(missing)) &&
      !(await see(discard)) &&
      (await usableDraft()) &&
      savedThreadDraft?.text === restored &&
      savedThreadDraft.references.length === 1 &&
      savedThreadDraft.references[0].kind === 'file' &&
      savedThreadDraft.references[0].relativePath === relativePath,
    '移除失效引用后提示消失，合成草稿的正文与项目文件仍在。模拟保存请求中只剩有效文件引用。',
  )

  const model = '#composer-model-trigger'
  const tool = '.composer-model-popover .composer-backend:not(.composer-effort) select'
  const cancel = '.composer-notices button[data-mm-label="取消改选"]'
  await until(() => see(model + '[data-backend="claude-code"]'), 'original Claude model')
  await test(
    'composer04',
    async () =>
      (await see(model + '[data-backend=codex]')) &&
      (await see(cancel)) &&
      (await value(main, tool)) === 'codex' &&
      (await see('.composer-model-option[data-mm-label="gpt-5.4"][aria-checked=false]')) &&
      !(await see('.composer-model-option[aria-checked=true]')),
    '在模型菜单将 Claude Code 改选为 Codex，看到待选型号及「取消改选」，未选中任何新型号。账号和型号均为模拟数据。',
  )
  await go(cancel)
  await until(() => see(model + '[data-backend="claude-code"]'), 'cancel pending model choice')

  await home()
  await until(() => see(input + ':not([readonly])'), 'editable home draft')
  const article = '请逐段核对所有日期、专名和引文，保留原有分段，不要自行改写采访对象的口语。'
  await setValue(main, input, article)
  await until(async () => (await value(main, input)) === article, 'original review instructions')
  await test(
    'composer16',
    async () => {
      const text = await value(main, input)
      return (
        /^\/proofread\s+/.test(text) &&
        text.replace(/^\/proofread\s+/, '') === article &&
        (await see(input + ':not([readonly])'))
      )
    },
    '从「我的技能」选择模拟项目技能 /proofread，命令插到草稿开头，原审稿要求完整保留，仍可编辑。未运行技能。',
  )
}
