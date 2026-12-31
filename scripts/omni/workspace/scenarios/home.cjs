'use strict'

// The picker returns an in-memory choice only when the manual step requests it.
// No operating-system dialog, project save, app build or real directory is used.
let choice
exports.fixture = ({ adapter, workspace, profile, skills, agentSettings }) => {
  const path = require('node:path')
  const synthetic = (...parts) => path.join(profile, 'home-fixture', ...parts)
  const [current, expo] = workspace.projects
  current.name = '新官网'
  const folders = ['旧版', '新版', '素材', '外包初稿'].map((name, i) => ({
    id: 'expo-' + i,
    name,
    path: synthetic('展会', name),
  }))
  Object.assign(expo, { name: '展会', path: folders[0].path, space: { folders } })
  const add = (id, name) => {
    const project = { id, name, path: synthetic(name), createdAt: 1, updatedAt: 1 }
    workspace.projects.push(project)
    workspace.sidebarPrefs.projectOrderIds.push(id)
    return project
  }
  const old = add('old', '旧官网')
  const ops = add('ops', '运营')
  const duty = add('duty', '值班台')
  add('archive', '一期存档')
  const root = synthetic('值班台', 'home')
  duty.space = {
    folders: [{ id: 'duty-dir', name: duty.name, path: duty.path }],
    home: { root, appId: 'dashboard', enabled: true },
    showInNavigation: false,
  }
  const page = {
    owner: duty.id,
    id: 'dashboard',
    key: 'duty:dashboard',
    name: duty.name,
    root,
    version: '1.0.0',
    navigation: [],
    external: true,
    disabled: false,
  }
  adapter.projectApp = (_, cmd) =>
    cmd.op === 'pages.list' ? { ok: true, value: [page] } : { ok: false, message: '仅验证设置草稿' }
  adapter.pickProjectDirectory = () => {
    const name = choice
    choice = undefined
    return name ? synthetic(name) : null
  }
  adapter.discoverProjectApps = (_, dir) =>
    dir === synthetic('交付盘', '首页应用') ? [{ root: dir, name: '展会看板' }] : []
  agentSettings.projectModelPick = { providerId: 'provider-a', anthropicModel: 'MiniMax-M3' }
  const list = adapter.listAgentContext
  adapter.listAgentContext = async (event, dir) => {
    const base = await list(event, dir)
    if (dir === current.path) return base
    const titles =
      dir === ops.path
        ? ['日报', '周报', '月报', '排班', '归档', '旧版发布', '新版发布', '数据核对']
        : dir === old.path
          ? ['历史对照', '迁移检查']
          : []
    return {
      ...base,
      skills: titles.map((title, i) => ({
        ...skills[0],
        title,
        command: 'demo-' + i,
        description: title + '技能',
        path: path.join(dir, title, 'SKILL.md'),
        relativePath: title + '/SKILL.md',
      })),
    }
  }
}

exports.run = async ({ setup, test, go, see, home, dom, until, main, setValue, value, assert }) => {
  const dialog = 'dialog[data-testid=project-settings][open]'
  const name = dialog + ' [data-testid=project-name]'
  const homeSelect = dialog + ' [data-testid=project-home]'
  const model = dialog + ' [data-testid=project-default-model]'
  const row = (id) => '.app-project-row[data-project-id="' + id + '"]'
  const folder = dialog + ' [data-testid=project-folder]'
  const close = () => go(dialog + ' footer [data-mm-label="取消"]')
  const bringIntoView = (selector) =>
    dom((css) => {
      const el = document.querySelector(css)
      el.scrollIntoView({ block: 'nearest' })
      el.focus({ preventScroll: true })
    }, selector)
  const settings = async (id) => {
    const menu = row(id) + ' [data-testid=project-menu]'
    await bringIntoView(menu)
    await go(menu)
    await go('[data-testid=project-settings-open]')
    await until(() => see(name), '项目设置已打开')
  }
  const more = async () => {
    await go(dialog + ' .project-more-settings summary')
    await bringIntoView(dialog + ' .project-navigation-options input')
  }
  const names = () =>
    dom(
      (css) => Array.from(document.querySelectorAll(css + ' .project-folder-path strong'), (el) => el.textContent).join('/'),
      folder,
    )
  const choose = (selector, result) => async () => {
    choice = result
    try {
      await go(selector)
    } finally {
      choice = undefined
    }
  }

  await home()
  await setup(
    'home03',
    async () => (await see(name)) && (await value(main, name)) === '展会',
    () => settings('p2'),
  )
  const initial = '旧版/新版/素材/外包初稿'
  const reopen = async () => {
    await close()
    await settings('p2')
    assert.equal(await names(), initial)
  }
  assert.equal(await names(), initial)
  await bringIntoView(folder + ' [data-mm-label="重新定位 素材"]')
  await test(
    'home05',
    async () =>
      (await names()) === initial &&
      (await dom(
        (css) =>
          Array.from(document.querySelectorAll(css + ' .project-folder-path small')).some((el) =>
            el.textContent.endsWith('/新盘/素材'),
          ) && document.querySelector('dialog[open]').innerText.includes('旧对话将改用新位置'),
        folder,
      )),
    '请求重新定位后，模拟选取的新盘路径和旧对话迁移提示出现在草稿中，未保存。',
  )
  await reopen()
  await test(
    'home06',
    async () => (await names()) === initial + '/补充资料',
    '语音调起文件夹选择后，模拟选取的补充资料列在原四个目录之后，未保存。',
  )
  await reopen()
  await test(
    'home07',
    async () =>
      (await names()) === '新版/旧版/素材/外包初稿' &&
      (await dom((css) => document.querySelector(css + ' .project-folder-path span')?.textContent === '主文件夹', folder)),
    '新版排到第一位并带有主文件夹标记，未保存。',
  )
  await reopen()
  await bringIntoView(folder + ' [data-mm-label="移除 外包初稿"]')
  await test(
    'home08',
    async () => (await names()) === '旧版/新版/素材',
    '仅从草稿中移除外包初稿，另三个目录仍在。取消后复核四项均保留。',
  )
  await reopen()
  await setup(
    'home18',
    async () =>
      (await value(main, homeSelect)) === 'import' && (await see(dialog + ' input[data-mm-label="展会看板"]:checked')),
    async () => {
      await setValue(main, homeSelect, 'import')
      await choose(dialog + ' [data-testid=project-source]', '交付盘/首页应用')()
    },
  )
  await close()

  await settings('duty')
  assert.equal(await value(main, homeSelect), 'use')
  await more()
  const nav = dialog + ' input[data-mm-label="显示在导航栏"]'
  await test('home16', nav + ':checked', '值班台设置草稿中「显示在导航栏」由未勾选变为勾选，未保存或检查实际分区。')
  await close()
  await settings('duty')
  await setup(
    'home20',
    async () =>
      (await value(main, homeSelect)) === 'default' &&
      (await dom((css) => document.querySelector(css)?.innerText.includes('应用绑定保留') === true, dialog)),
    () => setValue(main, homeSelect, 'default'),
  )
  await close()

  await settings('archive')
  await more()
  const chat = dialog + ' input[data-mm-label="允许添加对话"]'
  assert(await see(chat + ':checked'))
  await test('home17', chat + ':not(:checked)', '一期存档的允许添加对话复选框已取消勾选，仅核对草稿。')
  await close()
  await settings('p1')
  await more()
  await until(
    async () =>
      (await see(model)) &&
      (await dom(
        (css) => document.querySelector(css)?.selectedOptions[0]?.textContent.includes('MiniMax-M3') === true,
        model,
      )),
    '读取项目原有默认模型',
  )
  await test(
    'home21',
    async () =>
      (await value(main, model)) === '' &&
      (await dom((css) => document.querySelector(css)?.selectedOptions[0]?.textContent === '使用全局默认模型', model)),
    '项目默认模型从单独指定的型号改选为使用全局默认模型，未保存。',
  )
  await close()

  const toggle = row('old') + ' [aria-expanded]'
  const items = (id) => row(id) + ' + .app-project-content .app-skill-row-wrap'
  await until(() => see(items('old')), '旧官网技能子项已出现')
  await test(
    'home10',
    async () => (await see(toggle + '[aria-expanded=false]')) && !(await see(items('old'))) && (await see(items('p1'))),
    '旧官网项目行折叠，原有技能子项消失，新官网技能子项仍在。',
  )
  const ops = items('ops')
  const skillList = () =>
    dom((css) => Array.from(document.querySelectorAll(css + ' .app-skill-title'), (el) => el.textContent), ops)
  const expand = row('ops') + ' + .app-project-content .app-skill-list .app-sidebar-expand-section'
  await until(() => see(expand), '运营技能列表可以展开')
  assert.equal((await skillList()).length, 5)
  await bringIntoView(expand)
  await test(
    'home12',
    async () => (await skillList()).length === 8 && (await skillList()).includes('数据核对'),
    '运营项目原位技能从五项展开到八项，末项数据核对出现。',
  )
  await test(
    'home13',
    async () => {
      const titles = await skillList()
      return titles.length === 7 && titles.includes('新版发布') && !titles.includes('旧版发布')
    },
    '确认隐藏运营项目的旧版发布技能，列表保留七项，旧版发布消失而新版发布仍在。',
  )
}

exports.prepare = (id) => {
  choice = { home05: '新盘/素材', home06: '补充资料' }[id]
}
