'use strict'

// These fixtures have no app source, directory picker, worker, runtime URL or grants.
const calls = []
let saved = null
const page = (owner, id, name, version = '1.0.0') => ({
  owner,
  id,
  name,
  version,
  key: 'page:' + owner + ':' + id,
  root: '/fixture/' + owner + '/' + id,
  external: true,
  disabled: false,
})
const pages = [
  page('p1', 'daily', '值班日报'),
  page('p1', 'writing', '写作'),
  page('p2', 'writing', '写作'),
  page('p2', 'weekly-report', '周报汇总', '2.4.1'),
  page('p1', 'schedule', '直播排期'),
  page('p1', 'paused', '资料整理'),
]
const jobs = [
  { id: 'j1', projectName: '项目甲', name: '直播排期', kind: 'build', status: 'running' },
  { id: 'j2', projectName: '周刊', name: '周报汇总', kind: 'bot', status: 'approving' },
]

exports.fixture = ({ adapter, workspace }) => {
  workspace.projects.find((p) => p.id === 'p2').name = '周刊'
  adapter.discoverProjectApps = () => []
  adapter.projectApp = (_, cmd) => {
    if (cmd.op === 'pages.list') return { ok: true, value: pages }
    if (cmd.op === 'runs') return { ok: true, value: jobs }
    calls.push(cmd)
    if (cmd.op === 'pages.add') return { ok: true, value: pages } // picker cancelled
    if (cmd.op === 'open' && cmd.projectId === 'page:p1:paused' && !cmd.resume) {
      return { ok: true, value: { stopped: true } }
    }
    if (cmd.op === 'open' && cmd.projectId === 'page:p1:schedule') {
      const attempt = calls.filter((c) => c.op === 'open' && c.projectId === cmd.projectId).length
      return { ok: false, message: '直播排期 · 模拟连接失败（第 ' + attempt + ' 次）' }
    }
    return { ok: false, message: '隔离演练，未加载页面或授予权限。' }
  }

  // A failed snapshot is sufficient for the application's log disclosure.
  const definition = {
    id: 'mock-runtime',
    name: '项目界面',
    owner: { kind: 'project', projectId: 'p1' },
    rootPath: '/fixture/p1/.agentos/pages/web',
    packageManager: 'npm',
    devCommand: { executable: 'npm', args: ['run', 'dev'] },
    trustStatus: 'trusted',
    autoStart: false,
    createdAt: 1,
    updatedAt: 1,
  }
  const runtime = {
    runtimeDefinitionId: definition.id,
    runtimeId: 'rt-failed',
    generation: 1,
    status: 'failed',
    phase: 'start',
    logs: ['演练日志 · 预览启动失败'],
    restartAttempt: 0,
    updatedAt: 2,
  }
  workspace.runtimeDefinitions = [...(workspace.runtimeDefinitions || []), definition]
  adapter.ensureProjectRuntime = (_, projectId, mountId) => ({
    ok: true,
    projectId,
    mountId,
    status: 'ready',
    runtimeRoot: definition.rootPath,
    definition,
    runtime,
  })
  adapter.startLocalAppRuntime = adapter.startRuntime = () => runtime
  adapter.releaseRuntime = () => undefined
  adapter.getRuntimePreviewLayout = (_, projectId) => ({ projectId, width: 650, height: 380, updatedAt: 1 })
  adapter.saveRuntimePreviewLayout = (_, projectId, size) => {
    saved = { projectId, ...size, updatedAt: 2 }
    return saved
  }
}

exports.run = async ({ setup, test, home, go, see, dom, until, assert }) => {
  const settings = '[data-testid=project-settings][open]'
  const cancel = settings + ' footer [data-mm-label="取消"]'
  const projectMenu = '.app-project-row[data-project-id=p1] [data-testid=project-menu]'
  const chosen = (id) => '[data-testid=page-plugin-' + id + '][aria-current=page]'
  const visibleText = async (selector, text) =>
    (await see(selector)) && (await dom((s, t) => document.querySelector(s).innerText.includes(t), selector, text))
  const hasOpen = (key, resume) => calls.some((c) => c.op === 'open' && c.projectId === key && c.resume === resume)
  await home()
  await until(() => see('[data-testid=page-plugin-daily]'), '页面目录')

  await test(
    'pages13',
    async () =>
      (await visibleText('.project-runs-dialog[open] ol', '项目甲 · 直播排期')) &&
      (await visibleText('.project-runs-dialog[open] ol', '周刊 · 周报汇总')) &&
      (await dom(() => document.querySelectorAll('.project-runs-dialog[open] li').length === 2)),
    '打开后台任务弹窗，列表显示两个项目各一项模拟任务。',
  )
  await go('.project-runs-dialog[open] header button')

  const weeklyWriter = '[data-testid=page-plugin-writing][title^="写作 · 周刊 · "]'
  await until(() => see(weeklyWriter), '周刊写作插件')
  await test(
    'pages04',
    async () =>
      (await see('[data-testid=page-plugin-writing][title^="周刊写作 · 周刊 · "]')) &&
      (await see('[data-testid=page-plugin-writing][title^="写作 · 项目甲 · "]')),
    '在隔离侧栏把周刊的入口改为「周刊写作」，项目甲的同名入口仍为「写作」。',
  )

  await test(
    'pages05',
    async () =>
      (await visibleText(settings + ' .project-pages-settings', '周报汇总 · 2.4.1')) &&
      (await visibleText(settings + ' .project-pages-settings', '/fixture/p2/weekly-report')) &&
      (await dom(() => document.querySelector('[data-testid=project-name]').value === '周刊')),
    '从页面选项进入周刊项目设置，看到了模拟周报汇总的清单版本和目录。',
  )
  await go(cancel)

  const add = settings + ' .project-pages-settings [data-mm-label="添加已有页面"]'
  await setup(
    'pages06',
    async () => calls.some((c) => c.op === 'pages.add' && c.owner === 'p1') && (await see(add)),
    async () => {
      await dom((s) => document.querySelector(s).focus(), projectMenu)
      await go(projectMenu)
      await go('[data-testid=project-settings-open]')
      await go(add)
    },
  )
  await go(cancel)

  await test(
    'pages01',
    async () => (await see(chosen('daily'))) && hasOpen('page:p1:daily', false),
    '值班日报进入选中状态，模拟接口收到该插件的打开请求，未加载页面内容。',
  )

  await go('[data-testid=page-plugin-schedule]')
  const status = '.project-app-home__status'
  const retry = status + ' [data-mm-label="重新打开"]'
  await until(async () => (await see(retry)) && (await visibleText(status, '直播排期 · 模拟连接失败')), '排期页首次加载失败')
  const opens = () => calls.filter((c) => c.op === 'open' && c.projectId === 'page:p1:schedule')
  const before = opens()
  await test(
    'pages11',
    async () =>
      opens().length === before.length + 1 &&
      opens().at(-1).openingId !== before.at(-1).openingId &&
      opens().at(-1).resume === false &&
      (await visibleText(status, '第 ' + (before.length + 1) + ' 次')) &&
      (await see(chosen('schedule'))),
    '重试后，同一排期插件发出新的打开请求，页面显示模拟重试次数。未验证网络恢复。',
  )

  await go('[data-testid=page-plugin-paused]')
  const resume = status + ' [data-mm-label="重新启用"]'
  await until(async () => (await see(resume)) && (await visibleText(status, '项目界面已停用')), '显示停用页面')
  await setup(
    'pages12',
    async () => hasOpen('page:p1:paused', true) && (await see(chosen('paused'))) && (await visibleText(status, '隔离演练')),
    resume,
  )
  assert(calls.every((c) => ['open', 'pages.add'].includes(c.op)))

  await home()
  await test(
    'tools15',
    async () =>
      (await see('[data-testid=project-home-view-tab-runtime][aria-selected=true]')) &&
      (await see('[data-testid=project-runtime-page] [data-testid=project-runtime-logs]')),
    '主区切到项目界面，日志按钮可用。运行状态为模拟失败，未加载真实网页。',
  )
  const logs = '[data-testid=project-runtime-logs]'
  await until(() => see(logs + '[aria-expanded=false]'), '运行日志可展开')
  await test(
    'tools16',
    async () =>
      (await see(logs + '[aria-expanded=true]')) &&
      (await visibleText('[data-testid=project-runtime-log][open] pre', '演练日志 · 预览启动失败')),
    '项目界面日志区展开并显示模拟启动失败记录，未启动进程或加载网页。',
  )

  const width = () =>
    dom(() => document.querySelector('[data-testid=runtime-preview-resizer]')?.getBoundingClientRect().width)
  assert.equal(await width(), 650)
  await test(
    'tools17',
    async () => (await width()) === 600 && saved?.projectId === 'p1' && saved?.width === 600,
    '从 650 像素调到 600 像素，界面实测宽度和当前项目收到的模拟保存请求一致。',
  )
}
