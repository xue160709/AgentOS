const assert=require('node:assert/strict')
module.exports=async({check,record,checkpoint,metric,category,ready,find,visible,shown,pointer,key,active,evaluate,until,selected,focusOn,leave,open,text,entry,cat,finder,trigger,back,comfort,pause,nativeTheme,win,wc})=>{
  const frame=async (w,h,dark)=>{
    win.setContentSize(w,h)
    nativeTheme.themeSource=dark?'dark':'light'
    win.setBackgroundColor(dark?'#242424':'#f5f5f5')
    await until(()=>evaluate((w,d)=>Math.abs(innerWidth-w)<2&&matchMedia('(prefers-color-scheme:dark)').matches===d,w,dark),'window '+w+' dark '+dark)
    await pause(350)
  }
  const summary=[]
  const inspect=async label=>{
    const m=await metric(label)
    summary.push([label,m.over])
    await checkpoint('07-'+label)
    assert.equal(m.body[0],m.body[1],'document horizontal scrolling')
    return m
  }
  const findTarget=async (locale,label)=>{
    await find(locale==='zh'?'护眼':'eye comfort')
    await ready('.settings-find-result');await inspect(label+'-match')
    await key('Enter');await ready(comfort);await until(()=>focusOn(comfort),'target focus')
    assert.equal(await selected(comfort),false);assert.ok(await visible('#settings-comfort'))
    assert.equal((await active()).focusVisible,true)
    await inspect(label+'-focus')
  }
  const keyReturn=async()=>{
    await pointer(trigger);await until(()=>focusOn(finder),'menu focus')
    await key('Escape');assert.equal(await shown(finder),false);assert.ok(await focusOn(trigger))
    await key('Tab',8)
    assert.ok(await focusOn(back),'Shift Tab focuses back')
    assert.ok((await active()).focusVisible)
    await key('Enter');await ready(entry)
  }
  await check('AC-07-zh',async()=>{
    await frame(1280,820,false);await inspect('zh-light-models')
    await findTarget('zh','zh-wide')
    await category('search');await ready('[data-testid="web-search-mode-options"]')
    await frame(640,680,true);await inspect('zh-dark-search')
    await pointer(trigger);await ready(finder);await inspect('zh-compact-menu')
    await key('Escape');assert.ok(await focusOn(trigger))
    await key('Enter');await ready(finder);assert.ok(await focusOn(finder))
    await key('Tab');assert.ok(await focusOn(cat('general')));await inspect('zh-keyboard-menu')
    await key('Enter');await ready('#model-tools-title')
    assert.equal(await shown(finder),false);assert.ok(await visible('#model-tools-title'))
    await inspect('zh-dark-models')
    await findTarget('zh','zh-compact')
    await keyReturn();await checkpoint('07-zh-keyboard-return')
  })
  await check('AC-07-locale',async()=>{
    await frame(1280,820,false)
    if(await shown(entry))await open()
    await category('skills');await ready('#settings-locale-select')
    await evaluate(()=>{const el=document.querySelector('#settings-locale-select');el.focus();Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,'en');el.dispatchEvent(new Event('change',{bubbles:true}))})
    await ready('dialog[open] #settings-language-restart-title');await inspect('zh-restart')
    assert.match(await text('dialog[open]'),/退出|重启/)
    await pointer('dialog[open] .btn-ghost')
    await until(async()=>!await shown('dialog[open]'),'later')
    await inspect('zh-later')
    await leave()
    const reloaded=new Promise(r=>wc.once('did-finish-load',r))
    wc.reload();await reloaded;await ready(entry)
    assert.match(await text(entry),/Global settings/i)
    await checkpoint('07-en-application');await open()
  })
  await check('AC-07-en',async()=>{
    await frame(1280,820,true)
    assert.equal(await evaluate(s=>document.querySelector(s).getAttribute('aria-label'),finder),'Find a setting')
    await inspect('en-dark-models');await findTarget('en','en-wide')
    await frame(640,680,false);await inspect('en-light-general')
    await category('general');await ready('#model-tools-title');await inspect('en-light-models')
    await category('search');await ready('[data-testid="web-search-mode-options"]');await inspect('en-light-search')
    await pointer('input[name="web-search-mode"][value="agentos"]')
    await ready('input[name="web-search-provider"][value="brave"]')
    await pointer('input[name="web-search-provider"][value="brave"]');await ready('#search-key-help')
    await inspect('en-light-custom')
    await findTarget('en','en-compact')
    await pointer(trigger);await ready(finder);await inspect('en-menu')
    await key('Escape');await key('Tab',8);assert.ok(await focusOn(back))
    await inspect('en-return-focus');await key('Enter');await ready(entry)
    await frame(1280,820,false);await checkpoint('07-en-return')
    record('measured layouts',summary)
  })
}
