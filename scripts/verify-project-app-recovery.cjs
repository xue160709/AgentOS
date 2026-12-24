// Delay the first recovery request at Electron's IPC boundary. The disk service,
// navigation, editor, new chat and all subsequent deliveries are production code.
const fs = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { ipcMain } = require('electron')
const { run } = require('./project-app/window.cjs')
assert.ok(!process.env.PROJECT_APP_REOPEN)
let folder, release, blocked = false, ready = false
const writes = [], closed = []
const gate = new Promise(resolve => { release = resolve })
const register = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (name,fn) => {
  if (name !== 'desktop:project-app') return register(name,fn)
  return register(name, async (event, command) => {
    if (command.op === 'call' && command.method === 'writing.call' && command.args?.[0] === 'saveDraft') {
      const text = command.args[1][1]?.text || ''
      if (text.includes('快速修改甲') && !blocked) { blocked = true; await gate }
      const reply = await fn(event,command)
      if (reply.ok) writes.push(text)
      return reply
    }
    if (command.op === 'close') closed.push(writes.length)
    return fn(event,command)
  })
}
run(async({base,profile,write})=>{
  folder = join(fs.realpathSync(base),'writing')
  fs.cpSync(join(process.env.PROJECT_APP_FIXTURES,'writing'),folder,{recursive:true})
  const entry=join(folder,'.agentos','client','App.tsx')
  assert.equal(fs.readFileSync(entry,'utf8'),fs.readFileSync(join(__dirname,'..','examples','project-apps','writing','client','App.tsx'),'utf8'))
  write(join(profile,'desktop-preferences.json'),{locale:'zh'})
},async({allow,create,project,by,click,inPage,expectPage,js,snap,wait,pause,step,dialogs})=>{
  const file=join(folder,'drafts','01 回到那一页.md')
  const original=fs.readFileSync(file,'utf8')
  allow('允许此版本',folder)
  await create('写作',[folder],'import',folder)
  await expectPage('资料库')
  await click('.wr-file[data-mm-label="01 回到那一页"]',inPage)
  await expectPage('上午九点')
  const input = text => inPage(`(()=>{
    const body=document.querySelector('[data-testid="writing-article"]')
    body.focus()
    const sel=document.getSelection()
    const range=document.createRange()
    range.selectNodeContents(body.querySelector("p"))
    range.collapse(false)
    sel.removeAllRanges()
    sel.addRange(range)
    return document.execCommand('insertText',false,${JSON.stringify(text)})
  })()`)
  assert.ok(await input('快速修改甲'))
  await wait(()=>blocked,'first recovery draft intercepted')
  assert.ok(await input('乙'))
  await expectPage('快速修改甲乙')
  assert.ok(await input('丙'))
  await project('写作',by('project-new-chat'))
  await wait(()=>js('document.activeElement?.id==="chat-input" && !document.querySelector(".project-app-native")'),'new conversation')
  assert.equal(closed.length,0,'the last edit must be flushed before teardown')
  assert.deepEqual(writes,[])
  const reopen=project('写作').then(()=>{ready=true})
  await pause(170)
  assert.ok(!await js('document.querySelector(".project-app-native")!==null'),'must wait for prior recovery')
  release()
  await reopen
  assert.equal(ready,true)
  await expectPage('快速修改甲乙丙')
  await expectPage('已恢复')
  await snap('recovered')
  assert.equal(writes.length,2)
  assert.ok(writes[0].includes('快速修改甲')&&!writes[0].includes('快速修改甲乙'))
  assert.ok(writes[1].includes('快速修改甲乙丙'))
  assert.deepEqual(closed,[2])
  assert.equal(fs.readFileSync(file,'utf8'),original)
  assert.equal(dialogs.length,1)
  step('Restored the latest recovery draft, original unchanged')
})
