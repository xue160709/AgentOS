import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { setTimeout as delay } from 'node:timers/promises'

const code = buildSync({ entryPoints: ['electron/weixin/service.ts'], platform:'node', bundle:true, format:'esm', write:false }).outputFiles[0].text
const { WeixinService, incoming } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
const pick = { providerId:'codex', backendId:'codex', anthropicModel:'test' }
const account = () => ({owner:'me',token:'secret',baseUrl:'https://ilinkai.weixin.qq.com',cursor:'old',seen:[]})
const msg = { from_user_id:'me',message_type:1,message_id:'1',context_token:'reply',item_list:[{type:1,text_item:{text:'hello'}}] }
const json = value => new Response(JSON.stringify(value))
const pending = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), {once:true}))
function fixture(t, fetch, saved, answer = async ()=>'answer', host = {}) {
  t.mock.method(globalThis,'fetch',fetch)
  const updates = []
  const service = new WeixinService({
    read:()=>saved, save:value=>{saved=value}, resolve:value=>value ?? pick,
    change:state=>updates.push(state), answer, ...host,
  })
  t.after(()=>service.stop())
  return { service, updates, saved:()=>saved, action:(type,fields={})=>service.handle({type,...fields}) }
}
async function until(condition) {
  for(let i=0;i<100;i++) {
    if(condition()) return
    await delay(10)
  }
  assert.fail('state did not arrive')
}

test('both entry points share QR, PIN resumes login, credentials stay in main, logout removes them', async t=>{
  let codes=0
  const f=fixture(t,async(url,opts)=>{
    if(url.includes('get_bot_qrcode')){codes++;return json({qrcode:'private',qrcode_img_content:'display'})}
    if(url.includes('get_qrcode_status')) return json(url.includes('verify_code=123') ?
      {status:'confirmed',ilink_user_id:'me',ilink_bot_id:'bot',bot_token:'secret'} : {status:'need_verifycode'})
    return pending(opts.signal)
  })
  f.action('login'); f.action('login')
  await until(()=>f.action('read').status==='pin')
  assert.equal(codes,1)
  assert.equal(f.action('read').qr,'display')
  f.action('pin',{text:'123'})
  await until(()=>f.action('read').status==='online')
  assert.equal(f.saved().token,'secret')
  assert.doesNotMatch(JSON.stringify(f.updates),/secret|private/)
  f.action('logout')
  assert.equal(f.saved(),undefined)
  assert.equal(f.action('read').status,'idle')
})

test('restore cursor and reply once to the owner using the active model and context token',async t=>{
  const calls=[],sent=[],cursors=[]
  const f=fixture(t,async(url,opts)=>{
    if(url.endsWith('getconfig'))return json({})
    const body=JSON.parse(opts.body)
    if(url.endsWith('sendmessage')){sent.push(body.msg);return json({ret:0})}
    cursors.push(body.get_updates_buf)
    if(cursors.length===1)return json({msgs:[msg,msg,{...msg,message_id:'2',from_user_id:'other'}],get_updates_buf:'next'})
    return pending(opts.signal)
  }, account(),async (model,prompt)=>{calls.push({model,prompt});return 'ok'})
  f.action('model',{pick})
  await until(()=>cursors.length===2)
  assert.deepEqual(cursors,['old','next'])
  assert.deepEqual(calls,[{model:pick,prompt:'User: hello'}])
  assert.equal(sent.length,1)
  assert.equal(sent[0].context_token,'reply')
  assert.equal(sent[0].to_user_id,'me')
  assert.equal(sent[0].item_list[0].text_item.text,'ok')
  const next={...pick,anthropicModel:'other'}
  f.action('model',{pick:next})
  f.action('send',{text:'again'})
  await until(()=>calls.length===2)
  assert.deepEqual(calls[1],{model:next,prompt:'User: hello\nAssistant: ok\nUser: again'})
  assert.equal(sent.length,1)
})
test('ignore group, other user, bot echo, missing context and replay',()=>{
  for(const change of [{group_id:'g'},{from_user_id:'stranger'},{message_type:2},{context_token:''}])
    assert.equal(incoming(account(),{...msg,...change}),'')
  assert.equal(incoming({...account(),seen:['1']},msg),'')
})
test('session expiration removes credentials and offers a new QR',async t=>{
  const f=fixture(t,async()=>json({errcode:-14}),account())
  f.action('model',{pick})
  await until(()=>f.action('read').status==='expired')
  assert.equal(f.saved(),undefined)
})
test('logout discards late model output and prevents reply',async t=>{
  let release,posts=0
  const f=fixture(t,async url=>{
    if(url.endsWith('sendmessage'))posts++
    return json({msgs:[msg],get_updates_buf:'new'})
  },account(),()=>new Promise(resolve=>{release=resolve}))
  f.action('model',{pick})
  await until(()=>release)
  f.action('logout')
  release('late')
  await delay(20)
  assert.equal(posts,0)
  assert.equal(f.saved(),undefined)
  assert.deepEqual(f.action('read').lines,[])
})
test('reject login redirect to unrelated domain', async t=>{
  const f=fixture(t,async url=>json(url.includes('get_bot_qrcode')?{qrcode:'key',qrcode_img_content:'qr'}:
    {status:'scaned_but_redirect',redirect_host:'weixin.qq.com.example.org'}))
  f.action('login')
  await until(()=>f.action('read').status==='error')
  assert.equal(f.saved(),undefined)
})

test('only use saved owner context for explicit pushes, preserve unicode and keep pushes out of model', async t=>{
  const sent=[],prompts=[]
  const f=fixture(t,async(url,opts)=>{
    if(url.endsWith('getupdates'))return pending(opts.signal)
    sent.push(JSON.parse(opts.body).msg)
    return json({ret:0})
  }, {...account(),context:'ctx'},async(_,prompt)=>{prompts.push(prompt);return 'answer'})
  f.action('model',{pick})
  const text='a'.repeat(999)+'🚀https://example.org'
  f.action('push',{text})
  await until(()=>f.action('read').feedback==='sent')
  assert.equal(sent.length,2)
  assert.equal(sent[0].context_token,'ctx')
  assert.equal(sent.map(m=>m.item_list[0].text_item.text).join(''),text)
  f.action('send',{text:'private'})
  await until(()=>prompts.length>0)
  assert.deepEqual(prompts,['User: private'])
})
test('no context blocks file picker and outbound text',async t=>{
  let opened=false
  const f=fixture(t,async(_,opts)=>pending(opts.signal),account(),undefined,{choose:()=>{opened=true}})
  f.action('login')
  f.action('files')
  assert.equal(f.action('read').feedback,'missing')
  f.action('push',{text:'no'})
  assert.equal(f.action('read').feedback,'missing')
  assert.equal(opened,false)
})
test('image, GIF, video, office, archive and audio round trip through Tencent CDN format',async t=>{
  const names=['photo.jpg','clip.gif','movie.mp4','slides.pptx','sheet.xlsx','notes.docx','a.pdf','a.zip','a.wav','a.mp3','a.csv','a.txt']
  const files=names.map(name=>({name,bytes:Buffer.from(name)}))
  const cdn=new Map(),sent=[],decoded=[],kinds=[]
  let release
  const f=fixture(t,async(url,opts)=>{
    if(url.endsWith('getupdates')){
      if(release)return pending(opts.signal)
      return new Promise(resolve=>{release=resolve})
    }
    if(url.endsWith('getuploadurl')){
      const body=JSON.parse(opts.body)
      kinds.push(body.media_type)
      assert.equal(body.to_user_id,'me')
      return json({upload_param:'param'})
    }
    if(url.includes('/c2c/upload?')){
      const id='id-'+cdn.size
      cdn.set(id,Buffer.from(opts.body))
      return new Response(null,{headers:{'x-encrypted-param':id}})
    }
    if(url.includes('/c2c/download?')){
      return new Response(cdn.get(new URL(url).searchParams.get('encrypted_query_param')))
    }
    if(url.endsWith('sendmessage')){
      sent.push(JSON.parse(opts.body).msg.item_list[0])
      return json({ret:0})
    }
    throw Error('unexpected url')
  },{...account(),context:'ctx'},undefined,{
    choose:async()=>files,
    saveFile:async(_,read)=>decoded.push(await read()),
  })
  f.action('login')
  f.action('files')
  await until(()=>!f.action('read').transfer)
  assert.deepEqual(kinds,[1,1,2,...Array(9).fill(3)])
  assert.deepEqual(sent.map(i=>i.type),[2,2,5,...Array(9).fill(4)])
  assert.notDeepEqual(cdn.get('id-0'),files[0].bytes)
  release(json({msgs:[{...msg,item_list:sent}]}))
  await until(()=>f.action('read').lines.some(l=>l.files))
  const list=f.action('read').lines.at(-1).files
  assert.equal(list.length,names.length)
  assert.doesNotMatch(JSON.stringify(f.updates),/aes_key|encrypt_query_param|secret/)
  for(const file of list){
    f.action('save',{id:file.id})
    await until(()=>!f.action('read').transfer)
  }
  assert.deepEqual(decoded,files.map(f=>f.bytes))
})
test('voice transcript, quote, typing indicator and received attachment URL boundary', async t=>{
  const events=[]
  let requests=0
  const f=fixture(t,async(url,opts)=>{
    if(url.endsWith('getupdates')){
      if(requests++)return pending(opts.signal)
      return json({msgs:[{...msg,item_list:[{type:3,voice_item:{text:'hello',media:{full_url:'http://localhost/test'}}}]}]})
    }
    if(url.endsWith('getconfig'))return json({typing_ticket:'ticket'})
    if(url.endsWith('sendtyping'))events.push(JSON.parse(opts.body).status)
    if(url.startsWith('http://'))events.push('untrusted')
    return json({})
  },account(),async(_,text)=>{assert.equal(text,'User: hello');return 'Hi'},{
    saveFile:async(_,read)=>read()
  })
  f.action('login')
  await until(()=>events.length===2)
  const file=f.action('read').lines[0].files[0]
  f.action('save',{id:file.id})
  await until(()=>!f.action('read').transfer)
  assert.equal(f.action('read').feedback,'download')
  assert.deepEqual(events,[1,2])
  assert.equal(incoming(account(),{...msg,item_list:[{...msg.item_list[0],ref_msg:{title:'prior'}}]}),'[引用] prior\nhello')
})
const noticeThread = (id='t', projectId='p', extras={}) =>
  ({id,projectId,title:id,chatState:{items:[]},...extras})
const noticeRun = (thread,phase='succeeded') => ({
  projectId:thread.projectId,threadId:thread.id,requestId:'run-'+thread.id,phase,finishedAt:Date.now()
})
const noticePrompt = thread => ({
  projectId:thread.projectId,threadId:thread.id,requestId:'ask-'+thread.id,promptId:'prompt-'+thread.id,
  createdAt:Date.now(),kind:'question',ownerWebContentsId:7,
  payload:{kind:'question',permissionRequestId:'ask-'+thread.id,
    questions:[{question:'Question '+thread.title,multiSelect:false,options:[{label:'Choice '+thread.title}]}]}
})
test('notifications are opt-in, deduplicated and summarized once; single choice cannot approve tools',async t=>{
  const sent=[],answers=[]
  const f=fixture(t,async(url,opts)=>{
    if(url.endsWith('getupdates'))return pending(opts.signal)
    sent.push(JSON.parse(opts.body).msg.item_list[0].text_item.text)
    return json({})
  },{...account(),context:'ctx'},undefined,{respond:async a=>{answers.push(a);return true}})
  f.action('login')
  const service=f.service.notices
  const p={projectId:'p',threadId:'t',requestId:'r',promptId:'q',createdAt:Date.now(),kind:'question',ownerWebContentsId:7,
    payload:{kind:'question',permissionRequestId:'q',questions:[{question:'Color?',multiSelect:false,options:[{label:'Red'},{label:'Blue'}]}]}}
  const event={snapshot:{projectId:'p',project:{id:'p',name:'sample'},threads:[noticeThread()],runs:[noticeRun(noticeThread())],
    pendingPrompts:[p,{...p,promptId:'tool',kind:'permission'},{...p,promptId:'other',ownerWebContentsId:8}],routeGeneration:1}}
  service.observe(event,7)
  assert.equal(sent.length,0)
  f.action('prefs',{prefs:{tasks:true,daily:true,time:'00:00',questions:true}})
  service.observe(event,7);service.observe(event,7)
  service.tick();service.tick()
  await until(()=>sent.length===3)
  assert.match(sent[0],/任务完成/)
  assert.match(sent[2],/已完成 1 项/)
  const code=sent[1].match(/选择 ([0-9a-f]{8})/)[1]
  await service.respond('选择 '+code+' 2')
  await service.respond('选择 '+code+' 1')
  assert.equal(answers.length,1)
  assert.equal(answers[0].response.updatedInput.answers['Color?'],'Blue')
  f.action('logout')
  assert.equal(f.service.notices,undefined)
})
test('a resolved or expired question cannot be answered from WeChat',async t=>{
  const sent=[],answers=[]
  const f=fixture(t,async(url,opts)=>{
    if(url.endsWith('getupdates'))return pending(opts.signal)
    sent.push(JSON.parse(opts.body).msg.item_list[0].text_item.text)
    return json({})
  },{...account(),context:'ctx',prefs:{questions:true}},undefined,{respond:async input=>{answers.push(input);return true}})
  f.action('login')
  const notices=f.service.notices
  const p={projectId:'p',threadId:'t',requestId:'r',promptId:'q',createdAt:Date.now(),kind:'question',ownerWebContentsId:7,
    payload:{kind:'question',permissionRequestId:'q',questions:[{question:'Color?',multiSelect:false,options:[{label:'Red'}]}]}}
  const observe=pendingPrompts=>notices.observe({snapshot:{projectId:'p',project:{id:'p',name:'sample'},threads:[noticeThread()],runs:[],pendingPrompts,routeGeneration:1}},7)
  observe([p])
  await until(()=>sent.length===1)
  observe([])
  await notices.respond(sent[0].match(/选择 [a-f0-9]{8} 1/)[0])
  observe([{...p,promptId:'q2'}])
  await until(()=>sent.length===2)
  notices.tick(new Date(Date.now()+601000))
  await notices.respond(sent[1].match(/选择 [a-f0-9]{8} 1/)[0])
  assert.equal(answers.length,0)
})
test('Bot homes, project Bots and Bot groups never enter WeChat tasks, questions or daily totals',async t=>{
  const sent=[]
  const f=fixture(t,async(url,opts)=>{
    if(url.endsWith('getupdates'))return pending(opts.signal)
    sent.push(JSON.parse(opts.body).msg.item_list[0].text_item.text)
    return json({})
  },{...account(),context:'ctx',prefs:{questions:true,tasks:true,daily:true,time:'00:00'}})
  f.action('login')
  const notices=f.service.notices
  const bot={id:'demo',name:'BOT_PRIVATE'}
  const message=fields=>({chatState:{items:[{type:'message',...fields}]}})
  const normal=noticeThread('normal')
  const ordinaryGroup=noticeThread('model-group','p',message({group:{host:pick,members:[pick]}}))
  const hidden=[
    noticeThread('BOT_PRIVATE-active','p',{bot:{active:bot,participants:[bot]}}),
    noticeThread('BOT_PRIVATE-former','p',{bot:{participants:[bot]}}),
    noticeThread('BOT_PRIVATE-history','p',message({bot})),
    noticeThread('BOT_PRIVATE-host','p',message({group:{host:{...pick,bot},members:[pick]}})),
    noticeThread('BOT_PRIVATE-member','p',message({group:{host:pick,members:[{...pick,bot}]}})),
    noticeThread('BOT_PRIVATE-copy','p',message({group:{host:pick,members:[pick],speaker:{...pick,bot},copied:true}})),
  ]
  const observe=(projectId,name,threads,candidates=threads)=>notices.observe({snapshot:{
    projectId,project:{id:projectId,name},threads,routeGeneration:1,
    runs:candidates.map(thread=>noticeRun(thread,thread.id.startsWith('BOT_PRIVATE')?'failed':'succeeded')),
    pendingPrompts:candidates.map(noticePrompt)
  }},7)
  observe('bot-home:demo','BOT_PRIVATE-home',[noticeThread('BOT_PRIVATE-chat','bot-home:demo')])
  notices.task({thread:{projectId:'bot-home:demo'},projectPath:'/demo',task:{title:'BOT_PRIVATE-task'},
    runtime:{status:'done',requestId:'BOT_PRIVATE-plugin',updatedAt:new Date().toISOString()}})
  assert.equal(f.saved().events,undefined)
  assert.equal(f.saved().daily,undefined)
  const threads=[normal,ordinaryGroup,...hidden]
  observe('p','project',threads,[...threads,noticeThread('BOT_PRIVATE-missing')])
  notices.tick()
  await until(()=>sent.some(text=>text.includes('今日汇总')))
  assert.equal(sent.length,5)
  assert.match(sent[0],/任务完成 · normal/)
  assert.match(sent[1],/任务完成 · model-group/)
  assert.match(sent[2],/Question normal/)
  assert.match(sent[3],/Choice model-group/)
  assert.match(sent[4],/已完成 2 项，失败 0 项/)
  assert.deepEqual(f.saved().events,['run-normal','run-model-group','q:prompt-normal','q:prompt-model-group'])
  assert.doesNotMatch(JSON.stringify([sent,f.updates]),/BOT_PRIVATE/)
})
test('switching a project chat to a Bot revokes both delivered choices and queued questions',async t=>{
  const sent=[],answers=[]
  const f=fixture(t,async(url,opts)=>{
    if(url.endsWith('getupdates'))return pending(opts.signal)
    sent.push(JSON.parse(opts.body).msg.item_list[0].text_item.text)
    return json({})
  },{...account(),context:'ctx',prefs:{questions:true}},undefined,{respond:async a=>{answers.push(a);return true}})
  f.action('login')
  const notices=f.service.notices
  const first=noticeThread('first'),queued=noticeThread('queued'),other=noticeThread('other')
  const observe=(threads,pendingPrompts)=>notices.observe({snapshot:{
    projectId:'p',project:{id:'p',name:'project'},threads,runs:[],pendingPrompts,routeGeneration:1
  }},7)
  const p=noticePrompt(first),q=noticePrompt(queued)
  observe([first],[p])
  await until(()=>sent.length===1)
  observe([first,queued],[p,q])
  const bot={id:'demo',name:'demo'}
  const bound=thread=>({...thread,bot:{active:bot,participants:[bot]}})
  observe([bound(first),bound(queued),other],[p,q,noticePrompt(other)])
  await until(()=>sent.some(text=>text.includes('Question other')))
  assert.equal(sent.length,2)
  assert.doesNotMatch(JSON.stringify(f.updates),/Question queued/)
  assert.match(await notices.respond(sent[0].match(/选择 [a-f0-9]{8} 1/)[0]),/不可用/)
  assert.equal(answers.length,0)
  await notices.respond(sent[1].match(/选择 [a-f0-9]{8} 1/)[0])
  assert.equal(answers.length,1)
  assert.equal(answers[0].threadId,'other')
})
test('screenshot cancellation, upload size cap and send failure are visible without a false success',async t=>{
  let choices=0
  const f=fixture(t,async(url,opts)=>{
    if(url.endsWith('getupdates'))return pending(opts.signal)
    return json({ret:3})
  },{...account(),context:'ctx'},undefined,{choose:async screen=>{
    choices++
    if(screen)return []
    throw Error('size')
  }})
  f.action('login')
  f.action('screenshot')
  await until(()=>!f.action('read').transfer)
  assert.equal(f.action('read').feedback,undefined)
  f.action('files')
  await until(()=>!f.action('read').transfer)
  assert.equal(f.action('read').feedback,'size')
  f.action('push',{text:'failed'})
  await until(()=>!f.action('read').transfer)
  assert.equal(f.action('read').feedback,'delivery')
  assert.equal(f.action('read').lines.length,0)
  assert.equal(choices,2)
})

test('dynamic WeChat labels resolve in Chinese and English', async () => {
  const { readFile } = await import('node:fs/promises')
  const labels = [
    'idle','loading','waiting','scanned','pin','expired','error','online','reconnecting','storage','bound',
    'sent','delivery','size','clipboard','saved','missing','download','failure','model',
    'phone','desktop','assistant','outbound','notice',
    ...['tasks','questions','daily'].flatMap(key => [key, key+'Hint']),
  ]
  for (const locale of ['zh','en']) {
    const { wx } = JSON.parse(await readFile(new URL('../src/locales/'+locale+'.json', import.meta.url),'utf8'))
    for (const key of labels) assert.ok(wx[key]?.trim(), locale+'.wx.'+key)
  }
})

test('AC-WX-17 · /new starts a fresh chat without sending the command to a model or erasing visible history', async t=>{
  const prompts=[], sent=[]
  const line=(id,text)=>({...msg,message_id:id,context_token:id,item_list:[{type:1,text_item:{text}}]})
  const reset=line('reset','  /new  ')
  let batch=[line('before','上一段'),reset,reset,line('after','新话题'),line('more','介绍 /new 命令')]
  const f=fixture(t,async(url,opts)=>{
    if(url.endsWith('getconfig'))return json({})
    if(url.endsWith('sendmessage')){sent.push(JSON.parse(opts.body).msg);return json({ret:0})}
    if(!batch)return pending(opts.signal)
    const msgs=batch;batch=null;return json({msgs})
  },account(),async(_,prompt)=>{prompts.push(prompt);return '答复'+prompts.length})
  f.action('read')
  await until(()=>sent.length===4)
  assert.deepEqual(prompts,['User: 上一段','User: 新话题','User: 新话题\nAssistant: 答复2\nUser: 介绍 /new 命令'])
  assert.equal(sent[1].context_token,'reset')
  assert.match(sent[1].item_list[0].text_item.text,/已新建对话/)
  assert.ok(f.action('read').lines.some(l=>l.text==='上一段'))
  f.action('send',{text:'/new'})
  f.action('send',{text:'桌面新话题'})
  await until(()=>prompts.length===4)
  assert.equal(prompts.at(-1),'User: 桌面新话题')
  assert.equal(sent.length,4)
})

test('AC-WX-18 · assistant phone /new isolates late chat answers and keeps a running task',async t=>{
  const sent=[],history=[]
  let deliver,finishChat,finishVideo
  const home=await mkdtemp(join(tmpdir(),'wx-new-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  const assistant={home,projects:()=>[],catalog:async()=>'',link:()=>new Promise(r=>finishVideo=r)}
  const f=fixture(t,async(url,opts)=>{
    if(url.endsWith('sendmessage')){sent.push(JSON.parse(opts.body).msg.item_list[0].text_item.text);return json({ret:0})}
    if(url.endsWith('getupdates'))return new Promise((resolve,reject)=>{
      deliver=resolve
      opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true})
    })
    return pending(opts.signal)
  },{...account(),prefs:{assistantMode:true}},async(_,prompt)=>{
    if(prompt.startsWith('只分类'))return '{"kind":"chat"}'
    const input=JSON.parse(prompt.slice(prompt.indexOf('{')))
    history.push(input.history)
    if(input.text==='慢回复')return new Promise(r=>finishChat=r)
    return '答复'+input.text
  },{assistant})
  f.action('read')
  let seq=0
  async function phone(text){
    await until(()=>!!deliver)
    const respond=deliver;deliver=undefined
    respond(json({msgs:[{...msg,message_id:String(++seq),item_list:[{type:1,text_item:{text}}]}]}))
  }
  await phone('旧话题')
  await until(()=>sent.some(s=>s.includes('答复旧话题')))
  await phone('慢回复')
  await until(()=>!!finishChat)
  await phone('https://youtu.be/test')
  await until(()=>!!finishVideo)
  await phone('/new')
  await until(()=>sent.some(s=>s.includes('已新建对话')))
  finishChat('不应串入新对话')
  finishVideo({text:'视频任务完成'})
  await until(()=>sent.some(s=>s.includes('视频任务完成')))
  await phone('新话题')
  await until(()=>sent.some(s=>s.includes('答复新话题')))
  assert.deepEqual(history,[[],['旧话题','答复旧话题'],[]])
  assert.doesNotMatch(sent.join(''),/不应串入新对话/)
  assert.equal(f.saved().jobs.length,4)
})
