import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'

function load(path) {
  const { outputFiles } = buildSync({entryPoints:[path], bundle:true, platform:'node', format:'cjs', write:false, packages:'external'})
  const mod = { exports:{} }
  Function('require','module','exports',outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports)
  return mod.exports
}
const { reduceProjectChatEvent } = load('src/project-chat-reducer.ts')
const { readChatThreadRollout, serializeChatThreadRollout, normalizeStoredChatState } = load('src/chat-workspace-persistence.ts')
function conversation(normalize = false) {
  let state = {chatState:{model:'test',items:[]},terminalRequestIds:[]}
  let now = 1000
  return {
    send(event,requestId='r') {
      state=reduceProjectChatEvent(state,{requestId,...event},{now:now+=100,assistantMessageId:'assistant-'+requestId,requestStartedAt:1000})
      if (normalize) state.chatState = normalizeStoredChatState(state.chatState)
    },
    get chat(){return state.chatState},
    get items(){return state.chatState.items},
  }
}
const tool = {type:'tool_start',toolUseId:'call',name:'Read',inputPreview:'file'}
const done = {type:'tool_done',toolUseId:'call',status:'done',output:'body'}
const text = (s,blockId)=>({type:'assistant_delta',messageId:'assistant-r',text:s,blockId})
const thought = {type:'thinking_start',thinkingId:'t',title:'Thinking',summary:true}
const child = (agentKey,step,extra={})=>({type:'subagent',agentKey,step:step && {...step,requestId:'r'},...extra})
test('AC-CHAT-001/002 keep commentary in place, retain output and never reopen finished steps',()=>{
  const c=conversation()
  c.send(text('checking','one'))
  c.send(thought)
  c.send({type:'thinking_delta',thinkingId:'t',text:'summary'})
  c.send({type:'thinking_done',thinkingId:'t'})
  c.send({type:'thinking_delta',thinkingId:'t',text:'LATE'})
  c.send(tool)
  c.send(done)
  c.send(tool)
  c.send(text('answer','two'))
  c.send({type:'result',sessionId:'s',result:'answer'})
  assert.deepEqual(c.items.map(x=>x.type),['commentary','thinking','tool','message'])
  assert.equal(c.items[1].content,'summary')
  assert.equal(c.items[1].durationMs,200)
  assert.equal(c.items[2].output,'body')
  assert.equal(c.items[2].status,'done')
  assert.equal(c.items[3].content,'answer')
})
test('AC-CHAT-003/004/005 concurrent subagents, same call id, cancellation, late events and history',()=>{
  const c=conversation()
  c.send(tool)
  for(const key of ['left','right']) {
    c.send(child(key,tool,{title:key,task:'read'}))
    c.send(child(key,text(key,'answer')))
  }
  c.send(child('left',done))
  c.send(child('left',undefined,{status:'done'}))
  c.send(child('right',thought))
  c.send({type:'cancelled'})
  c.send(child('right',done))
  c.send(done,'next')
  const restored=readChatThreadRollout(serializeChatThreadRollout({id:'th',title:'test',createdAt:1,updatedAt:1,chatState:c.chat},{}),c.chat)
  for(const items of [c.items,restored.items]){
    const [main,left,right,final,next]=items
    assert.equal(main.status,'cancelled')
    assert.equal(left.steps[0].output,'body')
    assert.equal(left.steps[1].content,'left')
    assert.equal(left.status,'done')
    assert.equal(right.steps[0].output,undefined)
    assert.equal(right.steps[1].content,'right')
    assert.equal(right.steps[2].status,'cancelled')
    assert.equal(right.status,'cancelled')
    assert.equal(final.content,'')
    assert.equal(next.output,'body')
    assert.notEqual(next.id,main.id)
  }
})

const { preview, Timeline } = load('electron/agent-backends/timeline.ts')
const { CodexTimeline } = load('electron/agent-backends/codex/timeline.ts')
const { DeepSeekTimeline } = load('electron/agent-backends/deepseek-harness/timeline.ts')
const { ClaudeChatEventCoalescer } = load('electron/claude-agent-runner/event-coalescer.ts')
function context(c) {
  return {requestId:'r', assistantMessageId:'assistant-r', emit:event => c.send(event),
    notifyBeforeTool(){}, notifyAfterTool(){}}
}
test('AC-CHAT-002 redact structured, quoted, partial and nested auth material, and mark truncation',()=>{
  for (const data of [
    {apiKey:'dont-show', nested:[{password:'dont-show'}]}, '{"password":"dont-show this", "api_key":"dont-show"}',
    '{"token": "dont-show', "Authorization: Bearer dont-show", {headers:'{"authorization":"Bearer dont-show"}'},
    "export ANTHROPIC_AUTH_TOKEN='dont-show'", "Cookie: key=dont-show; a=dont-show",
  ]) assert.doesNotMatch(preview(data),/dont-show/)
  assert.match(preview('a'.repeat(100),16),/^a{16}\n… \[truncated\]$/)
  assert.match(preview('read parent.txt'),/read parent.txt/)
})
test('AC-CHAT-001/003 Codex reconciles per item, late child output, summary and foreign threads',()=>{
  const c=conversation(), stream=new CodexTimeline(context(c))
  const send=(method,rec,threadId='root')=>stream.handle(method,{threadId,...rec},'root')
  send('item/agentMessage/delta',{itemId:'m1',delta:'checking'})
  send('item/started',{item:{type:'reasoning',id:'r1'}})
  send('item/reasoning/summaryTextDelta',{itemId:'r1',delta:'testing'})
  send('item/completed',{item:{type:'reasoning',id:'r1',summary:['testing files']}})
  send('item/agentMessage/delta',{itemId:'m',delta:'UNRELATED'},'foreign')
  send('thread/started',{thread:{id:'worker',parentThreadId:'root'}})
  send('item/completed',{item:{type:'subAgentActivity',agentThreadId:'worker',kind:'completed'}})
  send('item/agentMessage/delta',{itemId:'m',delta:'answer'},'worker')
  assert.equal(send('turn/completed',{turn:{status:'completed',items:[{type:'agentMessage',id:'m',text:'answer here'}]}},'worker'),false)
  assert.equal(send('turn/completed',{turn:{status:'completed',items:[
    {type:'agentMessage',id:'m1',text:'checking'}, {type:'agentMessage',id:'m2',text:'final answer'},
  ]}}),true)
  assert.equal(stream.result,'final answer')
  assert.deepEqual(c.items.map(x=>x.type),['commentary','thinking','subagent','message'])
  assert.equal(c.items[1].content,'testing files')
  assert.equal(c.items[1].summary,true)
  assert.equal(c.items[2].steps[0].content,'answer here')
  assert.equal(c.items[2].status,'done')
  assert.equal(c.items.at(-1).content,'final answer')
  assert.doesNotMatch(JSON.stringify(c.items),/UNRELATED/)
})
test('AC-CHAT-003 DeepSeek supports a second turn on the same child, without replaying snapshots',()=>{
  const c=conversation(), stream=new DeepSeekTimeline(context(c),'root')
  const route={parentSessionId:'root',childSessionId:'worker'}
  for(const n of [1,2]){
    stream.handle('subagent.started',route)
    const data={message:{content:[{type:'text',text:'reply-'+n}]}}
    for(let dup=0;dup<2;dup++) stream.handle('session.event',{sessionId:'worker',event:{seq:n,type:'assistant/message',data}})
    stream.handle('subagent.finished',{...route,status:'ok',lastAssistantMessage:data.message.content})
  }
  assert.deepEqual(c.items.map(x=>[x.status,x.steps.map(s=>s.content)]),[['done',['reply-1']],['done',['reply-2']]])
  assert.notEqual(c.items[0].id,c.items[1].id)
})
test('DeepSeek child restart cannot reuse previous tool details, and keeps the parent active',()=>{
  const c=conversation(), stream=new DeepSeekTimeline(context(c),'root')
  const route={parentSessionId:'root',childSessionId:'worker'}
  const call=(sessionId,file)=>stream.handle('session.event',{sessionId,event:{
    type:'tool/call',data:{name:'read',callId:'same',arguments:{file}},
  }})
  stream.handle('subagent.started',route)
  call('root','parent.txt')
  call('worker','old.txt')
  const previous=stream.approvalSignal('worker')
  assert.equal(stream.callInput('worker','same').file,'old.txt')
  stream.handle('session.event',{sessionId:'worker',event:{type:'turn/end',data:{reason:{kind:'cancelled'}}}})
  assert.equal(previous.aborted,true)
  stream.handle('subagent.started',route)
  assert.equal(stream.approvalSignal('worker').aborted,false)
  assert.equal(stream.callInput('worker','same'),undefined)
  assert.equal(stream.callInput('root','same').file,'parent.txt')
  call('worker','new.txt')
  assert.equal(stream.callInput('worker','same').file,'new.txt')
})
test('AC-CHAT-004 permission feedback updates its sole tool owner, never manufactures a parent call',()=>{
  const c=conversation()
  c.send(child('one',tool))
  c.send({type:'tool_update',toolUseId:'call',permissionOnly:true,detail:'allowed'})
  c.send(child('one',done))
  assert.equal(c.items.length,1)
  assert.equal(c.items[0].steps[0].detail,undefined)
  c.send(tool)
  c.send(child('two',tool))
  c.send({...done,status:'denied',permissionOnly:true})
  assert.equal(c.items[1].status,'running')
  assert.equal(c.items[2].steps[0].status,'running')
  c.send(done)
  c.send({...done,status:'denied',permissionOnly:true})
  c.send(child('two',done))
  assert.equal(c.items[2].steps[0].status,'denied')
})
test('AC-CHAT-004 coalescing separates parent, sibling and block IDs and flushes before terminal',()=>{
  const events=[]
  const mux=new ClaudeChatEventCoalescer(e=>events.push(e))
  for(const chunk of ['x','y']){
    mux.emit({...text(chunk,'main'),requestId:'r'})
    for(const name of ['one','two']) mux.emit({...child(name,text(name+chunk,'main')),requestId:'r'})
  }
  mux.emit({...child('one',text('next','next')),requestId:'r'})
  mux.emit({type:'cancelled',requestId:'r'})
  mux.flushAll()
  assert.deepEqual(events.map(e=>e.step?.text || e.text || e.type),['xy','onexoney','twoxtwoy','next','cancelled'])
})


import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
const { AgySubagents } = load('electron/agent-backends/antigravity/subagents.ts')
test('AC-CHAT-003/004/005 agy reads only fresh verified children, preserves progress and final reply',async t=>{
  const c=conversation(), root=mkdtempSync(join(tmpdir(),'agentos-agy-test-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const controller=new AbortController(), parent=randomUUID(), task='Check the first file'
  const reader=new AgySubagents(new Timeline(context(c)),parent,controller.signal,root)
  t.after(()=>reader.stop())
  const data=id=>join(root,id,'.system_generated')
  const dir=join(data(parent),'subagents')
  mkdirSync(dir,{recursive:true})
  function fixture({cwd=root,sender=parent,instruction=task}={}) {
    const child=randomUUID()
    mkdirSync(join(data(child),'logs'),{recursive:true})
    writeFileSync(join(dir,child+'.json'),JSON.stringify({conversationId:child,subagentDescriptor:{role:'Reviewer'},
      workspaceUris:[pathToFileURL(cwd).href]}))
    const path=join(data(child),'logs','transcript.jsonl')
    return {path, write(rows){
      const first={type:'SYSTEM_MESSAGE',source:'SYSTEM',step_index:0,
        content:'<SYSTEM_MESSAGE>\n[Message] timestamp=now sender='+sender+' priority=high content='+instruction+'\n</SYSTEM_MESSAGE>'}
      writeFileSync(path,[first,...rows.map((row,i)=>({source:'MODEL',step_index:i+1,status:'DONE',...row}))].map(r=>JSON.stringify(r)).join('\n'))
    }}
  }
  const foreign=[{type:'PLANNER_RESPONSE',content:'UNRELATED'}]
  fixture().write(foreign)
  await reader.prepare(root,true)
  reader.start('call',{Role:'Reviewer',Prompt:task})
  reader.settle('call',false,'Successfully created subagent')
  fixture({sender:randomUUID()}).write(foreign)
  fixture({cwd:dir}).write(foreign)
  fixture({instruction:task+' and something else'}).write(foreign)
  const outside=fixture({sender:randomUUID()})
  outside.write(foreign)
  symlinkSync(outside.path,fixture().path)
  const real=fixture()
  const rows=[
    {type:'PLANNER_RESPONSE',tool_calls:[{name:'send_message',args:{Recipient:parent,Message:'Checking'}}]},
    {type:'GENERIC'},
    {type:'PLANNER_RESPONSE',tool_calls:[{name:'read_file',args:{Path:'a'}}]},
    {type:'GENERIC',status:'RUNNING'},
  ]
  real.write(rows)
  await reader.sync()
  assert.equal(c.items[0].steps.find(x=>x.type==='tool')?.status,'running')
  rows[3]={type:'GENERIC',content:'file body'}
  rows.push({type:'PLANNER_RESPONSE',content:'Actual report'})
  real.write(rows)
  await reader.finish()
  const agent=c.items[0]
  assert.equal(agent.status,'done')
  assert.deepEqual(agent.steps.filter(x=>x.type==='tool').map(x=>[x.status,x.output]),[['done','file body']])
  assert.match(JSON.stringify(agent),/Checking/)
  assert.match(JSON.stringify(agent),/Actual report/)
  assert.doesNotMatch(JSON.stringify(c.items),/UNRELATED|Successfully created subagent/)
  const aborted=new AgySubagents(new Timeline(context(c)),parent,controller.signal,root)
  await aborted.prepare(root,false)
  controller.abort()
  const before=c.items
  aborted.start('another',{Role:'Reviewer',Prompt:task})
  await aborted.finish()
  assert.equal(c.items,before)
})


test('AC-CHAT-001/002 Codex turn-only records include thought, tools and final answer; replay is idempotent',()=>{
  const c=conversation(), stream=new CodexTimeline(context(c))
  const items=[
    {type:'reasoning',id:'a',summary:['first','second']},
    {type:'commandExecution',id:'b',command:'cat parent.txt',aggregatedOutput:'body',status:'completed'},
    {type:'agentMessage',id:'m',text:'done'},
  ]
  stream.handle('item/started',{item:{type:'reasoning',id:'a'}},'main')
  for (const [summaryIndex,delta] of ['first','second'].entries()) {
    stream.handle('item/reasoning/summaryTextDelta',{itemId:'a',summaryIndex,delta},'main')
  }
  stream.handle('turn/completed',{turn:{status:'completed',items}},'main')
  assert.deepEqual(c.items.map(i=>i.type),['thinking','tool','message'])
  assert.equal(c.items[0].content,'first\nsecond')
  assert.equal(c.items[1].output,'body')
  assert.equal(c.items[2].content,'done')
})
test('AC-CHAT-003 late summaries never replace an actual reply; terminal failure stays frozen',()=>{
  const c=conversation()
  c.send(child('one',undefined,{status:'done',result:'report'}))
  c.send(child('one',undefined,{status:'done',result:'short',summaryOnly:true}))
  c.send(child('two',undefined,{status:'error',result:'failed'}))
  c.send(child('two',text('late','last'),{status:'done',result:'late'}))
  assert.equal(c.items[0].result,'report')
  assert.equal(c.items[1].result,'failed')
  assert.equal(c.items[1].steps.length,0)
})
test('AC-CHAT-003 DeepSeek terminal lastAssistantMessage may contain the only complete child reply',()=>{
  const c=conversation(), stream=new DeepSeekTimeline(context(c),'root')
  const route={parentSessionId:'root',childSessionId:'worker'}
  stream.handle('subagent.started',route)
  stream.handle('session.event',{sessionId:'worker',event:{type:'assistant/message',seq:1,
    data:{message:{content:[{type:'text',text:'checking'}]}}}})
  stream.handle('subagent.finished',{...route,status:'ok',lastAssistantMessage:[{type:'text',text:'final'}]})
  assert.equal(c.items[0].steps[0].content,'checking')
  assert.equal(c.items[0].result,'final')
})

test('unlabelled text stays on its own side of tools and child reasoning after reload', () => {
  const c = conversation()
  c.send(text('first'))
  c.send(tool)
  c.send(done)
  c.send(text('sec'))
  c.send(text('ond'))
  for (const step of [text('a'), thought, text('b'), text('c')]) c.send(child('agent', step))
  c.send(text('last'))
  c.send({type:'result',sessionId:'s',result:'last'})
  const saved = serializeChatThreadRollout({id:'t',title:'test',createdAt:1,updatedAt:1,chatState:c.chat},{})
  for (const items of [c.items, readChatThreadRollout(saved,{model:'test',items:[]}).items]) {
    assert.deepEqual(items.map(item=>item.content || item.type), ['first','tool','second','subagent','last'])
    assert.deepEqual(items[3].steps.map(step=>step.content || step.type), ['a','thinking','bc'])
  }
})

for (const split of [false,true]) {
  test('Codex aligns interleaved blocks and the final receipt ' + (split ? 'across flushes' : 'inside a burst'), () => {
    for (const reverse of [false,true]) for (const staged of [false,true]) {
      const c = conversation(staged)
      const mux = new ClaudeChatEventCoalescer(event=>c.send(event))
      const timeline = new CodexTimeline(context({ send:event=>mux.emit(event) }))
      const send = (method, data) => timeline.handle(method,{threadId:'sid',...data},'sid')
      for (const [itemId,delta] of [['a','1'],['b','2'],['a','3']]) {
        send('item/agentMessage/delta',{itemId,delta})
        if (split) mux.flushAll()
      }
      const items = [{type:'agentMessage',id:'a',text:'13'},{type:'agentMessage',id:'b',text:'2'}]
      if (reverse) items.reverse()
      send('turn/completed',{turn:{status:'completed',items}})
      mux.emit({type:'result',requestId:'r',result:timeline.result,finalBlockId:timeline.finalBlockId,sessionId:'sid'})
      assert.equal(timeline.result,items.at(-1).text)
      assert.deepEqual(c.items.map(x=>[x.type,x.content]),[['commentary',items[0].text],['message',items[1].text]])
    }
  })
}

test('Codex keeps one answer when the same block continues across tools and a terminal snapshot', () => {
  for (const staged of [false,true]) {
    const c=conversation(staged)
    const timeline=new CodexTimeline(context(c))
    const send=(method,data)=>timeline.handle(method,{threadId:'sid',...data},'sid')
    const tool={type:'commandExecution',id:'check',command:'echo'}
    send('item/agentMessage/delta',{itemId:'same',delta:'前缀'})
    send('item/started',{item:tool})
    send('item/completed',{item:{...tool,status:'completed'}})
    send('item/agentMessage/delta',{itemId:'same',delta:'后缀'})
    send('turn/completed',{turn:{status:'completed',items:[{type:'agentMessage',id:'same',text:'前缀后缀'}]}})
    c.send({type:'result',requestId:'r',result:timeline.result,finalBlockId:timeline.finalBlockId,sessionId:'sid'})
    assert.deepEqual(c.items.map(i=>i.content || i.type),['tool','前缀后缀'])
  }
})

test('Codex reusing a child for new work cannot let the old turn claim the next question', () => {
  const stream=new CodexTimeline(context(conversation()))
  const child={threadId:'worker'}
  const belongs=(turnId,method)=>stream.belongsToTurn({...child,turnId},'root','root-turn',method)
  stream.handle('thread/started',{thread:{id:'worker',parentThreadId:'root'}},'root')
  assert.equal(belongs('first','turn/started'),true)
  assert.equal(belongs('first'),true)
  for (const [old,fresh] of [['first','second'],['second','third']]) {
    const signal=stream.promptSignal('worker')
    stream.handle('turn/completed',{...child,turn:{id:old,status:'completed'}},'root')
    assert.equal(signal.aborted,true)
    stream.handle('item/started',{threadId:'root',item:{id:'ask-'+fresh,type:'collabAgentToolCall',
      tool:'sendInput',receiverThreadIds:['worker']}},'root')
    assert.equal(belongs(old,'item/agentMessage/delta'),false)
    assert.equal(belongs(old,'turn/started'),false)
    assert.equal(belongs('first','turn/started'),false)
    assert.equal(belongs('unknown','item/agentMessage/delta'),false)
    assert.equal(belongs(old),false)
    assert.equal(belongs(fresh),false)
    assert.equal(belongs(fresh,'turn/started'),true)
    assert.equal(belongs(fresh),true)
    assert.equal(belongs(old),false)
    assert.equal(stream.promptSignal('worker').aborted,false)
  }
})

test('cancelled or failed compaction no longer appears in progress when reopened', () => {
  for (const type of ['cancelled','error']) {
    const c=conversation(true)
    c.send({type:'context_compaction',compactionId:'first',status:'done',summary:'prior'})
    c.send({type:'context_compaction',compactionId:'current',status:'running'})
    c.send({type,code:'cli_error',message:'interrupted'})
    const restored=readChatThreadRollout(serializeChatThreadRollout({id:'th',title:'test',createdAt:1,updatedAt:1,chatState:c.chat},{}),c.chat)
    for (const {items} of [c.chat,restored]) {
      assert.equal(items[0].status,'done')
      assert.equal(items[1].status,'error')
      assert.equal(items[1].durationMs,100)
    }
  }
})

test('DeepSeek keeps all text blocks in a single final assistant message through history restore', () => {
  const c=conversation(true), stream=new DeepSeekTimeline(context(c),'root')
  const send = (type,data) => stream.handle('session.event',{sessionId:'root',event:{type,data}})
  send('assistant/message',{message:{content:[{type:'text',text:'checking'}]}})
  send('assistant/message',{message:{content:[
    {type:'text',text:'first '}, {type:'reasoning',text:'summary'}, {type:'text',text:'second'},
  ]}})
  send('turn/end',{reason:{kind:'completed'}})
  c.send({type:'result',result:stream.result,sessionId:'root',finalBlockId:stream.finalBlockId})
  assert.equal(stream.result, 'first second')
  const restored=readChatThreadRollout(serializeChatThreadRollout({id:'th',title:'test',createdAt:1,updatedAt:1,chatState:c.chat},{}),c.chat)
  for (const {items} of [c.chat,restored]) {
    assert.equal(items.at(-1).content, stream.result)
    assert.deepEqual(items.filter(row=>row.type==='commentary').map(row=>row.content),['checking'])
  }
})
