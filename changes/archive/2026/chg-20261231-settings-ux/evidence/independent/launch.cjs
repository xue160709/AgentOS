const {join} = require('node:path')
const fs=require('node:fs'), {spawnSync,execFileSync}=require('node:child_process')
const {pathToFileURL}=require('node:url')
const {setTimeout:pause}=require('node:timers/promises')
const assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const build='/private/tmp/agentos-settings-verify.vK7R2A/release2'
const name=process.argv[2], test=process.argv[3]
assert.match(name,/^[a-z0-9-]+$/)
assert.match(test,/^(primary|compact|empty-mcp|empty-agent)$/)
const out=join(__dirname,name), base=join(out,'runtime'), home=join(base,'home'), profile=join(base,'profile')
const fixtureProject=test==='empty-mcp'?'海盐读书会':test==='empty-agent'?'山麓编辑部':'山海杂志'
const empty=test.startsWith('empty-')
const chosenPath=join(home,fixtureProject)
assert.ok(chosenPath.includes('/CodeX-UI-Template/')&&chosenPath.startsWith(__dirname+'/'))
const summary=(file,data)=>fs.writeFileSync(join(out,file),JSON.stringify(data,null,2))
if(!process.versions.electron){
  assert.ok(!fs.existsSync(out),'Every launch must have a fresh data directory')
  for(const dir of [home,profile,join(base,'bin'),join(base,'tmp')])fs.mkdirSync(dir,{recursive:true})
  const exec=(cmd,args)=>execFileSync(cmd,args,{cwd:build,encoding:'utf8',maxBuffer:8*1024*1024}).trim()
  const git=(...args)=>exec('git',args)
  const commit=git('rev-parse','HEAD'),tree=git('rev-parse','HEAD^{tree}')
  assert.equal(commit,'51f03ae783e49890a253d721f9e0f692ee147af8')
  assert.equal(tree,'ab16758aed78c8aa4c3be7e17c4b26410fc0df37')
  assert.equal(git('status','--porcelain'),'')
  const manifest=join(build,'../checks-02/dist.sha256')
  const manifestText=fs.readFileSync(manifest,'utf8')
  assert.ok(manifestText.includes('dist-electron/main.js')&&manifestText.includes('dist/index.html'))
  const checked=exec('shasum',['-a','256','-c',manifest])
  fs.writeFileSync(join(out,'manifest-check.log'),checked+'\n')
  assert.ok(checked.split('\n').every(s=>s.endsWith(': OK')))
  const ac='changes/active/chg-20261231-settings-ux/ExampleMapping.md'
  assert.match(fs.readFileSync(join(build,ac),'utf8'),/^revision: 1$/m)
  const sha=raw=>createHash('sha256').update(raw).digest('hex')
  const version={commit,tree,clean:true,ac,revision:1,acBlob:git('rev-parse','HEAD:'+ac),manifest,manifestSha256:sha(manifestText),files:checked.split('\n').length,started:new Date(),build,home,profile,name,test,runner:sha(fs.readFileSync(__filename)),suite:sha(fs.readFileSync(join(__dirname,'suite.cjs')))}
  assert.equal(version.acBlob,'df047441796f230f35807639e0808f3dbc57b9e7')
  version.layout=sha(fs.readFileSync(join(__dirname,'compact.cjs')))
  version.addProject=sha(fs.readFileSync(join(__dirname,'add-project.cjs')))
  summary('version.json',version)
  fs.symlinkSync(process.execPath,join(base,'bin','node'))
  fs.writeFileSync(join(profile,'cli-release-checks.json'),JSON.stringify(Object.fromEntries(
    ['claude-code','codex','deepseek-harness','antigravity'].map(k=>[k,{at:Date.now()}]))))
  if(empty){
    fs.mkdirSync(chosenPath)
    fs.writeFileSync(join(chosenPath,'虚拟项目标记.txt'),'独立验收 '+fixtureProject)
  }else{
    const now=Date.now(),p=join(home,fixtureProject)
    fs.mkdirSync(p);fs.writeFileSync(join(p,'独立核验.md'),'合成内容，取消清理后应保留。')
    fs.writeFileSync(join(profile,'chat-workspace.json'),JSON.stringify({workspaceRevision:now,activeProjectId:'islands',projects:[{id:'islands',path:p,name:fixtureProject,createdAt:now,updatedAt:now}],threads:[],sidebarPrefs:{collapsed:false,collapsedProjectIds:[],projectOrderIds:['islands']}}))
  }
  const env={HOME:home,USERPROFILE:home,CFFIXED_USER_HOME:home,TMPDIR:join(base,'tmp'),PATH:[join(base,'bin'),'/bin','/usr/bin'].join(':'),LANG:'zh_CN.UTF-8',npm_config_offline:'true'}
  const args=[__filename,name,test]
  console.log('Version validated',version.commit,version.files)
  const log=fs.openSync(join(out,'electron.log'),'a')
  const child=spawnSync(require('electron'),args,{env,cwd:base,stdio:['ignore',log,log],timeout:420000})
  fs.closeSync(log)
  const end={finished:new Date(),command:'node launch.cjs '+name+' '+test,status:child.status,signal:child.signal,error:child.error?.message,afterCommit:git('rev-parse','HEAD'),afterTree:git('rev-parse','HEAD^{tree}'),afterStatus:git('status','--porcelain')}
  summary('result.json',end)
  console.log(end,fs.readFileSync(join(out,'electron.log'),'utf8').slice(-1700))
  if(child.error)throw child.error
  assert.equal(end.afterCommit,commit)
  assert.equal(end.afterStatus,'')
  process.exit(child.status??1)
}
const {app,BrowserWindow,protocol,session,shell,globalShortcut,nativeTheme,dialog,ipcMain}=require('electron')
assert.equal(require('node:os').homedir(),home)
assert.equal(process.cwd(),base)
for(const [id,p] of Object.entries({userData:profile,sessionData:profile,home,appData:home}))app.setPath(id,p)
app.getAppPath=()=>build
app.setActivationPolicy?.('prohibited');app.dock?.hide()
app.setAsDefaultProtocolClient=()=>false;app.setLoginItemSettings=()=>{}
app.getLoginItemSettings=()=>({openAtLogin:false});globalShortcut.register=()=>false
shell.openExternal=async()=>{};shell.openPath=async()=>''
shell.showItemInFolder=()=>{}
dialog.showOpenDialog=async(parent,options)=>{
  const correct=empty&&options?.title==='选择项目文件夹'&&options.properties?.includes('openDirectory')
  const choose=correct&&control.picker==='choose'
  const event={request:control.picker,dialogTitle:options?.title,directory:!!correct,canceled:!choose}
  if(choose){
    assert.equal(fs.realpathSync(chosenPath),chosenPath)
    assert.ok(fs.statSync(chosenPath).isDirectory())
    event.selected=chosenPath
  }
  audit.picker.push(event)
  control.picker='idle'
  return {canceled:!choose,filePaths:choose?[chosenPath]:[]}
}
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('lang','zh-CN')
nativeTheme.themeSource='light'
const schemes=[{scheme:'agentos-static',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:false,stream:true}},{scheme:'agentos',privileges:{standard:true,secure:true}},{scheme:'agentos-app',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}}]
protocol.registerSchemesAsPrivileged(schemes)
protocol.registerSchemesAsPrivileged=value=>assert.deepEqual(value,schemes)
const audit={picker:[],electron:process.versions.electron,blockedRequests:0,blockedFetch:0,clearInvokes:0,errors:[],preferenceInjected:0,searchTest:[],accountWrites:0}
app.whenReady().then(()=>session.defaultSession.webRequest.onBeforeRequest({urls:['https://*/*','http://*/*','ws://*/*','wss://*/*']},(_,cb)=>{audit.blockedRequests++;cb({cancel:true})}))
globalThis.fetch=async()=>{audit.blockedFetch++;throw Error('Offline fixture')}
app.on('browser-window-created',(_,w)=>{
  w.show=w.showInactive=()=>{};w.hide();w.on('show',()=>w.hide())
  w.webContents.on('console-message',(_,l,m)=>{if(l>=3)audit.errors.push(m.slice(0,200))})
  w.webContents.on('render-process-gone',(_,x)=>audit.errors.push(x.reason))
})
const control={failOnce:false,picker:"idle"}
const register=ipcMain.handle.bind(ipcMain)
ipcMain.handle=(id,fn)=>register(id,async(e,...args)=>{
  if(id==='desktop:clear-chat-workspace-data'||id==='desktop:clear-claude-agent-settings-data'){audit.clearInvokes++;throw Error('Clear forbidden')}
  if(id==='claude-agent-settings:save')audit.accountWrites++
  if(id==='desktop-preferences:set'&&control.failOnce&&Object.hasOwn(args[0]||{},'eyeComfortMode')){
    control.failOnce=false;audit.preferenceInjected++;throw Error('Controlled offline write failure')
  }
  if(id==='desktop:test-global-web-search-provider'){
    audit.searchTest.push({provider:args[0].provider,mode:args[0].mode})
    return {ok:true,providerId:args[0].provider,providerName:'DuckDuckGo',credentialStatus:'not-required',resultCount:2,checkedAt:new Date().toISOString(),message:'offline'}
  }
  return fn(e,...args)
})
async function run(){
  await import(pathToFileURL(join(build,'dist-electron/main.js')).href)
  let win
  for(let i=0;i<600;i++){win=BrowserWindow.getAllWindows().find(w=>/index\.html/.test(w.webContents.getURL()));if(win)break;await pause(125)}
  assert.ok(win)
  const wc=win.webContents
  win.setMinimumSize(320,400);win.setContentSize(1280,820)
  nativeTheme.themeSource='light';win.setBackgroundColor('#f5f5f5')
  wc.setBackgroundThrottling(false)
  await pause(1400)
  audit.startURL=wc.getURL();audit.hidden=!win.isVisible()
  assert.ok(audit.hidden);assert.equal(audit.startURL,pathToFileURL(join(build,'dist/index.html')).href)
  wc.debugger.attach('1.3')
  await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
  const shot=async label=>{
    await pause(300)
    const img=await wc.capturePage()
    assert.ok(!img.isEmpty())
    fs.writeFileSync(join(out,label+'.png'),img.resize({width:win.getContentSize()[0]}).toPNG())
    console.log('screenshot',label)
  }
  const status=await require('./suite.cjs')({app,win,wc,shot,pause,nativeTheme,out,home,profile,name,test,audit,control,fixtureProject})
  wc.debugger.detach()
  return status
}
run().then(status=>{summary('isolation.json',audit);app.exit(status||0)}).catch(e=>{console.error(e);summary('isolation.json',audit);app.exit(1)})
