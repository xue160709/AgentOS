import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import React from 'react'
import Reconciler from 'react-reconciler'
import { ConcurrentRoot, DefaultEventPriority, NoEventPriority } from 'react-reconciler/constants.js'

// Exercise the shipped panel and its hooks using real React in memory. This
// tests application-side behavior, not Electron window positions or live CLI.
const require = createRequire(import.meta.url)
const source = buildSync({
  entryPoints: [fileURLToPath(new URL('../../../src/project-app/ChatPanel.tsx', import.meta.url))],
  bundle: true, platform:'node', format:'cjs', jsx:'automatic', external:['react','react/*'],
  loader:{'.css':'empty'}, write:false,
}).outputFiles[0].text
const mod = { exports:{} }
Function('module','exports','require',source)(mod,mod.exports,require)
const { ChatPanelView } = mod.exports
const noop = () => {}
const no = () => false
const context = {}
const add = (parent, child) => parent.children.push(child)
const remove = (parent, child) => parent.children.splice(parent.children.indexOf(child), 1)
const insert = (parent, child, before) => parent.children.splice(parent.children.indexOf(before), 0, child)
let priority = NoEventPriority
const renderer = Reconciler({
  supportsMutation:true, supportsMicrotasks:true, isPrimaryRenderer:true, scheduleMicrotask:queueMicrotask,
  scheduleTimeout:setTimeout, cancelTimeout:clearTimeout, noTimeout:-1,
  getRootHostContext:()=>context, getChildHostContext:()=>context, getPublicInstance:item=>item,
  getInstanceFromNode:()=>null, shouldSetTextContent:no, prepareForCommit:()=>null, resetAfterCommit:noop,
  createInstance:(type,props)=>({type, props, children:[],focus(){ this.focused=true }}),
  createTextInstance:text=>({text, children:[]}), finalizeInitialChildren:no,
  appendInitialChild:add, appendChild:add, appendChildToContainer:add,
  insertBefore:insert, insertInContainerBefore:insert, removeChild:remove, removeChildFromContainer:remove,
  clearContainer:parent=>{parent.children.length=0}, commitUpdate:(n,_type,_old,props)=>{n.props=props},
  commitTextUpdate:(node,_before,after)=>{node.text=after}, commitMount:noop, detachDeletedInstance:noop,
  resetTextContent:noop, getCurrentUpdatePriority:()=>priority, setCurrentUpdatePriority:p=>{priority=p},
  resolveUpdatePriority:()=>priority || DefaultEventPriority, maySuspendCommit:no, maySuspendCommitOnUpdate:no,
  maySuspendCommitInSyncRender:no, getSuspendedCommitReason:()=>null, trackSchedulerEvent:noop,
  resolveEventType:()=>null, resolveEventTimeStamp:()=>-1, NotPendingTransition:null, HostTransitionContext:React.createContext(null),
})
function flatten(node) { return [node, ...node.children.flatMap(flatten)] }
function content(node) { return node.text ?? node.children.map(content).join('') }
const subject={id:'paper',version:'v1',label:'第 2 段'}
const input={key:'check',kind:'bot',botId:'researcher',text:'核查数字',subject}
const done={id:'one',key:input.key,kind:'bot',subject,status:'completed',createdAt:1,updatedAt:1,sequence:2,text:'32%',threadId:'existing'}
function delayed() {
  let resolve
  const promise=new Promise(r=>{ resolve=r })
  return {resolve,promise}
}
function setup(t, overrides, options={}) {
  const host={children:[]}
  let failure
  const root=renderer.createContainer(host,ConcurrentRoot,null,false,null,'test-',e=>{failure=e},noop,noop,null)
  const agent={list:async()=>[],run:async()=>done,get:async()=>done,...overrides}
  let props={input,agent,mode:'direct',locale:'zh',...options}
  function mount(next={}) {
    props={...props,...next}
    renderer.updateContainerSync(React.createElement(ChatPanelView,props),root,null,null)
    renderer.flushSyncWork()
  }
  function find(kind,name) {
    return flatten(host).find(node=>node.type===kind && (!name || (node.props['aria-label']??content(node))===name))
  }
  async function wait(predicate) {
    const end=Date.now()+2500
    while (Date.now()<end) {
      if (failure) throw failure
      if (predicate()) return
      await new Promise(r=>setTimeout(r,5))
    }
    assert.fail('Panel state not reached: '+String(predicate)+'; rendered '+content(host).slice(0,500))
  }
  mount()
  t.after(()=>{
    renderer.updateContainerSync(null,root,null,null)
    renderer.flushSyncWork()
    if (failure) throw failure
  })
  const button=name=>find('button',name)
  const click=name=>{
    const node=button(name)
    assert.ok(node && !node.props.disabled,'available button: '+name+' in '+content(host))
    return node.props.onClick()
  }
  return {mount,wait,button,click,find,text:()=>content(host)}
}

test('display switches preserve the draft, ignore duplicate submissions and never trigger apply',async t=>{
  let starts=0,opens=0
  const used=[]
  const page=setup(t,{run:async()=>{starts++;return done},open:async id=>{
    opens++;assert.equal(id,'one');return {threadId:'existing'}
  }},{onResult:value=>used.push(value)})
  await page.wait(()=>page.button('开始执行'))
  assert.equal(starts,0)
  const start=page.button('开始执行').props.onClick
  await Promise.all([start(),start()])
  await page.wait(()=>page.find('textarea'))
  assert.equal(starts,1)
  page.find('textarea').props.onChange({currentTarget:{value:'我想补充'}})
  await page.wait(()=>page.find('textarea').props.value==='我想补充')
  for (const mode of ['sidebar','inline','floating','window','direct']) {
    page.mount({mode,width:350,theme:'dark'})
    assert.equal(page.find('aside').props['data-mode'],mode)
    assert.equal(page.find('aside').props['data-appearance'],'dark')
    assert.equal(page.find('textarea').props.value,'我想补充')
  }
  assert.equal(opens,0)
  page.click('收起')
  await page.wait(()=>page.button('展开'))
  page.click('展开')
  await page.wait(()=>page.find('textarea')?.focused)
  assert.equal(page.find('textarea').props.value,'我想补充')
  page.click('打开独立窗口')
  await new Promise(r=>setImmediate(r))
  await page.wait(()=>opens===1 && !page.button('采用结果').props.disabled)
  assert.equal(starts,1)
  assert.deepEqual(used,[])
  const adopt=page.button('采用结果').props.onClick
  await Promise.all([adopt(),adopt()])
  await page.wait(()=>used.length===1)
  assert.deepEqual(used,['32%'])
})

test('reattaching uses full latest reply, hides stale actions, and respects action visibility',async t=>{
  const full={...done,key:'next',rootKey:'check',text:'a'.repeat(650)+'END',createdAt:2}
  let calls=0
  const page=setup(t,{list:async()=>[done,{...full,text:'a'.repeat(512)}],get:async id=>{
    assert.equal(id,'one');calls++;return full
  }},{onResult:()=>assert.fail('stale callback'),actions:['use']})
  await page.wait(()=>page.button('采用结果'))
  assert.match(page.text(),/END/)
  assert.equal(calls,1)
  assert.ok(!page.button('打开独立窗口'))
  page.mount({input:{...input,subject:{...subject,version:'v2'}}})
  assert.ok(page.button('采用结果').props.disabled)
  assert.match(page.text(),/选区或原文已变化/)
  assert.match(page.text(),/END/)
  assert.ok(!page.find('textarea'))
})

test('explicit window launch waits for its real thread and does not fire on render',async t=>{
  const gate=delayed()
  const opened=[]
  const page=setup(t,{
    run:async()=>({...done,status:'queued',threadId:undefined,sequence:1,text:''}),
    get:()=>gate.promise,
    open:async id=>{opened.push(id);return {threadId:'existing'}},
  },{mode:'window'})
  await page.wait(()=>page.button('执行并打开对话'))
  assert.deepEqual(opened,[])
  page.click('执行并打开对话')
  await page.wait(()=>page.button('停止'))
  assert.deepEqual(opened,[])
  gate.resolve(done)
  await page.wait(()=>opened.length===1 && page.button('打开独立窗口'))
  assert.deepEqual(opened,['one'])
})

test('collapsing while a window request is in flight keeps the job without opening later',async t=>{
  const gate=delayed()
  const actions=[]
  const page=setup(t,{
    run:()=>gate.promise, open:async()=>{actions.push('open')}, cancel:async()=>{actions.push('cancel')},
  },{mode:'window'})
  await page.wait(()=>page.button('执行并打开对话'))
  page.click('执行并打开对话')
  page.click('收起')
  await page.wait(()=>page.button('展开'))
  gate.resolve(done)
  await page.wait(()=>page.text().includes('已完成'))
  page.click('展开')
  await page.wait(()=>page.button('打开独立窗口'))
  assert.deepEqual(actions,[])
})

test('a cancelled run ignores an older poll and explicit retry gets a fresh key',async t=>{
  const gate=delayed()
  let requests=0,retries=0
  const page=setup(t,{
    run:async()=>({...done,status:'running',text:'',sequence:1}),
    get:()=>{requests++;return gate.promise},
    cancel:async()=>({...done,status:'cancelled',text:'',sequence:3}),
    retry:async(id,key)=>{assert.notEqual(key,input.key);assert.equal(id,'one');retries++;return {...done,id:'two'}},
  })
  await page.wait(()=>page.button('开始执行'))
  page.click('开始执行')
  await page.wait(()=>requests===1 && page.button('停止'))
  page.click('停止')
  await page.wait(()=>page.button('重试'))
  gate.resolve(done)
  await new Promise(r=>setTimeout(r,20))
  assert.match(page.text(),/已停止/)
  page.click('重试')
  await page.wait(()=>retries===1 && page.text().includes('32%'))
})

test('selection change keeps the old suggestion, and unmounting never cancels work',async t=>{
  const gate=delayed()
  let cancels=0
  const page=setup(t,{run:()=>gate.promise,cancel:()=>{cancels++}},{onResult:()=>assert.fail('must not adopt')})
  await page.wait(()=>page.button('开始执行'))
  page.click('开始执行')
  page.mount({input:{...input,subject:{...subject,id:'other'}}})
  gate.resolve(done)
  await page.wait(()=>page.button('采用结果')?.props.disabled)
  assert.match(page.text(),/32%/)
  page.mount({input:{...input,key:'new-action'}})
  await page.wait(()=>page.button('开始执行'))
  assert.equal(cancels,0)
})

test('approval denial does not start a new conversation; explicit open retry is single flight',async t=>{
  let opens=0
  const once={...done,threadId:undefined,kind:'model'}
  const page=setup(t,{list:async()=>[once],get:async()=>once,open:async()=>{
    if (++opens===1) throw new Error('用户取消')
    return {threadId:'new'}
  }})
  await page.wait(()=>page.button('带入对话'))
  page.click('带入对话')
  await page.wait(()=>page.text().includes('用户取消'))
  assert.ok(!page.find('textarea'))
  const again=page.button('带入对话').props.onClick
  again();again()
  await page.wait(()=>page.button('打开独立窗口'))
  assert.equal(opens,2)
})

test('group follow-up passes only the selected member; IME composition and plain Enter do not submit',async t=>{
  let sent=[]
  const group={...done,kind:'group',result:{members:[{id:'b',name:'方法审稿人'}]},lines:[{speaker:'主持人',text:'已分工'}]}
  const page=setup(t,{list:async()=>[group],get:async()=>group,followup:async(...args)=>{
    sent.push(args);return {...group,id:'next',key:args[2],text:'补充回答'}
  }},{locale:'en',input:{...input,kind:'group'}})
  await page.wait(()=>page.find('select'))
  assert.match(page.text(),/已分工/)
  page.find('select').props.onChange({currentTarget:{value:'b'}})
  page.find('textarea').props.onChange({currentTarget:{value:'What else?'}})
  await page.wait(()=>page.find('textarea').props.value==='What else?')
  const keyDown=page.find('textarea').props.onKeyDown
  keyDown({key:'Enter',ctrlKey:true,nativeEvent:{isComposing:true}})
  keyDown({key:'Enter',nativeEvent:{}})
  assert.equal(sent.length,0)
  page.click('Send')
  await page.wait(()=>sent.length===1 && page.text().includes('补充回答'))
  assert.equal(sent[0][0],'one')
  assert.equal(sent[0][1],'What else?')
  assert.equal(sent[0][3],'b')
  assert.equal(page.find('textarea').props.value,'')
})

test('focus resumes only the latest turn of this task, without replacing a draft or resubmitting', async t=>{
  const view=new EventTarget(), doc=new EventTarget()
  globalThis.window=view
  globalThis.document=doc
  const next={...done,id:'two',rootKey:done.key,key:'external',text:'独立窗口的完整结论',createdAt:2}
  const other={...next,id:'unrelated',rootKey:'another-task',createdAt:3}
  const incoming=delayed(), fetched=[], applied=[]
  let fail=false, lists=0
  const page=setup(t,{
    list:async()=>{
      lists++
      if(fail) throw Error('暂时断开')
      return lists===1 ? [done] : [other,{...next,text:'摘要'},done]
    },
    get:async id=>{
      fetched.push(id)
      if (id===done.id) return done
      if(fetched.length===2) return {...next,status:'running',threadId:undefined,sequence:1,text:'正在核查'}
      return incoming.promise
    },
    run:()=>assert.fail('no submit'),followup:()=>assert.fail('no follow-up'),open:()=>assert.fail('no window'),
  },{onResult:value=>applied.push(value)})
  t.after(()=>{delete globalThis.window; delete globalThis.document})
  await page.wait(()=>page.find('textarea'))
  page.find('textarea').props.onChange({currentTarget:{value:'本地草稿'}})
  await page.wait(()=>page.find('textarea')?.props.value==='本地草稿')
  doc.hidden=true
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.equal(lists,1)
  doc.hidden=false
  fail=true
  view.dispatchEvent(new Event('focus'))
  await page.wait(()=>page.button('重新连接'))
  assert.ok(page.button('采用结果').props.disabled)
  fail=false
  page.click('重新连接')
  await page.wait(()=>page.text().includes('正在核查') && fetched.length===3)
  assert.equal(page.find('textarea').props.value,'本地草稿')
  assert.ok(page.button('发送').props.disabled)
  page.find('textarea').props.onChange({currentTarget:{value:'还没发送'}})
  incoming.resolve(next)
  await page.wait(()=>page.text().includes(next.text))
  assert.equal(page.find('textarea').props.value,'还没发送')
  assert.deepEqual(applied,[])
  assert.deepEqual(fetched,['one','two','two'])
  doc.dispatchEvent(new Event('visibilitychange'))
  view.dispatchEvent(new Event('focus'))
  await page.wait(()=>lists===5 && !page.button('采用结果').props.disabled)
  await page.click('采用结果')
  assert.deepEqual(applied,[next.text])
  assert.deepEqual(fetched,['one','two','two'])
})

test('public steps are sorted and deduplicated, including repeated final progress and older snapshots', async t=>{
  const run={...done,sequence:8,progress:'核对数字',events:[
    {sequence:6,status:'running',progress:'核对数字'},
    {sequence:4,status:'approving'},
    {sequence:5,status:'running',progress:'核对数字'},
    {sequence:5,status:'running',progress:'核对数字'},
    {sequence:1,status:'queued'},
    {sequence:8,status:'completed',progress:'核对数字'},
  ]}
  const page=setup(t,{list:async()=>[run],get:async()=>run})
  await page.wait(()=>page.text().includes(done.text))
  const details=page.find('details')
  assert.ok(details)
  assert.match(content(details),/排队中.*等待授权.*执行中.*核对数字.*已完成/)
  assert.equal(content(details).match(/核对数字/g)?.length,1)
  assert.equal(content(details).match(/执行中/g)?.length,1)
  const old={...done,progress:'旧版记录'}
  const legacy=setup(t,{list:async()=>[old],get:async()=>old})
  await legacy.wait(()=>legacy.find('details'))
  assert.match(content(legacy.find('details')),/旧版记录/)
})

test('unavailable conversions do not expose or trigger a chat window',async t=>{
  for(const kind of ['server','service','model','skill','bot','group','chat']) {
    let openings=0,starts=0
    const run={...done,kind,text:['model','skill'].includes(kind)?'  ':'result',threadId:undefined}
    const page=setup(t,{run:async()=>{starts++;return run},open:async()=>{openings++}},
      {mode:'window',input:{...input,kind}})
    const label=['server','service'].includes(kind)?'开始执行':'执行并打开对话'
    await page.wait(()=>page.button(label))
    page.click(label)
    await page.wait(()=>page.text().includes('已完成') && !page.text().includes('等待对话就绪'))
    assert.ok(!page.button('带入对话'))
    assert.ok(!page.button('打开独立窗口'))
    assert.equal(openings,0)
    assert.equal(starts,1)
  }
})

test('restart retry resubmits the original request once and missing follow-up input requires manual editing',async t=>{
  const failed={...done,rootKey:input.key,key:'retry-1',status:'interrupted',needsInput:true,followup:false}
  const calls=[]
  const page=setup(t,{list:async()=>[failed],get:async()=>failed,retry:async(...args)=>{
    calls.push(args);return {...done,id:'new'}
  }})
  await page.wait(()=>page.button('重试'))
  assert.equal(calls.length,0)
  const retry=page.button('重试').props.onClick
  await Promise.all([retry(),retry()])
  assert.equal(calls.length,1)
  assert.deepEqual(calls[0][2],input)
  const follow={...failed,key:'follow',followup:true}
  const manual=setup(t,{list:async()=>[follow],get:async()=>follow,
    followup:async(...args)=>{calls.push(args);return {...done,id:'next'}}})
  await manual.wait(()=>manual.find('textarea'))
  assert.ok(!manual.button('重试'))
  assert.ok(manual.text().includes('重新输入'))
  assert.ok(!manual.text().includes(input.text))
  manual.find('textarea').props.onChange({currentTarget:{value:'手动追问'}})
  await manual.wait(()=>!manual.button('发送').props.disabled)
  await manual.click('发送')
  assert.equal(calls[1][1],'手动追问')
})

test('lost follow-up acknowledgement reattaches by command key without repeating a sent request',async t=>{
  let current=done,sends=0,fetched=0
  const page=setup(t,{
    list:async()=>[{...current,text:'摘要'}],
    get:async id=>{assert.equal(id,current.id);fetched++;return current},
    followup:async(id,text,key)=>{
      sends++;current={...done,id:'sent',rootKey:done.key,key,createdAt:2,text:'完整的回执'}
      throw Error('应答丢失')
    },
  })
  await page.wait(()=>page.find('textarea'))
  page.find('textarea').props.onChange({currentTarget:{value:'核对一下'}})
  await page.wait(()=>!page.button('发送').props.disabled)
  await page.click('发送')
  await page.wait(()=>page.text().includes('完整的回执'))
  assert.equal(sends,1)
  assert.equal(fetched,2)
  assert.equal(page.find('textarea').props.value,'')
})

test('unknown outcome keeps the retry key and a changed follow-up target gets a different key',async t=>{
  const calls=[]
  const failed={...done,status:'failed'}
  const page=setup(t,{list:async()=>[failed],get:async()=>failed,retry:async(...args)=>{
    calls.push(args)
    if(calls.length===1) throw Error('连接断开')
    return {...done,id:'replacement'}
  }})
  await page.wait(()=>page.button('重试'))
  await page.click('重试')
  await page.wait(()=>page.text().includes('连接断开'))
  await page.click('重试')
  assert.equal(calls[0][1],calls[1][1])
  const group={...done,kind:'group',result:{members:[{id:'a',name:'A'},{id:'b',name:'B'}]}}
  const follow=setup(t,{list:async()=>[group],get:async()=>group,followup:async(...args)=>{
    calls.push(args)
    throw Error('未收到回执')
  }})
  await follow.wait(()=>follow.find('select'))
  follow.find('textarea').props.onChange({currentTarget:{value:'再问一次'}})
  follow.find('select').props.onChange({currentTarget:{value:'a'}})
  await follow.wait(()=>!follow.button('发送').props.disabled)
  await follow.click('发送')
  await follow.wait(()=>follow.text().includes('未收到回执'))
  assert.equal(follow.find('textarea').props.value,'再问一次')
  await follow.click('发送')
  assert.equal(calls[2][2],calls[3][2])
  follow.find('select').props.onChange({currentTarget:{value:'b'}})
  await follow.wait(()=>follow.find('select').props.value==='b')
  await follow.click('发送')
  assert.notEqual(calls[3][2],calls[4][2])
})

test('the draft survives over-limit, refused and failed follow-ups, and only regular chats expose attachments',async t=>{
  for(const kind of ['group','bot','chat','model','skill']){
    const limit=kind==='group'?6000:8000
    const full='核'.repeat(limit)
    let requests=0
    const run={...done,kind}
    const page=setup(t,{list:async()=>[run],get:async()=>run,followup:async(_id,_text,key)=>{
      requests++
      return {...run,key,rootKey:run.key,id:'failure',status:'failed',error:'申请被拒',text:''}
    }},{input:{...input,kind}})
    await page.wait(()=>page.find('textarea'))
    assert.equal(!!page.button('在独立窗口中添加附件'),!['bot','group'].includes(kind))
    page.find('textarea').props.onChange({currentTarget:{value:full+'多'}})
    await page.wait(()=>page.find('textarea').props.value.length===limit+1)
    assert.ok(page.button('发送').props.disabled)
    assert.match(page.text(),new RegExp(String(limit)))
    assert.equal(requests,0)
    page.find('textarea').props.onChange({currentTarget:{value:full}})
    await page.wait(()=>!page.button('发送').props.disabled)
    await page.click('发送')
    await page.wait(()=>page.text().includes('申请被拒'))
    assert.equal(page.find('textarea').props.value,full)
    assert.equal(requests,1)
  }
})

test('focus during a running turn advances to its completed successor even if the old poll resolves last', async t=>{
  const view=new EventTarget(), doc=new EventTarget()
  globalThis.window=view
  globalThis.document=doc
  const original={...done,rootKey:done.key,sequence:1,status:'running',text:''}
  const next={...done,id:'two',key:'new-turn',rootKey:done.key,createdAt:2,text:'窗口追问的结果'}
  const pending=delayed(), used=[]
  let reads=0,focus=false
  const page=setup(t,{
    list:async()=>focus?[next,original]:[original],
    get:async id=>id==='two'?next:++reads===1?original:pending.promise,
  },{onResult:text=>used.push(text)})
  t.after(()=>{delete globalThis.window; delete globalThis.document})
  await page.wait(()=>page.button('停止') && reads===2)
  focus=true
  view.dispatchEvent(new Event('focus'))
  await page.wait(()=>page.text().includes(next.text))
  pending.resolve(done)
  await new Promise(r=>setTimeout(r,20))
  await page.click('采用结果')
  assert.deepEqual(used,[next.text])
})

test('a late terminal poll cannot enable the old answer before the newest public turn is checked', async t=>{
  const pending=delayed(), seen=[]
  const initial={...done,rootKey:done.key,sequence:1,status:'running',text:''}
  const next={...done,id:'two',key:'new-turn',rootKey:done.key,createdAt:2,text:'补充结论'}
  let lists=0
  const page=setup(t,{
    list:async()=>++lists===1?[]:pending.promise, run:async()=>initial,
    get:async id=>{seen.push(id); return id==='one'?done:next},
  },{onResult:()=>assert.fail('no implicit adoption')})
  await page.wait(()=>page.button('开始执行'))
  page.click('开始执行')
  await page.wait(()=>seen.length===1)
  assert.ok(!page.button('采用结果'))
  pending.resolve([next,done])
  await page.wait(()=>page.text().includes('补充结论') && page.button('采用结果'))
  assert.deepEqual(seen,['one','two'])
})

test('service lines and JSON data coexist and switching a pending request cannot launch a stale window', async t=>{
  const result={...done,kind:'server',text:'',result:{amount:42},lines:[{speaker:'服务',text:'返回 1 条记录'}]}
  const server=setup(t,{list:async()=>[result],get:async()=>result})
  await server.wait(()=>server.text().includes('返回 1 条记录'))
  assert.match(server.text(),/"amount": 42/)
  assert.ok(!server.button('带入对话'))
  assert.ok(!server.button('打开独立窗口'))
  assert.ok(!server.find('textarea'))
  const pending=delayed(), commands=[]
  const page=setup(t,{
    run:async req=>{commands.push(req.key);return pending.promise},
    open:async()=>commands.push('open'),
  },{mode:'window'})
  await page.wait(()=>page.button('执行并打开对话'))
  page.click('执行并打开对话')
  page.mount({input:{...input,key:'new'}})
  await page.wait(()=>page.button('执行并打开对话'))
  pending.resolve(done)
  await new Promise(r=>setTimeout(r,20))
  assert.deepEqual(commands,[input.key])
  assert.ok(!page.text().includes(done.text))
})

test('a running list item completed during reattachment is rechecked before its answer can be adopted', async t=>{
  const first={...done,status:'running',sequence:1,text:''}
  const latest={...done,id:'new',rootKey:input.key,key:'later',text:'最新一轮',createdAt:2}
  let lists=0
  const page=setup(t,{
    list:async()=>++lists===1?[first]:[latest,done],
    get:async id=>id===first.id?done:latest,
  },{onResult:()=>assert.fail('must not adopt automatically')})
  await page.wait(()=>page.button('采用结果'))
  assert.ok(page.text().includes(latest.text))
  assert.ok(!page.text().includes(done.text))
})

test('initial over-limit message must be edited before launch; a missing participant is never sent blindly', async t=>{
  let requests=0
  const group={...input,kind:'group',text:'核'.repeat(6001)}
  const initial=setup(t,{run:async()=>{requests++;return done}},{input:group})
  await initial.wait(()=>initial.button('开始执行'))
  assert.ok(initial.button('开始执行').props.disabled)
  assert.ok(initial.text().includes('最多 6000 字'))
  initial.mount({input:{...group,text:'核'.repeat(6000)}})
  assert.ok(!initial.button('开始执行').props.disabled)
  assert.equal(requests,0)
  const first={...done,kind:'group',result:{members:[{id:'a',name:'数据研究员'}]}}
  const page=setup(t,{
    list:async()=>[first],get:async()=>first,
    followup:async()=>({...first,id:'next',key:'next',followup:true,status:'failed',text:'',result:undefined}),
  })
  await page.wait(()=>page.find('select'))
  page.find('select').props.onChange({currentTarget:{value:'a'}})
  page.find('textarea').props.onChange({currentTarget:{value:'核对样本是否一致'}})
  await page.wait(()=>!page.button('发送').props.disabled)
  await page.click('发送')
  await page.wait(()=>page.text().includes('请重新选择追问对象'))
  assert.ok(page.button('发送').props.disabled)
  assert.equal(page.find('textarea').props.value,'核对样本是否一致')
  page.find('select').props.onChange({currentTarget:{value:''}})
  await page.wait(()=>!page.button('发送').props.disabled)
})
