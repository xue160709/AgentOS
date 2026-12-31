'use strict'

const first = '请把三月的售后方案整理成一份日报，退款时限和门店成本分开写。'
const summary = '已确定按自然日计算退款期限。保留门店成本测算，试点范围仍待确认。'
const error =
  '核对退款时限时遇到一条未对齐的旧条款。请检查移动端、桌面端、纸质回单及门店手册是否使用相同的截止日期。\n退款规则.md 第 12 行：预期 7 天，旧稿仍为 5 天。'
const exception = '例外：离线门店的旧回单仍需人工复核。'
const names = ['服务范围.md', '退款规则.md', '门店手册.md', '交接说明.md', '验收清单.md']

exports.fixture = ({ workspace }) => {
  const thread = workspace.threads.find((t) => t.id === 'thread-a')
  const msg = (role, id, content) => ({ type: 'message', role, id, content, status: 'done' })
  const widget = [
    { type: 'title', text: '门店成本测算' },
    { type: 'number', id: 'stores', label: '门店数', min: 1, max: 50, value: 3 },
    { type: 'number', id: 'price', label: '单店成本', min: 1, max: 100, value: 20 },
    { type: 'metric', label: '合计', value: ['*', 'stores', 'price'], unit: '元' },
  ]
  const files = names.map((name, i) => ({
    path: '/fixture/' + name,
    relativePath: name,
    status: 'modified',
    additions: 1,
    deletions: 1,
    hunks: [
      {
        oldStart: 12,
        oldLines: 1,
        newStart: 12,
        newLines: 1,
        lines: [
          { kind: 'delete', oldLineNumber: 12, content: i === 1 ? '退款期限为 5 天。' : '试点范围待定。' },
          { kind: 'add', newLineNumber: 12, content: i === 1 ? '退款期限为 7 天。' : '试点范围为三家门店。' },
        ],
      },
    ],
  }))
  const steps = ['read', 'grep', 'read', 'glob', 'grep', 'read', 'grep', 'bash'].map((name, i) => ({
    type: 'tool',
    name,
    id: 'tool:review:' + i,
    requestId: 'review',
    toolUseId: 'call-' + i,
    inputPreview: i === 7 ? '核对退款条款' : names[i % names.length],
    status: i === 7 ? 'error' : 'done',
    output: i === 7 ? error : '已核对试点约定。',
  }))
  const agent = (key, title, result) => ({
    type: 'subagent',
    requestId: 'review',
    id: 'agent:review:' + key,
    agentKey: key,
    title,
    task: '比对手机、桌面和门店回单上的退款时限。',
    status: 'done',
    result,
    steps: [],
  })
  const revisions = [
    ['先写一版给店长。', '试点期间由店长汇总退款申请。每天下班前登记申请时间、处理人和预计完成日期。'],
    ['改成自然日，不要用工作日。', '新稿已按自然日说明截止时间，节假日也计入。跨月的申请按实际日期顺延。'],
    ['列一下需要复核的渠道。', '需要核对手机端、桌面端、门店手册和打印回单。离线回单单独记录，避免遗漏。'],
    ['单独列出试点门店。', '首轮先选三家门店，按门店逐日记录退款件数，区分线上与到店申请。'],
    ['补上每天的交接方式。', '晚班交给早班时，请标明未完成原因和下一步联系人。已完成的事项仅保留核对记录。'],
  ]
  thread.chatState.items = [
    msg('user', 'user-first', first),
    msg('assistant', 'assistant-first', '初稿分两部分。先列退款时限，再按门店数量和单店成本做预算。'),
    ...revisions.flatMap(([question, answer], i) => [
      msg('user', 'user-rev-' + i, question),
      msg('assistant', 'assistant-rev-' + i, answer),
    ]),
    {
      type: 'context_compaction',
      id: 'compact-review',
      status: 'done',
      trigger: 'auto',
      summary,
      preTokens: 18000,
      postTokens: 3200,
      preservedMessageCount: 4,
    },
    msg('user', 'user-review', '查一下各渠道有没有遗漏旧条款，给我看更改和成本测算。'),
    ...steps,
    agent('format', '文案检查', '各门店名称一致。'),
    agent(
      'compat',
      '兼容性检查',
      [
        '移动端与桌面端使用相同的日历规则。移动端在订单详情中显示最后申请日期，桌面端在售后记录中保留实际提交时间。',
        '纸质回单需要单独检查。联网门店可以在交班前下载新版回单模板，离线门店要在网络恢复后核对模板版本，不能按上次缓存时间判断。',
        '核对时先确认订单提交时间，再核实退款截止日期。如果门店曾在离线状态打印回单，请将回单日期与订单详情逐一比对，并在交接记录中写明差异。',
        exception,
      ].join('\n\n'),
    ),
    msg('assistant', 'assistant-review', '五份材料已更新，旧回单还需复核。下面是试点预算。'),
    {
      type: 'file_diff',
      id: 'diff-reviewed',
      requestId: 'review',
      threadId: thread.id,
      changeSetId: 'changes-reviewed',
      status: 'reviewed',
      rewindable: false,
      files,
    },
    msg('assistant', 'assistant-cost', ['~~~agent-ui', ...widget.map((x) => JSON.stringify(x)), '~~~'].join('\n')),
  ]
}

exports.run = async ({ test, go, see, dom, wait, until, main, value, setValue }) => {
  const center = async (selector) => {
    await until(() => see(selector), '出现 ' + selector)
    await dom((s) => document.querySelector(s).scrollIntoView({ block: 'center', behavior: 'instant' }), selector)
    await wait(200)
  }
  const textIs = async (selector, text) =>
    (await see(selector)) &&
    (await dom((s, expected) => document.querySelector(s).textContent.includes(expected), selector, text))
  const user = '[data-transcript-item-id="user-first"]'
  const editor = user + ' .chat-message-edit textarea'
  await center(user)
  await test(
    'chat11',
    async () => (await see(editor)) && (await value(main, editor)) === first,
    '第一条用户消息出现行内编辑框，框内文字与原消息一致，未提交。',
  )
  await go(user + ' .chat-message-edit__btn--cancel')

  await center(user)
  const bottom = '#btn-scroll-bottom[data-visible]'
  await until(() => see(bottom), '出现返回底部按钮')
  await test(
    'chat12',
    () =>
      dom(() => {
        const el = document.querySelector('#chat-scroll-region')
        return !!el && el.scrollHeight > el.clientHeight && el.scrollHeight - el.clientHeight - el.scrollTop <= 2
      }),
    '聊天滚动区域从第一条消息回到最底部，剩余滚动距离不超过两像素。',
  )

  const compact = '[data-transcript-item-id="compact-review"]'
  await center(compact)
  await test(
    'chat16',
    () => textIs(compact + '[open] pre', summary),
    '展开已有的上下文压缩记录，显示这次压缩保存的摘要原文。',
  )

  const trace = '.chat-process-group__summary'
  await center(trace)
  await test(
    'chat13',
    async () =>
      (await see(trace + '[aria-expanded=true]')) &&
      (await see('[data-transcript-item-id="tool:review:0"]')) &&
      (await dom(() => document.querySelectorAll('#chat-transcript [data-testid=transcript-tool-call]').length === 8)),
    '本轮过程栏展开，原先省略的首步出现，共有八条工具记录。',
  )

  const failed = '[data-transcript-item-id="tool:review:7"]'
  await center(failed)
  await test(
    'chat14',
    () => textIs(failed + '[open] [data-testid=tool-output]', error),
    '展开失败的命令，输出区显示合成错误记录全文，含原稿第 12 行的时限差异。',
  )

  const compat = '[data-transcript-item-id="agent:review:compat"]'
  await center(compat)
  await test(
    'chat15',
    () => textIs('[data-testid=transcript-agent-panel][aria-label="兼容性检查"] .agent-pane__reply', exception),
    '打开「兼容性检查」详情面板，完整结果包含列表摘要之外的例外说明。',
  )
  await go('.agent-pane__close')

  const diff = '[data-transcript-item-id="diff-reviewed"]'
  const keep = '明天继续讨论，保留此草稿。'
  await setValue(main, 'textarea.chat-input', keep)
  await center(user)
  await test(
    'files13',
    async () =>
      (await dom((s) => {
        const rect = document.querySelector(s).getBoundingClientRect()
        const pane = document.querySelector('#chat-scroll-region').getBoundingClientRect()
        return rect.top >= pane.top && rect.bottom <= pane.bottom
      }, diff)) && (await value(main, 'textarea.chat-input')) === keep,
    '从首条消息滚动到最近一次文件改动的卡片，保留输入框中的已有草稿。',
  )
  await center(diff)
  await test(
    'files14',
    async () =>
      (await see(diff + ' .file-diff-row__body')) &&
      (await dom(
        (s, expected) => {
          const rows = [...document.querySelectorAll(s + ' .file-diff-file__summary')]
          return rows.length === expected.length && rows.every((e, i) => e.textContent.includes(expected[i]))
        },
        diff,
        names,
      )),
    '已审核的变更卡展开，列出五个文件名。',
  )

  const refund = diff + ' details.file-diff-file:nth-of-type(2)'
  await center(refund)
  await test(
    'files15',
    async () =>
      (await textIs(refund + '[open] summary', '退款规则.md')) &&
      (await textIs(refund + ' .file-diff-line--delete code', '退款期限为 5 天。')) &&
      (await textIs(refund + ' .file-diff-line--add code', '退款期限为 7 天。')),
    '展开退款规则.md，出现原条款和新条款两行差异，期限从 5 天变成 7 天。',
  )

  const card = '[data-transcript-item-id="assistant-cost"] .generative-widget'
  const stores = card + ' input[aria-label="门店数"]'
  const price = card + ' input[aria-label="单店成本"]'
  const costs = async (n, p) =>
    (await value(main, stores)) === String(n) &&
    (await value(main, price)) === String(p) &&
    (await textIs(card + ' output', String(n * p) + '元'))
  await center(stores)
  await setValue(main, stores, '6')
  await setValue(main, price, '40')
  await until(() => costs(6, 40), '合成测算卡显示 240 元')
  await test('chat20', () => costs(3, 20), '测算卡恢复原有的 3 家门店和 20 元单店成本，合计从 240 元回到 60 元。')
}
