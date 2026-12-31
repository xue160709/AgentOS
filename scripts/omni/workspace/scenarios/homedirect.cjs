'use strict'

const base = require('./home.cjs')
exports.fixture = base.fixture
exports.prepare = base.prepare
exports.run = async ({ test, go, dom, see, value, main, wait, until, home, assert }) => {
  const settings = 'dialog[data-testid=project-settings][open]'
  const close = () => go(settings + ' footer [data-mm-label="取消"]')
  const paths = () =>
    dom(
      (s) =>
        Array.from(
          document.querySelectorAll(s + ' [data-testid=project-folder] .project-folder-path strong'),
          (n) => n.textContent,
        ).join('/'),
      settings,
    )
  const named = async (name) =>
    (await see(settings)) && (await value(main, settings + ' [data-testid=project-name]')) === name
  await go('.app-project-row[data-project-id=p2] .app-project-select')
  await until(() => see('.project-home-project-trigger'), 'open multi-root project')
  await wait(650)
  const initial = '旧版/新版/素材/外包初稿'
  const cases = [
    [
      '05',
      initial,
      () =>
        dom(
          (s) =>
            document.querySelector(s).innerText.includes('新盘/素材') &&
            document.querySelector(s).innerText.includes('旧对话将改用新位置'),
          settings,
        ),
    ],
    ['06', initial + '/补充资料'],
    ['07', '新版/旧版/素材/外包初稿'],
    ['08', '旧版/新版/素材'],
  ]
  for (const [id, expected, more] of cases) {
    assert(!(await see(settings)))
    await test(
      'home' + id,
      async () => (await named('展会')) && (await paths()) === expected && (!more || (await more())),
      '直接从展会项目首页进入正确的本地目录草稿，未保存。',
    )
    await close()
  }
  await home()
  await test(
    'home16',
    async () => (await named('值班台')) && (await see(settings + ' input[data-mm-label="显示在导航栏"]:checked')),
    '按名称定位值班台并预选显示在侧栏，未改当前项目。',
  )
  await close()
  await test(
    'home17',
    async () => (await named('一期存档')) && (await see(settings + ' input[data-mm-label="允许添加对话"]:not(:checked)')),
    '按名称定位一期存档，设置草稿已取消勾选允许添加对话。',
  )
  await close()
  const model = settings + ' [data-testid=project-default-model]'
  await test(
    'home21',
    async () =>
      (await named('新官网')) &&
      (await see(model)) &&
      (await value(main, model)) === '' &&
      (await dom((s) => document.querySelector(s).selectedOptions[0]?.textContent === '使用全局默认模型', model)),
    '从首页调出项目设置并预选全局默认模型。本次未保存。',
  )
  await close()
}
