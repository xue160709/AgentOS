'use strict'

// Two surfaces expose sections. The project home menu must preserve its own
// navigation ID, even with an unrelated page underneath the same sidebar.
const calls = []
const development = []
exports.fixture = ({ adapter, workspace }) => {
  const project = workspace.projects.find((p) => p.id === 'p2')
  const nav = [
    { id: 'day', label: '日视图' },
    { id: 'week', label: '周视图' },
  ]
  const root = '/fixture/p2/plan'
  project.name = '计划'
  project.space = {
    folders: [{ id: 'dir-2', name: project.name, path: project.path }],
    home: { root, appId: 'plan', enabled: true },
    showInNavigation: true,
    navigation: nav,
  }
  const pages = [
    { owner: 'p2', id: 'plan', key: 'page:p2:plan', root, name: '计划', version: '1.0.0', navigation: nav },
    {
      owner: 'p1',
      id: 'trial',
      key: 'page:p1:trial',
      root: '/fixture/p1/trial',
      name: '试用看板',
      version: '1.2.3',
      external: true,
    },
  ]
  adapter.openRuntimeDevelopment = (_, target, repair) => {
    development.push({ ...target, repair })
    return { ok: true }
  }
  adapter.projectApp = (_, cmd) => {
    calls.push(cmd)
    if (cmd.op === 'pages.list') return { ok: true, value: pages }
    if (cmd.op === 'runs') return { ok: true, value: [] }
    if (cmd.op === 'open' && cmd.projectId === 'p2') {
      return { ok: false, message: '模拟项目首页失败 ' + calls.filter((c) => c.op === 'open').length }
    }
    return { ok: false, message: '仅演练定位，不执行解绑或其他修改' }
  }
}
exports.run = async ({ go, see, test, dom, until, assert }) => {
  const retry = '.project-app-home__status [data-mm-label="重新打开"]'
  const row = '.app-project-row[data-project-id=p2]'
  const label = '[data-mm-label="周视图"]'
  const week = label + '[aria-current=page]'
  const opens = () => calls.filter((c) => c.op === 'open' && c.projectId === 'p2')
  await until(() => see(row), 'registered project')
  if (await see(row + ' .app-project-toggle.is-collapsed')) await go(row + ' .app-project-toggle.is-collapsed')
  await until(() => see(label), 'project supports week')
  await test(
    'home15',
    async () => (await see(week)) && opens().at(-1)?.navigationId === 'week',
    '侧栏选中计划项目下的周视图，项目首页收到 week 栏目标识。',
  )
  await until(() => see(retry), '模拟首页打开失败')
  const before = opens()
  await test(
    'home22',
    async () =>
      opens().length === before.length + 1 &&
      opens().at(-1).openingId !== before.at(-1).openingId &&
      opens().at(-1).navigationId === 'week' &&
      !opens().at(-1).resume &&
      (await see(retry)) &&
      (await see(week)),
    '原项目同一栏目收到新打开请求，未重启停用的应用。模拟服务继续返回失败。',
  )
  await test(
    'pages10',
    async () =>
      development.length === 1 &&
      development[0].kind === 'project-runtime' &&
      development[0].projectId === 'p2' &&
      development[0].mountId === 'app' &&
      !development[0].repair &&
      (await see(week)),
    '已绑定首页。确认后仅向开发入口发出一次请求，目标是计划项目的 app，当前周视图保持选中。',
  )
  const settings = '[data-testid=project-settings][open]'
  await test(
    'pages07',
    async () =>
      (await see(settings + ' [data-mm-dom-id="agentos.pageManager.page:p1:trial.unlink"]')) &&
      (await dom(
        (s) => document.querySelector(s + ' .project-pages-settings')?.innerText.includes('试用看板 · 1.2.3'),
        settings,
      )),
    '定位到试用看板与对应解绑入口，未调用解除绑定。',
  )
  await go(settings + ' footer [data-mm-label="取消"]')
  assert.equal(calls.filter((c) => c.op === 'pages.remove').length, 0)
}
