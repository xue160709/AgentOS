// Run only in verify-project-app-linked's isolated, offline Electron profile.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')

module.exports = async function checkDesks({
  add, active, tap, input, check, contains, article, file, doc, marker, expectPage,
  project, inPage, click, decisions, dialogs, step, snap,
}) {
  const note = '只在今天的书桌保存的测试笔记'
  const title = '从一份原稿开始核对'
  const original = readFileSync(file,'utf8')
  const checkDialogWidth = async () => {
    const clipped = await inPage(`[...document.querySelectorAll('.wr-dialog[open],.wr-dialog[open] .wr-modal-body p,.wr-dialog[open] footer')]
      .filter(el => el.scrollWidth > el.clientWidth+1)
      .map(el => [el.tagName, el.clientWidth, el.scrollWidth])`)
    assert.deepEqual(clipped, [], 'citation instructions and actions must fit without horizontal scrolling')
  }
  const local = async () => {
    await project('今天')
    await expectPage('查看本项目素材')
    await active('今天')
  }
  const writing = async () => {
    await project('写作')
    await expectPage('资料库')
    await active('写作')
    await tap(doc)
    await contains(article, marker)
    await tap('写作素材与引用')
  }
  const noTransfer = async () => {
    await writing()
    await contains('.wr-dialog', '写作尚未关联其他项目的书桌')
    await checkDialogWidth()
    assert.equal(await inPage('document.querySelectorAll(".wr-dialog blockquote").length'), 0)
    await click('.wr-dialog [data-mm-label="关闭"]', inPage)
    await local()
  }
  const send = async approve => {
    const before = dialogs.length
    decisions.push(opts => {
      assert.ok(opts.message.includes('写作待引用'))
      for (const text of ['目标','标题','来源','摘录',title,'今天收到了']) assert.ok(opts.detail.includes(text),text)
      assert.ok(!opts.detail.includes(note))
      return approve
    })
    await tap('送到写作')
    await contains('.reader-toast', approve ? '已加入写作待引用' : '已取消加入待引用')
    assert.equal(dialogs.length, before+1)
    assert.equal(dialogs.at(-1).allow,approve)
  }
  await add('desk', '书桌项目')
  await add('today', '今日总览')
  await click('a.tdy-report-card',inPage)
  await expectPage(title)
  await tap('加入今天的书桌')
  await contains('.reader-toast', '已保存到今天的书桌')
  await tap('笔记')
  await input('阅读笔记', note)
  await tap('保存笔记')
  await contains('.reader-toast', '笔记已保存到今天的书桌')
  await tap('存到本项目素材')
  await expectPage('查看本项目素材')
  if (process.env.PROJECT_APP_EVIDENCE) await snap('saved-locally')
  await noTransfer()
  await send(false)
  await noTransfer()
  await send(true)
  await send(true)
  await writing()
  await contains('.wr-dialog', '今天收到了')
  assert.equal(await inPage('document.querySelectorAll(".wr-dialog blockquote").length'), 1)
  assert.equal(await inPage('document.querySelector(".wr-dialog").innerText.includes('+JSON.stringify(note)+')'), false)
  await checkDialogWidth()
  if (process.env.PROJECT_APP_EVIDENCE) await snap('confirmed-excerpt')
  const before = await inPage('document.querySelector("[data-testid=writing-article]").innerText')
  await tap('查看原文 ' + title)
  await contains('.ip-attachment .story', title)
  await tap('回到写作')
  await contains(article, marker)
  assert.equal(await inPage('document.querySelector("[data-testid=writing-article]").innerText'), before)
  assert.equal(readFileSync(file,'utf8'), original)
  step('Only one confirmed excerpt arrived. Source lookup kept the original draft and excluded personal notes')

  await project('书桌')
  await expectPage('书桌项目还没有收藏')
  await input('来源项目', 'today')
  await tap('返回来源项目')
  await contains('.saved-desk', note)
  await active('今天')
  await project('书桌')
  await expectPage('书桌项目还没有收藏')
  const share = async approve => {
    const before = dialogs.length
    decisions.push(opts => {
      assert.ok(opts.message.includes('关联这些项目'))
      for (const label of ['今天','书桌','复制收藏、笔记、素材','解除关联','不会写回']) assert.ok(opts.detail.includes(label),label)
      return approve
    })
    await tap('关联资料与书桌')
    await check('!!document.querySelector(".reader-actions-trigger:enabled") && !document.querySelector(".reader-wait")', 'scope change')
    assert.equal(dialogs.length, before+1)
    assert.equal(dialogs.at(-1).allow,approve)
    if (approve) {
      await contains('.saved-desk h1','已关联书桌')
      await contains('.saved-desk',note)
      assert.equal(await inPage('document.querySelectorAll(".saved-desk .memo").length'),1)
    } else await expectPage('书桌项目还没有收藏')
  }
  const unlink = async () => {
    decisions.push(opts=>opts.message.includes('解除本组合集') && opts.detail.includes('不会写回'))
    await tap('解除合集关联')
    await expectPage('书桌项目还没有收藏')
  }
  await share(false)
  await share(true)
  if (process.env.PROJECT_APP_EVIDENCE) await snap('linked-desk')
  await unlink()
  await share(true)
  await project('今天')
  await expectPage('已关联书桌')
  await tap('阅读工具')
  await click('.reader-actions [data-mm-label="我的书桌"]',inPage)
  await contains('.saved-desk',note)
  await project('书桌')
  await contains('.saved-desk',note)
  await unlink()
  await project('今天')
  await contains('.saved-desk h1','今天的书桌')
  await contains('.saved-desk',note)
  step('Scoped desks restored the private note after cancellation, link, re-link and unlink')
}
