const {join}=require('node:path'), fs=require('node:fs')
const assert=require('node:assert/strict')
const j=JSON.stringify
module.exports=async ({win,wc,shot,pause,nativeTheme,out,home,profile,test,audit,control,fixtureProject})=>{
  const evaluate=(fn,...args)=>wc.executeJavaScript('('+fn.toString()+')(...'+j(args)+')',true)
  const cdp=(method,payload)=>wc.debugger.sendCommand(method,payload)
  const until=async(fn,why='readiness',timeout=30000)=>{
    const end=Date.now()+timeout
    let last
    while(Date.now()<end){last=await fn();if(last)return last;await pause(120)}
    throw Error('Timeout: '+why+' ('+j(last)+')')
  }
  let current='00-setup', bugs=0
  const record=(event,data)=>{fs.appendFileSync(join(out,current+'.jsonl'),j({time:new Date(),event,data})+'\n');console.log(current,event,typeof data==='string'?data.slice(0,180):'')}
  const text=(selector='body')=>evaluate(s=>document.querySelector(s)?.innerText??'',selector)
  const exists=s=>evaluate(s=>!!document.querySelector(s),s)
  const shown=s=>evaluate(s=>!!document.querySelector(s)?.getClientRects().length,s)
  const ready=s=>until(()=>shown(s),s)
  const active=()=>evaluate(()=>{const e=document.activeElement,r=e.getBoundingClientRect(),c=getComputedStyle(e),track=e.nextElementSibling?getComputedStyle(e.nextElementSibling):null;return {element:e.tagName,id:e.id,name:e.getAttribute('aria-label')||e.dataset.mmLabel||e.innerText?.slice(0,50),focusVisible:e.matches(':focus-visible'),outline:c.outline,shadow:c.boxShadow,trackOutline:track?.outline,trackShadow:track?.boxShadow,rect:[r.left,r.top,r.width,r.height],window:[innerWidth,innerHeight]}})
  const checkpoint=async label=>{
    record(label,{url:await evaluate(()=>location.hash),focus:await active(),body:(await text()).slice(0,6500)})
    await shot(label)
  }
  const pointer=async(s,n=0)=>{
    await ready(s)
    await evaluate((s,n)=>document.querySelectorAll(s)[n].scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'}),s,n)
    await pause(100)
    const point=await evaluate((s,n)=>{
      const el=document.querySelectorAll(s)[n],r=el.getBoundingClientRect(),x=Math.floor((r.left+r.right)/2),y=Math.floor((r.top+r.bottom)/2)
      const hit=document.elementFromPoint(x,y)
      return {x,y,hit:el.contains(hit),viewport:[innerWidth,innerHeight],label:el.getAttribute('aria-label')||el.dataset.mmLabel||el.innerText?.slice(0,45),blockedBy:el.contains(hit)?null:hit?.outerHTML.slice(0,140),enabled:!el.disabled}
    },s,n)
    record('click '+s,{index:n,...point})
    assert.ok(point.hit&&point.enabled,'Occluded or disabled: '+s+' '+j(point))
    const {x,y}=point
    await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x,y})
    await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1})
    await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1})
    await pause(190)
  }
  const key=async(code,modifiers=0)=>{
    const mapped={Enter:13,Escape:27,Tab:9,Space:32,ArrowDown:40,ArrowUp:38}
    const payload={key:code==='Space'?' ':code,code,windowsVirtualKeyCode:mapped[code],nativeVirtualKeyCode:mapped[code],modifiers}
    await cdp('Input.dispatchKeyEvent',{type:'keyDown',...payload,...(code==='Enter'?{text:'\r'}:code==='Space'?{text:' '}:{})})
    await cdp('Input.dispatchKeyEvent',{type:'keyUp',...payload})
    await pause(195);record('keyboard '+code,await active())
  }
  const insert=async value=>{await cdp('Input.insertText',{text:value});await pause(220)}
  const selected=s=>evaluate(s=>!!document.querySelector(s)?.checked,s)
  const disabled=s=>evaluate(s=>!!document.querySelector(s)?.disabled,s)
  const focusOn=s=>evaluate(s=>document.activeElement===document.querySelector(s),s)
  const visible=s=>evaluate(s=>{const el=document.querySelector(s);if(!el)return false;const r=el.getBoundingClientRect();return r.width>0&&r.top>=0&&r.bottom<=innerHeight+1&&r.left>=0&&r.right<=innerWidth+1&&el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))},s)
  const finder='.settings-finder input',trigger='.settings-navigation-toggle',back='#btn-settings-back-app',entry='#btn-footer-settings',comfort='#settings-comfort input'
  const cat=k=>'[data-settings-category="'+k+'"]'
  const find=async value=>{
    if(!await shown(finder))await pointer(trigger)
    await pointer(finder);await insert(value)
    await until(()=>evaluate(v=>document.querySelector('.settings-finder input')?.value===v,value),'finder input')
  }
  const open=async()=>{await ready(entry);await pointer(entry);await ready('#model-tools-title');await pause(450)}
  const leave=async()=>{await pointer(back);await ready(entry)}
  const category=async id=>{
    if(!await shown(cat(id)))await pointer(trigger)
    await pointer(cat(id))
    await until(()=>evaluate(k=>location.hash.includes('settings/'+k),id),'navigated '+id)
    await pause(480)
  }
  const prefs=()=>JSON.parse(fs.readFileSync(join(profile,'desktop-preferences.json'),'utf8'))
  const check=async(id,fn)=>{
    current=id
    try{record('start',id);await fn();record('all automated checks passed',id)}
    catch(e){bugs++;record('check needs review',e.stack);console.error(e);await checkpoint(id+'-inspect').catch(()=>{})}
  }
  const metric=async(label)=>{
    const v=await evaluate(()=>{
      const selector='.app-main,.app-main-inner,.settings-page,.settings-stack,.settings-page-header,.settings-lede,.settings-section-heading,.settings-field-row__hint,.settings-field-row__label,.settings-select-row__lede,.app-main h1,.app-main h2,.app-main h3,.app-main button,.search-choice strong,.search-choice small,.settings-nav-list,.settings-navigation-toggle,#btn-settings-back-app,.settings-navigation .app-nav-item'
      let measured=0;const over=[]
      for(const e of document.querySelectorAll(selector)){
        const r=e.getBoundingClientRect();if(!r.width||!r.height)continue;measured++
        if((e.clientWidth>0&&e.scrollWidth>e.clientWidth+3)||r.left< -2||r.right>innerWidth+2)over.push({el:e.tagName+' '+e.className,text:e.innerText?.slice(0,60),rect:[r.left,r.right],width:[e.scrollWidth,e.clientWidth]})
      }
      const nav=document.querySelector('.settings-nav-list')
      return {measured,over,navState:getComputedStyle(nav).display,window:[innerWidth,innerHeight],body:[document.body.clientWidth,document.body.scrollWidth],dark:matchMedia('(prefers-color-scheme:dark)').matches}
    })
    record('layout '+label,v)
    return v
  }
  await until(()=>evaluate(()=>document.readyState==='complete'&&!!document.getElementById('app')?.children.length),'app mount')
  if(test.startsWith('empty-')){
    await ready('[data-testid="initial-bots"]')
    await checkpoint('00-empty-start')
    await pointer('[data-testid="initial-bots"]')
  }
  await ready(entry);if(test==='primary')await until(async()=>(await text()).includes(fixtureProject),'project visible before opening settings',16000).catch(async e=>{await checkpoint('00-unavailable');throw e});await checkpoint('00-start')
  await open()
  if(test.startsWith('empty-')){
    const id=test.slice('empty-'.length)
    await check('AC-05-empty-'+id,async()=>{
      await category(id);await checkpoint('05-empty-'+id)
      const body=await text()
      assert.match(body,/选择或新增一个项目/);assert.match(body,id==='mcp'?/文档、笔记等外部工具/:/偏好和它要扮演的角色/)
      assert.ok(await evaluate(()=>[...document.querySelectorAll('.app-main button')].some(el=>!el.disabled&&/新增|添加|新建|选择/.test(el.innerText))),'actionable empty CTA')
      await require('./add-project.cjs')({id,control,audit,home,fixtureProject,record,checkpoint,open,leave,category,shown,visible,ready,pointer,until,text,evaluate,pause,wc,entry,cat})
    })
    return bugs?2:0
  }
  if(test==='primary'){
    await check('AC-02',async()=>{
      await ready('[data-testid="settings-model-provider-list"]');await pause(450)
      await checkpoint('02-models-initial')
      const content=await text('#panel-settings')
      assert.match(content,/聊天只需连接一个 AI 工具/);assert.match(content,/我的模型（可选）/)
      assert.match(content,/收费|费用/);assert.match(content,/Git 版本管理/);assert.match(content,/普通聊天可跳过/);assert.ok((content.match(/未安装/g)||[]).length>=4)
      assert.ok(await visible('#model-tools-title'))
      const add='[aria-labelledby="settings-section-providers-heading"] .settings-section-header button'
      const accountCount=()=>evaluate(()=>document.querySelectorAll('[data-testid="settings-model-provider-list"] [role="listitem"]').length)
      const counts=[await accountCount(),audit.accountWrites]
      record('account state before',counts)
      assert.equal(counts[0],0);assert.equal(counts[1],0)
      await pointer(add)
      await ready('dialog[open] #claude-provider-preset-dialog-title')
      await checkpoint('02-choose-provider')
      await pointer('dialog[open] .settings-restart-dialog__actions button.btn-ghost')
      await until(async()=>!await shown('dialog[open]'),'dialog dismissed')
      await checkpoint('02-cancelled')
      assert.deepEqual([await accountCount(),audit.accountWrites],counts)
      assert.ok(await focusOn(add),'focus restored to opening control')
    })
    await check('AC-01-find',async()=>{
      const names=await text('#settings-navigation-list')
      assert.ok(names.includes('常用')&&names.includes('连接与项目')&&names.includes('系统')&&names.includes('联网搜索'))
      assert.equal(await evaluate(s=>document.querySelector(s).getAttribute('aria-label'),finder),'查找设置')
      const before=prefs().eyeComfortMode
      record('persisted eyeComfortMode before find',before)
      await find('护眼');await ready('.settings-find-result');await checkpoint('01-find')
      await key('Enter');await ready(comfort)
      await until(()=>focusOn(comfort),'keyboard focus in comfort switch')
      await checkpoint('01-located')
      assert.equal(await selected(comfort),before)
      assert.equal(prefs().eyeComfortMode,before);assert.ok(await visible('#settings-comfort'))
    })
    await check('AC-01-empty',async()=>{
      const count=()=>evaluate(()=>document.querySelectorAll('[data-settings-category]:not([disabled])').length)
      const n=await count()
      assert.ok(n>=8)
      await find('QQQ雪人2288');await checkpoint('01-empty')
      assert.match(await text('#settings-navigation-list'),/没找到相关设置/);assert.equal(await count(),0)
      await key('Escape');assert.equal(await count(),n);assert.ok(await focusOn(finder))
      await find('第二次空结果');await pointer('.settings-finder button');assert.equal(await count(),n)
      await checkpoint('01-restored')
      await leave();await checkpoint('01-returned');await open()
    })
    await check('AC-03-save',async()=>{
      await category('skills');await ready(comfort)
      await until(async()=>!await disabled(comfort),'desktop preferences hydrated')
      const before=prefs().eyeComfortMode
      assert.equal(await selected(comfort),before)
      assert.match(await text('#panel-settings'),/切换语言需重启，实时语音密钥需单独保存/)
      await checkpoint('03-settings')
      await pointer('#settings-comfort .settings-switch-track')
      await until(async()=>prefs().eyeComfortMode!==before&&await selected(comfort)!==before,'new value persisted')
      await checkpoint('03-saved')
      await leave();await open();await category('skills');await ready(comfort)
      await until(async()=>await selected(comfort)===!before,'roundtrip')
      record('after route reopen',{disk:prefs().eyeComfortMode,checked:await selected(comfort)})
      assert.equal(prefs().eyeComfortMode,!before)
      await checkpoint('03-reopened')
      await evaluate(()=>document.querySelector('#live-key-heading')?.scrollIntoView({block:'center',behavior:'instant'}))
      await checkpoint('03-voice')
      assert.ok(await shown('#live-key-heading'))
    })
    await check('AC-03-error',async()=>{
      await category('skills');await ready(comfort)
      await until(async()=>!await disabled(comfort),'preferences ready')
      const before=prefs().eyeComfortMode;control.failOnce=true
      await pointer('#settings-comfort .settings-switch-track')
      await until(async()=>(await text('#panel-settings')).includes('已保留原设置'),'failure feedback',6500)
      await checkpoint('03-failed-write')
      assert.equal(audit.preferenceInjected,1);assert.equal(await selected(comfort),before)
      assert.equal(prefs().eyeComfortMode,before);assert.equal(await disabled(comfort),false)
      await pointer('#settings-comfort .settings-switch-track')
      await until(async()=>await selected(comfort)===!before&&prefs().eyeComfortMode===!before,'successful retry')
      record('retry state',{before,after:prefs().eyeComfortMode,ui:await selected(comfort)})
      await checkpoint('03-retry')
      assert.doesNotMatch(await text('#panel-settings'),/已保留原设置/)
    })
    const mode=m=>'input[name="web-search-mode"][value="'+m+'"]',service=m=>'input[name="web-search-provider"][value="'+m+'"]'
    const testButton='[data-testid="web-search-provider-test"]',testStatus='[data-testid="web-search-provider-test-status"]',secret='[data-testid="web-search-key-pool-input-0"]'
    const choose=async s=>{await pointer(s);await until(()=>selected(s),'radio checked')}
    await check('AC-04-native',async()=>{
      await category('search');await ready(mode('native'));await checkpoint('04-native')
      assert.ok(await selected(mode('native')))
      assert.match(await text('#panel-settings-search'),/Claude Code 如何搜索网页/)
      assert.doesNotMatch(await text('#panel-settings-search'),/Key|web_search|测试连接|密钥|\[object|undefined/i)
      assert.ok(!await exists(secret)&&!await exists(testButton)&&!await exists(service('brave')))
    })
    await check('AC-04-custom',async()=>{
      await choose(mode('agentos'));await ready(testButton)
      await choose(service('duckduckgo'))
      assert.equal(await disabled(testButton),false);assert.equal(await exists(secret),false)
      await pointer(testButton);await ready(testStatus)
      await checkpoint('04-no-key-connection')
      assert.match(await text(testStatus),/DuckDuckGo.*2/)
      assert.deepEqual(audit.searchTest,[{mode:'agentos',provider:'duckduckgo'}])
      await choose(service('brave'));await ready(secret);await checkpoint('04-missing')
      assert.ok(!await exists(testStatus));assert.equal(await disabled(testButton),true)
      assert.match(await text('#search-key-help'),/密钥/);assert.ok(await visible('#search-key-help'))
      const virtual='not-a-real-credential-714'
      await pointer(secret);await insert(virtual);await pause(1350)
      const masked=()=>evaluate((s,v)=>{const a=document.querySelector(s);return a.type==='password'&&a.value===v},secret,virtual)
      assert.ok(await masked());assert.equal(await disabled(testButton),false)
      await checkpoint('04-masked')
      await choose(mode('native'));await pause(320)
      assert.ok(!await exists(secret)&&!await exists(testButton)&&!await exists(service('brave')))
      await checkpoint('04-native-again')
      await leave();await open();await category('search');await ready(mode('native'))
      assert.ok(await selected(mode('native')));assert.ok(!await exists(secret))
      await choose(mode('agentos'));await ready(secret)
      assert.ok(await selected(service('brave')));assert.ok(await masked())
      await checkpoint('04-restored')
      await category('general');await category('search');await ready(secret)
      assert.ok(await selected(mode('agentos'))&&await selected(service('brave'))&&await masked())
      assert.ok(!await exists(testStatus));await checkpoint('04-custom-reopened')
      await choose(service('tavily'));await ready(secret)
      assert.equal(await disabled(testButton),true)
      assert.equal(await evaluate(s=>document.querySelector(s).value.length,secret),0)
      await checkpoint('04-tavily-no-crossfill')
    })
    for(const id of ['mcp','agent','weixin','website-bindings'])await check('AC-05-'+id,async()=>{
      await category(id);await pause(440);await checkpoint('05-'+id)
      const body=await text('.app-main')
      if(id==='mcp'||id==='agent'){
        assert.ok(body.includes(fixtureProject));assert.match(body,id==='mcp'?/哪些项目|项目里单独启用/:/仅用于|仅.*项目/)
      }else if(id==='weixin'){
        assert.match(body,/仅连接本人的微信/);assert.match(body,/发送给当前模型/);assert.match(body,/获取新二维码|扫码登录/)
      }else{
        assert.match(body,/网站会收到任务进度和 AI 的回复/);assert.match(body,/网站上发起连接/);assert.match(body,/选择接收任务的项目/)
      }
    })
    await check('AC-06-update',async()=>{
      await category('updates');await checkpoint('06-updates')
      const body=await text('.app-main')
      assert.doesNotMatch(body,/这里会显示|点击.*安装/);assert.match(body,/此版本不支持在应用内检查或安装更新/)
      assert.equal(body.split(audit.electron).length,2,'runtime version appears only once')
    })
    await check('AC-06-developer',async()=>{
      await category('developer');await ready('#panel-settings-developer')
      const issue='#panel-settings-developer .settings-field-row__controls button'
      const marker=join(home,fixtureProject,'独立核验.md')
      const session=join(home,'.agentos','sessions','chat-workspace.json')
      const disk=()=>({marker:fs.readFileSync(marker,'utf8'),projects:JSON.parse(fs.readFileSync(session,'utf8')).projects.map(x=>[x.id,x.name]),prefs:prefs().eyeComfortMode})
      const before=disk()
      await checkpoint('06-developer')
      const content=await text('#panel-settings-developer')
      assert.match(content,/无法撤销/);assert.match(content,/保留项目文件/)
      for(let i=0;i<2;i++){
        await pointer(issue,i);await ready('dialog[open] #developer-clear-dialog-title')
        await checkpoint('06-confirm-'+i)
        const dialog=await text('dialog[open]');assert.match(dialog,/无法恢复/);assert.match(dialog,/影响/);assert.match(dialog,/保留/)
        await pointer('dialog[open] button.btn-ghost');await until(async()=>!await visible('dialog[open]'),'cancel clear')
        assert.equal(audit.clearInvokes,0);assert.deepEqual(disk(),before)
      }
      record('after both cancellations',{...disk(),clearInvokes:audit.clearInvokes})
      await leave();await checkpoint('06-safe-return');assert.ok((await text()).includes(fixtureProject))
    })
  }
  if(test==='compact') await require('./compact.cjs')({check,record,checkpoint,metric,category,ready,find,visible,shown,pointer,key,insert,active,evaluate,until,selected,focusOn,leave,open,text,entry,cat,finder,trigger,back,comfort,pause,nativeTheme,win,wc})
  return bugs?2:0
}
