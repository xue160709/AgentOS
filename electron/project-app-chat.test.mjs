// Exercise the real project chat broker with synthetic profiles and an in-memory workspace.
// Provider turns and the desktop confirmation / window surfaces are the only stubs.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import { test } from 'node:test'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: { contents: "export * from './electron/project-app/chat'; export { AppRuns } from './electron/project-app/runs'; export * from './electron/project-app/thread-picker'; export { ProjectChatBroker } from './electron/project-chat-broker'", resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm',
})
const { AppChat, AppRuns, ProjectChatBroker, chooseProjectThread } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
const pick = { backendId:'codex', providerId:'codex', anthropicModel:'model-a' }
const backends = () => ({
  version:1, backends:{
    'claude-code': {enabled:false},
    codex: {enabled:true, installed:true, defaultModel:'model-a', models:['model-a','model-b'], executablePath:'/private/CLI', extraArgs:['secret-key']},
  },
})
const bot = { id:'researcher', name:'研究员', role:'check sources', instructions:'private-role', revision:1, modelPick:pick }
const input = { key:'run1', kind:'bot', botId:bot.id, text:'50 to 34' }
const msg = (id,content) => ({ type:'message',role:'assistant',status:'done',id,content,createdAt:1 })
const thread = (id,opts={}) => ({
  id, title:'Private-'+id, projectId:'p', creationSource:{kind:'user'}, createdAt:1,updatedAt:1,
  chatState:{modelPick:pick,model:'model-a',items:[msg('old','old-public'),{type:'thinking',id:'internal',content:'hidden-notes'}]},
  ...opts,
})
async function fixture(t,opts={}) {
  const root = await realpath(await mkdtemp(join(tmpdir(),'agentos-chat-api-')))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const skillDir=join(root,'.agents','skills','audit')
  await mkdir(skillDir,{recursive:true})
  await writeFile(join(skillDir,'SKILL.md'),'---\nname: audit\ndescription: check notes\n---\nReview $1 and $ARGUMENTS')
  let state={
    workspaceRevision:0,activeProjectId:'p',activeThreadId:'',
    projects:[{id:'p',name:'Demo',path:root,createdAt:1,updatedAt:1}],
    threads:[thread('known'),thread('unlisted'),thread('foreign',{projectId:'elsewhere'}),thread('archived',{archivedAt:1}),
      thread('web',{creationSource:{kind:'website'}}),thread('private',{bot:{active:bot,participants:[bot]}})],
  }
  const calls=[], submitted=[], cancelled=[], opened=[], decisions=[],updates=[]
  const bots=[{...bot},{...bot,id:'old',name:'retired',archived:true}]
  const broker = new ProjectChatBroker({
    store:{read:()=>state,current:()=>state,save:async next=>(state=next)},
    runner:{
      submit(payload) { submitted.push(payload); return { requestId:'tool-'+submitted.length } },
      async cancel(id) {cancelled.push(id);broker.publish({type:'cancelled',requestId:id})},
      async resetThread() {},
    },
  })
  t.after(()=>broker.dispose())
  const host={
    root, project:'Demo',projectId:'p',locale:'zh',
    settings:()=>({providers:[],activeProviderId:'',activeAnthropicModel:''}), backends,defaultPick:()=>pick,
    permissions:['agent','tools','history'],broker:()=>broker, bots:{list:()=>bots,get:id=>bots.find(b=>b.id===id)},
    workspace:()=>state,allowedThreads:()=>['known','foreign','archived','private','web'],
    preflight:()=>undefined,
    run:async req=>{calls.push(req);req.preview?.('32');return {text:'32%'}},
    openThread:async (p,id)=>opened.push([p,id]),
    ...opts,
  }
  const controller=new AbortController()
  const ctx={ signal:controller.signal,check:()=>controller.signal.throwIfAborted(),update:value=>updates.push(value),
    confirm:async (title,body)=>{decisions.push({title,body});return true} }
  return {api:new AppChat(host),host,state:()=>state,ctx,controller,updates,calls,decisions,opened,cancelled,submitted,broker,bots}
}

test('AC-APP-001 only exposes capability labels and app-authorized project threads',async t=>{
  const f=await fixture(t)
  const caps=await f.api.capabilities()
  assert.deepEqual(caps.bots,[{id:'researcher',name:'研究员'}])
  assert.deepEqual(caps.skills,[{command:'bot-draft',description:'根据需求创建或完善未保存的 Bot 草稿 / Draft a reusable assistant'},{command:'audit',description:'check notes'}])
  assert.deepEqual(caps.threads,[{id:'known',name:'Private-known'}])
  assert.equal(caps.models.length,2)
  assert.doesNotMatch(JSON.stringify(caps),/private-role|secret-key|old-public|hidden-notes|unlisted|archived|\/private\/CLI/)
  assert.equal(f.decisions.length,0)
})
test('AC-APP-012 model and local skill use approved text snapshots in the tool-free adapter',async t=>{
  const f=await fixture(t)
  const modelId=(await f.api.capabilities()).models.find(x=>x.name.includes('model-b')).id
  const model=await f.api.run({key:'a',kind:'model',text:'hello',modelId},f.ctx)
  assert.equal(model.text,'32%')
  assert.equal(f.calls[0].pick.anthropicModel,'model-b')
  await f.api.run({key:'b',kind:'skill',text:'first second',skill:'/audit'},f.ctx)
  assert.match(f.calls[1].prompt,/Review first and first second/)
  assert.ok(f.decisions[1].body.includes(f.calls[1].prompt))
  assert.ok(f.updates.some(update=>update.text==='32'))
  await assert.rejects(f.api.run({...input,kind:'skill',skill:'missing'},f.ctx))
  await assert.rejects(f.api.run({key:'z',kind:'model',text:'bad',modelId:'invalid'},f.ctx))
  await assert.rejects(f.api.run({...input,tools:true},f.ctx))
  assert.equal(f.submitted.length,0)
  assert.equal(f.calls.length,2)
})
test('AC-APP-015/017 Bot public answer stays in one real thread, opening it never resubmits',async t=>{
  const f=await fixture(t)
  const result=await f.api.run(input,f.ctx)
  assert.ok(result.threadId && result.requestId)
  assert.equal(result.text,'32%')
  assert.match(f.calls[0].botInstructions,/private-role/)
  assert.doesNotMatch(JSON.stringify([result,f.updates,f.decisions]),/private-role|secret-key/)
  const items=()=>f.state().threads.find(row=>row.id===result.threadId).chatState.items
  assert.deepEqual(items().map(m=>[m.role,m.content]),[['user','50 to 34'],['assistant','32%']])
  assert.deepEqual(items()[1].bot,{id:'researcher',name:'研究员'})
  assert.equal(items()[1].status,'done')
  await f.api.open({...result,id:'1',status:'completed'},f.ctx)
  assert.deepEqual(f.opened,[['p',result.threadId]])
  assert.equal(f.calls.length,1)
  const follow=await f.api.run({...input,key:'2',text:'accuracy?',threadId:result.threadId},f.ctx)
  assert.equal(follow.threadId,result.threadId)
  assert.match(f.calls[1].prompt,/50 to 34/)
  assert.match(f.calls[1].prompt,/32%/)
  assert.equal(items().length,4)
  assert.equal(f.submitted.length,0)
})
test('AC-APP-013 history and tools require independent grants and never expose hidden content',async t=>{
  const f=await fixture(t)
  const ask={key:'chat',kind:'chat',text:'continue',threadId:'unlisted'}
  const result=await f.api.run(ask,f.ctx)
  assert.doesNotMatch(JSON.stringify(result),/old-public|hidden-notes/)
  assert.equal(f.decisions.length,1)
  const denied={...f.ctx,confirm:async()=>false}
  await assert.rejects(f.api.history('unlisted',denied))
  const history=await f.api.history('unlisted',f.ctx)
  assert.deepEqual(history.map(l=>l.text),['old-public','continue','32%'])
  assert.doesNotMatch(JSON.stringify(history),/hidden-notes/)
  let approved=0
  await assert.rejects(f.api.run({...ask,tools:true},{...f.ctx,confirm:async()=>++approved===1}))
  assert.equal(approved,2)
  assert.equal(f.submitted.length,0)
  const limited=new AppChat({...f.host,permissions:['agent']})
  await assert.rejects(limited.history('known',f.ctx))
  await assert.rejects(limited.run({...ask,tools:true},f.ctx))
  assert.equal(f.submitted.length,0)
})
test('AC-APP-018 one-shot result transfer is confirmed once and does not issue another model call',async t=>{
  const f=await fixture(t)
  const run={id:'r1',status:'completed',kind:'model',text:'32%'}
  const n=f.state().threads.length
  await assert.rejects(f.api.open(run,{...f.ctx,confirm:async()=>false}))
  assert.equal(f.state().threads.length,n)
  const [a,b]=await Promise.all([f.api.open(run,f.ctx),f.api.open(run,f.ctx)])
  assert.equal(a.threadId,b.threadId)
  assert.equal(f.state().threads.length,n+1)
  assert.equal(f.decisions.length,1)
  assert.match(f.decisions[0].body,/32%/)
  assert.deepEqual(f.state().threads[0].chatState.items.map(x=>x.content),['32%'])
  assert.equal(f.calls.length+f.submitted.length,0)
})
test('AC-APP-023/024 archived, foreign, private, invalid and changed targets fail closed',async t=>{
  const f=await fixture(t)
  for(const id of ['foreign','archived','web','private','nonexistent']) {
    await assert.rejects(f.api.run({...input,threadId:id},f.ctx))
    await assert.rejects(f.api.history(id,f.ctx))
    await assert.rejects(f.api.open({id:'run',threadId:id},f.ctx))
  }
  assert.equal(f.decisions.length,0)
  await assert.rejects(f.api.run(input,{...f.ctx,confirm:async()=>{f.bots[0].archived=true;return true}}))
  await assert.rejects(f.api.run(input,f.ctx))
  assert.equal(f.calls.length+f.submitted.length,0)
  assert.equal(f.state().threads.length,6)
})
test('AC-APP-021 app cancellation also terminates its broker projection',async t=>{
  const start=Promise.withResolvers()
  const f=await fixture(t,{run:req=>new Promise((resolve,reject)=>{
    start.resolve(req);req.signal.addEventListener('abort',()=>reject(new Error('stopped')),{once:true})
  })})
  const pending=f.api.run(input,f.ctx)
  const req=await start.promise
  f.controller.abort()
  await assert.rejects(pending)
  await f.broker.idle()
  assert.equal(req.signal.aborted,true)
  assert.equal(f.broker.projectBusy('p'),false)
  assert.equal(f.state().threads[0].chatState.items.at(-1).status,'cancelled')
})
test('native cancellation targets only the corresponding text-only request',async t=>{
  const start=Promise.withResolvers()
  const f=await fixture(t,{run:req=>new Promise((resolve,reject)=>{
    start.resolve(req);req.signal.addEventListener('abort',()=>reject(new Error('stopped')),{once:true})
  })})
  const pending=f.api.run(input,f.ctx)
  const req=await start.promise
  const run=f.broker.core.runSnapshots('project','p')[0]
  const cancelled=await f.broker.cancelRun({projectId:'p',threadId:run.threadId,requestId:run.requestId,routeGeneration:run.routeGeneration})
  assert.ok(cancelled.ok)
  await assert.rejects(pending)
  assert.equal(req.signal.aborted,true)
  assert.equal(f.cancelled.length,0)
  assert.equal(f.broker.projectBusy('p'),false)
})
test('tool-enabled chat sends via broker only after explicit approval and observes exactly its own reply',async t=>{
  const f=await fixture(t)
  const p=f.api.run({key:'t',kind:'chat',text:'run tool',tools:true,threadId:'known'},f.ctx)
  for(let i=0; i<1000 && !f.submitted.length; i++) await tick()
  assert.equal(f.submitted.length,1)
  assert.equal(f.decisions.length,2)
  f.broker.publish({type:'assistant_delta',messageId:'assistant-tool-1',requestId:'tool-1',text:'draft'})
  f.broker.publish({type:'result',requestId:'tool-1',result:'final result',sessionId:'secret-session'})
  const done=await p
  assert.equal(done.text,'final result')
  assert.equal(done.requestId,'tool-1')
  assert.doesNotMatch(JSON.stringify([done,f.updates]),/old-public|hidden-notes|secret-session/)
})

test('host picker discloses only the chosen ordinary chat, never its history or private targets',async t=>{
  const f=await fixture(t,{allowedThreads:()=>[]})
  let choices
  f.host.chooseThread=async candidates=>{choices=candidates;return 'unlisted'}
  assert.deepEqual((await f.api.capabilities()).threads,[])
  const selected=await f.api.pickThread(f.ctx)
  assert.deepEqual(selected,{id:'unlisted',name:'Private-unlisted'})
  assert.deepEqual(choices.map(c=>c.id).sort(),['known','unlisted'])
  assert.doesNotMatch(JSON.stringify(choices),/old-public|hidden-notes/)
  assert.deepEqual((await f.api.capabilities()).threads,[selected])
  assert.equal(f.calls.length+f.submitted.length,0)
  await assert.rejects(f.api.history(selected.id,{...f.ctx,confirm:async()=>false}))
  assert.deepEqual((await f.api.history(selected.id,f.ctx)).map(l=>l.text),['old-public'])
})
test('host picker cancellation, forged result, stale title and changed project do not make titles discoverable',async t=>{
  const f=await fixture(t,{allowedThreads:()=>[],chooseThread:async()=>undefined})
  assert.equal(await f.api.pickThread(f.ctx),null)
  f.host.chooseThread=async()=> 'foreign'
  await assert.rejects(f.api.pickThread(f.ctx))
  f.host.chooseThread=async()=>{f.state().threads[0].title='renamed during approval';return 'known'}
  await assert.rejects(f.api.pickThread(f.ctx))
  f.host.chooseThread=async()=>{f.state().projects[0].path+='/other';return 'known'}
  await assert.rejects(f.api.pickThread(f.ctx))
  f.state().projects[0].path=f.host.root
  assert.deepEqual((await f.api.capabilities()).threads,[])
})
test('native choice pagination uses inert numbered actions and always defaults to cancel',async()=>{
  const rows=Array.from({length:8},(_,i)=>({id:'id-'+i,name:'line '+i+'\nnext\u202E'}))
  const pages=[]
  const chosen=await chooseProjectThread(rows,'en',async options=>{
    pages.push(options)
    assert.equal(options.defaultId,options.cancelId)
    assert.doesNotMatch(options.detail,/\u202E|\nnext/)
    return {response:pages.length===1?options.buttons.indexOf('Next'):1}
  })
  assert.equal(pages.length,2)
  assert.equal(chosen,rows[3].id)
  assert.equal(await chooseProjectThread(rows,'zh',async opts=>({response:opts.cancelId})),undefined)
  assert.equal(await chooseProjectThread([], 'zh',async()=>assert.fail('empty choices must not prompt')),undefined)
})
test('transferring a non-default model result preserves the model on the native chat and follow-up',async t=>{
  const f=await fixture(t)
  const modelId=(await f.api.capabilities()).models.find(x=>x.name.includes('model-b')).id
  const {threadId}=await f.api.open({id:'r',status:'completed',kind:'model',modelId,text:'32%'},f.ctx)
  await f.api.run({key:'next',kind:'chat',modelId,threadId,text:'continue'},f.ctx)
  assert.equal(f.calls[0].pick.anthropicModel,'model-b')
  assert.equal(f.state().threads[0].chatState.modelPick.anthropicModel,'model-b')
  assert.equal(f.state().threads[0].chatState.items.length,3)
})
test('history filters hidden compaction receipts, local paths and control-plane records',async t=>{
  const f=await fixture(t)
  const items=f.state().threads[0].chatState.items
  items.push({...msg('c','/compact'),role:'user'},msg('r','private digest'),{...msg('q','what next?'),role:'user'},msg('a','password=donotshow /private/tmp/test.txt'))
  const history=await f.api.history('known',f.ctx)
  assert.deepEqual(history.map(l=>l.text),['old-public','what next?','[hidden] [local path]'])
  assert.doesNotMatch(JSON.stringify(f.decisions),/hidden-notes|private digest|donotshow|test\.txt/)
})
test('only approved discussion speech is visible for an SDK group bound to a host Bot',async t=>{
  const f=await fixture(t)
  const group=thread('group',{bot:{active:bot,participants:[bot]}})
  group.chatState.items.push({...msg('reply','result'),group:{kind:'answer',round:'g',speaker:{...pick,bot},members:[]}})
  f.state().threads.push(group)
  await assert.rejects(f.api.open({id:'g',kind:'group',threadId:'group'},f.ctx))
  f.host.permissions.push('group')
  await f.api.open({id:'g',kind:'group',threadId:'group'},f.ctx)
  assert.deepEqual(f.opened,[['p','group']])
  const history=await f.api.history('group',f.ctx)
  assert.deepEqual(history.map(l=>l.text),['result'])
  assert.match(history[0].speaker,/研究员/)
  await assert.rejects(f.api.run({key:'x',kind:'chat',text:'test',threadId:'group'},f.ctx))
})

test('an empty group cannot be opened as an ordinary chat before its first public message',async t=>{
  const f=await fixture(t)
  f.host.permissions.push('group')
  await assert.rejects(f.api.open({id:'g',kind:'group',threadId:'known'},f.ctx))
  assert.deepEqual(f.opened,[])
})
test('a queued native stop takes precedence over a later queued text completion',async t=>{
  const start=Promise.withResolvers(), reply=Promise.withResolvers(), block=Promise.withResolvers()
  const f=await fixture(t,{run:async req=>{start.resolve(req);return reply.promise}})
  const pending=f.api.run(input,f.ctx)
  await start.promise
  const run=f.broker.core.runSnapshots('project','p')[0]
  const lock=f.broker.core.enqueue(()=>block.promise)
  const stop=f.broker.cancelRun({projectId:'p',threadId:run.threadId,requestId:run.requestId,routeGeneration:run.routeGeneration})
  reply.resolve({text:'must not replace cancellation'})
  await tick()
  block.resolve()
  await lock
  assert.equal((await stop).ok,true)
  await assert.rejects(pending,{name:'AbortError'})
  const last=f.state().threads[0].chatState.items.at(-1)
  assert.equal(last.status,'cancelled')
  assert.doesNotMatch(last.content,/must not replace/)
})
test('approved native chat observes permission waits and stops the exact run without exposing inputs',async t=>{
  const f=await fixture(t)
  const waiting=Promise.withResolvers()
  const ctx={...f.ctx,update:patch=>{f.updates.push(patch);if(patch.status==='waiting') waiting.resolve()}}
  const p=f.api.run({key:'x',kind:'chat',text:'run tool',tools:true},ctx)
  for(let i=0; i<1000 && !f.submitted.length; i++) await tick()
  assert.equal(f.submitted.length,1)
  f.broker.publish({type:'permission_request',requestId:'tool-1',permissionRequestId:'ask',toolUseId:'u',
    toolName:'Write',title:'write',displayName:'write',description:'private detail',inputPreview:'secret data'})
  let timeout
  try {
    await Promise.race([waiting.promise,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('waiting status missing')),3000)})])
  } finally {
    clearTimeout(timeout)
    f.controller.abort()
  }
  await assert.rejects(p,{name:'AbortError'})
  await f.broker.idle()
  assert.deepEqual(f.cancelled,['tool-1'])
  assert.equal(f.broker.projectBusy('p'),false)
  assert.doesNotMatch(JSON.stringify(f.updates),/secret data|private detail/)
})
test('revisions while approving and late replies from archived Bot profiles fail closed',async t=>{
  const f=await fixture(t)
  const changed={...f.ctx,confirm:async()=>{f.state().threads[0].updatedAt++;return true}}
  await assert.rejects(f.api.run({...input,threadId:'known'},changed))
  assert.equal(f.calls.length,0)
  f.host.run=async()=>{f.bots[0].archived=true;return {text:'outdated answer'}}
  await assert.rejects(f.api.run(input,f.ctx))
  assert.doesNotMatch(JSON.stringify(f.updates),/outdated answer/)
  assert.equal(f.broker.projectBusy('p'),false)
  assert.equal(f.state().threads[0].chatState.items.at(-1).status,'error')
})
test('structured final answers replace preliminary text and native diagnostics remain private',async t=>{
  const f=await fixture(t,{run:async req=>{req.preview?.('draft');return {text:'{"ok":true}'}}})
  const value=await f.api.run(input,f.ctx)
  assert.deepEqual(value.result,{ok:true})
  assert.equal(f.state().threads[0].chatState.items.at(-1).content,value.text)
  f.host.run=async()=>{throw Error('raw stderr /Users/example secret')}
  await assert.rejects(f.api.run({...input,key:'x'},f.ctx),err=>!err.message.includes('raw stderr'))
  assert.doesNotMatch(JSON.stringify(f.state().threads[0]),/raw stderr/)
  assert.equal(f.broker.projectBusy('p'),false)
})

// Keep the real ledger in the loop to catch ownership and transfer regressions across restarts.
async function apps(t) {
  let runs, approve = true
  const f = await fixture(t, {allowedThreads:()=>runs.threads(),chooseThread:async()=>'unlisted'})
  const options = () => ({
    check(){},changed(){},read(){},permissions:f.host.permissions,directory:join(f.host.root,'.synthetic-runs'),
    confirm:async (...args)=>{await f.ctx.confirm(...args);return approve},
    open:f.api.open.bind(f.api),run:f.api.run.bind(f.api),pickThread:f.api.pickThread.bind(f.api),
    history:f.api.history.bind(f.api),capabilities:f.api.capabilities.bind(f.api)
  })
  runs=new AppRuns(options())
  t.after(()=>runs.dispose())
  const api=(op,...args)=>runs.call('agent.'+op,args)
  const done=async id=>{
    for(let i=0;i<2000;i++) {
      const r=await api('get',id)
      if(['failed','completed','cancelled','partial'].includes(r.status)) return r
      await tick()
    }
    throw Error('Timeout')
  }
  return {
    f,api,done,allow(v){approve=v},
    restart(){
      runs.dispose()
      f.api=new AppChat(f.host)
      runs=new AppRuns(options())
    },
  }
}
test('AC-APP-001/013 real registry + real broker: no unapproved title, host picker allowed, follow-up returned on same thread',async t=>{
  const {api,allow,f,done}=await apps(t)
  allow(false)
  const denied=await api('run',{kind:'chat',key:'deny',threadId:'unlisted',text:'look'})
  assert.equal((await done(denied.id)).status,'failed')
  assert.deepEqual((await api('capabilities')).threads,[])
  await assert.rejects(api('open',denied.id))
  allow(true)
  const selection=await api('pickThread')
  const chat=await api('run',{kind:'chat',key:'allow',threadId:selection.id,text:'look'})
  const result=await done(chat.id)
  assert.equal(result.threadId,'unlisted')
  assert.doesNotMatch(JSON.stringify(result),/old-public/)
  const turn=await api('followup',chat.id,'next','follow')
  assert.equal((await done(turn.id)).threadId,'unlisted')
  assert.equal(f.calls.length,2)
})
test('AC-APP-018/022 registry transfer/restart with explicit model and native opening failure retains exactly one seed',async t=>{
  const {api,f,done,restart}=await apps(t)
  const modelId=(await api('capabilities')).models.find(m=>m.name.includes('model-b')).id
  const r=await api('run',{key:'first',kind:'model',modelId,text:'hello'})
  await done(r.id)
  const native=f.host.openThread
  f.host.openThread=async()=>{throw Error('window failed')}
  await assert.rejects(api('open',r.id))
  const saved=(await api('get',r.id)).threadId
  assert.ok(saved)
  restart()
  assert.equal((await api('get',r.id)).threadId,saved)
  f.host.openThread=native
  const opened=await api('open',r.id)
  assert.equal(opened.threadId,saved)
  assert.equal(f.state().threads.length,7)
  const next=await api('followup',r.id,'next','next')
  assert.equal((await done(next.id)).status,'completed')
  assert.equal(f.calls[1].pick.anthropicModel,'model-b')
})
test('AC-APP-015/021 Bot followup uses Bot identity, enables native cancellation and survives registry restart',async t=>{
  const {api,f,done,restart}=await apps(t)
  const a=await api('run',input)
  const r=await done(a.id)
  assert.equal(r.status,'completed')
  restart()
  const b=await api('followup',a.id,'next','bot-next')
  assert.equal((await done(b.id)).status,'completed')
  assert.match(f.calls[1].botInstructions,/private-role/)
  const started=Promise.withResolvers()
  f.host.run=async req=>new Promise((resolve,reject)=>{
    started.resolve(req)
    req.signal.addEventListener('abort',()=>reject(new Error('stopped')),{once:true})
  })
  const c=await api('followup',b.id,'next','bot-cancel')
  await started.promise
  const current=f.broker.core.runSnapshots('project','p').at(-1)
  assert.equal((await f.broker.cancelRun({projectId:'p',threadId:current.threadId,requestId:current.requestId,routeGeneration:current.routeGeneration})).ok,true)
  assert.equal((await done(c.id)).status,'cancelled')
  assert.equal(f.state().threads.length,7)
})

test('built-in bot draft runs with approval and only returns text',async t=>{
  const f=await fixture(t)
  await f.api.run({key:'draft',kind:'skill',skill:'bot-draft',text:'design an editor'},f.ctx)
  assert.match(f.calls[0].prompt,/design an editor/)
  assert.match(f.calls[0].prompt,/name、role、instructions/)
  assert.ok(f.decisions[0].body.includes(f.calls[0].prompt))
  assert.equal(f.submitted.length,0)
})
