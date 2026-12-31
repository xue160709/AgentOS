const base = require('./tasks.cjs')
let cards = []
exports.fixture = (ctx) => {
  base.fixture(ctx)
  ctx.adapter.saveHomePluginLayout = (_, root, order, layout) => {
    cards.push({ root, order, layout })
    return { ok: true }
  }
}
exports.run = async ({ direct, test, go, see, home, dom, until }) => {
  await home()
  const sort = '.project-home-toolbar button[data-mm-label="排序"]',
    up = '.project-home-sort-row button[data-mm-aliases="日报检查"][data-mm-label="上移卡片"]'
  const size = '.project-home-size-switch button[data-mm-aliases=TODO]:nth-child(3)'
  const close = '.project-home-modal--agent-settings .project-home-modal__header button'
  if (direct) {
    await until(() => see('[data-home-card-slug="audit-12"]'), 'ready')
    await test(
      'tasks12',
      async () =>
        cards.at(-1)?.order?.[0] === 'audit-12' &&
        (await dom(() => document.querySelector('[data-home-card-slug]')?.dataset.homeCardSlug === 'audit-12')),
      '从项目首页调到首位，主界面顺序与模拟保存记录相符。',
    )
    await test(
      'tasks13',
      async () =>
        cards.at(-1)?.layout?.some((c) => c.slug === 'audit-todo' && c.preferredSize === 'large') &&
        (await see('[data-home-card-slug="audit-todo"].project-home-card--large')),
      '从项目首页改为大卡，主界面与保存请求相符。',
    )
    await go(sort)
    await until(
      async () => (await dom((s) => document.querySelector(s)?.disabled, up)) && (await see(size + '[aria-pressed=true]')),
      'both edits persisted',
    )
    return
  }
  await go(sort)
  await until(() => see(up), 'card order')
  const isFirst = () => dom((s) => document.querySelector(s).disabled, up)
  const save = () => cards.at(-1)
  await test(
    'tasks12',
    async () => !!((await isFirst()) && save()?.order?.[0] === 'audit-12'),
    '直接将日报检查调至第一位，关掉再打开排序面板仍在首位，模拟保存请求中也排在第一。',
  )
  await go(close)
  await go(sort)
  await until(isFirst, 'card order retained')
  const large = () => see(size + '[aria-pressed=true]')
  await test(
    'tasks13',
    async () => !!((await large()) && save()?.layout?.some((c) => c.slug === 'audit-todo' && c.preferredSize === 'large')),
    '将 TODO 卡从小号改为大号，重开排序界面仍选中大号，模拟保存请求记录为 large。',
  )

  await go(close)
  await go(sort)
  await until(large, 'large retained')
}
