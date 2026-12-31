'use strict'

let sourceText
const intro = '先给我一份门店售后流程的初稿。'
const original = '初稿：前台登记申请，店长确认时限，财务在退款后通知申请人。'
const key = 'review-refund-rules'
const row = (id) => '[data-transcript-item-id="' + id + '"]'

exports.fixture = ({ workspace, ipcMain, load }) => {
  const { PROJECT_CHAT_INVOKE_CHANNELS: ch, PROJECT_CHAT_EVENT_CHANNELS: events } = load('src/project-chat-ipc-seam.ts')
  const source = workspace.threads.find((t) => t.id === 'thread-a')
  const msg = (id, role, content) => ({ type: 'message', id, role, content, status: 'done' })
  const turn = (id, question, answer) => [msg('user-' + id, 'user', question), msg('assistant-' + id, 'assistant', answer)]
  const diff = {
    type: 'file_diff',
    id: 'pending-refund',
    requestId: 'rules',
    threadId: source.id,
    changeSetId: key,
    rewindable: false,
    status: 'captured',
    files: [
      {
        path: '/fixture/退款规则.md',
        relativePath: '退款规则.md',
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
              { kind: 'delete', oldLineNumber: 12, content: '退款期限为 5 天。' },
              { kind: 'add', newLineNumber: 12, content: '退款期限为 7 天。' },
            ],
          },
        ],
      },
    ],
  }
  source.chatState.items = [
    ...turn('first', intro, original),
    ...turn('rules', '把退款期限改成七天。', '请核对退款规则第 12 行的新时限。'),
    diff,
    ...turn('owner', '再加上交接人。', '晚班店长登记未结申请，早班店长核对到期时间。'),
    ...turn(
      'query',
      '用两种方式统计申请数量。',
      [
        '汇总数据库里的申请记录：',
        '~~~sql',
        'SELECT COUNT(*) FROM refund_requests;',
        '~~~',
        '处理已经导出的记录：',
        '~~~python',
        'print(len(requests))',
        '~~~',
      ].join('\n'),
    ),
    ...turn(
      'diagram',
      '画成一张流程图。',
      ['~~~mermaid', 'flowchart LR', 'A[登记] --> B[确认] --> C[退款]', '~~~'].join('\n'),
    ),
    ...turn(
      'handoff',
      '最后列一份交接清单。',
      [
        '### 交接清单',
        '- 前台登记',
        '  - 申请编号与联系方式',
        '  - 受理日期与承诺时限',
        '- 店长复核',
        '  - 确认七天期限',
        '  - 留存未结申请的负责人',
        '- 财务确认到账后通知申请人。',
      ].join('\n'),
    ),
  ]

  sourceText = source.chatState.items.at(-1).content
  // Only the missing synthetic broker endpoints. No file operations or native services.
  let sequence = 1
  const unavailable = { ok: false, error: { code: 'invalid-argument', message: '不在本次合成对照范围内。' } }
  const inScope = (input) =>
    input?.projectId === source.projectId && input.threadId === source.id && input.routeGeneration === 17
  const publish = (event) => {
    sequence += 1
    const ids = { projectId: source.projectId, routeGeneration: 17, sequence, workspaceRevision: sequence }
    event.sender.send(events.onEvent, {
      type: 'snapshot',
      ...ids,
      snapshot: {
        ...ids,
        project: { id: source.projectId, name: workspace.projects[0].name },
        threads: workspace.threads,
        runs: [],
        pendingPrompts: [],
        permissionMode: 'default',
        unreadExternalTaskCount: 0,
      },
    })
  }
  ipcMain.handle(ch.markFileDiffReviewed, (event, input) => {
    if (!inScope(input) || input.changeSetId !== key || diff.status !== 'captured') return unavailable
    diff.status = 'reviewed'
    source.updatedAt = 7
    publish(event)
    return { ok: true }
  })
  ipcMain.handle(ch.forkThread, (event, input) => {
    if (!inScope(input) || workspace.threads.some((t) => t.id === 'review-fork')) return unavailable
    const index = source.chatState.items.findIndex(
      (m) => m.type === 'message' && m.role === 'assistant' && m.id === input.messageId,
    )
    if (index < 0) return unavailable
    const link = { parentThreadId: source.id }
    workspace.threads.unshift({
      id: 'review-fork',
      projectId: source.projectId,
      title: source.title,
      createdAt: 8,
      updatedAt: 8,
      creationSource: { kind: 'user', ...link },
      link,
      chatState: {
        model: source.chatState.model,
        modelPick: source.chatState.modelPick,
        items: structuredClone(source.chatState.items.slice(0, index + 1)),
      },
    })
    publish(event)
    return { ok: true, value: { threadId: 'review-fork', workspaceRevision: sequence } }
  })
}

exports.run = async ({ test, go, see, dom, wait, until, log }) => {
  const center = async (s) => {
    await until(() => see(s), '可见的消息控件 ' + s)
    await dom((css) => document.querySelector(css).scrollIntoView({ block: 'center', behavior: 'instant' }), s)
    await wait(200)
  }
  const diff = row('pending-refund')
  const review = diff + ' button[data-mm-label="审核"]'
  await center(review)
  await test(
    'files16',
    async () =>
      (await see(diff + '.file-diff-row--reviewed')) &&
      (await dom((s) => !!document.querySelector(s + ' button[data-mm-label="已审核"]:disabled'), diff)),
    '确认标记审核后，内存快照回传，原卡片显示已审核且不能重复点击。未更改真实文件。',
  )

  const last = sourceText
  const handoff = row('assistant-handoff') + ' button[data-mm-label="复制消息"]'
  const sql = row('assistant-query') + ' button[aria-label="复制 SQL 代码"]'
  const chart = row('assistant-diagram') + ' button[data-mm-label="下载 SVG"]'
  await dom(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          globalThis.testCopy = text
        },
      },
      configurable: true,
    })
    document.addEventListener(
      'click',
      (event) => {
        const link = event.target.closest('a[download]')
        if (!link || !link.href.startsWith('blob:')) return
        event.preventDefault()
        const name = link.download
        fetch(link.href)
          .then((r) => r.text())
          .then((svg) => {
            globalThis.testChart = { name, svg }
          })
      },
      true,
    )
  })
  await center(handoff)
  await test(
    'chat17',
    () => dom((v) => globalThis.testCopy === v, last),
    '复制整条回复，与完整 Markdown 缩进及换行逐字相同。使用内存剪贴板。',
  )
  await center(sql)
  await test(
    'chat18',
    () => dom(() => globalThis.testCopy?.trim() === 'SELECT COUNT(*) FROM refund_requests;'),
    '只复制 SQL 代码，没有夹带 Python 和说明。使用内存剪贴板。',
  )
  await center(chart)
  await test(
    'chat19',
    () =>
      dom(() => {
        const chart = globalThis.testChart
        if (chart?.name !== 'mermaid-diagram.svg') return false
        const svg = new DOMParser().parseFromString(chart.svg, 'image/svg+xml').documentElement
        return svg.localName === 'svg' && ['登记', '确认', '退款'].every((word) => svg.textContent.includes(word))
      }),
    '拦截下载，解析实际生成的 SVG，核对文件名和图中三个节点，未写入系统目录。',
  )
  const fork = row('assistant-first') + ' button[data-mm-label="分叉对话"]'
  const branch = '.app-thread-select:has([data-testid=child-thread])'
  await center(fork)
  await test(
    'chat10',
    async () =>
      (await see(branch)) &&
      (await dom((s) => {
        const rows = document.querySelectorAll(s)
        return rows.length === 1 && rows[0].querySelector('.app-thread-title')?.textContent === '日报'
      }, branch)),
    '确认后从初稿回复分出对话，侧栏出现带分支标记的「日报」子对话。分支数据仅在内存里模拟。',
  )

  // Reopen through the actual sidebar to check the history boundary of the simulated fork.
  await go(branch)
  await until(
    () =>
      dom(
        (q, a) => {
          const messages = [...document.querySelectorAll('#chat-transcript article.chat-message')]
          return (
            !!document.querySelector('.app-thread-select[aria-current=page] [data-testid=child-thread]') &&
            messages.length === 2 &&
            messages[0].innerText.includes(q) &&
            messages[1].innerText.includes(a) &&
            !document.querySelector('#chat-transcript .file-diff-row')
          )
        },
        intro,
        original,
      ),
    '重新打开子对话，只包含原始问题与初稿回复',
  )
  log('REOPENED', 'chat10', '通过侧栏打开合成子对话并核对两条消息，未带入后续五轮内容。')
}
