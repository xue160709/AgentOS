import '../src/style.css'
import { foldChatRunEvent } from '../src/project-chat-reducer'
import { serializeChatThreadRollout, readChatThreadRollout } from '../src/chat-workspace-persistence'
import { createRoot } from 'react-dom/client'
import { I18nProvider, LOCALE_STORAGE_KEY } from '../src/i18n/i18n'
import { ChatThreadView } from '../src/components/chat/ChatThreadView'
import { threadChatStore } from '../src/components/chat/thread-chat-state-store'

const root=createRoot(document.querySelector('#app'))
const wait=()=>new Promise(resolve=>setTimeout(resolve,80))
const one=selector=>document.querySelector(selector)
const all=selector=>Array.from(document.querySelectorAll(selector))
const check=(ok,message)=>{if(!ok) throw new Error(message)}
const click=async el=>{check(el,'control missing');el.click();await wait()}
const noop=()=>{}
async function render(id,items,running=false,requestId=items.find(x=>x.type==='subagent')?.requestId) {
  threadChatStore.set(id,{model:id,items})
  root.render(<I18nProvider><div className="chat-page has-messages">
    <ChatThreadView threadId={id} isRunning={running} activeRunState={running?{requestId,startedAt:Date.now(),status:'running'}:undefined}
      onScrollToBottom={noop} onCopyMessage={noop} onForkMessage={noop} onEditUserMessage={noop}
      scrollRegionRef={null} showScrollButton={false} composer={<div className="chat-composer-wrap"/>}/>
  </div></I18nProvider>)
  await wait()
}
const pane='.agent-pane'
const row='[data-testid="transcript-agent"]'
const more='.chat-process-group__summary'
function assertPreviewLayout() {
  for(const preview of all('.agent-group__preview')){
    const box=preview.getBoundingClientRect()
    const owner=preview.closest('button').getBoundingClientRect()
    check(getComputedStyle(preview).transform==='none','rotated child preview')
    check(box.width>0 && box.height>0 && box.top>=owner.top-1 && box.bottom<=owner.bottom+1 &&
      box.left>=owner.left-1 && box.right<=owner.right+1,'child preview escaped its row')
  }
}
function fit(selector) {
  for (const el of all(selector)) {
    const rect=el.getBoundingClientRect()
    check(rect.left>=-1 && rect.right<=window.innerWidth+1,'overflow: '+el.className+' '+rect.right)
    check(el.scrollWidth<=el.clientWidth+2,'layout: '+el.className+' '+el.scrollWidth+' > '+el.clientWidth)
  }
}
window.verify=async function(record,view,locale) {
  localStorage.setItem(LOCALE_STORAGE_KEY,locale)
  const {report}=record
  const id=report.id+'-'+view
  const items=record[view]
  if(record.live && view==='items') {
    await render(id,record.live,true)
    await click(one(row))
    check(one(pane+'[data-status=running]'),'missing running panel')
  }
  await render(id,items)
  const msg=one('article.chat-message--assistant')
  check(msg?.innerText.includes('AQUA-47')&&!msg.innerText.includes('MINT-83'),'mixed parent')
  if(one(pane)) {
    check(one(pane).innerText.includes('MINT-83'),'lost live reply')
    await click(one('.agent-pane__close'))
  }
  check(all(row).length===1, 'duplicate or missing agent')
  assertPreviewLayout()
  check(one('.agent-group__preview')?.innerText.includes('MINT-83'),'missing inline child reply')
  if(one(more)) await click(one(more))
  check(all('.chat-transcript .thinking-row').length===report.thoughts,'thinking count')
  for(const thought of all('details.thinking-row')){
    await click(thought.querySelector('summary'))
    const source=items.find(x=>x.id===thought.dataset.transcriptItemId)
    check(thought.open,'thinking did not expand')
    if(source.content.trim()) check(thought.querySelector('pre')?.textContent===source.content,'missing reasoning text')
    else check(!thought.querySelector('pre') && thought.querySelector('.thinking-row__note')?.innerText,'missing status')
    await click(thought.querySelector('summary'))
  }
  if(!report.visible) check(one('.thinking-row__status')?.innerText,'missing empty-state label')
  const parent=items.find(x=>x.type==='tool'&&x.output?.includes('AQUA-47'))
  const tool=all('.chat-transcript .tool-row').find(el=>el.dataset.transcriptItemId===parent?.id)
  await click(tool?.querySelector('summary'))
  check(tool.querySelector('[data-testid=tool-output]')?.innerText.includes('AQUA-47'),'no tool result')
  check(tool.querySelector('code')?.innerText.includes('parent.txt'),'no input')
  await click(tool.querySelector('summary'))
  if(one(more)) await click(one(more))
  await click(one(row))
  check(one(pane)?.innerText.includes('MINT-83'),'missing child text')
  const childTool=one(pane+' .tool-row')
  await click(childTool?.querySelector('summary'))
  check(childTool.querySelector('[data-testid=tool-output]')?.innerText.includes('MINT-83'),'child tool not rendered')
  assertPreviewLayout()
  fit('.chat-page,.chat-transcript,.agent-group__item,.agent-pane,.agent-pane__body,.status-row__summary')
  check(one(pane).hasAttribute('data-docked')===(window.innerWidth>=880),'wrong docking')
  return {id,view,width:window.innerWidth,thoughts:report.thoughts,visible:report.visible}
}
window.verifyEdges=async function() {
  const tool=(id,status)=>({id,type:'tool',toolUseId:id,name:'Read',status,inputPreview:'file.txt',output:status==='error'?'Cannot read file':'OK'})
  const agent=n=>({id:'agent:a:'+n,agentKey:String(n),type:'subagent',title:'Agent '+n,steps:[],summaryOnly:true,result:'reply '+n,status:'done'})
  const items=[tool('a','done'),tool('b','done'),tool('f','error'),agent(1),agent(2),
    {id:'assistant-a',type:'message',content:'Test',role:'assistant',status:'done',durationMs:20}]
  await render('edge',items)
  assertPreviewLayout()
  check(all('.tool-batch').length===1&&document.body.innerText.includes('Cannot read file'),'group or failure')
  await click(one('.tool-batch summary'))
  check(all('.tool-batch .tool-row').length===2,'lost grouped rows')
  await click(one(row))
  const sel=one('.agent-pane select')
  sel.value='agent:a:2';sel.dispatchEvent(new Event('change',{bubbles:true}));await wait()
  check(one(pane).innerText.includes('reply 2')&&!one(pane).innerText.includes('reply 1'),'wrong agent')
  sel.focus()
  sel.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
  await wait()
  check(!one(pane)&&document.activeElement===one(row),'focus restoration')
  await click(one(row))
  await click(one('.agent-group__toggle'))
  await render('edge',items.map(x=>x.id==='agent:a:1'?{...x,result:'new reply'}:x))
  check(one('.chat-page > .agent-pane')?.innerText.includes('new reply'),'detached panel')
  await click(one('.agent-pane__close'))
  check(document.activeElement===one('.agent-group__toggle'),'focus on collapsed group')
  await click(one('.agent-group__toggle'))
  await click(one(row))
  await render('other',[])
  check(!one(pane),'leaked panel')
  const thinking=requestId=>({type:'thinking',requestId,id:'thinking:'+requestId+':t',thinkingId:'t',
    title:'Think',content:'thought '+requestId,status:requestId==='a'?'done':'running'})
  const message=(role,id)=>({type:'message',role,id:role+'-'+id,content:role+' '+id,status:'done'})
  const turns=[message('user','a'),thinking('a'),message('assistant','a'),message('user','b'),thinking('b')]
  await render('turns',turns,true,'b')
  const order=all('article.chat-message, .thinking-row')
  check(order.length===5 && order[1].dataset.transcriptItemId==='thinking:a:t' &&
    order[4].dataset.transcriptItemId==='thinking:b:t','duplicate block id crossed turns')
  await render('stream',[{...thinking('b'),content:'  '}],true,'b')
  await click(one('.thinking-row summary'))
  check(one('.thinking-row[open] .thinking-row__note'),'no waiting state')
  await render('stream',[thinking('b')],true,'b')
  check(one('.thinking-row[open] pre')?.textContent==='thought b','stream closed or missing')
  await render('stream',[{...thinking('b'),status:'done'}, {...tool('one','done'),requestId:'b',name:'SampleTool'},message('assistant','b')])
  check(one('.thinking-row[open] .thinking-row__note')?.innerText.includes('SampleTool'),'missing subsequent call')
  let chat={model:'test',items:[]}
  const send=event=>{chat=foldChatRunEvent(chat,{requestId:'mix',...event})}
  const say=text=>send({type:'assistant_delta',messageId:'assistant-mix',blockId:'same',text})
  const think=thinkingId=>{
    send({type:'thinking_start',thinkingId,title:'Think'})
    send({type:'thinking_delta',thinkingId,text:'summary '+thinkingId})
    send({type:'thinking_done',thinkingId})
  }
  const sequence=()=>all('.chat-transcript .thinking-row,.chat-transcript .timeline-note,.chat-transcript article.chat-message,.chat-transcript .tool-row')
    .map(el=>el.matches('.thinking-row')?'T':el.matches('.tool-row')?'call':el.querySelector('p')?.textContent).join('|')
  think('1');say('fi');say('rst');think('2')
  await render('mix',chat.items,true,'mix')
  check(sequence()==='T|first|T','stream reordered '+sequence())
  await click(one('.thinking-row summary'))
  say('second')
  send({type:'tool_start',toolUseId:'read',name:'Read',inputPreview:'sample.txt'})
  send({type:'tool_done',toolUseId:'read',status:'done',output:'ok'})
  think('3');say('third');think('4');say('last')
  const expected='T|first|T|second|call|T|third|T|last'
  await render('mix',chat.items,true,'mix')
  check(sequence()===expected && one('.thinking-row[open] pre')?.textContent==='summary 1','long stream '+sequence())
  send({type:'result',sessionId:'sample',result:'last'})
  await render('mix',chat.items)
  check(sequence()===expected,'completed '+sequence())
  const saved=serializeChatThreadRollout({id:'mix',title:'test',createdAt:1,updatedAt:1,chatState:chat},{})
  const restored=readChatThreadRollout(saved,{model:'test',items:[]})
  await render('restored-mix',restored.items)
  check(sequence()===expected,'restored '+sequence())
  await render('project-mix',restored.items.map(({requestId,...item})=>item))
  check(sequence()===expected,'project '+sequence())
  const blank=['x','y'].map(n=>({...thinking('a'),id:'thinking:a:'+n,thinkingId:n,content:'',durationMs:500}))
  await render('single',[blank[0],message('assistant','a')])
  check(one('.trace-count')?.innerText===(localStorage.getItem(LOCALE_STORAGE_KEY)==='en'?'1 step':'1 步'),'singular step label')
  await render('blank',[...blank,message('assistant','a')])
  check(one('.thinking-row')?.dataset.count==='2' && all('.thinking-row').length===1,'empty reasoning not summarized')
  await click(one(more))
  check(all('.thinking-row').length===2,'lost individual thinking events')
  const running=[{...tool('one','done'),requestId:'b'},{...tool('two','running'),requestId:'b'}]
  await render('pin',running,true,'b')
  const trigger=all('.tool-row summary')[1]
  await click(trigger)
  trigger.focus()
  const settled=[running[0],{...running[1],status:'done',output:'updated'}]
  await render('pin',settled.concat(message('assistant','b')))
  check(trigger.isConnected && document.activeElement===trigger && trigger.closest('details').open &&
    trigger.closest('details').innerText.includes('updated'),'expanded tool vanished after grouping')
  const working={...agent(3),requestId:'a',status:'running',result:undefined}
  await render('follow',[working],true)
  await click(one(row))
  await render('follow',[{...working,status:'done',result:'final line\n\n'.repeat(110)},message('assistant','a')])
  const body=one('.agent-pane__body')
  check(body.scrollHeight>body.clientHeight && body.scrollHeight-body.clientHeight-body.scrollTop<4,'missed last response')
  await render('rest',[])
  return true
}

// One hidden BrowserWindow per real backend. Open the subagent while still running and leave it open.
let sample={frames:0,open:false,thinking:false,tool:false,childTool:false}
window.observeStream=async function({id,items,requestId,terminal}){
  localStorage.setItem(LOCALE_STORAGE_KEY,'zh')
  await render(id,items,!terminal,requestId)
  sample.frames++
  sample.id=id
  sample.terminal=terminal
  if(one(row) && !one(pane) && !terminal) {
    await click(one(row))
    sample.open=!!one(pane+'[data-status=running]')
  }
  sample.thinking ||= !!one('.chat-transcript .thinking-row')
  sample.tool ||= !!one('.chat-transcript .tool-row')
  sample.childTool ||= !!one(pane+' .tool-row')
  if(terminal){
    const msg=one('article.chat-message--assistant')?.innerText || ''
    sample.parent=msg.includes('AQUA-47') && !msg.includes('MINT-83')
    sample.child=!!one(pane+'[data-status=done]')?.innerText.includes('MINT-83')
    const tool=one(pane+' .tool-row summary')
    if(tool){
      await click(tool)
      sample.childTool=!!one(pane+' [data-testid=tool-output]')?.innerText.includes('MINT-83')
    }
  }
  return sample
}
