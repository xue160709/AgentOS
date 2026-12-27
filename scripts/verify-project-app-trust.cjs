// Run with Electron. Only synthetic data and a temporary profile are used.
const { app, BrowserWindow } = require('electron')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const base = mkdtempSync(join(require('node:os').tmpdir(), 'trust-ui-'))
app.setPath('userData', base)
const bundle = join(base, 'dialog.cjs')
require('esbuild').buildSync({ entryPoints: ['electron/project-app/trust-dialog.ts'], bundle: true, platform: 'node', external: ['electron'], outfile: bundle })
const { reviewTrust } = require(bundle)
const pause = ms => new Promise(r => setTimeout(r, ms))
app.whenReady().then(async () => {
  const parent = new BrowserWindow({ width: 720, height: 480 })
  const item = { name: '情报中心 2.0.0', node: true, permissions: ['启动完整 Node.js 后端'], approvals: [],
    warning: '完整 Node.js 后端拥有你的系统权限，可绕过项目限制读写其他目录、联网和启动进程。停止应用无法撤销已执行的操作。仅信任你检查过的代码。',
    detail: '本地来源 /example/' + 'a'.repeat(300), dependencies: '新增 client/example@1.0.0\n'.repeat(300) + '<img src=x>' }
  for (const action of ['allow', 'escape', 'cancel', 'close']) {
    const result = reviewTrust(parent, '信任项目中的 2 个应用？（含完整 Node.js）', [item,
      { ...item, name: '写作 2.0.0', approvals: ['允许访问 https://example.org'] }], true)
    const modal = parent.getChildWindows()[0]
    const shown = new Promise(resolve => modal.once('show', () => resolve([modal.isModal(), modal.getTitle()])))
    const js = code => modal.webContents.executeJavaScript(code)
    for (let i=0; i<100 && (!modal.isVisible() || !await js('document.querySelectorAll("section").length===2')); i++) await pause(40)
    assert.deepEqual(await shown,[true,'AgentOS · 项目应用授权'])
    await pause(220)
    assert.ok(await js('document.activeElement.id==="cancel" && document.querySelector("#allow").disabled && !document.querySelector("img")'))
    if (action === 'allow') {
      writeFileSync(join(base,'short.png'),(await modal.webContents.capturePage()).toPNG())
      await js('document.querySelector("summary").click();document.querySelector("main").scrollTop=5200')
      await pause(100)
      assert.ok(await js('document.querySelector("main").scrollTop>5000 && [...document.querySelectorAll("button")].every(b=>{const r=b.getBoundingClientRect();return r.bottom<=innerHeight && document.elementFromPoint(r.x+10,r.y+10)===b})'))
      writeFileSync(join(base,'long.png'),(await modal.webContents.capturePage()).toPNG())
      assert.ok(await js('document.querySelector("#next").click();document.activeElement.tagName==="INPUT"'))
      await js('document.querySelector("input").click();document.querySelector("#allow").click()').catch(()=>{})
    } else if (action === 'close') modal.close()
    else if (action === 'escape') modal.webContents.sendInputEvent({ type:'keyDown',keyCode:'Escape' })
    else await js('document.querySelector("#cancel").click()').catch(()=>{})
    assert.equal(await Promise.race([result,pause(3000).then(()=>null)]),action==='allow')
  }
  console.log('PASS',base)
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
