'use strict'

// Synthetic records with the shape produced by workbench migration. The strings
// used as readiness flags are not URLs. No web view, process or picker is created.
const sites = [
  ['weekly', '周报站'],
  ['checklist', '验收清单'],
  ['orders', '订单看板'],
  ['moved', '旧版台账'],
  ['demo', '产品演示'],
]
const previews = []
const lifecycle = []
let picks = 0
const previewCount = (id) =>
  previews.filter(
    (host) => host.kind === 'workspace-tab' && host.workspaceTabId === id && host.runtimeDefinitionId === 'mock-' + id,
  ).length

exports.fixture = ({ adapter, workspace }) => {
  for (const [id, title] of sites) {
    const definition = {
      id: 'mock-' + id,
      owner: { kind: 'workspace' },
      name: title,
      rootPath: '/fixture/sites/' + id,
      packageManager: 'npm',
      devCommand: { executable: 'npm', args: ['run', 'dev'] },
      trustStatus: 'trusted',
      autoStart: false,
      createdAt: 1,
      updatedAt: 1,
    }
    workspace.runtimeDefinitions.push(definition)
    workspace.workspaceTabs.push({
      id,
      title,
      projectId: 'p1',
      runtimeDefinitionId: definition.id,
      createdAt: 1,
      updatedAt: 1,
    })
  }
  adapter.discoverProjectApps = () => []
  adapter.projectApp = (_, cmd) =>
    ['pages.list', 'runs'].includes(cmd.op) ? { ok: true, value: [] } : { ok: false, message: '隔离演练' }
  adapter.pickProjectDirectory = () => {
    picks++
    return null
  }

  // The first LocalApp alias owns each shared desktop:runtime* channel.
  const snapshot = (id) => ({
    runtimeDefinitionId: id,
    runtimeId: 'instance-' + id,
    generation: 1,
    mode: 'development',
    restartAttempt: 0,
    updatedAt: 1,
    ...(id === 'mock-moved'
      ? { status: 'path_missing', errorCode: 'path-missing' }
      : { status: 'running', readyUrl: 'simulated-readiness-only' }),
  })
  for (const op of ['start', 'restart', 'stop', 'release']) {
    adapter[op + 'LocalAppRuntime'] = (_, id) => {
      lifecycle.push({ op, id })
      return op === 'release' ? null : snapshot(id)
    }
  }
  adapter.getLocalAppRuntime = () => null
  adapter.createLocalAppPreview = (_, host) => {
    previews.push(host)
    // Fail both the initial creation and the frontend's single automatic retry.
    if (host.workspaceTabId === 'demo' && previewCount('demo') <= 2) {
      return { ok: false, message: '模拟预览加载失败' }
    }
    return { ok: true, status: 'ready', previewId: 'preview-' + host.workspaceTabId + '-1' }
  }
  adapter.getRuntimePreviewNavigationState = () => null
  adapter.setLocalAppPreviewBounds = adapter.setLocalAppPreviewVisible = () => true
  adapter.closeLocalAppPreview = () => true
}

exports.run = async ({ setup, test, go, home, dom, see, until, assert }) => {
  const menu = '.app-project-row[data-project-id=p1] [data-testid=project-menu]'
  const projectAction = async (id) => {
    await until(() => see(menu), '项目甲菜单入口')
    await dom((s) => document.querySelector(s).focus(), menu)
    await go(menu)
    const item = '.app-sidebar-context-menu [data-testid="' + id + '"]'
    await until(() => see(item), id)
    await dom((s) => document.querySelector(s).scrollIntoView({ block: 'nearest' }), item)
    await go(item)
  }
  const area = (title) => '[data-testid=runtime-workspace][aria-label="' + title + '"]'
  const ready = (title) => see(area(title) + ' [data-testid=runtime-preview].is-ready')

  await test(
    'tools19',
    async () =>
      (await see('.runtime-details-dialog dd[title="/fixture/sites/weekly"]')) &&
      (await dom(() => {
        const panel = document.querySelector('.runtime-details-dialog')
        return (
          panel.querySelector('h2').textContent.trim() === '周报站' &&
          panel.querySelectorAll('dd')[1].textContent.trim().length > 0
        )
      })),
    '从对话打开周报站的技术详情，核对标题、模拟绑定目录和运行模式字段。',
  )
  await go('.runtime-details-dialog__header button')

  await home()
  const settings = '[data-testid=project-settings][open]'
  const field = settings + ' [data-testid=project-home]'
  await test(
    'home19',
    async () =>
      (await see(field)) &&
      (await dom((s) => {
        const select = document.querySelector(s)
        return select.value === 'web:checklist' && select.selectedOptions[0].textContent.includes('验收清单')
      }, field)),
    '项目首页下拉框已选中「网页 · 验收清单」，仅核对草稿选项，未保存。',
  )
  await go(settings + ' footer [data-mm-label="取消"]')

  await test(
    'tools18',
    async () => previewCount('orders') > 0 && (await ready('订单看板')),
    '工作区选中订单看板，原前端按该网页标识请求预览并呈现模拟就绪状态，未加载网页内容。',
  )

  await projectAction('project-page-moved')
  const relocate = area('旧版台账') + ' [data-testid=runtime-relocate]'
  await until(
    async () =>
      (await see(relocate)) &&
      (await dom(() =>
        document.querySelector('[data-testid=runtime-recovery] strong')?.textContent.includes('找不到项目文件夹'),
      )),
    '旧版台账显示目录缺失',
  )
  const beforePick = picks
  await setup('tools20', async () => picks === beforePick + 1 && (await see(relocate)), relocate)

  await projectAction('project-page-demo')
  const retry = area('产品演示') + ' [data-testid=runtime-retry]'
  await until(
    async () =>
      previewCount('demo') === 2 &&
      (await see(retry)) &&
      (await dom(() =>
        document.querySelector('[data-testid=runtime-recovery] strong')?.textContent.includes('预览加载失败'),
      )),
    '初次预览及自动重试均失败',
  )
  const operations = () => lifecycle.filter((item) => item.id === 'mock-demo').length
  const previous = operations()
  assert(previous > 0)
  await test(
    'tools21',
    async () => previewCount('demo') === 3 && operations() === previous && (await ready('产品演示')) && !(await see(retry)),
    '自动重试失败后，语音重试只增加一次该网页的预览创建请求，模拟预览转为就绪，未重启服务或载入网址。',
  )
}
