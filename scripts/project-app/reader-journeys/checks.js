// Each interaction must change visible content, selected state or the captured host request.
async function library({ slug, width, assert, find, all, mm, expect, see, tap, click, fill, search, back }) {
  const kind = slug
  const match = 'a[href="/read/' + kind + '-2"]'
  const entries = () => all('.ledger-row')
  const input = 'input[type=search]'
  const hasMatch = () => entries().length === 1 && find(match)
  if (slug === 'quote') {
    await see('a[href="/read/quote-21"]')
    const far = 'a[href="/read/quote-21"]'
    const top = await click(far)
    assert(top > 0, 'long list did not scroll')
    await see('.story[data-kind=quote]')
    await back(far, top)
    await tap('第 2 页')
    await expect(() => find('a[href="/read/quote-25"]') && !find(match), 'page 2 only')
    await tap('第 1 页')
    await see(match)
    await tap('连续加载')
    await see('.reader-more')
    find('.reader-more').scrollIntoView({ block: 'center', behavior: 'instant' })
    const tail = 'a[href="/read/quote-36"]'
    await expect(() => entries().length === 36 && find(tail), 'loaded the full list')
    const previous = await click(tail)
    await see('.story[data-kind=quote]')
    await back(tail, previous)
    await tap('按页浏览')
    await expect(() => entries().length === 24 && !find(tail), 'paged mode restored')
    await search(input, '不存在的检索词')
    await expect(() => entries().length === 0 && find(mm('清除筛选')), 'empty query and recovery')
    await tap('清除筛选')
    await see(match)
  }
  if (width === 1180) {
    await click('.ledger-row:nth-child(3) .ledger-select')
    await expect(() => find('.record-preview ' + match), 'second row changed preview')
  }
  if (slug === 'note') {
    await tap('按书籍')
    await see(mm('岸边札记'))
    await tap('岸边札记')
    await see(mm('按章节筛选'))
    await fill(mm('按章节筛选'), '第2章')
  } else if (slug === 'future') await tap('已选定')
  else if (slug === 'need') await fill(mm('分类与筛选'), 'facet:dilemma')
  else if (slug === 'opportunity') await tap('先试')
  else if (slug === 'trend') await fill(mm('分类与筛选'), 'group:对照组')
  else {
    await search(input, '雨燕')
  }
  await expect(hasMatch, 'only the selected record')
  if (width === 1180) {
    await see('.record-preview')
    await tap('隐藏摘要')
    await see(mm('显示摘要'))
    await tap('显示摘要')
    await see('.record-preview')
  }
  if (width === 390) {
    await tap('显示摘要')
    await see('dialog[open] ' + match)
    await tap('关闭摘要')
    await expect(() => !find('dialog[open]'), 'dismiss compact preview')
  }
  const top = await click(match)
  await expect(() => find('.story')?.dataset.kind === kind && find('.story')?.innerText.includes('雨燕'), 'correct detail ' + kind)
  const choice = { need: '多看这类', trend: '多看这类', future: '重点投入', opportunity: '值得一试' }[kind]
  if (choice) {
    await tap(choice)
    await see(mm(choice) + '[aria-pressed=true]')
    await tap('撤销判断')
    await see(mm(choice) + '[aria-pressed=false]')
  }
  await back(match, top)
  assert(hasMatch(), 'lost filter on return')
}

async function reports({ tap, see, find, click, text, effects, expect, back, byText }) {
  await tap('按期翻阅')
  await see('.archiveGrid')
  await tap('本地原稿')
  await see('.local-report')
  await click('.local-report .issues a[data-mm-label^="上一期"]')
  await expect(() => find('.local-report .tip')?.innerText.includes('12-23'), 'previous issue')
  await tap('各栏最新')
  const top = await click('.paperTile .paperLink')
  await see('.story[data-kind=report]')
  await tap('源码')
  await see('[data-testid=report-source]')
  await tap('复制全文')
  await expect(() => effects.at(-1)?.method === 'copy' && effects.at(-1).value.text.includes('上次读到哪里了'), 'copy selected report')
  await see('.reader-toast')
  await tap('阅读工具')
  await see('nav[aria-label="阅读工具"]')
  await tap('阅读工具')
  await tap('关闭提示')
  await tap('阅读')
  await tap('核对原件')
  await click('#sources a[href^="/original/"]')
  await text('已按登记路径和完整文件摘要核对')
  await text('可复核的合成引文')
  await back('.story[data-kind=report]')
  await tap('追踪这条情报')
  await tap('判断第 1 版')
  await text('此版为当时引用的判断')
  await back('[data-mm-label="判断第 1 版"]')
  await back('.story[data-kind=report]')
  await back('.paperTile .paperLink', top)
  await tap('阅读工具')
  await click(byText('收录与更新'))
  await see('.readerStatus')
  await tap('运行日历 · 查看每日耗时、用量与缺报')
  await see('.run-grid')
  await back('.readerStatus')
  await back('.paperTile .paperLink')
}

async function calendar({ click, expect, find, all, fill, tap, see, text, back }) {
  const day = d => '.run-grid button[aria-label^="2026-12-' + d + '"]'
  await click(day('21'))
  await text('日报交付 · 缺报')
  const metric = 'select[aria-label="日历指标"]'
  const values = all(metric + ' option').map(o => o.value)
  await fill(metric, values[1])
  await expect(() => find(metric)?.value === values[1] && find(day('21'))?.getAttribute('aria-pressed') === 'true', 'selected day after metric')
  await click(day('24'))
  await tap('查看 2026-12-24 选读')
  await see('[data-testid=day-selection]')
  await tap('查看情报 B-2026-12-24-1')
  await see('[data-mm-label="判断第 1 版"]')
  await back('[data-testid=day-selection]')
  await back(day('24'))
}

async function desk({ tap, see, text, fill, expect, find, effects, click, back, until, storage }) {
  await tap('浏览日报与周刊')
  await see('.paperTile .paperLink')
  const href = find('.paperTile .paperLink').getAttribute('href')
  const selected = '.paperTile:has(.paperLink[href="' + CSS.escape(href) + '"]) .save'
  await click(selected)
  // A source recheck can be pending while the surrounding reports page is
  // already interactive. Wait only for this article's explicit busy state.
  if (find(selected)?.disabled) {
    await until(() => find(selected)?.disabled === false, 'finish checking the selected report', 10000)
  }
  await see(selected + '[aria-pressed=true]')
  await expect(() => [...storage.values()].some(v => v?.saved?.some(mark => mark.url === href)), 'persisted the selected report')
  await tap('我的书桌')
  await tap('编辑笔记')
  await fill('textarea', '只保留在隔离偏好里的笔记')
  await tap('保存笔记')
  await text('只保留在隔离偏好里的笔记')
  await tap('导出 Markdown')
  await expect(() => effects.at(-1)?.method === 'exportMarkdown' && effects.at(-1).value.text.includes('隔离偏好'), 'export saved note')
  await click('.memo h2 a')
  await see('.story')
  await back('.memo')
  await tap('移除')
  await see('[data-mm-label="确认移除"]')
  await tap('取消移除')
  await expect(() => !find('[data-mm-label="确认移除"]') && find('.memo'), 'cancel removal')
  await tap('素材与关联')
  await see('[data-mm-label="素材与关联"][aria-current]')
}

export const checks = {
  ...Object.fromEntries(['quote','trend','future','need','opportunity','note'].map(slug => [slug, library])),
  reports, calendar, desk, pitches, today, research, decisions, attention, novelty, followers, publications, ontology, worldstate, hci,
}

async function today({ see, tap, mm, visible, find, expect, click, back, body, all, assert, fill }) {
  await expect(() => find('.r-feature h1')?.innerText === '人工核对的边界', 'first story')
  const date = find('.tdy-issue time')
  assert(visible(date) && date.getBoundingClientRect().height < parseFloat(getComputedStyle(date).lineHeight) * 1.5, 'single-line issue date')
  assert(all('.tdy-date-controls select, .tdy-date-controls summary').filter(visible).length === 1, 'single date selector')
  const older = all('.tdy-date-select option').find(option => option.value && option.value < date.dateTime)
  assert(older, 'a previous issue is available')
  await fill('.tdy-date-select', older.value)
  await expect(() => find('.tdy-issue time')?.dateTime === older.value, 'switch issue by date')
  await tap('回最新')
  await expect(() => find('.r-feature h1')?.innerText === '人工核对的边界', 'return to latest issue')
  await expect(() => find('.edition-jumps a[href="#edition-reading"] span')?.innerText === '2' &&
    body().includes('暂停展示正文') && !find('a[href*="story=missing-quote"]'), 'exclude the story with no verifiable quote')
  if (visible(find(mm('切换选读')))) await tap('切换选读')
  await click('a[href*="story=next"]:not([href*="evidence"])')
  await expect(() => find('.r-feature h1')?.innerText === '二次回访的结果', 'second story')
  await click('a[href*="story=next"][href$="#sources"]')
  await see('#sources details[open]')
  await expect(() => find('#sources details[open]')?.innerText.includes('第二条观察的合成引文'), 'verified excerpt for selected story')
  const top = await click('a.tdy-report-card')
  await see('.story[data-kind=report]')
  await back('.r-feature', top)
  await expect(() => find('.r-feature h1')?.innerText === '二次回访的结果', 'return to selected story')
}

async function research({ fill, tap, expect, find, text, see }) {
  const input = 'input[data-mm-label="搜索研究内容输入框"]'
  await fill(input, '雨燕')
  await tap('执行搜索')
  await expect(() => !find('a[href*="q-20261224-1"]') && find('a[href*="q-20261224-2"]'), 'question filter')
  await tap('查看雨燕如何辨认方向详情')
  await text('观察飞行记录')
  await tap('返回上一页')
  await expect(() => find(input)?.value === '雨燕' && !find('a[href*="q-20261224-1"]'), 'return to filtered list')
  await tap('清空搜索关键词')
  await see('a[href*="q-20261224-1"]')
}

async function decisions({ click, byText, fill, text, until, see, expect, find, all, body, rejectNext, storage, effects, open }) {
  const title = '保留跨期样本'
  const reason = '本周新增了一条反例'
  const detail = () => find('.rd-detail')?.innerText.includes(reason)
  await text('待复核的判断')
  await click(byText('新增判断'))
  await see('.rd-create input')
  await click('.rd-create button[type=submit]')
  await expect(() => find('.rd-create input')?.validity.valueMissing, 'required title')
  await fill('.rd-create input', title)
  await fill('.rd-create textarea', reason)
  rejectNext('set')
  await click('.rd-create button[type=submit]')
  await until(() => body().includes('隔离测试模拟失败'), 'write failure')
  await click(byText('重试保存'))
  await expect(() => detail() && all('.rd-row').length === 2, 'saved alongside the source record')
  await click(byText('本机记录', '.rd-filters button'))
  await expect(() => all('.rd-row').length === 1 && find('.rd-row').innerText.includes(title), 'local filter')
  await click('.rd-row')
  await expect(detail, 'local decision detail')
  await expect(() => [...storage.values()].some(v => v?.records?.length === 1), 'retry saved exactly once')
  await click(byText('导出本机判断'))
  await expect(() => {
    const effect = effects.at(-1)
    return effect?.method === 'exportMarkdown' && effect.value.text.includes(reason) && !effect.value.text.includes('待复核的判断')
  }, 'only local decisions exported')
  open()
  await expect(() => all('.rd-row').some(el => el.innerText.includes(title)), 'local decision survived remount')
}

async function attention({ click, search, text, see, expect, find, tap }) {
  await text('追踪测试')
  await click('a[href*="tab=entities"]')
  const entity = 'a[href^="/attention/entity/"]'
  await see(entity)
  await search('input[aria-label="关键词检索"]', '样本')
  await see('form a[href]:not([href*="q="])')
  await click(entity)
  await text('研究者的公开介绍')
  await tap('关注')
  await see('button[data-mm-label="关注"][aria-pressed=true]')
  await tap('撤销判断')
  await see('button[data-mm-label="关注"][aria-pressed=false]')
  await click('a[href*="section=timeline"]')
  await expect(() => find('[aria-label="时间线"]')?.innerText.includes('早期经历样本') && !find('[aria-label="实体档案"]'), 'entity timeline')
  await click('[aria-label="档案返回"] a[href*="tab=entities"]')
  await expect(() => find(entity) && find('input[aria-label="关键词检索"]')?.value === '样本', 'entity directory query retained')
}

async function novelty({ tap, click, see, find, visible, expect, effects, mm }) {
  await tap('整月')
  await see(mm('整月') + '[aria-current=page]')
  await tap('按日')
  await see(mm('按日') + '[aria-current=page]')
  if (visible(find('[data-mm-label^="本期目录"]'))) await click('[data-mm-label^="本期目录"]')
  await tap('新视角样本')
  await see(mm('新视角样本') + '[aria-current=location]')
  await tap('风向变化样本')
  await see(mm('风向变化样本') + '[aria-current=location]')
  await tap('查看原文与出处')
  await expect(() => find('article[id$="-wind"] blockquote')?.innerText.includes('可复核的合成引文'), 'verified quotation')
  await click('a[href="https://example.test/source"]')
  await expect(() => effects.at(-1)?.method === 'openExternal' && effects.at(-1).value === 'https://example.test/source', 'verified outbound link')
  await tap('跨日追踪')
  await see(mm('返回当日'))
  await tap('返回当日')
  await see(mm('按日') + '[aria-current=page]')
}

async function pitches({ tap, click, see, search, fill, back, find, all, text, expect, mm, effects, open }) {
  const row = '.pitch-row a[href="/read/topic-2"]'
  await tap('全部待选')
  await see(mm('全部待选') + '[aria-current=page]')
  await search('.pitch-filter input[type=search]', '雨燕')
  await expect(() => all('.pitch-row').length === 1 && find(row), 'filter candidates')
  const top = await click(row)
  await see('.story[data-kind=topic]')
  await back(row, top)
  await tap('值得写')
  await see(mm('查看已选中'))
  await tap('查看已选中')
  await see(row)
  await tap('整理备料')
  await tap('开始备料')
  await fill(mm('反例和边界'), '待核实的反例')
  await tap('保存备料')
  await see(mm('编辑备料'))
  await tap('素材准备')
  await text('待核实的反例')
  await tap('导出备料')
  await expect(() => effects.at(-1)?.method === 'exportMarkdown' && effects.at(-1).value.text.includes('待核实的反例'), 'export selected preparation')
  open()
  await text('待核实的反例')
  await tap('撤销写作选题')
  await see(mm('查看全部待选'))
}

async function followers({ click, byText, fill, text, expect, find, assert, storage, effects, open }) {
  await click(byText('手动填报'))
  await fill('#ag-fl-date','2026-12-22')
  await fill('#ag-fl-count','-1')
  await click('[role=dialog] button[type=submit]')
  await text('必须为非负整数')
  assert(!storage.has('reader.followers.v1'), 'invalid data was saved')
  await fill('#ag-fl-count','425')
  await click('[role=dialog] button[type=submit]')
  await expect(() => !find('[role=dialog]') && find('[aria-label="核心指标"]')?.innerText.includes('425'), 'manually saved follower count')
  await click(byText('导入 CSV/TSV'))
  await fill('[role=dialog] textarea','日期,平台,粉丝总数\n2026-02-30,小红书,12')
  await text('已禁止导入')
  assert(byText('确认导入')()?.disabled, 'invalid import button enabled')
  await fill('[role=dialog] textarea','日期,平台,粉丝总数\n2026-12-22,小红书,12')
  await click(byText('确认导入'))
  await text('成功导入 1 条')
  open()
  await click(byText('复制 CSV'))
  await expect(() => {
    const effect = effects.at(-1)
    return effect?.method === 'copy' && effect.value.text.includes('425') && effect.value.text.includes('2026-12-22,xhs,12')
  }, 'CSV survives remount')
  const csv = effects.at(-1).value.text
  await click(byText('导出粉丝记录'))
  await expect(() => effects.at(-1)?.method === 'exportCsv' && effects.at(-1).value.text === csv, 'saved CSV matches selected records')
  await text('已导出所选平台的 2 条记录')
}

// The synthetic host models two approved projects. The real native session, kit,
// navigation, publication panel, shelf subscription and reader menu run in Chromium.
async function publications({ open, peer, effects, find, all, body, mm, expect, tap, click, byText }) {
  const file = 'a'.repeat(64)
  const post = { id: 'launch-1', doc: { id: file, name: '雨燕观察' }, state: 'published',
    platform: 'xhs', day: '2024-12-12', revision: '1', sources: [], views: 28 }
  peer.posts = [post, { ...post, id: 'launch-2', views: 52 }, { ...post, id: 'draft', state: 'draft' }]
  const url = '/followers?post=' + post.id
  const rows = () => all('#publication-log [data-post]')
  const focused = () => rows().length === 1 && rows()[0].dataset.post === post.id &&
    rows()[0].innerText.includes('雨燕观察') && rows()[0].innerText.includes('28') && find(mm('返回这次发布'))
  const unavailable = () => !rows().length && !find(mm('返回这次发布')) && body().includes('这条发布记录已移除或暂不可用')
  open(url)
  await expect(focused, 'entry URL selects one release of the same document')
  await tap('返回这次发布')
  await expect(() => effects.length === 1 && effects[0].method === 'openPeer' &&
    effects[0].value === '/writing?file=' + file + '&post=' + post.id, 'return to this publication in writing')
  await click(byText('查看全部发布'))
  await expect(() => rows().length === 2 && !find('[data-post="draft"]'), 'all published releases, no drafts')
  open('/followers?post=expired')
  await expect(unavailable, 'missing release does not fall back to another publication')
  open('/followers?post=draft')
  await expect(unavailable, 'draft is not published')
  open(url)
  await expect(focused, 'reopen publication')
  const toggle = async enabled => {
    const before = effects.length
    await tap('阅读工具')
    await click(byText(enabled ? '关联资料与书桌' : '解除合集关联', '.reader-actions nav button'))
    await expect(() => effects.length === before + 1 && effects.at(-1).method === 'linkCollection' &&
      effects.at(-1).value === enabled, 'collection toggle ' + enabled)
  }
  await toggle(false)
  await expect(focused, 'cancel unlink keeps the shared publication')
  peer.consent = true
  await toggle(false)
  await expect(() => unavailable() && body().includes('发布登记从本项目的书桌读取'), 'unlink clears shared posts')
  await toggle(true)
  await expect(() => focused() && body().includes('已关联项目可查看共享书桌'), 'relink restores the selected post')
  peer.posts = peer.posts.filter(row => row.id !== post.id)
  open(url)
  await expect(unavailable, 'withdrawn release must not expose a sibling post')
}

async function ontology({ search, all, expect, find, click, see, text, tap, byText }) {
  const q = '.ks-search input'
  await search(q, '性能')
  await expect(() => all('.ont-result').length === 1 && find('.ont-result').innerText.includes('性能'), 'ontology filter')
  await click('.ont-result')
  await see('.ont-heading')
  await click('.ks-link[data-mm-label="本体目录"]')
  await expect(() => all('.ont-result').length === 1 && find(q)?.value === '性能', 'return to filtered ontology')
  await tap('知识动态')
  await text('已发表的说法')
  await text('历史观点')
  await tap('仅当前版本')
  await expect(() => all('.ks-list .ks-row').length === 1 && find('.ks-list').innerText.includes('已发表的说法'), 'current statements only')
  await click(byText('核对原句与资料', 'summary,button'))
  await expect(() => find('.ks-row blockquote')?.innerText === '原句', 'statement source excerpt')
}

async function worldstate({ search, tap, see, find, expect, click }) {
  await search('.ks-search input', '发布')
  await see('a[href*="event=event"]')
  await click('a[href*="event=event"]')
  await see('a.ks-link[data-mm-label="语音"]')
  await click('a.ks-link[data-mm-label="语音"]')
  await expect(() => find('.ks-search input')?.value === '发布' && find('select[aria-label="领域"]')?.value === 'voice', 'domain and search retained')
  await tap('时间回溯')
  const date = '[data-mm-label="截止月份"]'
  await see(date)
  const selected = find(date).value
  await tap('前一个月')
  await expect(() => find(date)?.value && find(date).value !== selected, 'time rewind')
}

async function hci({ tap, click, text, see, find, all, search, expect, effects, byText }) {
  await tap('论文')
  await see('.hc-list > a[href*="id=p2"]')
  await click('.hc-list > a[href*="id=p2"]')
  await text('论文乙发现')
  await search('.ks-search input', '雨燕')
  await expect(() => all('.hc-list > a').length === 1 && find('.hc-list > a[aria-current=true]')?.innerText.includes('雨燕'), 'paper and detail stay in sync')
  await click('a[href*="doi.org/10.1145/123.222"]')
  await expect(() => effects.at(-1)?.method === 'openExternal' && effects.at(-1).value.endsWith('123.222'), 'correct DOI')
  await tap('学者与机构')
  await click(byText('人物简介', 'summary'))
  await text('样本作者经历')
  await tap('论文')
  await expect(() => find('.ks-search input')?.value === '雨燕' && all('.hc-list > a').length === 1, 'paper query retained')
}
