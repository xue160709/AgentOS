// node examples/project-apps/prepare.mjs <fixtures> --basic
// PROJECT_APP_FIXTURES=<fixtures> node_modules/.bin/electron scripts/verify-project-app-window.cjs
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const assert = require('node:assert/strict')
const fixture = resolve(process.env.PROJECT_APP_FIXTURES)
const { run } = require('./project-app/window.cjs')
let hand, extra
run(async ({ base, profile, write }) => {
  hand = join(fs.realpathSync.native(base), 'hand')
  extra = join(fs.realpathSync.native(base), '附加资料')
  fs.mkdirSync(extra)
  for (const name of ['calendar','reports','writing']) {
    const input = join(fixture, name)
    assert.equal(JSON.parse(fs.readFileSync(join(input, '.agentos', 'pages', 'home', 'agentos.json'))).id, 'example.' + name)
    fs.cpSync(input, join(hand, name), { recursive: true })
  }
  for (const path of [extra, join(hand,'calendar')]) {
    fs.mkdirSync(join(path,'docs'))
    fs.writeFileSync(join(path,'docs','note.md'), path===extra ? '第二个目录' : '第一个目录')
  }
  write(join(profile, 'desktop-preferences.json'), { locale:'zh', hideDockIcon:false })
}, async env => {
  const { main, js, inPage, by, wait, click, fill, textClick, pause, snap, expectPage, project, create, workspace, allow,
    nativeTheme, output, write, step, decisions, dialogs } = env
  const grant = name => decisions.push(({ message, detail }) => {
    // A bundled home can be reviewed both as project home and discovered page.
    const count = message === '信任项目中的 2 个应用？' ? 2 : message === '允许此版本的项目应用运行？' ? 1 : 0
    const source = '本地来源 ' + join(hand, name, '.agentos', 'pages', 'home') + '\n'
    return count > 0 && detail.split('本地来源 ').length === count + 1 && detail.split(source).length === count + 1
  })
  const calendar = join(hand,'calendar')
  grant('calendar')
  await create('运行日历', [calendar,extra], 'import', join(calendar,'.agentos','pages','home'), '01-create')
  await expectPage('143')
  assert.ok(await inPage('document.body.innerText.includes("4 / 4")'))
  assert.ok(await js('!document.querySelector("#chat-input")'))
  assert.equal(await js('document.querySelector(".project-app-native main").ownerDocument===document'),true)
  assert.equal(await js('!!document.querySelector(".project-app-home iframe,.project-app-home webview")'),false)
  await snap('02-calendar')
  await click('#btn-sidebar-search')
  await wait(() => js('!!document.querySelector("#app-search-input")'), 'global search opens')
  await js('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))')
  await wait(() => js('!document.querySelector("#app-search-input")'), 'global search closes')
  // Check the native drag region independently from DOM hit testing.
  const chrome = () => js(`(() => {
    const workspace = document.querySelector('.app-workspace:has(.project-app-home)')
    const strip = getComputedStyle(workspace, '::before')
    const toggle = document.querySelector('#btn-toggle-sidebar')
    const bounds = toggle.getBoundingClientRect()
    return {
      drag: strip.webkitAppRegion,
      overlay: document.documentElement.dataset.windowsTitlebarOverlay === 'true',
      contentDrag: getComputedStyle(document.querySelector('.project-app-home'), '::before').webkitAppRegion,
      sidebarDrag: getComputedStyle(document.querySelector('.app-sidebar')).webkitAppRegion,
      top: document.querySelector('.project-app-home').getBoundingClientRect().top,
      clear: workspace.getBoundingClientRect().left + parseFloat(strip.marginLeft) >= bounds.right,
      toggle: getComputedStyle(toggle).webkitAppRegion,
    }
  })()`)
  for (const [index, collapsed] of [false, true, false].entries()) {
    if (index) await click('#btn-toggle-sidebar')
    await js('Promise.all(document.querySelector(".app-sidebar").getAnimations().map(a => a.finished)).then(() => true)')
    await wait(() => js('document.querySelector(".app-sidebar").offsetWidth ' + (collapsed ? '=== 0' : '> 0')), 'sidebar width')
    const state = await chrome()
    if (collapsed || state.overlay) {
      assert.equal(state.drag, 'drag')
      assert.ok(state.top >= 40 && state.clear, JSON.stringify(state))
    } else {
      assert.equal(state.sidebarDrag, 'drag')
      assert.equal(state.contentDrag, 'drag')
      assert.equal(state.top, 0, JSON.stringify(state))
    }
    assert.equal(state.toggle, 'no-drag')
    if (!collapsed) {
      const buttons = await js(`[...document.querySelectorAll('.sidebar-shortcuts > button')].map(button => {
        const r = button.getBoundingClientRect()
        return { top: r.top, hit: button.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2)) }
      })`)
      assert.equal(buttons.length, 4)
      const search = await js(`(() => {
        const button = document.querySelector('#btn-sidebar-search')
        const r = button.getBoundingClientRect()
        const toggle = document.querySelector('#btn-toggle-sidebar').getBoundingClientRect()
        return {
          gap: document.querySelector('.app-sidebar').getBoundingClientRect().right - r.right,
          aligned: Math.abs(r.top + r.height/2 - toggle.top - toggle.height/2) < 1,
          hit: button.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2)),
          region: getComputedStyle(button).webkitAppRegion
        }
      })()`)
      assert.ok(search.gap >= 3 && search.gap <= 8 && search.aligned && search.hit && search.region === 'no-drag', JSON.stringify(search))
      assert.ok(buttons.every(button => button.hit && button.top === buttons[0].top))
    }
  }
  await click('button[aria-label^="2026-12-21"]',inPage)
  await expectPage('尚未交付 · 技术日报')
  for (const text of ['242','44','3 / 4']) await expectPage(text)
  await snap('03-calendar-day')
  await fill('select[aria-label="月份"]','2026-11',inPage)
  await expectPage('2026-11-30')
  await snap('04-calendar-month')
  await fill('select[aria-label="月份"]','2026-12',inPage)
  await expectPage('2026-12-24')
  await click('button[aria-label^="2026-12-21"]',inPage)
  await pause(200)
  await click(by('project-new-chat'))
  await wait(() => js('!!document.querySelector("#chat-input") && !document.querySelector(".project-app-home")'), 'empty chat')
  await pause(320)
  assert.ok(await js('document.activeElement?.id==="chat-input"'), 'empty chat auto focus')
  await snap('05-blank-chat')
  const first = await workspace()
  const original = first.projects.find(p=>p.name==='运行日历')
  assert.equal(original.space.folders.length,2)
  assert.equal(first.threads.find(t=>t.projectId===original.id)?.chatState.cwd, calendar)
  await project('运行日历')
  await expectPage('2026-12-21')
  await expectPage('尚未交付 · 技术日报')
  grant('reports')
  await create('日报原稿', [join(hand,'reports')], 'import', join(hand,'reports','.agentos','pages','home'))
  await expectPage('上次读到哪里了')
  await snap('06-reports')
  await fill('input[aria-label="筛选原稿"]','日历',inPage)
  await expectPage('一张日历就够了')
  await textClick('源码')
  await wait(() => inPage('!!document.querySelector("article pre")'), 'source')
  await snap('07-reports-source')
  await fill('input[aria-label="筛选原稿"]','',inPage)
  await fill('select[aria-label="原稿栏目"]','技术日报',inPage)
  await expectPage('存盘前的最后一次比对')
  await textClick('阅读')
  nativeTheme.themeSource = 'dark'
  await snap('08-reports-dark')
  main.setContentSize(890,740)
  await snap('09-reports-narrow')
  assert.ok(await inPage('document.documentElement.scrollWidth<=document.documentElement.clientWidth'))
  main.setContentSize(1280,840)
  nativeTheme.themeSource = 'light'
  grant('writing')
  const writing = join(hand,'writing')
  await create('写作书桌', [writing], 'import', join(writing,'.agentos','pages','home'))
  await expectPage('01 回到那一页.md')
  await wait(() => inPage('!!document.querySelector("article")'),'reader')
  await snap('10-writing')
  await textClick('编辑')
  const file = join(writing,'drafts','01 回到那一页.md')
  const old = fs.readFileSync(file,'utf8')
  const changed = old + '\n\n今天的修改已经过本地检查。'
  await fill('textarea',changed,inPage)
  await click('button.item', inPage, 1)
  await expectPage('还有未保存的修改')
  await snap('11-writing-confirm')
  await textClick('继续编辑')
  decisions.push(() => false)
  await textClick('保存')
  await wait(() => dialogs.some(d => !d.allow && d.prompt.includes('替换文件')), 'write declined')
  assert.equal(fs.readFileSync(file,'utf8'), old)
  allow('替换文件',file)
  await textClick('保存')
  await wait(() => fs.readFileSync(file,'utf8')===changed, 'saved to disk')
  await snap('12-writing-saved')
  step('Hand-written pages ok')
  await project('运行日历')
  await expectPage('尚未交付 · 技术日报')
  await project('运行日历',by('project-menu'))
  await click(by('project-settings-open'))
  await click(by('project-primary'))
  grant('calendar')
  await click(by('project-save'))
  await wait(async ()=>(await workspace()).projects.find(p=>p.id===original.id).path===extra,'changed primary')
  await expectPage('尚未交付 · 技术日报')
  const latest = await workspace()
  const updated = latest.projects.find(p=>p.id===original.id)
  assert.equal(updated.space.home.root,join(calendar,'.agentos','pages','home'))
  assert.equal(updated.space.folders[1].id,original.space.folders[0].id)
  assert.equal(latest.threads.find(t=>t.projectId===original.id).chatState.cwd,calendar)
  await project('运行日历',by('project-new-chat'))
  await wait(async ()=>(await workspace()).threads.some(t=>t.projectId===original.id && t.chatState.cwd===extra),'new cwd')
  await project('运行日历')
  await expectPage('尚未交付 · 技术日报')
  await snap('13-new-primary')
  main.webContents.reload()
  await wait(() => js('!!document.querySelector(".app-project-select")'), 'shell reload')
  await project('运行日历')
  await expectPage('尚未交付 · 技术日报')
  await snap('14-reload')
  await project('写作书桌')
  await expectPage('今天的修改已经过本地检查。')
  write(join(output,'hand.json'), { hand, extra, checks:['install','sqlite','permissions','calendar','source','search','dark','narrow','editor','conflict','write','navigation','multi-folder','reload'] })
})
