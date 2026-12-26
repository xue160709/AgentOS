const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{join,dirname}=path
const {app,dialog,shell,WebContentsView}=require('electron')
const {run}=require('./project-app/window.cjs')
const stage=dirname(dirname(__dirname)), fixture=join(stage,'fixture'), pluginRoot=join(fixture,'.agentos/pages')
const {commit,hash}=JSON.parse(fs.readFileSync(join(stage,'lock.json')))
const j=JSON.stringify,external=join(stage,'external-demo'),name='本地页面样本',type=process.argv[2]
const audit=[],resourceErrors=[]
const visible=new WeakMap(),show=WebContentsView.prototype.setVisible
WebContentsView.prototype.setVisible=function(flag){const result=show.call(this,flag);visible.set(this,flag);return result}
shell.openExternal=shell.openPath=async()=>{throw Error('Unexpected OS navigation')}
app.on('web-contents-created',(_e,w)=>{
  w.on('console-message',(_e,level,text)=>{if(level>=3&&w.getURL().startsWith('agentos-app://')){const error=String(text).slice(0,250);resourceErrors.push(error);console.error('PAGE ERROR',error)}})
})
globalThis.fetch=async()=>{throw Error('Network disabled for acceptance')}
const file=join(fixture,'drafts','01 海燕草稿.md')
const orig=fs.readFileSync(file,'utf8')
const extManifest={api:2,mode:'web',permissions:[],id:'traveller',name:'项目外目录',version:'1.0.0'}
const extPath=join(external,'client','main.ts')
const demo=v=>"document.getElementById('root')!.textContent='离线行程第"+v+"版'"
const title='离线行程第'
const scheduled=[]
const picker=dialog.showOpenDialog
dialog.showOpenDialog=async(w,opts)=>{
 if (opts.properties.includes('openDirectory')&&scheduled.length){
   const file=scheduled.shift()
   assert(file.startsWith(stage+'/'))
   return {canceled:false,filePaths:[file]}
 }
 return picker(w,opts)
}
const folder=join(stage,'create-fixture-'+Date.now())
run(async({profile,home,write})=>{
  assert.equal(app.getPath('userData'),profile)
  assert.equal(app.getPath('sessionData'),profile)
  assert.equal(app.getPath('home'),home)
  assert(profile.startsWith(stage+'/'))
  write(join(profile,'desktop-preferences.json'),{locale:'zh'})
  if(type==='create'){
    fs.mkdirSync(join(folder,'.agentos'),{recursive:true})
    fs.writeFileSync(join(folder,'.agentos','AGENTS.md'),'旧工程不能被覆盖',{flag:'wx'})
  }
  if(type==='external'){
    fs.mkdirSync(join(external,'client'),{recursive:true})
    write(join(external,'agentos.json'),extManifest)
    fs.writeFileSync(extPath,demo(1))
    const invalid=join(fixture,'.agentos/pages/invalid')
    fs.mkdirSync(invalid,{recursive:true})
    fs.writeFileSync(join(invalid,'agentos.json'),'{')
    fs.writeFileSync(join(invalid,'never-execute.js'),"throw Error('Malformed manifest must not execute')")
  }
},async env=>{
 const {main,js,by,click,project,create,workspace,wait,step,snap,output,write,pause,decisions,dialogs,profile}=env
 assert.equal(main.isVisible(),false)
 main.setContentSize(1460,940)
 const proof=(ac,check,value={})=>{
   audit.push({ac,check,value,time:new Date().toISOString()})
   write(join(output,'proof.json'),{commit,hash,type,audit,resourceErrors})
   step(ac,check,j(value).slice(0,400))
 }
 const has=sel=>js('!!document.querySelector('+j(sel)+')')
 const button=id=>by('page-plugin-'+id)
 const item=id=>by('page-item-'+id)
 const views=()=>main.contentView.children.filter(v=>v.webContents&&!v.webContents.isDestroyed()&&v.webContents.getURL().startsWith('agentos-app://'))
 const view=()=>views().find(v=>visible.get(v))
 const page=expr=>view().webContents.executeJavaScript(expr,true)
 const api=cmd=>js('window.desktop.projectApp('+j(cmd)+')')
 const list=async()=>{const result=await api({op:'pages.list'});assert.equal(result.ok,true,result.message);return result.value}
 const grant=(source,server=false)=>{
   decisions.push(o=>o.message.includes('允许此版本')&&o.detail.includes(source)&&o.detail.includes(fixture))
   if(server)decisions.push(o=>o.message.includes('完整 Node.js')&&o.detail.includes(source)&&o.detail.includes(fixture))
 }
 const loaded=async(label,condition,prior,ms=50000)=>{
   let last
   try{
    await wait(async()=>{
      const v=view()
      if(!v||prior===v||views().length!==1||!await has(by('project-app-web')+'[data-state=ready]'))return false
      last=(await page('document.body.innerText')).slice(0,240)
      return await page(condition)
    },label,ms)
    assert.deepEqual(await page('[typeof window.desktop,typeof process,typeof require]'),['undefined','undefined','undefined'])
    const bounds=view().getBounds()
    assert(bounds.width>100&&bounds.height>100)
    return last
   }catch(e){console.error('LAST',label,last,dialogs,await js('document.body.innerText.slice(-650)'));throw e}
 }
 if(type==='create'){
   await create('页面开发样本',[folder],'create')
   await wait(()=>fs.existsSync(join(folder,'.agentos/pages/home/client/App.tsx')),'new page template')
   assert.equal(fs.readFileSync(join(folder,'.agentos/AGENTS.md'),'utf8'),'旧工程不能被覆盖')
   const p=(await workspace()).projects.find(v=>v.path===folder)
   assert.equal(p.space.home.root,join(folder,'.agentos/pages/home'))
   await wait(()=>!!env.develop(),'developer window',40000)
   await wait(()=>js('!!document.querySelector("[data-testid=project-app-finish]")',env.develop()),'finish button',40000)
   await snap('created-editor',env.develop())
   await snap('created')
   proof('AC-03','项目设置用 AI 创建入口生成嵌套页面且旧文件保留。未调用模型。',{root:p.space.home.root})
   return
 }
 if(type!=='resume')await create(name,type==='migrate'?[fixture,join(stage,'sources/knowledge'),join(stage,'sources/hci')]:[fixture],'default')
 const owner=(await workspace()).projects.find(p=>p.name===name)
 assert(owner)
 await wait(async()=>await has(button('intelligent-pages'))&&await has(button('writing')),'plugin sidebar entries')
 const pages=await list()
 const locate=id=>pages.find(p=>p.id===id&&p.owner===owner.id)
 const reader=locate('intelligent-pages'),writer=locate('writing')
 assert(reader&&writer)
 assert.equal(reader.root,join(pluginRoot,'intelligent-pages'))
 assert.equal(writer.root,join(pluginRoot,'writing'))
 const nav=JSON.parse(fs.readFileSync(join(reader.root,'agentos.json'))).navigation
 assert.deepEqual(reader.navigation,nav)
 assert(nav.length>=23)
 if(type!=='resume'){
   assert.equal(views().length,0)
   assert.equal(dialogs.length,0)
   assert(!fs.existsSync(join(profile,'project-apps'))||!fs.readdirSync(join(profile,'project-apps')).some(f=>fs.existsSync(join(profile,'project-apps',f,'state.json'))))
   await snap('discovery')
   proof('AC-01','双插件清单可见，未弹授权、无执行视图和运行版本',{count:nav.length,ids:pages.map(p=>p.id)})
 }
 if(type==='external'||type==='resume'){
   const ext=button('traveller')
   const settings=async()=>{
     await project(name,by('project-menu'))
     await click(by('project-settings-open'))
     await wait(()=>has('.project-pages-settings'),'page manager')
   }
   const closeSettings=async()=>{await env.textClick('取消',js);await wait(async()=>!await has(by('project-settings')),'close page manager')}
   const action=async label=>{
     const expr='[...document.querySelectorAll(".project-pages-settings>div")].find(d=>d.innerText.includes("项目外目录"))'
     const button='[...(' +expr+'?.querySelectorAll("button")||[])].find(b=>b.innerText.trim()==='+j(label)+'&&!b.disabled)'
     await wait(()=>js('!!'+button),label)
     await js(button+'.click()')
     await pause(180)
     await wait(()=>js('!document.querySelector(".project-pages-settings button:disabled")'),'finished '+label,50000)
     return js('document.querySelector(".project-pages-settings [role=status]")?.innerText')
   }
   if(type==='resume'){
     const restored=locate('traveller')
     assert.equal(restored.root,external)
     await click(ext)
     await loaded('resumed version 2','document.body.innerText.includes('+j(title+'2版')+')')
     assert.equal(dialogs.length,0)
     proof('AC-02','重启后外部绑定与最后可用版本保留',restored)
     return
   }
   assert.equal(pages.some(p=>p.id==='invalid'),false)
   await settings()
   scheduled.push(external)
   await env.textClick('添加已有页面',js)
   await wait(()=>js('document.querySelector(".project-pages-settings").innerText.includes("项目外目录")'),'external binding in page manager')
   await snap('manager')
   const entry=(await list()).find(p=>p.id==='traveller')
   assert(entry.external&&entry.root===external)
   await closeSettings()
   await wait(()=>has(ext),'external directory added')
   decisions.push(()=>false)
   await click(ext)
   await wait(()=>dialogs.length===1,'first consent')
   assert.equal(dialogs[0].allow,false)
   assert.equal(views().length,0)
   proof('AC-06','拒绝首次授权后无页面执行')
   await click('.app-project-select[title=本地页面样本]')
   grant(external)
   await click(ext)
   await loaded('external version 1','document.body.innerText.includes('+j(title+'1版')+')')
   await snap('external',view())
   proof('AC-02','外部页面首次允许后可见，错误清单不干扰健康插件')
   fs.writeFileSync(extPath,demo(2))
   grant(external)
   let old=view()
   await settings()
   assert.equal(await action('从源码更新'),'操作完成')
   await closeSettings()
   await loaded('external version 2','document.body.innerText.includes('+j(title+'2版')+')',old)
   proof('AC-02','独立更新并切换 WebContentsView')
   fs.writeFileSync(extPath,'const broken: =')
   grant(external)
   await settings()
   const message=await action('从源码更新')
   assert(message&&message!=='操作完成')
   await snap('failed-version')
   await closeSettings()
   await wait(()=>!!view(),'previous view restored')
   assert((await page('document.body.innerText')).includes(title+'2版'))
   proof('AC-06','更新构建失败后上一版可见',{message})
   fs.writeFileSync(extPath,demo(2))
   await settings()
   await action('停用')
   await wait(async()=>!await has(ext),'disabled plugin hidden')
   assert.equal(views().length,0)
   assert((await list()).find(p=>p.id==='traveller').disabled)
   assert(!(await list()).find(p=>p.id==='writing').disabled)
   await action('启用')
   await closeSettings()
   await wait(()=>has(ext),'enabled plugin visible')
   proof('AC-02','独立停用清理视图并重新启用')
   assert.equal(scheduled.length,0)
   fs.renameSync(external,external+'-offline')
   try {
     assert(!(await list()).some(p=>p.key===entry.key))
     const stale=await api({op:'open',projectId:entry.key})
     assert.equal(stale.ok,false)
     assert.equal(views().length,0)
     proof('AC-06','原目录离线时失效入口不可再执行',{message:stale.message})
   } finally {fs.renameSync(external+'-offline',external)}
   return
 }
 if(type!=='plugins'&&type!=='migrate')throw Error('unsupported mode')
 for (const p of [reader,writer]) {
   const key=require('node:crypto').createHash('sha256').update(j([p.key,p.id])).digest('hex')
   const cache=join(profile,'project-apps',key,'dependencies/npm-cache')
   fs.cpSync('/private/tmp/agentos-pages-1227/npm',cache,{recursive:true})
 }
 const reveal=async()=>{if(!await has(item(nav[0].id)))await click(button(reader.id))}
 if(type==='migrate'){
   const old=[]
   const digest=k=>require('node:crypto').createHash('sha256').update(k).digest('hex')
   for (const slug of ['reports','writing']){
     const dir=join(env.base,'legacy-'+slug),id='intelligent.'+slug,oldName='旧版'+slug
     fs.mkdirSync(join(dir,'client'),{recursive:true})
     write(join(dir,'agentos.json'),{api:2,id,name:oldName,mode:'web',version:'1.0.0',permissions:[]})
     fs.writeFileSync(join(dir,'client/main.ts'),"document.getElementById('root')!.textContent='仅用于迁移的旧界面'")
     decisions.push(o=>o.message.includes('允许此版本')&&o.detail.includes(dir))
     await create(oldName,[dir,fixture],'import',dir)
     await loaded('legacy opened','document.body.innerText.includes("仅用于迁移的旧界面")')
     const p=(await workspace()).projects.find(v=>v.name===oldName)
     assert(p&&p.space.home.appId===id)
     const thread=await js('window.projectChat.createThread('+j({projectId:p.id,title:'迁移前会话'+slug,source:'user'})+')')
     assert(thread.ok,j(thread))
     const data=join(profile,'project-apps',digest(j([p.id,id])),'data')
     const sid=p.space.folders.find(f=>f.path===fixture).id
     old.push({p,data,threadId:thread.value.threadId,slug})
     if(slug==='reports'){
       write(join(data,'page-preferences.json'),{['reader.reports.'+sid+'.settings']:{saved:[{id:'legacy1',title:'原来书桌上的海燕',note:'旧笔记保留',group:'样本',date:'2026-12-24',url:'/today'}]}})
     } else {
       fs.mkdirSync(join(data,'writing','drafts'),{recursive:true})
       fs.writeFileSync(join(data,'writing','drafts','旧版草稿.md'),'# 旧版草稿\n\n跨版本的迁移标记。\n')
     }
   }
   const rows=await list()
   for(const record of old){
     const page=rows.find(r=>r.id===(record.slug==='writing'?'writing':'intelligent-pages'))
     assert(page.previous.some(m=>m.projectId===record.p.id&&m.appId===record.p.space.home.appId))
   }
   await click('.app-project-select[title=本地页面样本]')
   const approve=(source,slug)=>{
     decisions.push(o=>o.message.includes('允许此版本')&&o.detail.includes(source)&&o.detail.includes(fixture)&&!o.detail.includes(old[0].p.path)&&!o.detail.includes(old[1].p.path))
     decisions.push(o=>o.message.includes('完整 Node.js')&&o.detail.includes(source))
     decisions.push(o=>o.message.includes('关联旧项目')&&o.detail.includes('旧版'+slug))
   }
   approve(reader.root,'reports')
   await click('.app-project-select[title=旧版reports]')
   await loaded('migrated reader','!!document.querySelector(".reader-application") && document.body.innerText.includes("日报与周刊")',null,220000)
   await reveal()
   await click(item('desk'))
   await loaded('migrated bookmark','document.body.innerText.includes("原来书桌上的海燕") && document.body.innerText.includes("旧笔记保留")')
   await snap('migrated-bookmark',view())
   proof('AC-05','经确认迁移旧收藏和笔记，旧项目入口跳至日报，未附带其他目录')
   let hciText
   for(const slug of ['worldstate','ontology','hci']){
     const previous=view()
     await click(item(slug))
     await loaded('linked '+slug,'!!document.querySelector(".reader-application") && !document.querySelector(".reader-wait")',previous)
     await wait(()=>page('!document.querySelector(".agentos-reader").innerText.includes("正在加载")'),'attached data '+slug,55000)
     await pause(650)
     const text=await page('document.querySelector(".agentos-reader").innerText')
     await snap('linked-'+slug,view())
     proof('AC-04','已附加合成资料的 '+slug,{text:text.slice(0,270)})
     if (slug==='hci') hciText=text
     if (slug==='worldstate') assert(text.includes('语音'),text.slice(0,480))
     if (slug==='ontology') assert(text.includes('Dimension')||text.includes('Performance'),text.slice(0,480))
   }
   approve(writer.root,'writing')
   await click('.app-project-select[title=旧版writing]')
   await loaded('migrated writer','!!document.querySelector(".wr-page")',null,220000)
   await pause(700)
   console.log('MIGRATED WRITING',await page('document.body.innerText.slice(0,380)'))
   const collapsed='[data-mm-label=我的草稿][aria-expanded=false]'
   if(await page('!!document.querySelector('+j(collapsed)+')'))await click(collapsed,page)
   console.log('EXPANDED',await page('document.body.innerText.slice(0,300)'))
   if(!await page('document.body.innerText.includes("跨版本的迁移标记")'))await click('.wr-file[data-mm-label="旧版草稿"]',page)
   await wait(()=>page('document.body.innerText.includes("跨版本的迁移标记")'),'migrated draft body')
   await snap('migrated-writing',view())
   for(const record of old){
     const state=await js('window.projectChat.getSnapshot('+j(record.p.id)+')')
     assert(state.ok&&state.value.threads.some(t=>t.id===record.threadId))
     const p=(await workspace()).projects.find(v=>v.id===record.p.id)
     assert.deepEqual(p.space.folders,record.p.space.folders)
   }
   proof('AC-05','旧草稿显示正文、两条会话原 ID 仍可查，目录绑定未改。')
   await reveal()
   await click(item('reports'))
   await loaded('read reports','document.body.innerText.includes("日报与周刊")')
   await pause(550)
   const reportId='report-'+digest('情报日报/2026-12-24.md').slice(0,20)
   const target='a[href="/read/'+reportId+'"]'
   console.log('READER LINKS',await page('[...document.links].slice(0,24).map(n=>[n.innerText.slice(0,24),n.getAttribute("href")])'))
   if(!await page('!!document.querySelector("[data-mm-label=加入待引用]")'))await click('.paperTile .paperLink',page)
   decisions.push(o=>o.message.includes('加入写作待引用'))
   await click('[data-mm-label=加入待引用]',page)
   console.log('AFTER TRANSFER',await page('document.body.innerText.slice(-350)'))
   await wait(()=>page('document.body.innerText.includes("已加入写作待引用")'),'citation transferred')
   await click(button('writing'))
   await loaded('return writer','!!document.querySelector(".wr-page")')
   await click('[data-mm-label=写作素材与引用]',page)
   await wait(()=>page('!!document.querySelector(".wr-citation")'),'citation present')
   const citation=await page('document.querySelector(".wr-citation strong").innerText')
   await snap('citation',view())
   await click('.wr-citation [data-mm-label^=查看原文]',page)
   await loaded('original returned','!!document.querySelector(".reader-application") && document.body.innerText.includes('+j(citation)+')')
   await snap('back-to-original',view())
   proof('AC-05','新加入待引用，写作可见并点击查看原文跳回阅读',{citation})
   assert(!hciText.includes('无法读取 HCI 图谱数据库')&&/视觉辅助|天际线标注|雨燕飞行轨迹|2 篇|2篇/.test(hciText),hciText.slice(0,480))
   return
 }
 grant(reader.root,true)
 await reveal()
 for(const menu of nav){
   await reveal()
   const prior=view()
   await click(item(menu.id))
   const sample=await loaded(menu.id,'!!document.querySelector(".reader-application .reader-actions-trigger") && !!document.querySelector(".agentos-reader[aria-busy=false]") && !document.querySelector(".reader-wait,[role=alert]") && document.querySelector(".agentos-reader").innerText.trim().length>1',prior,prior?60000:240000)
   await wait(()=>page('!document.querySelector(".agentos-reader").innerText.includes("正在加载")'),'content loaded '+menu.id,55000)
   await pause(350)
   const text=await page('document.querySelector(".agentos-reader").innerText')
   const flagged=text.replace(/正文读取失败 [0-9]+ 份/g,'').match(/.{0,90}(?:未能连接|服务异常|请求失败|读取失败|服务已停止|查询失败|页面发生错误).{0,90}/g)
   assert.equal(flagged,null,JSON.stringify(flagged))
   if(['today','reports','calendar','inspiration'].includes(menu.id))await snap(menu.id,view())
   proof('AC-04','阅读菜单挂载 '+menu.id,{label:menu.label,sample:sample.slice(0,160),text:text.slice(0,160)})
 }
 grant(writer.root,true)
 const prior=view()
 await click(button(writer.id))
 await loaded('writer open','!!document.querySelector(".wr-page") && document.body.innerText.includes("海燕草稿")',prior,240000)
 if(!await page('document.body.innerText.includes("风掠过海面")'))await click('.wr-file[data-mm-label="01 海燕草稿"]',page)
 await wait(()=>page('document.body.innerText.includes("风掠过海面")'),'fixture draft')
 await snap('writer-before',view())
 const marker='隔离验收编辑标记'
 assert(await page('(()=>{const el=document.querySelector("[data-testid=writing-article]");el.focus();const range=document.createRange();range.selectNodeContents(el.querySelector("p"));range.collapse(false);const sel=document.getSelection();sel.removeAllRanges();sel.addRange(range);return document.execCommand("insertText",false,'+j(marker)+')})()'))
 await wait(()=>page('document.body.innerText.includes('+j(marker)+')'),'written text')
 await snap('writer-edited',view())
 await pause(900)
 await click('.app-project-select[title=本地页面样本]')
 await wait(()=>views().length===0,'writer closed')
 await click(button(writer.id))
 await loaded('writer recovered','document.body.innerText.includes('+j(marker)+')',undefined,60000)
 await snap('writer-after',view())
 const original=fs.readFileSync(file,'utf8')
 assert(original===orig||original.includes(marker))
 proof('AC-04','编辑、离开与重开保留修改',{sourceChanged:original!==orig})
 assert.deepEqual(resourceErrors,[])
})
