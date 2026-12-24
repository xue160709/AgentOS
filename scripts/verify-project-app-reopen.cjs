// Launch a second Electron process with the detached fixture profile. No model calls.
const { run } = require('./project-app/window.cjs')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
assert.ok(process.env.PROJECT_APP_REOPEN, 'Requires an existing isolated project-app-window-* test profile')
const group = process.env.PROJECT_APP_REOPEN_KIND || 'hand'
const cases = {
  full: [['运行日历','日报交付 · 缺报'],['日报','上次读到哪里了'],['写作','本地编辑器已核对。']],
  hand: [['运行日历','尚未交付 · 技术日报'],['日报原稿','上次读到哪里了'],['写作书桌','今天的修改已经过本地检查。']],
  neon: [['阳台植物浇水','薄荷'],['厨房库存','山药'],['读书摘录卡片','从脚边的小路开始。']],
}
run(async () => {}, async ({ main, base, workspace, js, inPage, click, snap, project, wait, expectPage, dialogs, output, write, nativeTheme })=>{
  const expected = cases[group]
  const state = await workspace()
  assert.ok(state.projects.length>=expected.length)
  await wait(()=>js('!!document.querySelector(".app-project-name")'),'sidebar')
  const result = []
  // capturePage excludes the desktop behind macOS vibrancy. Use a neutral window backdrop for screenshots.
  if (process.platform==='darwin') main.setVibrancy(null)
  main.setBackgroundColor('#f4f4f4')
  for (const [name, text] of expected) {
    const item = state.projects.find(p=>p.name===name)
    assert.ok(item?.space?.home?.enabled)
    await project(name)
    await expectPage(text)
    assert.ok(await js('!!document.querySelector(".project-app-home .project-app-native")'))
    assert.ok(await js('!document.querySelector(".project-app-home :is(iframe,webview,object,embed)")'))
    assert.equal(await js('!!document.querySelector("#chat-input")'),false)
    assert.ok(await inPage('document.body.scrollWidth<=document.documentElement.clientWidth'))
    const page = await inPage('document.body.innerText')
    if (group==='neon') assert.equal(await inPage('!!document.querySelector("main > header button")'), false)
    if (name==='阳台植物浇水') assert.match(page,/累计浇水\s+1 次/)
    if (name==='厨房库存') {
      assert.match(page,/总计 1 份/)
      assert.match(page,/山药\s+冷藏 · 剩余 1 份 · 快用完/)
    }
    if (name==='读书摘录卡片') assert.match(page,/取消重点/)
    if (group==='hand' && name==='运行日历') {
      assert.equal(item.path,join(fs.realpathSync(base),'附加资料'))
      assert.equal(item.space.home.root,join(fs.realpathSync(base),'hand/calendar/.agentos'))
      assert.deepEqual(new Set(state.threads.filter(t=>t.projectId===item.id).map(t=>t.chatState.cwd)),new Set(item.space.folders.map(f=>f.path)))
      assert.match(page,/2026-12-21/)
    }
    if (group==='full' && name==='写作') {
      await expectPage('今天收到了 143 份材料')
      const drafts = '[data-mm-label=我的草稿]'
      if (await inPage('document.querySelector("[data-mm-label=我的草稿]")?.ariaExpanded==="false"')) await click(drafts,inPage)
      await expectPage('保留我的修订')
      await expectPage('一份独立草稿')
      await click('[data-mm-label=保留我的修订]',inPage)
      await expectPage('暂存于编辑器的版本。')
      await snap('冲突副本重启')
      await click('[data-mm-label=一份独立草稿]',inPage)
      await expectPage('来自应用的新稿件。')
      await click('[data-mm-label="01 回到那一页"]',inPage)
      await expectPage(text)
    }
    nativeTheme.themeSource='light'
    main.setBackgroundColor('#f4f4f4')
    await snap(name)
    nativeTheme.themeSource='dark'
    main.setBackgroundColor('#202020')
    await snap(name+'-dark')
    nativeTheme.themeSource='light'
    main.setBackgroundColor('#f4f4f4')
    main.setContentSize(895,735)
    await wait(()=>inPage('document.documentElement.clientWidth<750'),'narrow inPage')
    assert.ok(await inPage('document.body.scrollWidth<=document.documentElement.clientWidth'),'wide content '+name)
    await snap(name+'-compact')
    main.setContentSize(1280,840)
    if (group==='full' && name==='日报') {
      await click('[data-mm-label=我的书桌]',inPage)
      await expectPage('已对照两版判断。')
      await snap('书桌重启')
      await click('[data-reader-back]',inPage)
      await expectPage(text)
    }
    result.push({name, matched:text, appId:item.space.home.appId, text:page.slice(0,650)})
  }
  assert.deepEqual(dialogs,[],'identical versions should retain the original approval')
  write(join(output,'reopen.json'),result)
})
