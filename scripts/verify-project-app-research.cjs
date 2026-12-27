// Production Electron rehearsal with synthetic Bot answers. Requires a fresh profile (window.cjs).
// Web: PROJECT_APP_NPM_CACHE=<offline npm cache> node_modules/.bin/electron scripts/verify-project-app-research.cjs
// Native: node_modules/.bin/electron scripts/verify-project-app-research.cjs --native
// Default mode has no model account or online downloads. Optional --live codex --local-login
// permits two billable, tool-disabled turns using only the synthetic materials below.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {join} = require('node:path')
const args = process.argv.slice(2)
const web = args[0] !== '--native'
if (!web) args.shift()
const live = args.length===3 && args[0]==='--live' && args[1]==='codex' && args[2]==='--local-login'
assert.ok(!process.env.PROJECT_APP_REOPEN && (!args.length || live) && !(live && process.env.PROJECT_APP_TEST_RESOURCES),
  'Usage: electron scripts/verify-project-app-research.cjs [--native] [--live codex --local-login]')
const codexHome = live ? process.env.CODEX_HOME || join(require('node:os').homedir(),'.codex') : undefined
const {run} = require('./project-app/window.cjs')
const {setup, markers, name} = require('./project-app/research-fixture.cjs')
const mode = web ? 'web' : 'native'
const json = JSON.stringify
let fixture
run(async env => { fixture = setup(env, mode, codexHome) }, async env => {
  const {main, js, by, inPage, wait, pause, click, fill, textClick, project, workspace, BrowserWindow, decisions,
    dialogs, step, snap, output, write, profile, nativeTheme} = env
  const {manifest, calls, release} = fixture
  const proof = []
  const writes = []
  const pass = (check, detail) => {
    proof.push({check, detail})
    write(join(output,'research.json'),{mode, cli:live ? 'codex' : 'synthetic ACP', model:fixture.model, hidden:true, packaged:!!process.env.PROJECT_APP_TEST_RESOURCES, proof, calls:calls(), ...(web && {storageRequests:writes})})
    step('Research', check)
  }
  const webView = () => main.contentView.children.find(v=>v.webContents && !v.webContents.isDestroyed() &&
    v.webContents.getURL().startsWith('agentos-app://'))
  const popup = () => BrowserWindow.getAllWindows().find(w=>w!==main && w.webContents.getURL().includes('window-kind=project-chat'))
  const page = code => web ? webView()?.webContents.executeJavaScript(code,true) : inPage(code)
  const chat = code => js(code, popup())
  const text = () => page('document.body.innerText')
  const see = (s, where=page) => wait(()=>where('!!document.querySelector('+json(s)+')'),s)
  const hasText = (label,where=page,ms=15000) => wait(()=>where('document.body.innerText.includes('+json(label)+')'),label,ms)
  const tap = label => textClick(label,page)
  const sample = async label => {
    await page('document.querySelector(".app-chat-actions")?.scrollIntoView({block:"center"})')
    await snap(mode+'-'+label, web ? webView() : main)
  }
  const choose = (label, index, value) => web ? fill('.options .actions label:nth-of-type('+(index+1)+') select',value,page) :
    fill('select[aria-label="'+label+'"]',value,page)
  const display = value => choose('呈现方式', 2, value)
  const point = n => web ? click('.measure', page,n) : tap(['核查时间','定位来源时间'][n])
  const approve = expected => decisions.push(o=>o.message.includes('允许应用发起这次任务') &&
    o.detail.includes(name) && o.detail.includes(manifest.name) && o.detail.includes('研究员') &&
    o.detail.includes('禁用工具') && o.detail.includes(expected) &&
    (!live || (o.detail.includes(fixture.model) && calls().length < 2)))
  const saveButton = '[...document.querySelectorAll("button")].find(b=>b.innerText.trim()==="确认保存批注")'
  const stateIs = state => see('.app-chat-status[data-state="'+state+'"]')
  const thread = async id => (await workspace()).threads.find(t=>t.id===id)
  const messages = async id => (await thread(id)).chatState.items.filter(i=>i.type==='message')
  const currentThread = () => chat('document.querySelector(".chat-window__thread-picker select")?.value')
  const returnToApp = async () => {
    const w = popup()
    w.close()
    await wait(()=>!popup(),'native chat closed')
    // 窗口不可见，由测试发出聚焦通知模拟回到项目，宿主仍从真实运行记录重新读取。
    await page('window.dispatchEvent(new Event("focus"))')
  }
  const openChat = async () => {
    await tap('打开独立窗口')
    await wait(()=>!!popup(),'native project chat')
    await see(by('project-app-followup'),chat)
    return currentThread()
  }
  const send = async message => {
    await fill('#chat-input',message,chat)
    await click('#btn-send',chat)
  }
  const storagePath = () => {
    const dir=join(profile,'..','home','.agentos','projects','project-apps')
    const apps=fs.readdirSync(dir).filter(id=>fs.existsSync(join(dir,id,'state.json')))
    assert.equal(apps.length,1)
    return join(dir,apps[0],'data','project-storage.json')
  }
  const storage = () => {
    const path=storagePath()
    return fs.existsSync(path) ? JSON.parse(fs.readFileSync(path,'utf8')) : {}
  }
  // Both branches exercise this sequence. A fast live reply may already be complete
  // when the native window is ready. Report the observed status, never infer timing.
  const openFirstAndCollapse = async () => {
    const threads = (await workspace()).threads
    assert.equal(threads.length,1)
    const threadId = await openChat()
    const w = popup()
    assert.ok(w && threadId && threadId===threads[0].id && threads[0].creationSource.kind==='app-command')
    const first = (await messages(threadId))[1]
    assert.ok(first?.role==='assistant' && ['streaming','done'].includes(first.status))
    await hasText('回复会返回「'+manifest.name+'」',chat)
    await click('.app-chat-top button[aria-expanded=true]',page)
    await see('.app-chat[data-collapsed=true]')
    assert.ok(popup()===w && !w.isDestroyed())
    assert.equal(await currentThread(),threadId)
    assert.equal((await workspace()).threads.length,1)
    assert.equal(calls().length,1)
    return {threadId,windowReadyStatus:first.status}
  }
  const returnAndExpand = async threadId => {
    assert.equal(await currentThread(),threadId)
    await see('.app-chat[data-collapsed=true]')
    await returnToApp()
    await click('.app-chat-top button[aria-expanded=false]',page)
    await see('.app-chat[data-collapsed=false]')
    await stateIs('completed')
    assert.deepEqual((await workspace()).threads.map(t=>t.id),[threadId])
    assert.equal(calls().length,2)
  }
  const liveChecks = async () => {
    // No simulated answer, release gate or automatic retry is installed for the real CLI.
    const readReply = async (id, index) => {
      let result
      await wait(async()=>{
        const rows = await messages(id)
        const answer = rows[index]
        if (!answer || answer.status==='streaming' || answer.status==='pending') return false
        assert.equal(answer.role,'assistant')
        assert.equal(answer.status,'done')
        result = answer.content.trim()
        return !!result
      }, 'completed Codex answer',195000)
      return result
    }
    await wait(async()=>calls().length===1 && (await workspace()).threads.length===1,'first signed-in Codex request',30000)
    const {threadId,windowReadyStatus} = await openFirstAndCollapse()
    const first = await readReply(threadId,1)
    for (const pattern of [/50/,/34/,/32(?:[.]0+)?\s*[%％]/,/准确率/]) assert.match(first,pattern)
    await stateIs('completed')
    assert.equal(calls().length,1)
    await snap(mode+'-live-01-first',popup())
    pass('Opened the original Codex thread, collapsed the panel and verified one completed reply',
      {windowReadyStatus,stillStreamingAtWindowReady:windowReadyStatus==='streaming',requests:calls().length})
    const question = '请先引用上轮算出的耗时降幅，再回答是否能证明准确率提高。请只写一句包含该百分比和“准确率”的中文批注。'
    approve(question)
    await send(question)
    const follow = await readReply(threadId,3)
    assert.match(follow,/32(?:[.]0+)?\s*[%％]/)
    assert.match(follow,/准确率/)
    assert.match(follow,/不能|不足|未|缺|无|不代表|不等|不说明|不意味|不表明|不支持|不意味着|不构成|不证明|不一定|没有/)
    assert.notEqual(first,follow)
    assert.equal(await currentThread(),threadId)
    const items = await messages(threadId)
    assert.deepEqual(items.map(m=>m.role),['user','assistant','user','assistant'])
    assert.equal(items[2].content,question)
    assert.equal((await workspace()).threads.length,1)
    assert.deepEqual(calls(),[{number:1,textOnly:true},{number:2,textOnly:true}])
    await snap(mode+'-live-02-followup',popup())
    await returnAndExpand(threadId)
    await wait(()=>page('[...document.querySelectorAll(".app-chat-answer,.app-chat-line div")].some(el=>el.textContent.trim()==='+json(follow)+')'),
      'actual follow-up in the app')
    await tap('采用结果')
    await hasText('确认保存批注')
    assert.deepEqual(storage(),{})
    await tap('确认保存批注')
    await hasText('已保存的批注')
    assert.deepEqual(storage(),{'note.check.v1':follow})
    if (web) assert.deepEqual(writes,['note.check.v1'])
    assert.equal(dialogs.length,3)
    assert.ok(dialogs.every(d=>d.allow))
    assert.equal(calls().length,2)
    await sample('live-03-saved')
    pass('two live text-only turns, same-thread follow-up and exact match with saved note')
  }
  const foreground = async () => {
    if (!web) return
    // WebContentsView inherits document.hidden from our never-shown host.
    // Simulate Chromium focus for its real visibility and focus listeners.
    const view = webView().webContents
    view.debugger.attach('1.3')
    view.debugger.on('message',(_event,method,params)=>{
      if (method!=='Network.requestWillBeSent') return
      const r=params.request
      if (!r.url.startsWith('agentos-app://') || !r.url.endsWith('/sdk') || !r.postData) return
      const {method:op,args}=JSON.parse(r.postData)
      if (op==='storage.set') writes.push(args[0])
    })
    await view.debugger.sendCommand('Network.enable',{maxPostDataSize:32768})
    if (await page('document.hidden')) {
      await view.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
    }
    await wait(()=>page('!document.hidden'),'foreground app view',3000)
  }
  const stopAway = async researcher => {
    await point(1)
    await hasText('开始执行')
    approve('20%')
    await tap('开始执行')
    await wait(()=>calls().at(-1)?.kind==='slow','second data point held in mock CLI')
    await stateIs('running')
    const before = calls().length
    await project(name,by('project-new-chat'))
    await wait(async()=>!webView() && await js('!!document.querySelector("#chat-input") && !document.querySelector(".project-app-home")'),'left research app')
    await click('.project-runs-entry button[aria-label="后台任务 (1)"]')
    await see('.project-runs-dialog[open] li',js)
    const job = await js('document.querySelector(".project-runs-dialog li").innerText')
    assert.ok(job.includes(name) && job.includes(manifest.name) && job.includes('助手 · 运行中'),job)
    // The declared public subject distinguishes simultaneous tasks. Never echo prompts or answers.
    assert.deepEqual(job.trim().split(/\n+/), [
      '1. ' + name + ' · ' + manifest.name, '定位来源时间', '助手 · 运行中', '停止',
    ])
    assert.doesNotMatch(job,/定位来源所需|20%|合成论文资料|复核算法/)
    await snap(mode+'-06-background')
    await click('.project-runs-dialog li button')
    await hasText('所有任务已结束。',js)
    await click('.project-runs-dialog button[aria-label="关闭"]')
    release('slow')
    await project(name)
    await hasText('已保存的批注',page,25000)
    await foreground()
    await point(1)
    await choose('核查助手',1,researcher)
    await stateIs('cancelled')
    await hasText('重试')
    assert.equal(calls().length,before)
    assert.deepEqual(storage(),{'note.check.v1':markers.follow})
    assert.ok(!(await text()).includes('耗时减少 20%。'))
    await sample('07-cancelled')
    pass('running after navigation, host stop, cancelled on return and saved annotation unchanged')
    approve('20%')
    await tap('重试')
    await stateIs('completed')
    await hasText('耗时减少 20%。')
    assert.equal(calls().length,before+1)
    assert.equal(calls().at(-1).kind,'slow')
    const id = await openChat()
    await hasText('耗时减少 20%。',chat)
    await returnToApp()
    return id
  }
  const checkTextOnly = async (kind,limit) => {
    const entry = '.app-chat-compose textarea'
    await see(entry)
    const before = calls().length
    assert.equal(await page('!!document.querySelector(".app-chat-compose button[aria-label=在独立窗口中添加附件]")'),false)
    const value = '文'.repeat(limit)
    await fill(entry,value+'末',page)
    await hasText('最多 '+limit+' 字，当前 '+(limit+1)+' 字')
    assert.equal(await page('document.querySelector(".app-chat-compose textarea").value.length'),limit+1)
    assert.equal(await page('document.querySelector(".app-chat-compose button[data-primary]").disabled'),true)
    await fill(entry,value,page)
    await see('.app-chat-compose button[data-primary]:not(:disabled)')
    await fill(entry,'',page)
    assert.equal(calls().length,before)
    pass(kind+' text-only controls and retained oversized draft', {limit})
  }
  const exerciseModes = async (id,theme,width,height) => {
    const before = calls().length
    const entry = '.app-chat-compose textarea'
    const draft = (theme+' · 这是定位来源时间的未发送草稿，请区分日期和用时。\n').repeat(52)
    main.setContentSize(width,height)
    nativeTheme.themeSource = theme
    if (theme==='dark') await tap('刷新助手')
    await see('.app-chat[data-appearance='+theme+']')
    await stateIs('completed')
    await fill(entry,draft,page)
    const readDraft = () => page('document.querySelector(".app-chat-compose textarea")?.value')
    const metrics = []
    for (const value of ['direct','sidebar','inline','floating','window']) {
      await display(value)
      await see('.app-chat[data-mode='+value+']')
      await stateIs('completed')
      assert.equal(await readDraft(),draft,'draft retained in '+value)
      assert.equal(await page('document.querySelector(".app-chat-subject").innerText.trim()'),'定位来源时间')
      const dimensions = await page('('+function(){
        const box = document.querySelector('.app-chat')
        const area = box.querySelector('textarea')
        const style=getComputedStyle(box)
        const toggles = [...box.querySelectorAll('button')]
        area.scrollTop = area.scrollHeight
        box.scrollIntoView({block:'center',inline:'nearest'})
        const rect=box.getBoundingClientRect()
        return {mode:box.dataset.mode, theme:box.dataset.appearance, ink:style.color, background:style.backgroundColor,
          width:Math.round(rect.width), setting:style.getPropertyValue('--app-chat-width').trim(), viewport:innerWidth,
          scroll:area.scrollTop>0, overflow:box.scrollWidth-box.clientWidth,
          labels:toggles.filter(b=>b.getClientRects().length>0).map(b=>b.dataset.mmLabel)}
      }.toString()+')()')
      assert.equal(dimensions.theme,theme)
      assert.ok(dimensions.scroll)
      assert.ok(dimensions.width>200 && dimensions.width<=dimensions.viewport && dimensions.overflow<=1, json(dimensions))
      assert.equal(dimensions.setting,'370px')
      for (const label of ['收起','采用结果','打开独立窗口','发送']) assert.ok(dimensions.labels.includes(label),label)
      metrics.push(dimensions)
      await page('document.querySelector(".app-chat-compose textarea").focus()')
      await click('.app-chat-top button[aria-expanded=true]',page)
      await click('.app-chat-top button[aria-expanded=false]',page)
      await wait(()=>page('document.activeElement===document.querySelector(".app-chat-compose textarea")'),'focus after expanding '+value)
      assert.equal(await readDraft(),draft)
      await wait(()=>page('('+function(){
        const target = document.querySelector('.app-chat-actions button[data-primary]')
        target.scrollIntoView({block:'center'})
        const r = target.getBoundingClientRect()
        return !target.disabled && target.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
      }.toString()+')()'),'reachable decision button · '+value,3000)
      await sample('08-'+theme+'-'+value)
    }
    assert.equal(await openChat(),id)
    assert.equal(await chat('document.querySelector("#chat-input").value'),'')
    await snap(mode+'-09-'+theme+'-original',popup())
    await returnToApp()
    assert.equal(await readDraft(),draft)
    await fill(entry,'',page)
    assert.equal(calls().length,before)
    pass('five display modes, second-point draft, focus, original window · '+theme,metrics)
    return metrics[0]
  }
  const checkTransfer = async () => {
    await point(0)
    await choose('核查方式',0,'model')
    await choose('呈现方式',1,'direct')
    await hasText('开始执行')
    const before = calls().length
    const count = (await workspace()).threads.length
    const allowModel = (o,phrase)=>o.message.includes('允许应用发起这次任务') &&
      [name,manifest.name,fixture.model,'禁用工具',phrase].every(v=>o.detail.includes(v))
    decisions.push(o=>allowModel(o,'32%'))
    await tap('开始执行')
    await stateIs('completed')
    assert.equal((await workspace()).threads.length,count)
    assert.equal(calls().length,before+1)
    assert.equal(calls().at(-1).role,-1)
    await hasText(markers.check)
    decisions.push(o=>o.message.includes('将本次结果带入新对话') && o.detail.includes('不会再次调用模型') && o.detail.includes(markers.check))
    await tap('带入对话')
    await wait(()=>!!popup(),'transferred model reply in a native thread')
    const target = by('project-app-followup')+' select[aria-label="发送给"]'
    await see(target,chat)
    const id = await currentThread()
    assert.deepEqual((await messages(id)).map(i=>i.content),[markers.check])
    assert.equal((await workspace()).threads.length,count+1)
    assert.equal(calls().length,before+1)
    await returnToApp()
    await click('.app-chat-compose button[aria-label="在独立窗口中添加附件"]',page)
    await wait(()=>!!popup(),'native attachment entry')
    await see(target,chat)
    assert.equal(await currentThread(),id)
    assert.equal(await chat('document.querySelector('+json(target)+').value'),'')
    assert.ok(!(await chat('document.body.innerText')).includes('回复会返回'))
    await click('.composer-add',chat)
    await see('.composer-add-menu:popover-open .composer-attach:not(:disabled)',chat)
    await snap(mode+'-10-ordinary-attachment',popup())
    // Only verify the native attachment menu. Do not open an OS picker or choose a file.
    await chat('document.querySelector(".composer-add-menu").hidePopover()')
    await fill(target,'app',chat)
    await hasText('回复会返回「'+manifest.name+'」',chat)
    decisions.push(o=>allowModel(o,markers.question) && o.detail.includes(markers.check))
    await send(markers.question)
    await hasText(markers.follow,chat)
    await wait(async()=> (await messages(id)).at(-1)?.status==='done','app-selected ordinary follow-up')
    assert.deepEqual((await messages(id)).map(i=>i.content),[markers.check,markers.question,markers.follow])
    assert.equal(await currentThread(),id)
    assert.equal(calls().length,before+2)
    assert.deepEqual(calls().at(-1),{kind:'follow',role:-1,textOnly:true,context:true})
    await returnToApp()
    await wait(()=>page('document.querySelector(".app-chat-answer")?.innerText==='+json(markers.follow)),'reply in the selected application')
    pass('transfer without re-inference, ordinary chat attachment entry, opt in to reply to app')
  }
  const checkHeadlessGroup = async groupApproval => {
    const before = calls().length
    const approvals = dialogs.length
    const known = new Set((await workspace()).threads.map(t=>t.id))
    const revision = () => {
      const {ino,mtimeNs} = fs.statSync(storagePath(),{bigint:true})
      return [ino,mtimeNs]
    }
    const saved = revision()
    const noPanel = async () => {
      assert.ok(!popup())
      assert.equal(await page('document.querySelectorAll(".app-chat").length'),0)
    }
    await choose('呈现方式',1,'headless')
    await hasText(markers.groupFollow)
    await hasText('已完成')
    await noPanel()
    // Switching presentation must only reattach to the existing discussion.
    assert.equal(calls().length,before)
    assert.equal(dialogs.length,approvals)
    // Use a new approved candidate set to start a distinct task on the same 50/34 s
    // sample. The synthetic moderator still selects the original two participants.
    const label = '格式审校员'
    const draft = {name:label,role:'测试助手',instructions:'只检查格式。',modelPick:{
      backendId:'antigravity',providerId:'antigravity',anthropicModel:fixture.model,
    }}
    const bot = await js('window.botProfiles.invoke('+json({kind:'save',draft})+')')
    assert.ok(bot.ok && bot.value.savedId,bot.message)
    await tap('刷新助手')
    await hasText(label)
    if (web) {
      const index = await page('[...document.querySelectorAll(".options fieldset label")].findIndex(v=>v.innerText.trim()==='+json(label)+')')
      assert.ok(index>=0)
      await click('.options fieldset input',page,index)
    } else await tap(label)
    await hasText('开始核查')
    await noPanel()
    decisions.push(o=>groupApproval(o,'主持将从候选人中选择') && o.detail.includes(bot.value.savedId) && o.detail.includes('32%'))
    await tap('开始核查')
    await wait(()=>calls().length>before,'headless group request')
    await noPanel()
    await hasText('已完成')
    await hasText('仅能判断核查时间减少。')
    const [created,...extra] = (await workspace()).threads.filter(t=>!known.has(t.id))
    assert.ok(created && extra.length===0 && created.creationSource.kind==='app-command')
    const summary = (await messages(created.id)).filter(i=>i.group?.kind==='summary' && i.status==='done')
    assert.equal(summary.length,1)
    const answer = summary[0].content.trim()
    assert.equal(answer,'仅能判断核查时间减少。\n\n用时减少 16 秒，未提供准确率。')
    const verifyResult = async () => {
      await noPanel()
      const query = web ? '.custom .answer' : '*'
      assert.equal(await page('[...document.querySelectorAll('+json(query)+')].filter(el=>!el.children.length && el.textContent.trim()==='+json(answer)+').length'),1)
      assert.equal(dialogs.length,approvals+1)
      assert.equal((await workspace()).threads.length,known.size+1)
      const issued = calls().slice(before)
      assert.deepEqual(issued.map(c=>c.kind),['select','plan','guest','guest','summary'])
      assert.deepEqual(issued.filter(c=>c.kind==='guest').map(c=>c.role).sort(),[0,1])
      assert.ok(issued.every(c=>c.textOnly))
      assert.deepEqual(storage(),{'note.check.v1':markers.follow})
      assert.deepEqual(revision(),saved)
    }
    await verifyResult()
    await tap('刷新进度')
    await hasText('已完成')
    await page('[...document.querySelectorAll("button")].find(b=>b.innerText.trim()==="采用结果")?.scrollIntoView({block:"center"})')
    await sample('13-headless-group')
    await verifyResult()
    pass('headless group renders only the public summary, one approval, one round, no write or new request on refresh')
  }
  const checkGroup = async (researcher,reviewer) => {
    await choose('核查方式',0,'group')
    await choose('呈现方式',1,'sidebar')
    if (web) {
      await click('.options fieldset input',page)
      await click('.options fieldset input',page,1)
    } else {
      await tap('研究员')
      await tap('审稿人')
    }
    await see('.app-chat[data-mode=sidebar]')
    const before = calls().length
    const groupApproval = (o,phrase)=>o.message.includes('允许本轮群聊') &&
      [phrase, researcher, reviewer, '50000','不使用工具或私聊记忆'].every(v=>o.detail.includes(v))
    decisions.push(o=>groupApproval(o,'主持将从候选人中选择') && o.detail.includes('32%'))
    await tap('开始执行')
    await stateIs('completed')
    await hasText('仅能判断核查时间减少')
    const round = calls().slice(before)
    assert.deepEqual(round.map(c=>c.kind),['select','plan','guest','guest','summary'])
    assert.deepEqual(round.filter(c=>c.kind==='guest').map(c=>c.role).sort(),[0,1])
    assert.ok(round.every(c=>c.textOnly))
    await checkTextOnly('group',6000)
    await sample('11-group')
    const groupId = await openChat()
    const count = (await workspace()).threads.length
    const target = by('project-app-followup')+' select[aria-label="点名追问"]'
    await see(target,chat)
    await fill(target,researcher,chat)
    decisions.push(o=>groupApproval(o,'只请 研究员') && o.detail.includes(markers.groupQuestion))
    await send(markers.groupQuestion)
    await hasText(markers.groupFollow,chat)
    await wait(async()=> (await messages(groupId)).some(i=>i.role==='assistant' && i.status==='done' && i.content.includes(markers.groupFollow)),'selected Bot replied')
    assert.equal(await currentThread(),groupId)
    assert.equal((await workspace()).threads.length,count)
    assert.deepEqual(calls().slice(before+5).map(c=>[c.kind,c.role,c.textOnly]),[['named',0,true]])
    await snap(mode+'-12-named',popup())
    await returnToApp()
    await hasText(markers.groupFollow)
    assert.deepEqual(storage(),{'note.check.v1':markers.follow})
    pass('same group from sidebar to window, one named guest, no second moderator round')
    await checkHeadlessGroup(groupApproval)
  }
  const checks = async () => {
    main.setContentSize(1440,960)
    const [researcher,reviewer] = await fixture.prepare(env)
    step('Created synthetic research project',mode,fixture.model)
    await hasText('32%',page,45000)
    assert.match(await text(),/50 秒/)
    assert.match(await text(),/34 秒/)
    if (web) {
      await foreground()
      assert.deepEqual(await page('[...document.querySelectorAll(".measure:first-child rect")].map(r=>r.getAttribute("width"))'), ['100%','68%'])
    }
    await point(1)
    await hasText('20%')
    await point(0)
    await choose('核查助手',1,researcher)
    await hasText('开始执行')
    pass('real example, data points, Node computation and Bot discovery')
    approve('32%')
    await tap('开始执行')
    if (live) return liveChecks()
    await wait(()=>calls().length===1,'first local prompt')
    assert.deepEqual(calls(),[{kind:'check',role:0,textOnly:true,context:false}])
    await stateIs('running')
    await sample('01-running')
    const {threadId,windowReadyStatus} = await openFirstAndCollapse()
    assert.equal(windowReadyStatus,'streaming')
    // 在回答生成期间改选第二段，完成后不得将第一段答案显示或写入第二段。
    await point(1)
    await hasText('选区已变化')
    release('check')
    await hasText(markers.check,chat)
    await wait(async()=> (await messages(threadId)).some(i=>i.role==='assistant' && i.status==='done' && i.content===markers.check),'completed Bot answer')
    assert.ok(!(await text()).includes(markers.check))
    assert.deepEqual(storage(),{})
    assert.equal(calls().length,1)
    await point(0)
    await stateIs('completed')
    await hasText(markers.check)
    await snap(mode+'-02-window',popup())
    pass('open the running thread once, collapse, change point and restore the original answer')
    // Returning to a data point remounts the panel. Collapse it once more to
    // cover the live branch's return-and-expand path with the synthetic CLI too.
    await click('.app-chat-top button[aria-expanded=true]',page)
    await see('.app-chat[data-collapsed=true]')
    approve(markers.question)
    await send(markers.question)
    await hasText(markers.follow,chat,25000)
    await wait(async()=> (await messages(threadId)).at(-1)?.status==='done','follow-up completed')
    assert.equal(await currentThread(),threadId)
    const items = await messages(threadId)
    assert.deepEqual(items.map(m=>m.role),['user','assistant','user','assistant'])
    assert.deepEqual(items.slice(1).map(m=>m.content),[markers.check,markers.question,markers.follow])
    assert.deepEqual(calls().map(c=>c.kind),['check','follow'])
    assert.ok(calls()[1].context && calls()[1].role===0)
    await snap(mode+'-03-followup',popup())
    await returnAndExpand(threadId)
    await hasText(markers.follow)
    await tap('采用结果')
    await hasText('确认保存批注')
    await point(1)
    await wait(()=>page(saveButton+'?.disabled === true'),'changed selection blocks save')
    assert.ok((await text()).includes(markers.follow))
    assert.deepEqual(storage(),{})
    await sample('04-stale')
    await point(0)
    await wait(()=>page(saveButton+'?.disabled === false'),'original target re-enabled')
    await tap('确认保存批注')
    await hasText('已保存的批注')
    assert.deepEqual(storage(),{'note.check.v1':markers.follow})
    assert.equal(calls().length,2)
    if (web) assert.deepEqual(writes,['note.check.v1'])
    await sample('05-saved')
    pass('same-thread follow-up, selection conflict, approval and exact saved annotation')
    const secondThread = await stopAway(researcher)
    assert.notEqual(secondThread,threadId)
    await checkTextOnly('bot',8000)
    const desktop=await exerciseModes(secondThread,'light',1440,960)
    const narrow=await exerciseModes(secondThread,'dark',860,710)
    assert.ok(narrow.viewport<desktop.viewport)
    assert.notEqual(desktop.background,narrow.background)
    main.setContentSize(1440,960)
    await checkTransfer()
    await checkGroup(researcher,reviewer)
    if (web) assert.deepEqual(writes,['note.check.v1'])
    assert.ok(dialogs.every(d=>d.allow))
  }
  try { await checks() } catch (error) {
    step('CLI requests',calls())
    try {
      step('Research page', (await text())?.slice(-1000))
      if (web && webView()) await snap(mode+'-failed-page',webView())
      if (popup()) {
        step('Research chat',(await chat('document.body.innerText')).slice(-650))
        await snap(mode+'-failed-chat',popup())
      }
    } catch (extra) { step('No additional screenshot',extra.message) }
    throw error
  }
})
