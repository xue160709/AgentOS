// Drive actual standalone window and release lifecycle; use deliberate offline TSX edits
// so this suite can be repeated without a model account.
const fs = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { run } = require('./project-app/window.cjs')
const name = '实验书架'
let folder
run(async ({ base }) => {
  folder = join(fs.realpathSync(base), name)
  fs.mkdirSync(folder)
  fs.writeFileSync(join(folder, 'readme.md'),'独立会话见证')
}, async env => {
  const { main, js, inPage, by, click, textClick, expectPage, project, create, workspace, develop, pause, snap, step, wait, allow, BrowserWindow } = env
  await create(name, [folder], 'create', undefined, '01-create-app')
  await expectPage('在项目菜单中选择')
  await snap('02-template')
  const entry = join(folder,'.agentos','client','App.tsx')
  const receipt = () => JSON.parse(fs.readFileSync(join(folder,'.agentos','.agentos-build.json'),'utf8'))
  const current = async () => {
    await wait(() => !!develop(), 'developer window', 10000)
    const editor = develop()
    const act = code => js(code, editor)
    await wait(() => act('!!document.querySelector("[data-testid=project-app-finish]")'), 'finish button')
    return { editor, act }
  }
  const open = async () => {
    // The macOS desktop may have another foreground application. Exercise
    // the actual menu in this window without waiting for global activation.
    main.webContents.focus()
    await js('document.querySelector("[data-testid=project-menu]")?.focus()')
    await pause(220)
    await project(name, by('project-menu'))
    assert.ok(await js('!!document.querySelector("[role=menu] [data-testid=project-develop]")'), 'project menu with developer action')
    await click(by('project-develop'))
    return current()
  }
  const finish = async ({ editor, act }) => {
    await click(by('project-app-finish'), act)
    await wait(() => editor.isDestroyed() || !editor.isVisible(), 'developer closed')
    await pause(240)
  }
  const settings = async op => {
    await project(name,by('project-menu'))
    await click(by('project-settings-open'))
    await click('details[data-testid=project-actions] summary')
    await click(by('project-'+op))
    await wait(()=>js('!!document.querySelector("[data-testid=project-settings] [role=status]")'),'settings action '+op)
    await textClick('取消',js)
  }
  const builder = await current()
  await snap('03-developer',builder.editor)
  const same = await open()
  assert.equal(builder.editor.id, same.editor.id)
  assert.equal(BrowserWindow.getAllWindows().filter(w=>w.webContents.getURL().includes('runtime-development')).length,1)
  const code = title => [
    "import { useState } from 'react'",
    "import { Page, Button, Text } from '@agentos/ui'",
    "export default function App() { const [n, setN] = useState(0); return <Page title='" + title + "'><Text>已读 {n} 本</Text><Button onClick={()=>setN(n+1)}>读完一本</Button></Page> }",
  ].join('\n')
  fs.writeFileSync(entry, code('周末阅读'))
  allow('允许此版本',folder)
  await finish(builder)
  await expectPage('周末阅读')
  await textClick('读完一本')
  await expectPage('已读 1 本')
  await wait(()=>receipt().phase==='ready','first visible release receipt')
  const first = receipt()
  assert.ok(first.ok && first.revision)
  await snap('04-published')
  assert.equal((await workspace()).threads.length,0,'developer does not create chat')
  const bad = await open()
  const broken = code('类型有错')+'\nconst n: number = false'
  fs.writeFileSync(entry, broken)
  await finish(bad)
  await wait(()=>js('document.body.innerText.includes("TS2322")'), 'show diagnostics',20000)
  await expectPage('已读 1 本')
  assert.equal(fs.readFileSync(entry,'utf8'),broken)
  assert.equal(receipt().phase,'build')
  assert.equal(receipt().ok,false)
  assert.match(receipt().message,/TS2322/)
  await snap('05-retained')
  const fix = await open()
  fs.writeFileSync(entry,code('阅读记录'))
  allow('允许此版本',folder)
  await finish(fix)
  await expectPage('阅读记录')
  await wait(()=>receipt().phase==='ready','fixed visible release receipt')
  assert.equal(receipt().ok,true)
  assert.notEqual(receipt().revision,first.revision)
  await snap('06-fixed')
  await settings('rollback')
  await expectPage('周末阅读')
  assert.equal(fs.readFileSync(entry,'utf8'),code('阅读记录'))
  await snap('07-rollback')
  await settings('update')
  await expectPage('阅读记录')
  await settings('stop')
  await wait(()=>js('document.body.innerText.includes("重新启用")'), 'stop')
  await textClick('重新启用',js)
  await expectPage('阅读记录')
  await settings('revoke')
  await wait(()=>js('document.body.innerText.includes("重新启用")'), 'revoke')
  await snap('08-revoked')
  allow('允许此版本',folder)
  await textClick('重新启用',js)
  await expectPage('阅读记录')
  assert.ok(await inPage('!!document.querySelector("button")'))
  step('Publish, repair, rollback, revoke, resume OK')
})
