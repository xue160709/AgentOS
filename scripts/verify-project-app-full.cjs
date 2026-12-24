// Full host component smoke. Fresh copies of synthetic materials only, no external services.
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { join, resolve } = require('node:path')
const { createHash } = require('node:crypto')
const { clipboard, dialog } = require('electron')
const { run } = require('./project-app/window.cjs')
assert.ok(!process.env.PROJECT_APP_REOPEN)
const input=resolve(process.env.PROJECT_APP_FIXTURES)
const scope=process.env.PROJECT_APP_SCOPE||'calendar,reports,writing'
const actions=process.env.PROJECT_APP_EXERCISE==='1'
const examples=[
  ['calendar','运行日历','.runbook',['reading']],
  ['reports','日报','.library-directions',['reading']],
  ['writing','写作','[data-testid=writing-article]',['reading','writing']],
]
const cases=examples.filter(([id])=>scope.split(',').includes(id))
const folders={}
let shelf,baseRoot
function digest(root) {
  const hash=createHash('sha256')
  function traverse(dir) {
    for (const file of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
      const absolute=join(dir,file.name)
      if(file.isDirectory()) traverse(absolute)
      else { assert.ok(file.isFile()); hash.update(absolute.slice(root.length)); hash.update(fs.readFileSync(absolute)) }
    }
  }
  traverse(root)
  return hash.digest('hex')
}
const marker='本地编辑器已核对。'
run(async ({base,profile,write})=>{
  baseRoot=fs.realpathSync(base)
  write(join(profile,'desktop-preferences.json'), {locale:'zh'})
  clipboard.write=value=>{shelf=value}
  dialog.showSaveDialog=async (_window,options)=>{
    if (options.filters?.some(f=>f.extensions.includes('md'))) {
      return { canceled:false,filePath:join(baseRoot,'我的书桌.md') }
    }
    assert.ok(/pdf/i.test(JSON.stringify(options)))
    return { canceled:false,filePath:join(baseRoot,'稿件.pdf') }
  }
  for(const [slug,name,,permissions] of cases) {
    const folder=join(baseRoot,slug)
    const dir=join(folder,'.agentos')
    fs.cpSync(join(input,slug),folder,{recursive:true})
    for (const file of ['agentos.json','client/App.tsx']) assert.deepEqual(
      fs.readFileSync(join(dir,file)),fs.readFileSync(join(__dirname,'..','examples','project-apps',slug,file)))
    const manifest=JSON.parse(fs.readFileSync(join(dir,'agentos.json')))
    assert.deepEqual(manifest.permissions,permissions)
    assert.equal(manifest.name,name)
    assert.ok(!fs.existsSync(join(dir,'server')))
    folders[slug]={folder,hash:digest(folder)}
  }
},async env=>{
  const {main,inPage,js,create,workspace,wait,step,snap,allow,expectPage,click,fill,pause,nativeTheme}=env
  if (process.platform==='darwin') main.setVibrancy(null)
  main.setBackgroundColor('#f4f4f4')
  main.setContentSize(1480,940)
  const see=selector=>wait(()=>inPage('!!document.querySelector('+JSON.stringify(selector)+')'),selector,17000)
  const tap=(s,n=0)=>click(s,inPage,n)
  const mm=label=>'[data-mm-label="'+label+'"]'
  const shown=async title=>{
    await pause(380)
    step('Read',title,(await inPage('document.body.innerText')).slice(0,650))
    await snap(title)
  }
  for(const [slug,name,selector] of cases) {
    const {folder}=folders[slug]
    allow('允许此版本',folder)
    await create(name,[folder],'import',folder)
    await see(selector)
    await shown(slug)
    assert.equal(await js('document.querySelector(".project-app-native").dataset.content'),slug)
    assert.ok(await js('document.querySelector('+JSON.stringify('.project-app-native '+selector)+').ownerDocument===document'))
    assert.equal(await inPage('!!document.querySelector(`iframe,webview,object,embed,[aria-label="返回"],[aria-label="前进"],[aria-label="刷新"],[aria-label="返回上一篇记录"],[aria-label="前进至下一篇记录"]`)'),false)
    assert.equal(await js('!!document.querySelector("#chat-input,#btn-back,#btn-forward,[data-testid=runtime-preview-refresh]")'),false)
    if (actions) {
      const exercise = require('./project-app/'+slug+'-checks.cjs')
      await exercise({...env,scope,folder,baseRoot,marker,see,tap,mm,shown,getCopy:()=>shelf})
    }
    if(slug!=='writing') assert.equal(digest(folder),folders[slug].hash,'read-only '+name)
    nativeTheme.themeSource='dark'
    main.setBackgroundColor('#202020')
    await snap(slug+'-dark')
    nativeTheme.themeSource='light'
    main.setBackgroundColor('#f4f4f4')
    main.setContentSize(895,745)
    await pause(260)
    await snap(slug+'-narrow')
    assert.ok(await inPage('document.body.scrollWidth<=document.documentElement.clientWidth+1'),'horizontal layout '+name)
    main.setContentSize(1480,940)
  }
  const state=await workspace()
  assert.equal(state.projects.length,cases.length)
  assert.equal(state.threads.length,0)
})
