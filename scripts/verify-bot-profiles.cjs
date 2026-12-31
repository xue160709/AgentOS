// Run after `node node_modules/vite/bin/vite.js build`: node scripts/verify-bot-profiles.cjs
// BOT_EVIDENCE chooses the output directory. BOT_BUILD_ROOT may point at a staged Vite build.
// Three cold starts: create in Chinese, restore in English, start a new group in Chinese.
// Only the CLI executables and test workspace are fixtures. No remote generation.
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve, dirname } = require('node:path')
const { pathToFileURL } = require('node:url')
const { setTimeout: pause } = require('node:timers/promises')
const { spawnSync } = require('node:child_process')
const root = resolve(__dirname, '..')
const json = JSON.stringify
const write = (file, value) => fs.writeFileSync(file, json(value, null, 2))
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const models = { codex: 'gpt-5.6-luna', antigravity: 'gemini-4-neon-low' }
const cliModel = 'codex:codex:' + models.codex
const firstName = '小满'
const secondName = '阿策'
const instruction = '把访谈原话和你的推断分开，注明还缺哪些证据。'
const secondInstruction = '评估落地成本，优先指出影响上线的风险。'
const globalNote = '呈现调研结论时，先写样本量。'
const localNote = 'Studio 的访谈报告按新老用户分组。'
const conversation = 'Project discussion'
const otherConversation = 'Comparison project'
const offlineName = '叶安'
const privatePrompt = 'Compare onboarding interviews Q392'
const explicitNote = '访谈样本按首次注册时间分组。'
const suggestion = '每轮测试单独汇总访谈样本。'
const busyPrompt = 'Review the first-run survey draft'
const stopPrompt = '请稍等，我要调整范围'
const nextModel = 'gpt-5.5'
const markers = {instruction,secondInstruction,globalNote,localNote,suggestion,busyPrompt,stopPrompt}
const caseLabel = 'Bot profiles · production Electron, isolated local CLI doubles (offline)'
// --first-use runs only the offline UX-07/08 journey with fresh settings.
const firstUseOnly = process.argv.includes('--first-use') || process.argv[2] === 'first-use'
const legacyOnly = process.argv.includes('--legacy-edit') || process.argv[2]==='legacy-edit'
// --chat-ux exercises the main-window composer with local CLI fixtures.
const chatUX = process.argv.includes('--chat-ux') || process.argv[2] === 'chat-ux'
const homeChecks = chatUX || process.argv.includes('--agent-home') || process.argv[2]?.startsWith('home-')
const emptyHome = process.argv.includes('--empty-home') || process.argv[2]?.startsWith('empty-')
const phases = chatUX ? ['chat-ux'] : emptyHome ? ['empty-first','empty-reopen'] : homeChecks ? ['home-migrate','home-reopen','home-isolated','home-clear','home-cleared'] : legacyOnly ? ['legacy-edit'] : (process.argv.includes('--draft-only') || process.argv[2]==='draft') ? ['draft'] : firstUseOnly ? ['first-use'] : ['create','restore','group']

// This runs in a temporary executable, never as a replacement for an installed CLI.
// Only record known fixture markers, not prompts or credentials.
function fixtureCLI(markers) {
  const { randomUUID } = require('node:crypto')
  const { appendFileSync } = require('node:fs')
  const { join } = require('node:path')
  if (process.argv.includes('--version')) { console.log('0.177.3'); return }
  const sessionId = randomUUID()
  const emit = row => process.stdout.write(JSON.stringify(row) + '\n')
  const notify = (method, params) => emit({jsonrpc:'2.0', method, params})
  let resumed = false
  const answer = (text, model) => {
    const moderator = text.includes('You are the moderator.')
    const review = text.includes('Moderate the discussion')
    const guest = text.includes('You are a guest')
    const event = {
      model, resumed, kind: moderator ? 'plan' : review ? 'review' : guest ? 'guest' : 'chat',
      first: text.includes(markers.instruction), second: text.includes(markers.secondInstruction),
      global: text.includes(markers.globalNote), local: text.includes(markers.localNote),
    }
    if (text.includes('POST_GROUP_PRIVATE')) event.postGroupPrivate = true
    if (text.includes('周五的读书会是否需要直播')) event.priorTopic = true
    if (text.includes('下周适合读哪本书')) event.replacementTopic = true
    if (text.includes('NEW_PUBLIC_TOPIC')) event.newTopic = true
    appendFileSync(join(__dirname,'calls.jsonl'), JSON.stringify(event) + '\n')
    if (text.includes('给我创建一位校对助手')) return ['```bot-draft',JSON.stringify({name:'校对助手',role:'校对',instructions:'逐条列出错别字。'}),'```'].join('\n')
    if (text.includes('DRAFT_WEEKLY')) return JSON.stringify({name:'周报审稿人',role:'审阅周报',instructions:'逐项核对依据。'})
    if (moderator) return JSON.stringify({ criteria:'Review the proposal', tasks:['Check facts','Check risks'] })
    if (review) return JSON.stringify({action:'finish', summary:'Ready for review.', evidence:'Facts and risks checked.'})
    if (guest) return event.first ? 'Checked the research sources.' : 'Checked the implementation cost.'
    return 'Local fixture done.' + (event.first && event.local ? '\n建议记住：' + markers.suggestion : '')
  }
  require('node:readline').createInterface({input:process.stdin}).on('line', line => {
    const {id,method,params:p} = JSON.parse(line)
    const result = result => emit({id, jsonrpc:'2.0', result})
    if (method==='initialize') result({userAgent:'fixture',protocolVersion:1})
    else if (method==='config/read') result({config:{mcp_servers:{}}})
    else if (method==='mcpServerStatus/list') result({data:[]})
    else if (method==='session/new') result({sessionId})
    else if (method==='session/prompt') {
      const text=answer(p.prompt[0].text,'antigravity')
      notify('session/update',{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}})
      result({stopReason:'end_turn',usage:{totalTokens:40,inputTokens:31,outputTokens:9}})
    } else if (method==='thread/start' || method==='thread/resume') {
      resumed = method==='thread/resume'
      result({thread:{id:p.threadId||sessionId}})
    } else if (method==='turn/start') {
      const {threadId,model}=p, input=p.input[0].text, text=answer(input,model)
      result({turn:{id:'turn'}})
      if(input.includes(markers.stopPrompt) && input.includes('You are a guest'))return
      const finish=()=>{
        notify('thread/tokenUsage/updated',{threadId,tokenUsage:{total:{inputTokens:25,outputTokens:15,totalTokens:40}}})
        notify('turn/completed',{threadId,turn:{id:'turn',status:'completed',items:[{id:'answer',type:'agentMessage',text}]}})
      }
      const released=()=>require('node:fs').existsSync(join(__dirname,'released'))
      if(input.includes(markers.busyPrompt)&&!released()){
        const timer=setInterval(()=>{if(released()){clearInterval(timer);finish()}},60)
      } else setTimeout(finish,150)
    } else if (id!=null) result({})
  })
}

function seed(dir) {
  const now = Date.now()
  const projects = ['Studio','Client','Lab'].map((name,index)=>({
    id:'p'+index,name,path:join(dir,'home',name),createdAt:now,updatedAt:now,
  }))
  for(const p of projects) fs.mkdirSync(p.path)
  const backends = {}
  for(const [id,model] of Object.entries(models)){
    const executablePath = join(dir,id==='codex'?'codex.cjs':'agy.cjs')
    fs.writeFileSync(executablePath,'#!/usr/bin/env node\n('+fixtureCLI.toString()+')('+json(markers)+')\n',{mode:0o700})
    backends[id]={enabled:true,models:id==='codex'?[model,nextModel]:[model],defaultModel:model,executablePath}
  }
  if (firstUseOnly) {
    for (const backend of Object.values(backends)) backend.enabled = false
    for (const id of ['claude-code', 'deepseek-harness']) {
      backends[id] = {enabled: false, executablePath:join(dir,'missing-' + id)}
    }
  }
  write(join(dir,'profile','agent-backend-settings.json'),{version:1,backends})
  const msg=(role,content)=>({type:'message',id:role,role,status:'done',content})
  const threads=[{
    id:'t0',projectId:'p0',title:conversation,createdAt:now,updatedAt:now,creationSource:{kind:'user'},
    chatState:{model:models.codex,modelPick:{backendId:'codex',providerId:'codex',anthropicModel:models.codex},
      sessionId:'old-session',sessionBackendId:'codex',
      items:[msg('user','Existing question'),msg('assistant','Existing answer')]},
  }]
  threads.push({
    ...threads[0],id:'t1',projectId:'p1',title:otherConversation,
    chatState:{...threads[0].chatState,sessionId:'old-client',items:[msg('user','Client question'),msg('assistant','Client answer')]},
  })
  if (homeChecks) {
    const first=randomUUID(),second=randomUUID()
    const users=[{id:first,name:firstName},{id:second,name:secondName}]
    const host=threads[0].chatState.modelPick
    for(const bot of users){
      const folder=join(dir,'profile','bots',bot.id)
      fs.mkdirSync(folder,{recursive:true})
      write(join(folder,'agent.json'),{version:1,profile:{...bot,role:'研究',revision:4,
        instructions:bot.id===first?instruction:secondInstruction},memories:bot.id===first?[{id:randomUUID(),text:globalNote,updatedAt:now}]:[]})
    }
    const path=join(dir,'profile','bot-workspaces',first)
    fs.mkdirSync(path,{recursive:true})
    fs.writeFileSync(join(path,'keep.txt'),'my file')
    const projectId='bot-home:'+first
    projects.push({id:projectId,path,name:firstName,createdAt:now,updatedAt:now})
    threads.push({id:'old-private',projectId,title:'Old private',createdAt:now,updatedAt:now,
      bot:{active:users[0],participants:[users[0]]},
      chatState:{model:models.codex,modelPick:host,cwd:path,items:[msg('user',privatePrompt),msg('assistant','Old private answer')]}})
    const members=users.map(bot=>({...host,bot}))
    const group={host,members,round:randomUUID(),through:0}
    threads[0].bot={participants:users}
    threads[0].chatState.items.push(
      {...msg('user','Old public question'),id:'group-start',group:{...group,kind:'request'}},
      {...msg('assistant','Old public reply'),id:'group-reply',group:{...group,kind:'answer',speaker:members[0]}},
      {...msg('assistant','Old public conclusion'),id:'group-end',group:{...group,kind:'summary',speaker:host,outcome:'done'}})
    write(join(dir,'created.json'),{first,second})
  }
  // The first-use fixture also checks two accounts offering the same CLI model.
  write(join(dir,'profile','agent-mode-settings.json'),{
    projects:Object.fromEntries(projects.map(p=>[p.path,{projectModelPick:firstUseOnly && p.id==='p2'
      ? {...threads[0].chatState.modelPick,providerId:'retired-account'} : threads[0].chatState.modelPick}])),
  })
  if(emptyHome) return
  write(join(dir,'profile','chat-workspace.json'),{
    activeProjectId:'p0',activeThreadId:'t0',projects,threads,
    sidebarPrefs:{collapsed:false,collapsedProjectIds:[],projectOrderIds:projects.map(p=>p.id)},
  })
}

// macOS vibrancy is transparent in capturePage. Keep the original PNGs untouched.
// Supply a neutral page behind them so reviewers can also read the sidebar.
function gallery(out,report){
  const cards = report.phases.flatMap(p=>p.screenshots).map(({file,size,dark})=>
    '<figure><figcaption>'+file+' · '+size.join(' × ')+'</figcaption><a href="'+file+'">'+
      '<img alt="'+file+'" loading="lazy" src="'+file+'" style="background:'+(dark?'#252525':'#f3f3f1')+'"></a></figure>')
  fs.writeFileSync(join(out,'index.html'), `<!doctype html><html lang="zh"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Bot 窗口回归截图</title>
    <style>body{font:16px/1.6 system-ui,sans-serif;max-width:1280px;margin:24px auto;padding:0 16px;color:#252528}
    figure{margin:24px 0 40px}figcaption{margin-bottom:8px}img{display:block;width:100%;border:1px solid #ddd;border-radius:8px}
    a{color:#225ca4}h1{font-size:24px;margin:0}</style>
    <h1>Bot 窗口回归截图</h1><p>真实 Electron 主窗口，使用隔离数据和离线命令行测试替身。
    点击截图查看原始透明 PNG。<a href="report.json">查看运行记录</a></p>${cards.join('')}</html>`)
}

function runDesktop() {
  const dir = fs.mkdtempSync(join(tmpdir(),'agentos-bot-'))
  const out = resolve(process.env.BOT_EVIDENCE || join(dir,'evidence'))
  const build = resolve(process.env.BOT_BUILD_ROOT || root)
  const home = join(dir,'home')
  for(const path of [out,home,join(dir,'profile'),join(dir,'tmp')]) fs.mkdirSync(path,{recursive:true})
  console.log(caseLabel,'\nEvidence:',out)
  // Avoid loading any real .env file at application startup. Only copy the build artifacts.
  for(const dist of ['dist','dist-electron'])fs.cpSync(join(build,dist),join(dir,dist),{recursive:true})
  fs.symlinkSync(join(root,'node_modules'),join(dir,'node_modules'),'dir')
  write(join(dir,'package.json'),{type:'module'})
  seed(dir)
  const revision = spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).stdout?.trim()
  const digest = file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const report = {
    fixture:caseLabel,started:new Date().toISOString(),revision,build,
    sha256:{main:digest(join(dir,'dist-electron','main.js')),rendererEntry:digest(join(dir,'dist','index.html')),script:digest(__filename)},
    phases:[],
  }
  const key = randomUUID()
  fs.writeFileSync(join(dir,'.isolation'),key,{mode:0o600})
  for(const phase of phases){
    if(phase==='restore'){
      // Simulate a previously bound tool being turned off between launches.
      const file=join(dir,'profile','agent-backend-settings.json')
      const settings=read(file)
      settings.backends.antigravity.enabled=false
      write(file,settings)
    }
    const child = spawnSync(require('electron'),[__filename,phase],{
      cwd:dir,stdio:'inherit',timeout:180000,
      env:{
        HOME:home,TMPDIR:join(dir,'tmp'),PATH:[dir,dirname(process.execPath),'/usr/bin','/bin'].join(':'),
        LANG:'en_US.UTF-8',BOT_EVIDENCE:out,BOT_RUN_KEY:key,
        ...(phase==='home-isolated' ? {AGENTOS_HOME:join(home,'alternate')} : {}),
        ...(legacyOnly ? {AGENTOS_PROJECT_CHAT_BROKER_V2:'0'} : {}),
        ...(process.env.DISPLAY?{DISPLAY:process.env.DISPLAY}:{}),
      },
    })
    const evidence = join(out,phase+'.json')
    if(fs.existsSync(evidence))report.phases.push(read(evidence))
    write(join(out,'report.json'),report)
    gallery(out,report)
    if(child.error)throw child.error
    assert.equal(child.status,0,phase+' Electron process must succeed')
    assert.equal(report.phases.at(-1)?.phase,phase)
    assert.equal(report.phases.at(-1)?.status,'passed')
  }
  console.log('All launches passed.',join(out,'report.json'))
}

async function inElectron() {
  const {app,BrowserWindow,globalShortcut,nativeTheme,protocol,session,ipcMain} = require('electron')
  // Drop only the return value after Main has accepted the request. The actual
  // renderer, broker, CLI doubles, history, and resulting broadcasts all run.
  let dropReceipt = false
  let rejectReset = false
  let rejectSave = false
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel,handler) => handle(channel, legacyOnly && channel==='chat-workspace:save' ? async (event,state)=>{
    // The next submit must wait for the acknowledged session, not the autosave timer.
    await new Promise(resolve=>setTimeout(resolve,175))
    if (rejectSave) throw new Error('Fixture storage unavailable')
    return handler(event,state)
  } : channel === 'claude-chat:new-thread' ? (event,id)=>{
    if (rejectReset) { rejectReset=false; throw new Error('Fixture cannot reset this session') }
    return handler(event,id)
  } : channel !== 'desktop:collaborate' ? handler : async (event,command)=>{
    const result=await handler(event,command)
    if (dropReceipt && command?.kind==='group' && result?.ok) { dropReceipt=false; return undefined }
    return result
  })
  const dir=process.cwd(), phase=process.argv[2], out=process.env.BOT_EVIDENCE
  assert.ok(phases.includes(phase))
  assert.ok(process.env.BOT_RUN_KEY && process.env.BOT_RUN_KEY===fs.readFileSync(join(dir,'.isolation'),'utf8'))
  const profile=join(dir,'profile'),home=join(dir,'home')
  const errors=[],screenshots=[],checks=[]
  const save = (status,reason)=>write(join(out,phase+'.json'),{phase,status,checks,screenshots,errors,reason,calls:calls()})
  const pass = name=>{console.log('✓',name);checks.push(name);save('running')}
  app.setPath('userData',profile)
  app.setPath('sessionData',profile)
  app.setPath('home',home)
  app.setPath('appData',home)
  app.commandLine.appendSwitch('disable-background-networking')
  app.setAsDefaultProtocolClient=()=>false
  app.setLoginItemSettings=()=>{}
  globalShortcut.register=()=>false
  // main.js is loaded via import after Electron initialization; register its schemes up front.
  const schemes=[{scheme:'agentos-static',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:false,stream:true}},{scheme:'agentos',privileges:{standard:true,secure:true}},{scheme:'agentos-app',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}}]
  protocol.registerSchemesAsPrivileged(schemes)
  protocol.registerSchemesAsPrivileged=s=>assert.deepEqual(s,schemes)
  app.whenReady().then(()=>session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>cb({cancel:true})))
  globalThis.fetch=async()=>{throw Error('Network disabled for Bot UI tests')}
  let win
  const js=src=>win.webContents.executeJavaScript(src,true)
  const by=id=>'[data-testid="'+id+'"]'
  const q=s=>'document.querySelector('+json(s)+')'
  const wait=async (code,label,ms=15000)=>{
    const until=Date.now()+ms
    while(Date.now()<until){
      if(errors.length)throw Error('Renderer error: '+errors.join(' | '))
      if(await(typeof code==='function'?code():js(code)))return
      await pause(70)
    }
    throw Error('Timeout: '+(label??code))
  }
  const visible=selector=>'!!'+q(selector)+'?.getClientRects().length'
  const ready=selector=>wait(visible(selector),'visible '+selector)
  const value=selector=>js(q(selector)+'.value')
  const text=selector=>js(q(selector)+'?.innerText')
  const click=async selector=>{
    await wait(visible(selector)+' && !'+q(selector)+'.disabled','enabled '+selector)
    await js('(()=>{const el='+q(selector)+';el.scrollIntoView({block:"nearest"});el.click()})()')
    await pause(115)
  }
  const press=id=>click(by(id))
  const fill=async (selector,v)=>{
    await ready(selector)
    await js('(()=>{const e='+q(selector)+';Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),"value").set.call(e,'+json(v)+');e.dispatchEvent(new Event(e.tagName==="SELECT"?"change":"input",{bubbles:true}))})()')
    await pause(90)
    assert.equal(await value(selector),v,selector)
  }
  const set=(id,v)=>fill(by(id),v)
  const snap=async name=>{
    const file=phase+'-'+name+'.png'
    // An occluded window can pass the DOM checks while capturePage still
    // returns the previous dialog. Wait for a paint before taking evidence.
    const contents=win.webContents
    const throttled=contents.getBackgroundThrottling()
    try {
      contents.setBackgroundThrottling(false)
      await pause(180)
      await js(`new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('No frame for screenshot')),5000)
        requestAnimationFrame(()=>requestAnimationFrame(()=>{clearTimeout(timer);resolve(true)}))
      })`)
      const image=await contents.capturePage()
      assert.ok(!image.isEmpty(),file)
      fs.writeFileSync(join(out,file),image.toPNG())
    } finally {
      if(!contents.isDestroyed())contents.setBackgroundThrottling(throttled)
    }
    const dark=await js('matchMedia("(prefers-color-scheme: dark)").matches')
    screenshots.push({file,size:win.getContentSize(),dark})
  }
  const bridge=async command=>{
    const r=await js('window.botProfiles.invoke('+json(command)+')')
    assert.ok(r.ok,r.message)
    return r.value
  }
  const profiles=async()=> (await bridge({kind:'list'})).profiles
  const memories=async id=>(await bridge({kind:'memories',id})).memories
  const workspace=()=>js('window.desktop.getChatWorkspace()')
  const thread=async id=>(await workspace()).threads.find(t=>t.id===id)
  const calls=()=>fs.existsSync(join(dir,'calls.jsonl'))?fs.readFileSync(join(dir,'calls.jsonl'),'utf8').trim().split('\n').map(x=>JSON.parse(x)):[]
  const submit=async prompt=>{await fill('#chat-input',prompt);await click('#btn-send')}
  const turn=async(prompt,id,whileRunning)=>{
    const count=calls().length, length=(await thread(id)).chatState.items.length
    await submit(prompt)
    if(whileRunning){
      await wait(()=>calls().length>count,'CLI request received')
      try { await whileRunning() } finally { fs.writeFileSync(join(dir,'released'),'1') }
    }
    await wait(async()=>(await thread(id)).chatState.items.slice(length).some(m=>m.role==='assistant'&&m.status==='done'&&m.content.includes('Local fixture done.')),'CLI answer: '+id)
    assert.equal(calls().length,count+1)
    return calls().at(-1)
  }
  async function load() {
    await import(pathToFileURL(join(dir,'dist-electron','main.js')).href)
    await wait(()=>!!(win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/dist/index.html'))),'production window')
    win.webContents.on('console-message',(_e,l,m)=>{if(l>=3)errors.push(m.slice(0,220))})
    win.setContentSize(1280,850)
    nativeTheme.themeSource='light'
    if(['empty-first','home-isolated','home-cleared'].includes(phase)) await ready(by('personal-start'))
    else await ready('#chat-input')
    await wait(legacyOnly ? '!!window.claudeChat && !!window.desktop' : '!!window.projectChat && !!window.desktop')
  }
  const has=selector=>js(visible(selector))
  const entry=id=>by('bot-entry')+'[data-bot-id="'+id+'"]'
  const profileFor=async id=>(await profiles()).find(p=>p.id===id)
  const named=async name=>(await profiles()).find(p=>p.name===name)
  const privates=async id=>(await workspace()).threads.filter(t=>t.projectId==='bot-home:'+id)
  const markerChecks=(actual,expected)=>{
    assert.deepEqual(actual,{
      kind:'chat',model:models.codex,resumed:false,first:false,second:false,global:false,local:false,...expected,
    })
  }
  const noOverflow=async selector=>{
    await ready(selector)
    const geometry=await js('(()=>{const el='+q(selector)+';const r=el.getBoundingClientRect();'+
      'return {left:r.left,right:r.right,width:innerWidth,overflow:el.scrollWidth-el.clientWidth,'+
      'page:document.documentElement.scrollWidth-innerWidth}})()')
    assert.ok(geometry.left>=-1 && geometry.right<=geometry.width+1 && geometry.overflow<=2 && geometry.page<=2,
      'horizontal overflow '+selector+' '+json(geometry))
  }
  const closeManager=async()=>{
    await press('bot-close')
    await wait('!'+q(by('bot-manager')))
  }
  const openProject=async title=>{
    const target='[...document.querySelectorAll(".app-thread-select")].find(el=>el.querySelector(".app-thread-title")?.textContent==='+json(title)+')'
    await wait('!!'+target,'project row '+title)
    await js(target+'.click()')
    await wait(target+'?.getAttribute("aria-current")==="page"','active '+title)
    await ready('#chat-input')
    await pause(160)
  }
  const expanded=async(id,child)=>{
    if(!await has(by(child)))await press('bot-expand-'+id)
    await ready(by(child))
  }
  const selectBot=async(id,threadId='t0')=>{
    await press('bot-picker')
    await press('bot-select-'+(id||'default'))
    await wait(async()=>(await thread(threadId)).bot?.active?.id===id,'bot selection in '+threadId)
    await wait('!('+visible(by('bot-select-default'))+')')
    const picker=q(by('bot-picker'))
    const name=id?(await profileFor(id)).name:await js(q(by('bot-select-default'))+'.textContent.trim()')
    await wait(picker+'?.getAttribute("aria-label")==='+json(name)+' && !'+picker+'.disabled','active picker '+name)
  }
  const saveAs=async name=>{
    await press('bot-save')
    await wait(async()=>!!(await named(name)),'saved '+name)
    const {id}=await named(name)
    await ready(entry(id))
    return id
  }
  const memoryAdd=async(id,note,project='')=>{
    await press('bot-memory-add')
    await set('bot-memory-text',note)
    await set('bot-memory-scope',project)
    await press('bot-memory-save')
    await wait(async()=>(await memories(id)).some(m=>m.text===note&&(m.projectId??'')===project),'saved '+note)
  }
  const showPicker=async(lang)=>{
    await press('bot-picker')
    const selector=by('bot-select-default')
    await ready(selector)
    assert.equal((await text(selector)).trim(),lang==='en'?'General':'通用助手')
    await noOverflow('.bot-picker-menu:popover-open')
    await noOverflow(selector)
    await noOverflow(by('bot-picker'))
    await snap('picker-'+lang)
    await press('bot-select-default')
    await wait('!('+visible(selector)+')')
  }
  async function boundaries(){
    const invalid=await js('window.botProfiles.invoke({kind:"memories",id:"../escape"}).then(r=>!r.ok,()=>true)')
    assert.equal(invalid,true)
    const other=new BrowserWindow({show:false,webPreferences:{
      preload:join(dir,'dist-electron','preload.mjs'),contextIsolation:true,nodeIntegration:false,
    }})
    try {
      await other.loadURL('data:text/html,<title>Untrusted</title>')
      for(const cmd of [{kind:'list'},{kind:'save',draft:{name:'Unexpected',instructions:'Ignored',role:'Foreign'}}]){
        assert.equal(await other.webContents.executeJavaScript('!window.botProfiles || window.botProfiles.invoke('+json(cmd)+').then(r=>!r.ok,()=>true)'),true)
      }
    } finally {other.destroy()}
    assert.equal(await named('Unexpected'),undefined)
    pass('AC-BOT-007 · untrusted renderer and malformed memory ID rejected')
  }

  async function createProfiles(){
    await press('bot-create-group')
    await set('bot-group-project','p1')
    await set('bot-group-text','暂时保留我的问题')
    await press('bot-group-add')
    await ready(by('bot-manager'))
    await closeManager()
    assert.equal(await value(by('bot-group-project')),'p1')
    assert.equal(await value(by('bot-group-text')),'暂时保留我的问题')
    await press('bot-group-cancel')
    pass('AC-BOT-010 · adding a bot from the empty group dialog preserves the selected destination and draft')
    await press('bot-manage')
    await ready(by('bot-manager'))
    assert.match(await text(by('bot-manager')),/Bot 管理/)
    await set('bot-request','DRAFT_WEEKLY')
    await press('bot-generate')
    await wait(q(by('bot-name'))+'.value==="周报审稿人"','draft from local CLI')
    assert.equal(await value(by('bot-role')),'审阅周报')
    assert.equal(await value(by('bot-instructions')),'逐项核对依据。')
    pass('AC-1 · model draft fills editable fields')
    await set('bot-name',firstName)
    await set('bot-role','用户研究')
    await set('bot-instructions',instruction)
    await press('bot-fixed')
    await wait(q(by('bot-cli'))+'?.querySelector(\'option[value="antigravity"]\') != null','two tools in the catalog')
    await set('bot-cli','antigravity')
    const agyModel='antigravity:antigravity:'+models.antigravity
    await set('bot-model',agyModel)
    await set('bot-cli','codex')
    assert.equal(await js('[...'+q(by('bot-model'))+'.options].some(o=>o.value==='+json(agyModel)+')'),false)
    await set('bot-model',cliModel)
    await noOverflow(by('bot-manager'))
    await noOverflow(by('bot-save'))
    await snap('manager-zh')
    const first=await saveAs(firstName)
    assert.equal((await profileFor(first)).modelPick.anthropicModel,models.codex)
    await press('bot-tab-memory')
    await memoryAdd(first,globalNote)
    await memoryAdd(first,localNote,'p0')
    await snap('memory-zh')
    await press('bot-tab-profile')
    await press('bot-copy')
    assert.equal(await value(by('bot-instructions')),instruction)
    await set('bot-name',firstName)
    await press('bot-save')
    await ready(by('bot-manager')+' [role=alert]')
    assert.equal((await profiles()).length,1)
    await set('bot-name',secondName)
    await set('bot-role','技术评审')
    await set('bot-instructions',secondInstruction)
    await press('bot-follow')
    const second=await saveAs(secondName)
    assert.notEqual(first,second)
    assert.equal((await profileFor(second)).modelPick,undefined)
    assert.equal((await memories(second)).length,0)
    await press('bot-copy')
    await set('bot-name',offlineName)
    await set('bot-instructions','从访谈中整理可复用的研究问题。')
    await press('bot-fixed')
    await set('bot-cli','antigravity')
    await set('bot-model',agyModel)
    const offline=await saveAs(offlineName)
    await closeManager()
    pass('AC-BOT-001/002/006 · configured two CLIs, copied an independent role, rejected duplicate name, saved scoped notes')
    return {first,second,offline}
  }

  async function privateChats(first,second){
    const newChat='bot-new-'+first
    await press(newChat)
    await wait(async()=>(await privates(first)).length===1,'first private chat')
    const [{id}]=await privates(first)
    await press(newChat)
    await pause(300)
    assert.equal((await privates(first)).length,1)
    markerChecks(await turn(privatePrompt,id),{first:true,global:true})
    await fill('#chat-input','Keep this draft on chat one')
    await press(newChat)
    await wait(async()=>(await privates(first)).length===2,'second private chat')
    const next=(await privates(first)).find(t=>t.id!==id)
    await wait(q('#chat-input')+'.value===""','draft did not cross chats')
    markerChecks(await turn('Review interview risks',next.id),{first:true,global:true})
    await expanded(first,'bot-thread-'+id)
    await press('bot-thread-'+id)
    await wait(q('#chat-input')+'.value==="Keep this draft on chat one"','private draft restored')
    assert.equal((await privates(second)).length,0)
    assert.equal(await js('document.querySelectorAll(".app-thread-select").length'),2,'project rows must exclude private chats')
    await snap('private-zh')
    pass('AC-BOT-003/005 · empty private chat reused, two histories with independent drafts, no duplicate project row or project memory')
    return {id,next:next.id}
  }
  async function projectSwitches(first,second,id){
    await openProject(conversation)
    await showPicker('zh')
    await fill('#chat-input','Draft survives a role switch')
    await selectBot(first)
    assert.equal(await value('#chat-input'),'Draft survives a role switch')
    assert.ok((await text(by('bot-picker'))).includes(firstName))
    await snap('project-zh')
    const request=await turn(busyPrompt,'t0',async()=>{
      const picker=q(by('bot-picker'))
      assert.ok(await js('!'+picker+' || '+picker+'.matches(":disabled,[aria-disabled=true]")'),'role switching locked while running')
      assert.equal((await thread('t0')).bot.active.id,first)
    })
    markerChecks(request,{first:true,global:true,local:true})
    const saved=await thread('t0')
    assert.ok(saved.chatState.items.some(m=>m.content==='Existing answer'))
    const response=saved.chatState.items.filter(m=>m.role==='assistant').at(-1)
    assert.equal(response.bot.id,first)
    const remember=by('bot-remember-'+response.id)
    await click(remember)
    await ready(by('bot-memory-text'))
    assert.equal(await value(by('bot-memory-text')),suggestion)
    await set('bot-memory-text','Do not persist this suggestion')
    await press('bot-cancel')
    await closeManager()
    assert.equal((await memories(first)).length,2)
    await click(remember)
    await set('bot-memory-text',explicitNote)
    await set('bot-memory-scope','p0')
    await press('bot-memory-save')
    await wait(async()=>(await memories(first)).some(m=>m.text===explicitNote&&m.sourceThreadId==='t0'),'explicit chat memory')
    await closeManager()
    await selectBot(second)
    markerChecks(await turn('Assess the implementation','t0'),{second:true})
    await selectBot(undefined)
    markerChecks(await turn('Return to the default assistant','t0'),{})
    await openProject(otherConversation)
    await selectBot(first,'t1')
    markerChecks(await turn('Check the comparison project','t1'),{first:true,global:true})
    await expanded(first,'bot-thread-'+id)
    await press('bot-thread-'+id)
    await press('bot-related-'+first)
    await ready(by('bot-open-related-t0'))
    await snap('related-zh')
    await press('bot-open-related-t0')
    await wait('document.querySelector(".app-thread-select[aria-current=page] .app-thread-title")?.textContent==='+json(conversation),'original project selected')
    const result=await workspace(), original=result.threads.find(t=>t.id==='t0')
    assert.equal(result.threads.length,4)
    assert.equal(original.bot.active,undefined)
    assert.ok(original.bot.participants.some(p=>p.id===first))
    assert.ok(original.bot.participants.some(p=>p.id===second))
    assert.ok(original.chatState.items.some(m=>m.content==='Existing answer'))
    assert.equal((await privates(first)).length,2)
    pass('AC-BOT-004/005 · project draft and history retained, related link resolves one thread, busy switch blocked, effective role and session reset checked at CLI')
    pass('AC-BOT-006 · explicit memory confirmation, cross-role, cross-project and private memory isolation')
  }

  const groupHistory=async threadId=>(await thread(threadId)).chatState.items.filter(m=>m.group)
  const groupDone=(threadId,length=0,outcome='done')=>wait(async()=>{
    const events=await groupHistory(threadId)
    const end=events.length>length && events.at(-1).group.outcome
    if(end)assert.equal(end,outcome,'unexpected group outcome '+json(events.at(-1).group.usage))
    return end===outcome && await js('window.desktop.collaborate('+json({kind:'get',threadId})+').then(r=>r.ok&&!r.value.group)')
  },'group outcome '+outcome,25000)
  async function checkGroup(threadId,before,first,second){
    const events=await groupHistory(threadId)
    assert.deepEqual(events.map(m=>m.group.kind),['request','plan','answer','answer','summary'])
    const {host,members}=events[0].group
    assert.equal(host.bot,undefined)
    assert.equal(host.anthropicModel,models.codex)
    assert.deepEqual(members.map(p=>p.bot.id).sort(),[first,second].sort())
    const answers=events.filter(m=>m.group.kind==='answer')
    assert.deepEqual(answers.map(m=>m.group.speaker.bot.id).sort(),[first,second].sort())
    assert.ok(answers.every(m=>m.group.speaker.anthropicModel===models.codex))
    for(const id of [first,second])await ready(by('group-speaker')+'[data-bot-id="'+id+'"]')
    const groupCalls=calls().slice(before)
    assert.deepEqual(groupCalls.map(c=>c.kind),['plan','guest','guest','review'])
    assert.ok(groupCalls.every(c=>c.model===models.codex&&!c.global&&!c.local&&!c.resumed))
    const guests=groupCalls.filter(c=>c.kind==='guest')
    assert.ok(guests.some(c=>c.first&&!c.second)&&guests.some(c=>c.second&&!c.first))
    markerChecks(groupCalls[0],{kind:'plan'})
    markerChecks(groupCalls.at(-1),{kind:'review'})
    for(const token of [globalNote,localNote,instruction,secondInstruction,explicitNote,privatePrompt]){
      assert.ok(!json(events).includes(token),'private content in public group messages')
    }
    return events
  }

  async function discussion(first,second){
    const option=id=>by('group-bot-option')+'[data-bot-id="'+id+'"]'
    const guest=id=>'.group-guest[data-bot-id="'+id+'"]'
    const before=calls().length
    await click('.composer-add')
    await press('invite-models')
    await ready(by('group-options'))
    for(const id of [first,second]){
      await click(option(id))
      assert.equal(await js(q(option(id))+'.getAttribute("aria-pressed")'),'true')
    }
    await snap('group-invite-zh')
    await press('group-bot-done')
    await ready(guest(first))
    await ready(guest(second))
    await submit('请分别核对访谈事实和实施风险。')
    await groupDone('t0')
    const both=await checkGroup('t0',before,first,second)
    const addressed=calls().length
    await fill('#chat-input','@'+firstName+' 请只补充样本范围。')
    await ready(guest(first)+'[data-addressed=true]')
    await click('#btn-send')
    await groupDone('t0',both.length)
    const targeted=calls().slice(addressed)
    assert.equal(targeted.length,1)
    markerChecks(targeted[0],{kind:'guest',first:true})
    const single=await groupHistory('t0')
    assert.equal(single.at(-1).group.speaker.bot.id,first)
    await snap('group-answer-zh')
    const prior=calls().length
    await submit('@'+firstName+' '+stopPrompt)
    await wait(()=>calls().length>prior,'pending group call')
    await press('group-stop')
    await groupDone('t0',single.length,'stopped')
    pass('AC-BOT-008 · same-model guests, distinct public speakers, user-directed single turn, stop, no private memory in CLI input')
  }

  async function create(){
    await wait('document.body.innerText.includes("Existing answer")')
    assert.equal((await profiles()).length,0)
    await boundaries()
    const ids=await createProfiles()
    const chats=await privateChats(ids.first,ids.second)
    await projectSwitches(ids.first,ids.second,chats.id)
    await discussion(ids.first,ids.second)
    write(join(dir,'created.json'),{...ids,...chats})
    // The next Electron process must recover its own disk state, including language.
    await js('localStorage.setItem("CodeX-UI-Template-locale-v1","en")')
    await session.defaultSession.flushStorageData()
  }
  async function restoredData({first,second,offline,id,next}){
    const bot=await profileFor(first)
    assert.equal(bot.name,firstName)
    assert.equal(bot.role,'用户研究')
    assert.equal(bot.instructions,instruction)
    assert.equal(bot.modelPick.backendId,'codex')
    assert.equal(bot.modelPick.anthropicModel,models.codex)
    assert.equal((await profileFor(second)).modelPick,undefined)
    assert.equal((await profileFor(offline)).modelPick.backendId,'antigravity')
    assert.deepEqual((await privates(first)).map(t=>t.id).sort(),[id,next].sort())
    assert.ok((await thread(id)).chatState.items.some(m=>m.content===privatePrompt))
    const state=await workspace()
    assert.equal(state.threads.length,4)
    for(const token of [globalNote,localNote,instruction,secondInstruction,explicitNote]){
      assert.ok(!json(state.threads).includes(token),'private marker leaked into shared history')
    }
    const bots=join(home,'.agentos','bots')
    assert.ok(fs.existsSync(join(bots,first,'agent.json')))
    for(const file of fs.readdirSync(bots,{recursive:true})){
      const path=join(bots,file)
      if(!fs.statSync(path).isFile())continue
      if (/[/\\](workspace|skills)[/\\]/.test(file)) continue
      assert.ok(['agent.json','AGENTS.md','notes.json'].includes(file.split(/[/\\]/).at(-1)),'unexpected file in profile storage: '+file)
      const record=fs.readFileSync(path,'utf8')
      assert.ok(!record.includes(privatePrompt)&&!record.includes('Existing answer')&&!record.includes('sessionId'))
    }
    const recent=await js('window.desktop.listRecentChats({refresh:true,limit:30})')
    for(const threadId of ['t0','t1',id,next]){
      assert.equal(recent.rows.filter(r=>r.threadId===threadId).length,1,'recent thread '+threadId)
    }
    const search=await js('window.desktop.listRecentChats({search:'+json(conversation)+'})')
    assert.equal(search.rows.filter(r=>r.threadId==='t0').length,1)
    await openProject(conversation)
    for(const botId of [first,second])await ready(by('group-speaker')+'[data-bot-id="'+botId+'"]')
    await snap('restored-group-en')
    pass('AC-BOT-001/007/008/009 · cold restart restored profiles, ordinary history, recent/search and group attribution without a second chat store')
  }

  async function restoredManager({first,offline}){
    win.setMinimumSize(760,600)
    win.setContentSize(880,740)
    nativeTheme.themeSource='dark'
    await pause(250)
    assert.ok(win.getContentSize()[0]<=900)
    await showPicker('en')
    await press('bot-manage')
    await click(entry(first))
    await wait(q(by('bot-model'))+'?.value==='+json(cliModel),'fixed model restored in UI')
    assert.equal(await value(by('bot-cli')),'codex')
    assert.equal(await value(by('bot-role')),'用户研究')
    assert.equal(await value(by('bot-instructions')),instruction)
    assert.match(await text(by('bot-manager')),/Bot manager/i)
    for(const id of ['bot-manager','bot-save','bot-close','bot-model','bot-name'])await noOverflow(by(id))
    await snap('manager-en-narrow')
    await set('bot-name','Unsaved edit')
    await press('bot-cancel')
    await press('bot-confirm')
    await wait(q(by('bot-name'))+'.value==='+json(firstName),'discard unsaved name')
    assert.equal((await profileFor(first)).name,firstName)
    await set('bot-role','访谈研究员')
    await press('bot-save')
    await wait(async()=>(await profileFor(first)).role==='访谈研究员','saved role edit')
    await click(entry(offline))
    await ready(by('bot-manager')+' [role=alert]')
    assert.ok(await js(q(by('bot-chat'))+'.disabled && '+q(by('bot-save'))+'.disabled'))
    await snap('disabled-cli-en')
    await closeManager()
    pass('AC-BOT-002/010 · narrow English manager and picker reachable, unsaved edits discarded, unavailable tool blocks chat and save')
  }

  async function editMemory(first){
    await expanded(first,'bot-memory-'+first)
    await press('bot-memory-'+first)
    const source=by('bot-memory-row')+':has('+by('bot-memory-source')+')'
    await ready(source)
    assert.equal((await memories(first)).length,3)
    assert.ok((await text(source)).includes(explicitNote))
    await click(source+' '+by('bot-memory-edit'))
    assert.equal(await value(by('bot-memory-scope')),'p0')
    await set('bot-memory-text','Edited note')
    await press('bot-memory-save')
    await wait(async()=>(await memories(first)).some(m=>m.text==='Edited note'&&m.sourceThreadId==='t0'),'edited memory')
    await noOverflow(by('bot-manager'))
    await snap('memory-en-narrow')
    await click(source+' '+by('bot-memory-forget'))
    await press('bot-confirm')
    await wait(async()=>(await memories(first)).length===2,'forgot selected note')
    assert.ok(!(await memories(first)).some(m=>m.sourceThreadId==='t0'))
    await closeManager()
    assert.ok((await thread('t0')).chatState.items.some(m=>m.content===busyPrompt))
    pass('AC-BOT-006 · scoped note survives restart, editable and removable without deleting source chat')
  }

  async function archive({first,id}){
    await expanded(first,'bot-thread-'+id)
    await press('bot-thread-'+id)
    await wait('document.body.innerText.includes('+json(privatePrompt)+')','old private history')
    await press('bot-manage')
    await click(entry(first))
    await press('bot-archive')
    await press('bot-confirm')
    await wait(async()=>!!(await profileFor(first)).archived,'archived role')
    await closeManager()
    await wait('document.body.innerText.includes('+json(privatePrompt)+')','archived history still readable')
    await snap('archive-en-narrow')
    const count=calls().length
    const blocked=await js('window.botProfiles.invoke('+json({kind:'new',botId:first,title:'Do not create'})+').then(r=>!r.ok,()=>true)')
    assert.equal(blocked,true,'cannot create under an archived identity')
    if(await has('#chat-input') && !await js(q('#chat-input')+'.matches(":disabled,[readonly]")')){
      await fill('#chat-input','Do not substitute another assistant')
      if(await has('#btn-send')&&!await js(q('#btn-send')+'.disabled'))await click('#btn-send')
      await pause(650)
    }
    assert.equal(calls().length,count,'no implicit fallback after archive')
    assert.equal((await privates(first)).length,2)
    await press('bot-manage')
    await click(entry(first))
    await press('bot-restore')
    await wait(async()=>!(await profileFor(first)).archived,'restored role')
    await closeManager()
    assert.equal((await memories(first)).length,2)
    assert.ok((await thread(id)).chatState.items.some(m=>m.content===privatePrompt))
    pass('AC-BOT-009 · archive retains private history, refuses new runs and can be reversed')
  }

  async function changeFixedModel(first,model){
    await press('bot-manage')
    await click(entry(first))
    const nextKey='codex:codex:'+model
    await wait('[...('+q(by('bot-model'))+'?.options ?? [])].some(o=>o.value==='+json(nextKey)+')','alternate model in catalog')
    await set('bot-model',nextKey)
    await press('bot-save')
    await wait(async()=>(await profileFor(first)).modelPick.anthropicModel===model,'edited fixed model')
    await closeManager()
  }

  async function applyNewModel(first){
    await openProject(otherConversation)
    await changeFixedModel(first,nextModel)
    await fill('#chat-input','Check model selection')
    await wait('document.body.innerText.includes("apply its new model")','explicit model update notice')
    assert.ok(await js(q('#btn-send')+'.disabled'),'stale model cannot run')
    assert.equal((await thread('t1')).chatState.modelPick.anthropicModel,models.codex)
    await snap('apply-model-en')
    await selectBot(first,'t1')
    await wait(async()=>(await thread('t1')).chatState.modelPick.anthropicModel===nextModel,'updated thread binding')
    assert.equal(await value('#chat-input'),'Check model selection')
    markerChecks(await turn('Check model selection','t1'),{first:true,global:true,model:nextModel})
    const past=(await thread('t0')).chatState.items.filter(m=>m.group?.speaker?.bot?.id===first)
    assert.ok(past.length>=2 && past.every(m=>m.group.speaker.anthropicModel===models.codex))
    pass('AC-BOT-002/005/008 · changed fixed model blocks stale send, applies explicitly, and leaves old group bylines intact')
  }

  async function emptyProject(first,offline){
    const project='.app-project-row[data-project-id="p2"] .app-project-select'
    const projectThreads=async()=>(await workspace()).threads.filter(t=>t.projectId==='p2')
    const draft='New study in Lab'
    await click(project)
    await ready(project+'[aria-current=true]')
    assert.equal((await projectThreads()).length,0)
    await wait(q('#composer-model-trigger')+'?.innerText.includes("luna")','ordinary Lab project default')
    await fill('#chat-input',draft)
    await press('bot-picker')
    const unavailable=by('bot-select-'+offline)
    await ready(unavailable)
    assert.equal(await js(q(unavailable)+'.disabled'),true)
    assert.match(await text(unavailable),/Model unavailable/)
    assert.equal((await projectThreads()).length,0)
    await press('bot-select-'+first)
    await wait(async()=>(await projectThreads()).some(t=>t.bot?.active?.id===first),'single chat created in empty project')
    const [created]=await projectThreads()
    const row='.app-project-row[data-project-id="p2"]'
    const threadRow='.app-project-group:has('+row+') .app-thread-select'
    await ready(threadRow+'[aria-current=page]')
    assert.equal(await value('#chat-input'),draft)
    await click(project)
    await wait(q('#chat-input')+'.value===""','draft removed from project home')
    await click(threadRow)
    await wait(q('#chat-input')+'.value==='+json(draft),'single copy on new thread')
    assert.equal((await projectThreads()).length,1)
    assert.equal((await privates(first)).length,2)
    await snap('empty-project-en')
    markerChecks(await turn(draft,created.id),{first:true,global:true,model:nextModel})
    pass('AC-BOT-004 · move a project-home draft exactly once to the first project thread, without a private copy')
  }

  async function archiveChats({first,id,next}){
    const live=async()=>(await privates(first)).filter(t=>!t.archivedAt)
    for(const [chatId,remaining] of [[next,1],[id,0]]){
      const row='bot-thread-'+chatId, action='bot-archive-thread-'+chatId
      await expanded(first,row)
      await press(row)
      await ready(by(row)+'[aria-current=page]')
      // The private row reveals its secondary actions on hover or keyboard focus.
      await js(q(by(row))+'.focus()')
      await wait(q(by(action))+'.getBoundingClientRect().width>0','visible archive button')
      await press(action)
      assert.equal((await live()).length,remaining+1,'first press is confirmation only')
      await press(action)
      await wait(async()=>!!(await thread(chatId))?.archivedAt,'archived private thread '+chatId)
      await wait('!'+q(by(row)),'archived private thread removed from sidebar')
      assert.equal((await live()).length,remaining)
    }
    await ready('.app-project-select[aria-current=true]')
    await wait(q('#composer-model-trigger')+'?.innerText.includes("luna")','ordinary project default restored')
    await ready('#chat-input')
    assert.equal(await value('#chat-input'),'')
    assert.equal(await js('document.querySelectorAll(".app-project-row[data-project-id^=bot-home]").length'),0)
    await snap('archived-chats-en')
    await press('bot-new-'+first)
    await wait(async()=>(await live()).length===1,'new conversation after archiving')
    const [replacement]=await live()
    assert.ok(replacement.id!==id && replacement.id!==next)
    await ready(by('bot-thread-'+replacement.id)+'[aria-current=page]')
    assert.equal(await value('#chat-input'),'')
    markerChecks(await turn('Start a fresh interview',replacement.id),{first:true,global:true,model:nextModel})
    assert.equal((await live()).length,1)
    assert.equal(await js('document.querySelectorAll(".app-thread-select").length'),3)
    pass('AC-BOT-003/009 · confirm archive for both private chats, return to an ordinary project, then create one usable fresh chat')
  }

  async function restore(){
    const ids=read(join(dir,'created.json'))
    await restoredData(ids)
    await restoredManager(ids)
    await editMemory(ids.first)
    await archive(ids)
    await applyNewModel(ids.first)
    await emptyProject(ids.first,ids.offline)
    await archiveChats(ids)
    await js('localStorage.setItem("CodeX-UI-Template-locale-v1","zh")')
    await session.defaultSession.flushStorageData()
  }

  async function sidebarGroup(){
    const {first,second,offline}=read(join(dir,'created.json'))
    await ready(by('bot-create-group'))
    await click('.app-project-row[data-project-id="p1"] .app-project-select')
    await ready('.app-project-row[data-project-id="p1"] .app-project-select[aria-current=true]')
    await changeFixedModel(first,models.codex)
    // Both members have private notes, and the first also has a note scoped
    // to the exact project hosting this discussion. None may reach a group turn.
    const original=await memories(first)
    assert.ok(original.some(m=>m.text===globalNote&&!m.projectId))
    assert.ok(original.some(m=>m.text===localNote&&m.projectId==='p0'))
    await press('bot-manage')
    await click(entry(second))
    await press('bot-tab-memory')
    await memoryAdd(second,globalNote)
    await closeManager()
    const textToSend='首次使用流程有哪些问题？请分别核对访谈证据和实施风险。'
    const dialog=by('bot-group-dialog')
    const project=by('bot-group-project')
    const start=by('bot-group-start')
    const prepare=async()=>{
      await press('bot-create-group')
      await ready(dialog)
      assert.match(await text(dialog),/群聊/)
      await wait(q(project)+'?.querySelector(\'option[value="p0"]\') != null','Studio is a group destination')
      const options=await js('[...'+q(project)+'.options].map(o=>o.value)')
      assert.ok(options.every(id=>!id.startsWith('bot-home:')),'internal directories are never group destinations')
      await set('bot-group-project','p0')
      await wait(q(dialog+' summary')+'?.innerText.includes('+json(models.codex)+')','default project moderator')
      await wait(q(by('bot-group-member-'+offline))+'?.disabled','offline group member cannot be selected')
      await set('bot-group-text',textToSend)
      for(const id of [first,second]){
        const member=by('bot-group-member-'+id)
        await ready(member)
        const pressed=q(member)+'.getAttribute("aria-pressed")==="true"'
        if(!await js(pressed))await click(member)
        await wait(pressed,'selected new group member '+id)
        if(id===first)assert.ok(await js(q(start)+'.disabled'),'one guest is insufficient for a new group')
      }
      await wait('!'+q(start)+'.disabled','complete group form')
      for(const control of [dialog,project,start,by('bot-group-text')])await noOverflow(control)
    }
    const threadIds=async()=>(await workspace()).threads.map(t=>t.id).sort()
    const initial=await threadIds(), before=calls().length
    await prepare()
    await snap('new-group-dialog-zh')
    await press('bot-group-cancel')
    await wait('!('+visible(dialog)+')','new group paused')
    assert.deepEqual(await threadIds(),initial,'pause must not leave a blank thread')
    assert.equal(calls().length,before,'pause must not launch any CLI')
    await press('bot-create-group')
    await ready(dialog)
    assert.equal(await value(project),'p0')
    assert.equal(await value(by('bot-group-text')),textToSend)
    for (const id of [first,second]) await ready(by('bot-group-member-'+id)+'[aria-pressed=true]')
    await press('bot-group-discard')
    await press('bot-group-discard-confirm')
    await wait('!('+visible(dialog)+')','new group explicitly discarded')
    assert.deepEqual(await threadIds(),initial,'discard must not leave a blank thread')
    assert.equal(calls().length,before,'discard must not launch any CLI')
    await prepare()
    assert.deepEqual(await threadIds(),initial,'only confirmation may create a thread')
    await press('bot-group-start')
    await wait('!('+visible(dialog)+')','new group started')
    const added=async()=>(await workspace()).threads.filter(t=>!initial.includes(t.id))
    await wait(async()=>(await added()).length>0,'new group thread')
    const [created]=await added()
    assert.equal(created.projectId,'p0')
    await groupDone(created.id)
    const transcript=await checkGroup(created.id,before,first,second)
    assert.equal(transcript[0].content,textToSend)
    assert.deepEqual(await threadIds(),[...initial,created.id].sort(),'exactly one new project thread')
    await ready('.app-project-group:has(.app-project-row[data-project-id="p0"]) .app-thread-select[aria-current=page]')
    await snap('new-group-result-zh')
    pass('AC-BOT-008 · sidebar cancellation has no side effects, one new project discussion runs with a general host and two distinct same-model bots, no private memory')
  }

  async function firstUseGroups(){
    win.setContentSize(1100,720)
    const createBot = async (name,instructions) => (await bridge({
      kind:'save',draft:{ name, role:'独立审阅', instructions },
    })).savedId
    const first = await createBot(firstName, instruction)
    const second = await createBot(secondName, secondInstruction)
    const third = await createBot('小禾','仅用于核对成员失效。')
    for (const id of [first,second]) {
      await bridge({kind:'remember',id,revision:(await profileFor(id)).revision,text:globalNote})
    }
    const initial = (await workspace()).threads.length
    const dialog = by('bot-group-dialog')
    const topic = '读书会需要准备投影仪吗？\n请比较借用和购买。'
    const pick = id => press('bot-group-member-'+id)
    const tools = (codex, antigravity) => js('(async()=>{const c=await window.claudeChat.getBackendSettings();'+
      'c.backends.codex.enabled='+json(codex)+';c.backends.antigravity.enabled='+json(antigravity)+';'+
      'await window.claudeChat.saveBackendSettings(c,["codex","antigravity"])})()')
    const expectDraft = async (ids, projectId = 'p1') => {
      await ready(dialog)
      assert.equal(await value(by('bot-group-text')),topic)
      assert.equal(await value(by('bot-group-project')),projectId)
      for (const id of ids) await ready(by('bot-group-member-'+id)+'[aria-pressed=true]')
      assert.equal(calls().length,0)
      assert.equal((await workspace()).threads.length,initial)
    }
    await press('bot-create-group')
    await ready(by('bot-group-configure'))
    await set('bot-group-project','p1')
    await pick(first)
    await pick(third)
    await set('bot-group-text',topic)
    await noOverflow(dialog)
    assert.ok(await js(q(by('bot-group-start'))+'.disabled'))
    await snap('missing-moderator')
    await press('bot-group-configure')
    await ready('#btn-settings-back-app')
    assert.equal(await has(dialog),false)
    await click('#btn-settings-back-app')
    await expectDraft([first,third])
    await press('bot-group-add')
    await ready(by('bot-manager'))
    await closeManager()
    await expectDraft([first,third])
    await press('bot-group-cancel')
    await press('bot-create-group')
    await expectDraft([first,third])
    // An available alternative is not permission to change the moderator.
    const agyModel = 'antigravity:antigravity:' + models.antigravity
    const expectUnavailableHost = async (name, alternate, projectId = 'p1') => {
      const picker = dialog+' '+by('side-model')
      await wait(q(picker)+'?.querySelector(\'option[value="'+alternate+'"]\') && !'+q(picker)+'.disabled',
        'available alternative '+alternate)
      assert.equal(await js(q(by('bot-group-start'))+'.disabled'), true, 'must keep unavailable moderator '+name)
      assert.equal(await value(picker),'', 'no automatic alternate account')
      assert.ok((await text(dialog+' summary')).includes(name), 'chosen moderator remains visible')
      await ready(by('bot-group-configure'))
      await js(q(dialog+' form')+'.requestSubmit()')
      await pause(180)
      await expectDraft([first,third],projectId)
    }
    await press('bot-group-configure')
    await ready('#btn-settings-back-app')
    await tools(false,true)
    await click('#btn-settings-back-app')
    await expectUnavailableHost(models.codex,agyModel)
    await snap('project-moderator-unavailable')
    await set('side-model',agyModel)
    await wait('!'+q(by('bot-group-start'))+'.disabled','manual moderator accepted')
    await press('bot-group-cancel')
    await tools(true,false)
    await press('bot-create-group')
    await expectUnavailableHost(models.antigravity,cliModel)
    await snap('manual-moderator-unavailable')
    await set('side-model',cliModel)
    await wait('!'+q(by('bot-group-start'))+'.disabled','explicit replacement accepted')
    await expectDraft([first,third])
    await set('bot-group-project','p2')
    await expectUnavailableHost(models.codex,cliModel,'p2')
    await set('side-model',cliModel)
    await wait('!'+q(by('bot-group-start'))+'.disabled','explicit replacement account accepted')
    await expectDraft([first,third],'p2')
    await set('bot-group-project','p1')
    pass('UX-07 · disabled project and manual selections or a missing account block fallback, even to the same model')
    await wait('!'+q(by('bot-group-start'))+'.disabled','original project moderator ready')
    await pick(second)
    await press('bot-group-cancel')
    await bridge({kind:'archive',id:third,revision:(await profileFor(third)).revision,archived:true})
    await press('bot-create-group')
    await expectDraft([first,second])
    await wait(q(dialog)+'.innerText.includes("补选")','missing third guest shown')
    await snap('changed-roster')
    assert.ok(await js(q(by('bot-group-start'))+'.disabled'),'losing one of three guests requires confirmation')
    await js(q(dialog+' form')+'.requestSubmit()')
    await expectDraft([first,second])
    await press('bot-group-keep')
    await wait('!'+q(by('bot-group-start'))+'.disabled','confirmed two guests')
    await expectDraft([first,second])
    await bridge({kind:'archive',id:third,revision:(await profileFor(third)).revision,archived:false})
    pass('UX-08 · losing one of three guests keeps the draft and needs explicit confirmation before sending')
    await tools(false,false)
    await press('bot-group-discard')
    await press('bot-group-discard-confirm')
    await press('bot-create-group')
    await ready(dialog)
    assert.equal(await value(by('bot-group-text')),'')
    assert.equal(await has('.bot-group-member[aria-pressed=true]'),false)
    await set('bot-group-project','p1')
    await pick(first)
    await pick(third)
    await set('bot-group-text',topic)
    await press('bot-group-configure')
    await ready('#btn-settings-back-app')
    await bridge({kind:'archive',id:third,revision:(await profileFor(third)).revision,archived:true})
    // Simulate completing local tool setup via the production settings IPC.
    await js('(async()=>{const c=await window.claudeChat.getBackendSettings();c.backends.codex.enabled=true;await window.claudeChat.saveBackendSettings(c,["codex"])})()')
    await click('#btn-settings-back-app')
    await expectDraft([first])
    await wait('!'+q(by('bot-group-member-'+third)), 'archived guest removed')
    await wait(q(dialog)+'.innerText.includes("补选")','replace unavailable guest')
    assert.ok(await js(q(by('bot-group-start'))+'.disabled'))
    await pick(second)
    await wait('!'+q(by('bot-group-start'))+'.disabled','ready after returning from setup')
    await expectDraft([first,second])
    await snap('restored-draft')
    dropReceipt = true
    await js('(()=>{const start='+q(by('bot-group-start'))+';start.click();start.click()})()')
    await ready(dialog+' [role=alert]')
    await wait('!'+q(by('bot-group-start'))+'.disabled','can confirm missing receipt')
    assert.equal(await value(by('bot-group-text')),topic)
    assert.match(await text(dialog+' [role=alert]'),/原样重试/)
    await snap('receipt-retry')
    await press('bot-group-start')
    await wait('!'+q(dialog),'single creation')
    const added=(await workspace()).threads.filter(row=>!['t0','t1'].includes(row.id))
    assert.equal(added.length,1)
    const [created]=added
    assert.equal(created.projectId,'p1')
    await groupDone(created.id)
    const group=await checkGroup(created.id,0,first,second)
    assert.equal(group[0].content,topic)
    pass('UX-07 · setup, cancel, add bot, pause, discard, missing guest, double submit and retry after a lost receipt')
    await press('group-leave')
    await press('group-leave-cancel')
    await fill('#chat-input','@'+firstName+' 请补充')
    await ready('.group-guest[data-addressed=true][data-bot-id="'+first+'"]')
    await fill('#chat-input','')
    await press('group-leave')
    await snap('end-confirmation')
    await press('group-leave-confirm')
    await ready(by('group-end-note'))
    await ready(by('group-recipient'))
    await openProject(conversation)
    await openProject(created.title)
    await ready(by('group-end-note'))
    assert.match(await text(by('group-recipient')), /普通助手/)
    const personalDraft='@'+secondName+' 请先核对费用'
    await fill('#chat-input',personalDraft)
    const beforeEdit=await groupHistory(created.id)
    const request=beforeEdit.find(row=>row.group.kind==='request')
    const editSelector='[data-transcript-item-id="'+request.id+'"] [aria-label="编辑消息"]'
    await click(editSelector)
    const editedTopic='@'+firstName+' 继续'
    await fill('.chat-message-edit textarea',editedTopic)
    assert.match(await text('.chat-message-edit__btn--submit'),/转到草稿/)
    await click('.chat-message-edit__btn--submit')
    await ready(by('group-edit-keep'))
    assert.equal(await value('#chat-input'),personalDraft)
    await snap('group-edit-conflict')
    await press('group-edit-keep')
    assert.equal(await value('#chat-input'),personalDraft)
    assert.equal(await value('.chat-message-edit textarea'),editedTopic)
    await click('.chat-message-edit__btn--submit')
    await press('group-edit-replace')
    await wait(q('#chat-input')+'.value==='+json(editedTopic),'public request moved to draft')
    await ready('.group-guest[data-addressed=true][data-bot-id="'+first+'"]')
    assert.equal(await has('.group-guest[data-addressed=true][data-bot-id="'+second+'"]'),false)
    assert.ok((await text('.composer-notices')).includes('群聊'))
    assert.deepEqual(await groupHistory(created.id),beforeEdit)
    assert.equal(calls().length,4)
    await ready(by('group-end-note'))
    await snap('closed-group-edit')
    await fill('#chat-input','')
    pass('UX-08 · editing a group request never merges two recipients, cancellation keeps both drafts, explicit replacement does not send')
    const plain = await turn('你们再聊聊，能不能先借？POST_GROUP_PRIVATE',created.id)
    assert.equal(plain.kind,'chat')
    assert.equal(plain.postGroupPrivate,true)
    await fill('#chat-input','POST_GROUP_PRIVATE DRAFT')
    await press('group-reinvite')
    assert.equal(await value(by('group-reinvite-text')),'')
    assert.equal(await js('document.querySelectorAll('+json(by('group-review-member')+':checked')+').length'),2)
    await press('group-reinvite-cancel')
    assert.equal(await value('#chat-input'),'POST_GROUP_PRIVATE DRAFT')
    assert.equal(calls().length,5)
    await press('group-reinvite')
    await set('group-reinvite-text','NEW_PUBLIC_TOPIC 借用设备需要多久？')
    await snap('review-new-topic')
    await press('group-reinvite-start')
    await groupDone(created.id,group.length)
    const reinvited=calls().slice(5)
    assert.deepEqual(reinvited.map(c=>c.kind),['plan','guest','guest','review'])
    assert.ok(reinvited.every(c=>c.newTopic&&!c.postGroupPrivate&&!c.resumed&&!c.global&&!c.local))
    assert.equal(await value('#chat-input'),'POST_GROUP_PRIVATE DRAFT')
    await ready(by('group-end-note'))
    await ready(by('group-manage'))
    pass('UX-08 · cancellation, recipient after opening again, one assistant request and isolated reinvitation')

    // The first roster has already received its own question, but the window
    // did not get the receipt. A changed roster must start with a clean thread.
    await bridge({kind:'archive',id:third,revision:(await profileFor(third)).revision,archived:false})
    const before = new Set((await workspace()).threads.map(row=>row.id))
    await press('bot-create-group')
    await ready(dialog)
    await set('bot-group-project','p1')
    await pick(first)
    await pick(second)
    await set('bot-group-text','周五的读书会是否需要直播？')
    await wait('!'+q(by('bot-group-start'))+'.disabled','original guests ready')
    dropReceipt=true
    await press('bot-group-start')
    await ready(dialog+' [role=alert]')
    const previous=(await workspace()).threads.find(row=>!before.has(row.id))
    await groupDone(previous.id)
    const previousHistory=await groupHistory(previous.id)
    const marker=calls().length
    await pick(second)
    await pick(third)
    await set('bot-group-text','下周适合读哪本书？请各推荐一本。')
    assert.match(await text(dialog+' [role=alert]'),/新建群聊.*不带入/)
    await snap('receipt-change')
    await press('bot-group-start')
    await wait('!'+q(dialog),'changed guest accepted')
    const another=(await workspace()).threads.find(row=>!before.has(row.id)&&row.id!==previous.id)
    assert.ok(another,'a recipient change after lost delivery confirmation must not reuse the previous group')
    await groupDone(another.id)
    assert.deepEqual(await groupHistory(previous.id),previousHistory)
    assert.deepEqual((await groupHistory(another.id))[0].group.members.map(p=>p.bot.id).sort(),[first,third].sort())
    const replacement=calls().slice(marker)
    assert.equal(replacement.length,4)
    assert.ok(replacement.every(c=>!c.priorTopic && c.replacementTopic))
    pass('UX-08 · a changed roster after a lost receipt starts a separate discussion without the old topic')

    // Use the actual project bridge and persisted hydration, not only the component fixture.
    await openProject(conversation)
    const baseCount=calls().length
    const originalQuestion='[data-transcript-item-id="user"] [aria-label="编辑消息"]'
    await ready(originalQuestion)
    await click(originalQuestion)
    const targetedEdit='请 @'+firstName+' 核对房租'
    await fill('.chat-message-edit textarea',targetedEdit)
    assert.match(await text('.chat-message-edit__btn--submit'),/转到草稿/)
    await click('.chat-message-edit__btn--submit')
    assert.equal(await value('#chat-input'),targetedEdit)
    assert.equal(calls().length,baseCount)
    assert.deepEqual((await thread('t0')).chatState.items.map(m=>m.content),['Existing question','Existing answer'])
    await fill('#chat-input','')
    await click(originalQuestion)
    const replacementQuestion='把普通问题改成一句话，再核对结果'
    await fill('.chat-message-edit textarea',replacementQuestion)
    await click('.chat-message-edit__btn--submit')
    await wait(async()=> (await thread('t0')).chatState.items.some(item=>
      item.role==='assistant' && item.status==='done' && item.content.includes('Local fixture done.')),'accepted project edit')
    const messages=(await thread('t0')).chatState.items.filter(item=>item.type==='message')
    assert.deepEqual(messages.filter(item=>item.role==='user').map(item=>item.content),[replacementQuestion])
    assert.equal(messages.some(item=>item.content==='Existing answer'),false)
    assert.equal(calls().length,baseCount+1)
    assert.equal(await has('.chat-message-edit'),false)
    pass('Ordinary edit through the project bridge replaces the original answer and starts exactly one request')
  }

  async function homeJourney() {
    const personal=join(home,'.agentos'), saved=join(dir,'created.json')
    const {first,second,groupId,backup}=read(saved)
    const receipt=read(join(personal,'.home-v1.json'))
    const bot=join(personal,'bots',first)
    assert.equal(fs.readFileSync(join(bot,'workspace','keep.txt'),'utf8'),'my file')
    assert.equal(read(join(profile,'bots',first,'agent.json')).version,1)
    assert.equal(read(join(bot,'agent.json')).version,2)
    assert.equal((await profileFor(first)).instructions,instruction)
    assert.equal((await memories(first))[0].text,globalNote)
    if(phase==='home-cleared'){
      const state=await workspace()
      assert.ok(!state?.threads.length && state.projects.length === 1 && state.projects[0].id === 'personal-home:default')
      assert.equal(receipt.backup,backup)
      assert.ok(fs.existsSync(join(personal,'backups',backup,'chat-workspace.json')))
      assert.equal(read(join(profile,'chat-workspace.json')).threads.length,3)
      pass('Clear followed by cold restart never reimports retained legacy data, profiles and backups remain intact')
      return
    }
    assert.equal((await thread('old-private')).chatState.items[0].content,privatePrompt)
    assert.equal((await groupHistory('t0'))[2].content,'Old public conclusion')
    const groupRoot=join(personal,'groups')
    const archived=fs.readdirSync(groupRoot).find(id=>id.startsWith('project-'))
    assert.equal(read(join(groupRoot,archived,'group.json')).threadId,'t0')
    assert.equal(read(join(groupRoot,archived,'memory','shared.json'))[0].text,'Old public conclusion')
    if(phase==='home-clear'){
      const folder=join(groupRoot,(await thread(groupId)).projectId.slice('group-home:'.length))
      assert.equal((await workspace()).threads.length,4)
      const keep=join(folder,'workspace','keep.txt')
      fs.writeFileSync(keep,'retained data')
      await js('window.desktop.clearChatWorkspaceData()')
      await js('localStorage.removeItem("CodeX-UI-Template-chat-workspace-v1")')
      await session.defaultSession.flushStorageData()
      assert.ok(!fs.existsSync(join(folder,'group.json')))
      assert.ok(!fs.existsSync(join(folder,'memory','shared.json')))
      assert.equal(fs.readFileSync(keep,'utf8'),'retained data')
      pass('Clearing sessions preserves user files and removes derived group records')
      return
    }
    if(phase==='home-migrate'){
      await wait('document.body.innerText.includes("Old public conclusion")','existing group in renderer')
      await snap('migrated-group')
      await submit('@'+firstName+' 继续上次的讨论。')
      await groupDone('t0',3)
      markerChecks(calls().at(-1),{kind:'guest',first:true})
      pass('Old group reopens and addresses one original member without private notes')
      await expanded(first,'bot-thread-old-private')
      await press('bot-thread-old-private')
      await wait('document.body.innerText.includes("Old private answer")','old private thread')
      const reply=await turn('再检查一条材料','old-private')
      assert.ok(reply.global && reply.first && !reply.second)
      await snap('migrated-private')
      pass('Old private thread continues with original Bot, private memory and files')
      await press('bot-create-group')
      await set('bot-group-project','')
      await press('bot-group-member-'+first)
      await press('bot-group-member-'+second)
      await set('bot-group-text','普通群聊的独立议题')
      await wait('!'+q(by('bot-group-start'))+'.disabled','ordinary group ready')
      await snap('standalone-draft')
      const before=calls().length
      dropReceipt=true
      await press('bot-group-start')
      await ready('dialog[open] [role=alert]')
      await press('bot-group-start')
      await wait('!'+q(by('bot-group-start')),'accepted after lost response')
      const groups=(await workspace()).threads.filter(t=>t.projectId.startsWith('group-home:'))
      assert.equal(groups.length,1)
      const id=groups[0].id
      await groupDone(id)
      await checkGroup(id,before,first,second)
      await ready(by('bot-thread-'+id))
      await snap('standalone-thread')
      write(saved,{first,second,groupId:id,backup:receipt.backup})
      pass('Standalone group uses a single history, including after retry')
    }else{
      assert.equal(receipt.backup,backup)
      assert.equal((await workspace()).threads.length,4)
      assert.ok((await thread('old-private')).chatState.items.some(x=>x.content==='再检查一条材料'))
      const folder=join(groupRoot,(await thread(groupId)).projectId.slice('group-home:'.length))
      assert.ok(fs.statSync(join(folder,'workspace')).isDirectory())
      assert.equal(read(join(folder,'group.json')).threadId,groupId)
      assert.equal(read(join(folder,'memory','shared.json')).length,1)
      await press('bot-thread-'+groupId)
      await wait('document.body.innerText.includes("普通群聊的独立议题")','standalone group after restart')
      await submit('@'+secondName+' 继续讨论。')
      await groupDone(groupId,5)
      markerChecks(calls().at(-1),{kind:'guest',second:true})
      await openProject(conversation)
      await wait('document.body.innerText.includes("继续上次的讨论。")','retained original group replies')
      await snap('reopened-project-group')
      await js('localStorage.setItem("CodeX-UI-Template-chat-workspace-v1",'+json(json(read(join(profile,'chat-workspace.json'))))+')')
      await session.defaultSession.flushStorageData()
      pass('Cold restart keeps both groups, routes to original members and preserves old and new messages')
    }
  }

  async function checkInternalMenu(name) {
    await click('.composer-add')
    await ready('.composer-add-menu:popover-open .composer-attach')
    assert.equal(await has('.composer-add-menu [data-prefix="@file:"]'),false)
    assert.equal(await has(by('branch-thread')),false)
    await snap(name)
    await click('.composer-add')
    await wait('!'+q('.composer-add-menu:popover-open'),'attachment menu closed')
  }

  async function chatExperience() {
    const {first, second} = read(join(dir,'created.json'))
    const audience = by('group-audience')
    const guest = id => '.group-guest[data-bot-id="'+id+'"]'
    const groupButton = by('bot-create-group')
    const input = '#chat-input'
    const fork = '.chat-message-action[aria-label="分叉对话"]'
    await ready(audience)
    assert.match(await text(audience), /主持回答/)
    assert.ok(await has(fork), 'project threads retain fork')
    await press('group-manage')
    await click('.group-advanced summary')
    await fill('.group-advanced label:first-child select','250000')
    await fill('.group-advanced label:last-child select','2')
    await press('group-options-cancel')
    await press('group-manage')
    assert.equal(await value('.group-advanced label:first-child select'),'120000')
    assert.equal(await value('.group-advanced label:last-child select'),'1')
    await press('group-options-cancel')
    pass('Cancel restores both discussion limits')

    await press('bot-create-group')
    await press('bot-group-member-'+first)
    await wait(q('#bot-group-next')+'?.innerText.includes("再选一位")','one guest left')
    await press('bot-group-member-'+second)
    await wait(q('#bot-group-next')+'?.innerText.includes("问题")','topic required')
    const topic = '周五读书会如何安排？'
    await set('bot-group-text',topic)
    await press('bot-group-cancel')
    await wait(q(groupButton)+'.innerText.includes("草稿")','resume draft label')
    await press('bot-create-group')
    assert.equal(await value(by('bot-group-text')),topic)
    assert.equal(calls().length,0)
    await press('bot-group-start')
    await wait('!'+q(by('bot-group-dialog')))
    const created = (await workspace()).threads.find(row=>row.projectId==='p0' && row.id!=='t0')
    await groupDone(created.id)
    await checkGroup(created.id,0,first,second)
    await ready('.group-speaker[data-kind="summary"]')
    assert.match(await text('.group-speaker[data-kind="summary"]'), /主持总结/)
    assert.doesNotMatch(await text('.group-speaker[data-kind="summary"]'), /Token/)
    await click('.group-speaker[data-kind="summary"] summary')
    assert.match(await text('.group-speaker[data-kind="summary"]'), /40 Token/)
    await noOverflow('.group-status')
    pass('Group draft, first round, summary and on-demand usage')

    await press('group-ask-everyone')
    await fill(input,'@'+firstName+' 请单独回答')
    assert.equal(await js(q(by('group-ask-everyone'))+'.disabled'),true)
    assert.equal(await js(q(guest(second))+'.getAttribute("aria-pressed")'),'false')
    assert.match(await text(audience),/点名/)
    win.setContentSize(940,700)
    await wait('innerWidth===940 && innerHeight===700','narrow layout')
    await js(q('#chat-scroll-region')+'.scrollTop=0')
    await ready('#btn-scroll-bottom[data-visible]')
    await noOverflow('.group-status')
    assert.ok(await js(q('#btn-scroll-bottom')+'.getBoundingClientRect().bottom < '+
      q('.group-composer')+'.getBoundingClientRect().top'),'scroll button clears audience controls')
    await snap('narrow')
    nativeTheme.themeSource='dark'
    await wait('matchMedia("(prefers-color-scheme: dark)").matches','dark appearance')
    const contrast = await js(`(()=>{
      const style=getComputedStyle(${q(guest(first))})
      const ctx=document.createElement('canvas').getContext('2d')
      const luminance=color=>{
        ctx.fillStyle=color
        ctx.fillRect(0,0,1,1)
        const [r,g,b]=Array.from(ctx.getImageData(0,0,1,1).data,n=>n/255)
          .map(c=>c<=.04045 ? c/12.92 : ((c+.055)/1.055)**2.4)
        return .2126*r+.7152*g+.0722*b
      }
      const a=luminance(style.backgroundColor), b=luminance(style.color)
      return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)
    })()`)
    assert.ok(contrast>=4.5,'dark selected guest contrast: '+contrast.toFixed(1))
    await snap('dark')
    nativeTheme.themeSource='light'
    win.setContentSize(1280,850)
    pass('Narrow chat keeps the scroll button above group controls')
    await click('#btn-send')
    await groupDone(created.id,5)
    assert.equal(calls().length,5)
    assert.equal(calls().at(-1).first,true)
    await submit('@'+firstName+' '+stopPrompt)
    await ready(by('group-stop'))
    await wait(()=>calls().length===6,'guest started')
    await click(guest(second))
    await fill(input,'只问你一个问题')
    await ready(by('group-host-only'))
    await press('group-host-only')
    assert.match(await text(audience),/中断.*讨论/)
    assert.match(await text(audience),/只问主持/)
    await snap('interrupt')
    await press('group-stop')
    await groupDone(created.id,7,'stopped')
    assert.equal(await value(input),'只问你一个问题')
    pass('Named guest overrides all, stopping preserves an unsent follow-up')

    await expanded(second,'bot-start-private-'+second)
    await press('bot-start-private-'+second)
    await wait(async()=>(await privates(second)).length===1,'private chat started')
    const [privateThread]=await privates(second)
    await ready(by('bot-thread-'+privateThread.id)+'[aria-current=page]')
    const codex = '#composer-model-trigger[data-backend=codex]'
    await wait(visible(by('switch-model-codex'))+' || '+visible(codex),'private chat model available')
    if (await has(by('switch-model-codex'))) await press('switch-model-codex')
    await ready(codex)
    await checkInternalMenu('private-menu')
    await submit('/files')
    await wait('document.body.innerText.includes("没有关联项目")','file command offers a direct attachment')
    assert.equal(await value(input),'/files')
    const followup='这条先不要发'
    await turn(busyPrompt,privateThread.id,async()=>{
      await fill(input,followup)
      await js(q(input)+'.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}))')
      await wait('document.body.innerText.includes("还没发出")','busy input notice')
      await snap('busy-draft')
    })
    assert.equal(await value(input),followup)
    assert.equal(await has(fork),false,'no invalid private fork action')
    const before=(await workspace()).threads.length
    await ready('#btn-send[aria-label="发消息"]')
    await fill(input,'/new')
    await wait(q('.composer-autocomplete-option')+'?.innerText.includes("新建私聊")','private command destination')
    await snap('private-command')
    await click('#btn-send')
    await wait(async()=>(await privates(second)).length===2,'new chat stays private')
    const next=(await privates(second)).find(t=>t.id!==privateThread.id)
    await ready(by('bot-thread-'+next.id)+'[aria-current=page]')
    assert.equal((await workspace()).threads.length,before+1)
    assert.equal(calls().length,7)
    await press('bot-thread-'+privateThread.id)
    await wait(q(input)+'.value===""','consumed command stays out of the old draft')
    pass('Private entry, busy draft, no unsupported fork and /new stays with the same bot')
  }

  try {
    await load()
    if (chatUX) await chatExperience()
    else if (emptyHome) {
      const file=join(dir,'empty-group.json')
      if(phase==='empty-first'){
        await press('bot-create-group')
        await ready(by('bot-group-project'))
        assert.equal(await value(by('bot-group-project')),'')
        const add=async (name,instructions)=>(await bridge({kind:'save',draft:{name,instructions,role:'研究'}})).savedId
        const first=await add(firstName,instruction)
        const second=await add(secondName,secondInstruction)
        await click('dialog[open] header button')
        await press('bot-create-group')
        for(const bot of [first,second]) await press('bot-group-member-'+bot)
        await set('bot-group-text','从空白开始')
        // A fresh profile can have tools available but no chosen account.
        const model=by('bot-group-dialog')+' '+by('side-model')
        await wait('!'+q(by('bot-group-start'))+'.disabled || ('+visible(model)+' && !'+q(model)+'.disabled)',
          'moderator available for explicit selection')
        if(await js(q(by('bot-group-start'))+'.disabled')) {
          assert.equal(await value(model),'')
          assert.equal(calls().length,0)
          await fill(model,cliModel)
        }
        await wait('!'+q(by('bot-group-start'))+'.disabled','ready without a project')
        await press('bot-group-start')
        await wait('!'+q(by('bot-group-start')),'created without project')
        const state=await workspace()
        assert.deepEqual([state.projects.length,state.threads.length],[2,1])
        assert.ok(state.projects.some(p=>p.id==='personal-home:default'))
        const id=state.threads[0].id
        assert.ok(state.projects.some(p=>p.id.startsWith('group-home:') && p.id===state.threads[0].projectId))
        await groupDone(id)
        await checkGroup(id,0,first,second)
        await snap('ordinary-no-project')
        await checkInternalMenu('ordinary-menu')
        await submit('/new')
        await wait('document.body.innerText.includes("普通群聊不支持子对话")','no child thread in a standalone group')
        assert.equal(await value('#chat-input'),'/new')
        assert.equal((await workspace()).threads.length,1)
        assert.equal(calls().length,4)
        await fill('#chat-input','')
        write(file,{id})
        pass('A first group is usable with no project or prior workspace')
      }else{
        const {id}=read(file)
        await press('bot-thread-'+id)
        await wait('document.body.innerText.includes("从空白开始")','first group is restored')
        await submit('@'+firstName+' 再讨论一轮')
        await groupDone(id,5)
        assert.equal((await workspace()).threads.length,1)
        pass('New group is accessible after restart without adding a project')
      }
    }
    else if(phase==='home-isolated'){
      assert.match(await js('window.desktop.workspaceNamespace'),/^[a-f0-9]{64}$/)
      assert.equal((await profiles()).length,0)
      assert.equal((await workspace())?.threads.length??0,0)
      assert.ok(fs.existsSync(join(home,'alternate','.home-v1.json')))
      assert.equal(read(join(home,'.agentos','sessions','chat-workspace.json')).threads.length,4)
      pass('Explicit empty root does not inherit the main profile, legacy data or browser mirror')
    }
    else if (homeChecks) await homeJourney()
    else if (phase==='legacy-edit') {
      await wait('document.body.innerText.includes("Existing answer")')
      await click('[data-transcript-item-id="user"] [aria-label="编辑消息"]')
      const draft='旧窗口里的修改'
      await fill('.chat-message-edit textarea',draft)
      rejectReset=true
      await click('.chat-message-edit__btn--submit')
      await wait(()=>!rejectReset,'legacy reset invoked')
      await ready('.chat-message-edit [role=alert]')
      assert.equal(await value('.chat-message-edit textarea'),draft)
      assert.ok(await js('document.body.innerText.includes("Existing answer")'))
      assert.equal(calls().length,0)
      await click('.chat-message-edit__btn--submit')
      await wait('document.body.innerText.includes("Local fixture done.")','legacy edited reply')
      assert.equal(calls().length,1)
      assert.equal(calls()[0].resumed,false)
      assert.equal(await has('.chat-message-edit'),false)
      assert.ok(!await js('document.body.innerText.includes("Existing answer")'))
      await submit('第二句接着问')
      await wait('document.body.innerText.split("Local fixture done.").length === 3','immediate legacy follow-up')
      assert.equal(calls().length,2)
      assert.equal(calls()[1].resumed,true)
      pass('Legacy reset failure keeps both versions, then retry and immediate follow-up each submit once')
      rejectSave=true
      const unsent='保存恢复后再发送这一条'
      await submit(unsent)
      await wait('document.body.innerText.includes("上一轮还没保存")','resume failure notice')
      assert.equal(await value('#chat-input'),unsent)
      assert.equal(calls().length,2)
      rejectSave=false
      await click('#btn-send')
      await wait('document.body.innerText.split("Local fixture done.").length === 4','retry after storage recovery')
      assert.equal(calls().length,3)
      assert.equal(calls()[2].resumed,true)
      pass('Failed persistence keeps the follow-up draft, storage recovery resumes the same session once')
    } else if (phase==='draft') {
      await wait('document.body.innerText.includes("Existing answer")')
      await submit('给我创建一位校对助手')
      await ready('.bot-draft-card button')
      await snap('chat-draft')
      await click('.bot-draft-card button')
      await ready(by('bot-manager'))
      assert.equal(await value(by('bot-name')),'校对助手')
      assert.equal((await profiles()).length,0)
      await set('bot-request','DRAFT_WEEKLY')
      await press('bot-generate')
      await set('bot-name','保留手改')
      await ready('.bot-manager .bot-draft-card button')
      assert.equal(await value(by('bot-name')),'保留手改')
      await click('.bot-manager .bot-draft-card button')
      assert.equal(await value(by('bot-name')),'周报审稿人')
      await press('bot-close')
      await press('bot-confirm')
      await wait('!'+q(by('bot-manager')))
      assert.equal((await profiles()).length,0)
      pass('AC-2 · chat preview, manual edits, explicit adoption and discard')
      win.webContents.send('bots:open-draft',{name:'SDK 草稿',role:'检查',instructions:'检查来源'})
      await ready(by('bot-manager'))
      assert.equal(await value(by('bot-name')),'SDK 草稿')
      assert.equal((await profiles()).length,0)
      await saveAs('SDK 草稿')
      assert.equal((await profiles()).length,1)
      pass('AC-3 · host event opens editable draft and saves only once')
    } else if (phase==='first-use') await firstUseGroups()
    else if(phase==='create')await create()
    else if(phase==='restore')await restore()
    else await sidebarGroup()
    assert.deepEqual(errors,[],'renderer errors')
    save('passed')
    app.exit(0)
  } catch(error){
    console.error(error.stack,errors)
    if(win&&!win.isDestroyed()){
      await snap('failure').catch(()=>{})
      console.log(await js('document.body.innerText.slice(-1200)').catch(()=>null))
    }
    save('failed',String(error))
    app.exit(1)
  }
}

if(process.versions.electron)inElectron().catch(error=>{console.error(error);process.exit(1)})
else runDesktop()
