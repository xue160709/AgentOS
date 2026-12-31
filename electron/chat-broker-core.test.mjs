import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'

const { outputFiles } = buildSync({entryPoints:['electron/chat-broker-core.ts'], bundle:true, platform:'node', format:'cjs', write:false, packages:'external'})
const mod = { exports:{} }
Function('require','module','exports',outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports)
const { ChatBrokerCore } = mod.exports
const route = {scopeKind:'project',scopeId:'p',threadId:'t',routeGeneration:1,developmentGeneration:0,startedAt:1}
const question = {type:'permission_request',permissionRequestId:'prompt',toolUseId:'read',toolName:'Read',title:'Read',description:'',displayName:'Read',inputPreview:''}

function fixture(overrides = {}, kind = 'project') {
  const cancelled = [], resolved = [], ended = [], saves = []
  let count = 0
  const runner = {submit:async()=>({requestId:'r'+(++count)}),cancel:async id=>{cancelled.push(id)}}
  const core = new ChatBrokerCore({runner})
  const dispose = core.registerFacade(kind,{
    readThread:()=>({chatState:{items:[]}}),saveThreadChatState:async (p,t,state)=>{saves.push(state);return true},
    isRouteCurrent:()=>true,broadcast(){},onPromptResolved:(_,id,prompt)=>resolved.push([id,prompt]),
    onTerminal:(_,id,phase)=>ended.push([id,phase]),promptOwnerCandidates:()=>[1],...overrides,
  })
  return {core,runner,cancelled,resolved,ended,dispose,saves}
}

test('invalidating a route cancels its run once, releases prompt ids and never closes a replacement', async()=>{
  const h = fixture()
  const {core} = h
  await core.submit(route,{},'pending1')
  core.publish({...question,requestId:'r1'})
  await core.idle()
  assert.equal(core.promptSnapshots('project','p').length,1)
  core.adoptRouteGeneration('project','other',2)
  assert.deepEqual(h.cancelled,[])
  core.advanceRouteGeneration('project','p')
  core.adoptRouteGeneration('project','p',2)
  assert.equal(core.setPromptOwnerCandidates('prompt',[2]),null)
  await core.submit({...route,routeGeneration:2},{},'pending2')
  core.publish({...question,requestId:'r2'})
  core.publish({type:'result',requestId:'r1',result:'old',sessionId:'s'})
  await core.idle()
  assert.deepEqual(h.cancelled,['r1'])
  assert.deepEqual(h.resolved,[['r1','prompt']])
  assert.deepEqual(h.ended,[['r1','cancelled']])
  assert.deepEqual(core.promptSnapshots('project','p').map(p=>p.requestId),['r2'])
  assert.equal(core.hasActiveRun('project','p','t'),true)
  assert.equal(h.saves.length,0)
})

test('route changes during submit retire the late receipt before registration', async()=>{
  const h = fixture()
  h.runner.submit=async()=>{h.core.advanceRouteGeneration('project','p');return {requestId:'r1'}}
  await assert.rejects(h.core.submit(route,{},'pending'))
  assert.deepEqual(h.cancelled,['r1'])
  assert.equal(h.core.hasActiveRun('project','p','t'),false)
})

for (const fault of ['isRouteCurrent','filterEvent']) {
  test('a terminal '+fault+' exception cannot leave a prompt or a busy run behind', async()=>{
    let fail = false
    const h = fixture({[fault]:(route,event)=>{if (fail) throw Error('unavailable');return event ?? true}})
    await h.core.submit(route,{},'pending')
    h.core.publish({...question,requestId:'r1'})
    await h.core.idle()
    fail = true
    h.core.publish({type:'result',requestId:'r1',result:'text',sessionId:'s'})
    await h.core.idle()
    assert.equal(h.core.hasActiveRun('project','p','t'),false)
    assert.deepEqual(h.resolved,[['r1','prompt']])
    assert.deepEqual(h.ended,[['r1','failed']])
    assert.equal(h.saves.length,0)
  })
}

for (const rejected of [false,true]) test('reopen while terminal save '+(rejected?'fails':'finishes')+' transfers the active runtime and settles once', async()=>{
  let started, resume
  const saving = new Promise(resolve=>{started=resolve})
  const released = new Promise(resolve=>{resume=resolve})
  const terminal=[], resolved=[]
  const { core } = fixture({
    async saveThreadChatState(p,t,state,time,options){
      if (options.durable) {
        started()
        await released
        if (rejected) throw Error('disk full')
      }
      return true
    },
    onTerminal:(at,id,phase)=>terminal.push([at.developmentGeneration,id,phase]),
    onPromptResolved:(at,id)=>resolved.push([at.developmentGeneration,id]),
  }, 'runtime')
  await core.submit({...route,scopeKind:'runtime',developmentGeneration:1},{},'pending')
  core.publish({...question,requestId:'r1'})
  core.publish({type:'result',requestId:'r1',result:'done',sessionId:'s'})
  await saving
  core.rebaseDevelopmentGeneration('runtime','p',1,1,2)
  resume()
  await core.idle()
  assert.equal(core.hasActiveRun('runtime','p','t'),false)
  assert.equal(core.hasCurrentPrompt('runtime','p','t'),false)
  assert.deepEqual(terminal,[[2,'r1',rejected?'failed':'succeeded']])
  assert.deepEqual(resolved,[[2,'r1']])
  assert.equal(core.runSnapshots('runtime','p')[0].developmentGeneration,2)
})

test('route replacement while staging a failed save does not retire a request twice', async () => {
  let staged, release
  const waiting = new Promise(resolve => { staged = resolve })
  const resume = new Promise(resolve => { release = resolve })
  const h = fixture({
    async saveThreadChatState(_p,_t,_state,_now,{ durable }) {
      if (durable) throw new Error('disk full')
      staged()
      await resume
      return true
    },
  })
  await h.core.submit(route,{},'pending')
  h.core.publish({type:'result',requestId:'r1',result:'done',sessionId:'s'})
  await waiting
  h.core.advanceRouteGeneration('project','p')
  release()
  await h.core.idle()
  assert.deepEqual(h.ended,[['r1','cancelled']])
  assert.equal(h.core.hasActiveRun('project','p','t'),false)
})

test('a transient read error does not drop the first delta or the real assistant id', async () => {
  let state={items:[]}, attempts=0
  const h=fixture({
    readThread(){
      if (++attempts===1) throw Error('temporary read failure')
      return {chatState:state}
    },
    async saveThreadChatState(_p,_t,next){ state=next;return true },
  })
  await h.core.submit(route,{},'pending')
  h.core.publish({type:'assistant_delta',requestId:'r1',messageId:'actual',text:'first '})
  h.core.publish({type:'assistant_delta',requestId:'r1',messageId:'actual',text:'second'})
  h.core.publish({type:'result',requestId:'r1',result:'first second',sessionId:'s'})
  await h.core.idle()
  assert.deepEqual(state.items.map(x=>[x.id,x.content]),[['actual','first second']])
  assert.equal(h.core.projectRun('p','t','r1').messageId,'actual')
  assert.deepEqual(h.ended,[['r1','succeeded']])
})

test('a failed streaming write is folded into the terminal save without another failing read', async () => {
  let reads=0, saved
  const h=fixture({
    readThread(){
      if (++reads>1) throw Error('projection unavailable')
      return {chatState:{items:[]}}
    },
    async saveThreadChatState(_p,_t,state,_time,{durable}){
      if (!durable) throw Error('stage failed')
      saved=state
      return true
    },
  })
  await h.core.submit(route,{},'pending')
  h.core.publish({type:'assistant_delta',requestId:'r1',messageId:'actual',text:'kept'})
  h.core.publish({type:'result',requestId:'r1',result:'kept',sessionId:'s'})
  await h.core.idle()
  assert.deepEqual(h.ended,[['r1','succeeded']])
  assert.equal(saved.items[0].content,'kept')
  assert.equal(saved.items[0].id,'actual')
  assert.equal(reads,1)
})

test('a persistently unreadable thread stops the run, releases its prompt and cannot claim success', async () => {
  let blocked=true
  const h=fixture({readThread(){if (blocked) throw Error('unavailable');return {chatState:{items:[]}}}})
  await h.core.submit(route,{},'pending')
  h.core.publish({...question,requestId:'r1'})
  h.core.publish({type:'assistant_delta',requestId:'r1',messageId:'actual',text:'part'})
  await h.core.idle()
  blocked=false
  h.core.publish({type:'result',requestId:'r1',result:'part',sessionId:'s'})
  await h.core.idle()
  assert.deepEqual(h.ended,[['r1','failed']])
  assert.deepEqual(h.cancelled,['r1'])
  assert.deepEqual(h.resolved,[['r1','prompt']])
  assert.equal(h.core.projectRun('p','t','r1').error.code,'chat-save-failed')
})
