// Re-import the six shipped examples into a single empty AgentOS profile.
// The UI directory picker is automated. The original input must remain unchanged.
const { join, resolve } = require('node:path')
const { readFileSync, cpSync, existsSync, realpathSync } = require('node:fs')
const assert = require('node:assert/strict')
const { run } = require('./project-app/window.cjs')
assert.ok(!process.env.PROJECT_APP_REOPEN)
const source = resolve(process.env.PROJECT_APP_FIXTURES)
const pages = [
  ['quotes', '收藏摘录', []], ['pantry','入库',[]], ['watering','添加植物',[]],
  ['writing','资料库',['reading','writing']],
  ['reports','各栏最新',['reading']], ['calendar','四报交付',['reading']],
]
const ready = []
run(async ({base,profile,write})=>{
  write(join(profile,'desktop-preferences.json'), {locale:'zh'})
  for (const [id,marker,permissions] of pages) {
    const from = join(source,id)
    const folder=join(realpathSync(base),'examples',id)
    cpSync(from,folder,{recursive:true})
    const src=join(folder,'.agentos')
    const manifest=JSON.parse(readFileSync(join(src,'agentos.json'),'utf8'))
    assert.deepEqual(manifest.permissions,permissions)
    assert.ok(!existsSync(join(src,'server')))
    for (const file of ['client/App.tsx','agentos.json']) assert.deepEqual(
      readFileSync(join(src,file)),readFileSync(join(__dirname,'..','examples','project-apps',id,file)))
    ready.push({id,name:manifest.name,folder,marker,permissions})
  }
},async({main,allow,create,expectPage,project,workspace,dialogs,js,snap,inPage,step,click,fill,textClick})=>{
  if(process.platform==='darwin') main.setVibrancy(null)
  main.setBackgroundColor('#f4f4f4')
  main.setContentSize(1410,960)
  for(const {id,name,folder,marker,permissions} of ready) {
    allow('允许此版本',folder)
    await create(name,[folder],'import',folder)
    await expectPage(marker,30000)
    assert.equal(await js('!!document.querySelector("#chat-input,#btn-back,#btn-forward,[data-testid=runtime-preview-refresh]")'),false)
    assert.equal(await js('!!document.querySelector(".project-app-home :is(iframe, webview, embed, object)")'), false)
    assert.equal(await js('document.querySelector(".project-app-native").ownerDocument === document'), true)
    if (!permissions.length) {
      assert.equal(await inPage('!!document.querySelector("main > header button")'), false)
      assert.equal(await inPage('document.querySelector("main > footer button")?.textContent.trim()'), '刷新')
    }
    step('Imported',id)
  }
  assert.equal((await workspace()).threads.length,0)
  assert.equal((await workspace()).projects.length,6)
  await click('.run-grid button[aria-label^="2026-12-21"]',inPage)
  await expectPage('日报交付 · 缺报')
  await snap('six-projects')
  await project('读书摘录卡片')
  await expectPage('收藏摘录')
  for (const text of ['从脚边的小路开始。','先走第一步。']) {
    await fill('input[aria-label="摘录内容"]',text,inPage)
    await textClick('收藏摘录')
    await expectPage(text)
    if(text.startsWith('从')) await textClick('标为重点')
  }
  await textClick('仅看重点')
  await expectPage('重点摘录（1）')
  assert.ok(await inPage('document.body.innerText.includes("从脚边的小路开始。")&&!document.body.innerText.includes("先走第一步。")'))
  await snap('filtered-quotes')
  await project('运行日历')
  await expectPage('日报交付 · 缺报')
  assert.equal((await workspace()).threads.length,0)
  assert.deepEqual(dialogs.map(d=>d.allow),Array(6).fill(true))
})
