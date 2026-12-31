'use strict'

const revealRequests = []
let demoPath
exports.fixture = ({ adapter, workspace, profile, ipcMain }) => {
  const path = require('node:path')
  workspace.projects[0].name = '设计'
  workspace.projects[1].name = '验收'
  for (const [id, name] of [
    ['integration', '联调'],
    ['demo', '产品样机'],
    ['north', '年度客户服务中心交接与日常巡检 · 华北'],
    ['south', '年度客户服务中心交接与日常巡检 · 华南'],
  ]) {
    workspace.projects.push({ id, name, path: path.join(profile, id), createdAt: 1, updatedAt: 1 })
    workspace.sidebarPrefs.projectOrderIds.push(id)
  }
  const context = adapter.listAgentContext
  adapter.listAgentContext = async (event, root) => {
    const base = await context(event, root)
    return root === workspace.projects[0].path ? base : { ...base, skills: [] }
  }
  // This receiver only records synthetic paths. It never calls shell or Finder.
  demoPath = workspace.projects.find((p) => p.id === 'demo').path
  adapter.showItemInFolder = (_, target) => {
    revealRequests.push(target)
  }
  adapter.projectApp = (_, cmd) =>
    cmd.op === 'pages.list' ? { ok: true, value: [] } : { ok: false, message: '不加载项目应用' }
  // Show an xterm with an in-memory transcript. No process or terminal is started.
  ipcMain.handle('side:terminal', (event, request) => {
    if (request.kind === 'start' && request.project === 'p1') {
      event.sender.send('side:output', {
        id: request.id,
        data: 'MOCK-TRACE  TypeError at review/components/Workspace/DeliveryReport/LongFilenameForColumnComparison.tsx:127:18\r\n',
      })
    }
  })
}

exports.run = async ({ test, go, see, home, dom, wait, until, assert, ctx, log }) => {
  const row = (id) => '.app-project-row[data-project-id="' + id + '"]'
  const width = (selector) => dom((s) => Math.round(document.querySelector(s).getBoundingClientRect().width), selector)

  // Use the same renderer-local input mechanism as scripts/verify-library.cjs.
  // A synthetic PointerEvent alone cannot acquire real Chromium pointer capture.

  await home()
  const onHome = async (id, name) =>
    (await see(row(id) + ' .app-project-select[aria-current=true]')) &&
    (await see('.project-home-project-trigger')) &&
    (await dom(
      (n) =>
        !document.querySelector('.app-thread-row.is-active') &&
        document.querySelector('.project-home-project-trigger__copy span')?.textContent === n,
      name,
    ))
  await until(() => onHome('p1', '设计'), '起点为设计项目首页')
  await go(row('p2') + ' .app-project-select')
  await until(async () => (await onHome('p2', '验收')) && (await see('#btn-back')), '进入验收首页并有后退历史')
  await test(
    'home14',
    () => onHome('p1', '设计'),
    '从设计首页进入验收首页，点后退回到设计。侧栏项目与首页项目名一致，没有进入历史对话。',
  )

  const demo = row('demo') + ' [data-testid=project-menu]'
  await dom((s) => document.querySelector(s).scrollIntoView({ block: 'nearest' }), demo)
  await test(
    'home04',
    () => revealRequests.length === 1 && revealRequests[0] === demoPath,
    '点产品样机项目菜单中的显示目录操作，隔离接口只收到一次对应项目的目录。未打开访达。',
  )

  const order = () =>
    dom(() =>
      Array.from(document.querySelectorAll('.app-project-row'), (el) => el.querySelector('.app-project-name')?.textContent)
        .slice(0, 3)
        .join('/'),
    )
  assert.equal(await order(), '设计/验收/联调')
  await test(
    'home09',
    async () =>
      (await order()) === '设计/联调/验收' &&
      ctx.getWorkspace().sidebarPrefs.projectOrderIds.slice(0, 3).join('/') === 'p1/integration/p2',
    '把联调项目排到设计之后，侧栏前三项和隔离工作区顺序均变为设计、联调、验收。',
  )

  const left = 'aside.app-sidebar'
  const beforeLeft = await width(left)
  await test(
    'home11',
    async () => (await see('#app-sidebar-splitter')) && (await width(left)) >= beforeLeft + 60,
    '调宽左侧栏后，实测侧栏宽度至少增加 60 像素。',
  )
  log('home11 CSS px', beforeLeft, await width(left))

  await dom(() => {
    const thread = Array.from(document.querySelectorAll('.app-thread-select')).find(
      (el) => el.querySelector('.app-thread-title')?.textContent === '日报' && el.getClientRects().length,
    )
    thread.scrollIntoView({ block: 'nearest' })
    thread.click()
  })
  await until(
    async () =>
      (await see('textarea.chat-input')) &&
      (await dom(() => document.querySelector('.app-thread-row.is-active .app-thread-title')?.textContent === '日报')),
    '回到日报对话',
  )
  await go('#btn-toggle-file-panel')
  await go('[data-testid=side-add]')
  await go('[data-testid=side-new-terminal]')
  const right = '#app-file-panel[aria-hidden=false]'
  const divider = right + ' .side-divider'
  const logVisible = () =>
    dom(
      () =>
        !!document
          .querySelector('.app-workspace-side-panel-pane:not([hidden]) .side-terminal .xterm-rows')
          ?.textContent.includes('MOCK-TRACE'),
    )
  await until(async () => (await logVisible()) && (await see(divider)), '模拟终端和可拖动的分隔线已出现')
  await wait(300)
  const beforeRight = await width(right)
  await test(
    'tools10',
    async () =>
      (await see(divider)) &&
      (await logVisible()) &&
      (await width(right)) >= beforeRight + 60 &&
      (await see('textarea.chat-input')),
    '调宽右侧栏后，工作区至少加宽 60 像素，对话输入框和模拟终端日志仍在。未启动系统终端。',
  )
  log('tools10 CSS px', beforeRight, await width(right))
}
