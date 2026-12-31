const pages = [
  [
    'cal',
    '运营日历',
    [
      { id: 'monthly', label: '月视图' },
      { id: 'weekly', label: '周视图' },
    ],
  ],
  [
    'intel',
    '情报中心',
    [
      { id: 'global', label: '行业追踪' },
      { id: 'news', label: '本周情报' },
    ],
  ],
  ['daily', '值班日报', []],
]
let calls = []
exports.fixture = (ctx) => {
  const { adapter, workspace } = ctx
  workspace.projects[0].name = '官网'
  workspace.projects.push({
    id: 'archive',
    name: '官网',
    path: '/fixture/archive/homepage',
    createdAt: 1,
    updatedAt: 1,
  })
  workspace.sidebarPrefs.projectOrderIds.push('archive')
  adapter.validateProjectPaths = (_, paths) => Object.fromEntries(paths.map((p) => [p, p !== '/fixture/archive/homepage']))
  adapter.projectApp = (_, cmd) => {
    calls.push(cmd)
    if (cmd.op === 'pages.list')
      return {
        ok: true,
        value: pages.map(([id, name, navigation]) => ({
          owner: 'p1',
          id,
          key: 'p1:' + id,
          name,
          navigation,
          root: '/fixture/' + id,
          external: true,
          disabled: false,
          version: '1.0.0',
        })),
      }
    return { ok: false, message: '仅验证导航选择，不加载页面后端' }
  }
}
exports.run = async ({ test, dom, go, wait, see }) => {
  const p1 = '.app-project-row[data-project-id=p1] .app-project-select'
  await go(p1)
  await wait(720)
  await test(
    'home01',
    () =>
      dom(() => {
        const entries = [...document.querySelectorAll('.project-home-project-menu__list [role=menuitem]')].filter(
          (item) => item.querySelector('.project-home-project-menu__name')?.innerText.trim() === '官网',
        )
        return (
          entries.length === 2 &&
          entries.some(
            (item) =>
              item.getAttribute('aria-current') === 'true' &&
              item.querySelector('.project-home-project-menu__path')?.innerText.trim().endsWith('/p1'),
          ) &&
          entries.some(
            (item) =>
              item.title === '/fixture/archive/homepage' &&
              item.querySelector('.project-home-project-menu__path')?.innerText.trim() === '路径不可用',
          )
        )
      }),
    '两个同名的官网同时可见，原项目仍选中并显示目录，另一个标为路径不可用。',
  )
  await go('.project-home-project-trigger')
  await test(
    'home02',
    '[data-testid=project-settings][open] [data-testid=project-folder-add]',
    '新增项目弹窗内出现添加文件夹按钮。',
  )
  await go('[data-testid=project-settings] [data-mm-label="取消"]')

  await test(
    'pages10new',
    () =>
      dom(
        () => document.querySelector('dialog.project-settings-dialog[open] [data-testid=project-home]')?.value === 'create',
      ),
    '预填用 AI 创建界面，未保存项目。',
  )
  await go('[data-testid=project-settings] [data-mm-label="取消"]')
  await test('pages02', '[data-testid=page-item-global]', '情报中心展开，出现「行业追踪」子栏目。')
  await go('.app-project-row[data-project-id=p2] .app-project-select')
  await wait(480)
  await go('[data-testid=page-plugin-cal]')
  await test(
    'pages03',
    async () =>
      calls.some((c) => c.op === 'open' && c.projectId === 'p1:cal' && c.navigationId === 'weekly') &&
      (await see('[data-testid=page-item-weekly][aria-current=page]')),
    '切换到另一项目后，选中运营日历的周视图。打开请求指向日历的 weekly 栏目，未加载第三方内容。',
  )
}
