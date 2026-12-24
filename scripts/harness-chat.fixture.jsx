import '@xue160709/omni-ui-react/styles.css'
import '../src/style.css'
import { MultimodalProvider } from '@xue160709/omni-ui-react'
import { agentOsMultimodalConfig } from '../src/multimodal/config'
import { createRoot } from 'react-dom/client'
import { I18nProvider, LOCALE_STORAGE_KEY } from '../src/i18n/i18n'
import { Transcript } from '../src/components/chat/Transcript'
import { foldChatRunEvent } from '../src/project-chat-reducer'
import { ChatPage } from '../src/components/chat/ChatPage'
import { threadChatStore } from '../src/components/chat/thread-chat-state-store'
import { BrokerSnapshotStore } from '../src/components/chat/broker-snapshot-source'
import { CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT } from '../src/app-events'
import { CliBackendSettingsPanel } from '../src/components/setting/CliBackendSettingsPanel'

localStorage.setItem(LOCALE_STORAGE_KEY,'zh')
const root = createRoot(document.querySelector('#app'))
const wait = () => new Promise(resolve => setTimeout(resolve,60))
const find = selector => document.querySelector(selector)
const all = selector => [...document.querySelectorAll(selector)]
const check = (ok, message) => { if (!ok) throw Error(message + ' · ' + document.body.innerText.slice(-240)) }
const click = async el => { check(el && !el.disabled, 'unavailable control'); el.click(); await wait() }
const change = async (el, value) => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,value)
  el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}))
  await wait()
}
const ok = value => ({ok:true,value})
const noop = () => {}
const project={id:'p',name:'Workspace',path:'/tmp'}
const activeThread={id:'t',title:'Existing',projectId:'p'}
const modelPick = {backendId:'codex',providerId:'codex',anthropicModel:'same'}
const passed=[]
async function chat(kind) {
  const store=new BrokerSnapshotStore()
  const initial={routeGeneration:1,runs:[],pendingPrompts:[],permissionMode:'default'}
  store.set('p',initial)
  const submitted=[], picks=[], cancelled=[], permissions=[]
  const responses=[]
  let enabled = true, dshEnabled = false, handshakeOk = false, includeImage = false, failPick = false
  const cli = (enabled,models)=>({enabled,models,defaultModel:models[0],executablePath:''})
  const bridge = {
    getModelCatalog:async()=>ok({providers:[],activeProviderId:'',activeAnthropicModel:'',cliBackends:{backends:{
      codex:cli(enabled,['same','only-codex']),antigravity:cli(true,['same','only-agy']),
      'deepseek-harness':cli(dshEnabled,['flash']),
    }}}),
    getAgentContext:async()=>ok({skills:[],agents:[]}),
    setThreadModel:async({modelPick})=>{
      if(failPick) return {ok:false,error:{code:'invalid-argument',message:'selection rejected'}}
      picks.push(modelPick)
      threadChatStore.set('t',prev=>({...prev,modelPick}))
      return ok()
    },
    answerPrompt:async input=>{responses.push(input);store.set('p',initial);return ok()},
    submitRun:async input=>{
      if (input.modelPick.backendId==='deepseek-harness' && !handshakeOk) {
        return {ok:false,error:{code:'invalid-argument',message:'invalid SDK profile'}}
      }
      submitted.push(input)
      return ok({requestId:'r'})
    },
    cancelRun:async input=>{cancelled.push(input);store.set('p',initial);return ok()},
    pickAttachments:async()=>ok({attachments:[
      ...['a','b'].map(id=>({id,name:id+'.txt',mimeType:'text/plain',size:4,text:'xyz'+id,kind:'text'})),
      ...(includeImage?[{id:'image',name:'check.png',kind:'image',mimeType:'image/png',size:3,base64:'AAAA'}]:[]),
    ],skipped:[]}),
    ...kind==='runtime'?{}:{setPermissionMode:async mode=>{permissions.push(mode);return ok(mode)}},
  }
  const props={activeProject:project,activeThread,threads:[activeThread],projects:[project],projectOrderIds:['p'],
    threadRunStates:{},chatBridge:bridge,projectChatSnapshots:store,projectChatEnabled:true,agentMode:{enabled:false},
    onStatusChange:noop,onRefreshAgentStatus:noop,hiddenSkillPaths:[],onThreadChatStateChange:noop,
    projectWindow:kind==='main'?undefined:{draft:'',onDraftChange:noop}}
  threadChatStore.set('t',{model:'same',modelPick,items:[{id:'msg',type:'message',role:'user',status:'done',content:'old-history'}]})
  root.render(<I18nProvider>
    <MultimodalProvider config={agentOsMultimodalConfig} resolverMode="rule-first" language="zh-CN" device="desktop">
      <ChatPage key={kind} {...props}/>
    </MultimodalProvider>
  </I18nProvider>)
  await wait();await wait()
  const backend=find('.composer-backend select'), model=find('#composer-model-trigger'), permission=find('.composer-mode-button'), send=find('#btn-send'), text=find('#chat-form textarea')
  check(backend?.value==='codex' && model.textContent.includes('same') && permission,kind+' missing separate controls')
  check(permission.disabled===(kind==='runtime'),'wrong permission scope')
  if (kind!=='runtime') {
    await click(permission);await click(all('.composer-mode-option')[3])
    check(!picks.length && permissions.length===1,'permission changed model')
  }
  await change(text,'draft')
  text.focus(); text.setSelectionRange(2,4); text.click(); await wait()
  await click(find('.composer-actions .composer-icon-button'))
  check(all('.composer-attachment').length===2,'attachment collision')
  await change(backend,'antigravity')
  check(send.disabled && document.activeElement===model,'incomplete selection')
  find('#chat-form').requestSubmit(); await wait()
  check(!picks.length && !submitted.length,'premature binding or submit')
  await click(model)
  check(all('.composer-model-option').length===2 && !document.body.innerText.includes('only-codex'),'mixed catalog')
  window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})); await wait()
  check(document.activeElement===text && text.selectionStart===2 && text.selectionEnd===4,'caret not restored')
  await click(find('.composer-notices button'))
  check(!send.disabled && backend.value==='codex' && !picks.length,'cancel did not restore')
  enabled=false; window.dispatchEvent(new Event(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT)); await wait()
  check(send.disabled && backend.value==='codex' && model.textContent.includes('same'),'silent fallback')
  enabled=true; window.dispatchEvent(new Event(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT)); await wait()
  check(!send.disabled,'failed to restore')
  await change(backend,'deepseek-harness')
  check(send.disabled && model.disabled && all('.composer-notices button').length===2,'missing setup action')
  await change(backend,'antigravity');await click(model);await click(find('.composer-model-option'))
  check(picks.length===1 && picks[0].backendId==='antigravity' && text.value==='draft' && !send.disabled,'selection not applied')
  await change(text,'/compact');check(send.disabled,'CLI command forwarded')
  await change(text,'draft');await click(send)
  check(submitted.length===1 && submitted[0].attachments.length===2 && !submitted[0].handoffContext && text.value==='' && !find('.composer-attachment'),'payload or clearing')
  store.set('p',{...initial,runs:[{threadId:'t',requestId:'r',phase:'waiting_permission'}],pendingPrompts:[
    {threadId:'t',requestId:'r',promptId:'pm',isOwnedByCaller:true,payload:{kind:'permission',permissionRequestId:'pm',toolUseId:'u',toolName:'Test'}}]})
  await wait()
  check(backend.disabled && model.disabled && permission.disabled,'unlocked during approval')
  await click(find('[role=dialog] button'))
  check(cancelled[0]?.requestId==='r' && !find('[role=dialog]') && document.activeElement===text,'stop or focus failure')
  const waiting = (id, payload) => store.set('p',{...initial,
    runs:[{threadId:'t',requestId:id,phase:'waiting_permission'}],
    pendingPrompts:[{threadId:'t',requestId:id,promptId:id,isOwnedByCaller:true,payload:{...payload,permissionRequestId:id,toolUseId:'u'}}]})
  waiting('q',{kind:'question',questions:[{header:'Color',question:'Choose',options:[{label:'Blue'}]}]})
  await wait()
  await click(find('.agent-question-option input'))
  await click(find('[role=dialog] .btn-primary'))
  check(responses[0]?.response.updatedInput.answers.Choose==='Blue','question answer lost')
  waiting('deny',{kind:'permission',toolName:'Test',inputPreview:'marker-scope'})
  await wait()
  check(find('[role=dialog]').innerText.includes('marker-scope'),'approval scope missing')
  await click(all('[role=dialog] button')[1])
  check(responses[1]?.response.behavior==='deny' && cancelled.length===1,'denial cancelled turn')
  waiting('old',{kind:'permission',toolName:'Test'})
  await wait()
  const oldStop=find('[role=dialog] button')
  store.set('p',{...initial,runs:[{threadId:'t',requestId:'next',phase:'running'}]})
  oldStop.click()
  await wait()
  check(cancelled.length===1,'late stop cancelled replacement run')
  store.set('p',initial)
  dshEnabled=true
  window.dispatchEvent(new Event(CLAUDE_AGENT_MODEL_CATALOG_CHANGED_EVENT)); await wait()
  await change(backend,'deepseek-harness');await click(model);await click(find('.composer-model-option'))
  await change(text,'retry draft'); await click(find('.composer-actions .composer-icon-button'))
  await click(send)
  check(submitted.length===1 && text.value==='retry draft' && all('.composer-attachment').length===2 &&
    find('.composer-notices')?.innerText.includes('invalid SDK profile') && find('.composer-notices button'),'startup failure lost input or recovery')
  handshakeOk=true; await click(send)
  check(submitted.length===2 && submitted[1].modelPick.backendId==='deepseek-harness' &&
    submitted[1].attachments.length===2 && text.value==='','unexpected retry')
  includeImage=true
  await change(text,'attachment draft'); await click(find('.composer-actions .composer-icon-button'))
  await change(backend,'codex');await click(model)
  failPick=true
  await click(find('.composer-model-option'))
  check(send.disabled && text.value==='attachment draft' && all('.composer-attachment').length===3 &&
    find('.composer-notices')?.innerText.includes('selection rejected'),'failed selection discarded input')
  failPick=false
  await click(find('.composer-notices button'))
  check(backend.value==='deepseek-harness','failed selection changed binding')
  await change(backend,'codex');await click(model);await click(find('.composer-model-option'))
  check(send.disabled && find('.composer-notices')?.innerText.includes('check.png'),'unsupported image not identified')
  await click(find('.composer-attachment--image .composer-attachment__remove'))
  check(!send.disabled && text.value==='attachment draft','removal lost text')
  await click(send)
  check(submitted.length===3 && submitted[2].attachments.length===2 && submitted[2].text==='attachment draft','correction failed')
  check(find('.composer-footer').scrollWidth<=find('.composer-footer').clientWidth+1,'composer overflow')
  threadChatStore.set('t',{model:'legacy-model',items:[{id:'old',type:'message',role:'user',status:'done',content:'legacy'}]})
  await wait()
  await change(text,'legacy-draft')
  check(backend.value==='claude-code' && model.textContent.includes('legacy-model') && send.disabled,
    'legacy Claude implicitly switched to current CLI default')
  await change(backend,'codex');await click(model);await click(find('.composer-model-option'))
  check(!send.disabled && text.value==='legacy-draft','explicit selection did not recover legacy thread')
  threadChatStore.set('t',{model:'Claude Agent',items:[]})
  await wait()
  check(backend.value==='codex' && !send.disabled,'unbound new thread lost CLI default')
  threadChatStore.set('t',{model:'same',modelPick,items:[
    {id:'q',type:'message',role:'user',status:'done',content:'recover me'},
    {id:'a',type:'message',role:'assistant',status:'error',content:'partial'},
  ]})
  await wait()
  const retryInput=find('#chat-form textarea')
  check(!find('.composer-restore') && retryInput.value==='legacy-draft','retry would overwrite draft')
  await change(retryInput,'')
  check(find('.composer-restore'),'failed response lacks retry action')
  await click(find('.composer-restore'))
  check(retryInput.value==='recover me' && document.activeElement===retryInput && submitted.length===3 && !find('.composer-restore'),
    'retry should restore only the original text, without resending')
  passed.push('PASS '+kind+' · '+innerWidth+'px · controls, focus, expiry, cancellation, handoff, attachments, direct command, question, denial, stop, late stop, dsh retry, failed selection, image correction, legacy isolation, restore failed prompt')
}
async function probe(){
  let resolve, writes=0
  window.claudeChat={testBackend:()=>new Promise(done=>{resolve=done})}
  const render=async path=>{
    root.render(<I18nProvider><CliBackendSettingsPanel hydrated backendId="antigravity" config={{executablePath:path,models:['same'],defaultModel:'same'}} onChangeImmediate={()=>writes++} onFlush={noop}/></I18nProvider>)
    await wait()
  }
  await render('A');await click(find('button.btn-secondary'));const stale=resolve
  await render('B');await click(find('button.btn-secondary'))
  resolve({backendId:'antigravity',version:'version-B',handshake:'failed',available:false,reason:'protocol-B'})
  await wait()
  stale({backendId:'antigravity',version:'version-A',available:true,discoveredModels:['old']});await wait()
  check(document.body.innerText.includes('protocol-B') && !document.body.innerText.includes('version-A') && !writes,'stale probe')
  passed.push('PASS configuration generation and protocol evidence')
}
window.testPromise=(async()=>{
  for(const kind of ['main','project','runtime']) await chat(kind)
  await probe()
  let state={items:[]}
  const feed = (event,requestId) => {state=foldChatRunEvent(state,{...event,requestId},{now:200,requestStartedAt:100})}
  feed({type:'cancelled'},'early')
  for (const type of ['error','cancelled','result']) {
    if(type==='error') feed({type:'thinking_start',thinkingId:'thinking',title:'thinking'},type)
    feed({type:'assistant_delta',messageId:'assistant-'+type,text:'keep-'+type},type)
    feed({type,message:'error',result:'ok'},type)
  }
  root.render(<I18nProvider><Transcript items={state.items}/></I18nProvider>)
  await wait()
  const labels=all('article .chat-message__duration').map(el=>el.textContent)
  check(labels.length===4 && labels[0].includes('已取消') && labels[1].includes('中断') &&
    labels[2].includes('已取消') && labels[3].includes('已处理'),'misleading terminal label')
  for(const type of ['error','cancelled','result']) check(document.body.innerText.includes('keep-'+type),'partial output lost')
  passed.push('PASS terminal labels with and without trace, early stop and partial output')
  return {ok:true,passed}
})().catch(e=>({ok:false,error:e.stack}))
